import { zapiData, type CipherSet, type ZapiRow, type ZapiStateRow } from "../data/zapi.ts";
import type { AuthUser } from "../data/types.ts";
import { usersData } from "../data/users.ts";
import type { Db } from "../db/client.ts";
import { uniqueViolation } from "../db/errors.ts";
import { getZapiEnv } from "../env.ts";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors.ts";
import { assertAdmin } from "./access.ts";
import { decryptField, encryptField, fingerprintInstanceId } from "./zapi-crypto.ts";
import {
  checkConnection,
  CLIENT_TOKEN_FORMAT,
  INSTANCE_ID_FORMAT,
  TOKEN_FORMAT,
  type ZapiCredentials,
  type ZapiErrorCode,
} from "./zapi-client.ts";

export type ZapiStatus = "nao_configurada" | "aguardando_validacao" | "conectada" | "desconectada" | "erro";

/** O que o painel do ADMIN pode ver de uma instância. NUNCA contém ID, token ou Client-Token (nem cifrados). */
export type ZapiResumo = {
  configurada: boolean;
  status: ZapiStatus;
  /** Houve um teste bem-sucedido desde a última troca de credenciais. */
  validada: boolean;
  validadoEm: Date | null;
  verificadoEm: Date | null;
  numero: string | null;
  mensagem: string | null;
};

const MSG_AGUARDANDO = "Credenciais salvas. Faça o teste de conexão para liberar os disparos.";
const MSG_DESCONECTADA =
  "As credenciais estão corretas e a instância existe, mas o WhatsApp não está conectado nela. Conecte o número no painel da Z-API (QR Code) e teste novamente.";
const MSG_ERRO_GENERICO = "Não foi possível consultar a instância na Z-API. Tente novamente.";
const ERROR_MESSAGES: Record<ZapiErrorCode, string> = {
  credenciais_recusadas: "A Z-API recusou as credenciais ou não encontrou a instância. Confira o ID da instância, o token e o Client-Token.",
  limite_requisicoes: "A Z-API limitou as requisições. Aguarde alguns instantes e teste novamente.",
  zapi_indisponivel: "A Z-API está com problemas no momento (erro do lado dela). Tente novamente em instantes.",
  timeout: "A Z-API não respondeu a tempo. Tente novamente.",
  rede: "O servidor não conseguiu se conectar à Z-API. Verifique a saída de rede do servidor e tente novamente.",
  resposta_invalida: "A Z-API respondeu em um formato inesperado. Tente novamente; se persistir, confira a documentação da Z-API.",
};

const NAO_CONFIGURADA: ZapiResumo = { configurada: false, status: "nao_configurada", validada: false, validadoEm: null, verificadoEm: null, numero: null, mensagem: null };

function toResumo(r: ZapiStateRow | null): ZapiResumo {
  if (!r) return NAO_CONFIGURADA;
  const mensagem =
    r.status === "aguardando_validacao" ? MSG_AGUARDANDO
    : r.status === "desconectada" ? MSG_DESCONECTADA
    : r.status === "erro" ? (ERROR_MESSAGES[r.erroCodigo as ZapiErrorCode] ?? MSG_ERRO_GENERICO)
    : null;
  return { configurada: true, status: r.status, validada: r.validadoEm !== null, validadoEm: r.validadoEm, verificadoEm: r.verificadoEm, numero: r.numero, mensagem };
}

/** Apta para disparos: conectada E validada. */
const isApta = (r: Pick<ZapiStateRow, "status" | "validadoEm"> | null) => !!r && r.status === "conectada" && r.validadoEm !== null;

/** A chave de criptografia é lida só quando preciso; sem ela o ADMIN recebe uma mensagem clara (e nada é gravado). */
function requireKey(): Buffer {
  try {
    return getZapiEnv().ZAPI_ENCRYPTION_KEY;
  } catch {
    throw new AppError(503, "zapi_chave_ausente", "A chave de criptografia das instâncias Z-API não está configurada no servidor (ZAPI_ENCRYPTION_KEY).");
  }
}

function decryptAll(key: Buffer, row: ZapiRow): ZapiCredentials {
  try {
    return {
      instanceId: decryptField(key, row.userId, "instance_id", row.instanceIdCifrado),
      token: decryptField(key, row.userId, "token", row.tokenCifrado),
      clientToken: decryptField(key, row.userId, "client_token", row.clientTokenCifrado),
    };
  } catch {
    throw conflict("Não foi possível ler as credenciais salvas (a chave de criptografia pode ter mudado). Cadastre as credenciais novamente.", "credenciais_ilegiveis");
  }
}

type Input = { instanceId?: string | undefined; token?: string | undefined; clientToken?: string | undefined };

/** Campo vazio = "não alterar". Valida o formato dos informados. */
function cleanInput(input: Input): Input {
  const out: Input = {};
  const take = (k: keyof Input, v: string | undefined, re: RegExp, nome: string) => {
    const t = v?.trim();
    if (!t) return;
    if (!re.test(t)) throw badRequest(`${nome} em formato inválido.`, "credencial_invalida");
    out[k] = t;
  };
  take("instanceId", input.instanceId, INSTANCE_ID_FORMAT, "ID da instância");
  take("token", input.token, TOKEN_FORMAT, "Token da instância");
  take("clientToken", input.clientToken, CLIENT_TOKEN_FORMAT, "Client-Token");
  return out;
}

function mapUnique(e: unknown): never {
  const c = uniqueViolation(e);
  if (c === null) throw e;
  if (c.includes("instance_hash")) throw conflict("Esta instância Z-API já está vinculada a outro usuário.", "instancia_em_uso");
  throw conflict("As credenciais deste usuário acabaram de ser alteradas por outra ação. Recarregue e tente novamente.", "conflito");
}

async function requireUser(db: Db, userId: string) {
  const u = await usersData.findById(db, userId);
  if (!u) throw notFound("Usuário não encontrado.");
  return u;
}

/** Consulta a Z-API com as credenciais salvas e grava o resultado. Usada pelo teste, pela reconsulta e pela trava de disparo. */
async function checkAndRecord(db: Db, userId: string): Promise<ZapiResumo> {
  const row = await zapiData.find(db, userId);
  if (!row) throw conflict("Este usuário ainda não tem instância Z-API configurada.", "instancia_nao_configurada");
  const creds = decryptAll(requireKey(), row);
  const r = await checkConnection(creds);
  const ok = await zapiData.recordCheck(
    db,
    userId,
    row.revisao,
    r.estado === "conectada" ? { status: "conectada", numero: r.numero, erroCodigo: null }
    : r.estado === "desconectada" ? { status: "desconectada", numero: null, erroCodigo: null }
    : { status: "erro", numero: null, erroCodigo: r.codigo },
  );
  // As credenciais mudaram enquanto o teste rodava: o resultado pertence às credenciais antigas e não pode valer.
  if (!ok) throw conflict("As credenciais foram alteradas durante o teste. Teste novamente.", "credenciais_alteradas");
  return toResumo(await zapiData.find(db, userId));
}

/** Situação da instância do ponto de vista do motor de disparos (sempre consultada na Z-API, na hora). */
export type ZapiProbe = "pronta" | "desconectada" | "recusada" | "nao_pronta" | "nao_configurada" | "ilegivel" | "indisponivel_temporario";

export const zapiInstancesService = {
  /** Estado de todas as instâncias, por usuário (ADMIN). */
  async listResumos(db: Db, actor: AuthUser) {
    assertAdmin(actor);
    return new Map((await zapiData.listStates(db)).map((r) => [r.userId, toResumo(r)]));
  },

  async get(db: Db, actor: AuthUser, userId: string) {
    assertAdmin(actor);
    await requireUser(db, userId);
    return toResumo(await zapiData.find(db, userId));
  },

  /**
   * Cadastra (os três campos são obrigatórios) ou altera (só os campos informados) as credenciais do usuário.
   * Qualquer valor realmente diferente invalida a validação anterior: é preciso um novo teste bem-sucedido.
   */
  async save(db: Db, actor: AuthUser, userId: string, raw: Input) {
    assertAdmin(actor);
    await requireUser(db, userId);
    const input = cleanInput(raw);
    const existing = await zapiData.find(db, userId);

    if (!existing) {
      if (!input.instanceId || !input.token || !input.clientToken) throw badRequest("Informe o ID da instância, o token e o Client-Token.", "credenciais_incompletas");
      const key = requireKey();
      try {
        await zapiData.insert(
          db,
          userId,
          {
            instanceIdCifrado: encryptField(key, userId, "instance_id", input.instanceId),
            tokenCifrado: encryptField(key, userId, "token", input.token),
            clientTokenCifrado: encryptField(key, userId, "client_token", input.clientToken),
          },
          fingerprintInstanceId(key, input.instanceId),
        );
      } catch (e) {
        mapUnique(e);
      }
      return toResumo(await zapiData.find(db, userId));
    }

    if (!input.instanceId && !input.token && !input.clientToken) return toResumo(existing);
    const key = requireKey();
    const changes: Partial<CipherSet> = {};
    let hash: string | null = null;
    // Só conta como alteração se o valor for diferente do salvo (valor ilegível = alterado).
    const differs = (field: "instance_id" | "token" | "client_token", stored: string, novo: string) => {
      try {
        return decryptField(key, userId, field, stored) !== novo;
      } catch {
        return true;
      }
    };
    if (input.instanceId && differs("instance_id", existing.instanceIdCifrado, input.instanceId)) {
      changes.instanceIdCifrado = encryptField(key, userId, "instance_id", input.instanceId);
      hash = fingerprintInstanceId(key, input.instanceId);
    }
    if (input.token && differs("token", existing.tokenCifrado, input.token)) changes.tokenCifrado = encryptField(key, userId, "token", input.token);
    if (input.clientToken && differs("client_token", existing.clientTokenCifrado, input.clientToken)) {
      changes.clientTokenCifrado = encryptField(key, userId, "client_token", input.clientToken);
    }
    if (!Object.keys(changes).length) return toResumo(existing);

    try {
      if (!(await zapiData.updateCredentials(db, userId, existing.revisao, changes, hash))) {
        throw conflict("As credenciais foram alteradas por outra ação. Recarregue e tente novamente.", "conflito");
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      mapUnique(e);
    }
    return toResumo(await zapiData.find(db, userId));
  },

  /** Desvincula a instância do usuário (apaga as credenciais cifradas). Novos disparos ficam bloqueados até um novo cadastro e teste. */
  async remove(db: Db, actor: AuthUser, userId: string) {
    assertAdmin(actor);
    await requireUser(db, userId);
    if (!(await zapiData.remove(db, userId))) throw notFound("Este usuário não tem instância Z-API vinculada.");
    return NAO_CONFIGURADA;
  },

  /** Teste de conexão / nova consulta de estado (ADMIN): pergunta à Z-API de verdade e grava o resultado. */
  async check(db: Db, actor: AuthUser, userId: string) {
    assertAdmin(actor);
    await requireUser(db, userId);
    return checkAndRecord(db, userId);
  },

  /**
   * Visão mínima da PRÓPRIA instância, para qualquer usuário logado (sidebar e botões de campanha).
   * Só traz o número e se está apta: detalhes de estado, erros e credenciais são exclusivos do ADMIN.
   */
  async ownStatus(db: Db, user: AuthUser) {
    const row = await zapiData.find(db, user.id);
    return { numero: row?.numero ?? null, apta: isApta(row) };
  },

  /**
   * Trava dos disparos (iniciar/retomar campanha). O responsável é o criador da campanha e só ele a dispara, com a
   * PRÓPRIA instância: ela nunca vem do navegador. Exige instância configurada, validada e conectada, e reconsulta a
   * Z-API na hora (um estado antigo de "conectada" não basta). Mensagens sem detalhes: quem corrige é o ADMIN.
   */
  async assertCanDispatch(db: Db, actor: AuthUser, responsavelId: string | null) {
    if (!responsavelId) throw conflict("Esta campanha não tem um usuário responsável e não pode ser disparada.", "campanha_sem_responsavel");
    if (responsavelId !== actor.id) {
      throw forbidden("Somente o responsável pela campanha pode iniciá-la ou retomá-la, pois os disparos usam a instância Z-API dele.");
    }
    const indisponivel = () => conflict("Sua instância Z-API não está pronta para disparos. Procure o administrador para regularizar a conexão.", "instancia_indisponivel");
    const row = await zapiData.find(db, actor.id);
    if (!row) throw conflict("Você ainda não tem uma instância Z-API configurada. Procure o administrador.", "instancia_nao_configurada");
    if (!isApta(row)) throw indisponivel();
    let atual: ZapiResumo;
    try {
      atual = await checkAndRecord(db, actor.id);
    } catch (e) {
      if (e instanceof AppError && (e.code === "credenciais_ilegiveis" || e.code === "credenciais_alteradas" || e.code === "zapi_chave_ausente")) throw indisponivel();
      throw e;
    }
    if (atual.status !== "conectada" || !atual.validada) throw indisponivel();
  },

  // ---- Uso INTERNO do motor de disparos (nunca exposto por rota HTTP) -------------------------------------------------

  /**
   * Credenciais decifradas da instância do usuário, para o motor enviar mensagens. `null` = sem instância.
   * Só o worker chama isto; o resultado nunca é registrado em log nem devolvido por API.
   */
  async credentialsForDispatch(db: Db, userId: string): Promise<ZapiCredentials | null> {
    const row = await zapiData.find(db, userId);
    return row ? decryptAll(requireKey(), row) : null;
  },

  /** Usuário dono da instância cujo id veio no aviso do webhook; null se desconhecida ou sem chave configurada. */
  async userIdForInstance(db: Db, instanceId: string): Promise<string | null> {
    let key: Buffer;
    try {
      key = requireKey();
    } catch {
      return null;
    }
    return zapiData.userIdByInstanceHash(db, fingerprintInstanceId(key, instanceId));
  },

  /** Reconsulta a Z-API e grava o resultado (como o teste do ADMIN). Diz se a instância está pronta para o motor continuar. */
  async probeForDispatch(db: Db, userId: string): Promise<ZapiProbe> {
    if (!(await zapiData.find(db, userId))) return "nao_configurada";
    let r: ZapiResumo;
    try {
      r = await checkAndRecord(db, userId);
    } catch (e) {
      if (e instanceof AppError && (e.code === "credenciais_ilegiveis" || e.code === "zapi_chave_ausente")) return "ilegivel";
      if (e instanceof AppError && e.code === "credenciais_alteradas") return "indisponivel_temporario";
      throw e;
    }
    if (r.status === "conectada") return r.validada ? "pronta" : "nao_pronta";
    if (r.status === "desconectada") return "desconectada";
    if (r.status === "erro") return (await zapiData.find(db, userId))?.erroCodigo === "credenciais_recusadas" ? "recusada" : "indisponivel_temporario";
    return "nao_pronta";
  },
};

