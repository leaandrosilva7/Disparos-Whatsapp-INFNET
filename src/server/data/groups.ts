import type { Db } from "../db/client.ts";
import type { GroupRecord, HubspotContactRecord, ManualContactRecord, RecipientRecord } from "./types.ts";

type Row = { id: string; account_id: string; nome: string; descricao: string; criado_em: string; contato_ids: string[] };

/** `contato_ids`: id do HubSpot ou `manual-<uuid>`, na ordem em que foram adicionados. */
const SELECT = `
  select g.id, g.account_id, g.nome, g.descricao,
         to_char(g.criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as criado_em,
         coalesce((select array_agg(coalesce(m.hubspot_id, 'manual-' || m.manual_contact_id::text) order by m.adicionado_em)
                     from group_members m where m.group_id = g.id), '{}') as contato_ids
    from contact_groups g`;

/**
 * Fonte única dos destinatários de um conjunto de grupos ($1 = ids dos grupos). Um por telefone; em empate vale quem entrou
 * primeiro. Os dados vêm de `hubspot_contacts` (conta do grupo) e `manual_contacts` (mesma conta do grupo).
 */
const RECIPIENTS_SQL = `
  select distinct on (c.telefone) c.origem, c.ref, c.nome, c.telefone, c.adicionado_em
    from (
      select 'hubspot' as origem, h.hubspot_id as ref, h.nome, h.telefone, m.adicionado_em
        from group_members m
        join contact_groups g on g.id = m.group_id
        join hubspot_contacts h on h.account_id = g.account_id and h.hubspot_id = m.hubspot_id
       where m.group_id = any($1::uuid[])
      union all
      select 'manual', mc.id::text, mc.nome, mc.telefone, m.adicionado_em
        from group_members m
        join contact_groups g on g.id = m.group_id
        join manual_contacts mc on mc.id = m.manual_contact_id and mc.account_id = g.account_id
       where m.group_id = any($1::uuid[])
    ) c
   order by c.telefone, c.adicionado_em, c.origem`;

const toGroup = (r: Row): GroupRecord => ({
  id: r.id,
  accountId: r.account_id,
  nome: r.nome,
  descricao: r.descricao,
  contatoIds: r.contato_ids,
  criadoEm: r.criado_em,
});

export const groupsData = {
  async list(db: Db, accountId: string) {
    const r = await db.query<Row>(`${SELECT} where g.account_id = $1 order by g.criado_em desc, g.id`, [accountId]);
    return r.rows.map(toGroup);
  },

  async find(db: Db, accountId: string, id: string) {
    const r = await db.query<Row>(`${SELECT} where g.id = $1 and g.account_id = $2`, [id, accountId]);
    return r.rows[0] ? toGroup(r.rows[0]) : null;
  },

  /** Quais dos ids informados são grupos DESTA conta (ids de outro setor simplesmente não voltam). */
  async findOwnedIds(db: Db, accountId: string, ids: string[]) {
    if (!ids.length) return [];
    const r = await db.query<{ id: string }>("select id from contact_groups where account_id = $1 and id = any($2::uuid[])", [accountId, ids]);
    return r.rows.map((x) => x.id);
  },

  async create(db: Db, input: { accountId: string; nome: string; descricao: string; userId: string }) {
    const r = await db.query<{ id: string }>(
      "insert into contact_groups (account_id, nome, descricao, criado_por) values ($1, $2, $3, $4) returning id",
      [input.accountId, input.nome, input.descricao, input.userId],
    );
    return (await this.find(db, input.accountId, r.rows[0]!.id))!;
  },

  async update(db: Db, accountId: string, id: string, input: { nome: string; descricao: string }) {
    const r = await db.query("update contact_groups set nome = $3, descricao = $4, atualizado_em = now() where id = $1 and account_id = $2", [
      id,
      accountId,
      input.nome,
      input.descricao,
    ]);
    return r.rowCount > 0;
  },

  async countOpenCampaigns(db: Db, accountId: string, id: string) {
    const r = await db.query<{ n: string }>(
      `select count(distinct c.id)::text as n
         from campaigns c join campaign_groups cg on cg.campaign_id = c.id
        where c.account_id = $1 and cg.group_id = $2 and c.status not in ('Concluída', 'Cancelada')`,
      [accountId, id],
    );
    return Number(r.rows[0]!.n);
  },

  async remove(db: Db, accountId: string, id: string) {
    const r = await db.query("delete from contact_groups where id = $1 and account_id = $2", [id, accountId]);
    return r.rowCount > 0;
  },

  /** Adiciona ids do HubSpot sem duplicar. Retorna quantos entraram de fato. */
  async addHubspotMembers(db: Db, groupId: string, hubspotIds: string[]) {
    if (!hubspotIds.length) return 0;
    const r = await db.query(
      `insert into group_members (group_id, hubspot_id)
       select $1, x from unnest($2::text[]) as x
       on conflict do nothing`,
      [groupId, hubspotIds],
    );
    return r.rowCount;
  },

  async addManualMember(db: Db, groupId: string, manualContactId: string) {
    const r = await db.query("insert into group_members (group_id, manual_contact_id) values ($1, $2) on conflict do nothing", [groupId, manualContactId]);
    return r.rowCount > 0;
  },

  /** `refs`: ids do HubSpot e/ou `manual-<uuid>`. Remove apenas a associação com o grupo. */
  async removeMembers(db: Db, groupId: string, hubspotIds: string[], manualIds: string[]) {
    await db.query(
      `delete from group_members
        where group_id = $1 and (hubspot_id = any($2::text[]) or manual_contact_id = any($3::uuid[]))`,
      [groupId, hubspotIds, manualIds],
    );
  },

  /** Quantos destinatários únicos (por telefone) os grupos têm: o mesmo número que `listRecipients` devolve. */
  async countUniqueContacts(db: Db, groupIds: string[]) {
    if (!groupIds.length) return 0;
    const r = await db.query<{ n: string }>(`select count(*)::text as n from (${RECIPIENTS_SQL}) u`, [groupIds]);
    return Number(r.rows[0]!.n);
  },

  /**
   * Destinatários dos grupos, lidos SÓ do banco (nunca do HubSpot): contatos do HubSpot já salvos + contatos manuais, sem
   * repetir o mesmo telefone (quem está em mais de um grupo, ou existe como manual e no HubSpot, aparece uma vez).
   * Membros sem dados salvos (grupos antigos, de antes da migration 0003) não aparecem: não há para onde enviar.
   * Quem chama deve ter conferido que os grupos são da conta (`findOwnedIds`).
   */
  async listRecipients(db: Db, groupIds: string[]): Promise<RecipientRecord[]> {
    if (!groupIds.length) return [];
    const r = await db.query<{ origem: "hubspot" | "manual"; ref: string; nome: string; telefone: string }>(`select * from (${RECIPIENTS_SQL}) r order by adicionado_em, telefone`, [groupIds]);
    return r.rows.map((x) => ({ origem: x.origem, refId: x.ref, nome: x.nome, telefone: x.telefone }));
  },
};

type ManualRow = { id: string; nome: string; telefone: string; email: string; empresa: string };
const toManual = (r: ManualRow): ManualContactRecord => ({ id: r.id, nome: r.nome, telefone: r.telefone, email: r.email, empresa: r.empresa });

export const manualContactsData = {
  async list(db: Db, accountId: string) {
    const r = await db.query<ManualRow>("select id, nome, telefone, email, empresa from manual_contacts where account_id = $1 order by criado_em, id", [accountId]);
    return r.rows.map(toManual);
  },

  async findByPhone(db: Db, accountId: string, telefone: string) {
    const r = await db.query<ManualRow>("select id, nome, telefone, email, empresa from manual_contacts where account_id = $1 and telefone = $2", [accountId, telefone]);
    return r.rows[0] ? toManual(r.rows[0]) : null;
  },

  async create(db: Db, input: { accountId: string; nome: string; telefone: string; email: string; empresa: string }) {
    const r = await db.query<ManualRow>(
      "insert into manual_contacts (account_id, nome, telefone, email, empresa) values ($1, $2, $3, $4, $5) returning id, nome, telefone, email, empresa",
      [input.accountId, input.nome, input.telefone, input.email, input.empresa],
    );
    return toManual(r.rows[0]!);
  },
};

type HubspotRow = { hubspot_id: string; nome: string; telefone: string; email: string; empresa: string };
const toHubspot = (r: HubspotRow): HubspotContactRecord => ({ id: r.hubspot_id, nome: r.nome, telefone: r.telefone, email: r.email, empresa: r.empresa });

/** Contatos do HubSpot já salvos (nome e telefone), sempre dentro de UMA conta. */
export const hubspotContactsData = {
  async list(db: Db, accountId: string) {
    const r = await db.query<HubspotRow>("select hubspot_id, nome, telefone, email, empresa from hubspot_contacts where account_id = $1 order by criado_em, hubspot_id", [accountId]);
    return r.rows.map(toHubspot);
  },

  /** Salva (ou atualiza, se já existir) os contatos da conta. Reenviar o mesmo contato apenas atualiza os dados. */
  async upsertMany(db: Db, accountId: string, contatos: HubspotContactRecord[]) {
    if (!contatos.length) return;
    await db.query(
      `insert into hubspot_contacts (account_id, hubspot_id, nome, telefone, email, empresa)
       select $1, x.id, x.nome, x.telefone, x.email, x.empresa
         from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) as x(id, nome, telefone, email, empresa)
       on conflict (account_id, hubspot_id)
       do update set nome = excluded.nome, telefone = excluded.telefone, email = excluded.email, empresa = excluded.empresa, atualizado_em = now()`,
      [accountId, contatos.map((c) => c.id), contatos.map((c) => c.nome), contatos.map((c) => c.telefone), contatos.map((c) => c.email), contatos.map((c) => c.empresa)],
    );
  },

  /** Apaga os contatos da conta que já não estão em nenhum grupo (não guardamos dado pessoal sem uso). */
  async deleteOrphans(db: Db, accountId: string) {
    await db.query(
      `delete from hubspot_contacts h
        where h.account_id = $1
          and not exists (
            select 1 from group_members m join contact_groups g on g.id = m.group_id
             where g.account_id = h.account_id and m.hubspot_id = h.hubspot_id
          )`,
      [accountId],
    );
  },
};
