-- 0010_template_visibility: templates passam a ser exclusivos de quem os criou, com opção de compartilhar com o setor.
--  - compartilhado = false (padrão para os NOVOS): só o dono vê e usa. true: todo o setor vê e usa, mas só o dono edita/exclui.
--  - Antes desta migration todo template era do setor inteiro; os que já existem continuam compartilhados, para nada sumir de
--    quem já usa. Template sem dono (criado_por nulo: dono removido) também fica visível ao setor.
--  - O nome passa a ser único por DONO (e não por setor): duas pessoas podem ter um "Oferta" cada, sem que uma descubra o
--    nome do template privado da outra por causa de um erro de duplicidade.
alter table templates add column compartilhado boolean not null default false;
update templates set compartilhado = true;

drop index templates_nome_unico;
create unique index templates_nome_unico on templates (account_id, coalesce(criado_por, '00000000-0000-0000-0000-000000000000'::uuid), lower(nome));
