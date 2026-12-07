/**
 * Fila de disparos: TODO o SQL sobre `campaign_messages` e sobre o andamento da campanha fica aqui, sem regra de negócio.
 * O tempo (`now`) sempre vem de fora (o motor injeta), para que os testes controlem o relógio.
 *
 * Ciclo de uma mensagem:  pendente -> enviando (reservada por UM worker) -> enviada | falha
 *                                   \-> pendente de novo (tentativa seguinte, com espera) | cancelada
 * Os contadores da campanha (enviados, falhas) são SEMPRE recalculados a partir das linhas (`refreshCampaign`), nunca
 * incrementados: assim não existe diferença entre o que a tela mostra e o que de fato aconteceu.
 */
import { groupsData } from "../data/groups.ts";
import type { Db } from "../db/client.ts";
import type { MessageStatus } from "../../lib/campaign-rules.ts";

export type ClaimedMessage = { id: string; campaignId: string; nome: string; telefone: string; tentativas: number; textoEnviadoEm: Date | null; zapiMessageId: string | null };

export type MessageRow = {
  id: string;
  nome: string;
  telefone: string;
  status: MessageStatus;
  tentativas: number;
  erroCodigo: string | null;
  enviadaEm: Date | null;
  entregueEm: Date | null;
  lidaEm: Date | null;
  respondidaEm: Date | null;
};

export type MessageSummary = Record<MessageStatus, number>;

/** Anexo do template da campanha (só metadados; os bytes são lidos sob demanda e guardados em cache pela `versao`). */
export type RunningAttachment = { versao: string; tipo: "imagem" | "documento" | "audio"; nome: string; extensao: string; mime: string };
export type RunningCampaign = { id: string; nome: string; accountId: string; responsavelId: string | null; templateId: string | null; conteudo: string | null; anexo: RunningAttachment | null };

export const dispatchQueue = {
  /**
   * Congela os destinatários da campanha: lê os grupos NO BANCO (nunca no HubSpot), sem repetir telefone, e grava uma linha
   * pendente para cada um. Pode ser chamada de novo sem duplicar (telefone é único por campanha). Atualiza o total e
   * devolve quantas linhas a campanha tem.
   */
  async materialize(db: Db, campaignId: string): Promise<number> {
    const grupos = await db.query<{ group_id: string }>("select group_id from campaign_groups where campaign_id = $1", [campaignId]);
    const recipients = await groupsData.listRecipients(
      db,
      grupos.rows.map((g) => g.group_id),
    );
    if (recipients.length) {
      await db.query(
        `insert into campaign_messages (campaign_id, hubspot_id, manual_contact_id, nome, telefone)
         select $1, nullif(x.h, ''), nullif(x.m, '')::uuid, x.nome, x.tel
           from unnest($2::text[], $3::text[], $4::text[], $5::text[]) as x(h, m, nome, tel)
         on conflict (campaign_id, telefone) do nothing`,
        [
          campaignId,
          recipients.map((r) => (r.origem === "hubspot" ? r.refId : "")),
          recipients.map((r) => (r.origem === "manual" ? r.refId : "")),
          recipients.map((r) => r.nome.slice(0, 120)),
          recipients.map((r) => r.telefone),
        ],
      );
    }
    const t = await db.query<{ n: number }>("update campaigns set total_contatos = (select count(*)::int from campaign_messages where campaign_id = $1) where id = $1 returning total_contatos as n", [campaignId]);
    return t.rows[0]?.n ?? 0;
  },

  /** Há mensagem pronta para sair agora? (evita consultar a Z-API à toa) */
  async hasDue(db: Db, campaignId: string, now: Date): Promise<boolean> {
    const r = await db.query("select 1 from campaign_messages where campaign_id = $1 and status = 'pendente' and proxima_tentativa_em <= $2::timestamptz limit 1", [campaignId, now]);
    return r.rowCount > 0;
  },

  /** Reserva a próxima mensagem pendente (já conta a tentativa). `skip locked`: dois workers nunca pegam a mesma. */
  async claimNext(db: Db, campaignId: string, now: Date): Promise<ClaimedMessage | null> {
    const r = await db.query<{ id: string; campaign_id: string; nome: string; telefone: string; tentativas: number; texto_enviado_em: Date | null; zapi_message_id: string | null }>(
      `update campaign_messages
          set status = 'enviando', tentativas = tentativas + 1, atualizado_em = $2::timestamptz
        where id = (select id from campaign_messages
                     where campaign_id = $1 and status = 'pendente' and proxima_tentativa_em <= $2::timestamptz
                     order by proxima_tentativa_em, criado_em, id
                     limit 1
                       for update skip locked)
        returning id, campaign_id, nome, telefone, tentativas, texto_enviado_em, zapi_message_id`,
      [campaignId, now],
    );
    const x = r.rows[0];
    return x ? { id: x.id, campaignId: x.campaign_id, nome: x.nome, telefone: x.telefone, tentativas: x.tentativas, textoEnviadoEm: x.texto_enviado_em, zapiMessageId: x.zapi_message_id } : null;
  },

  /** Áudio: o texto já saiu (o áudio vem depois). Se o áudio falhar, a nova tentativa não repete o texto. */
  async markTextSent(db: Db, id: string, zapiMessageId: string | null, now: Date) {
    await db.query("update campaign_messages set texto_enviado_em = $3::timestamptz, zapi_message_id = coalesce($2, zapi_message_id), atualizado_em = $3::timestamptz where id = $1 and status = 'enviando'", [id, zapiMessageId, now]);
  },

  /** Bytes do anexo do template, em base64 (formato que a Z-API recebe). Chamado só quando a versão em cache mudou. */
  async loadAttachment(db: Db, templateId: string): Promise<{ base64: string; mime: string } | null> {
    const r = await db.query<{ mime: string; conteudo: Uint8Array }>("select mime, conteudo from template_attachments where template_id = $1", [templateId]);
    const x = r.rows[0];
    return x ? { base64: Buffer.from(x.conteudo).toString("base64"), mime: x.mime } : null;
  },

  /** Registra o envio. Vale mesmo se a campanha foi cancelada no meio: a mensagem saiu, e o registro diz a verdade. */
  async markSent(db: Db, id: string, zapiMessageId: string | null, now: Date) {
    await db.query(
      `update campaign_messages
          set status = 'enviada', enviada_em = $3::timestamptz, zapi_message_id = $2, ultimo_erro_codigo = null, atualizado_em = $3::timestamptz
        where id = $1 and status in ('enviando', 'cancelada')`,
      [id, zapiMessageId, now],
    );
  },

  /** Falha provisória: volta para a fila com espera. Se a campanha foi cancelada nesse meio-tempo, vira cancelada. */
  async markRetry(db: Db, id: string, codigo: string, nextAt: Date, now: Date) {
    await db.query(
      `update campaign_messages m
          set status = case when (select status from campaigns where id = m.campaign_id) = 'Cancelada' then 'cancelada' else 'pendente' end,
              proxima_tentativa_em = $3::timestamptz, ultimo_erro_codigo = $2, atualizado_em = $4::timestamptz
        where m.id = $1 and m.status = 'enviando'`,
      [id, codigo, nextAt, now],
    );
  },

  async markFailed(db: Db, id: string, codigo: string, now: Date) {
    await db.query("update campaign_messages set status = 'falha', ultimo_erro_codigo = $2, atualizado_em = $3::timestamptz where id = $1 and status in ('enviando', 'cancelada')", [id, codigo, now]);
  },

  /** Problema da instância (não da mensagem): devolve à fila SEM gastar a tentativa. */
  async release(db: Db, id: string, now: Date) {
    await db.query("update campaign_messages set status = 'pendente', tentativas = greatest(tentativas - 1, 0), atualizado_em = $2::timestamptz where id = $1 and status = 'enviando'", [id, now]);
  },

  /**
   * Mensagens "enviando" há tempo demais: o worker caiu no meio do envio e não se sabe se a mensagem saiu. Viram falha
   * (nunca voltam sozinhas para a fila), porque reenviar automaticamente poderia mandar a mesma mensagem duas vezes.
   * Devolve as campanhas afetadas.
   */
  async failStale(db: Db, olderThan: Date, now: Date): Promise<string[]> {
    const r = await db.query<{ campaign_id: string }>(
      `update campaign_messages
          set status = 'falha', ultimo_erro_codigo = 'envio_interrompido', atualizado_em = $2::timestamptz
        where status = 'enviando' and atualizado_em < $1::timestamptz
        returning campaign_id`,
      [olderThan, now],
    );
    return [...new Set(r.rows.map((x) => x.campaign_id))];
  },

  /**
   * Recalcula enviados/falhas a partir das linhas e conclui a campanha quando não resta nada pendente nem em envio.
   * Devolve o status resultante (ou null se a campanha não existe).
   */
  async refreshCampaign(db: Db, campaignId: string, now: Date): Promise<string | null> {
    const r = await db.query<{ status: string }>(
      `update campaigns c
          set enviados = s.enviadas, falhas = s.falhas, entregues = s.entregues, lidos = s.lidos, respostas = s.respostas,
              atualizado_em = $2::timestamptz,
              status = case when c.status = 'Em andamento' and s.abertas = 0 and s.total > 0 then 'Concluída' else c.status end
         from (select count(*) filter (where status = 'enviada')::int as enviadas,
                      count(*) filter (where status = 'falha')::int as falhas,
                      count(*) filter (where status = 'enviada' and entregue_em is not null)::int as entregues,
                      count(*) filter (where status = 'enviada' and lida_em is not null)::int as lidos,
                      count(*) filter (where status = 'enviada' and respondida_em is not null)::int as respostas,
                      count(*) filter (where status in ('pendente', 'enviando'))::int as abertas,
                      count(*)::int as total
                 from campaign_messages where campaign_id = $1) s
        where c.id = $1
        returning c.status`,
      [campaignId, now],
    );
    return r.rows[0]?.status ?? null;
  },

  /** Cancelamento da campanha: o que ainda não saiu não sai mais. (Uma mensagem já "enviando" termina normalmente.) */
  async cancelPending(db: Db, campaignId: string, now: Date) {
    await db.query("update campaign_messages set status = 'cancelada', atualizado_em = $2::timestamptz where campaign_id = $1 and status = 'pendente'", [campaignId, now]);
    await this.refreshCampaign(db, campaignId, now);
  },

  /** "Reenviar falhas": as mensagens com falha voltam para a fila com tentativas zeradas. Devolve quantas. */
  async requeueFailures(db: Db, campaignId: string, now: Date): Promise<number> {
    const r = await db.query(
      `update campaign_messages
          set status = 'pendente', tentativas = 0, proxima_tentativa_em = $2::timestamptz, ultimo_erro_codigo = null, atualizado_em = $2::timestamptz
        where campaign_id = $1 and status = 'falha'`,
      [campaignId, now],
    );
    return r.rowCount;
  },

  /** Quantas mensagens a instância deste usuário já enviou HOJE (dia de Brasília), somando todas as campanhas dele. */
  async sentToday(db: Db, userId: string, now: Date): Promise<number> {
    const r = await db.query<{ n: number }>(
      `select count(*)::int as n
         from campaign_messages m join campaigns c on c.id = m.campaign_id
        where c.criado_por = $1 and m.status = 'enviada'
          and (m.enviada_em at time zone 'America/Sao_Paulo')::date = ($2::timestamptz at time zone 'America/Sao_Paulo')::date`,
      [userId, now],
    );
    return r.rows[0]?.n ?? 0;
  },

  async summary(db: Db, campaignId: string): Promise<MessageSummary> {
    const r = await db.query<{ status: MessageStatus; n: number }>("select status, count(*)::int as n from campaign_messages where campaign_id = $1 group by status", [campaignId]);
    const out: MessageSummary = { pendente: 0, enviando: 0, enviada: 0, falha: 0, cancelada: 0 };
    for (const x of r.rows) out[x.status] = x.n;
    return out;
  },

  async list(db: Db, campaignId: string, opts: { status?: MessageStatus | undefined; limit: number; offset: number }): Promise<MessageRow[]> {
    const r = await db.query<{ id: string; nome: string; telefone: string; status: MessageStatus; tentativas: number; ultimo_erro_codigo: string | null; enviada_em: Date | null; entregue_em: Date | null; lida_em: Date | null; respondida_em: Date | null }>(
      `select id, nome, telefone, status, tentativas, ultimo_erro_codigo, enviada_em, entregue_em, lida_em, respondida_em
         from campaign_messages
        where campaign_id = $1 and ($2::text is null or status = $2)
        order by nome, telefone
        limit $3 offset $4`,
      [campaignId, opts.status ?? null, opts.limit, opts.offset],
    );
    return r.rows.map((x) => ({ id: x.id, nome: x.nome, telefone: x.telefone, status: x.status, tentativas: x.tentativas, erroCodigo: x.ultimo_erro_codigo, enviadaEm: x.enviada_em, entregueEm: x.entregue_em, lidaEm: x.lida_em, respondidaEm: x.respondida_em }));
  },
};

/** Consultas de campanhas feitas pelo motor (sem escopo de setor: o motor trabalha para todos). */
export const dispatchCampaigns = {
  /** Campanhas agendadas cuja hora já chegou. */
  async dueScheduled(db: Db, now: Date): Promise<{ id: string; nome: string }[]> {
    const r = await db.query<{ id: string; nome: string }>("select id, nome from campaigns where status = 'Agendada' and agendada_para <= $1::timestamptz order by agendada_para, id", [now]);
    return r.rows;
  },

  /** Agendada -> Em andamento (atômico: só se ainda estiver agendada). */
  async promote(db: Db, id: string, now: Date): Promise<boolean> {
    const r = await db.query("update campaigns set status = 'Em andamento', agendada_para = null, pausa_motivo = null, atualizado_em = $2::timestamptz where id = $1 and status = 'Agendada'", [id, now]);
    return r.rowCount > 0;
  },

  /** Campanhas em andamento, com o conteúdo do template (lido na hora do envio, nunca copiado). */
  async running(db: Db): Promise<RunningCampaign[]> {
    const r = await db.query<{ id: string; nome: string; account_id: string; criado_por: string | null; template_id: string | null; conteudo: string | null; a_tipo: RunningAttachment["tipo"] | null; a_nome: string | null; a_ext: string | null; a_mime: string | null; a_versao: Date | null }>(
      `select c.id, c.nome, c.account_id, c.criado_por, c.template_id, t.conteudo,
              a.tipo as a_tipo, a.nome as a_nome, a.extensao as a_ext, a.mime as a_mime, a.atualizado_em as a_versao
         from campaigns c
         left join templates t on t.id = c.template_id
         left join template_attachments a on a.template_id = c.template_id
        where c.status = 'Em andamento'
        order by c.atualizado_em, c.id`,
    );
    return r.rows.map((x) => ({
      id: x.id,
      nome: x.nome,
      accountId: x.account_id,
      responsavelId: x.criado_por,
      templateId: x.template_id,
      conteudo: x.conteudo,
      anexo: x.a_tipo ? { versao: x.a_versao!.toISOString(), tipo: x.a_tipo, nome: x.a_nome!, extensao: x.a_ext!, mime: x.a_mime! } : null,
    }));
  },

  /** Pausa automática com motivo (só se ainda estiver em andamento). */
  async pause(db: Db, id: string, motivo: string, now: Date): Promise<boolean> {
    const r = await db.query("update campaigns set status = 'Pausada', pausa_motivo = $2, atualizado_em = $3::timestamptz where id = $1 and status = 'Em andamento'", [id, motivo, now]);
    return r.rowCount > 0;
  },
};
