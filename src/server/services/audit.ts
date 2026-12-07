/**
 * Auditoria: registra QUEM fez O QUÊ. Os pedidos que alteram dados passam por um único ponto (o despachante da API) e são
 * registrados a partir de uma tabela de regras, em vez de espalhar chamadas por dezenas de serviços. Registrar nunca pode
 * derrubar a ação do usuário: qualquer falha aqui é só anotada no log do servidor.
 * Privacidade: só entram nomes de campanhas, grupos, templates, setores e usuários. Nunca telefone, nome de contato ou
 * texto de mensagem.
 */
import { AUDIT_ACTIONS } from "../../lib/audit.ts";
import { auditData, type AuditActor, type AuditEntry, type AuditFilters } from "../data/audit.ts";
import type { AuthUser } from "../data/types.ts";
import type { Db } from "../db/client.ts";
import { badRequest } from "../errors.ts";
import { isUuid } from "./access.ts";

type Rule = { acao: string; entidade: string; verbo: string };

/** Chave: "MÉTODO caminho" exatamente como declarado nas rotas. Rotas só de leitura não entram. */
export const AUDIT_RULES: Record<string, Rule> = {
  "POST /templates": { acao: "template.criar", entidade: "template", verbo: "Criou o template" },
  "PUT /templates/:id": { acao: "template.editar", entidade: "template", verbo: "Editou o template" },
  "DELETE /templates/:id": { acao: "template.excluir", entidade: "template", verbo: "Excluiu o template" },
  "PUT /templates/:id/anexo": { acao: "template.anexar", entidade: "template", verbo: "Anexou um arquivo ao template" },
  "DELETE /templates/:id/anexo": { acao: "template.remover_anexo", entidade: "template", verbo: "Removeu o anexo do template" },
  "POST /grupos": { acao: "grupo.criar", entidade: "grupo", verbo: "Criou o grupo" },
  "PUT /grupos/:id": { acao: "grupo.editar", entidade: "grupo", verbo: "Editou o grupo" },
  "DELETE /grupos/:id": { acao: "grupo.excluir", entidade: "grupo", verbo: "Excluiu o grupo" },
  "POST /grupos/:id/contatos": { acao: "grupo.adicionar_contatos", entidade: "grupo", verbo: "Adicionou contatos do HubSpot ao grupo" },
  "POST /grupos/:id/contatos-manuais": { acao: "grupo.adicionar_manual", entidade: "grupo", verbo: "Adicionou um contato manual ao grupo" },
  "POST /grupos/:id/contatos/remover": { acao: "grupo.remover_contatos", entidade: "grupo", verbo: "Removeu contatos do grupo" },
  "POST /campanhas": { acao: "campanha.criar", entidade: "campanha", verbo: "Criou a campanha" },
  "PUT /campanhas/:id": { acao: "campanha.editar", entidade: "campanha", verbo: "Editou a campanha" },
  "POST /campanhas/:id/iniciar": { acao: "campanha.iniciar", entidade: "campanha", verbo: "Iniciou a campanha" },
  "POST /campanhas/:id/pausar": { acao: "campanha.pausar", entidade: "campanha", verbo: "Pausou a campanha" },
  "POST /campanhas/:id/retomar": { acao: "campanha.retomar", entidade: "campanha", verbo: "Retomou a campanha" },
  "POST /campanhas/:id/cancelar": { acao: "campanha.cancelar", entidade: "campanha", verbo: "Cancelou a campanha" },
  "POST /campanhas/:id/reenviar-falhas": { acao: "campanha.reenviar_falhas", entidade: "campanha", verbo: "Reenviou as mensagens com falha da campanha" },
  "POST /admin/setores": { acao: "setor.criar", entidade: "setor", verbo: "Criou o setor" },
  "PATCH /admin/setores/:id": { acao: "setor.editar", entidade: "setor", verbo: "Editou o setor" },
  "DELETE /admin/setores/:id": { acao: "setor.excluir", entidade: "setor", verbo: "Excluiu o setor" },
  "POST /conta/senha": { acao: "usuario.trocar_senha", entidade: "usuario", verbo: "Trocou a própria senha" },
  "POST /admin/usuarios/:id/senha-temporaria": { acao: "usuario.senha_temporaria", entidade: "usuario", verbo: "Gerou uma senha temporária para" },
  "POST /admin/usuarios": { acao: "usuario.criar", entidade: "usuario", verbo: "Criou o usuário" },
  "PATCH /admin/usuarios/:id": { acao: "usuario.editar", entidade: "usuario", verbo: "Editou o usuário" },
  "PUT /admin/usuarios/:id/instancia-zapi": { acao: "instancia.salvar", entidade: "usuario", verbo: "Salvou a instância Z-API de" },
  "DELETE /admin/usuarios/:id/instancia-zapi": { acao: "instancia.remover", entidade: "usuario", verbo: "Removeu a instância Z-API de" },
  "POST /admin/usuarios/:id/instancia-zapi/testar": { acao: "instancia.testar", entidade: "usuario", verbo: "Testou a instância Z-API de" },
};

const NAME_SQL: Record<string, string> = {
  campanha: "select nome from campaigns where id = $1",
  grupo: "select nome from contact_groups where id = $1",
  template: "select nome from templates where id = $1",
  setor: "select nome from accounts where id = $1",
  usuario: "select nome from users where id = $1",
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const auditActor = (u: AuthUser): AuditActor => ({ userId: u.id, nome: u.nome, accountId: u.accountId, contaNome: u.accountNome });

export const auditService = {
  /** Registra e NUNCA lança: auditoria não pode quebrar a ação do usuário. */
  async record(db: Db, user: AuthUser | null, entry: AuditEntry) {
    try {
      await auditData.insert(db, user ? auditActor(user) : null, entry);
    } catch (e) {
      console.error(`[audit] não foi possível registrar (${e instanceof Error ? e.name : "erro"})`);
    }
  },

  /** Nome da entidade ANTES da ação (necessário para exclusões, em que o registro some depois). */
  async nameBefore(db: Db, rule: Rule, params: Record<string, string>): Promise<string | null> {
    const id = params["id"];
    if (!id || !isUuid(id)) return null;
    try {
      const r = await db.query<{ nome: string }>(NAME_SQL[rule.entidade]!, [id]);
      return r.rows[0]?.nome ?? null;
    } catch {
      return null;
    }
  },

  /** Chamado pelo despachante depois de uma resposta 2xx de uma rota com regra. */
  async afterRequest(db: Db, user: AuthUser, rule: Rule, params: Record<string, string>, nomeAntes: string | null, res: Response) {
    let id: string | null = params["id"] ?? null;
    let nome = nomeAntes;
    if (!id || !nome) {
      try {
        // Criações devolvem a entidade criada no corpo ({ campanha: {...} }): é de lá que vêm o id e o nome.
        const corpo: unknown = await res.clone().json();
        const obj = isObject(corpo) ? Object.values(corpo).find((v) => isObject(v) && typeof v["id"] === "string") : null;
        if (isObject(obj)) {
          id = id ?? (obj["id"] as string);
          nome = nome ?? (typeof obj["nome"] === "string" ? obj["nome"] : null);
        }
      } catch {
        // resposta sem corpo JSON: segue só com o que já se sabe
      }
    }
    await this.record(db, user, { acao: rule.acao, entidade: rule.entidade, entidadeId: id, descricao: nome ? `${rule.verbo} “${nome.slice(0, 120)}”` : rule.verbo });
  },

  /** Consulta da página do ADMIN. Valida cada filtro; entrada inválida vira 400, nunca SQL. */
  async list(db: Db, query: URLSearchParams) {
    const date = (k: string) => {
      const v = query.get(k);
      if (!v) return undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw badRequest("Data inválida.");
      return v;
    };
    const acao = query.get("acao") || undefined;
    if (acao && !(acao in AUDIT_ACTIONS)) throw badRequest("Ação inválida.");
    const origem = query.get("origem") || undefined;
    if (origem && origem !== "usuario" && origem !== "sistema") throw badRequest("Origem inválida.");
    const usuarioId = query.get("usuario") || undefined;
    if (usuarioId && !isUuid(usuarioId)) throw badRequest("Usuário inválido.");
    const limite = Number(query.get("limite") ?? 50);
    const pagina = Number(query.get("pagina") ?? 0);
    if (!Number.isInteger(limite) || limite < 1 || limite > 200 || !Number.isInteger(pagina) || pagina < 0 || pagina > 100_000) throw badRequest("Paginação inválida.");
    const filtros: AuditFilters = { de: date("de"), ate: date("ate"), acao, origem: origem as AuditFilters["origem"], usuarioId };
    return auditData.list(db, filtros, limite, pagina * limite);
  },
};
