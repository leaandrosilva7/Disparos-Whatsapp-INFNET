-- 0009_template_attachments: um anexo (imagem, documento ou áudio) por template, guardado no banco.
--  - template_attachments: o arquivo em si (bytea) e seus metadados. O limite de tamanho é conferido pelo backend; aqui o
--    banco garante um teto absoluto (12 MB) e a coerência dos campos. Some junto com o template (on delete cascade).
--  - campaign_messages.texto_enviado_em: para ÁUDIO, o texto sai primeiro e o áudio depois; se o áudio falhar, a nova
--    tentativa não pode repetir o texto. Esta marca diz que o texto já foi.

create table template_attachments (
  template_id    uuid primary key references templates (id) on delete cascade,
  account_id     uuid not null references accounts (id) on delete cascade,
  tipo           text not null,
  nome           text not null,
  mime           text not null,
  extensao       text not null,
  tamanho        integer not null,
  conteudo       bytea not null,
  atualizado_em  timestamptz not null default now(),
  constraint template_attachments_tipo_valido check (tipo in ('imagem', 'documento', 'audio')),
  constraint template_attachments_nome_tamanho check (char_length(nome) between 1 and 120),
  constraint template_attachments_extensao_formato check (extensao ~ '^[a-z0-9]{2,5}$'),
  constraint template_attachments_tamanho_valido check (tamanho > 0 and tamanho <= 12582912 and tamanho = octet_length(conteudo))
);
create index template_attachments_conta_idx on template_attachments (account_id);
alter table template_attachments enable row level security;

alter table campaign_messages add column texto_enviado_em timestamptz;
