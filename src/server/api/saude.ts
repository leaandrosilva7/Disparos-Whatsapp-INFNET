import { getDb } from "../db/client.ts";

/**
 * Verificação de saúde para o Docker e monitoramento: responde 200 se o app consegue falar com o banco, 503 se não.
 * Pública de propósito (o Docker não tem sessão) e sem nenhum dado: só `ok`. O motivo da falha vai para o log, não para a resposta.
 */
export async function saudeHandler(): Promise<Response> {
  try {
    await getDb().query("select 1");
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error(`[saude] banco indisponível (${e instanceof Error ? e.name : "erro"})`);
    return Response.json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
