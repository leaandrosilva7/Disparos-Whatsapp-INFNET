-- 0007_zapi_webhook: resultados que a Z-API avisa por webhook depois do envio.
--  - campaign_messages: quando a mensagem foi entregue, lida e quando o contato respondeu (cada um só registra a 1ª vez).
--  - campaigns.respostas: contador de contatos que responderam (entregues e lidos já existiam; agora são calculados
--    a partir das linhas, como enviados e falhas).
alter table campaign_messages add column entregue_em timestamptz;
alter table campaign_messages add column lida_em timestamptz;
alter table campaign_messages add column respondida_em timestamptz;

alter table campaigns add column respostas integer not null default 0;
alter table campaigns add constraint campaigns_respostas_validas check (respostas >= 0 and respostas <= enviados);

-- Aviso de entrega/leitura chega com o id da mensagem na Z-API: a busca já tem índice (0005). Para a resposta, o motor procura
-- a mensagem mais recente enviada para um telefone por campanhas de um usuário.
create index campaign_messages_telefone_idx on campaign_messages (telefone, enviada_em desc) where status = 'enviada';
