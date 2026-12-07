// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";
import { apiHandler } from "./router";

let db: Db;
let s: Seed;
let vera: string;
let sidnei: string;
let admin: string;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
beforeEach(async () => {
  s = await seed(db);
  vera = await loginCookie("vera@exemplo.com");
  sidnei = await loginCookie("sidnei@exemplo.com");
  admin = await loginCookie("admin@exemplo.com");
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("conteudo-de-imagem")]);
const PDF = Buffer.from("%PDF-1.7\n conteudo de pdf");
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.from([0x04, 0, 0, 0]), Buffer.from("audio")]);
const b64 = (b: Buffer) => b.toString("base64");

const novoTemplate = async (cookie = vera, nome = `T${Math.random()}`) => (await api(cookie, "POST", "/templates", { nome, conteudo: "Olá {{nome}}" })).body.template.id as string;
const anexar = (cookie: string | null, id: string, nome: string, mime: string, dados: Buffer | string) =>
  api(cookie, "PUT", `/templates/${id}/anexo`, { nome, mime, dados: typeof dados === "string" ? dados : b64(dados) });
/** Baixa o anexo como bytes (o helper `api` só devolve texto). */
const baixar = (cookie: string | null, id: string) => apiHandler(new Request(`http://localhost/api/templates/${id}/anexo`, { headers: cookie ? { cookie } : {} }));

describe("anexo de template", () => {
  it("salva o anexo, mostra os metadados (sem o arquivo) na lista e troca por outro", async () => {
    const id = await novoTemplate();
    const r = await anexar(vera, id, "oferta.png", "image/png", PNG);
    expect(r.status).toBe(200);
    expect(r.body.anexo).toEqual({ tipo: "imagem", nome: "oferta.png", extensao: "png", tamanho: PNG.length });
    const lista = (await api(vera, "GET", "/templates")).body.templates as { id: string; anexo: unknown }[];
    expect(lista.find((t) => t.id === id)!.anexo).toEqual({ tipo: "imagem", nome: "oferta.png", extensao: "png", tamanho: PNG.length });
    expect(JSON.stringify(lista)).not.toContain(b64(PNG)); // a lista nunca carrega o arquivo

    expect((await anexar(vera, id, "Catálogo.pdf", "application/pdf", PDF)).body.anexo).toMatchObject({ tipo: "documento", extensao: "pdf" });
    expect((await db.query("select 1 from template_attachments")).rowCount).toBe(1); // trocou, não acumulou
  });

  it("um template sem anexo vem com anexo nulo e editar o texto preserva o anexo", async () => {
    const id = await novoTemplate();
    expect(((await api(vera, "GET", "/templates")).body.templates as { anexo: unknown }[])[0]!.anexo).toBeNull();
    await anexar(vera, id, "a.png", "image/png", PNG);
    const r = await api(vera, "PUT", `/templates/${id}`, { nome: "Outro nome", conteudo: "Texto novo" });
    expect(r.body.template.anexo).toMatchObject({ nome: "a.png" });
  });

  it("baixa o arquivo igual ao enviado, com cabeçalhos que impedem o navegador de interpretá-lo", async () => {
    const id = await novoTemplate();
    await anexar(vera, id, "Relatório final.pdf", "application/pdf", PDF);
    const res = await baixar(vera, id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PDF);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="Relat_rio final\.pdf"; filename\*=UTF-8''Relat%C3%B3rio%20final\.pdf$/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("cache-control")).toContain("no-store");

    const img = await novoTemplate();
    await anexar(vera, img, "foto.png", "image/png", PNG);
    expect((await baixar(vera, img)).headers.get("content-disposition")).toMatch(/^inline;/); // imagem pode aparecer na tela
  });

  it("recusa extensão fora da lista, tipo que não combina, conteúdo trocado de nome, base64 inválido e arquivo vazio", async () => {
    const id = await novoTemplate();
    const casos: [string, string, Buffer | string][] = [
      ["virus.exe", "application/x-msdownload", Buffer.from("MZ....")],
      ["pagina.html", "text/html", Buffer.from("<script>alert(1)</script>")],
      ["foto.png", "application/pdf", PNG], // mime não combina
      ["fake.pdf", "application/pdf", PNG], // é um PNG com nome de PDF
      ["audio.mp3", "audio/mpeg", PDF], // é um PDF com nome de MP3
      ["foto.png", "image/png", "isso não é base64!!"],
      ["foto.png", "image/png", "abc"], // tamanho inválido de base64
      ["foto.png", "image/png", ""],
    ];
    for (const [nome, mime, dados] of casos) {
      const r = await anexar(vera, id, nome, mime, dados);
      expect(r.status, nome).toBe(400);
    }
    expect((await db.query("select 1 from template_attachments")).rowCount).toBe(0);
  });

  it("respeita o limite de tamanho do tipo (imagem 5 MB; documento 10 MB)", async () => {
    const id = await novoTemplate();
    const grande = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const r = await anexar(vera, id, "grande.png", "image/png", grande);
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/limite de 5,0 MB/);
    const quase = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 - PNG.length)]); // exatamente 5 MB
    expect((await anexar(vera, id, "limite.png", "image/png", quase)).status).toBe(200);
    expect((await anexar(vera, id, "som.mp3", "audio/mpeg", MP3)).body.anexo).toMatchObject({ tipo: "audio" });
  });

  it("isola por setor: outro setor não vê, baixa, troca nem remove; sem login, 401", async () => {
    const id = await novoTemplate();
    await anexar(vera, id, "a.png", "image/png", PNG);
    expect((await anexar(sidnei, id, "b.png", "image/png", PNG)).status).toBe(404);
    expect((await baixar(sidnei, id)).status).toBe(404);
    expect((await api(sidnei, "DELETE", `/templates/${id}/anexo`)).status).toBe(404);
    expect((await baixar(null, id)).status).toBe(401);
    expect((await anexar(null, id, "b.png", "image/png", PNG)).status).toBe(401);
    // o ADMIN atua no próprio setor (TI): também não mexe no template de Vendas
    expect((await anexar(admin, id, "b.png", "image/png", PNG)).status).toBe(404);
    expect((await baixar(vera, id)).status).toBe(200);
  });

  it("remove o anexo; remover de novo ou baixar depois dá 404", async () => {
    const id = await novoTemplate();
    await anexar(vera, id, "a.png", "image/png", PNG);
    expect((await api(vera, "DELETE", `/templates/${id}/anexo`)).status).toBe(200);
    expect((await api(vera, "DELETE", `/templates/${id}/anexo`)).status).toBe(404);
    expect((await baixar(vera, id)).status).toBe(404);
    expect(((await api(vera, "GET", "/templates")).body.templates as { anexo: unknown }[])[0]!.anexo).toBeNull();
  });

  it("excluir o template leva o anexo junto", async () => {
    const id = await novoTemplate();
    await anexar(vera, id, "a.png", "image/png", PNG);
    expect((await api(vera, "DELETE", `/templates/${id}`)).status).toBe(200);
    expect((await db.query("select 1 from template_attachments")).rowCount).toBe(0);
  });

  it("o banco garante a coerência entre o tamanho informado e o arquivo", async () => {
    const id = await novoTemplate();
    await expect(
      db.query("insert into template_attachments (template_id, account_id, tipo, nome, mime, extensao, tamanho, conteudo) values ($1, $2, 'imagem', 'a.png', 'image/png', 'png', 999, $3)", [id, s.setores.vendas, PNG]),
    ).rejects.toThrow();
  });

  it("registra na auditoria quem anexou e removeu, sem o nome do arquivo nem o conteúdo", async () => {
    const id = await novoTemplate(vera, "Modelo com anexo");
    await anexar(vera, id, "segredo-do-cliente.png", "image/png", PNG);
    await api(vera, "DELETE", `/templates/${id}/anexo`);
    const itens = (await api(admin, "GET", "/admin/auditoria?limite=50")).body.itens as { acao: string; descricao: string; usuarioNome: string }[];
    expect(itens.find((x) => x.acao === "template.anexar")).toMatchObject({ descricao: "Anexou um arquivo ao template “Modelo com anexo”", usuarioNome: "Vera Vendas" });
    expect(itens.find((x) => x.acao === "template.remover_anexo")!.descricao).toBe("Removeu o anexo do template “Modelo com anexo”");
    expect(JSON.stringify(itens)).not.toContain("segredo-do-cliente");
  });
});
