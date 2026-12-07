import { templatesData, type Viewer } from "../data/templates.ts";
import type { AuthUser, TemplateRecord } from "../data/types.ts";
import type { Db } from "../db/client.ts";
import { uniqueViolation } from "../db/errors.ts";
import { badRequest, conflict, forbidden, notFound } from "../errors.ts";
import { validateTemplateContent } from "../../lib/template.ts";

export type TemplateInput = { nome: string; conteudo: string; /** ausente: em criação = exclusivo; em edição = mantém */ compartilhado?: boolean | undefined };

const DUPLICADO = () => conflict("Você já tem um template com esse nome.", "template_duplicado");

function validate(input: TemplateInput): TemplateInput {
  const nome = input.nome.trim();
  const conteudo = input.conteudo.trim();
  if (!nome) throw badRequest("Informe o nome do template.");
  if (nome.length > 120) throw badRequest("O nome do template pode ter até 120 caracteres.");
  const erro = validateTemplateContent(conteudo);
  if (erro) throw badRequest(erro);
  return { nome, conteudo, compartilhado: input.compartilhado };
}

export const viewerOf = (u: AuthUser): Viewer => ({ accountId: u.accountId, userId: u.id });

/** Quem pode editar/excluir: o dono. Template sem dono (dono removido) é de todo o setor. */
export const canEditTemplate = (t: Pick<TemplateRecord, "criadoPor">, u: AuthUser) => t.criadoPor === null || t.criadoPor === u.id;

/** Garante que a pessoa pode ALTERAR o template (dono). Quem só o enxerga (compartilhado) recebe 403; quem nem o enxerga, 404 antes disso. */
export function assertCanEditTemplate(t: TemplateRecord, u: AuthUser) {
  if (!canEditTemplate(t, u)) throw forbidden(`Este template é de ${t.criadoPorNome ?? "outro usuário"}: só quem o criou pode alterá-lo.`);
}

/** O que o navegador recebe: nunca o id do dono, só se o template é meu e se posso editar. */
export function templateView(t: TemplateRecord, u: AuthUser) {
  return {
    id: t.id,
    accountId: t.accountId,
    nome: t.nome,
    conteudo: t.conteudo,
    criadoEm: t.criadoEm,
    anexo: t.anexo,
    compartilhado: t.compartilhado,
    meu: t.criadoPor === u.id,
    podeEditar: canEditTemplate(t, u),
    /** Para templates de outras pessoas (compartilhados), de quem são. */
    criadoPorNome: t.criadoPor === u.id ? null : t.criadoPorNome,
  };
}

/**
 * Templates são EXCLUSIVOS de quem os criou; o dono pode compartilhá-los com o setor (todos usam, só ele edita).
 * O setor continua sendo o limite externo: ninguém vê templates de outro setor, compartilhados ou não.
 */
export const templatesService = {
  async list(db: Db, user: AuthUser) {
    return (await templatesData.list(db, viewerOf(user))).map((t) => templateView(t, user));
  },

  async create(db: Db, user: AuthUser, raw: TemplateInput) {
    const input = validate(raw);
    try {
      const t = await templatesData.create(db, { accountId: user.accountId, nome: input.nome, conteudo: input.conteudo, userId: user.id, compartilhado: input.compartilhado ?? false });
      return templateView(t, user);
    } catch (e) {
      if (uniqueViolation(e) !== null) throw DUPLICADO();
      throw e;
    }
  },

  async update(db: Db, user: AuthUser, id: string, raw: TemplateInput) {
    const input = validate(raw);
    return db.transaction(async (tx) => {
      const atual = await templatesData.find(tx, viewerOf(user), id);
      if (!atual) throw notFound("Template não encontrado.");
      assertCanEditTemplate(atual, user);
      if (input.compartilhado === false && atual.compartilhado && atual.criadoPor) {
        const outros = await templatesData.countOpenCampaignsOfOthers(tx, user.accountId, id, atual.criadoPor);
        if (outros > 0) throw conflict(`Não dá para deixar o template exclusivo: ${outros} campanha(s) em aberto de outros usuários o utilizam.`, "template_em_uso");
      }
      try {
        const saved = await templatesData.update(tx, user.accountId, id, input);
        return templateView(saved!, user);
      } catch (e) {
        if (uniqueViolation(e) !== null) throw DUPLICADO();
        throw e;
      }
    });
  },

  async remove(db: Db, user: AuthUser, id: string) {
    await db.transaction(async (tx) => {
      const atual = await templatesData.find(tx, viewerOf(user), id);
      if (!atual) throw notFound("Template não encontrado.");
      assertCanEditTemplate(atual, user);
      const uso = await templatesData.countOpenCampaigns(tx, user.accountId, id);
      if (uso > 0) throw conflict(`Este template é usado em ${uso} campanha(s) em aberto.`, "template_em_uso");
      await templatesData.remove(tx, user.accountId, id);
    });
  },
};
