/**
 * Cliente do HubSpot no navegador: fala SÓ com o backend do app (/api/hubspot/*), que consulta o HubSpot com o token guardado
 * no servidor. O navegador não recebe token nem chama o HubSpot. O HubSpot é apenas fonte de importação: ao adicionar contatos
 * a um grupo, o servidor salva nome e telefone no banco, e é esse dado salvo que as campanhas usam.
 */
import { apiFetch } from "./api";
import type { HubspotContact, ListsPage, MembersPage } from "@/lib/hubspot";

export type { HubspotList, ListsPage, MembersPage } from "@/lib/hubspot";

const BATCH = 500;

export const hubspotApi = {
  searchLists(query: string, offset = 0): Promise<ListsPage> {
    const params = new URLSearchParams({ q: query, ...(offset > 0 ? { offset: String(offset) } : {}) });
    return apiFetch<ListsPage>(`/api/hubspot/listas?${params}`);
  },

  getListContacts(listId: string, after?: string): Promise<MembersPage> {
    const params = new URLSearchParams(after ? { after } : {});
    return apiFetch<MembersPage>(`/api/hubspot/listas/${encodeURIComponent(listId)}/contatos?${params}`);
  },

  async getContactsByIds(ids: string[]): Promise<HubspotContact[]> {
    // Só ids numéricos do HubSpot; ids de outra origem nunca vão ao servidor.
    const validos = ids.filter((id) => /^\d+$/.test(id));
    const contatos: HubspotContact[] = [];
    for (let i = 0; i < validos.length; i += BATCH) {
      const r = await apiFetch<{ contatos: HubspotContact[] }>("/api/hubspot/contatos", { method: "POST", body: { ids: validos.slice(i, i + BATCH) } });
      contatos.push(...r.contatos);
    }
    return contatos;
  },
};
