// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, fone, hs, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";

let db: Db;
let s: Seed;
let vendas: string;
let suporte: string;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);

beforeEach(async () => {
  s = await seed(db);
  [vendas, suporte] = await Promise.all([loginCookie("vera@exemplo.com"), loginCookie("sidnei@exemplo.com")]);
});

const grupo = async (cookie: string, nome: string) => (await api(cookie, "POST", "/grupos", { nome })).body.grupo as { id: string };
const salvos = (accountId: string) => db.query<{ hubspot_id: string; nome: string; telefone: string; email: string; empresa: string }>(
  "select hubspot_id, nome, telefone, email, empresa from hubspot_contacts where account_id = $1 order by hubspot_id", [accountId]);

describe("contatos do HubSpot salvos no banco", () => {
  it("ao adicionar ao grupo, salva nome, telefone (E.164), e-mail e empresa na conta", async () => {
    const g = await grupo(vendas, "G");
    const r = await api(vendas, "POST", `/grupos/${g.id}/contatos`, {
      contatos: [{ id: "101", nome: "  Maria Souza ", telefone: "+55 21 98891-0018", email: " m@x.com ", empresa: "Acme" }],
    });
    expect(r.body).toEqual({ added: 1, ignored: 0 });
    expect((await salvos(s.setores.vendas)).rows).toEqual([{ hubspot_id: "101", nome: "Maria Souza", telefone: "+5521988910018", email: "m@x.com", empresa: "Acme" }]);
    expect((await api(vendas, "GET", "/contatos-hubspot")).body.contatos).toEqual([
      { id: "101", nome: "Maria Souza", telefone: "+55 21 98891-0018", email: "m@x.com", empresa: "Acme" },
    ]);
  });

  it("telefone inválido é ignorado e nada dele é salvo; os válidos do mesmo pedido entram", async () => {
    const g = await grupo(vendas, "G");
    const r = await api(vendas, "POST", `/grupos/${g.id}/contatos`, {
      contatos: [{ id: "1", nome: "Ok", telefone: fone(1) }, { id: "2", nome: "Fixo", telefone: "(21) 3333-4444" }, { id: "3", nome: "Vazio", telefone: "" }],
    });
    expect(r.body).toEqual({ added: 1, ignored: 2 });
    expect((await salvos(s.setores.vendas)).rows.map((x) => x.hubspot_id)).toEqual(["1"]);
    expect((await api(vendas, "GET", "/grupos")).body.grupos[0].contatoIds).toEqual(["1"]);
  });

  it("recusa id fora do padrão do HubSpot e corpo no formato antigo, sem gravar nada", async () => {
    const g = await grupo(vendas, "G");
    expect((await api(vendas, "POST", `/grupos/${g.id}/contatos`, hs(["12", "abc"]))).status).toBe(400);
    expect((await api(vendas, "POST", `/grupos/${g.id}/contatos`, { contatoIds: ["12"] })).status).toBe(400);
    expect((await api(vendas, "POST", `/grupos/${g.id}/contatos`, { contatos: [{ id: "1", nome: "A" }] })).status).toBe(400); // sem telefone
    expect((await db.query("select 1 from hubspot_contacts")).rowCount).toBe(0);
    expect((await db.query("select 1 from group_members")).rowCount).toBe(0);
  });

  it("reenviar o contato atualiza os dados salvos (inclusive os de grupos antigos, que só tinham o id)", async () => {
    const g = await grupo(vendas, "G");
    await db.query("insert into group_members (group_id, hubspot_id) values ($1, '55')", [g.id]); // grupo criado antes desta mudança
    await api(vendas, "POST", `/grupos/${g.id}/contatos`, { contatos: [{ id: "55", nome: "Antigo", telefone: fone(1) }] });
    await api(vendas, "POST", `/grupos/${g.id}/contatos`, { contatos: [{ id: "55", nome: "Novo", telefone: fone(2) }] });
    const linhas = (await salvos(s.setores.vendas)).rows;
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ nome: "Novo", telefone: "+5521988911002" });
    expect((await api(vendas, "GET", "/grupos")).body.grupos[0].contatoIds).toEqual(["55"]);
  });

  it("cada conta guarda e enxerga só os seus (o mesmo id do HubSpot pode existir nas duas)", async () => {
    const gv = await grupo(vendas, "GV");
    const gs = await grupo(suporte, "GS");
    await api(vendas, "POST", `/grupos/${gv.id}/contatos`, { contatos: [{ id: "7", nome: "Da Vendas", telefone: fone(1) }] });
    await api(suporte, "POST", `/grupos/${gs.id}/contatos`, { contatos: [{ id: "7", nome: "Do Suporte", telefone: fone(2) }] });
    expect((await api(vendas, "GET", "/contatos-hubspot")).body.contatos.map((c: { nome: string }) => c.nome)).toEqual(["Da Vendas"]);
    expect((await api(suporte, "GET", "/contatos-hubspot")).body.contatos.map((c: { nome: string }) => c.nome)).toEqual(["Do Suporte"]);
    expect((await salvos(s.setores.vendas)).rows[0]!.nome).toBe("Da Vendas");
  });

  it("não grava nada ao tentar usar grupo de outro setor", async () => {
    const gs = await grupo(suporte, "GS");
    expect((await api(vendas, "POST", `/grupos/${gs.id}/contatos`, hs(["9"]))).status).toBe(404);
    expect((await db.query("select 1 from hubspot_contacts")).rowCount).toBe(0);
  });

  it("sem sessão, a rota de contatos salvos exige login", async () => {
    expect((await api(null, "GET", "/contatos-hubspot")).status).toBe(401);
  });

  it("ao remover do grupo (ou apagar o grupo), o contato salvo some se não estiver em outro grupo", async () => {
    const a = await grupo(vendas, "A");
    const b = await grupo(vendas, "B");
    await api(vendas, "POST", `/grupos/${a.id}/contatos`, hs(["1", "2"]));
    await api(vendas, "POST", `/grupos/${b.id}/contatos`, hs(["2"]));
    await api(vendas, "POST", `/grupos/${a.id}/contatos/remover`, { contatoIds: ["1", "2"] });
    expect((await salvos(s.setores.vendas)).rows.map((x) => x.hubspot_id)).toEqual(["2"]); // 1 saiu; 2 ainda está no grupo B
    expect((await api(vendas, "DELETE", `/grupos/${b.id}`)).status).toBe(200);
    expect((await salvos(s.setores.vendas)).rowCount).toBe(0);
  });
});
