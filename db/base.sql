-- O que o Supabase dava e esta base passa a ter por si: os papéis, as contas e
-- o armazém de ficheiros. As migrações (db/migrations) assentam aqui em cima
-- sem alterações: continuam a falar de auth.uid(), auth.users e
-- storage.objects, e as regras de acesso por linha são as mesmas.
--
-- Corre uma só vez, antes da primeira migração, com o dono da base.
begin;

-- ------------------------------------------------------------ papéis
-- Ninguém entra diretamente com estes papéis. A aplicação entra com rr_app
-- (criado por scripts/migrar.mjs, com a palavra-passe da DATABASE_URL) e veste,
-- em cada pedido, o papel de quem o faz: sem sessão, com sessão ou servidor.
do $papeis$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $papeis$;

revoke all on schema public from public;
grant usage on schema public to anon, authenticated, service_role;
-- As mesmas permissões por omissão que as migrações esperam encontrar: cada
-- uma retira o que não deve ficar.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- ------------------------------------------------------------ contas
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  invited_at timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index users_email on auth.users (lower(email)) where deleted_at is null;

-- Sessões: no browser fica um código aleatório, aqui só o seu SHA-256.
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  aal text not null default 'aal1' check (aal in ('aal1', 'aal2')),
  created_at timestamptz not null default now(),
  refreshed_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user on auth.sessions (user_id);
create index sessions_expires on auth.sessions (expires_at);

-- As ligações enviadas por email (confirmar, recuperar, convidar, mudar de
-- email). Também só o SHA-256, e cada uma serve uma vez.
create table auth.one_time_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('signup', 'recovery', 'invite', 'email_change')),
  new_email text,
  -- No registo: a palavra-passe de quem o pediu, aplicada só por esta ligação.
  encrypted_password text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index one_time_tokens_user on auth.one_time_tokens (user_id, type, created_at desc);

-- A autenticação de dois fatores. O segredo fica cifrado com a chave da
-- aplicação; last_step impede que o mesmo código sirva duas vezes.
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  factor_type text not null default 'totp' check (factor_type = 'totp'),
  status text not null default 'unverified' check (status in ('unverified', 'verified')),
  friendly_name text,
  secret text not null,
  last_step bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mfa_factors_user on auth.mfa_factors (user_id);

-- Tentativas falhadas, para travar quem anda a adivinhar.
create table auth.failed_attempts (
  key text not null,
  at timestamptz not null default now()
);
create index failed_attempts_key on auth.failed_attempts (key, at);

create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
revoke all on function auth.uid() from public;
grant execute on function auth.uid() to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema auth to service_role;

-- ------------------------------------------------------------ ficheiros
-- Os ficheiros vivem na base: uma só cópia de segurança leva tudo. As regras
-- de acesso estão em storage.objects; o conteúdo está à parte, fora do
-- alcance das sessões, e só o servidor o lê depois de a regra deixar.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;

create table storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null check (length(name) between 1 and 1024),
  owner uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, name)
);
create table storage.contents (
  object_id uuid primary key references storage.objects(id) on delete cascade,
  bytes bytea not null
);
-- PDF e WebP já vêm comprimidos: comprimir outra vez só gastava tempo.
alter table storage.contents alter column bytes set storage external;

alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
alter table storage.contents enable row level security;
grant select, insert, delete on storage.objects to authenticated;
grant select on storage.buckets to authenticated;
grant select, insert, update, delete on all tables in schema storage to service_role;

commit;
