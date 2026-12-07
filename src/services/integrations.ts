/**
 * Pontos de integração do navegador. Tudo passa pelo backend (/api/*); nenhuma credencial de terceiros fica no navegador.
 * - HubSpot: listas e contatos (somente leitura, sempre pelo backend — grupos e contatos salvos ficam no banco do app).
 * - Z-API: instância por usuário (cadastro/teste pelo ADMIN); o envio de mensagens será feito pelo backend.
 */
import type { ZapiResumo } from "@/lib/zapi-status";
import { apiFetch } from "./api";
import { hubspotApi } from "./hubspot";
import { contacts } from "./mock-data";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const hubspotService = {
  /** Contatos avulsos (ainda mockados): usados pelo seletor individual de contatos. */
  async listContacts() {
    await wait(350);
    return contacts;
  },
  /** Listas do HubSpot (busca por nome + paginação por offset). */
  searchLists: hubspotApi.searchLists,
  /** Contatos de uma lista, 100 por página (cursor `after`). */
  getListContacts: hubspotApi.getListContacts,
  /** Resolve contatos do HubSpot a partir dos ids guardados nos grupos. */
  getContactsByIds: hubspotApi.getContactsByIds,
};

/** Visão mínima da PRÓPRIA instância Z-API (qualquer usuário): número vindo da instância e se está apta a disparar. */
export type ConexaoNumero = { numero: string | null; apta: boolean };

export const zapiService = {
  /** Número e aptidão da instância do usuário da sessão. O número só muda pelo ADMIN, na instância Z-API. */
  getConnection: () => apiFetch<ConexaoNumero>("/api/conta/whatsapp"),
};

/** Gestão das instâncias Z-API por usuário (somente ADMIN). Os tokens só vão na gravação e nunca voltam. */
export type ZapiCredenciais = { instanceId?: string; token?: string; clientToken?: string };
export const zapiAdminService = {
  save: (userId: string, c: ZapiCredenciais) =>
    apiFetch<{ instanciaZapi: ZapiResumo }>(`/api/admin/usuarios/${userId}/instancia-zapi`, { method: "PUT", body: c }).then((r) => r.instanciaZapi),
  /** Desvincula a instância do usuário (apaga as credenciais no servidor). */
  remove: (userId: string) =>
    apiFetch<{ instanciaZapi: ZapiResumo }>(`/api/admin/usuarios/${userId}/instancia-zapi`, { method: "DELETE" }).then((r) => r.instanciaZapi),
  /** Teste de conexão e reconsulta do estado: a chamada à Z-API é feita pelo servidor. */
  test: (userId: string) =>
    apiFetch<{ instanciaZapi: ZapiResumo }>(`/api/admin/usuarios/${userId}/instancia-zapi/testar`, { method: "POST", body: {} }).then((r) => r.instanciaZapi),
};

export type SessionUser = { id: string; nome: string; email: string; role: "ADMIN" | "OPERADOR"; conta: { id: string; nome: string }; /** a senha atual é temporária: precisa trocar antes de usar o sistema */ trocaObrigatoria: boolean };

/** Autenticação real: API própria com cookie de sessão HttpOnly (não há cadastro público). */
export const authService = {
  async login(email: string, senha: string) {
    return (await apiFetch<{ user: SessionUser }>("/api/auth/login", { method: "POST", body: { email, senha } })).user;
  },
  /** O próprio usuário troca a senha (exige a atual). As outras sessões dele são encerradas. */
  async changePassword(senhaAtual: string, novaSenha: string) {
    await apiFetch<{ ok: true }>("/api/conta/senha", { method: "POST", body: { senhaAtual, novaSenha } });
  },
  async logout() {
    await apiFetch<{ ok: true }>("/api/auth/logout", { method: "POST", body: {} });
  },
};
