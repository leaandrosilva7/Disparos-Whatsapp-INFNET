import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

/**
 * Criptografia das credenciais Z-API (AES-256-GCM). A chave vem de ZAPI_ENCRYPTION_KEY e só é usada aqui, no servidor.
 * Formato guardado: "v1:<iv>:<tag>:<texto cifrado>" (base64). O id do usuário e o nome do campo entram como dado
 * autenticado (AAD): um valor copiado para outra linha ou outro campo não decifra.
 */
export type ZapiField = "instance_id" | "token" | "client_token";

const VERSION = "v1";
const aad = (userId: string, field: ZapiField) => Buffer.from(`zapi:${userId}:${field}`, "utf8");

export function encryptField(key: Buffer, userId: string, field: ZapiField, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(userId, field));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** Lança erro se o valor foi adulterado, pertence a outro usuário/campo ou a chave mudou. Nunca inclua o texto no log. */
export function decryptField(key: Buffer, userId: string, field: ZapiField, stored: string): string {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== VERSION || !iv || !tag || !data) throw new Error("Formato de credencial cifrada desconhecido.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAAD(aad(userId, field));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

/**
 * Impressão digital do ID da instância (HMAC-SHA256 com chave derivada). Serve só para impedir que dois usuários
 * apontem para a mesma instância, sem guardar o ID em texto claro. Maiúsculas/minúsculas não contam como instâncias diferentes.
 */
export function fingerprintInstanceId(key: Buffer, instanceId: string): string {
  const derived = Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "zapi-instance-id-fingerprint", 32));
  return createHmac("sha256", derived).update(instanceId.trim().toLowerCase()).digest("hex");
}
