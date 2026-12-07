import { apiHandler } from "../api/router.ts";
import { loginHandler } from "../api/auth.ts";
import { createPgDb, setDb, type Db } from "../db/client.ts";
import { fileURLToPath } from "node:url";
import { runMigrations } from "../db/migrate.ts";
import type { AuthUser } from "../data/types.ts";
import { createFirstAdmin } from "../services/bootstrap.ts";
import { sectorsService } from "../services/sectors.ts";
import { usersData } from "../data/users.ts";
import { usersService } from "../services/users.ts";
import { setHubspotFetch } from "../services/hubspot-client.ts";
import { setZapiFetch } from "../services/zapi-client.ts";
import { zapiInstancesService } from "../services/zapi-instances.ts";
import { createTestDb, resetTestDb } from "./pglite-db.ts";

export const ORIGIN = "http://localhost:3000";
export const SENHA = "senha-bem-segura-123";

/**
 * Banco dos testes. Padrão: PGlite (Postgres em memória, um por arquivo de teste, sem instalar nada).
 * Para conferir contra um Postgres de verdade (o mesmo driver `pg` da produção, por exemplo a versão que a empresa vai usar):
 *   TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/meubanco_test npx vitest run --no-file-parallelism
 * ATENÇÃO: os testes APAGAM as tabelas do banco indicado. Por isso o nome do banco precisa conter "test"; use um banco só para isso.
 */
export async function openTestDb(): Promise<Db> {
  process.env["BCRYPT_COST"] = "4"; // rápido nos testes; produção usa o padrão (12)
  process.env["ZAPI_ENCRYPTION_KEY"] = "0123456789abcdef".repeat(4); // chave só de teste (32 bytes em hex)
  const url = process.env["TEST_DATABASE_URL"];
  if (!url) return createTestDb();
  const nome = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/test/i.test(nome)) throw new Error(`TEST_DATABASE_URL aponta para "${nome}": por segurança só aceito bancos com "test" no nome (os testes apagam os dados).`);
  const db = createPgDb({ url, ssl: "disable", max: 5 });
  await runMigrations(db, fileURLToPath(new URL("../../../db/migrations", import.meta.url)));
  return db;
}

export type Seed = {
  admin: AuthUser;
  setores: { ti: string; vendas: string; suporte: string };
  operadores: { vendas: AuthUser; suporte: AuthUser };
};

/** Esvazia o banco e cria: ADMIN (setor TI), setores Vendas e Suporte e um OPERADOR em cada. Tudo pelos serviços reais. */
export async function seed(db: Db): Promise<Seed> {
  await resetTestDb(db);
  setDb(db);
  const { user, conta } = await createFirstAdmin(db, { nome: "Ana Admin", email: "admin@exemplo.com", senha: SENHA });
  const admin: AuthUser = { id: user.id, accountId: conta.id, accountNome: conta.nome, nome: user.nome, email: user.email, role: "ADMIN", mustChangePassword: false };
  const vendas = await sectorsService.create(db, admin, "Vendas");
  const suporte = await sectorsService.create(db, admin, "Suporte");
  const op = async (nome: string, email: string, setor: { id: string; nome: string }): Promise<AuthUser> => {
    const u = await usersService.create(db, admin, { nome, email, senha: SENHA, setorId: setor.id });
    // O seed representa gente que já usa o sistema com senha PRÓPRIA. (Pela API do ADMIN o usuário nasce com senha temporária;
    // os testes de senha criam usuários por essa rota de propósito.)
    await usersData.update(db, u.id, { mustChangePassword: false });
    return { id: u.id, accountId: setor.id, accountNome: setor.nome, nome: u.nome, email: u.email, role: "OPERADOR", mustChangePassword: false };
  };
  return {
    admin,
    setores: { ti: conta.id, vendas: vendas.id, suporte: suporte.id },
    operadores: { vendas: await op("Vera Vendas", "vera@exemplo.com", vendas), suporte: await op("Sidnei Suporte", "sidnei@exemplo.com", suporte) },
  };
}

/** Faz login de verdade (pelo handler) e devolve o cookie de sessão. */
export async function loginCookie(email: string, senha = SENHA): Promise<string> {
  const res = await loginHandler(
    new Request(`${ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ email, senha }),
    }),
  );
  if (res.status !== 200) throw new Error(`login falhou para ${email}: ${res.status}`);
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

export type ApiResult = { status: number; body: any; raw: Response };

/** Chama o despachante da API como o navegador faria (mesma origem, JSON, cookie). */
export async function api(cookie: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult> {
  const init: RequestInit = {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
  const raw = await apiHandler(new Request(`${ORIGIN}/api${path}`, init));
  const text = await raw.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: raw.status, body: parsed, raw };
}

export const amanha = () => new Date(Date.now() + 24 * 3600_000).toISOString();

/** Telefones de celular válidos, distintos entre si. */
export const fone = (n: number) => `(21) 98891-${String(1000 + n)}`;

/** Corpo de POST /grupos/:id/contatos para os ids do HubSpot informados (nome e celular válidos gerados a partir do id). */
export const hs = (ids: unknown) =>
  Array.isArray(ids)
    ? { contatos: ids.map((id: string) => ({ id, nome: `Contato ${id}`, telefone: fone(Number(id) % 9000 || 1) })) }
    : { contatos: ids };

// ---- Z-API nos testes -----------------------------------------------------------------------------------------------
// Não há rede nos testes: o cliente HTTP da Z-API é trocado por um respondedor controlado pelo teste. O código de produção
// não simula nada; só a camada de transporte é substituída.

export type ZapiCall = { url: string; clientToken: string | null; body?: any };
export type ZapiReply = { status: number; body?: unknown } | Error;
/** `path` é o final do endereço depois do token: "/status", "/device", "/send-text", "/send-image", "/send-audio", "/send-document/pdf"... */
export type ZapiResponder = (path: string, call: ZapiCall) => ZapiReply;

/** Padrão: instância conectada, com número. */
export const zapiConectada: ZapiResponder = (path) =>
  path === "/status" ? { status: 200, body: { connected: true, smartphoneConnected: true } }
  : path.startsWith("/send-") ? { status: 200, body: { zaapId: "ZAAP1", messageId: "MSG1", id: "MSG1" } }
  : { status: 200, body: { phone: "5521988910018" } };

export function stubZapi(responder: ZapiResponder = zapiConectada) {
  const calls: ZapiCall[] = [];
  let current = responder;
  setZapiFetch(async (input, init) => {
    const url = String(input);
    const call: ZapiCall = { url, clientToken: new Headers(init?.headers).get("client-token"), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const reply = current(new URL(url).pathname.replace(/^.*\/token\/[^/]+/, "") || "/status", call);
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
  });
  return { calls, responder: (r: ZapiResponder) => void (current = r) };
}

export const CRED = (n = 1) => ({ instanceId: `INSTANCIA${String(n).padStart(6, "0")}`, token: `TOKEN${String(n).padStart(8, "0")}`, clientToken: `Fclient${String(n).padStart(8, "0")}` });

/** Cadastra e valida (contra o stub) a instância do usuário, pelos serviços reais. */
export async function conectarInstancia(db: Db, admin: AuthUser, userId: string, n = 1) {
  await zapiInstancesService.save(db, admin, userId, CRED(n));
  return zapiInstancesService.check(db, admin, userId);
}

// ---- HubSpot nos testes ----------------------------------------------------------------------------------------------
// Mesma ideia da Z-API: só o transporte é trocado; o cliente e as rotas de produção rodam de verdade.

export type HubspotCall = { path: string; method: string; authorization: string | null; body: any };
export type HubspotResponder = (call: HubspotCall) => { status: number; body?: unknown } | Error;

export function stubHubspot(responder: HubspotResponder) {
  process.env["HUBSPOT_TOKEN"] = "token-de-teste-do-hubspot";
  const calls: HubspotCall[] = [];
  setHubspotFetch(async (input, init) => {
    const url = new URL(String(input));
    const call: HubspotCall = {
      path: url.pathname + url.search,
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const reply = responder(call);
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? "" : JSON.stringify(reply.body), { status: reply.status });
  });
  return calls;
}

export function limparHubspot() {
  delete process.env["HUBSPOT_TOKEN"];
  setHubspotFetch(null);
}
