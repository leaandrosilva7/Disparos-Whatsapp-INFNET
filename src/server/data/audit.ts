import type { Db } from "../db/client.ts";

export type AuditEntry = {
  acao: string;
  entidade?: string | null;
  entidadeId?: string | null;
  descricao: string;
  /** Só números e códigos. NUNCA telefone, nome de contato ou texto de mensagem. */
  detalhes?: Record<string, unknown> | null;
};
/** Quem fez. `null` = o próprio sistema (worker). */
export type AuditActor = { userId: string; nome: string; accountId: string; contaNome: string } | null;

export type AuditRow = {
  id: string;
  criadoEm: string;
  origem: "usuario" | "sistema";
  usuarioNome: string | null;
  contaNome: string | null;
  acao: string;
  entidade: string | null;
  entidadeId: string | null;
  descricao: string;
  detalhes: Record<string, unknown> | null;
};
export type AuditFilters = { de?: string | undefined; ate?: string | undefined; acao?: string | undefined; origem?: "usuario" | "sistema" | undefined; usuarioId?: string | undefined };

export const auditData = {
  async insert(db: Db, actor: AuditActor, e: AuditEntry) {
    await db.query(
      `insert into audit_log (usuario_id, usuario_nome, conta_id, conta_nome, origem, acao, entidade, entidade_id, descricao, detalhes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [actor?.userId ?? null, actor?.nome.slice(0, 120) ?? null, actor?.accountId ?? null, actor?.contaNome.slice(0, 120) ?? null, actor ? "usuario" : "sistema", e.acao, e.entidade ?? null, e.entidadeId?.slice(0, 80) ?? null, e.descricao.slice(0, 300), e.detalhes ? JSON.stringify(e.detalhes) : null],
    );
  },

  /** Mais recentes primeiro. `de`/`ate` são datas (AAAA-MM-DD) no horário de Brasília, ambas inclusivas. */
  async list(db: Db, f: AuditFilters, limit: number, offset: number): Promise<{ itens: AuditRow[]; total: number }> {
    const where = `($1::date is null or criado_em >= ($1::date)::timestamp at time zone 'America/Sao_Paulo')
              and ($2::date is null or criado_em < (($2::date + 1))::timestamp at time zone 'America/Sao_Paulo')
              and ($3::text is null or acao = $3)
              and ($4::text is null or origem = $4)
              and ($5::uuid is null or usuario_id = $5)`;
    const args = [f.de ?? null, f.ate ?? null, f.acao ?? null, f.origem ?? null, f.usuarioId ?? null];
    const [t, r] = await Promise.all([
      db.query<{ n: number }>(`select count(*)::int as n from audit_log where ${where}`, args),
      db.query<{ id: string; criado_em: Date; origem: "usuario" | "sistema"; usuario_nome: string | null; conta_nome: string | null; acao: string; entidade: string | null; entidade_id: string | null; descricao: string; detalhes: Record<string, unknown> | null }>(
        `select id::text, criado_em, origem, usuario_nome, conta_nome, acao, entidade, entidade_id, descricao, detalhes
           from audit_log where ${where} order by criado_em desc, id desc limit $6 offset $7`,
        [...args, limit, offset],
      ),
    ]);
    return {
      total: t.rows[0]?.n ?? 0,
      itens: r.rows.map((x) => ({ id: x.id, criadoEm: x.criado_em.toISOString(), origem: x.origem, usuarioNome: x.usuario_nome, contaNome: x.conta_nome, acao: x.acao, entidade: x.entidade, entidadeId: x.entidade_id, descricao: x.descricao, detalhes: x.detalhes })),
    };
  },

  /** Apaga registros mais antigos que `olderThan`. Devolve quantos. */
  async prune(db: Db, olderThan: Date): Promise<number> {
    const r = await db.query("delete from audit_log where criado_em < $1::timestamptz", [olderThan]);
    return r.rowCount;
  },
};

/** Batimento do worker: "estou vivo". */
export const heartbeatData = {
  async start(db: Db, nome: string, now: Date) {
    await db.query(
      `insert into worker_heartbeat (nome, iniciado_em, atualizado_em) values ($1, $2::timestamptz, $2::timestamptz)
       on conflict (nome) do update set iniciado_em = excluded.iniciado_em, atualizado_em = excluded.atualizado_em, info = '{}'::jsonb`,
      [nome, now],
    );
  },
  async beat(db: Db, nome: string, info: Record<string, unknown>, now: Date) {
    await db.query(
      `insert into worker_heartbeat (nome, iniciado_em, atualizado_em, info) values ($1, $2::timestamptz, $2::timestamptz, $3::jsonb)
       on conflict (nome) do update set atualizado_em = excluded.atualizado_em, info = excluded.info`,
      [nome, now, JSON.stringify(info)],
    );
  },
  async get(db: Db, nome: string) {
    const r = await db.query<{ iniciado_em: Date; atualizado_em: Date; info: Record<string, unknown> }>("select iniciado_em, atualizado_em, info from worker_heartbeat where nome = $1", [nome]);
    const x = r.rows[0];
    return x ? { iniciadoEm: x.iniciado_em, atualizadoEm: x.atualizado_em, info: x.info } : null;
  },
};
