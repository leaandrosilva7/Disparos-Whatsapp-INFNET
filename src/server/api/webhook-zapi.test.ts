// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { createEngine, type DispatchConfig } from "../dispatch/engine";
import { setZapiFetch } from "../services/zapi-client";
import { api, conectarInstancia, fone, loginCookie, openTestDb, seed, stubZapi, type Seed } from "../testing/harness";
import { resetWebhookStats, webhookConfigState, webhookStats } from "../services/zapi-webhook";
import { zapiWebhookHandler } from "./webhook-zapi";

const SECRET = "segredo-de-teste-com-mais-de-24-caracteres";
const INSTANCE = "INSTANCIA000001"; // a instância que o harness cadastra para a Vera (vendas)
const CFG: DispatchConfig = {
  DISPATCH_TICK_MS: 1000, DISPATCH_DELAY_MIN_MS: 10_000, DISPATCH_DELAY_MAX_MS: 10_000, DISPATCH_MAX_ATTEMPTS: 3, DISPATCH_RETRY_BASE_MS: 60_000,
  DISPATCH_DAILY_LIMIT: 500, DISPATCH_STALE_MS: 600_000, DISPATCH_MAX_CONSECUTIVE_FAILURES: 5, DISPATCH_STATUS_CHECK_EVERY: 25, DISPATCH_WINDOW_DAYS: "1,2,3,4,5",
};

let db: Db;
let s: Seed;
let vera: string;
let zapi: ReturnType<typeof stubZapi>;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
afterAll(() => setZapiFetch(null));
beforeEach(async () => {
  resetWebhookStats();
  process.env["ZAPI_WEBHOOK_SECRET"] = SECRET;
  s = await seed(db);
  vera = await loginCookie("vera@exemplo.com");
  zapi = stubZapi();
  await conectarInstancia(db, s.admin, s.operadores.vendas.id);
  let n = 0;
  zapi.responder((path) =>
    path === "/send-text" ? { status: 200, body: { messageId: `MSG-${++n}` } } : path === "/status" ? { status: 200, body: { connected: true } } : { status: 200, body: { phone: "5521988910018" } },
  );
});
afterEach(() => delete process.env["ZAPI_WEBHOOK_SECRET"]);

/** Campanha com `n` contatos, iniciada e totalmente enviada pelo motor (mensagens MSG-1..MSG-n). */
async function enviada(n: number) {
  const g = (await api(vera, "POST", "/grupos", { nome: `G${Math.random()}` })).body.grupo.id as string;
  for (let i = 0; i < n; i++) await api(vera, "POST", `/grupos/${g}/contatos`, { contatos: [{ id: String(100 + i), nome: `Pessoa ${i}`, telefone: fone(i + 1) }] });
  const t = (await api(vera, "POST", "/templates", { nome: `T${Math.random()}`, conteudo: "Olá {{nome}}" })).body.template.id as string;
  const id = (await api(vera, "POST", "/campanhas", { nome: "C", grupoIds: [g], templateId: t, modo: "manual" })).body.campanha.id as string;
  await api(vera, "POST", `/campanhas/${id}/iniciar`);
  let agora = new Date(Date.now());
  const engine = createEngine(db, { now: () => agora, random: () => 0, config: CFG, log: () => {} });
  for (let i = 0; i < n + 1; i++) {
    agora = new Date(agora.getTime() + 11_000);
    await engine.tick();
  }
  return id;
}
const campanha = async (id: string) => (await api(vera, "GET", `/campanhas/${id}`)).body.campanha;
const post = (corpo: unknown, segredo = SECRET) => zapiWebhookHandler(new Request("http://x/api/webhooks/zapi/s", { method: "POST", body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) }), segredo);
const status = (st: string, ids: string[], extra = {}) => ({ type: "MessageStatusCallback", status: st, ids, momment: Date.now(), instanceId: INSTANCE, ...extra });
const recebida = (phone: string, extra = {}) => ({ type: "ReceivedCallback", phone, fromMe: false, isGroup: false, instanceId: INSTANCE, momment: Date.now(), text: { message: "ok" }, ...extra });

describe("proteção do webhook", () => {
  it("segredo errado, ausente ou webhook desligado respondem 404 sem processar nada", async () => {
    expect((await post(status("RECEIVED", ["MSG-1"]), "errado")).status).toBe(404);
    delete process.env["ZAPI_WEBHOOK_SECRET"];
    expect((await post(status("RECEIVED", ["MSG-1"]))).status).toBe(404);
    process.env["ZAPI_WEBHOOK_SECRET"] = "curto"; // segredo fraco demais é recusado pela configuração
    expect((await post(status("RECEIVED", ["MSG-1"]), "curto")).status).toBe(404);
  });

  it("recusa JSON inválido (400) e corpo enorme (413)", async () => {
    expect((await post("não é json")).status).toBe(400);
    expect((await post("x".repeat(70_000))).status).toBe(413);
  });

  it("ignora tipos desconhecidos sem erro", async () => {
    expect((await post({ type: "PresenceChatCallback" })).status).toBe(200);
    expect((await post([1, 2])).status).toBe(200);
  });
});

describe("entregue e lido", () => {
  it("RECEIVED marca entregue e atualiza o contador; repetir não muda nada", async () => {
    const id = await enviada(2);
    expect((await post(status("RECEIVED", ["MSG-1"]))).status).toBe(200);
    expect(await campanha(id)).toMatchObject({ enviados: 2, entregues: 1, lidos: 0 });
    await post(status("RECEIVED", ["MSG-1"]));
    expect(await campanha(id)).toMatchObject({ entregues: 1, lidos: 0 });
  });

  it("READ marca lida e, se não houve aviso de entrega, também entregue (lida implica entregue)", async () => {
    const id = await enviada(2);
    await post(status("READ", ["MSG-2"]));
    expect(await campanha(id)).toMatchObject({ entregues: 1, lidos: 1 });
    await post(status("PLAYED", ["MSG-1"])); // áudio ouvido também conta como lido
    expect(await campanha(id)).toMatchObject({ entregues: 2, lidos: 2 });
  });

  it("guarda a primeira data (um aviso tardio não a sobrescreve)", async () => {
    const id = await enviada(1);
    await post(status("RECEIVED", ["MSG-1"], { momment: Date.now() - 60_000 }));
    const antes = (await db.query<{ e: Date }>("select entregue_em as e from campaign_messages where campaign_id = $1", [id])).rows[0]!.e;
    await post(status("RECEIVED", ["MSG-1"]));
    expect((await db.query<{ e: Date }>("select entregue_em as e from campaign_messages where campaign_id = $1", [id])).rows[0]!.e).toEqual(antes);
  });

  it("ignora avisos SENT, ids desconhecidos e mensagens que não foram enviadas", async () => {
    const id = await enviada(1);
    await post(status("SENT", ["MSG-1"]));
    await post(status("RECEIVED", ["NAO-EXISTE"]));
    await db.query("update campaign_messages set status = 'falha', enviada_em = null where campaign_id = $1", [id]);
    await post(status("RECEIVED", ["MSG-1"]));
    expect((await db.query("select 1 from campaign_messages where entregue_em is not null")).rowCount).toBe(0);
  });

  it("o dashboard soma as entregas por dia", async () => {
    const id = await enviada(2);
    await post(status("RECEIVED", ["MSG-1", "MSG-2"]));
    const d = (await api(vera, "GET", "/dashboard")).body;
    expect(d.metricas).toMatchObject({ enviados: 2, entregues: 2 });
    expect(d.diario.reduce((a: number, x: { entregues: number }) => a + x.entregues, 0)).toBe(2);
    expect((await campanha(id)).entregues).toBe(2);
  });
});

describe("respostas", () => {
  it("a resposta de um contato conta uma vez na campanha, mesmo respondendo várias vezes", async () => {
    const id = await enviada(2);
    expect((await post(recebida("5521988911001"))).status).toBe(200);
    expect(await campanha(id)).toMatchObject({ respostas: 1 });
    await post(recebida("5521988911001"));
    expect(await campanha(id)).toMatchObject({ respostas: 1 });
    await post(recebida("5521988911002"));
    expect(await campanha(id)).toMatchObject({ respostas: 2 });
  });

  it("aceita telefone sem o 9 (contato antigo do WhatsApp) e ignora grupos, mensagens próprias e números desconhecidos", async () => {
    const id = await enviada(1);
    await post(recebida("552188911001")); // mesmo número, sem o 9
    expect(await campanha(id)).toMatchObject({ respostas: 1 });
    await db.query("update campaign_messages set respondida_em = null");
    await post(recebida("5521988911001", { isGroup: true }));
    await post(recebida("5521988911001", { fromMe: true }));
    await post(recebida("5521977770000"));
    await post(recebida("abc"));
    expect((await db.query("select 1 from campaign_messages where respondida_em is not null")).rowCount).toBe(0);
  });

  it("ignora avisos de uma instância que não é nossa", async () => {
    const id = await enviada(1);
    await post(recebida("5521988911001", { instanceId: "OUTRA-INSTANCIA" }));
    expect((await campanha(id)).respostas).toBe(0);
  });

  it("não conta resposta a mensagem enviada há mais de 7 dias", async () => {
    const id = await enviada(1);
    await db.query("update campaign_messages set enviada_em = now() - interval '9 days' where campaign_id = $1", [id]);
    await post(recebida("5521988911001"));
    expect((await campanha(id)).respostas).toBe(0);
  });

  it("a resposta vai para a campanha mais recente quando o contato está em duas", async () => {
    const velha = await enviada(1);
    await db.query("update campaign_messages set enviada_em = now() - interval '3 days' where campaign_id = $1", [velha]);
    const nova = await enviada(1);
    await post(recebida("5521988911001"));
    expect(await campanha(nova)).toMatchObject({ respostas: 1 });
    expect(await campanha(velha)).toMatchObject({ respostas: 0 });
  });
});

describe("diagnóstico para quem está configurando o webhook", () => {
  it("distingue webhook desligado, segredo inválido (ex.: base64) e configurado", () => {
    delete process.env["ZAPI_WEBHOOK_SECRET"];
    expect(webhookConfigState()).toBe("desligado");
    process.env["ZAPI_WEBHOOK_SECRET"] = "";
    expect(webhookConfigState()).toBe("desligado");
    process.env["ZAPI_WEBHOOK_SECRET"] = "chave+base64/com=simbolos+que+nao+valem+aqui==";
    expect(webhookConfigState()).toBe("invalido");
    process.env["ZAPI_WEBHOOK_SECRET"] = "curto";
    expect(webhookConfigState()).toBe("invalido");
    process.env["ZAPI_WEBHOOK_SECRET"] = SECRET;
    expect(webhookConfigState()).toBe("configurado");
  });

  it("segredo inválido no servidor responde 404 (e a tela do ADMIN mostra o motivo)", async () => {
    process.env["ZAPI_WEBHOOK_SECRET"] = "chave+base64/com=simbolos+que+nao+valem+aqui==";
    expect((await post(status("RECEIVED", ["MSG-1"]), "chave+base64/com=simbolos+que+nao+valem+aqui==")).status).toBe(404);
    const admin = await loginCookie("admin@exemplo.com");
    expect((await api(admin, "GET", "/admin/sistema")).body.webhook).toMatchObject({ estado: "invalido", configurado: false });
  });

  it("conta o que chegou: aviso aplicado, aviso ignorado e chamada com segredo errado", async () => {
    await enviada(1);
    await post(status("RECEIVED", ["MSG-1"]));
    await post({ type: "PresenceChatCallback", status: "COMPOSING" });
    await post(status("RECEIVED", ["MSG-1"]), "segredo-errado");
    expect(webhookStats).toMatchObject({ total: 2, ignorados: 1, segredoInvalido: 1, ultimoTipo: "PresenceChatCallback", ultimoStatus: "COMPOSING" });
    const admin = await loginCookie("admin@exemplo.com");
    const w = (await api(admin, "GET", "/admin/sistema")).body.webhook;
    expect(w).toMatchObject({ estado: "configurado", recebidos: { total: 2, ignorados: 1, segredoInvalido: 1, ultimoTipo: "PresenceChatCallback" } });
    expect(w.ultimoAviso).not.toBeNull(); // a entrega do primeiro aviso foi gravada
  });

  it("não deixa caracteres estranhos do aviso virarem texto de log ou de tela", async () => {
    await post({ type: "<script>alert(1)</script>", status: "ok; drop table" });
    expect(webhookStats.ultimoTipo).toBe("scriptalert1script");
    expect(webhookStats.ultimoStatus).toBe("okdroptable");
  });
});
