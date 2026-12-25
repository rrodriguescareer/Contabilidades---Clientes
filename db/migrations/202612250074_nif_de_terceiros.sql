-- Saber um NIF não prova que ele é de quem o escreve.
--
-- As funções que apagam a conta anterior, ou tiram uma pessoa de outro
-- agregado, só pediam sessão iniciada e o número. O portal já não as chama;
-- aqui fecham-se também na base. Ficam só para o dono da base, que as corre
-- depois de o contabilista confirmar a identidade.
--
-- E o alerta de NIF repetido nunca chegava ao gabinete no primeiro registo: um
-- alerta exigia uma conta, e quem se está a registar ainda não a tem. Passa a
-- poder ficar ligado ao utilizador.
begin;

revoke all on function public.apagar_conta_do_nif(text, text) from public, anon, authenticated, service_role;
revoke all on function public.preparar_migracao_do_agregado(text) from public, anon, authenticated, service_role;
revoke all on function public.concluir_migracao_do_agregado(text, text, jsonb) from public, anon, authenticated, service_role;

alter table public.task_alerts alter column account_id drop not null;
alter table public.task_alerts add column user_id uuid references public.profiles(id) on delete cascade;
alter table public.task_alerts add constraint task_alerts_de_alguem check (account_id is not null or user_id is not null);
create unique index task_alerts_um_por_utilizador on public.task_alerts(user_id, kind)
  where resolved_at is null and user_id is not null;

create or replace function public.alertar_conflito_de_nif(contribuinte text, tipo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare conta uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if tipo is null or tipo not in ('conta', 'agregado') then
    raise exception 'Tipo de conflito desconhecido.' using errcode = '22023';
  end if;
  select account_id into conta from public.account_access
   where user_id = auth.uid() order by role limit 1;

  -- Um alerta por conta (ou utilizador) e por tipo: repetir a tentativa não
  -- enche a fila.
  if conta is null then
    insert into public.task_alerts(user_id, kind) values (auth.uid(), 'nif_' || tipo)
    on conflict do nothing;
    return;
  end if;
  if exists(select 1 from public.task_alerts
             where account_id = conta and kind = 'nif_' || tipo and resolved_at is null) then
    return;
  end if;
  insert into public.task_alerts(account_id, kind) values (conta, 'nif_' || tipo);
end $$;

do $x$
declare d text; antes text;
begin
  -- A consola: sem conta, mostra-se o email de quem se está a registar.
  d := pg_get_functiondef('public.espaco_gabinete(text,uuid)'::regprocedure); antes := d;
  d := replace(d, '''pessoa'', p.full_name, ''cliente'', a.name, ''conta'', t.account_id,',
                  '''pessoa'', p.full_name, ''cliente'', coalesce(a.name, u.email), ''conta'', t.account_id,');
  if d = antes then raise exception 'espaco_gabinete: nome do alerta não encontrado'; end if;
  antes := d;
  d := replace(d, 'from public.task_alerts t
        join public.client_accounts a on a.id = t.account_id',
                  'from public.task_alerts t
        left join public.client_accounts a on a.id = t.account_id
        left join public.profiles u on u.id = t.user_id');
  if d = antes then raise exception 'espaco_gabinete: lista de alertas não encontrada'; end if;
  execute d;
end $x$;

commit;
