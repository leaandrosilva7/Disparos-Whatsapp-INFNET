/**
 * Cliente da Z-API: consulta de status/dispositivo e envio de texto (`sendText`, usado SÓ pelo motor de disparos no
 * servidor). Nenhuma resposta é simulada.
 *
 * ATENÇÃO — conferir na documentação oficial (https://developer.z-api.io/) antes de ir para produção:
 *   - URL base e formato do caminho:  https://api.z-api.io/instances/{ID}/token/{TOKEN}/...
 *   - Header do token de segurança da conta:  Client-Token
 *   - GET .../status  -> { connected: boolean, error?: string, smartphoneConnected?: boolean }
 *   - GET .../device  -> { phone?: string, ... }   (usado só para obter o número; falha aqui não invalida o teste)
 *   - POST .../send-text  corpo { phone: "5521988910018", message: "..." }  -> { zaapId, messageId, id }
 * Tudo que depende desses detalhes está concentrado neste arquivo.
 *
 * Segurança: a URL contém o token da instância. Por isso ela NUNCA é registrada em log nem aparece em mensagens de erro,
 * e o ID/token são validados (só caracteres seguros) antes de entrar no caminho.
 */
export type ZapiCredentials = { instanceId: string; token: string; clientToken: string };

export type ZapiErrorCode = "credenciais_recusadas" | "limite_requisicoes" | "zapi_indisponivel" | "timeout" | "rede" | "resposta_invalida";

export type ZapiCheck = { estado: "conectada"; numero: string | null } | { estado: "desconectada" } | { estado: "erro"; codigo: ZapiErrorCode };

const BASE_URL = "https://api.z-api.io";
const TIMEOUT_MS = 10_000;
const MAX_BODY_CHARS = 64 * 1024;

/** Formatos aceitos (restritivos de propósito: o ID e o token vão dentro do caminho da URL). */
export const INSTANCE_ID_FORMAT = /^[A-Za-z0-9]{8,64}$/;
export const TOKEN_FORMAT = /^[A-Za-z0-9]{8,128}$/;
export const CLIENT_TOKEN_FORMAT = /^[\x21-\x7E]{8,255}$/; // ASCII visível, sem espaços nem quebras de linha (vai em header)

type Fetch = typeof fetch;
let fetchImpl: Fetch = (input, init) => globalThis.fetch(input, init);

/** Só para testes: troca a camada HTTP. `null` restaura o fetch real. */
export function setZapiFetch(f: Fetch | null) {
  fetchImpl = f ?? ((input, init) => globalThis.fetch(input, init));
}

type Raw = { ok: true; status: number; body: unknown } | { ok: false; codigo: ZapiErrorCode };

async function get(c: ZapiCredentials, path: "/status" | "/device"): Promise<Raw> {
  const url = `${BASE_URL}/instances/${encodeURIComponent(c.instanceId)}/token/${encodeURIComponent(c.token)}${path}`;
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { "Client-Token": c.clientToken, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = (await res.text()).slice(0, MAX_BODY_CHARS);
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: true, status: res.status, body };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    // Só o tipo do erro é registrado: a mensagem de rede pode conter a URL (e portanto o token).
    console.error(`[zapi] falha de comunicação (${name || "erro"}) em ${path}`);
    return { ok: false, codigo: name === "TimeoutError" || name === "AbortError" ? "timeout" : "rede" };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Número informado pela instância -> E.164, ou null se não vier num formato utilizável. */
function toE164(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  return /^[1-9][0-9]{7,14}$/.test(digits) ? `+${digits}` : null;
}

async function readNumber(c: ZapiCredentials): Promise<string | null> {
  const r = await get(c, "/device");
  if (!r.ok || r.status < 200 || r.status > 299 || !isObject(r.body)) return null;
  return toE164(r.body["phone"]);
}

/** Pergunta à Z-API, de verdade, se as credenciais valem, se a instância existe e se está conectada. */
export async function checkConnection(c: ZapiCredentials): Promise<ZapiCheck> {
  const r = await get(c, "/status");
  if (!r.ok) return { estado: "erro", codigo: r.codigo };

  if (r.status === 429) return { estado: "erro", codigo: "limite_requisicoes" };
  if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 404) return { estado: "erro", codigo: "credenciais_recusadas" };
  if (r.status >= 500) return { estado: "erro", codigo: "zapi_indisponivel" };
  if (r.status < 200 || r.status > 299) return { estado: "erro", codigo: "resposta_invalida" };

  if (!isObject(r.body) || typeof r.body["connected"] !== "boolean") return { estado: "erro", codigo: "resposta_invalida" };
  if (!r.body["connected"]) return { estado: "desconectada" };
  return { estado: "conectada", numero: await readNumber(c) };
}

// ---- Envio de texto ---------------------------------------------------------------------------------------------------

/**
 * Resultado de um envio. `tipo` diz o que o motor deve fazer:
 *  - tentar_de_novo: falha provisória, o envio NÃO aconteceu (limite de requisições, Z-API fora do ar, rede caiu antes);
 *  - definitivo:     a Z-API recusou esta mensagem (número inválido, por exemplo); não adianta repetir;
 *  - instancia:      problema com a instância/credenciais (afeta todas as mensagens): pausar a campanha;
 *  - desconhecido:   não se sabe se a mensagem saiu (tempo esgotado). Repetir poderia enviar em dobro; por isso não repete.
 */
export type ZapiSendResult =
  | { ok: true; messageId: string | null }
  | { ok: false; tipo: "tentar_de_novo" | "definitivo" | "instancia" | "desconhecido"; codigo: string };

const MAX_MESSAGE_CHARS = 4096;
const MAX_CAPTION_CHARS = 1024;
const PHONE_DIGITS = /^55[1-9][1-9]9[0-9]{8}$/;
/** Arquivos grandes demoram mais para subir. */
const MEDIA_TIMEOUT_MS = 60_000;

/** Um POST de envio para a Z-API, com a mesma classificação de resultado para texto e mídia. */
async function postSend(c: ZapiCredentials, endpoint: string, body: unknown, timeoutMs: number): Promise<ZapiSendResult> {
  const url = `${BASE_URL}/instances/${encodeURIComponent(c.instanceId)}/token/${encodeURIComponent(c.token)}${endpoint}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Client-Token": c.clientToken, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    // Só o tipo do erro é registrado (a mensagem de rede pode conter a URL, que contém o token). Nunca telefone nem texto.
    console.error(`[zapi] falha de comunicação (${name || "erro"}) em ${endpoint.split("/").slice(0, 2).join("/")}`);
    return name === "TimeoutError" || name === "AbortError" ? { ok: false, tipo: "desconhecido", codigo: "resultado_desconhecido" } : { ok: false, tipo: "tentar_de_novo", codigo: "rede" };
  }

  if (res.status >= 200 && res.status <= 299) {
    let corpo: unknown = null;
    try {
      corpo = JSON.parse((await res.text()).slice(0, MAX_BODY_CHARS));
    } catch {
      corpo = null;
    }
    const pick = (k: string) => (isObject(corpo) && typeof corpo[k] === "string" && corpo[k].length <= 100 ? (corpo[k] as string) : null);
    return { ok: true, messageId: pick("messageId") ?? pick("id") ?? pick("zaapId") };
  }
  if (res.status === 429) return { ok: false, tipo: "tentar_de_novo", codigo: "limite_requisicoes" };
  if (res.status >= 500) return { ok: false, tipo: "tentar_de_novo", codigo: "zapi_indisponivel" };
  if (res.status === 401 || res.status === 403 || res.status === 404) return { ok: false, tipo: "instancia", codigo: "credenciais_recusadas" };
  if (res.status === 400 || res.status === 422) return { ok: false, tipo: "definitivo", codigo: "rejeitada_pela_zapi" };
  return { ok: false, tipo: "definitivo", codigo: "resposta_inesperada" };
}

const DADOS_INVALIDOS: ZapiSendResult = { ok: false, tipo: "definitivo", codigo: "dados_invalidos" };

/** `phone`: só dígitos com DDI (ex.: 5521988910018). `message`: o texto já montado. */
export async function sendText(c: ZapiCredentials, phone: string, message: string): Promise<ZapiSendResult> {
  if (!PHONE_DIGITS.test(phone) || !message.trim() || message.length > MAX_MESSAGE_CHARS) return DADOS_INVALIDOS;
  return postSend(c, "/send-text", { phone, message }, TIMEOUT_MS);
}

/** O arquivo já em base64 (sem prefixo), como guardado no template. */
export type ZapiMedia = { tipo: "imagem" | "documento" | "audio"; nome: string; extensao: string; mime: string; base64: string };

/**
 * Imagem e documento levam o texto como legenda (uma mensagem só). Áudio não aceita legenda no WhatsApp: o motor manda o
 * texto antes, por `sendText`, e aqui só vai o áudio (a legenda é ignorada).
 * O arquivo vai em base64 no próprio pedido, então o servidor não precisa estar acessível pela Z-API.
 */
export async function sendMedia(c: ZapiCredentials, phone: string, media: ZapiMedia, caption: string): Promise<ZapiSendResult> {
  if (!PHONE_DIGITS.test(phone) || !media.base64) return DADOS_INVALIDOS;
  const uri = `data:${media.mime};base64,${media.base64}`;
  if (media.tipo === "audio") return postSend(c, "/send-audio", { phone, audio: uri }, MEDIA_TIMEOUT_MS);
  if (caption.length > MAX_CAPTION_CHARS) return DADOS_INVALIDOS;
  if (media.tipo === "imagem") return postSend(c, "/send-image", { phone, image: uri, caption }, MEDIA_TIMEOUT_MS);
  if (!/^[a-z0-9]{2,5}$/.test(media.extensao)) return DADOS_INVALIDOS;
  return postSend(c, `/send-document/${media.extensao}`, { phone, document: uri, fileName: media.nome, caption }, MEDIA_TIMEOUT_MS);
}
