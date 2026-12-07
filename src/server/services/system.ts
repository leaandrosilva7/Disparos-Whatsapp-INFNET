/** Saúde do sistema para a página do ADMIN: worker (batimento), fila de envio, configuração e webhook. Somente leitura. */
import { describeSendWindow, parseSendWindow } from "../../lib/send-window.ts";
import { heartbeatData } from "../data/audit.ts";
import type { Db } from "../db/client.ts";
import { getDispatchEnv } from "../env.ts";
import { webhookConfigState, webhookStats } from "./zapi-webhook.ts";

/** O worker bate a cada ~10 s; sem bater há mais que isto, é tratado como parado. */
const ALIVE_MS = 30_000;
export const WORKER_NAME = "disparos";

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

export const systemService = {
  async status(db: Db, now: Date = new Date()) {
    const [hb, q] = await Promise.all([
      heartbeatData.get(db, WORKER_NAME),
      db.query<{ em_andamento: number; pausadas: number; pendentes: number; enviando: number; enviadas_hoje: number; falhas_hoje: number; ultimo_envio: Date | null; ultimo_aviso: Date | null }>(
        `select
           (select count(*)::int from campaigns where status = 'Em andamento') as em_andamento,
           (select count(*)::int from campaigns where status = 'Pausada') as pausadas,
           (select count(*)::int from campaign_messages where status = 'pendente') as pendentes,
           (select count(*)::int from campaign_messages where status = 'enviando') as enviando,
           (select count(*)::int from campaign_messages where status = 'enviada'
              and (enviada_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date) as enviadas_hoje,
           (select count(*)::int from campaign_messages where status = 'falha'
              and (atualizado_em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date) as falhas_hoje,
           (select max(enviada_em) from campaign_messages) as ultimo_envio,
           (select max(greatest(entregue_em, lida_em, respondida_em)) from campaign_messages) as ultimo_aviso`,
      ),
    ]);
    const x = q.rows[0]!;
    const env = safe(() => getDispatchEnv());
    const janela = env ? parseSendWindow(env.DISPATCH_WINDOW_START, env.DISPATCH_WINDOW_END, env.DISPATCH_WINDOW_DAYS) : null;
    return {
      agora: now.toISOString(),
      banco: { ok: true },
      worker: {
        ativo: hb ? now.getTime() - hb.atualizadoEm.getTime() < ALIVE_MS : false,
        ultimaBatida: hb?.atualizadoEm.toISOString() ?? null,
        iniciadoEm: hb?.iniciadoEm.toISOString() ?? null,
      },
      fila: { campanhasEmAndamento: x.em_andamento, campanhasPausadas: x.pausadas, pendentes: x.pendentes, enviando: x.enviando, enviadasHoje: x.enviadas_hoje, falhasHoje: x.falhas_hoje, ultimoEnvio: x.ultimo_envio?.toISOString() ?? null },
      config: env
        ? { intervaloSegundos: [env.DISPATCH_DELAY_MIN_MS / 1000, env.DISPATCH_DELAY_MAX_MS / 1000], limiteDiario: env.DISPATCH_DAILY_LIMIT, tentativas: env.DISPATCH_MAX_ATTEMPTS, janela: janela ? describeSendWindow(janela) : null }
        : null,
      webhook: {
        estado: webhookConfigState(),
        configurado: webhookConfigState() === "configurado",
        /** Última entrega/leitura/resposta efetivamente gravada (vem do banco; sobrevive a reinício). */
        ultimoAviso: x.ultimo_aviso?.toISOString() ?? null,
        /** O que chegou desde que o app iniciou (na memória): ajuda a diagnosticar a configuração. */
        recebidos: {
          total: webhookStats.total,
          ignorados: webhookStats.ignorados,
          segredoInvalido: webhookStats.segredoInvalido,
          ultimoEm: webhookStats.ultimoEm?.toISOString() ?? null,
          ultimoTipo: webhookStats.ultimoTipo,
          ultimoStatus: webhookStats.ultimoStatus,
          ultimoAplicados: webhookStats.ultimoAplicados,
          ultimoSegredoInvalidoEm: webhookStats.ultimoSegredoInvalidoEm?.toISOString() ?? null,
        },
      },
    };
  },
};
