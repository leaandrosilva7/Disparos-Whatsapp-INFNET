/**
 * Simula um aviso de entrega ou leitura da Z-API, para testar o webhook SEM depender da Z-API nem de alguém abrir a mensagem.
 *
 * Uso:
 *   npm run webhook:simular -- READ                     marca como LIDA a última mensagem enviada que ainda não foi lida
 *   npm run webhook:simular -- RECEIVED                 marca como ENTREGUE a última enviada que ainda não foi entregue
 *   npm run webhook:simular -- READ <id-na-zapi>        a mensagem com esse id (coluna zapi_message_id)
 * O endereço do app vem de APP_URL (padrão http://localhost:3000). O segredo e o banco vêm do .env.local, como no resto do projeto.
 *
 * ATENÇÃO: isto grava de verdade no banco do .env.local ("lida" de mentira). Use só em ambiente de teste.
 */
import { closeDb, getDb } from "../src/server/db/client.ts";
import { getZapiWebhookEnv } from "../src/server/env.ts";

const [status, idArg] = process.argv.slice(2);
if (status !== "READ" && status !== "RECEIVED") {
  console.error("Uso: npm run webhook:simular -- <READ|RECEIVED> [id-da-mensagem-na-zapi]");
  process.exit(1);
}

const secret = getZapiWebhookEnv().ZAPI_WEBHOOK_SECRET;
if (!secret) {
  console.error("ZAPI_WEBHOOK_SECRET não está configurado no .env.local: o webhook está desligado.");
  process.exit(1);
}
const base = (process.env["APP_URL"] ?? "http://localhost:3000").replace(/\/$/, "");

try {
  let id = idArg;
  if (!id) {
    const r = await getDb().query<{ zapi_message_id: string; nome: string }>(
      `select m.zapi_message_id, c.nome
         from campaign_messages m join campaigns c on c.id = m.campaign_id
        where m.status = 'enviada' and m.zapi_message_id is not null and ${status === "READ" ? "m.lida_em is null" : "m.entregue_em is null"}
        order by m.enviada_em desc limit 1`,
    );
    if (!r.rows[0]) {
      console.error(`Não há mensagem enviada ${status === "READ" ? "e ainda não lida" : "e ainda não entregue"} neste banco. Envie uma campanha primeiro.`);
      process.exit(1);
    }
    id = r.rows[0].zapi_message_id;
    console.log(`Mensagem escolhida: campanha "${r.rows[0].nome}", id na Z-API ${id}`);
  }
  console.log(`Enviando aviso ${status} para ${base}/api/webhooks/zapi/<segredo> ...`);
  const res = await fetch(`${base}/api/webhooks/zapi/${encodeURIComponent(secret)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "MessageStatusCallback", status, ids: [id], momment: Date.now(), instanceId: "simulado" }),
  });
  console.log(`Resposta: HTTP ${res.status} ${await res.text()}`);
  if (res.status === 404) console.error("404: o app não conhece esse segredo. Confira se o app foi reiniciado depois de definir ZAPI_WEBHOOK_SECRET e se APP_URL aponta para ele.");
  process.exitCode = res.ok ? 0 : 1;
} catch (e) {
  console.error("Falhou:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await closeDb();
}
