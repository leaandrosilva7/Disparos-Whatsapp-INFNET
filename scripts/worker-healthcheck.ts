/**
 * Healthcheck do worker (usado pelo `healthcheck:` do serviço "worker" no docker-compose).
 * O worker não tem servidor HTTP: ele grava um batimento em `worker_heartbeat` a cada ~10 s.
 * Este script sai com 0 se o batimento é recente e com 1 se não existe, está velho ou o banco não responde.
 * Limite padrão: 90 s (HEALTHCHECK_MAX_AGE_MS muda). É mais folgado que os 30 s da página do ADMIN para evitar falso "unhealthy".
 * Não imprime nada além de uma linha de status (sem dados sensíveis).
 */
import { heartbeatData } from "../src/server/data/audit.ts";
import { closeDb, getDb } from "../src/server/db/client.ts";
import { WORKER_NAME } from "../src/server/services/system.ts";

const maxAgeMs = Number(process.env.HEALTHCHECK_MAX_AGE_MS) || 90_000;

// Trava de segurança: o Docker também tem timeout, mas assim o processo nunca fica pendurado.
const guard = setTimeout(() => {
  console.error("[healthcheck] tempo esgotado");
  process.exit(1);
}, 8_000);
guard.unref();

let code = 1;
try {
  const hb = await heartbeatData.get(getDb(), WORKER_NAME);
  if (!hb) {
    console.error("[healthcheck] sem batimento do worker");
  } else {
    const idade = Date.now() - hb.atualizadoEm.getTime();
    if (idade <= maxAgeMs) {
      code = 0;
    } else {
      console.error(`[healthcheck] último batimento há ${Math.round(idade / 1000)}s (limite ${Math.round(maxAgeMs / 1000)}s)`);
    }
  }
} catch (e) {
  console.error(`[healthcheck] falha ao consultar o banco (${e instanceof Error ? e.name : "erro"})`);
} finally {
  await closeDb().catch(() => undefined);
}
process.exit(code);
