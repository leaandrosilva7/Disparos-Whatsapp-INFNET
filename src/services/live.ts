/**
 * Atualização em tempo real das campanhas (Server-Sent Events). Uma conexão por aba, aberta pelo layout do painel.
 * Quando o servidor avisa que campanhas mudaram, recarregamos a lista pelas rotas normais (que aplicam o controle de acesso).
 * Se a conexão não funcionar (proxy que segura o fluxo, rede instável), voltamos a consultar a cada poucos segundos, então
 * a tela nunca depende exclusivamente do tempo real.
 */
import { store } from "./store";

type Listener = (ids: string[]) => void;
const listeners = new Set<Listener>();

/** Quem precisa saber QUAIS campanhas mudaram (ex.: o painel de detalhe) se inscreve aqui. */
export const liveBus = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

const THROTTLE_MS = 1_000;
const FALLBACK_POLL_MS = 5_000;
const SAFETY_EVERY = 6; // com a conexão ok, ainda confere a cada 6 * 5 s = 30 s
const RECONNECT_MS = 15_000;

/** Abre a conexão e devolve a função que a encerra. No servidor (SSR) ou sem EventSource, não faz nada. */
export function startLiveUpdates(): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return () => undefined;

  let source: EventSource | null = null;
  let conectado = false;
  let parado = false;
  let ultima = 0;
  let agendado = false;
  let reconectar: ReturnType<typeof setTimeout> | undefined;
  let ciclos = 0;

  const recarregar = () => {
    ultima = Date.now();
    void store.refresh(["campaigns"]);
  };
  /** Vários avisos seguidos viram uma recarga só (no máximo uma por segundo). */
  const recarregarComFreio = () => {
    const falta = THROTTLE_MS - (Date.now() - ultima);
    if (falta <= 0) return recarregar();
    if (agendado) return;
    agendado = true;
    setTimeout(() => {
      agendado = false;
      if (!parado) recarregar();
    }, falta);
  };

  const abrir = () => {
    if (parado) return;
    source = new EventSource("/api/eventos");
    source.addEventListener("pronto", () => {
      conectado = true;
      recarregarComFreio();
    });
    source.addEventListener("campanhas", (e) => {
      let ids: string[] = [];
      try {
        ids = (JSON.parse((e as MessageEvent<string>).data) as { ids?: string[] }).ids ?? [];
      } catch {
        // aviso malformado: só recarrega
      }
      recarregarComFreio();
      listeners.forEach((l) => l(ids));
    });
    source.addEventListener("sessao_expirada", () => window.location.assign("/"));
    source.onerror = () => {
      conectado = false;
      // O navegador reconecta sozinho em erros de rede. Se o servidor recusou (ex.: muitas abas), o estado vira CLOSED: esperamos e tentamos de novo.
      if (source?.readyState === EventSource.CLOSED) {
        source.close();
        source = null;
        reconectar = setTimeout(abrir, RECONNECT_MS);
      }
    };
  };

  abrir();
  const poll = setInterval(() => {
    ciclos += 1;
    if (!conectado || ciclos % SAFETY_EVERY === 0) {
      recarregar();
      listeners.forEach((l) => l([])); // sem aviso específico: quem escuta decide se recarrega
    }
  }, FALLBACK_POLL_MS);

  return () => {
    parado = true;
    clearInterval(poll);
    clearTimeout(reconectar);
    source?.close();
  };
}
