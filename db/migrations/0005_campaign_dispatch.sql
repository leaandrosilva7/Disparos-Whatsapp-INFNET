-- 0005_campaign_dispatch: base de dados para o futuro motor de disparos (nada é enviado por esta migration).
--  1) campaigns.falhas: contador de mensagens que falharam de vez (o painel não pode inferir falha de "enviados - entregues").
--  2) campaign_messages: uma linha por destinatário da campanha. É o registro de sucessos, falhas e tentativas e também
--     a FILA do motor (status 'pendente' + proxima_tentativa_em). Guarda uma CÓPIA de nome e telefone do momento em que a
--     linha foi criada: o contato pode sair do grupo (ou do banco) depois e o histórico da campanha continua íntegro.
-- Acesso exclusivo pelo backend (RLS habilitado SEM policies, como em hubspot_contacts). SQL padrão PostgreSQL.

alter table campaigns add column falhas integer not null default 0;
alter table campaigns add constraint campaigns_falhas_validas check (falhas >= 0);

-- O motor procura campanhas agendadas que já venceram.
create index campaigns_agendadas_idx on campaigns (agendada_para) where status = 'Agendada';

create table campaign_messages (
  id                    uuid primary key default gen_random_uuid(),
  campaign_id           uuid not null references campaigns (id) on delete cascade,
  -- Origem do contato (só referência, para rastreio): id do HubSpot OU contato manual.
  hubspot_id            text,
  manual_contact_id     uuid references manual_contacts (id) on delete set null,
  nome                  text not null default '',
  -- Telefone de destino, sempre E.164 de celular brasileiro (o mesmo formato dos contatos salvos).
  telefone              text not null,
  -- pendente -> enviando (reservada por um worker) -> enviada | falha. 'cancelada': campanha cancelada antes do envio.
  -- Se ficar em 'enviando' por tempo demais (worker caiu), atualizado_em permite devolvê-la para 'pendente'.
  status                text not null default 'pendente',
  tentativas            integer not null default 0,
  proxima_tentativa_em  timestamptz not null default now(),
  -- Código interno do último erro (nunca o texto bruto da Z-API, que pode conter dados da instância).
  ultimo_erro_codigo    text,
  -- Identificador devolvido pela Z-API ao aceitar a mensagem: liga os avisos de entrega/leitura a esta linha.
  zapi_message_id       text,
  enviada_em            timestamptz,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  constraint campaign_messages_status_valido check (status in ('pendente', 'enviando', 'enviada', 'falha', 'cancelada')),
  constraint campaign_messages_origem_unica check ((hubspot_id is not null)::int + (manual_contact_id is not null)::int <= 1),
  constraint campaign_messages_hubspot_formato check (hubspot_id is null or hubspot_id ~ '^[0-9]{1,20}$'),
  constraint campaign_messages_telefone_formato check (telefone ~ '^\+55[1-9][1-9]9[0-9]{8}$'),
  constraint campaign_messages_nome_tamanho check (char_length(nome) <= 120),
  constraint campaign_messages_tentativas_validas check (tentativas >= 0),
  constraint campaign_messages_erro_tamanho check (ultimo_erro_codigo is null or char_length(ultimo_erro_codigo) <= 60),
  constraint campaign_messages_enviada_coerente check ((status = 'enviada') = (enviada_em is not null))
);

-- Um destinatário por telefone em cada campanha: impede envio duplicado mesmo se a fila for montada duas vezes.
create unique index campaign_messages_telefone_unico on campaign_messages (campaign_id, telefone);
-- Contagem por status (andamento) e retirada da fila.
create index campaign_messages_status_idx on campaign_messages (campaign_id, status);
create index campaign_messages_fila_idx on campaign_messages (proxima_tentativa_em) where status = 'pendente';
create index campaign_messages_zapi_idx on campaign_messages (zapi_message_id) where zapi_message_id is not null;

alter table campaign_messages enable row level security;
