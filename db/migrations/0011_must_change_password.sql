-- 0011_must_change_password: senha definida pelo ADMIN (ao criar o usuário, ao editar ou ao gerar uma senha temporária) vale só
-- até o primeiro acesso: o usuário é obrigado a trocá-la por uma que só ele conhece. Quem já existe não é afetado (padrão false).
alter table users add column must_change_password boolean not null default false;
