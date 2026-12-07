import { createHash, timingSafeEqual } from "node:crypto";
import { getDb } from "../db/client.ts";
import { getZapiWebhookEnv } from "../env.ts";
import { logComFreio, registerWebhookEvent, registerWebhookSecretMismatch, webhookConfigState, zapiWebhookService } from "../services/zapi-webhook.ts";

const MAX_BODY = 64 * 1024;
const NOT_FOUND = () => new Response(null, { status: 404 });

/** Compara em tempo constante (sem vazar, pelo tempo de resposta, quantas letras do segredo estavam certas). */
function sameSecret(a: string, b: string) {
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

/**
 * Webhook da Z-API (POST /api/webhooks/zapi/<segredo>). Público de propósito: a Z-API não tem sessão. A proteção é o segredo
 * no endereço; segredo errado ou webhook desligado responde 404 (não revela que a rota existe). Devolve 200 rápido: a Z-API
 * reenvia o que recebe com erro, então só há 5xx quando o banco falha.
 */
export async function zapiWebhookHandler(request: Request, secret: string): Promise<Response> {
  const estado = webhookConfigState();
  if (estado !== "configurado") {
    // Sem isto, "desligado" e "segredo inválido" seriam um 404 mudo. O log diz qual é o caso.
    logComFreio(
      estado,
      600_000,
      estado === "invalido"
        ? "ZAPI_WEBHOOK_SECRET INVÁLIDO: use de 24 a 200 caracteres com só letras, números, _ e - (ex.: openssl rand -hex 24; base64 não serve, tem + / =). O webhook está desligado."
        : "chamada recebida, mas o webhook está DESLIGADO (ZAPI_WEBHOOK_SECRET não está definido no servidor).",
    );
    return NOT_FOUND();
  }
  const esperado = getZapiWebhookEnv().ZAPI_WEBHOOK_SECRET!;
  if (!sameSecret(secret, esperado)) {
    registerWebhookSecretMismatch();
    return NOT_FOUND();
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return new Response(null, { status: 413 });
  const texto = await request.text();
  if (texto.length > MAX_BODY) return new Response(null, { status: 413 });
  let payload: unknown;
  try {
    payload = JSON.parse(texto);
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const r = await zapiWebhookService.handle(getDb(), payload);
    registerWebhookEvent(payload, r);
    if (r.tipo !== "ignorado") console.log(`[webhook] ${r.tipo}: ${r.aplicados} mensagem(ns)`);
    return Response.json({ ok: true });
  } catch (e) {
    console.error(`[webhook] falha ao processar (${e instanceof Error ? e.name : "erro"})`);
    return new Response(null, { status: 500 });
  }
}
