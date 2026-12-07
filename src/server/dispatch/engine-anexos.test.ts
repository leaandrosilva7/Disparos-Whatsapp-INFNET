// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, conectarInstancia, fone, loginCookie, openTestDb, seed, stubZapi, type Seed, type ZapiResponder } from "../testing/harness";
import { setZapiFetch } from "../services/zapi-client";
import { createEngine, type DispatchConfig } from "./engine";

let db: Db;
let s: Seed;
let vera: string;
let zapi: ReturnType<typeof stubZapi>;

const CFG: DispatchConfig = {
  DISPATCH_TICK_MS: 1000, DISPATCH_DELAY_MIN_MS: 10_000, DISPATCH_DELAY_MAX_MS: 10_000, DISPATCH_MAX_ATTEMPTS: 3, DISPATCH_RETRY_BASE_MS: 60_000,
  DISPATCH_DAILY_LIMIT: 500, DISPATCH_STALE_MS: 600_000, DISPATCH_MAX_CONSECUTIVE_FAILURES: 5, DISPATCH_STATUS_CHECK_EVERY: 25, DISPATCH_WINDOW_DAYS: "1,2,3,4,5",
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("imagem-1")]);
const PNG2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("imagem-2-diferente")]);
const PDF = Buffer.from("%PDF-1.7 documento");
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.from([0x04, 0, 0, 0]), Buffer.from("audio")]);

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
afterAll(() => setZapiFetch(null));
beforeEach(async () => {
  s = await seed(db);
  vera = await loginCookie("vera@exemplo.com");
  zapi = stubZapi();
  await conectarInstancia(db, s.admin, s.operadores.vendas.id);
  zapi.calls.length = 0;
});

function motor(cfg: Partial<DispatchConfig> = {}) {
  let t = new Date(Date.now());
  const engine = createEngine(db, { now: () => t, random: () => 0, config: { ...CFG, ...cfg }, log: () => {} });
  return {
    async tick(ms = 11_000) {
      t = new Date(t.getTime() + ms);
      await engine.tick();
    },
    async ticks(n: number, ms = 11_000) {
      for (let i = 0; i < n; i++) await this.tick(ms);
    },
  };
}

/** Campanha de `n` contatos com um template (com ou sem anexo), já iniciada. */
async function campanha(n: number, anexo?: { nome: string; mime: string; dados: Buffer }) {
  const g = (await api(vera, "POST", "/grupos", { nome: `G${Math.random()}` })).body.grupo.id as string;
  for (let i = 0; i < n; i++) await api(vera, "POST", `/grupos/${g}/contatos`, { contatos: [{ id: String(100 + i), nome: i % 2 ? "Beto Lima" : "Ana Souza", telefone: fone(i + 1) }] });
  const t = (await api(vera, "POST", "/templates", { nome: `T${Math.random()}`, conteudo: "Olá {{nome}}, veja!" })).body.template.id as string;
  if (anexo) expect((await api(vera, "PUT", `/templates/${t}/anexo`, { nome: anexo.nome, mime: anexo.mime, dados: anexo.dados.toString("base64") })).status).toBe(200);
  const id = (await api(vera, "POST", "/campanhas", { nome: "C", grupoIds: [g], templateId: t, modo: "manual" })).body.campanha.id as string;
  await api(vera, "POST", `/campanhas/${id}/iniciar`);
  return { id, t };
}
const estado = async (id: string) => (await api(vera, "GET", `/campanhas/${id}`)).body.campanha;
const linhas = async (id: string) =>
  (await db.query<{ status: string; tentativas: number; texto_enviado_em: Date | null; zapi_message_id: string | null; ultimo_erro_codigo: string | null }>(
    "select status, tentativas, texto_enviado_em, zapi_message_id, ultimo_erro_codigo from campaign_messages where campaign_id = $1 order by nome", [id])).rows;
const chamadas = () => zapi.calls.filter((c) => /\/send-/.test(c.url)).map((c) => ({ ep: new URL(c.url).pathname.replace(/^.*\/token\/[^/]+/, ""), body: c.body }));
const endpoints = () => chamadas().map((c) => c.ep);

let seq = 0;
const responde = (extra: (ep: string) => { status: number; body?: unknown } | Error | null = () => null): ZapiResponder => (path) => {
  if (path === "/status") return { status: 200, body: { connected: true } };
  if (path === "/device") return { status: 200, body: { phone: "5521988910018" } };
  return extra(path) ?? { status: 200, body: { messageId: `ID-${++seq}` } };
};

describe("envio com anexo", () => {
  it("sem anexo, nada muda: só texto", async () => {
    const { id } = await campanha(1);
    await motor().ticks(2);
    expect(endpoints()).toEqual(["/send-text"]);
    expect((await estado(id)).enviados).toBe(1);
  });

  it("imagem: uma mensagem só, com o texto como legenda e o arquivo em base64", async () => {
    const { id } = await campanha(2, { nome: "oferta.png", mime: "image/png", dados: PNG });
    await motor().ticks(3);
    expect(endpoints()).toEqual(["/send-image", "/send-image"]);
    const c = chamadas()[0]!.body;
    expect(c.phone).toMatch(/^5521988911\d{3}$/);
    expect(c.image).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(["Olá Ana, veja!", "Olá Beto, veja!"]).toContain(c.caption);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 2, falhas: 0 });
    expect((await linhas(id)).every((l) => l.zapi_message_id)).toBe(true);
  });

  it("documento: usa a extensão no endereço e o nome original do arquivo", async () => {
    const { id } = await campanha(1, { nome: "Catálogo 2026.pdf", mime: "application/pdf", dados: PDF });
    await motor().ticks(2);
    expect(endpoints()).toEqual(["/send-document/pdf"]);
    expect(chamadas()[0]!.body).toMatchObject({ document: `data:application/pdf;base64,${PDF.toString("base64")}`, fileName: "Catálogo 2026.pdf", caption: "Olá Ana, veja!" });
    expect((await estado(id)).enviados).toBe(1);
  });

  it("áudio: o texto sai primeiro e o áudio depois; vale o id da mensagem de texto", async () => {
    zapi.responder(responde((ep) => (ep === "/send-text" ? { status: 200, body: { messageId: "TEXTO-1" } } : { status: 200, body: { messageId: "AUDIO-1" } })));
    const { id } = await campanha(1, { nome: "voz.mp3", mime: "audio/mpeg", dados: MP3 });
    await motor().ticks(2);
    expect(endpoints()).toEqual(["/send-text", "/send-audio"]);
    expect(chamadas()[1]!.body).toEqual({ phone: expect.stringMatching(/^55/), audio: `data:audio/mpeg;base64,${MP3.toString("base64")}` });
    const l = (await linhas(id))[0]!;
    expect(l).toMatchObject({ status: "enviada", zapi_message_id: "TEXTO-1" });
    expect(l.texto_enviado_em).not.toBeNull();
  });

  it("áudio: se o áudio falhar depois do texto, a nova tentativa manda SÓ o áudio (nunca repete o texto)", async () => {
    let audios = 0;
    zapi.responder(responde((ep) => (ep === "/send-audio" && ++audios === 1 ? { status: 503 } : null)));
    const { id } = await campanha(1, { nome: "voz.mp3", mime: "audio/mpeg", dados: MP3 });
    const m = motor();
    await m.tick();
    expect(await linhas(id)).toMatchObject([{ status: "pendente", tentativas: 1, ultimo_erro_codigo: "zapi_indisponivel" }]);
    expect((await linhas(id))[0]!.texto_enviado_em).not.toBeNull();
    await m.tick(61_000);
    expect(endpoints()).toEqual(["/send-text", "/send-audio", "/send-audio"]);
    expect(await linhas(id)).toMatchObject([{ status: "enviada", tentativas: 2 }]);
  });

  it("áudio: se o texto falhar, o áudio nem é enviado e o texto é que será tentado de novo", async () => {
    let textos = 0;
    zapi.responder(responde((ep) => (ep === "/send-text" && ++textos === 1 ? { status: 503 } : null)));
    const { id } = await campanha(1, { nome: "voz.mp3", mime: "audio/mpeg", dados: MP3 });
    const m = motor();
    await m.tick();
    expect(endpoints()).toEqual(["/send-text"]);
    expect((await linhas(id))[0]!.texto_enviado_em).toBeNull();
    await m.tick(61_000);
    expect(endpoints()).toEqual(["/send-text", "/send-text", "/send-audio"]);
  });

  it("áudio: 'reenviar falhas' depois de o áudio ter sido recusado reenvia só o áudio", async () => {
    let audios = 0;
    zapi.responder(responde((ep) => (ep === "/send-audio" && ++audios === 1 ? { status: 400 } : null)));
    const { id } = await campanha(1, { nome: "voz.mp3", mime: "audio/mpeg", dados: MP3 });
    const m = motor();
    await m.ticks(2);
    expect(await linhas(id)).toMatchObject([{ status: "falha", ultimo_erro_codigo: "rejeitada_pela_zapi" }]);
    expect((await api(vera, "POST", `/campanhas/${id}/reenviar-falhas`)).status).toBe(200);
    await m.ticks(2);
    expect(endpoints()).toEqual(["/send-text", "/send-audio", "/send-audio"]);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 1, falhas: 0 });
  });

  it("mídia que dá tempo esgotado não é repetida (pode ter saído)", async () => {
    zapi.responder(responde((ep) => (ep === "/send-image" ? Object.assign(new Error("t"), { name: "TimeoutError" }) : null)));
    const { id } = await campanha(1, { nome: "a.png", mime: "image/png", dados: PNG });
    const m = motor();
    await m.tick();
    await m.tick(120_000);
    expect(endpoints()).toEqual(["/send-image"]);
    expect(await linhas(id)).toMatchObject([{ status: "falha", ultimo_erro_codigo: "resultado_desconhecido" }]);
  });

  it("anexo removido com a campanha rodando: as mensagens seguintes saem só com texto", async () => {
    const { id, t } = await campanha(2, { nome: "a.png", mime: "image/png", dados: PNG });
    const m = motor();
    await m.tick();
    await api(vera, "DELETE", `/templates/${t}/anexo`);
    await m.ticks(2);
    expect(endpoints()).toEqual(["/send-image", "/send-text"]);
    expect((await estado(id)).enviados).toBe(2);
  });

  it("anexo trocado com a campanha rodando: a mensagem seguinte já usa o arquivo novo (cache invalidado)", async () => {
    const { t } = await campanha(2, { nome: "a.png", mime: "image/png", dados: PNG });
    const m = motor();
    await m.tick();
    await new Promise((r) => setTimeout(r, 15)); // garante carimbo de versão diferente
    expect((await api(vera, "PUT", `/templates/${t}/anexo`, { nome: "b.png", mime: "image/png", dados: PNG2.toString("base64") })).status).toBe(200);
    await m.tick();
    const imagens = chamadas().map((c) => c.body.image as string);
    expect(imagens[0]).toContain(PNG.toString("base64"));
    expect(imagens[1]).toContain(PNG2.toString("base64"));
  });
});
