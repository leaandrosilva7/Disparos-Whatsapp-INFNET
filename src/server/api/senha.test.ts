// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { generateTemporaryPassword } from "../services/password";
import { passwordProblem } from "../../lib/password-policy";
import { api, loginCookie, openTestDb, seed, type Seed } from "../testing/harness";
import { meHandler } from "./auth";

let db: Db;
let s: Seed;
let admin: string;
let vera: string;

const SENHA = "SenhaDaVera#2026"; // a do harness para a Vera é outra; usamos usuários criados aqui
const NOVA = "OutraSenhaBoa#99";

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
beforeEach(async () => {
  s = await seed(db);
  admin = await loginCookie("admin@exemplo.com");
  vera = await loginCookie("vera@exemplo.com");
});

const criar = async (nome: string, email: string, senha = SENHA) => {
  const r = await api(admin, "POST", "/admin/usuarios", { nome, email, senha, setorId: s.setores.vendas });
  expect(r.status).toBe(201);
  return r.body.usuario.id as string;
};
const login = async (email: string, senha: string) => {
  const raw = await (await import("./auth")).loginHandler(new Request("http://localhost:3000/api/auth/login", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ email, senha }) }));
  const body = await raw.json();
  return { status: raw.status, body, cookie: (raw.headers.get("set-cookie") ?? "").split(";")[0] ?? "" };
};
const eu = async (cookie: string) => (await (await meHandler(new Request("http://localhost:3000/api/auth/me", { headers: { cookie } }))).json()) as { user?: { trocaObrigatoria: boolean } };
const trocar = (cookie: string, senhaAtual: string, novaSenha: string) => api(cookie, "POST", "/conta/senha", { senhaAtual, novaSenha });

describe("o usuário troca a própria senha", () => {
  it("troca com sucesso: a nova funciona, a antiga não; a senha deixa de ser temporária", async () => {
    await criar("Carlos Novo", "carlos@exemplo.com");
    const c = await login("carlos@exemplo.com", SENHA);
    expect(c.body.user.trocaObrigatoria).toBe(true);
    expect((await trocar(c.cookie, SENHA, NOVA)).status).toBe(200);
    expect((await login("carlos@exemplo.com", SENHA)).status).toBe(401);
    const novo = await login("carlos@exemplo.com", NOVA);
    expect(novo.status).toBe(200);
    expect(novo.body.user.trocaObrigatoria).toBe(false);
    expect((await eu(c.cookie)).user!.trocaObrigatoria).toBe(false); // a sessão em uso continua e já reflete a troca
  });

  it("recusa senha atual errada (sem 401, para a tela não achar que a sessão caiu) e conta como tentativa", async () => {
    await criar("Dora", "dora@exemplo.com");
    const d = await login("dora@exemplo.com", SENHA);
    const r = await trocar(d.cookie, "errada-errada", NOVA);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("senha_atual_incorreta");
  });

  it("5 erros da senha atual bloqueiam novas tentativas por alguns minutos, mesmo com a senha certa", async () => {
    await criar("Edu", "edu@exemplo.com");
    const e = await login("edu@exemplo.com", SENHA);
    for (let i = 0; i < 5; i++) expect((await trocar(e.cookie, `errada-${i}-xxxx`, NOVA)).status).toBe(400);
    const r = await trocar(e.cookie, SENHA, NOVA);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("conta_bloqueada");
  });

  it("recusa nova senha fraca, igual à atual ou campos ausentes", async () => {
    await criar("Fabi", "fabi@exemplo.com");
    const f = await login("fabi@exemplo.com", SENHA);
    expect((await trocar(f.cookie, SENHA, "curta")).body.error.code).toBe("senha_fraca");
    expect((await trocar(f.cookie, SENHA, SENHA)).body.error.code).toBe("senha_repetida");
    expect((await api(f.cookie, "POST", "/conta/senha", { senhaAtual: SENHA })).status).toBe(400);
    expect((await api(f.cookie, "POST", "/conta/senha", {})).status).toBe(400);
    expect((await api(null, "POST", "/conta/senha", { senhaAtual: SENHA, novaSenha: NOVA })).status).toBe(401);
  });

  it("encerra as OUTRAS sessões do usuário e mantém a atual", async () => {
    await criar("Gabi", "gabi@exemplo.com");
    const a = await login("gabi@exemplo.com", SENHA);
    const b = await login("gabi@exemplo.com", SENHA); // outro navegador
    expect((await trocar(a.cookie, SENHA, NOVA)).status).toBe(200);
    expect((await api(a.cookie, "GET", "/templates")).status).toBe(200); // a sessão que trocou segue valendo
    expect((await api(b.cookie, "GET", "/templates")).status).toBe(401); // a outra caiu
  });

  it("fica na auditoria sem a senha", async () => {
    await criar("Hugo", "hugo@exemplo.com");
    const h = await login("hugo@exemplo.com", SENHA);
    await trocar(h.cookie, SENHA, NOVA);
    const itens = (await api(admin, "GET", "/admin/auditoria?acao=usuario.trocar_senha")).body.itens as { descricao: string; usuarioNome: string }[];
    expect(itens[0]).toMatchObject({ descricao: "Trocou a própria senha", usuarioNome: "Hugo" });
    expect(JSON.stringify(itens)).not.toContain(NOVA);
    expect(JSON.stringify(itens)).not.toContain(SENHA);
  });
});

describe("senha temporária obriga a trocar", () => {
  it("usuário criado pelo ADMIN só consegue trocar a senha; o resto do sistema responde 403 até lá", async () => {
    await criar("Iara", "iara@exemplo.com");
    const i = await login("iara@exemplo.com", SENHA);
    for (const [m, p] of [["GET", "/templates"], ["GET", "/campanhas"], ["GET", "/grupos"], ["GET", "/dashboard"], ["POST", "/grupos"], ["GET", "/eventos"]] as const) {
      const r = await api(i.cookie, m, p, m === "POST" ? { nome: "x" } : undefined);
      expect(r.status, `${m} ${p}`).toBe(403);
      expect(r.body.error.code).toBe("troca_de_senha_obrigatoria");
    }
    expect((await api(i.cookie, "GET", "/conta/whatsapp")).status).not.toBe(403); // o menu consulta o número
    expect((await trocar(i.cookie, SENHA, NOVA)).status).toBe(200);
    expect((await api(i.cookie, "GET", "/templates")).status).toBe(200); // liberado
  });

  it("quem já existia (senha própria) não é afetado", async () => {
    expect((await api(vera, "GET", "/templates")).status).toBe(200);
    expect((await eu(vera)).user!.trocaObrigatoria).toBe(false);
  });

  it("senha definida pelo ADMIN ao EDITAR o usuário também é temporária", async () => {
    const id = await criar("Joana", "joana@exemplo.com");
    const j = await login("joana@exemplo.com", SENHA);
    await trocar(j.cookie, SENHA, NOVA);
    expect((await eu((await login("joana@exemplo.com", NOVA)).cookie)).user!.trocaObrigatoria).toBe(false);
    expect((await api(admin, "PATCH", `/admin/usuarios/${id}`, { senha: "SenhaDoAdmin#123" })).status).toBe(200);
    const depois = await login("joana@exemplo.com", "SenhaDoAdmin#123");
    expect(depois.body.user.trocaObrigatoria).toBe(true);
    const lista = (await api(admin, "GET", "/admin/usuarios")).body.usuarios as { id: string; trocaPendente: boolean }[];
    expect(lista.find((u) => u.id === id)!.trocaPendente).toBe(true);
  });
});

describe("ADMIN gera senha temporária (recuperação de acesso)", () => {
  it("devolve a senha UMA vez, em formato legível; o usuário entra com ela e é obrigado a trocar; a antiga morre", async () => {
    const id = await criar("Kleber", "kleber@exemplo.com");
    const antes = await login("kleber@exemplo.com", SENHA);
    await trocar(antes.cookie, SENHA, NOVA);
    const k = await login("kleber@exemplo.com", NOVA);

    const r = await api(admin, "POST", `/admin/usuarios/${id}/senha-temporaria`);
    expect(r.status).toBe(200);
    expect(r.raw.headers.get("cache-control")).toBe("no-store");
    const temp = r.body.senhaTemporaria as string;
    expect(temp).toMatch(/^[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}$/);

    expect((await login("kleber@exemplo.com", NOVA)).status).toBe(401); // a senha antiga não vale mais
    expect((await api(k.cookie, "GET", "/templates")).status).toBe(401); // sessões abertas encerradas
    const novo = await login("kleber@exemplo.com", temp);
    expect(novo.status).toBe(200);
    expect(novo.body.user.trocaObrigatoria).toBe(true);
    expect((await api(novo.cookie, "GET", "/templates")).status).toBe(403);
    expect((await trocar(novo.cookie, temp, "SenhaFinalDoKleber#1")).status).toBe(200);
  });

  it("libera quem estava bloqueado por tentativas erradas", async () => {
    const id = await criar("Lara", "lara@exemplo.com");
    for (let i = 0; i < 5; i++) await login("lara@exemplo.com", `errada-${i}-xxxxx`);
    expect((await login("lara@exemplo.com", SENHA)).status).not.toBe(200); // bloqueada
    const temp = (await api(admin, "POST", `/admin/usuarios/${id}/senha-temporaria`)).body.senhaTemporaria as string;
    expect((await login("lara@exemplo.com", temp)).status).toBe(200);
  });

  it("só o ADMIN pode; não vale para si mesmo nem para usuário inexistente", async () => {
    const id = await criar("Marcos", "marcos@exemplo.com");
    expect((await api(vera, "POST", `/admin/usuarios/${id}/senha-temporaria`)).status).toBe(403);
    expect((await api(null, "POST", `/admin/usuarios/${id}/senha-temporaria`)).status).toBe(401);
    expect((await api(admin, "POST", `/admin/usuarios/${s.admin.id}/senha-temporaria`)).status).toBe(400);
    expect((await api(admin, "POST", "/admin/usuarios/00000000-0000-4000-8000-000000000000/senha-temporaria")).status).toBe(404);
  });

  it("fica na auditoria SEM a senha", async () => {
    const id = await criar("Nina", "nina@exemplo.com");
    const temp = (await api(admin, "POST", `/admin/usuarios/${id}/senha-temporaria`)).body.senhaTemporaria as string;
    const itens = (await api(admin, "GET", "/admin/auditoria?acao=usuario.senha_temporaria")).body.itens as { descricao: string }[];
    expect(itens[0]!.descricao).toBe("Gerou uma senha temporária para “Nina”");
    expect(JSON.stringify(itens)).not.toContain(temp);
  });
});

describe("gerador de senha temporária", () => {
  it("gera senhas que a própria política aceita, sem caracteres ambíguos e sem repetir", () => {
    const vistas = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(14);
      expect(passwordProblem(p)).toBeNull();
      expect(p).not.toMatch(/[01OIl]/);
      vistas.add(p);
    }
    expect(vistas.size).toBe(300);
  });
});
