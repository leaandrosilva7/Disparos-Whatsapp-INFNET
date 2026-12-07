// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, limparHubspot, loginCookie, openTestDb, seed, stubHubspot } from "../testing/harness";

let db: Db;
let vendas: string;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);

beforeEach(async () => {
  await seed(db);
  vendas = await loginCookie("vera@exemplo.com");
});
afterEach(limparHubspot);

const lista = { listId: "77", name: "Leads", processingType: "MANUAL", additionalProperties: { hs_list_size: "2" } };
const contato = (id: string, mobilephone: string | null) => ({
  id,
  archived: false,
  properties: { firstname: "Ana", lastname: "Souza", email: "a@x.com", phone: null, mobilephone, company: "Acme" },
});

describe("HubSpot pelo backend (o navegador nunca fala com o HubSpot)", () => {
  it("exige login", async () => {
    expect((await api(null, "GET", "/hubspot/listas")).status).toBe(401);
    expect((await api(null, "POST", "/hubspot/contatos", { ids: ["1"] })).status).toBe(401);
  });

  it("sem HUBSPOT_TOKEN no servidor responde 503 com mensagem clara (sem dados fictícios)", async () => {
    delete process.env["HUBSPOT_TOKEN"];
    const r = await api(vendas, "GET", "/hubspot/listas");
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("hubspot_nao_configurado");
  });

  it("busca listas com o token só no servidor e devolve no formato do app", async () => {
    const calls = stubHubspot(() => ({ status: 200, body: { lists: [lista], total: 1, hasMore: false, offset: 0 } }));
    const r = await api(vendas, "GET", "/hubspot/listas?q=lead");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ listas: [{ id: "77", nome: "Leads", tamanho: 2 }], total: 1, proximo: null });
    expect(calls[0]).toMatchObject({ path: "/crm/v3/lists/search", method: "POST", authorization: "Bearer token-de-teste-do-hubspot", body: { query: "lead", count: 50 } });
    expect(JSON.stringify(r.body)).not.toContain("token-de-teste");
  });

  it("lista os contatos de uma lista e valida o telefone (inválido vem marcado)", async () => {
    stubHubspot((c) =>
      c.path.startsWith("/crm/v3/lists/77/memberships")
        ? { status: 200, body: { results: [{ recordId: "1", membershipTimestamp: "x" }, { recordId: "2", membershipTimestamp: "x" }], paging: { next: { after: "abc" } }, total: 2 } }
        : { status: 200, body: { results: [contato("1", "+5521988910018"), contato("2", null)] } },
    );
    const r = await api(vendas, "GET", "/hubspot/listas/77/contatos");
    expect(r.status).toBe(200);
    expect(r.body.proximo).toBe("abc");
    expect(r.body.contatos).toEqual([
      { id: "1", nome: "Ana Souza", email: "a@x.com", empresa: "Acme", telefone: "+55 21 98891-0018" },
      { id: "2", nome: "Ana Souza", email: "a@x.com", empresa: "Acme", telefone: "", telefoneErro: "sem_telefone" },
    ]);
  });

  it("resolve contatos por id (ignora ids que não são do HubSpot) e valida a entrada", async () => {
    const calls = stubHubspot(() => ({ status: 200, body: { results: [contato("5", "+5521988910018")] } }));
    const r = await api(vendas, "POST", "/hubspot/contatos", { ids: ["5", "c1", "../x"] });
    expect(r.body.contatos.map((c: { id: string }) => c.id)).toEqual(["5"]);
    expect(calls[0]!.body.inputs).toEqual([{ id: "5" }]);
    expect((await api(vendas, "GET", "/hubspot/listas/abc/contatos")).status).toBe(400);
    expect((await api(vendas, "GET", "/hubspot/listas?offset=-1")).status).toBe(400);
    expect((await api(vendas, "POST", "/hubspot/contatos", { ids: "1" })).status).toBe(400);
  });

  it("traduz falhas do HubSpot em mensagens amigáveis, sem vazar detalhes", async () => {
    stubHubspot(() => ({ status: 401, body: { message: "segredo interno" } }));
    const r = await api(vendas, "GET", "/hubspot/listas");
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe("hubspot_token_invalido");
    expect(JSON.stringify(r.body)).not.toContain("segredo");
    stubHubspot(() => ({ status: 429 }));
    expect((await api(vendas, "GET", "/hubspot/listas")).status).toBe(429);
    stubHubspot(() => new Error("ECONNRESET https://api.hubapi.com/?token=x"));
    const f = await api(vendas, "GET", "/hubspot/listas");
    expect(f.status).toBe(502);
    expect(JSON.stringify(f.body)).not.toContain("ECONNRESET");
  });
});
