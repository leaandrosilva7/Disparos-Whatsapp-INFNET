/** Estados da instância Z-API de um usuário, como o painel do ADMIN os exibe. */
export type ZapiStatus = "nao_configurada" | "aguardando_validacao" | "conectada" | "desconectada" | "erro";

export type ZapiResumo = {
  configurada: boolean;
  status: ZapiStatus;
  validada: boolean;
  validadoEm: string | null;
  verificadoEm: string | null;
  numero: string | null;
  mensagem: string | null;
};

export const zapiStatusInfo: Record<ZapiStatus, { label: string; className: string }> = {
  nao_configurada: { label: "Não configurada", className: "border-transparent bg-muted text-muted-foreground" },
  aguardando_validacao: { label: "Aguardando validação", className: "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  conectada: { label: "Conectada", className: "border-transparent bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" },
  desconectada: { label: "Desconectada", className: "border-transparent bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200" },
  erro: { label: "Erro na conexão", className: "border-transparent bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200" },
};
