-- 0008_audit_log: trilha de auditoria (quem fez o quê) e batimento do worker. Acesso só pelo backend (RLS sem policies).
--  - audit_log: uma linha por ação relevante. Guarda uma CÓPIA do nome do usuário e do setor (eles podem ser removidos depois).
--    NUNCA recebe telefone, nome de contato nem texto de mensagem: só nomes de campanhas/grupos/templates/usuários e números.
--  - worker_heartbeat: o worker grava aqui, a cada poucos segundos, que está vivo (a página do ADMIN mostra se parou).

create table audit_log (
  id            bigint generated always as identity primary key,
  criado_em     timestamptz not null default now(),
  usuario_id    uuid references users (id) on delete set null,
  usuario_nome  text,
  conta_id      uuid references accounts (id) on delete set null,
  conta_nome    text,
  -- 'usuario' = ação de uma pessoa; 'sistema' = o motor de disparos (worker).
  origem        text not null default 'usuario',
  acao          text not null,
  entidade      text,
  entidade_id   text,
  descricao     text not null,
  detalhes      jsonb,
  constraint audit_log_origem_valida check (origem in ('usuario', 'sistema')),
  constraint audit_log_acao_tamanho check (char_length(acao) between 1 and 60),
  constraint audit_log_descricao_tamanho check (char_length(descricao) between 1 and 300),
  constraint audit_log_entidade_tamanho check (entidade is null or char_length(entidade) <= 40),
  constraint audit_log_entidade_id_tamanho check (entidade_id is null or char_length(entidade_id) <= 80)
);
create index audit_log_criado_idx on audit_log (criado_em desc, id desc);
create index audit_log_acao_idx on audit_log (acao, criado_em desc);
create index audit_log_usuario_idx on audit_log (usuario_id, criado_em desc);
alter table audit_log enable row level security;

create table worker_heartbeat (
  nome           text primary key,
  iniciado_em    timestamptz not null,
  atualizado_em  timestamptz not null,
  info           jsonb not null default '{}'::jsonb,
  constraint worker_heartbeat_nome_tamanho check (char_length(nome) between 1 and 40)
);
alter table worker_heartbeat enable row level security;
