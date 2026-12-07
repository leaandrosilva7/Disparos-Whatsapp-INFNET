// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { zapiData } from "../data/zapi";
import { decryptField, encryptField } from "../services/zapi-crypto";
import { CRED, conectarInstancia, hs, loginCookie, openTestDb, seed, stubZapi, zapiConectada, type Seed, type ZapiResponder } from "../testing/harness";
import { api } from "../testing/harness";
import { API_ROUTES } from "./router";

let db: Db;
let s: Seed;
let adm: string;
let vendas: string;
let suporte: string;
let zapi: ReturnType<typeof stubZapi>;
let vid: string;

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);

beforeEach(async () => {
  s = await seed(db);
  zapi = stubZapi();
  [adm, vendas, suporte] = await Promise.all([loginCookie("admin@exemplo.com"), loginCookie("vera@exemplo.com"), loginCookie("sidnei@exemplo.com")]);
  vid = s.operadores.vendas.id;
});

const put = (userId: string, body: object, cookie = adm) => api(cookie, "PUT", `/admin/usuarios/${userId}/instancia-zapi`, body);
const testar = (userId: string, cookie = adm) => api(cookie, "POST", `/admin/usuarios/${userId}/instancia-zapi/testar`, {});
const estado = async (userId = vid) => (await api(adm, "GET", `/admin/usuarios/${userId}/instancia-zapi`)).body.instanciaZapi;
const responde = (r: ZapiResponder) => zapi.responder(r);

describe("cadastro e edição das credenciais", () => {
  it("sem instância o estado é 'não configurada'; ao salvar fica 'aguardando validação'", async () => {
    expect(await estado()).toMatchObject({ configurada: false, status: "nao_configurada", validada: false });
    const r = await put(vid, CRED());
    expect(r.status).toBe(200);
    expect(r.body.instanciaZapi).toMatchObject({ configurada: true, status: "aguardando_validacao", validada: false, numero: null });
    expect(zapi.calls).toHaveLength(0); // salvar não consulta a Z-API
  });

  it("exige os três campos no primeiro cadastro e valida o formato", async () => {
    expect((await put(vid, { instanceId: CRED().instanceId })).body.error.code).toBe("credenciais_incompletas");
    expect((await put(vid, { ...CRED(), instanceId: "../../x" })).body.error.code).toBe("credencial_invalida");
    expect((await put(vid, { ...CRED(), clientToken: "tem espaço" })).body.error.code).toBe("credencial_invalida");
    expect((await put(vid, { ...CRED(), extra: 1 })).status).toBe(400);
    expect(await estado()).toMatchObject({ configurada: false });
  });

  it("nenhuma resposta da API contém ID, token ou Client-Token", async () => {
    const c = CRED();
    const respostas = [await put(vid, c), await testar(vid), await api(adm, "GET", `/admin/usuarios/${vid}/instancia-zapi`), await api(adm, "GET", "/admin/usuarios"), await api(vendas, "GET", "/conta/whatsapp")];
    for (const r of respostas) {
      const txt = JSON.stringify(r.body);
      for (const seg of [c.instanceId, c.token, c.clientToken]) expect(txt).not.toContain(seg);
      expect(txt).not.toMatch(/cifrado/i);
    }
  });

  it("as credenciais ficam cifradas no banco (nada em texto claro) e só decifram para o usuário/campo certos", async () => {
    const c = CRED();
    await put(vid, c);
    const row = (await db.query<Record<string, string>>("select * from zapi_instances where user_id = $1", [vid])).rows[0]!;
    const bruto = JSON.stringify(row);
    for (const seg of [c.instanceId, c.token, c.clientToken]) expect(bruto).not.toContain(seg);
    const key = Buffer.from("0123456789abcdef".repeat(4), "hex");
    expect(decryptField(key, vid, "token", row["token_cifrado"]!)).toBe(c.token);
    expect(() => decryptField(key, s.operadores.suporte.id, "token", row["token_cifrado"]!)).toThrow(); // outro usuário
    expect(() => decryptField(key, vid, "client_token", row["token_cifrado"]!)).toThrow(); // outro campo
    expect(() => decryptField(Buffer.alloc(32, 7), vid, "token", row["token_cifrado"]!)).toThrow(); // outra chave
    expect(encryptField(key, vid, "token", c.token)).not.toBe(encryptField(key, vid, "token", c.token)); // IV aleatório
  });

  it("uma instância não pode ser compartilhada entre usuários (nem trocando maiúsculas/minúsculas)", async () => {
    await put(vid, CRED(1));
    const dup = await put(s.operadores.suporte.id, { ...CRED(2), instanceId: CRED(1).instanceId.toLowerCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("instancia_em_uso");
    expect((await db.query("select 1 from zapi_instances")).rowCount).toBe(1);
  });

  it("alterar qualquer credencial invalida a validação; repetir o mesmo valor não invalida", async () => {
    await put(vid, CRED(1));
    expect((await testar(vid)).body.instanciaZapi).toMatchObject({ status: "conectada", validada: true });
    expect((await put(vid, { token: CRED(1).token })).body.instanciaZapi).toMatchObject({ status: "conectada", validada: true }); // igual
    for (const campo of [{ token: CRED(9).token }, { clientToken: CRED(9).clientToken }, { instanceId: CRED(9).instanceId }]) {
      await testar(vid);
      const r = await put(vid, campo);
      expect(r.body.instanciaZapi, JSON.stringify(Object.keys(campo))).toMatchObject({ status: "aguardando_validacao", validada: false, numero: null, validadoEm: null });
    }
  });

  it("edição parcial mantém os campos omitidos (o teste usa as credenciais combinadas)", async () => {
    await put(vid, CRED(1));
    await put(vid, { token: CRED(5).token });
    await testar(vid);
    const url = zapi.calls[0]!.url;
    expect(url).toContain(CRED(1).instanceId);
    expect(url).toContain(CRED(5).token);
    expect(zapi.calls[0]!.clientToken).toBe(CRED(1).clientToken);
  });
});

describe("teste de conexão (requisição real à Z-API, aqui com transporte controlado)", () => {
  it("conectada: valida, guarda o número da instância e usa os endpoints/headers esperados", async () => {
    await put(vid, CRED());
    const r = await testar(vid);
    expect(r.body.instanciaZapi).toMatchObject({ status: "conectada", validada: true, numero: "+5521988910018", mensagem: null });
    expect(zapi.calls.map((c) => c.url)).toEqual([
      `https://api.z-api.io/instances/${CRED().instanceId}/token/${CRED().token}/status`,
      `https://api.z-api.io/instances/${CRED().instanceId}/token/${CRED().token}/device`,
    ]);
    expect(zapi.calls[0]!.clientToken).toBe(CRED().clientToken);
  });

  it("número indisponível não impede a validação", async () => {
    responde((p) => (p === "/status" ? { status: 200, body: { connected: true } } : { status: 500 }));
    await put(vid, CRED());
    expect((await testar(vid)).body.instanciaZapi).toMatchObject({ status: "conectada", validada: true, numero: null });
  });

  it("instância existe mas desconectada: estado 'desconectada', não validada", async () => {
    responde(() => ({ status: 200, body: { connected: false, error: "You need to restore the session" } }));
    await put(vid, CRED());
    const r = (await testar(vid)).body.instanciaZapi;
    expect(r).toMatchObject({ status: "desconectada", validada: false });
    expect(r.mensagem).toMatch(/QR Code/);
  });

  it.each([
    [{ status: 401, body: { error: "x" } }, "credenciais_recusadas", /recusou as credenciais/],
    [{ status: 404 }, "credenciais_recusadas", /recusou as credenciais/],
    [{ status: 429 }, "limite_requisicoes", /limitou/],
    [{ status: 503 }, "zapi_indisponivel", /problemas/],
    [{ status: 200, body: { qualquer: "coisa" } }, "resposta_invalida", /formato inesperado/],
    [new Error("fetch failed"), "rede", /não conseguiu se conectar/],
    [Object.assign(new Error("t"), { name: "TimeoutError" }), "timeout", /a tempo/],
  ] as const)("falha %# vira 'erro' com mensagem compreensível e permite testar de novo", async (resposta, codigo, msg) => {
    responde(() => resposta);
    await put(vid, CRED());
    const r = (await testar(vid)).body.instanciaZapi;
    expect(r).toMatchObject({ status: "erro", validada: false });
    expect(r.mensagem).toMatch(msg);
    expect((await db.query<{ erro_codigo: string }>("select erro_codigo from zapi_instances")).rows[0]!.erro_codigo).toBe(codigo);
    responde(zapiConectada); // ADMIN corrige e testa novamente
    expect((await testar(vid)).body.instanciaZapi).toMatchObject({ status: "conectada", validada: true, mensagem: null });
  });

  it("reconsulta de uma instância já validada reflete a mudança real (conectada -> desconectada)", async () => {
    await conectarInstancia(db, s.admin, vid);
    responde(() => ({ status: 200, body: { connected: false } }));
    expect((await testar(vid)).body.instanciaZapi).toMatchObject({ status: "desconectada", validada: true });
    expect((await api(adm, "GET", "/admin/usuarios")).body.usuarios.find((u: { id: string }) => u.id === vid).instanciaZapi.status).toBe("desconectada");
  });

  it("sem instância cadastrada, testar dá 409; usuário inexistente dá 404", async () => {
    expect((await testar(vid)).body.error.code).toBe("instancia_nao_configurada");
    expect((await testar("00000000-0000-4000-8000-000000000042")).status).toBe(404);
  });

  it("resultado de um teste iniciado antes de uma troca de credenciais é descartado", async () => {
    await put(vid, CRED(1));
    responde(() => {
      void put(vid, { token: CRED(7).token }); // troca simultânea (assíncrona)
      return zapiConectada("/status", { url: "", clientToken: null });
    });
    const r = await testar(vid);
    await new Promise((res) => setTimeout(res, 50));
    if (r.status === 409) expect(r.body.error.code).toBe("credenciais_alteradas");
    expect((await estado()).validada).toBe(false);
  });

  it("sem ZAPI_ENCRYPTION_KEY nada é gravado e o ADMIN recebe 503 claro", async () => {
    const k = process.env["ZAPI_ENCRYPTION_KEY"];
    delete process.env["ZAPI_ENCRYPTION_KEY"];
    try {
      const r = await put(vid, CRED());
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe("zapi_chave_ausente");
      expect((await db.query("select 1 from zapi_instances")).rowCount).toBe(0);
    } finally {
      process.env["ZAPI_ENCRYPTION_KEY"] = k!;
    }
  });
});

describe("permissões e isolamento", () => {
  it("OPERADOR não vê, cadastra, edita nem testa instâncias (403); só enxerga o próprio número/aptidão", async () => {
    await conectarInstancia(db, s.admin, vid);
    const rotas = API_ROUTES.filter((r) => r.path.includes("instancia-zapi"));
    expect(rotas.length).toBe(4);
    for (const r of rotas) {
      const res = await api(vendas, r.method, r.path.replace(":id", vid), r.method === "GET" ? undefined : {});
      expect(res.status, `${r.method} ${r.path}`).toBe(403);
    }
    expect((await api(suporte, "GET", `/admin/usuarios/${vid}/instancia-zapi`)).status).toBe(403);
    expect((await api(vendas, "GET", "/conta/whatsapp")).body).toEqual({ numero: "+5521988910018", apta: true });
  });

  it("a listagem de usuários traz o estado de cada instância; o ADMIN também pode ter a sua", async () => {
    await conectarInstancia(db, s.admin, vid, 1);
    await conectarInstancia(db, s.admin, s.admin.id, 2);
    const lista: { id: string; instanciaZapi: { status: string } }[] = (await api(adm, "GET", "/admin/usuarios")).body.usuarios;
    const st = (id: string) => lista.find((u) => u.id === id)!.instanciaZapi.status;
    expect(st(vid)).toBe("conectada");
    expect(st(s.admin.id)).toBe("conectada");
    expect(st(s.operadores.suporte.id)).toBe("nao_configurada");
  });
});

describe("desvincular instância", () => {
  const del = (userId: string, cookie = adm) => api(cookie, "DELETE", `/admin/usuarios/${userId}/instancia-zapi`);

  it("o ADMIN desvincula: apaga as credenciais, volta a 'não configurada' e permite refazer várias vezes", async () => {
    for (let i = 0; i < 3; i++) {
      await conectarInstancia(db, s.admin, vid);
      expect((await estado()).status).toBe("conectada");
      const r = await del(vid);
      expect(r.status).toBe(200);
      expect(r.body.instanciaZapi).toMatchObject({ configurada: false, status: "nao_configurada", numero: null });
      expect((await db.query("select 1 from zapi_instances")).rowCount).toBe(0);
    }
    expect((await api(vendas, "GET", "/conta/whatsapp")).body).toEqual({ numero: null, apta: false });
  });

  it("desvincular libera a instância para outro usuário e bloqueia novos disparos do antigo", async () => {
    await conectarInstancia(db, s.admin, vid, 1);
    await del(vid);
    expect((await put(s.operadores.suporte.id, CRED(1))).status).toBe(200); // o mesmo ID agora pode ir para outro usuário
    const g = (await api(vendas, "POST", "/grupos", { nome: "G" })).body.grupo;
    await api(vendas, "POST", `/grupos/${g.id}/contatos`, hs(["1001"]));
    const t = (await api(vendas, "POST", "/templates", { nome: "T", conteudo: "Oi" })).body.template;
    const c = (await api(vendas, "POST", "/campanhas", { nome: "C", grupoIds: [g.id], templateId: t.id, modo: "manual" })).body.campanha;
    expect((await api(vendas, "POST", `/campanhas/${c.id}/iniciar`, {})).body.error.code).toBe("instancia_nao_configurada");
  });

  it("sem instância dá 404; OPERADOR não desvincula (403)", async () => {
    expect((await del(vid)).status).toBe(404);
    await conectarInstancia(db, s.admin, vid);
    expect((await del(vid, vendas)).status).toBe(403);
    expect((await estado()).status).toBe("conectada");
  });
});

describe("regras dos disparos (backend)", () => {
  async function rascunho(cookie: string, nome = "Camp") {
    const g = (await api(cookie, "POST", "/grupos", { nome: `G ${nome}` })).body.grupo;
    await api(cookie, "POST", `/grupos/${g.id}/contatos`, hs(["1001"]));
    const t = (await api(cookie, "POST", "/templates", { nome: `T ${nome}`, conteudo: "Oi {{nome}}" })).body.template;
    return (await api(cookie, "POST", "/campanhas", { nome, grupoIds: [g.id], templateId: t.id, modo: "manual" })).body.campanha.id as string;
  }
  const status = async (id: string) => (await db.query<{ status: string }>("select status from campaigns where id = $1", [id])).rows[0]!.status;

  it("sem instância configurada: iniciar é recusado e a campanha continua em Rascunho", async () => {
    const id = await rascunho(vendas);
    const r = await api(vendas, "POST", `/campanhas/${id}/iniciar`, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("instancia_nao_configurada");
    expect(await status(id)).toBe("Rascunho");
  });

  it("instância só salva (aguardando validação): recusado", async () => {
    await put(vid, CRED());
    const id = await rascunho(vendas);
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).body.error.code).toBe("instancia_indisponivel");
    expect(await status(id)).toBe("Rascunho");
  });

  it("instância validada: inicia; se a Z-API passa a dizer desconectada, a reconsulta na hora barra o disparo", async () => {
    await conectarInstancia(db, s.admin, vid);
    const id = await rascunho(vendas);
    responde(() => ({ status: 200, body: { connected: false } }));
    const barrada = await api(vendas, "POST", `/campanhas/${id}/iniciar`, {});
    expect(barrada.status).toBe(409);
    expect(barrada.body.error.code).toBe("instancia_indisponivel");
    expect(JSON.stringify(barrada.body)).not.toMatch(/QR|Z-API recusou/); // sem detalhes para o operador
    expect((await estado()).status).toBe("desconectada"); // e o estado real foi gravado
    expect(await status(id)).toBe("Rascunho");

    responde(zapiConectada);
    await testar(vid); // ADMIN regulariza
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).body.campanha.status).toBe("Em andamento");
  });

  it("erro na Z-API na hora de iniciar também barra; retomar segue a mesma regra", async () => {
    await conectarInstancia(db, s.admin, vid);
    const id = await rascunho(vendas);
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).status).toBe(200);
    await api(vendas, "POST", `/campanhas/${id}/pausar`, {});
    responde(() => ({ status: 503 }));
    expect((await api(vendas, "POST", `/campanhas/${id}/retomar`, {})).body.error.code).toBe("instancia_indisponivel");
    expect(await status(id)).toBe("Pausada");
    expect((await estado()).status).toBe("erro");
  });

  it("trocar uma credencial depois de validada volta a bloquear até novo teste bem-sucedido", async () => {
    await conectarInstancia(db, s.admin, vid);
    await put(vid, { token: CRED(8).token });
    const id = await rascunho(vendas);
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).body.error.code).toBe("instancia_indisponivel");
    await testar(vid);
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).status).toBe(200);
  });

  it("cada usuário dispara só com a PRÓPRIA instância: o ADMIN e o colega não iniciam campanha alheia", async () => {
    await conectarInstancia(db, s.admin, vid, 1);
    const id = await rascunho(vendas);
    await api(adm, "POST", "/admin/usuarios", { nome: "Colega", email: "colega@exemplo.com", senha: "senha-bem-segura-123", setorId: s.setores.vendas });
    const colegaId = (await db.query<{ id: string }>("select id from users where email = 'colega@exemplo.com'")).rows[0]!.id;
    await conectarInstancia(db, s.admin, colegaId, 2);
    const colega = await loginCookie("colega@exemplo.com");
    zapi.calls.length = 0;
    const r = await api(colega, "POST", `/campanhas/${id}/iniciar`, {});
    expect(r.status).toBe(403);
    expect(zapi.calls).toHaveLength(0); // a instância de ninguém foi usada
    expect(await status(id)).toBe("Rascunho");
    expect((await api(vendas, "POST", `/campanhas/${id}/iniciar`, {})).status).toBe(200);
    expect(zapi.calls[0]!.url).toContain(CRED(1).instanceId); // usou a instância do responsável
  });

  it("estado 'conectada' sem validação não existe no banco (restrição de integridade)", async () => {
    await put(vid, CRED());
    await expect(db.query("update zapi_instances set status = 'conectada', validado_em = null")).rejects.toThrow();
    expect((await zapiData.find(db, vid))!.status).toBe("aguardando_validacao");
  });
});
