// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditData } from "../data/audit";
import type { Db } from "../db/client";
import { createEngine, type DispatchConfig } from "../dispatch/engine";
import { setZapiFetch } from "../services/zapi-client";
import { api, conectarInstancia, fone, loginCookie, openTestDb, seed, stubZapi, type Seed } from "../testing/harness";

let db: Db;
let s: Seed;
let admin: string;
let vera: string;
let zapi: ReturnType<typeof stubZapi>;

const CFG: DispatchConfig = {
  DISPATCH_TICK_MS: 1000, DISPATCH_DELAY_MIN_MS: 10_000, DISPATCH_DELAY_MAX_MS: 10_000, DISPATCH_MAX_ATTEMPTS: 3, DISPATCH_RETRY_BASE_MS: 60_000,
  DISPATCH_DAILY_LIMIT: 500, DISPATCH_STALE_MS: 600_000, DISPATCH_MAX_CONSECUTIVE_FAILURES: 5, DISPATCH_STATUS_CHECK_EVERY: 25, DISPATCH_WINDOW_DAYS: "1,2,3,4,5",
};

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
afterAll(() => setZapiFetch(null));
beforeEach(async () => {
  s = await seed(db);
  admin = await loginCookie("admin@exemplo.com");
  vera = await loginCookie("vera@exemplo.com");
  zapi = stubZapi();
  await db.query("delete from worker_heartbeat");
});

const log = async (q = "") => (await api(admin, "GET", `/admin/auditoria${q}`)).body as { itens: { acao: string; descricao: string; usuarioNome: string | null; contaNome: string | null; origem: string; entidadeId: string | null }[]; total: number };
const novaCampanha = async (n = 1) => {
  const g = (await api(vera, "POST", "/grupos", { nome: "Grupo A" })).body.grupo.id as string;
  for (let i = 0; i < n; i++) await api(vera, "POST", `/grupos/${g}/contatos`, { contatos: [{ id: String(100 + i), nome: `Fulano${i} Secreto`, telefone: fone(i + 1) }] });
  const t = (await api(vera, "POST", "/templates", { nome: "Modelo A", conteudo: "Oi {{nome}}" })).body.template.id as string;
  const id = (await api(vera, "POST", "/campanhas", { nome: "Campanha A", grupoIds: [g], templateId: t, modo: "manual" })).body.campanha.id as string;
  return { g, t, id };
};

describe("trilha de auditoria das ações do usuário", () => {
  it("registra quem fez o quê, com o nome da coisa e o setor", async () => {
    await conectarInstancia(db, s.admin, s.operadores.vendas.id); // sem instância pronta, iniciar falharia (e falha não é auditada)
    const { id } = await novaCampanha();
    await api(vera, "POST", `/campanhas/${id}/iniciar`);
    await api(vera, "POST", `/campanhas/${id}/pausar`);
    const r = await log();
    const por = (acao: string) => r.itens.find((x) => x.acao === acao)!;
    expect(por("template.criar")).toMatchObject({ descricao: "Criou o template “Modelo A”", usuarioNome: "Vera Vendas", contaNome: "Vendas", origem: "usuario" });
    expect(por("grupo.criar").descricao).toBe("Criou o grupo “Grupo A”");
    expect(por("campanha.criar").descricao).toBe("Criou a campanha “Campanha A”");
    expect(por("campanha.iniciar")).toMatchObject({ descricao: "Iniciou a campanha “Campanha A”", entidadeId: id });
    expect(por("campanha.pausar").descricao).toBe("Pausou a campanha “Campanha A”");
    expect(r.itens[0]!.acao).toBe("campanha.pausar"); // mais recente primeiro
  });

  it("guarda o nome de algo excluído (lido antes da exclusão)", async () => {
    const g = (await api(vera, "POST", "/grupos", { nome: "Grupo Temporário" })).body.grupo.id as string;
    expect((await api(vera, "DELETE", `/grupos/${g}`)).status).toBe(200);
    expect((await log("?acao=grupo.excluir")).itens[0]!.descricao).toBe("Excluiu o grupo “Grupo Temporário”");
  });

  it("não registra leituras nem ações que falharam", async () => {
    await api(vera, "GET", "/campanhas");
    await api(vera, "POST", "/campanhas/00000000-0000-4000-8000-000000000000/iniciar"); // não existe
    await api(vera, "POST", "/templates", { nome: "", conteudo: "" }); // inválido
    const r = await log("?limite=200");
    expect(r.itens.filter((x) => !x.acao.startsWith("sessao."))).toEqual([]); // só restam as entradas no sistema do próprio teste
  });

  it("registra entrada e saída do sistema", async () => {
    const outra = await loginCookie("sidnei@exemplo.com");
    await api(outra, "POST", "/auth/logout").catch(() => undefined);
    const r = await log("?acao=sessao.entrar");
    expect(r.itens.length).toBeGreaterThan(0);
    expect(r.itens.every((x) => x.descricao === "Entrou no sistema")).toBe(true);
  });

  it("registra ações do ADMIN sobre usuários e instâncias Z-API", async () => {
    await conectarInstancia(db, s.admin, s.operadores.vendas.id);
    const r = await log();
    expect(r.itens.some((x) => x.acao.startsWith("instancia."))).toBe(false); // a chamada acima foi pelo serviço, não pela API
    await api(admin, "POST", `/admin/usuarios/${s.operadores.vendas.id}/instancia-zapi/testar`);
    expect((await log("?acao=instancia.testar")).itens[0]!.descricao).toBe("Testou a instância Z-API de “Vera Vendas”");
  });

  it("nunca grava telefone nem nome de contato", async () => {
    const { g } = await novaCampanha(2);
    await api(vera, "POST", `/grupos/${g}/contatos-manuais`, { nome: "Beltrano Reservado", telefone: fone(9) });
    const tudo = JSON.stringify((await log("?limite=200")).itens);
    expect(tudo).not.toMatch(/Secreto|Reservado|98891|\+55\d{10}/);
  });
});

describe("acesso e filtros da página do ADMIN", () => {
  it("só o ADMIN lê a auditoria e o status do sistema", async () => {
    expect((await api(vera, "GET", "/admin/auditoria")).status).toBe(403);
    expect((await api(vera, "GET", "/admin/sistema")).status).toBe(403);
    expect((await api(null, "GET", "/admin/auditoria")).status).toBe(401);
    expect((await api(admin, "GET", "/admin/auditoria")).status).toBe(200);
  });

  it("filtra por ação, usuário, origem e período, e pagina", async () => {
    await novaCampanha();
    const todos = await log("?limite=200");
    expect(todos.total).toBeGreaterThanOrEqual(3);
    expect((await log("?acao=template.criar")).itens.every((x) => x.acao === "template.criar")).toBe(true);
    expect((await log(`?usuario=${s.operadores.vendas.id}`)).total).toBeGreaterThan(0);
    expect((await log(`?usuario=${s.operadores.suporte.id}`)).total).toBe(0);
    expect((await log("?origem=sistema")).total).toBe(0);
    // "Hoje" no horário de Brasília (o filtro usa esse fuso); em UTC a data diverge entre 21h e meia-noite.
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    expect((await log(`?de=${hoje}&ate=${hoje}`)).total).toBeGreaterThan(0);
    expect((await log("?ate=2000-01-01")).total).toBe(0);
    expect((await log("?limite=2&pagina=1")).itens).toHaveLength(2);
  });

  it("recusa filtros inválidos com 400", async () => {
    for (const q of ["?de=ontem", "?ate=2026-13-45", "?acao=qualquer.coisa", "?origem=x", "?usuario=nao-uuid", "?limite=0", "?limite=500", "?pagina=-1"]) {
      expect((await api(admin, "GET", `/admin/auditoria${q}`)).status).toBe(400);
    }
  });
});

describe("eventos do sistema (worker) e saúde", () => {
  async function rodar(n: number, cfg: Partial<DispatchConfig> = {}) {
    let t = new Date(Date.now());
    const engine = createEngine(db, { now: () => t, random: () => 0, config: { ...CFG, ...cfg }, log: () => {} });
    for (let i = 0; i < n; i++) {
      t = new Date(t.getTime() + 11_000);
      await engine.tick();
    }
    return t;
  }

  it("registra, como 'sistema', a conclusão de uma campanha", async () => {
    await conectarInstancia(db, s.admin, s.operadores.vendas.id);
    const { id } = await novaCampanha(1);
    await api(vera, "POST", `/campanhas/${id}/iniciar`);
    await rodar(3);
    const r = await log("?origem=sistema");
    expect(r.itens.find((x) => x.acao === "sistema.campanha_concluida")).toMatchObject({ descricao: "Campanha “Campanha A” concluída", origem: "sistema", usuarioNome: null, entidadeId: id });
  });

  it("registra a pausa automática com o motivo em português", async () => {
    await conectarInstancia(db, s.admin, s.operadores.vendas.id);
    const { id } = await novaCampanha(1);
    await api(vera, "POST", `/campanhas/${id}/iniciar`);
    zapi.responder((path) => (path === "/status" ? { status: 200, body: { connected: false } } : { status: 200, body: {} }));
    await rodar(1);
    const x = (await log("?acao=sistema.campanha_pausada")).itens[0]!;
    expect(x.descricao).toMatch(/Campanha “Campanha A” pausada automaticamente: O WhatsApp da sua instância Z-API desconectou/);
  });

  it("o worker bate o coração; o status do sistema mostra ativo, e parado quando as batidas cessam", async () => {
    expect((await api(admin, "GET", "/admin/sistema")).body.worker).toMatchObject({ ativo: false, ultimaBatida: null });
    await rodar(1, {});
    const ativo = (await api(admin, "GET", "/admin/sistema")).body;
    expect(ativo.worker.ativo).toBe(true);
    expect(ativo.banco.ok).toBe(true);
    await db.query("update worker_heartbeat set atualizado_em = now() - interval '5 minutes'");
    expect((await api(admin, "GET", "/admin/sistema")).body.worker.ativo).toBe(false);
  });

  it("o status mostra a fila, a configuração e o webhook", async () => {
    await conectarInstancia(db, s.admin, s.operadores.vendas.id);
    const { id } = await novaCampanha(3);
    await api(vera, "POST", `/campanhas/${id}/iniciar`);
    const d = (await api(admin, "GET", "/admin/sistema")).body;
    expect(d.fila).toMatchObject({ campanhasEmAndamento: 1, pendentes: 3, enviadasHoje: 0 });
    expect(d.config).toMatchObject({ limiteDiario: 500, tentativas: 3, janela: null });
    expect(d.webhook).toMatchObject({ configurado: false, estado: "desligado", ultimoAviso: null, recebidos: { total: 0, segredoInvalido: 0 } });
  });

  it("o worker apaga a auditoria mais antiga que a retenção configurada", async () => {
    await db.query("insert into audit_log (acao, descricao, criado_em) values ('sessao.entrar', 'velho', now() - interval '400 days'), ('sessao.entrar', 'recente', now() - interval '10 days')");
    await rodar(1, { AUDIT_RETENTION_DAYS: 365 });
    const r = (await db.query<{ descricao: string }>("select descricao from audit_log where descricao in ('velho', 'recente')")).rows;
    expect(r.map((x) => x.descricao)).toEqual(["recente"]);
    expect(await auditData.prune(db, new Date(0))).toBeGreaterThanOrEqual(0);
  });
});
