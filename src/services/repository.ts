/**
 * Camada de dados de Campanhas, Grupos e Templates: cliente da API própria (as regras valem no servidor).
 * Erros chegam como `Error` com mensagem amigável, vinda do servidor.
 */
import { apiFetch } from "./api";
import type { Campaign, Contact, ContactGroup, Template } from "./mock-data";
import { store, toCampaign } from "./store";

import type { MessageStatus } from "@/lib/campaign-rules";

export { canDo, isOpen, type CampaignAction, type MessageStatus } from "@/lib/campaign-rules";

/** Um destinatário da campanha, com o resultado do envio. */
export type CampaignMessage = {
  id: string;
  nome: string;
  telefone: string;
  status: MessageStatus;
  tentativas: number;
  erroCodigo: string | null;
  enviadaEm: string | null;
  entregueEm: string | null;
  lidaEm: string | null;
  respondidaEm: string | null;
};
export type MessagesPage = {
  resumo: Record<MessageStatus, number>;
  mensagens: CampaignMessage[];
  /** Janela de horário de envio: `foraDaJanela` = em andamento, mas esperando o horário abrir. */
  envio: { foraDaJanela: boolean; janela: string | null; reabreEm: string | null };
};

/** Quantidade de contatos únicos (sem repetir quem está em mais de um grupo). Só para pré-visualização; o servidor recalcula. */
export function countUniqueContacts(groups: ContactGroup[], grupoIds: string[]) {
  return new Set(groups.filter((g) => grupoIds.includes(g.id)).flatMap((g) => g.contatoIds)).size;
}

/** Valida data/hora de agendamento (formato local "YYYY-MM-DDTHH:mm"). Retorna a mensagem de erro ou null. */
export function validateSchedule(data: string, hora: string): string | null {
  if (!data || !hora) return "Informe a data e o horário do agendamento.";
  const d = new Date(`${data}T${hora}`);
  if (Number.isNaN(d.getTime())) return "Data ou horário inválido.";
  if (d.getTime() < Date.now() + 60_000) return "Escolha uma data e horário futuros.";
  return null;
}

export type CampaignInput = {
  nome: string;
  grupoIds: string[];
  templateId: string;
  /** rascunho = salva incompleta; manual = só dispara no Iniciar; agendar = dispara na data escolhida. */
  modo: "rascunho" | "manual" | "agendar";
  /** Data/hora local "YYYY-MM-DDTHH:mm". */
  agendadaPara: string | null;
};

type CampaignAct = "iniciar" | "pausar" | "retomar" | "cancelar";
const act = async (id: string, verbo: CampaignAct) => {
  await apiFetch(`/api/campanhas/${id}/${verbo}`, { method: "POST", body: {} });
  await store.refresh(["campaigns"]);
};

export const campaignsRepo = {
  /** Cria (sem `id`) ou atualiza (com `id`) uma campanha. */
  async save(input: CampaignInput, id?: string): Promise<Campaign> {
    const body = {
      nome: input.nome,
      grupoIds: input.grupoIds,
      templateId: input.templateId || null,
      modo: input.modo,
      agendadaPara: input.modo === "agendar" && input.agendadaPara ? new Date(input.agendadaPara).toISOString() : null,
    };
    const r = await apiFetch<{ campanha: Parameters<typeof toCampaign>[0] }>(id ? `/api/campanhas/${id}` : "/api/campanhas", { method: id ? "PUT" : "POST", body });
    await store.refresh(["campaigns"]);
    return toCampaign(r.campanha);
  },
  start: (id: string) => act(id, "iniciar"),
  pause: (id: string) => act(id, "pausar"),
  resume: (id: string) => act(id, "retomar"),
  cancel: (id: string) => act(id, "cancelar"),
  /** As mensagens com falha voltam para a fila (campanha concluída é reaberta). */
  async retryFailures(id: string) {
    await apiFetch(`/api/campanhas/${id}/reenviar-falhas`, { method: "POST", body: {} });
    await store.refresh(["campaigns"]);
  },
  /** Andamento por status e lista paginada de destinatários (50 por página). */
  messages(id: string, opts: { status?: MessageStatus | undefined; pagina: number }) {
    const params = new URLSearchParams({ limite: "50", pagina: String(opts.pagina), ...(opts.status ? { status: opts.status } : {}) });
    return apiFetch<MessagesPage>(`/api/campanhas/${id}/mensagens?${params}`);
  },
};

type GroupInput = { nome: string; descricao: string };
const BATCH = 500;

export const groupsRepo = {
  async create(input: GroupInput) {
    const r = await apiFetch<{ grupo: ContactGroup }>("/api/grupos", { method: "POST", body: input });
    await store.refresh(["groups"]);
    return r.grupo;
  },
  async update(id: string, input: GroupInput) {
    await apiFetch(`/api/grupos/${id}`, { method: "PUT", body: input });
    await store.refresh(["groups", "campaigns"]);
  },
  async remove(id: string) {
    await apiFetch(`/api/grupos/${id}`, { method: "DELETE" });
    await store.refresh(["groups", "campaigns", "hubspotContacts"]);
  },
  /**
   * Adiciona contatos do HubSpot ao grupo; o servidor SALVA nome e telefone no banco. Contatos sem telefone válido
   * (`telefoneErro`) são recusados aqui, qualquer que seja a tela de origem, e o servidor revalida o telefone.
   */
  async addContacts(id: string, contatos: Pick<Contact, "id" | "nome" | "telefone" | "email" | "empresa" | "telefoneErro">[]) {
    const unicos = new Map<string, (typeof contatos)[number]>();
    for (const c of contatos) if (!c.telefoneErro && !unicos.has(c.id)) unicos.set(c.id, c);
    const validos = [...unicos.values()].map(({ id: cid, nome, telefone, email, empresa }) => ({ id: cid, nome, telefone, email, empresa }));
    let added = 0;
    let recusadosPeloServidor = 0;
    for (let i = 0; i < validos.length; i += BATCH) {
      const r = await apiFetch<{ added: number; ignored: number }>(`/api/grupos/${id}/contatos`, { method: "POST", body: { contatos: validos.slice(i, i + BATCH) } });
      added += r.added;
      recusadosPeloServidor += r.ignored;
    }
    await store.refresh(["groups", "hubspotContacts"]);
    return { added, ignored: contatos.length - validos.length + recusadosPeloServidor };
  },
  /** Cadastra um contato à mão (celular brasileiro válido) e já o coloca no grupo. */
  async addManualContact(id: string, input: { nome: string; telefone: string; email?: string; empresa?: string }) {
    const r = await apiFetch<{ contato: Contact }>(`/api/grupos/${id}/contatos-manuais`, { method: "POST", body: input });
    await store.refresh(["groups", "manualContacts"]);
    return r.contato;
  },
  /** Remove apenas a associação com o grupo. */
  async removeContacts(id: string, contatoIds: string[]) {
    await apiFetch(`/api/grupos/${id}/contatos/remover`, { method: "POST", body: { contatoIds } });
    await store.refresh(["groups", "hubspotContacts"]);
  },
};

export type TemplateInput = { nome: string; conteudo: string; /** compartilhar com o setor (padrão: só o dono) */ compartilhado?: boolean };

/** Lê o arquivo e devolve só o base64 (sem o prefixo "data:...;base64,"). */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    r.readAsDataURL(file);
  });
}

export const templatesRepo = {
  /** Endereço do arquivo anexado (a tela usa para mostrar a imagem; o navegador envia o cookie de sessão). */
  attachmentUrl: (id: string) => `/api/templates/${id}/anexo`,
  /** Envia (ou troca) o anexo do template. */
  async setAttachment(id: string, file: File) {
    await apiFetch(`/api/templates/${id}/anexo`, { method: "PUT", body: { nome: file.name, mime: file.type, dados: await fileToBase64(file) } });
    await store.refresh(["templates"]);
  },
  async removeAttachment(id: string) {
    await apiFetch(`/api/templates/${id}/anexo`, { method: "DELETE" });
    await store.refresh(["templates"]);
  },
  /** Cria (sem `id`) ou atualiza (com `id`) um template. */
  async save(input: TemplateInput, id?: string): Promise<Template> {
    const r = await apiFetch<{ template: Template }>(id ? `/api/templates/${id}` : "/api/templates", { method: id ? "PUT" : "POST", body: input });
    await store.refresh(["templates", "campaigns"]);
    return r.template;
  },
  async remove(id: string) {
    await apiFetch(`/api/templates/${id}`, { method: "DELETE" });
    await store.refresh(["templates", "campaigns"]);
  },
};
