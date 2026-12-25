-- A base passou do Supabase para o servidor próprio.
--
-- A tarefa horária da Secretária deixou de ser chamada pela base (pg_cron e
-- pg_net): é o Coolify que a corre dentro da aplicação de gestão
-- (scripts/tarefas.mjs), com um pedido assinado pela chave da aplicação. A
-- chave antiga e a função que a conferia já não servem para nada.
begin;

drop function if exists public.secretaria_chave_valida(text);
drop table if exists public.secretaria_chave;

commit;
