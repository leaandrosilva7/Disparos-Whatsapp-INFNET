-- 0006_campaign_pause_reason: motivo da pausa AUTOMÁTICA de uma campanha (o motor de disparos pausa quando, por exemplo,
-- a instância do WhatsApp desconecta). Código curto interno; a tela traduz para texto. NULL = pausa manual ou não pausada.
alter table campaigns add column pausa_motivo text;
alter table campaigns add constraint campaigns_pausa_motivo_tamanho check (pausa_motivo is null or char_length(pausa_motivo) <= 60);
