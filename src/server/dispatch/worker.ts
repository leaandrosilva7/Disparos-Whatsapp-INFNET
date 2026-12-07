/**
 * Laço do worker: chama `engine.tick()` de tempos em tempos até receber o pedido de parada (SIGTERM/SIGINT).
 * Um erro numa passada (banco fora do ar, por exemplo) é registrado e o laço continua, com espera maior.
 */
import type { Engine } from "./engine.ts";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });

export async function runWorker(engine: Engine, opts: { tickMs: number; signal: AbortSignal; log?: (linha: string) => void }) {
  const log = opts.log ?? ((l: string) => console.log(`[worker] ${l}`));
  let falhasSeguidas = 0;
  log("iniciado");
  while (!opts.signal.aborted) {
    try {
      await engine.tick();
      falhasSeguidas = 0;
    } catch (e) {
      falhasSeguidas += 1;
      log(`erro na passada (${e instanceof Error ? e.name : "erro"}); nova tentativa em breve`);
    }
    // Com erros seguidos (ex.: banco fora do ar) espera mais, até 30 s, para não martelar.
    await sleep(Math.min(opts.tickMs * 2 ** Math.min(falhasSeguidas, 5), 30_000), opts.signal);
  }
  log("parando");
}
