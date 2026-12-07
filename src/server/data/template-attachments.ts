import type { AttachmentKind } from "../../lib/attachment.ts";
import type { Db } from "../db/client.ts";

export type AttachmentMeta = { tipo: AttachmentKind; nome: string; extensao: string; tamanho: number };
export type AttachmentFile = AttachmentMeta & { mime: string; conteudo: Buffer };

type Row = { tipo: AttachmentKind; nome: string; extensao: string; tamanho: number; mime: string; conteudo: Uint8Array };
const toFile = (r: Row): AttachmentFile => ({ tipo: r.tipo, nome: r.nome, extensao: r.extensao, tamanho: r.tamanho, mime: r.mime, conteudo: Buffer.from(r.conteudo) });

/** Um anexo por template. Todas as consultas levam `accountId`: o escopo do setor faz parte da própria consulta. */
export const templateAttachmentsData = {
  async upsert(db: Db, a: { templateId: string; accountId: string; tipo: AttachmentKind; nome: string; mime: string; extensao: string; conteudo: Buffer }): Promise<AttachmentMeta> {
    await db.query(
      `insert into template_attachments (template_id, account_id, tipo, nome, mime, extensao, tamanho, conteudo)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (template_id) do update
         set tipo = excluded.tipo, nome = excluded.nome, mime = excluded.mime, extensao = excluded.extensao,
             tamanho = excluded.tamanho, conteudo = excluded.conteudo, atualizado_em = now()`,
      [a.templateId, a.accountId, a.tipo, a.nome, a.mime, a.extensao, a.conteudo.length, a.conteudo],
    );
    return { tipo: a.tipo, nome: a.nome, extensao: a.extensao, tamanho: a.conteudo.length };
  },

  async find(db: Db, accountId: string, templateId: string): Promise<AttachmentFile | null> {
    const r = await db.query<Row>("select tipo, nome, extensao, tamanho, mime, conteudo from template_attachments where template_id = $1 and account_id = $2", [templateId, accountId]);
    return r.rows[0] ? toFile(r.rows[0]) : null;
  },

  async remove(db: Db, accountId: string, templateId: string): Promise<boolean> {
    const r = await db.query("delete from template_attachments where template_id = $1 and account_id = $2", [templateId, accountId]);
    return r.rowCount > 0;
  },
};
