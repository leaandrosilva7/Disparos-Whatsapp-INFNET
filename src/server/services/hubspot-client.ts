/**
 * Cliente do HubSpot, SOMENTE leitura. Roda só no servidor: o token (HUBSPOT_TOKEN) nunca vai ao navegador, e o navegador
 * não fala com o HubSpot. O HubSpot é apenas fonte de importação; o que é usado nas campanhas é o que está salvo no banco.
 * Endpoints e formatos: ver src/lib/hubspot.ts.
 */
import {
  CONTACT_PROPERTIES,
  toContact,
  toList,
  type HubspotContact,
  type ListsPage,
  type MembersPage,
  type RawBatchResponse,
  type RawListsResponse,
  type RawMembersResponse,
} from "../../lib/hubspot.ts";
import { getHubspotEnv } from "../env.ts";
import { AppError } from "../errors.ts";

const PAGE_SIZE = 100;
const TIMEOUT_MS = 15_000;

type Fetch = typeof fetch;
let fetchImpl: Fetch = (input, init) => globalThis.fetch(input, init);

/** Só para testes: troca a camada HTTP. `null` restaura o fetch real. */
export function setHubspotFetch(f: Fetch | null) {
  fetchImpl = f ?? ((input, init) => globalThis.fetch(input, init));
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const env = getHubspotEnv();
  if (!env.HUBSPOT_TOKEN) {
    throw new AppError(503, "hubspot_nao_configurado", "A integração com o HubSpot não está configurada no servidor (HUBSPOT_TOKEN).");
  }
  let res: Response;
  try {
    res = await fetchImpl(`${env.HUBSPOT_API_TARGET}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${env.HUBSPOT_TOKEN}`, "Content-Type": "application/json", accept: "application/json" },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    // Só o tipo do erro é registrado (a mensagem de rede pode conter a URL).
    console.error(`[hubspot] falha de comunicação (${e instanceof Error ? e.name : "erro"})`);
    throw new AppError(502, "hubspot_indisponivel", "Não foi possível conectar ao HubSpot. Tente novamente em instantes.");
  }
  if (res.ok) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new AppError(502, "hubspot_resposta_invalida", "O HubSpot respondeu em um formato inesperado.");
    }
  }
  if (res.status === 401) throw new AppError(502, "hubspot_token_invalido", "Token do HubSpot inválido ou expirado. Procure o administrador.");
  if (res.status === 403) throw new AppError(502, "hubspot_sem_permissao", "O token do HubSpot não tem permissão para esta consulta. Procure o administrador.");
  if (res.status === 429) throw new AppError(429, "hubspot_limite", "Muitas consultas ao HubSpot em pouco tempo. Aguarde um instante e tente de novo.");
  throw new AppError(502, "hubspot_erro", `O HubSpot respondeu com erro (${res.status}).`);
}

async function readContacts(ids: string[]): Promise<HubspotContact[]> {
  const contatos: HubspotContact[] = [];
  for (let i = 0; i < ids.length; i += PAGE_SIZE) {
    const dados = await call<RawBatchResponse>("/crm/v3/objects/contacts/batch/read", {
      method: "POST",
      body: { properties: CONTACT_PROPERTIES, inputs: ids.slice(i, i + PAGE_SIZE).map((id) => ({ id })) },
    });
    contatos.push(...(dados.results ?? []).map(toContact));
  }
  return contatos;
}

export const hubspotClient = {
  async searchLists(query: string, offset = 0): Promise<ListsPage> {
    // O offset só é enviado a partir da 2ª página, para a 1ª chamada ser idêntica à já testada.
    const dados = await call<RawListsResponse>("/crm/v3/lists/search", { method: "POST", body: { query, count: 50, ...(offset > 0 ? { offset } : {}) } });
    return { listas: (dados.lists ?? []).map(toList), total: dados.total, proximo: dados.hasMore ? dados.offset : null };
  },

  async getListContacts(listId: string, after?: string): Promise<MembersPage> {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (after) params.set("after", after);
    const membros = await call<RawMembersResponse>(`/crm/v3/lists/${encodeURIComponent(listId)}/memberships?${params}`);
    const ids = (membros.results ?? []).map((m) => m.recordId);
    return { contatos: await readContacts(ids), proximo: membros.paging?.next?.after ?? null, total: membros.total ?? null };
  },

  /** Só ids numéricos do HubSpot; o que não for devolvido pelo HubSpot simplesmente não aparece. */
  getContactsByIds: (ids: string[]) => readContacts(ids.filter((id) => /^\d{1,20}$/.test(id))),
};
