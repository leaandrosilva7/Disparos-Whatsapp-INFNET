import type { Db } from "../db/client.ts";

export type ZapiStoredStatus = "aguardando_validacao" | "conectada" | "desconectada" | "erro";

/** Linha completa, COM os valores cifrados. Só o serviço da Z-API usa; nunca sai do backend. */
export type ZapiRow = {
  userId: string;
  instanceIdCifrado: string;
  tokenCifrado: string;
  clientTokenCifrado: string;
  status: ZapiStoredStatus;
  numero: string | null;
  validadoEm: Date | null;
  verificadoEm: Date | null;
  erroCodigo: string | null;
  revisao: number;
};

/** Estado sem nenhuma credencial (nem cifrada). */
export type ZapiStateRow = Pick<ZapiRow, "userId" | "status" | "numero" | "validadoEm" | "verificadoEm" | "erroCodigo">;

type Row = {
  user_id: string;
  instance_id_cifrado: string;
  token_cifrado: string;
  client_token_cifrado: string;
  status: ZapiStoredStatus;
  numero_whatsapp: string | null;
  validado_em: Date | null;
  verificado_em: Date | null;
  erro_codigo: string | null;
  revisao: number;
};

const toState = (r: Pick<Row, "user_id" | "status" | "numero_whatsapp" | "validado_em" | "verificado_em" | "erro_codigo">): ZapiStateRow => ({
  userId: r.user_id,
  status: r.status,
  numero: r.numero_whatsapp,
  validadoEm: r.validado_em,
  verificadoEm: r.verificado_em,
  erroCodigo: r.erro_codigo,
});

export type CipherSet = { instanceIdCifrado: string; tokenCifrado: string; clientTokenCifrado: string };

export const zapiData = {
  async find(db: Db, userId: string): Promise<ZapiRow | null> {
    const r = await db.query<Row>(
      `select user_id, instance_id_cifrado, token_cifrado, client_token_cifrado, status, numero_whatsapp, validado_em, verificado_em, erro_codigo, revisao
         from zapi_instances where user_id = $1`,
      [userId],
    );
    const x = r.rows[0];
    if (!x) return null;
    return {
      ...toState(x),
      instanceIdCifrado: x.instance_id_cifrado,
      tokenCifrado: x.token_cifrado,
      clientTokenCifrado: x.client_token_cifrado,
      revisao: x.revisao,
    };
  },

  /** Estado de todas as instâncias para o painel do ADMIN. Não seleciona nenhuma coluna de credencial. */
  /** Dono de uma instância, pelo fingerprint do instanceId (o id em si fica cifrado). */
  async userIdByInstanceHash(db: Db, instanceIdHash: string): Promise<string | null> {
    const r = await db.query<{ user_id: string }>("select user_id from zapi_instances where instance_id_hash = $1", [instanceIdHash]);
    return r.rows[0]?.user_id ?? null;
  },

  async listStates(db: Db): Promise<ZapiStateRow[]> {
    const r = await db.query<Row>("select user_id, status, numero_whatsapp, validado_em, verificado_em, erro_codigo from zapi_instances");
    return r.rows.map(toState);
  },

  /** Remove a instância do usuário (desvincular). Libera também o ID da instância para outro usuário. */
  async remove(db: Db, userId: string) {
    const r = await db.query("delete from zapi_instances where user_id = $1", [userId]);
    return r.rowCount > 0;
  },

  async insert(db: Db, userId: string, c: CipherSet, instanceIdHash: string) {
    await db.query(
      `insert into zapi_instances (user_id, instance_id_cifrado, token_cifrado, client_token_cifrado, instance_id_hash)
       values ($1, $2, $3, $4, $5)`,
      [userId, c.instanceIdCifrado, c.tokenCifrado, c.clientTokenCifrado, instanceIdHash],
    );
  },

  /**
   * Troca as credenciais informadas e INVALIDA a validação anterior (volta a "aguardando validação", sem número).
   * Só vale se a revisão ainda for a que o chamador leu (outra alteração simultânea faz retornar false).
   */
  async updateCredentials(db: Db, userId: string, revisao: number, c: Partial<CipherSet>, instanceIdHash: string | null) {
    const r = await db.query(
      `update zapi_instances
          set instance_id_cifrado = coalesce($3, instance_id_cifrado),
              token_cifrado = coalesce($4, token_cifrado),
              client_token_cifrado = coalesce($5, client_token_cifrado),
              instance_id_hash = coalesce($6, instance_id_hash),
              status = 'aguardando_validacao', numero_whatsapp = null, validado_em = null, verificado_em = null, erro_codigo = null,
              revisao = revisao + 1, atualizado_em = now()
        where user_id = $1 and revisao = $2`,
      [userId, revisao, c.instanceIdCifrado ?? null, c.tokenCifrado ?? null, c.clientTokenCifrado ?? null, instanceIdHash],
    );
    return r.rowCount > 0;
  },

  /**
   * Grava o resultado de uma consulta à Z-API. Só vale para a revisão testada: se as credenciais mudaram durante o teste,
   * o resultado é descartado (retorna false). "Conectada" marca a validação; os demais estados preservam a última validação.
   */
  async recordCheck(db: Db, userId: string, revisao: number, r: { status: Exclude<ZapiStoredStatus, "aguardando_validacao">; numero: string | null; erroCodigo: string | null }) {
    const res = await db.query(
      `update zapi_instances
          set status = $3::text,
              numero_whatsapp = coalesce($4::text, numero_whatsapp),
              erro_codigo = $5::text,
              validado_em = case when $3::text = 'conectada' then now() else validado_em end,
              verificado_em = now(), atualizado_em = now()
        where user_id = $1 and revisao = $2`,
      [userId, revisao, r.status, r.numero, r.erroCodigo],
    );
    return res.rowCount > 0;
  },
};
