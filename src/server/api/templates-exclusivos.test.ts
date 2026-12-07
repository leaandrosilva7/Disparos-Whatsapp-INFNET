// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, fone, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";
import { apiHandler } from "./router";

let db: Db;
let s: Seed;
let admin: string; // ADMIN: atua no setor TI
let ana: string; // operadora do setor TI (mesmo setor do ADMIN)
let vera: string; // Vendas
let vitor: string; // Vendas (colega da Vera)
let sidnei: string; // Suporte

const SENHA = "SenhaForte#2026";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("img")]);

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
beforeEach(async () => {
  s = await seed(db);
  admin = await loginCookie("admin@exemplo.com");
  vera = await loginCookie("vera@exemplo.com");
  sidnei = await loginCookie("sidnei@exemplo.com");
  // Mais duas pessoas, cada uma num setor onde já existe alguém (o cenário real: times com mais de uma pessoa).
  for (const [nome, email, setorId] of [["Ana Operadora", "ana@exemplo.com", s.setores.ti], ["Vitor Vendas", "vitor@exemplo.com", s.setores.vendas]] as const) {
    expect((await api(admin, "POST", "/admin/usuarios", { nome, email, senha: SENHA, setorId })).status).toBe(201);
  }
  // Pela API do ADMIN o usuário nasce com senha temporária; aqui já são pessoas que usam o sistema com senha própria.
  await db.query("update users set must_change_password = false where email in ('ana@exemplo.com', 'vitor@exemplo.com')");
  ana = await loginCookie("ana@exemplo.com", SENHA);
  vitor = await loginCookie("vitor@exemplo.com", SENHA);
});

type T = { id: string; nome: string; compartilhado: boolean; meu: boolean; podeEditar: boolean; criadoPorNome: string | null };
const criar = async (cookie: string, nome: string, extra: object = {}) => (await api(cookie, "POST", "/templates", { nome, conteudo: "Olá {{nome}}", ...extra })).body.template as T;
const lista = async (cookie: string) => (await api(cookie, "GET", "/templates")).body.templates as T[];
const nomes = async (cookie: string) => (await lista(cookie)).map((t) => t.nome).sort();
const baixar = (cookie: string, id: string) => apiHandler(new Request(`http://localhost/api/templates/${id}/anexo`, { headers: { cookie } }));
const campanhaCom = async (cookie: string, templateId: string) => {
  const g = (await api(cookie, "POST", "/grupos", { nome: `G${Math.random()}` })).body.grupo.id as string;
  await api(cookie, "POST", `/grupos/${g}/contatos-manuais`, { nome: "Contato", telefone: fone(1) });
  return api(cookie, "POST", "/campanhas", { nome: "C", grupoIds: [g], templateId, modo: "manual" });
};

describe("templates exclusivos de quem criou", () => {
  it("o que o ADMIN cria NÃO aparece para uma operadora do mesmo setor (o caso reportado)", async () => {
    const t = await criar(admin, "Só do admin");
    expect(t).toMatchObject({ compartilhado: false, meu: true, podeEditar: true });
    expect(await nomes(admin)).toEqual(["Só do admin"]);
    expect(await nomes(ana)).toEqual([]);
  });

  it("para quem não é o dono o template simplesmente não existe: não edita, não exclui, não baixa anexo, não usa em campanha", async () => {
    const t = await criar(admin, "Privado");
    await api(admin, "PUT", `/templates/${t.id}/anexo`, { nome: "a.png", mime: "image/png", dados: PNG.toString("base64") });
    expect((await api(ana, "PUT", `/templates/${t.id}`, { nome: "Roubado", conteudo: "x" })).status).toBe(404);
    expect((await api(ana, "DELETE", `/templates/${t.id}`)).status).toBe(404);
    expect((await baixar(ana, t.id)).status).toBe(404);
    expect((await api(ana, "PUT", `/templates/${t.id}/anexo`, { nome: "b.png", mime: "image/png", dados: PNG.toString("base64") })).status).toBe(404);
    const c = await campanhaCom(ana, t.id);
    expect(c.status).toBe(400);
    expect(c.body.error.message).toBe("O template selecionado não existe.");
    expect((await baixar(admin, t.id)).status).toBe(200); // o dono continua com tudo
  });

  it("outro setor nunca vê, nem de template compartilhado", async () => {
    await criar(vera, "Da Vera", { compartilhado: true });
    expect(await nomes(sidnei)).toEqual([]);
    expect(await nomes(vitor)).toEqual(["Da Vera"]); // o colega de setor vê
  });
});

describe("compartilhar com o setor", () => {
  it("o colega vê e usa, sabe de quem é, mas não pode alterar; o id do dono não vaza", async () => {
    const t = await criar(vera, "Oferta da Vera", { compartilhado: true });
    await api(vera, "PUT", `/templates/${t.id}/anexo`, { nome: "a.png", mime: "image/png", dados: PNG.toString("base64") });
    const visto = (await lista(vitor))[0]!;
    expect(visto).toMatchObject({ nome: "Oferta da Vera", compartilhado: true, meu: false, podeEditar: false, criadoPorNome: "Vera Vendas" });
    expect(JSON.stringify(await lista(vitor))).not.toContain(s.operadores.vendas.id);

    // usa em campanha e vê a imagem na prévia
    expect((await campanhaCom(vitor, t.id)).status).toBe(201);
    expect((await baixar(vitor, t.id)).status).toBe(200);

    // mas não altera nada: 403 (ele enxerga o template, então não é "não encontrado")
    const put = await api(vitor, "PUT", `/templates/${t.id}`, { nome: "Meu agora", conteudo: "x" });
    expect(put.status).toBe(403);
    expect(put.body.error.message).toMatch(/é de Vera Vendas: só quem o criou/);
    expect((await api(vitor, "DELETE", `/templates/${t.id}`)).status).toBe(403);
    expect((await api(vitor, "PUT", `/templates/${t.id}/anexo`, { nome: "b.png", mime: "image/png", dados: PNG.toString("base64") })).status).toBe(403);
    expect((await api(vitor, "DELETE", `/templates/${t.id}/anexo`)).status).toBe(403);
  });

  it("o dono liga e desliga o compartilhamento; editar sem informar mantém o que estava", async () => {
    const t = await criar(vera, "Alterna");
    expect(await nomes(vitor)).toEqual([]);
    await api(vera, "PUT", `/templates/${t.id}`, { nome: "Alterna", conteudo: "Oi", compartilhado: true });
    expect(await nomes(vitor)).toEqual(["Alterna"]);
    await api(vera, "PUT", `/templates/${t.id}`, { nome: "Alterna", conteudo: "Oi de novo" }); // sem o campo: mantém
    expect((await lista(vitor))[0]!.compartilhado).toBe(true);
    await api(vera, "PUT", `/templates/${t.id}`, { nome: "Alterna", conteudo: "Oi", compartilhado: false });
    expect(await nomes(vitor)).toEqual([]);
  });

  it("não deixa tornar exclusivo debaixo de uma campanha em aberto de OUTRA pessoa; libera quando ela termina", async () => {
    const t = await criar(vera, "Em uso", { compartilhado: true });
    const camp = (await campanhaCom(vitor, t.id)).body.campanha.id as string;
    const r = await api(vera, "PUT", `/templates/${t.id}`, { nome: "Em uso", conteudo: "Oi", compartilhado: false });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("template_em_uso");
    expect((await lista(vitor))[0]!.compartilhado).toBe(true); // nada mudou
    await api(vitor, "POST", `/campanhas/${camp}/cancelar`);
    expect((await api(vera, "PUT", `/templates/${t.id}`, { nome: "Em uso", conteudo: "Oi", compartilhado: false })).status).toBe(200);
  });

  it("campanhas da própria dona não impedem de tornar exclusivo", async () => {
    const t = await criar(vera, "Minha");
    await api(vera, "PUT", `/templates/${t.id}`, { nome: "Minha", conteudo: "Oi", compartilhado: true });
    await campanhaCom(vera, t.id);
    expect((await api(vera, "PUT", `/templates/${t.id}`, { nome: "Minha", conteudo: "Oi", compartilhado: false })).status).toBe(200);
  });
});

describe("nomes e templates antigos", () => {
  it("o nome é único por dono: duas pessoas podem ter 'Oferta', mas a mesma pessoa não repete", async () => {
    expect((await api(vera, "POST", "/templates", { nome: "Oferta", conteudo: "A" })).status).toBe(201);
    expect((await api(vitor, "POST", "/templates", { nome: "Oferta", conteudo: "B" })).status).toBe(201);
    const dup = await api(vera, "POST", "/templates", { nome: "OFERTA", conteudo: "C" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("template_duplicado");
  });

  it("templates que já existiam antes (compartilhados) continuam visíveis ao setor", async () => {
    // Como ficaram após a migration: com dono, mas compartilhados.
    await db.query("insert into templates (account_id, nome, conteudo, criado_por, compartilhado) values ($1, 'Antigo', 'Oi', $2, true)", [s.setores.vendas, s.operadores.vendas.id]);
    expect(await nomes(vitor)).toEqual(["Antigo"]);
  });

  it("template sem dono (dono removido) é visível e editável por todo o setor", async () => {
    const r = await db.query<{ id: string }>("insert into templates (account_id, nome, conteudo, criado_por, compartilhado) values ($1, 'Sem dono', 'Oi', null, false) returning id", [s.setores.vendas]);
    const id = r.rows[0]!.id;
    expect((await lista(vitor))[0]).toMatchObject({ nome: "Sem dono", podeEditar: true, meu: false });
    expect((await api(vitor, "PUT", `/templates/${id}`, { nome: "Sem dono", conteudo: "Editado por Vitor" })).status).toBe(200);
    expect((await api(sidnei, "PUT", `/templates/${id}`, { nome: "x", conteudo: "y" })).status).toBe(404); // outro setor não
  });

  it("o nome do template privado de outra pessoa não vaza por erro de duplicidade", async () => {
    await criar(vera, "Segredo");
    expect((await api(vitor, "POST", "/templates", { nome: "Segredo", conteudo: "meu" })).status).toBe(201);
  });
});
