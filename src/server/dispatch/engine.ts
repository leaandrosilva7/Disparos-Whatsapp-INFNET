/**
 * Motor de disparos. `tick()` é uma passada curta e sem bloqueio longo; o worker (worker.ts) a chama em loop.
 *
 * A cada passada:
 *  1. promove campanhas agendadas cuja hora chegou (Agendada -> Em andamento) e congela os destinatários;
 *  2. transforma em falha as mensagens "enviando" há tempo demais (worker caiu): nunca se reenvia sozinho;
 *  3. para cada campanha em andamento, no máximo UMA mensagem por instância Z-API, respeitando o intervalo aleatório
 *     entre envios, o limite diário e a saúde da instância; grava o resultado e atualiza o andamento.
 *
 * Princípios: o banco é a única fonte (nada de HubSpot aqui); a Z-API só recebe o que está no banco; nenhuma regra de
 * envio fica espalhada fora deste arquivo; nenhum telefone ou texto de mensagem vai para log.
 *
 * ATENÇÃO: o ritmo (pausas e limite diário) é controlado em memória por processo. Rode UM worker só.
 */
import { describeSendWindow, isWindowOpen, nextWindowOpening, parseSendWindow } from "../../lib/send-window.ts";
import { renderTemplate } from "../../lib/template.ts";
import { PAUSE_REASONS } from "../../lib/campaign-rules.ts";
import { auditData, heartbeatData, type AuditEntry } from "../data/audit.ts";
import type { Db } from "../db/client.ts";
import { getDispatchEnv } from "../env.ts";
import { AppError } from "../errors.ts";
import { sendMedia, sendText, type ZapiSendResult } from "../services/zapi-client.ts";
import { WORKER_NAME } from "../services/system.ts";
import { zapiInstancesService, type ZapiProbe } from "../services/zapi-instances.ts";
import { dispatchCampaigns, dispatchQueue, type RunningCampaign } from "./queue.ts";

export type DispatchConfig = ReturnType<typeof getDispatchEnv>;

export type EngineOptions = {
  now?: () => Date;
  random?: () => number;
  config?: DispatchConfig;
  send?: typeof sendText;
  sendMedia?: typeof sendMedia;
  log?: (linha: string) => void;
  /** Registro de auditoria dos eventos do sistema. Padrão: grava em `audit_log`. */
  audit?: (e: AuditEntry) => Promise<void>;
};

/** Primeiros 8 caracteres do id: suficiente para achar a campanha nos logs sem poluir. */
const short = (id: string) => id.slice(0, 8);

export function createEngine(db: Db, opts: EngineOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const random = opts.random ?? Math.random;
  const send = opts.send ?? sendText;
  const sendFile = opts.sendMedia ?? sendMedia;
  const log = opts.log ?? ((l: string) => console.log(`[worker] ${l}`));
  const cfg = opts.config ?? getDispatchEnv();
  const auditar =
    opts.audit ??
    (async (e: AuditEntry) => {
      try {
        await auditData.insert(db, null, e);
      } catch (err) {
        log(`não foi possível registrar na auditoria (${err instanceof Error ? err.name : "erro"})`);
      }
    });
  const BEAT_EVERY_MS = 10_000;
  const PRUNE_EVERY_MS = 6 * 3_600_000;
  let lastBeat = 0;
  let lastPrune = 0;
  /** Janela de horário de envio; null = sem restrição. */
  const window = parseSendWindow(cfg.DISPATCH_WINDOW_START, cfg.DISPATCH_WINDOW_END, cfg.DISPATCH_WINDOW_DAYS);
  let windowWasOpen = true; // só para registrar no log quando a janela abre e fecha

  /** Por instância (id do usuário responsável): quando pode sair a próxima mensagem. */
  const nextSendAt = new Map<string, number>();
  /** Envios desde a última consulta da conexão; ausente = ainda não consultou neste processo. */
  const sendsSinceCheck = new Map<string, number>();
  /** Falhas seguidas por campanha (zera no primeiro sucesso). */
  const failStreak = new Map<string, number>();
  /** Bytes dos anexos em memória, por template, válidos enquanto a `versao` não mudar (poucos, para não ocupar muita memória). */
  const anexos = new Map<string, { versao: string; base64: string; mime: string }>();
  async function anexoDe(c: RunningCampaign) {
    if (!c.anexo || !c.templateId) return null;
    const em = anexos.get(c.templateId);
    if (em && em.versao === c.anexo.versao) return { ...c.anexo, base64: em.base64, mime: em.mime };
    const dados = await dispatchQueue.loadAttachment(db, c.templateId);
    if (!dados) return null;
    if (anexos.size >= 8) anexos.delete(anexos.keys().next().value!);
    anexos.set(c.templateId, { versao: c.anexo.versao, ...dados });
    return { ...c.anexo, ...dados };
  }
  /** Para avisar uma vez só, por dia, que o limite diário foi atingido. */
  const limitLogged = new Set<string>();

  const delay = () => cfg.DISPATCH_DELAY_MIN_MS + random() * (cfg.DISPATCH_DELAY_MAX_MS - cfg.DISPATCH_DELAY_MIN_MS);

  async function pause(c: { id: string; nome?: string }, motivo: string) {
    if (await dispatchCampaigns.pause(db, c.id, motivo, now())) {
      log(`campanha ${short(c.id)} pausada automaticamente: ${motivo}`);
      const quando = PAUSE_REASONS[motivo]?.split(".")[0] ?? motivo;
      await auditar({ acao: "sistema.campanha_pausada", entidade: "campanha", entidadeId: c.id, descricao: `Campanha${c.nome ? ` “${c.nome}”` : ""} pausada automaticamente: ${quando}`, detalhes: { motivo } });
    }
  }

  /** Registra o resultado e já atualiza o andamento, na mesma transação. */
  async function record(c: { id: string; nome?: string }, write: (tx: Db) => Promise<void>) {
    const status = await db.transaction(async (tx) => {
      await write(tx);
      return dispatchQueue.refreshCampaign(tx, c.id, now());
    });
    if (status === "Concluída") {
      log(`campanha ${short(c.id)} concluída`);
      await auditar({ acao: "sistema.campanha_concluida", entidade: "campanha", entidadeId: c.id, descricao: `Campanha${c.nome ? ` “${c.nome}”` : ""} concluída` });
    }
  }

  async function promoteDue() {
    for (const { id, nome } of await dispatchCampaigns.dueScheduled(db, now())) {
      const total = await db.transaction(async (tx) => {
        if (!(await dispatchCampaigns.promote(tx, id, now()))) return null;
        return dispatchQueue.materialize(tx, id);
      });
      if (total === null) continue;
      log(`campanha ${short(id)} agendada começou: ${total} destinatário(s)`);
      await auditar({ acao: "sistema.campanha_iniciou", entidade: "campanha", entidadeId: id, descricao: `Campanha agendada “${nome}” começou com ${total} destinatário(s)`, detalhes: { destinatarios: total } });
      if (total === 0) await pause({ id, nome }, "sem_destinatarios");
    }
  }

  async function failStale() {
    const olderThan = new Date(now().getTime() - cfg.DISPATCH_STALE_MS);
    for (const id of await dispatchQueue.failStale(db, olderThan, now())) {
      log(`campanha ${short(id)}: mensagem(ns) presa(s) em envio marcada(s) como falha (envio_interrompido)`);
      await dispatchQueue.refreshCampaign(db, id, now());
      await auditar({ acao: "sistema.mensagens_interrompidas", entidade: "campanha", entidadeId: id, descricao: "Mensagens que estavam em envio quando o worker parou foram marcadas como falha (confira antes de reenviar)" });
    }
  }

  /** Traduz o estado da instância em ação. Devolve true se pode enviar. */
  async function instanceReady(c: RunningCampaign, probe: ZapiProbe): Promise<boolean> {
    if (probe === "pronta") return true;
    if (probe === "indisponivel_temporario") {
      nextSendAt.set(c.responsavelId!, now().getTime() + 30_000); // tenta de novo daqui a pouco, sem pausar
      return false;
    }
    await pause(c, probe === "desconectada" ? "instancia_desconectada" : probe === "nao_configurada" ? "instancia_nao_configurada" : "instancia_indisponivel");
    return false;
  }

  /** Falhas seguidas demais = algo está errado com a instância ou com a lista: para e deixa um humano olhar. */
  async function countFailure(c: { id: string }) {
    const n = (failStreak.get(c.id) ?? 0) + 1;
    failStreak.set(c.id, n);
    if (n >= cfg.DISPATCH_MAX_CONSECUTIVE_FAILURES) {
      failStreak.delete(c.id);
      await pause(c, "muitas_falhas_seguidas");
    }
  }

  async function handleResult(c: RunningCampaign, m: { id: string; tentativas: number }, r: ZapiSendResult, key: string) {
    if (r.ok) {
      failStreak.delete(c.id);
      await record(c, (tx) => dispatchQueue.markSent(tx, m.id, r.messageId, now()));
      return;
    }
    log(`campanha ${short(c.id)} mensagem ${short(m.id)}: ${r.tipo} (${r.codigo}) tentativa ${m.tentativas}`);

    if (r.tipo === "instancia") {
      await record(c, (tx) => dispatchQueue.release(tx, m.id, now()));
      await pause(c, "instancia_indisponivel");
      return;
    }
    if (r.tipo === "definitivo") {
      // 400 também pode significar "instância desconectada": antes de condenar a mensagem, confirma a instância.
      const probe = await zapiInstancesService.probeForDispatch(db, key);
      sendsSinceCheck.set(key, 0);
      if (probe !== "pronta") {
        await record(c, (tx) => dispatchQueue.release(tx, m.id, now()));
        await instanceReady(c, probe);
        return;
      }
      await record(c, (tx) => dispatchQueue.markFailed(tx, m.id, r.codigo, now()));
    } else if (r.tipo === "desconhecido") {
      await record(c, (tx) => dispatchQueue.markFailed(tx, m.id, r.codigo, now()));
    } else if (m.tentativas >= cfg.DISPATCH_MAX_ATTEMPTS) {
      await record(c, (tx) => dispatchQueue.markFailed(tx, m.id, r.codigo, now()));
    } else {
      const espera = cfg.DISPATCH_RETRY_BASE_MS * 2 ** (m.tentativas - 1) * (1 + random() * 0.2);
      await record(c, (tx) => dispatchQueue.markRetry(tx, m.id, r.codigo, new Date(now().getTime() + espera), now()));
    }
    await countFailure(c);
  }

  async function processCampaign(c: RunningCampaign) {
    if (!c.responsavelId) return pause(c, "sem_responsavel");
    if (c.conteudo === null) return pause(c, "template_ausente");
    const key = c.responsavelId;
    const t = now();

    if ((nextSendAt.get(key) ?? 0) > t.getTime()) return; // respeitando o intervalo entre mensagens da instância

    if (!(await dispatchQueue.hasDue(db, c.id, t))) {
      await record(c, async () => undefined); // nada a enviar agora: só confere se a campanha terminou
      return;
    }

    if ((await dispatchQueue.sentToday(db, key, t)) >= cfg.DISPATCH_DAILY_LIMIT) {
      const dia = `${key}:${t.toISOString().slice(0, 10)}`;
      if (!limitLogged.has(dia)) {
        limitLogged.add(dia);
        log(`instância do usuário ${short(key)} atingiu o limite diário (${cfg.DISPATCH_DAILY_LIMIT}); segue amanhã`);
        await auditar({ acao: "sistema.limite_diario", entidade: "campanha", entidadeId: c.id, descricao: `Campanha “${c.nome}”: a instância atingiu o limite diário de ${cfg.DISPATCH_DAILY_LIMIT} mensagens; continua amanhã`, detalhes: { limite: cfg.DISPATCH_DAILY_LIMIT } });
      }
      return;
    }

    const sends = sendsSinceCheck.get(key);
    if (sends === undefined || sends >= cfg.DISPATCH_STATUS_CHECK_EVERY) {
      const probe = await zapiInstancesService.probeForDispatch(db, key);
      if (!(await instanceReady(c, probe))) return;
      sendsSinceCheck.set(key, 0);
    }

    let creds;
    try {
      creds = await zapiInstancesService.credentialsForDispatch(db, key);
    } catch (e) {
      if (e instanceof AppError) return pause(c, "instancia_indisponivel");
      throw e;
    }
    if (!creds) return pause(c, "instancia_nao_configurada");

    const m = await dispatchQueue.claimNext(db, c.id, t);
    if (!m) return;

    const phone = m.telefone.replace(/\D/g, "");
    const texto = renderTemplate(c.conteudo, { nome: m.nome });
    const anexo = await anexoDe(c); // lido na hora do envio, como o texto do template
    let result: ZapiSendResult;
    if (!anexo) {
      result = await send(creds, phone, texto);
    } else if (anexo.tipo === "audio") {
      // Áudio não leva legenda: o texto sai antes. Se o texto já foi numa tentativa anterior, vai só o áudio (nunca repete o texto).
      let idTexto = m.zapiMessageId;
      let textoOk = m.textoEnviadoEm !== null;
      let falha: ZapiSendResult | null = null;
      if (!textoOk) {
        const rt = await send(creds, phone, texto);
        if (rt.ok) {
          textoOk = true;
          idTexto = rt.messageId ?? idTexto;
          await dispatchQueue.markTextSent(db, m.id, rt.messageId, now());
        } else falha = rt;
      }
      if (falha) result = falha;
      else {
        const ra = await sendFile(creds, phone, anexo, texto);
        result = ra.ok ? { ok: true, messageId: idTexto ?? ra.messageId } : ra;
      }
    } else {
      result = await sendFile(creds, phone, anexo, texto);
    }
    nextSendAt.set(key, now().getTime() + delay());
    sendsSinceCheck.set(key, (sendsSinceCheck.get(key) ?? 0) + 1);
    await handleResult(c, m, result, key);
  }

  return {
    /** Uma passada. Erros de uma campanha não derrubam as outras; o worker decide o que fazer com erros gerais. */
    async tick() {
      const t0 = now().getTime();
      // Batimento: a página do ADMIN mostra se o worker parou de bater.
      if (t0 - lastBeat >= BEAT_EVERY_MS) {
        lastBeat = t0;
        await heartbeatData.beat(db, WORKER_NAME, {}, now());
      }
      // Limpeza da auditoria antiga, a cada poucas horas.
      if (t0 - lastPrune >= PRUNE_EVERY_MS) {
        lastPrune = t0;
        const apagados = await auditData.prune(db, new Date(t0 - (cfg.AUDIT_RETENTION_DAYS ?? 365) * 86_400_000));
        if (apagados > 0) log(`auditoria: ${apagados} registro(s) antigo(s) apagado(s)`);
      }
      await promoteDue();
      await failStale();
      if (window) {
        // Fora da janela nada é enviado; as campanhas continuam Em andamento esperando abrir.
        const aberta = isWindowOpen(window, now());
        if (aberta !== windowWasOpen) {
          windowWasOpen = aberta;
          log(aberta ? "janela de envio aberta: disparos retomados" : `fora da janela de envio (${describeSendWindow(window)}): disparos em espera até ${nextWindowOpening(window, now())?.toISOString() ?? "?"}`);
          await auditar({ acao: aberta ? "sistema.janela_aberta" : "sistema.janela_fechada", entidade: "sistema", descricao: aberta ? `Janela de envio aberta (${describeSendWindow(window)}): disparos retomados` : `Fora da janela de envio (${describeSendWindow(window)}): disparos em espera` });
        }
        if (!aberta) return;
      }
      for (const c of await dispatchCampaigns.running(db)) {
        try {
          await processCampaign(c);
        } catch (e) {
          // Só o tipo do erro vai para o log (mensagens podem conter dados de conexão).
          log(`erro ao processar a campanha ${short(c.id)} (${e instanceof Error ? e.name : "erro"})`);
        }
      }
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
