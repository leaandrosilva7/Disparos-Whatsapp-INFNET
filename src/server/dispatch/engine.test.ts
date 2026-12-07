// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { api, conectarInstancia, fone, loginCookie, openTestDb, seed, stubZapi, type Seed, type ZapiResponder } from "../testing/harness";
import { setZapiFetch } from "../services/zapi-client";
import { createEngine, type DispatchConfig } from "./engine";

let db: Db;
let s: Seed;
let vera: string;
let zapi: ReturnType<typeof stubZapi>;

const CFG: DispatchConfig = {
  DISPATCH_TICK_MS: 1000,
  DISPATCH_DELAY_MIN_MS: 10_000,
  DISPATCH_DELAY_MAX_MS: 10_000,
  DISPATCH_MAX_ATTEMPTS: 3,
  DISPATCH_RETRY_BASE_MS: 60_000,
  DISPATCH_DAILY_LIMIT: 500,
  DISPATCH_STALE_MS: 600_000,
  DISPATCH_MAX_CONSECUTIVE_FAILURES: 5,
  DISPATCH_STATUS_CHECK_EVERY: 25,
  DISPATCH_WINDOW_DAYS: "1,2,3,4,5", // sem DISPATCH_WINDOW_START/END = sem janela
};

beforeAll(async () => {
  db = await openTestDb();
}, 60_000);
afterAll(() => setZapiFetch(null));

beforeEach(async () => {
  s = await seed(db);
  vera = await loginCookie("vera@exemplo.com");
  zapi = stubZapi();
  await conectarInstancia(db, s.admin, s.operadores.vendas.id);
  zapi.calls.length = 0;
});

/** Relógio controlado + motor de verdade (Z-API simulada só no transporte). */
function motor(cfg: Partial<DispatchConfig> = {}, start = new Date(Date.now())) {
  let t = start;
  const logs: string[] = [];
  const engine = createEngine(db, { now: () => t, random: () => 0, config: { ...CFG, ...cfg }, log: (l) => logs.push(l) });
  return {
    logs,
    now: () => t,
    /** Avança o relógio e faz uma passada. */
    async tick(ms = 11_000) {
      t = new Date(t.getTime() + ms);
      await engine.tick();
    },
    async ticks(n: number, ms = 11_000) {
      for (let i = 0; i < n; i++) await this.tick(ms);
    },
  };
}

const NOMES = ["Ana Souza", "Beto Lima", "Carla Dias", "Davi Reis", "Elisa Prado", "Fabio Nunes", "Gina Melo"];

/** Cria grupo com `n` contatos, template e campanha (rascunho). Devolve o id da campanha. */
async function campanha(n: number, extra: { modo?: "manual" | "agendar"; agendadaPara?: string } = {}) {
  const g = (await api(vera, "POST", "/grupos", { nome: `G${Math.random()}` })).body.grupo.id as string;
  for (let i = 0; i < n; i++) await api(vera, "POST", `/grupos/${g}/contatos`, { contatos: [{ id: String(100 + i), nome: NOMES[i % NOMES.length], telefone: fone(i + 1) }] });
  const t = (await api(vera, "POST", "/templates", { nome: `T${Math.random()}`, conteudo: "Olá {{nome}}, tudo bem?" })).body.template.id as string;
  const r = await api(vera, "POST", "/campanhas", { nome: "C", grupoIds: [g], templateId: t, modo: extra.modo ?? "manual", agendadaPara: extra.agendadaPara ?? null });
  return r.body.campanha.id as string;
}
const iniciar = (id: string) => api(vera, "POST", `/campanhas/${id}/iniciar`);
const estado = async (id: string) => (await api(vera, "GET", `/campanhas/${id}`)).body.campanha;
const msgs = async (id: string) =>
  (await db.query<{ nome: string; status: string; tentativas: number; ultimo_erro_codigo: string | null; zapi_message_id: string | null }>("select nome, status, tentativas, ultimo_erro_codigo, zapi_message_id from campaign_messages where campaign_id = $1 order by nome", [id])).rows;
const envios = () => zapi.calls.filter((c) => c.url.endsWith("/send-text"));
const respondeSend = (f: () => { status: number; body?: unknown } | Error): ZapiResponder => (path) =>
  path === "/send-text" ? f() : path === "/status" ? { status: 200, body: { connected: true } } : { status: 200, body: { phone: "5521988910018" } };

describe("iniciar congela os destinatários", () => {
  it("cria uma mensagem pendente por telefone e fixa o total", async () => {
    const id = await campanha(3);
    expect((await iniciar(id)).status).toBe(200);
    expect(await msgs(id)).toHaveLength(3);
    const c = await estado(id);
    expect(c).toMatchObject({ status: "Em andamento", totalContatos: 3, enviados: 0, falhas: 0 });
    expect((await msgs(id)).every((m) => m.status === "pendente" && m.tentativas === 0)).toBe(true);
  });

  it("mudar o grupo depois de iniciar não altera a campanha", async () => {
    const id = await campanha(2);
    await iniciar(id);
    const grupo = (await estado(id)).grupos[0].id;
    await api(vera, "POST", `/grupos/${grupo}/contatos`, { contatos: [{ id: "999", nome: "Novo", telefone: fone(50) }] });
    await motor().ticks(5);
    expect(await msgs(id)).toHaveLength(2);
  });
});

describe("envio", () => {
  it("manda uma mensagem por vez, respeitando o intervalo entre elas, com o texto montado e as credenciais da instância", async () => {
    const id = await campanha(2);
    await iniciar(id);
    const m = motor();
    await m.tick(); // 1ª sai
    expect(envios()).toHaveLength(1);
    await m.tick(3_000); // ainda dentro do intervalo de 10 s
    expect(envios()).toHaveLength(1);
    await m.tick(8_000); // passou
    expect(envios()).toHaveLength(2);

    const e = envios()[0]!;
    expect(e.body.phone).toMatch(/^5521988911\d{3}$/);
    expect(e.body.message).toMatch(/^Olá (Ana|Beto), tudo bem\?$/);
    expect(e.clientToken).toBe("Fclient00000001");
    expect(e.url).toContain("/instances/INSTANCIA000001/token/TOKEN00000001/send-text");
  });

  it("registra os envios, atualiza o andamento e conclui a campanha", async () => {
    const id = await campanha(3);
    await iniciar(id);
    const m = motor();
    await m.ticks(3);
    expect(await msgs(id)).toEqual(expect.arrayContaining([expect.objectContaining({ status: "enviada", tentativas: 1, zapi_message_id: "MSG1" })]));
    await m.tick(); // passada em que percebe que não sobrou nada
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 3, falhas: 0, totalContatos: 3 });
    expect(m.logs.some((l) => l.includes("concluída"))).toBe(true);
  });

  it("nunca coloca telefone, nome ou texto da mensagem no log", async () => {
    const id = await campanha(2);
    await iniciar(id);
    zapi.responder(respondeSend(() => ({ status: 400 })));
    const m = motor();
    await m.ticks(3);
    const todo = m.logs.join("\n");
    expect(todo.length).toBeGreaterThan(0);
    expect(todo).not.toMatch(/55\d{10,11}|98891|\(21\)/); // nenhum telefone, em qualquer formato
    expect(todo).not.toMatch(/Ana|Beto|tudo bem/);
  });
});

describe("falhas e tentativas", () => {
  it("falha provisória (500) volta para a fila com espera e depois envia", async () => {
    const id = await campanha(1);
    await iniciar(id);
    let n = 0;
    zapi.responder(respondeSend(() => (++n === 1 ? { status: 500 } : { status: 200, body: { messageId: "OK" } })));
    const m = motor();
    await m.tick();
    expect(await msgs(id)).toMatchObject([{ status: "pendente", tentativas: 1, ultimo_erro_codigo: "zapi_indisponivel" }]);
    await m.tick(11_000); // ainda na espera de 60 s
    expect(envios()).toHaveLength(1);
    await m.tick(61_000);
    expect(await msgs(id)).toMatchObject([{ status: "enviada", tentativas: 2, ultimo_erro_codigo: null, zapi_message_id: "OK" }]);
  });

  it("esgotadas as tentativas, vira falha definitiva e a campanha termina com falha registrada", async () => {
    const id = await campanha(1);
    await iniciar(id);
    zapi.responder(respondeSend(() => ({ status: 503 })));
    const m = motor();
    await m.tick(); // tentativa 1
    await m.tick(61_000); // tentativa 2
    await m.tick(125_000); // tentativa 3
    expect(await msgs(id)).toMatchObject([{ status: "falha", tentativas: 3, ultimo_erro_codigo: "zapi_indisponivel" }]);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 0, falhas: 1 });
  });

  it("recusa da Z-API com a instância conectada é falha definitiva, sem retentativa", async () => {
    const id = await campanha(2);
    await iniciar(id);
    let n = 0;
    zapi.responder(respondeSend(() => (++n === 1 ? { status: 400 } : { status: 200, body: { messageId: "OK" } })));
    const m = motor();
    await m.ticks(2);
    const lista = await msgs(id);
    expect(lista.filter((x) => x.status === "falha")).toMatchObject([{ tentativas: 1, ultimo_erro_codigo: "rejeitada_pela_zapi" }]);
    expect(lista.filter((x) => x.status === "enviada")).toHaveLength(1);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 1, falhas: 1 }); // uma falha não pausa nem trava as demais
  });

  it("recusa com a instância DESCONECTADA não condena a mensagem: pausa a campanha e devolve à fila sem gastar tentativa", async () => {
    const id = await campanha(2);
    await iniciar(id);
    let consultas = 0;
    // Conectada na consulta antes do envio; o envio é recusado (400) e, ao reconfirmar, a instância já está desconectada.
    zapi.responder((path) =>
      path === "/send-text" ? { status: 400 } : path === "/status" ? { status: 200, body: { connected: ++consultas === 1 } } : { status: 200, body: {} },
    );
    await motor().tick();
    expect(envios()).toHaveLength(1);
    expect(await estado(id)).toMatchObject({ status: "Pausada", pausaMotivo: "instancia_desconectada", falhas: 0 });
    expect((await msgs(id)).every((x) => x.status === "pendente" && x.tentativas === 0)).toBe(true);
  });

  it("instância desconectada na hora de enviar pausa a campanha e nada é enviado nem perdido", async () => {
    const id = await campanha(2);
    await iniciar(id);
    zapi.responder((path) => (path === "/status" ? { status: 200, body: { connected: false } } : { status: 200, body: {} }));
    const m = motor();
    await m.tick();
    expect(envios()).toHaveLength(0);
    expect(await estado(id)).toMatchObject({ status: "Pausada", pausaMotivo: "instancia_desconectada" });
    expect((await msgs(id)).every((x) => x.status === "pendente" && x.tentativas === 0)).toBe(true);
  });

  it("credenciais recusadas no envio (401) pausam a campanha sem gastar a tentativa", async () => {
    const id = await campanha(2);
    await iniciar(id);
    zapi.responder(respondeSend(() => ({ status: 401 })));
    await motor().tick();
    expect(await estado(id)).toMatchObject({ status: "Pausada", pausaMotivo: "instancia_indisponivel" });
    expect((await msgs(id)).every((x) => x.status === "pendente" && x.tentativas === 0)).toBe(true);
  });

  it("tempo esgotado: não se sabe se saiu, então NÃO repete (evita mensagem em dobro)", async () => {
    const id = await campanha(1);
    await iniciar(id);
    zapi.responder(respondeSend(() => Object.assign(new Error("t"), { name: "TimeoutError" })));
    const m = motor();
    await m.tick();
    await m.tick(120_000);
    expect(envios()).toHaveLength(1);
    expect(await msgs(id)).toMatchObject([{ status: "falha", tentativas: 1, ultimo_erro_codigo: "resultado_desconhecido" }]);
  });

  it("falhas seguidas demais pausam a campanha por segurança", async () => {
    const id = await campanha(7);
    await iniciar(id);
    zapi.responder(respondeSend(() => ({ status: 400 })));
    await motor().ticks(6);
    expect(await estado(id)).toMatchObject({ status: "Pausada", pausaMotivo: "muitas_falhas_seguidas", falhas: 5 });
  });

  it("mensagem presa em 'enviando' (worker caiu) vira falha, nunca é reenviada sozinha", async () => {
    const id = await campanha(1);
    await iniciar(id);
    const m = motor();
    await db.query("update campaign_messages set status = 'enviando', tentativas = 1, atualizado_em = $2::timestamptz where campaign_id = $1", [id, new Date(m.now().getTime() - 3_600_000)]);
    await m.tick();
    expect(envios()).toHaveLength(0);
    expect(await msgs(id)).toMatchObject([{ status: "falha", ultimo_erro_codigo: "envio_interrompido" }]);
    expect(await estado(id)).toMatchObject({ status: "Concluída", falhas: 1 });
  });
});

describe("limites e controle", () => {
  it("respeita o limite diário da instância", async () => {
    const id = await campanha(3);
    await iniciar(id);
    const m = motor({ DISPATCH_DAILY_LIMIT: 2 }, new Date(Date.now() + 3_600_000)); // relativo a "agora": a fila usa o relógio real do banco
    await m.ticks(5);
    expect(envios()).toHaveLength(2);
    expect((await msgs(id)).filter((x) => x.status === "pendente")).toHaveLength(1);
    await m.tick(24 * 3600_000); // dia seguinte
    expect(envios()).toHaveLength(3);
  });

  it("fora da janela de horário nada é enviado (a campanha segue em andamento); ao abrir, retoma", async () => {
    const id = await campanha(2);
    await iniciar(id);
    // Próximo sábado, 12:00 de Brasília (15:00Z): fora de uma janela de seg a sex, 08:00 às 18:00.
    const sabado = new Date(Date.now() + 2 * 86_400_000);
    sabado.setUTCHours(15, 0, 0, 0);
    while (sabado.getUTCDay() !== 6) sabado.setUTCDate(sabado.getUTCDate() + 1);
    const m = motor({ DISPATCH_WINDOW_START: "08:00", DISPATCH_WINDOW_END: "18:00", DISPATCH_WINDOW_DAYS: "1,2,3,4,5" }, sabado);
    await m.tick(0);
    expect(envios()).toHaveLength(0);
    expect((await estado(id)).status).toBe("Em andamento");
    expect(m.logs.some((l) => l.includes("fora da janela de envio"))).toBe(true);
    await m.tick(48 * 3_600_000); // segunda-feira, 12:00
    expect(envios()).toHaveLength(1);
    expect(m.logs.some((l) => l.includes("janela de envio aberta"))).toBe(true);
  });

  it("pausada não envia; retomar continua de onde parou", async () => {
    const id = await campanha(3);
    await iniciar(id);
    const m = motor();
    await m.tick();
    await api(vera, "POST", `/campanhas/${id}/pausar`);
    await m.ticks(3);
    expect(envios()).toHaveLength(1);
    expect((await api(vera, "POST", `/campanhas/${id}/retomar`)).status).toBe(200);
    await m.ticks(3);
    expect(envios()).toHaveLength(3);
  });

  it("cancelar descarta o que ainda não saiu", async () => {
    const id = await campanha(3);
    await iniciar(id);
    const m = motor();
    await m.tick();
    await api(vera, "POST", `/campanhas/${id}/cancelar`);
    await m.ticks(3);
    expect(envios()).toHaveLength(1);
    expect((await msgs(id)).map((x) => x.status).sort()).toEqual(["cancelada", "cancelada", "enviada"]);
    expect(await estado(id)).toMatchObject({ status: "Cancelada", enviados: 1 });
  });

  it("campanha agendada começa sozinha quando a hora chega (e congela os destinatários nesse momento)", async () => {
    const quando = new Date(Date.now() + 2 * 3600_000);
    const id = await campanha(2, { modo: "agendar", agendadaPara: quando.toISOString() });
    expect(await msgs(id)).toHaveLength(0);
    const m = motor({}, new Date(quando.getTime() - 3_600_000));
    await m.tick();
    expect((await estado(id)).status).toBe("Agendada"); // ainda não é a hora
    await m.tick(3_700_000); // passou da hora
    expect(await estado(id)).toMatchObject({ status: "Em andamento", totalContatos: 2 });
    expect(envios()).toHaveLength(1);
  });

  it("duas campanhas da mesma instância dividem o ritmo (uma mensagem por vez no total)", async () => {
    const a = await campanha(2);
    const b = await campanha(2);
    await iniciar(a);
    await iniciar(b);
    const m = motor();
    await m.tick();
    expect(envios()).toHaveLength(1);
    await m.tick();
    expect(envios()).toHaveLength(2);
  });
});

describe("reenviar falhas e consulta de mensagens", () => {
  async function comUmaFalha() {
    const id = await campanha(2);
    await iniciar(id);
    let n = 0;
    zapi.responder(respondeSend(() => (++n === 1 ? { status: 400 } : { status: 200, body: { messageId: "OK" } })));
    const m = motor();
    await m.ticks(3);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 1, falhas: 1 });
    zapi.responder(respondeSend(() => ({ status: 200, body: { messageId: "OK2" } })));
    return { id, m };
  }

  it("reabre a campanha concluída, recoloca só as falhas na fila e o motor reenvia", async () => {
    const { id, m } = await comUmaFalha();
    const r = await api(vera, "POST", `/campanhas/${id}/reenviar-falhas`);
    expect(r.status).toBe(200);
    expect(r.body.campanha).toMatchObject({ status: "Em andamento", falhas: 0, enviados: 1 });
    await m.ticks(2);
    expect(await estado(id)).toMatchObject({ status: "Concluída", enviados: 2, falhas: 0 });
  });

  it("sem falhas, recusa com mensagem clara", async () => {
    const id = await campanha(1);
    await iniciar(id);
    const m = motor();
    await m.ticks(2);
    const r = await api(vera, "POST", `/campanhas/${id}/reenviar-falhas`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("sem_falhas");
  });

  it("lista as mensagens com resumo por status, filtro e paginação", async () => {
    const { id } = await comUmaFalha();
    const todas = await api(vera, "GET", `/campanhas/${id}/mensagens`);
    expect(todas.status).toBe(200);
    expect(todas.body.resumo).toEqual({ pendente: 0, enviando: 0, enviada: 1, falha: 1, cancelada: 0 });
    expect(todas.body.mensagens).toHaveLength(2);
    const so = await api(vera, "GET", `/campanhas/${id}/mensagens?status=falha`);
    expect(so.body.mensagens).toMatchObject([{ status: "falha", erroCodigo: "rejeitada_pela_zapi", tentativas: 1 }]);
    expect((await api(vera, "GET", `/campanhas/${id}/mensagens?limite=1&pagina=1`)).body.mensagens).toHaveLength(1);
    expect((await api(vera, "GET", `/campanhas/${id}/mensagens?status=xyz`)).status).toBe(400);
  });

  it("o dashboard mostra, dia a dia, os envios e falhas reais dos últimos 7 dias", async () => {
    await comUmaFalha();
    const d = (await api(vera, "GET", "/dashboard")).body;
    expect(d.diario).toHaveLength(7);
    expect(d.diario.reduce((a: number, x: { enviados: number }) => a + x.enviados, 0)).toBe(1);
    expect(d.diario.reduce((a: number, x: { falhas: number }) => a + x.falhas, 0)).toBe(1);
    expect(d.diario[0].dia).toMatch(/^\d{2}\/\d{2}$/);
    expect(d.metricas).toMatchObject({ enviados: 1, falhas: 1 });
    // outro setor não vê os números do primeiro
    const sidnei = await loginCookie("sidnei@exemplo.com");
    expect((await api(sidnei, "GET", "/dashboard")).body.diario.every((x: { enviados: number }) => x.enviados === 0)).toBe(true);
  });

  it("informa à tela quando a campanha espera a janela de horário abrir", async () => {
    const id = await campanha(1);
    await iniciar(id);
    // Janela de seg a dom EXCETO hoje (no horário de Brasília): fechada com certeza, a qualquer hora do teste.
    const hoje = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(new Date()) as "Mon"];
    process.env["DISPATCH_WINDOW_START"] = "08:00";
    process.env["DISPATCH_WINDOW_END"] = "18:00";
    process.env["DISPATCH_WINDOW_DAYS"] = [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== hoje).join(",");
    try {
      const r = await api(vera, "GET", `/campanhas/${id}/mensagens`);
      expect(r.body.envio).toMatchObject({ foraDaJanela: true, janela: expect.stringContaining("08:00 às 18:00") });
      expect(new Date(r.body.envio.reabreEm).getTime()).toBeGreaterThan(Date.now());
    } finally {
      delete process.env["DISPATCH_WINDOW_START"];
      delete process.env["DISPATCH_WINDOW_END"];
      delete process.env["DISPATCH_WINDOW_DAYS"];
    }
    expect((await api(vera, "GET", `/campanhas/${id}/mensagens`)).body.envio).toEqual({ foraDaJanela: false, janela: null, reabreEm: null });
  });

  it("outro setor não enxerga nem mexe nas mensagens", async () => {
    const { id } = await comUmaFalha();
    const sidnei = await loginCookie("sidnei@exemplo.com");
    expect((await api(sidnei, "GET", `/campanhas/${id}/mensagens`)).status).toBe(404);
    expect((await api(sidnei, "POST", `/campanhas/${id}/reenviar-falhas`)).status).toBe(404);
    expect((await api(null, "GET", `/campanhas/${id}/mensagens`)).status).toBe(401);
  });
});
