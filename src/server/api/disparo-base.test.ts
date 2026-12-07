// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { groupsData } from "../data/groups";
import type { Db } from "../db/client";
import { api, fone, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";

let db: Db;
let s: Seed;
let vendas: string;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);

beforeEach(async () => {
  s = await seed(db);
  vendas = await loginCookie("vera@exemplo.com");
});

const grupo = async (nome: string) => (await api(vendas, "POST", "/grupos", { nome })).body.grupo as { id: string };
const hubspot = (g: string, id: string, n: number, nome = `Contato ${id}`) =>
  api(vendas, "POST", `/grupos/${g}/contatos`, { contatos: [{ id, nome, telefone: fone(n) }] });
const manual = (g: string, n: number, nome = "Manual") => api(vendas, "POST", `/grupos/${g}/contatos-manuais`, { nome, telefone: fone(n) });

describe("destinatários lidos do banco (base do motor de disparos)", () => {
  it("junta contatos do HubSpot salvos e manuais, só do banco, na ordem em que entraram", async () => {
    const g = await grupo("G");
    await hubspot(g.id, "10", 1, "Ana");
    await manual(g.id, 2, "Beto");
    const r = await groupsData.listRecipients(db, [g.id]);
    expect(r).toEqual([
      { origem: "hubspot", refId: "10", nome: "Ana", telefone: "+5521988911001" },
      { origem: "manual", refId: expect.any(String), nome: "Beto", telefone: "+5521988911002" },
    ]);
  });

  it("não repete o mesmo telefone (em dois grupos, ou manual + HubSpot) e o total bate com a lista", async () => {
    const a = await grupo("A");
    const b = await grupo("B");
    await hubspot(a.id, "10", 1);
    await hubspot(b.id, "10", 1); // mesmo contato em dois grupos
    await hubspot(a.id, "11", 1); // outro id do HubSpot com o MESMO telefone
    await manual(b.id, 1); // manual com o mesmo telefone
    await manual(b.id, 3);
    const lista = await groupsData.listRecipients(db, [a.id, b.id]);
    expect(lista.map((x) => x.telefone).sort()).toEqual(["+5521988911001", "+5521988911003"]);
    expect(await groupsData.countUniqueContacts(db, [a.id, b.id])).toBe(2);
    const c = await api(vendas, "POST", "/campanhas", { nome: "C", grupoIds: [a.id, b.id], templateId: (await api(vendas, "POST", "/templates", { nome: "T", conteudo: "Oi {{nome}}" })).body.template.id, modo: "manual" });
    expect(c.body.campanha.totalContatos).toBe(2);
  });

  it("membros sem dados salvos (grupo antigo, só com o id) não contam como destinatários", async () => {
    const g = await grupo("Antigo");
    await db.query("insert into group_members (group_id, hubspot_id) values ($1, '99')", [g.id]);
    await hubspot(g.id, "10", 1);
    expect(await groupsData.countUniqueContacts(db, [g.id])).toBe(1);
    expect((await groupsData.listRecipients(db, [g.id])).map((x) => x.refId)).toEqual(["10"]);
  });

  it("sem grupos, nada", async () => {
    expect(await groupsData.listRecipients(db, [])).toEqual([]);
    expect(await groupsData.countUniqueContacts(db, [])).toBe(0);
  });
});

describe("registro de mensagens (migration 0005)", () => {
  const campanha = async () => {
    const g = await grupo("G");
    await hubspot(g.id, "10", 1);
    const t = (await api(vendas, "POST", "/templates", { nome: "T", conteudo: "Oi" })).body.template.id;
    return (await api(vendas, "POST", "/campanhas", { nome: "C", grupoIds: [g.id], templateId: t, modo: "manual" })).body.campanha.id as string;
  };
  const inserir = (id: string, telefone: string, extra = "") =>
    db.query(`insert into campaign_messages (campaign_id, telefone ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2 ${extra ? ", " + extra.split("=")[1] : ""})`, [id, telefone]);

  it("nasce pendente, com 0 tentativas, e a campanha começa com 0 falhas", async () => {
    const id = await campanha();
    await inserir(id, "+5521988911001");
    const m = (await db.query<{ status: string; tentativas: number }>("select status, tentativas from campaign_messages")).rows[0]!;
    expect(m).toEqual({ status: "pendente", tentativas: 0 });
    expect((await api(vendas, "GET", `/campanhas/${id}`)).body.campanha.falhas).toBe(0);
  });

  it("recusa telefone repetido na campanha, telefone inválido, status inválido e 'enviada' sem data", async () => {
    const id = await campanha();
    await inserir(id, "+5521988911001");
    await expect(inserir(id, "+5521988911001")).rejects.toThrow();
    await expect(inserir(id, "21988911002")).rejects.toThrow();
    await expect(inserir(id, "+5521988911003", "status='x'")).rejects.toThrow();
    await expect(inserir(id, "+5521988911004", "status='enviada'")).rejects.toThrow();
  });

  it("some junto com a campanha e o dashboard soma as falhas gravadas", async () => {
    const id = await campanha();
    await inserir(id, "+5521988911001");
    await db.query("update campaigns set falhas = 3, enviados = 5, entregues = 5 where id = $1", [id]);
    expect((await api(vendas, "GET", "/dashboard")).body.metricas).toMatchObject({ enviados: 5, entregues: 5, falhas: 3 });
    await db.query("delete from campaigns where id = $1", [id]);
    expect((await db.query("select 1 from campaign_messages")).rowCount).toBe(0);
  });
});
