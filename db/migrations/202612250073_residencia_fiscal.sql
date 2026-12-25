-- Terminar o registo falhava sempre a meio.
--
-- O parâmetro rep_email tem o mesmo nome de uma coluna de profiles e a função
-- parava com «column reference is ambiguous». Os dados pessoais já estavam
-- guardados, mas a residência fiscal e a senha das Finanças perdiam-se, e a
-- pessoa voltava ao mesmo ecrã sem explicação. Num nome repetido, vale o
-- parâmetro.
begin;

create or replace function public.guardar_residencia_fiscal(
  residencia text,
  rep_nome text default null,
  rep_contribuinte text default null,
  rep_email text default null,
  rep_telefone text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
begin
  if auth.uid() is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if residencia is null or residencia not in ('continente','acores','madeira','ue','fora_ue') then
    raise exception 'Indique a residencia fiscal.';
  end if;
  if residencia = 'fora_ue'
     and (nullif(trim(coalesce(rep_nome,'')),'') is null
          or nullif(trim(coalesce(rep_contribuinte,'')),'') is null
          or (nullif(trim(coalesce(rep_email,'')),'') is null
              and nullif(trim(coalesce(rep_telefone,'')),'') is null)) then
    raise exception 'Fora da UE e obrigatorio indicar o representante fiscal e um contacto.';
  end if;

  update public.profiles
     set tax_residence = residencia,
         rep_name = case when residencia = 'fora_ue' then nullif(trim(rep_nome),'') end,
         rep_nif = case when residencia = 'fora_ue' then nullif(trim(rep_contribuinte),'') end,
         rep_email = case when residencia = 'fora_ue' then nullif(trim(rep_email),'') end,
         rep_phone = case when residencia = 'fora_ue' then nullif(trim(rep_telefone),'') end
   where id = auth.uid();
end $$;

commit;
