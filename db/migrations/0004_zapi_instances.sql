-- 0004_zapi_instances: instância Z-API de cada usuário (relação 1 usuário : 1 instância, sem compartilhamento).
-- As credenciais (ID da instância, token e Client-Token) ficam CRIPTOGRAFADAS (AES-256-GCM) pelo backend; a chave de
-- criptografia vem só de variável de ambiente (ZAPI_ENCRYPTION_KEY) e nunca é gravada aqui. Nada desta tabela é devolvido
-- ao navegador em texto claro. Acesso exclusivo pelo backend (RLS habilitado SEM policies, como em hubspot_contacts).
-- SQL padrão PostgreSQL, sem recursos específicos do Supabase.
--
-- "Não configurada" não é um estado gravado: é a ausência de linha para o usuário.

create table zapi_instances (
  -- Uma linha por usuário: a chave primária já impõe a relação 1:1.
  user_id               uuid primary key references users (id) on delete cascade,

  -- Formato "v1:<iv>:<tag>:<texto cifrado>" (base64). O id do usuário e o nome do campo entram como dado autenticado,
  -- então um valor cifrado copiado para outro usuário/campo deixa de decifrar.
  instance_id_cifrado   text not null,
  token_cifrado         text not null,
  client_token_cifrado  text not null,

  -- Impressão digital (HMAC-SHA256, chave derivada de ZAPI_ENCRYPTION_KEY) do ID da instância. Existe só para impedir
  -- que duas contas apontem para a mesma instância sem guardar o ID em texto claro.
  instance_id_hash      text not null,

  status                text not null default 'aguardando_validacao',
  -- Número do WhatsApp conforme informado pela própria instância (E.164), quando a Z-API o fornece.
  numero_whatsapp       text,
  -- Última vez em que o teste confirmou a instância conectada. Volta a NULL sempre que uma credencial muda.
  validado_em           timestamptz,
  verificado_em         timestamptz,
  -- Código interno do último erro (a mensagem exibida é montada pelo servidor; nenhum texto bruto da Z-API é guardado).
  erro_codigo           text,
  -- Sobe a cada troca de credencial: um teste que começou antes da troca não consegue validar as credenciais novas.
  revisao               integer not null default 1,

  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),

  constraint zapi_instances_status_valido check (status in ('aguardando_validacao', 'conectada', 'desconectada', 'erro')),
  -- "Conectada" só existe se houve validação bem-sucedida.
  constraint zapi_instances_conectada_validada check (status <> 'conectada' or validado_em is not null),
  constraint zapi_instances_aguardando_sem_validacao check (status <> 'aguardando_validacao' or validado_em is null),
  constraint zapi_instances_numero_formato check (numero_whatsapp is null or numero_whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  constraint zapi_instances_erro_tamanho check (erro_codigo is null or char_length(erro_codigo) <= 60)
);

-- Uma instância Z-API pertence a um único usuário.
create unique index zapi_instances_instance_hash_unico on zapi_instances (instance_id_hash);

alter table zapi_instances enable row level security;
