import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { PASSWORD_MAX_BYTES, PASSWORD_MIN, passwordProblem } from "../../lib/password-policy.ts";
import { badRequest } from "../errors.ts";
import { getAppEnv } from "../env.ts";

export { PASSWORD_MAX_BYTES, PASSWORD_MIN };

export function assertPasswordAcceptable(senha: string) {
  const problema = passwordProblem(senha);
  if (problema) throw badRequest(problema, "senha_fraca");
}

/** Sem 0/O, 1/l/I: a senha temporária é lida por uma pessoa e digitada por outra. */
const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** 12 caracteres aleatórios (cerca de 70 bits) em três grupos, ex.: "Kf7m-Qw2P-xT9d". Gerada com aleatoriedade criptográfica. */
export function generateTemporaryPassword(): string {
  const grupo = () => Array.from({ length: 4 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join("");
  return `${grupo()}-${grupo()}-${grupo()}`;
}

export const hashPassword = (senha: string) => bcrypt.hash(senha, getAppEnv().BCRYPT_COST);

export const verifyPassword = (senha: string, hash: string) => bcrypt.compare(senha, hash).catch(() => false);

let dummy: Promise<string> | null = null;
/**
 * Hash descartável para comparar quando o e-mail não existe: o tempo de resposta fica igual ao de um
 * e-mail válido com senha errada, o que dificulta descobrir quais e-mails estão cadastrados.
 */
export function dummyHash() {
  dummy ??= bcrypt.hash("senha-descartavel-nao-usada", getAppEnv().BCRYPT_COST);
  return dummy;
}
