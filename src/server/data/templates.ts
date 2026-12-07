import type { Db } from "../db/client.ts";
import type { TemplateRecord } from "./types.ts";

type Row = { id: string; account_id: string; nome: string; conteudo: string; compartilhado: boolean; criado_por: string | null; criado_por_nome: string | null; criado_em: string; anexo: TemplateRecord["anexo"] };

const COLS = `id, account_id, nome, conteudo, compartilhado, criado_por,
  (select u.nome from users u where u.id = templates.criado_por) as criado_por_nome,
  to_char(criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as criado_em,
  (select jsonb_build_object('tipo', a.tipo, 'nome', a.nome, 'extensao', a.extensao, 'tamanho', a.tamanho) from template_attachments a where a.template_id = templates.id) as anexo`;

const toTemplate = (r: Row): TemplateRecord => ({
  id: r.id,
  accountId: r.account_id,
  nome: r.nome,
  conteudo: r.conteudo,
  criadoEm: r.criado_em,
  compartilhado: r.compartilhado,
  criadoPor: r.criado_por,
  criadoPorNome: r.criado_por_nome,
  anexo: r.anexo ?? null,
});

/** Quem está olhando: o setor E a pessoa. Um template só é visível ao seu dono, ou ao setor se compartilhado (ou sem dono). */
export type Viewer = { accountId: string; userId: string };
const VISIBLE = "account_id = $1 and (compartilhado or criado_por is null or criado_por = $2)";

/** Toda função recebe o setor: o escopo faz parte da própria consulta, não de um filtro posterior. */
export const templatesData = {
  /** Templates que ESTA pessoa pode ver (os dela e os compartilhados do setor). */
  async list(db: Db, v: Viewer) {
    const r = await db.query<Row>(`select ${COLS} from templates where ${VISIBLE} order by criado_em desc, id`, [v.accountId, v.userId]);
    return r.rows.map(toTemplate);
  },

  /** Um template, só se esta pessoa puder vê-lo (senão, para ela, ele não existe). */
  async find(db: Db, v: Viewer, id: string) {
    const r = await db.query<Row>(`select ${COLS} from templates where id = $3 and ${VISIBLE}`, [v.accountId, v.userId, id]);
    return r.rows[0] ? toTemplate(r.rows[0]) : null;
  },

  async create(db: Db, input: { accountId: string; nome: string; conteudo: string; userId: string; compartilhado: boolean }) {
    const r = await db.query<Row>(
      `insert into templates (account_id, nome, conteudo, criado_por, compartilhado) values ($1, $2, $3, $4, $5) returning ${COLS}`,
      [input.accountId, input.nome, input.conteudo, input.userId, input.compartilhado],
    );
    return toTemplate(r.rows[0]!);
  },

  /** `compartilhado` ausente mantém o valor atual. A checagem de dono é do serviço. */
  async update(db: Db, accountId: string, id: string, input: { nome: string; conteudo: string; compartilhado?: boolean | undefined }) {
    const r = await db.query<Row>(
      `update templates set nome = $3, conteudo = $4, compartilhado = coalesce($5, compartilhado), atualizado_em = now()
        where id = $1 and account_id = $2 returning ${COLS}`,
      [id, accountId, input.nome, input.conteudo, input.compartilhado ?? null],
    );
    return r.rows[0] ? toTemplate(r.rows[0]) : null;
  },

  /** Quantidade de campanhas em aberto (não concluídas/canceladas) que usam o template. */
  async countOpenCampaigns(db: Db, accountId: string, id: string) {
    const r = await db.query<{ n: string }>(
      `select count(*)::text as n from campaigns where account_id = $1 and template_id = $2 and status not in ('Concluída', 'Cancelada')`,
      [accountId, id],
    );
    return Number(r.rows[0]!.n);
  },

  /** Campanhas em aberto de OUTRAS pessoas que usam o template (impede torná-lo exclusivo debaixo delas). */
  async countOpenCampaignsOfOthers(db: Db, accountId: string, id: string, ownerId: string) {
    const r = await db.query<{ n: string }>(
      `select count(*)::text as n from campaigns
        where account_id = $1 and template_id = $2 and status not in ('Concluída', 'Cancelada') and criado_por is distinct from $3::uuid`,
      [accountId, id, ownerId],
    );
    return Number(r.rows[0]!.n);
  },

  async remove(db: Db, accountId: string, id: string) {
    const r = await db.query("delete from templates where id = $1 and account_id = $2", [id, accountId]);
    return r.rowCount > 0;
  },
};
