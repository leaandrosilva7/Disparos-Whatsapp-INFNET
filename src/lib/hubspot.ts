/**
 * Formato bruto do HubSpot e conversão para o formato do app. Compartilhado: o SERVIDOR chama o HubSpot e converte
 * (src/server/services/hubspot-client.ts); o navegador só recebe o resultado já convertido, via /api/hubspot/*.
 *
 * Endpoints usados (conforme os JSONs de teste):
 *  - POST /crm/v3/lists/search                 → listas (nome, tamanho em additionalProperties.hs_list_size)
 *  - GET  /crm/v3/lists/{listId}/memberships   → ids dos membros (recordId), 100 por página
 *  - POST /crm/v3/objects/contacts/batch/read  → dados dos contatos (até 100 ids por chamada)
 */
import { pickPhone, type PhoneIssue } from "./phone.ts";

export type RawList = {
  listId: string;
  name: string;
  processingType: string;
  additionalProperties?: { hs_list_size?: string };
};
export type RawListsResponse = { lists?: RawList[]; total: number; hasMore: boolean; offset: number };
export type RawMembersResponse = { results?: { recordId: string; membershipTimestamp: string }[]; paging?: { next?: { after: string } }; total?: number };
export type RawContactProps = {
  firstname: string | null;
  lastname: string | null;
  email: string | null;
  phone: string | null;
  mobilephone: string | null;
  company: string | null;
};
export type RawContact = { id: string; archived: boolean; properties: RawContactProps };
export type RawBatchResponse = { results?: RawContact[] };

/** Contato no formato do app. `telefoneErro` só existe quando não há celular utilizável (nesse caso não entra em grupos). */
export type HubspotContact = { id: string; nome: string; telefone: string; email: string; empresa: string; telefoneErro?: PhoneIssue };
export type HubspotList = { id: string; nome: string; /** null quando o HubSpot não informou o tamanho */ tamanho: number | null };
export type ListsPage = { listas: HubspotList[]; total: number; /** offset da próxima página, ou null se acabou */ proximo: number | null };
export type MembersPage = { contatos: HubspotContact[]; /** cursor da próxima página, ou null se acabou */ proximo: string | null; total: number | null };

export const CONTACT_PROPERTIES = ["firstname", "lastname", "email", "phone", "mobilephone", "company"] as const;

export function toList(l: RawList): HubspotList {
  const n = Number(l.additionalProperties?.hs_list_size);
  return { id: l.listId, nome: l.name, tamanho: Number.isFinite(n) ? n : null };
}

/** Converte o contato bruto no contato do app, validando o telefone. */
export function toContact(raw: RawContact): HubspotContact {
  const p = raw.properties;
  const phone = pickPhone({ mobilephone: p.mobilephone, phone: p.phone });
  const nome = [p.firstname, p.lastname].map((v) => v?.trim()).filter(Boolean).join(" ");
  return {
    id: raw.id,
    nome,
    email: p.email?.trim() ?? "",
    empresa: p.company?.trim() ?? "",
    telefone: phone.ok ? phone.formatted : phone.raw,
    ...(phone.ok ? {} : { telefoneErro: phone.issue }),
  };
}
