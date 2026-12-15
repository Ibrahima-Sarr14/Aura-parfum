-- =========================================================================
-- Imitation minimale de Supabase pour tester les migrations SANS Supabase
-- (PostgreSQL seul, ou PGlite). NE JAMAIS exécuter sur un vrai projet
-- Supabase : ces objets y existent déjà.
--
-- Reproduit ce dont les migrations dépendent :
--   · rôles anon, authenticated, service_role (service_role contourne la RLS) ;
--   · schéma auth, table auth.users, fonctions auth.uid() et auth.jwt() (lisent le jeton JWT
--     simulé dans request.jwt.claims, comme PostgREST) ;
--   · droits par défaut de Supabase : TOUT nouvel objet du schéma public est
--     accordé à anon et authenticated. C'est ce qui rend indispensable la
--     migration de sécurité (20261214130600_securite.sql).
-- =========================================================================
-- Les rôles appartiennent à l'instance : on ne les crée qu'une fois.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end
$$;

create schema auth;
create table auth.users (
  id    uuid primary key,
  email text unique
);
create function auth.uid() returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

-- auth.jwt() : revendications du jeton (même lecture que Supabase), dont « aal ».
create function auth.jwt() returns jsonb
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
