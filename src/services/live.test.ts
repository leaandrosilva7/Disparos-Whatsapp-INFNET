import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("./store", () => ({ store: { refresh: (...a: unknown[]) => refresh(...a) } }));

class FakeEventSource {
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = 1;
  onerror: (() => void) | null = null;
  closed = false;
  private handlers = new Map<string, ((e: { data: string }) => void)[]>();
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(tipo: string, fn: (e: { data: string }) => void) {
    this.handlers.set(tipo, [...(this.handlers.get(tipo) ?? []), fn]);
  }
  emit(tipo: string, data = "{}") {
    this.handlers.get(tipo)?.forEach((f) => f({ data }));
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
}

let startLiveUpdates: typeof import("./live").startLiveUpdates;
let liveBus: typeof import("./live").liveBus;

beforeEach(async () => {
  vi.useFakeTimers();
  refresh.mockClear();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  ({ startLiveUpdates, liveBus } = await import("./live"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ultima = () => FakeEventSource.instances[FakeEventSource.instances.length - 1]!;

describe("atualização em tempo real no navegador", () => {
  it("abre a conexão e recarrega as campanhas quando o servidor diz 'pronto'", () => {
    const parar = startLiveUpdates();
    expect(ultima().url).toBe("/api/eventos");
    ultima().emit("pronto");
    expect(refresh).toHaveBeenCalledWith(["campaigns"]);
    parar();
  });

  it("repassa os ids que mudaram a quem se inscreveu e junta avisos seguidos numa recarga só", () => {
    const parar = startLiveUpdates();
    const ouvidos: string[][] = [];
    const sair = liveBus.subscribe((ids) => ouvidos.push(ids));
    ultima().emit("pronto");
    refresh.mockClear();
    vi.advanceTimersByTime(1_100);
    ultima().emit("campanhas", '{"ids":["a"]}'); // passou o freio: recarrega já
    ultima().emit("campanhas", '{"ids":["b","c"]}'); // dentro do freio: fica para depois
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_100);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(ouvidos).toEqual([["a"], ["b", "c"]]);
    sair();
    ultima().emit("campanhas", '{"ids":["d"]}');
    expect(ouvidos).toHaveLength(2); // inscrição cancelada
    parar();
  });

  it("aviso malformado não quebra: só recarrega", () => {
    const parar = startLiveUpdates();
    expect(() => ultima().emit("campanhas", "isso não é json")).not.toThrow();
    parar();
  });

  it("sem conexão estabelecida, volta a consultar a cada 5 s", () => {
    const parar = startLiveUpdates();
    refresh.mockClear();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    parar();
  });

  it("com a conexão ok, só confere por segurança a cada 30 s", () => {
    const parar = startLiveUpdates();
    ultima().emit("pronto");
    vi.advanceTimersByTime(1_100);
    refresh.mockClear();
    vi.advanceTimersByTime(25_000);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    parar();
  });

  it("se o servidor recusar a conexão, espera e tenta de novo; enquanto isso consulta de 5 em 5 s", () => {
    const parar = startLiveUpdates();
    ultima().emit("pronto");
    ultima().readyState = FakeEventSource.CLOSED;
    ultima().onerror?.();
    expect(FakeEventSource.instances).toHaveLength(1);
    refresh.mockClear();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalled(); // voltou a consultar
    vi.advanceTimersByTime(10_000);
    expect(FakeEventSource.instances).toHaveLength(2); // reconectou após 15 s
    parar();
  });

  it("ao parar, fecha a conexão e cancela as consultas", () => {
    const parar = startLiveUpdates();
    const es = ultima();
    parar();
    expect(es.closed).toBe(true);
    refresh.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
