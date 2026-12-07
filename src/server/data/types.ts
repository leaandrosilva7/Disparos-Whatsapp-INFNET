export type Role = "ADMIN" | "OPERADOR";

/** Usuário como o resto do sistema o enxerga: nunca inclui o hash da senha. */
export type UserRecord = {
  id: string;
  accountId: string;
  nome: string;
  email: string;
  role: Role;
  ativo: boolean;
  ultimoLoginEm: Date | null;
  criadoEm: Date;
  /** Tem senha temporária: ainda não trocou por uma própria. */
  mustChangePassword: boolean;
};

export type AccountRecord = {
  id: string;
  nome: string;
  whatsappNumero: string | null;
  ativo: boolean;
  criadoEm: Date;
};

/** Usuário autenticado numa requisição (vem do banco, nunca do frontend). */
export type AuthUser = {
  id: string;
  accountId: string;
  accountNome: string;
  nome: string;
  email: string;
  role: Role;
  /** A senha atual é temporária: o usuário precisa trocá-la antes de usar o sistema. */
  mustChangePassword: boolean;
};

export type TemplateRecord = {
  id: string;
  accountId: string;
  nome: string;
  conteudo: string;
  criadoEm: string;
  /** false = só o dono vê e usa; true = o setor inteiro vê e usa (só o dono edita). */
  compartilhado: boolean;
  /** Dono (null = sem dono: dono removido). Nunca é enviado ao navegador; ele recebe `meu` e `podeEditar`. */
  criadoPor: string | null;
  criadoPorNome: string | null;
  /** Anexo do template (sem o conteúdo do arquivo), ou null. */
  anexo: { tipo: "imagem" | "documento" | "audio"; nome: string; extensao: string; tamanho: number } | null;
};

/** `contatoIds`: ids do HubSpot (só dígitos) ou `manual-<uuid>` para contatos cadastrados à mão. */
export type GroupRecord = { id: string; accountId: string; nome: string; descricao: string; contatoIds: string[]; criadoEm: string };

export type ManualContactRecord = { id: string; nome: string; telefone: string; email: string; empresa: string };

/** Contato do HubSpot salvo no banco ao entrar em um grupo. `id` é o id do HubSpot; `telefone` é E.164. */
export type HubspotContactRecord = { id: string; nome: string; telefone: string; email: string; empresa: string };

/** Destinatário de uma campanha, já resolvido a partir do banco. `refId`: id do HubSpot ou uuid do contato manual. */
export type RecipientRecord = { origem: "hubspot" | "manual"; refId: string; nome: string; telefone: string };

export type { CampaignStatus } from "../../lib/campaign-rules.ts";
import type { CampaignStatus } from "../../lib/campaign-rules.ts";

export type CampaignRecord = {
  id: string;
  accountId: string;
  /** Usuário que criou a campanha: é o responsável, e os disparos usam a instância Z-API dele. */
  responsavelId: string | null;
  contaNome: string;
  nome: string;
  grupos: { id: string; nome: string }[];
  templateId: string | null;
  templateNome: string | null;
  status: CampaignStatus;
  criadaEm: string;
  agendadaPara: Date | null;
  totalContatos: number;
  enviados: number;
  entregues: number;
  lidos: number;
  /** Mensagens que falharam de vez (preenchido pelo motor de disparos). */
  falhas: number;
  /** Contatos que responderam à mensagem (preenchido pelo webhook da Z-API). */
  respostas: number;
  /** Código do motivo da pausa automática (ver PAUSE_REASONS), ou null. */
  pausaMotivo: string | null;
};

/** Conta/setor como o painel administrativo a enxerga. */
export type SectorRecord = AccountRecord & { totalUsuarios: number; temAdmin: boolean };

/** Usuário listado no painel administrativo (nunca inclui hash, bloqueios ou tokens). */
export type AdminUserRecord = UserRecord & { accountNome: string };
