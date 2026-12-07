import { z } from "zod";
import { classifyAttachment, contentMatchesExtension, formatBytes, sanitizeFileName } from "../../lib/attachment.ts";
import { templateAttachmentsData, type AttachmentFile, type AttachmentMeta } from "../data/template-attachments.ts";
import { templatesData } from "../data/templates.ts";
import { assertCanEditTemplate, viewerOf } from "./templates.ts";
import type { AuthUser } from "../data/types.ts";
import type { Db } from "../db/client.ts";
import { badRequest, notFound } from "../errors.ts";

/** Corpo do upload: o arquivo vai em base64 dentro do JSON (a tela lê o arquivo e envia). */
export const attachmentBody = z.object({
  nome: z.string({ required_error: "Informe o nome do arquivo.", invalid_type_error: "Nome inválido." }).min(1, "Informe o nome do arquivo.").max(300, "Nome do arquivo grande demais."),
  mime: z.string().max(100).default(""),
  dados: z.string({ required_error: "Envie o arquivo.", invalid_type_error: "Arquivo inválido." }).min(1, "Envie o arquivo."),
});
/** Teto do corpo da requisição: o maior arquivo (10 MB) em base64 (+33%) com folga para o JSON em volta. */
export const ATTACHMENT_REQUEST_MAX = 14_500_000;

/** Anexos pertencem ao template, que pertence ao setor da sessão. */
export const templateAttachmentsService = {
  async set(db: Db, user: AuthUser, templateId: string, raw: z.infer<typeof attachmentBody>): Promise<AttachmentMeta> {
    const template = await templatesData.find(db, viewerOf(user), templateId);
    if (!template) throw notFound("Template não encontrado.");
    assertCanEditTemplate(template, user); // só o dono troca o anexo

    const nome = sanitizeFileName(raw.nome);
    if (!nome) throw badRequest("Informe o nome do arquivo.");
    const c = classifyAttachment(nome, raw.mime);
    if (!c.ok) throw badRequest(c.erro);
    const { info } = c;

    // Aceita tanto o base64 puro quanto "data:...;base64,...". Confere o formato ANTES de decodificar (e o tamanho antes também).
    const b64 = raw.dados.replace(/^data:[^;,]*;base64,/, "");
    if (b64.length > Math.ceil((info.maxBytes * 4) / 3) + 8) throw badRequest(`O arquivo passa do limite de ${formatBytes(info.maxBytes)} para este tipo.`);
    if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw badRequest("Arquivo corrompido. Selecione-o novamente.");
    const conteudo = Buffer.from(b64, "base64");
    if (conteudo.length === 0) throw badRequest("O arquivo está vazio.");
    if (conteudo.length > info.maxBytes) throw badRequest(`O arquivo passa do limite de ${formatBytes(info.maxBytes)} para este tipo.`);
    if (!contentMatchesExtension(info.extensao, conteudo)) throw badRequest("O conteúdo do arquivo não corresponde ao tipo informado.");

    return templateAttachmentsData.upsert(db, { templateId, accountId: user.accountId, tipo: info.tipo, nome, mime: info.mime, extensao: info.extensao, conteudo });
  },

  async get(db: Db, user: AuthUser, templateId: string): Promise<AttachmentFile> {
    // Quem enxerga o template (dono, ou setor se compartilhado) enxerga o anexo; os demais recebem "não encontrado".
    if (!(await templatesData.find(db, viewerOf(user), templateId))) throw notFound("Template não encontrado.");
    const a = await templateAttachmentsData.find(db, user.accountId, templateId);
    if (!a) throw notFound("Este template não tem anexo.");
    return a;
  },

  async remove(db: Db, user: AuthUser, templateId: string) {
    const template = await templatesData.find(db, viewerOf(user), templateId);
    if (!template) throw notFound("Template não encontrado.");
    assertCanEditTemplate(template, user);
    if (!(await templateAttachmentsData.remove(db, user.accountId, templateId))) throw notFound("Este template não tem anexo.");
  },
};
