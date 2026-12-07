-- 0003_hubspot_contacts: nome e telefone dos contatos do HubSpot passam a ser salvos no banco,
-- no momento em que o contato é adicionado a um grupo (antes só o id ficava guardado).
-- Assim o disparo lê tudo do banco e não depende de consultar o HubSpot na hora de enviar.
-- Um registro por (conta, contato): o mesmo contato em vários grupos da conta é guardado uma única vez.
-- Acesso exclusivo pelo backend. RLS habilitado SEM policies: se a Data API do Supabase estiver ativa,
-- anon/authenticated não leem nada (o backend usa o role do DATABASE_URL, que ignora RLS).
-- SQL padrão PostgreSQL, sem recursos específicos do Supabase.

create table hubspot_contacts (
  account_id     uuid not null references accounts (id) on delete restrict,
  hubspot_id     text not null,
  nome           text not null default '',
  -- Sempre E.164 de celular brasileiro, já validado pelo servidor (contato sem telefone válido nunca é salvo).
  telefone       text not null,
  email          text not null default '',
  empresa        text not null default '',
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  primary key (account_id, hubspot_id),
  constraint hubspot_contacts_id_formato check (hubspot_id ~ '^[0-9]{1,20}$'),
  constraint hubspot_contacts_telefone_formato check (telefone ~ '^\+55[1-9][1-9]9[0-9]{8}$'),
  constraint hubspot_contacts_nome_tamanho check (char_length(nome) <= 120),
  constraint hubspot_contacts_email_tamanho check (char_length(email) <= 254),
  constraint hubspot_contacts_empresa_tamanho check (char_length(empresa) <= 120)
);

-- Ajuda a achar, ao remover contatos de grupos, quais deixaram de pertencer a qualquer grupo da conta.
create index group_members_hubspot_idx on group_members (hubspot_id) where hubspot_id is not null;

alter table hubspot_contacts enable row level security;
