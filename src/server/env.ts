import { z } from "zod";

/**
 * Configuração do servidor, lida do ambiente (nunca do navegador).
 * Em desenvolvimento, `.env.local` e `.env` são carregados automaticamente se existirem
 * (variáveis já definidas no ambiente têm prioridade).
 */

const dbSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL não configurada."),
  DATABASE_SSL: z.enum(["require", "verify", "disable"]).default("require"),
  DATABASE_CA_CERT: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
});

const appSchema = z.object({
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(168),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  ALLOWED_ORIGINS: z.string().optional(),
});

/**
 * Chave de criptografia das credenciais Z-API (AES-256-GCM). Só existe no servidor. Aceita 32 bytes em hexadecimal
 * (64 caracteres) ou em base64. Gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
const zapiSchema = z.object({
  ZAPI_ENCRYPTION_KEY: z
    .string({ required_error: "ZAPI_ENCRYPTION_KEY não configurada." })
    .transform((v, ctx) => {
      const raw = v.trim();
      const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
      if (key.length !== 32) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A chave deve ter 32 bytes (64 caracteres hexadecimais ou base64)." });
        return z.NEVER;
      }
      return key;
    }),
});

/** Token de app privado do HubSpot. Só existe no servidor; o navegador nunca o recebe. */
const hubspotSchema = z.object({
  HUBSPOT_TOKEN: z.string().trim().min(1).optional(),
  HUBSPOT_API_TARGET: z.string().trim().url().default("https://api.hubapi.com"),
});

/**
 * Ritmo e limites do motor de disparos (worker). Todos opcionais; os padrões são conservadores, porque a Z-API usa o
 * WhatsApp Web e disparos rápidos demais podem bloquear o número.
 */
const dispatchSchema = z
  .object({
    /** De quanto em quanto tempo o worker olha a fila. */
    DISPATCH_TICK_MS: z.coerce.number().int().min(200).max(60_000).default(1_000),
    /** Intervalo ALEATÓRIO entre duas mensagens da mesma instância (entre o mínimo e o máximo). */
    DISPATCH_DELAY_MIN_MS: z.coerce.number().int().min(0).max(600_000).default(8_000),
    DISPATCH_DELAY_MAX_MS: z.coerce.number().int().min(0).max(600_000).default(20_000),
    /** Tentativas por mensagem (a 1ª conta) antes de virar falha definitiva. */
    DISPATCH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    /** Espera antes da 2ª tentativa; dobra a cada nova tentativa. */
    DISPATCH_RETRY_BASE_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
    /** Máximo de mensagens enviadas por dia (fuso de Brasília) por instância. */
    DISPATCH_DAILY_LIMIT: z.coerce.number().int().min(1).max(100_000).default(500),
    /** Mensagem "enviando" há mais que isto (worker caiu no meio do envio) vira falha, para nunca enviar em dobro. */
    DISPATCH_STALE_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(600_000),
    /** Falhas seguidas que pausam a campanha automaticamente. */
    DISPATCH_MAX_CONSECUTIVE_FAILURES: z.coerce.number().int().min(1).max(100).default(5),
    /** A cada quantos envios a conexão da instância é reconsultada na Z-API. */
    DISPATCH_STATUS_CHECK_EVERY: z.coerce.number().int().min(1).max(1_000).default(25),
    /**
     * Janela de horário de envio (fuso de Brasília). Preencha INÍCIO e FIM ("HH:MM") para ligar; vazio = envia a qualquer hora.
     * Dias: 1 = segunda ... 7 = domingo. Fora da janela o worker não envia; as campanhas ficam Em andamento esperando abrir.
     */
    /** Dias que a auditoria é guardada (o worker apaga o que for mais antigo). */
    AUDIT_RETENTION_DAYS: z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int().min(30).max(3650).optional()),
    DISPATCH_WINDOW_START: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use o formato HH:MM").optional()),
    DISPATCH_WINDOW_END: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use o formato HH:MM").optional()),
    DISPATCH_WINDOW_DAYS: z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(/^[1-7](,[1-7])*$/, "use números de 1 a 7 separados por vírgula").default("1,2,3,4,5")),
  })
  .refine((e) => e.DISPATCH_DELAY_MIN_MS <= e.DISPATCH_DELAY_MAX_MS, { message: "não pode ser maior que DISPATCH_DELAY_MAX_MS.", path: ["DISPATCH_DELAY_MIN_MS"] })
  .refine((e) => (e.DISPATCH_WINDOW_START === undefined) === (e.DISPATCH_WINDOW_END === undefined), { message: "preencha início e fim juntos.", path: ["DISPATCH_WINDOW_START"] })
  .refine((e) => !e.DISPATCH_WINDOW_START || !e.DISPATCH_WINDOW_END || e.DISPATCH_WINDOW_START < e.DISPATCH_WINDOW_END, { message: "o início precisa ser antes do fim.", path: ["DISPATCH_WINDOW_START"] });

/**
 * Segredo do webhook da Z-API. Vai no endereço (/api/webhooks/zapi/<segredo>): a Z-API não assina as chamadas, então o
 * segredo no endereço é o que impede qualquer pessoa de forjar avisos de entrega. Sem ele, o webhook fica desligado.
 */
const zapiWebhookSchema = z.object({
  ZAPI_WEBHOOK_SECRET: z.string().trim().min(24).max(200).regex(/^[A-Za-z0-9_-]+$/, "use só letras, números, _ e -").optional(),
});

export type DbEnv = z.infer<typeof dbSchema>;
export type AppEnv = z.infer<typeof appSchema>;

let dotenvLoaded = false;

/** Carrega `.env.local` e `.env` no `process.env`, sem sobrescrever o que já existe. Não faz nada fora do Node. */
export function loadDotEnv() {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  if (typeof process === "undefined" || typeof process.loadEnvFile !== "function") return;
  for (const file of [".env.local", ".env"]) {
    try {
      process.loadEnvFile(file);
    } catch {
      /* arquivo ausente: segue com o ambiente atual */
    }
  }
}

export const isProduction = () => typeof process !== "undefined" && process.env["NODE_ENV"] === "production";

function parse<S extends z.ZodTypeAny>(schema: S): z.infer<S> {
  loadDotEnv();
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Lista só os NOMES das variáveis com problema, nunca os valores.
    const campos = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "?"))].join(", ");
    throw new Error(`Configuração de ambiente inválida: ${campos}. Veja o .env.example.`);
  }
  return parsed.data;
}

/** Configuração do banco. Lida a cada chamada (barato, e deixa os testes ajustarem variáveis). */
export const getDbEnv = (): DbEnv => parse(dbSchema);

/** Configuração de sessão/senhas (não depende do banco). */
export function getAppEnv(): AppEnv {
  const env = parse(appSchema);
  if (isProduction() && env.BCRYPT_COST < 10) {
    throw new Error("Configuração de ambiente inválida: BCRYPT_COST. Em produção o mínimo é 10.");
  }
  return env;
}

/** Chave de criptografia da Z-API. Lida só quando uma instância é gravada/lida, para o app subir mesmo sem ela configurada. */
export const getZapiEnv = () => parse(zapiSchema);

/** Configuração do HubSpot, lida só quando uma consulta é feita (o app sobe mesmo sem ela). */
export const getHubspotEnv = () => parse(hubspotSchema);

/** Configuração do motor de disparos (lida pelo worker). */
export const getDispatchEnv = () => parse(dispatchSchema);

export const getZapiWebhookEnv = () => parse(zapiWebhookSchema);
