// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { requireAuth } from "../http/api";
import { api, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";
import { campaignEventStream } from "./eventos";

let db: Db;
let s: Seed;
let vera: string;
let sidnei: string;
let admin: string;
const abertos: AbortController[] = [];

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
beforeEach(async () => {
  s = await seed(db);
  vera = await loginCookie("vera@exemplo.com");
  sidnei = await loginCookie("sidnei@exemplo.com");
  admin = await loginCookie("admin@exemplo.com");
});
afterEach(() => abertos.splice(0).forEach((a) => a.abort()));

const TIMING = { intervalMs: 30, keepAliveMs: 60_000, revalidateMs: 60_000 };

/** Abre o fluxo como um navegador faria (com o cookie) e devolve um leitor que acumula o texto recebido. */
async function conectar(cookie: string, timing: typeof TIMING & Record<string, number> = TIMING) {
  const ac = new AbortController();
  abertos.push(ac);
  const request = new Request("http://localhost/api/eventos", { headers: { cookie }, signal: ac.signal });
  const auth = await requireAuth(request, db);
  const res = campaignEventStream({ db, auth, request }, timing);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let texto = "";
  return {
    res,
    ac,
    get texto() {
      return texto;
    },
    /** Lê até o texto acumulado satisfazer `pred` (ou estoura o tempo). */
    async ate(pred: (t: string) => boolean, ms = 3000) {
      const fim = Date.now() + ms;
      while (!pred(texto)) {
        if (Date.now() > fim) throw new Error(`tempo esgotado; recebido até agora: ${JSON.stringify(texto)}`);
        const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), 100))]);
        if (r && r.value) texto += dec.decode(r.value);
        if (r && r.done) break;
      }
      return texto;
    },
  };
}

const criar = async (cookie: string, nome: string) => {
  const g = (await api(cookie, "POST", "/grupos", { nome: `G-${nome}` })).body.grupo.id as string;
  await api(cookie, "POST", `/grupos/${g}/contatos-manuais`, { nome: "Contato", telefone: "(21) 98891-1001" }); // campanha exige grupo com contatos
  const t = (await api(cookie, "POST", "/templates", { nome: `T-${nome}`, conteudo: "Oi" })).body.template.id as string;
  return (await api(cookie, "POST", "/campanhas", { nome, grupoIds: [g], templateId: t, modo: "manual" })).body.campanha.id as string;
};

describe("atualização em tempo real (SSE)", () => {
  it("exige login", async () => {
    expect((await api(null, "GET", "/eventos")).status).toBe(401);
  });

  it("abre com os cabeçalhos certos e avisa 'pronto'", async () => {
    const c = await conectar(vera);
    expect(c.res.headers.get("content-type")).toContain("text/event-stream");
    expect(c.res.headers.get("cache-control")).toContain("no-cache");
    expect(await c.ate((t) => t.includes("event: pronto"))).toContain("retry: 3000");
  });

  it("avisa, só com o id, quando uma campanha do escopo muda", async () => {
    const id = await criar(vera, "Camp");
    const c = await conectar(vera);
    await c.ate((t) => t.includes("event: pronto"));
    await new Promise((r) => setTimeout(r, 120)); // deixa o 1º ciclo registrar o estado inicial
    await db.query("update campaigns set falhas = 1 where id = $1", [id]);
    const t = await c.ate((x) => x.includes("event: campanhas"));
    expect(t).toContain(`"ids":["${id}"]`);
    expect(t).not.toMatch(/Camp|falhas|enviados/); // só o id: os dados vêm das rotas normais, com controle de acesso
  });

  it("não avisa sobre campanhas de outro setor; o ADMIN recebe de todos", async () => {
    const id = await criar(vera, "DeVendas");
    const doSuporte = await conectar(sidnei);
    const doAdmin = await conectar(admin);
    await doSuporte.ate((t) => t.includes("event: pronto"));
    await doAdmin.ate((t) => t.includes("event: pronto"));
    await new Promise((r) => setTimeout(r, 120));
    await db.query("update campaigns set falhas = 1 where id = $1", [id]);
    await doAdmin.ate((t) => t.includes(id));
    await new Promise((r) => setTimeout(r, 200));
    expect(doSuporte.texto).not.toContain(id);
  });

  it("limita as conexões por usuário e libera a vaga quando uma fecha", async () => {
    const conexoes = [];
    for (let i = 0; i < 5; i++) conexoes.push(await conectar(vera));
    await expect(conectar(vera)).rejects.toMatchObject({ status: 429, code: "muitas_conexoes" });
    conexoes[0]!.ac.abort();
    await new Promise((r) => setTimeout(r, 50));
    await expect(conectar(vera)).resolves.toBeTruthy();
    await expect(conectar(sidnei)).resolves.toBeTruthy(); // o limite é por usuário
  });

  it("encerra o fluxo quando a sessão deixa de valer", async () => {
    const c = await conectar(vera, { ...TIMING, revalidateMs: 30 });
    await c.ate((t) => t.includes("event: pronto"));
    await db.query("delete from sessions");
    expect(await c.ate((t) => t.includes("event: sessao_expirada"))).toContain("sessao_expirada");
  });

  it("manda um sinal de vida periódico para a conexão não cair", async () => {
    const c = await conectar(vera, { ...TIMING, keepAliveMs: 40 });
    expect(await c.ate((t) => t.includes(": ping"))).toContain(": ping");
  });
});
