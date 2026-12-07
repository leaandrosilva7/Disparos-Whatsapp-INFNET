/**
 * Worker de disparos: processo de longa duração que envia as mensagens das campanhas em andamento.
 * Uso: npm run worker        (na VM roda como o serviço "worker" do docker-compose)
 * Rode UMA instância só: o ritmo de envio é controlado em memória.
 */
import { auditData, heartbeatData } from "../src/server/data/audit.ts";
import { closeDb, getDb } from "../src/server/db/client.ts";
import { createEngine } from "../src/server/dispatch/engine.ts";
import { runWorker } from "../src/server/dispatch/worker.ts";
import { getDispatchEnv } from "../src/server/env.ts";
import { WORKER_NAME } from "../src/server/services/system.ts";

const controller = new AbortController();
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    console.log(`[worker] ${sig} recebido; terminando a passada atual...`);
    controller.abort();
  });
}

try {
  const cfg = getDispatchEnv();
  console.log(
    `[worker] ritmo: ${cfg.DISPATCH_DELAY_MIN_MS / 1000}-${cfg.DISPATCH_DELAY_MAX_MS / 1000}s entre mensagens, limite ${cfg.DISPATCH_DAILY_LIMIT}/dia por instância, ${cfg.DISPATCH_MAX_ATTEMPTS} tentativa(s)`,
  );
  const db = getDb();
  await heartbeatData.start(db, WORKER_NAME, new Date());
  await auditData.insert(db, null, { acao: "sistema.worker_iniciado", entidade: "sistema", descricao: "Worker de disparos iniciado" }).catch(() => undefined);
  await runWorker(createEngine(db, { config: cfg }), { tickMs: cfg.DISPATCH_TICK_MS, signal: controller.signal });
  await auditData.insert(db, null, { acao: "sistema.worker_parado", entidade: "sistema", descricao: "Worker de disparos parado" }).catch(() => undefined);
} catch (e) {
  console.error("[worker] falha ao iniciar:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await closeDb();
}
