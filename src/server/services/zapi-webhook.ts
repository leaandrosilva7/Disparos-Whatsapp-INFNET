/**
 * Avisos que a Z-API manda ao nosso servidor (webhook). Dois tipos importam:
 *  - MessageStatusCallback: { type, status: "RECEIVED"|"READ"|"PLAYED"|"SENT"|..., ids: ["<id da mensagem>"], momment: <ms>, instanceId }
 *  - ReceivedCallback (mensagem recebida): { type, phone, fromMe, isGroup, instanceId, momment, ... }
 * Formatos conforme a documentação da Z-API conhecida na implementação; qualquer coisa fora disso é ignorada sem erro
 * (a Z-API reenvia avisos que recebem erro, então só devolvemos erro quando o banco falha).
 *
 * Tudo é idempotente: o mesmo aviso duas vezes não muda nada (só a PRIMEIRA entrega, leitura e resposta contam).
 * Nenhum telefone, nome ou texto vai para log.
 */
import type { Db } from "../db/client.ts";
import { dispatchQueue } from "../dispatch/queue.ts";
import { getZapiWebhookEnv } from "../env.ts";
import { zapiInstancesService } from "./zapi-instances.ts";

export type WebhookOutcome = { tipo: "entrega" | "leitura" | "resposta" | "ignorado"; aplicados: number };

const IGNORED: WebhookOutcome = { tipo: "ignorado", aplicados: 0 };
/** Uma resposta só conta para mensagens enviadas nesta janela. */
const REPLY_WINDOW_DAYS = 7;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Hora do evento informada pela Z-API (ms); se vier absurda, vale a hora em que o aviso chegou. */
function eventTime(raw: unknown, now: Date): Date {
  const ms = typeof raw === "number" ? raw : NaN;
  return Number.isFinite(ms) && ms > now.getTime() - 30 * 86_400_000 && ms <= now.getTime() + 300_000 ? new Date(ms) : now;
}

/** 5521988910018 (ou, para contatos antigos do WhatsApp, 552188910018 sem o 9) -> +5521988910018. */
function toStoredPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let d = raw.replace(/\D/g, "");
  if (/^55[1-9][1-9][6-9]\d{7}$/.test(d)) d = `${d.slice(0, 4)}9${d.slice(4)}`;
  return /^55[1-9][1-9]9\d{8}$/.test(d) ? `+${d}` : null;
}

async function refreshAll(db: Db, campaignIds: string[], now: Date) {
  for (const id of new Set(campaignIds)) await dispatchQueue.refreshCampaign(db, id, now);
}

async function statusUpdate(db: Db, p: Record<string, unknown>, now: Date): Promise<WebhookOutcome> {
  const status = typeof p["status"] === "string" ? p["status"].toUpperCase() : "";
  const ids = Array.isArray(p["ids"]) ? p["ids"].filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 100).slice(0, 100) : [];
  if (!ids.length || !["RECEIVED", "READ", "PLAYED"].includes(status)) return IGNORED;
  const quando = eventTime(p["momment"], now);
  const lida = status !== "RECEIVED"; // leu/ouviu => necessariamente foi entregue
  const r = await db.query<{ campaign_id: string }>(
    `update campaign_messages
        set entregue_em = coalesce(entregue_em, $2::timestamptz),
            lida_em = case when $3::boolean then coalesce(lida_em, $2::timestamptz) else lida_em end
      where zapi_message_id = any($1::text[]) and status = 'enviada'
      returning campaign_id`,
    [ids, quando, lida],
  );
  await refreshAll(db, r.rows.map((x) => x.campaign_id), now);
  return { tipo: lida ? "leitura" : "entrega", aplicados: r.rowCount };
}

async function reply(db: Db, p: Record<string, unknown>, now: Date): Promise<WebhookOutcome> {
  if (p["fromMe"] === true || p["isGroup"] === true) return IGNORED;
  const telefone = toStoredPhone(p["phone"]);
  const instanceId = typeof p["instanceId"] === "string" ? p["instanceId"] : "";
  if (!telefone || !instanceId) return IGNORED;
  const userId = await zapiInstancesService.userIdForInstance(db, instanceId);
  if (!userId) return IGNORED;
  const quando = eventTime(p["momment"], now);
  // A resposta é da mensagem MAIS RECENTE que esta instância enviou a esse telefone na janela; só a 1ª resposta conta.
  const r = await db.query<{ campaign_id: string }>(
    `update campaign_messages m set respondida_em = $3::timestamptz
      where m.id = (select m2.id from campaign_messages m2 join campaigns c on c.id = m2.campaign_id
                     where c.criado_por = $1 and m2.telefone = $2 and m2.status = 'enviada'
                       and m2.enviada_em >= $3::timestamptz - make_interval(days => $4)
                     order by m2.enviada_em desc limit 1)
        and m.respondida_em is null
      returning m.campaign_id`,
    [userId, telefone, quando, REPLY_WINDOW_DAYS],
  );
  await refreshAll(db, r.rows.map((x) => x.campaign_id), now);
  return { tipo: "resposta", aplicados: r.rowCount };
}

export const zapiWebhookService = {
  async handle(db: Db, payload: unknown, now: Date = new Date()): Promise<WebhookOutcome> {
    if (!isObject(payload)) return IGNORED;
    if (payload["type"] === "MessageStatusCallback") return statusUpdate(db, payload, now);
    if (payload["type"] === "ReceivedCallback") return reply(db, payload, now);
    return IGNORED;
  },
};

// ---- Diagnóstico -----------------------------------------------------------------------------------------------------------
// Para quem está configurando o webhook: o que chegou, o que foi ignorado e se algo bateu com segredo errado. Fica na memória do
// app (zera ao reiniciar) e aparece na página Auditoria > Sistema. Nada de telefone, nome ou texto: só tipo e status do aviso.

export type WebhookState = "configurado" | "desligado" | "invalido";

/** `invalido` = há um valor em ZAPI_WEBHOOK_SECRET, mas fora das regras (24+ caracteres; só letras, números, _ e -). */
export function webhookConfigState(): WebhookState {
  const raw = process.env["ZAPI_WEBHOOK_SECRET"];
  if (raw === undefined || raw.trim() === "") return "desligado";
  try {
    return getZapiWebhookEnv().ZAPI_WEBHOOK_SECRET ? "configurado" : "desligado";
  } catch {
    return "invalido";
  }
}

type Stats = { total: number; ignorados: number; segredoInvalido: number; ultimoEm: Date | null; ultimoTipo: string | null; ultimoStatus: string | null; ultimoAplicados: number; ultimoSegredoInvalidoEm: Date | null };
const zerado = (): Stats => ({ total: 0, ignorados: 0, segredoInvalido: 0, ultimoEm: null, ultimoTipo: null, ultimoStatus: null, ultimoAplicados: 0, ultimoSegredoInvalidoEm: null });
export const webhookStats: Stats = zerado();
const jaAvisados = new Set<string>();
const ultimoLog = new Map<string, number>();

/** Só para testes. */
export function resetWebhookStats() {
  Object.assign(webhookStats, zerado());
  jaAvisados.clear();
  ultimoLog.clear();
}

/** Texto seguro para log e tela: só letras, números e _ . - (o aviso vem de fora). */
const limpo = (v: unknown) => (typeof v === "string" ? v.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40) || null : null);

/** Registra um log no máximo uma vez por `cadaMs` para cada `chave` (evita encher o log com chamadas repetidas). */
export function logComFreio(chave: string, cadaMs: number, linha: string, agora = Date.now()) {
  if (agora - (ultimoLog.get(chave) ?? 0) < cadaMs) return;
  ultimoLog.set(chave, agora);
  console.warn(`[webhook] ${linha}`);
}

export function registerWebhookSecretMismatch(now = new Date()) {
  webhookStats.segredoInvalido += 1;
  webhookStats.ultimoSegredoInvalidoEm = now;
  logComFreio("segredo", 60_000, "chamada recebida com SEGREDO ERRADO no endereço. Confira se o endereço cadastrado na Z-API termina com o valor de ZAPI_WEBHOOK_SECRET (e não com outra chave).", now.getTime());
}

/** Anota um aviso válido (segredo certo) e, na primeira vez que vê um tipo/status que o sistema ignora, avisa no log. */
export function registerWebhookEvent(payload: unknown, r: WebhookOutcome, now = new Date()) {
  const tipo = isObject(payload) ? limpo(payload["type"]) : null;
  const status = isObject(payload) ? limpo(payload["status"]) : null;
  webhookStats.total += 1;
  if (r.tipo === "ignorado") webhookStats.ignorados += 1;
  Object.assign(webhookStats, { ultimoEm: now, ultimoTipo: tipo, ultimoStatus: status, ultimoAplicados: r.aplicados });
  const chave = `${tipo}|${status}`;
  if (r.tipo === "ignorado" && !jaAvisados.has(chave)) {
    jaAvisados.add(chave);
    console.warn(`[webhook] aviso recebido e IGNORADO (tipo=${tipo ?? "?"}, status=${status ?? "?"}). O sistema usa MessageStatusCallback (RECEIVED, READ, PLAYED) e ReceivedCallback.`);
  } else if (r.aplicados === 0 && r.tipo !== "ignorado") {
    logComFreio(`sem-${r.tipo}`, 60_000, `aviso de ${r.tipo} recebido, mas nenhuma mensagem do banco corresponde (id desconhecido, ainda não gravado ou de outra instância).`, now.getTime());
  }
}
