/** Regras de status de campanha, compartilhadas entre o servidor (que as aplica) e a interface (que só as reflete). */
export type CampaignStatus = "Rascunho" | "Agendada" | "Em andamento" | "Pausada" | "Concluída" | "Cancelada";

export type CampaignAction = "start" | "pause" | "resume" | "cancel" | "edit";

export const allowedFrom: Record<CampaignAction, CampaignStatus[]> = {
  edit: ["Rascunho", "Agendada"],
  start: ["Rascunho", "Agendada"],
  pause: ["Em andamento"],
  resume: ["Pausada"],
  cancel: ["Rascunho", "Agendada", "Em andamento", "Pausada"],
};

export const canDo = (status: CampaignStatus, action: CampaignAction) => allowedFrom[action].includes(status);

/** Campanhas que ainda podem disparar mensagens (usadas para proteger a exclusão de grupos e templates). */
export const isOpen = (status: CampaignStatus) => status !== "Concluída" && status !== "Cancelada";

/**
 * A campanha já teve envios a mostrar? (decide quais linhas viram "ver detalhes" na lista e no Dashboard). Rascunho e agendada
 * ainda não começaram. Cancelada só vale se chegou a enviar ou falhar algo (cancelar antes de começar não deixa nada a ver).
 */
export const hasDetails = (c: { status: CampaignStatus; enviados: number; falhas: number }) =>
  c.status === "Em andamento" || c.status === "Pausada" || c.status === "Concluída" || (c.status === "Cancelada" && c.enviados + c.falhas > 0);

/** Motivos da pausa AUTOMÁTICA (gravados em `campaigns.pausa_motivo`) e o texto mostrado ao usuário. */
export const PAUSE_REASONS: Record<string, string> = {
  instancia_desconectada: "O WhatsApp da sua instância Z-API desconectou. Reconecte o número (QR Code no painel da Z-API) e retome a campanha.",
  instancia_indisponivel: "A instância Z-API não está pronta para disparos. Procure o administrador e depois retome a campanha.",
  instancia_nao_configurada: "O responsável pela campanha não tem instância Z-API configurada. Procure o administrador.",
  muitas_falhas_seguidas: "Várias mensagens seguidas falharam, então o envio foi pausado por segurança. Verifique a instância e retome a campanha.",
  sem_responsavel: "A campanha ficou sem usuário responsável e não pode ser disparada.",
  template_ausente: "O template da campanha não existe mais.",
  sem_destinatarios: "Na hora de começar, os grupos não tinham contatos com telefone válido.",
};

export type MessageStatus = "pendente" | "enviando" | "enviada" | "falha" | "cancelada";

/** Motivos de falha de uma mensagem (gravados em `campaign_messages.ultimo_erro_codigo`) e o texto mostrado ao usuário. */
export const SEND_ERRORS: Record<string, string> = {
  rejeitada_pela_zapi: "A Z-API recusou esta mensagem (número inválido ou sem WhatsApp, por exemplo).",
  limite_requisicoes: "A Z-API limitou as requisições e as tentativas acabaram.",
  zapi_indisponivel: "A Z-API ficou fora do ar e as tentativas acabaram.",
  rede: "Falha de conexão com a Z-API e as tentativas acabaram.",
  resultado_desconhecido: "A Z-API não respondeu a tempo. A mensagem pode ou não ter sido entregue; confira antes de reenviar.",
  envio_interrompido: "O envio foi interrompido (o servidor reiniciou). A mensagem pode ou não ter sido entregue; confira antes de reenviar.",
  dados_invalidos: "Telefone ou mensagem em formato inválido.",
  resposta_inesperada: "A Z-API respondeu de um jeito inesperado.",
};
