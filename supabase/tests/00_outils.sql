-- =========================================================================
-- Outils de test (schéma « tests ») et utilisateurs FICTIFS.
-- À exécuter après les migrations, avant le catalogue (seed.sql).
-- Ne pas exécuter sur une base de production.
-- =========================================================================
create schema tests;

create table tests.results (
  id     serial primary key,
  file   text,
  label  text not null,
  ok     boolean not null,
  detail text
);

create table tests.catalogue_snapshot (sku text primary key, variant_id uuid not null, history_rows integer not null);

-- Enregistre un résultat (quel que soit le rôle simulé).
create function tests.record(p_label text, p_ok boolean, p_detail text default null)
returns void language sql security definer set search_path = '' as $$
  insert into tests.results (file, label, ok, detail)
  values (current_setting('tests.file', true), p_label, coalesce(p_ok, false), p_detail)
$$;

create function tests.ok(p_label text, p_cond boolean, p_detail text default null)
returns void language plpgsql as $$
begin
  perform tests.record(p_label, coalesce(p_cond, false), p_detail);
end;
$$;

-- La requête doit échouer ; p_attendu : code SQLSTATE ou motif LIKE du message.
create function tests.throws(p_label text, p_sql text, p_attendu text default null)
returns void language plpgsql as $$
declare
  v_msg text; v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
    perform tests.record(p_label, p_attendu is null or v_state = p_attendu or v_msg like p_attendu,
                         v_state || ' ' || v_msg);
    return;
  end;
  perform tests.record(p_label, false, 'aucune erreur alors qu''une erreur était attendue');
end;
$$;

-- La requête doit réussir (ses effets sont conservés).
create function tests.lives(p_label text, p_sql text)
returns void language plpgsql as $$
declare
  v_msg text; v_state text;
begin
  execute p_sql;
  perform tests.record(p_label, true);
exception when others then
  get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
  perform tests.record(p_label, false, v_state || ' ' || v_msg);
end;
$$;

-- Simule le jeton d'un visiteur (null) ou d'un utilisateur connecté.
-- p_aal : niveau d'authentification du jeton (null = revendication absente,
-- comme un jeton aal1). Les administrateurs ont besoin d'aal2 (migration 11).
create function tests.login(p_user uuid, p_aal text default null)
returns void language sql as $$
  select set_config('request.jwt.claims',
    case when p_user is null then '{"role":"anon"}'
         else (jsonb_build_object('sub', p_user, 'role', 'authenticated')
               || case when p_aal is null then '{}'::jsonb else jsonb_build_object('aal', p_aal) end)::text end, false)
$$;

-- Administrateur ayant validé sa double authentification (jeton aal2).
create function tests.login_admin(p_user uuid)
returns void language sql as $$ select tests.login(p_user, 'aal2') $$;

-- Photographie du catalogue après le premier import (contrôle d'idempotence).
create function tests.snapshot_catalogue()
returns void language sql security definer set search_path = '' as $$
  insert into tests.catalogue_snapshot (sku, variant_id, history_rows)
  select v.sku, v.id, (select count(*) from public.variant_price_history h where h.variant_id = v.id)
    from public.product_variants v
$$;

-- Clé d'idempotence déterministe à partir d'un libellé de test.
create function tests.cle(p text) returns uuid language sql immutable as $$ select md5(p)::uuid $$;

-- Commande fictive (exécutée avec le rôle courant : service_role dans les tests).
create function tests.commande(
  p_cle text, p_items jsonb, p_ville text default 'Dakar', p_paiement text default 'wave',
  p_user uuid default null, p_tel text default '77 000 00 00', p_adresse text default 'Adresse de test 12')
returns jsonb language sql as $$
  select public.place_order(
    tests.cle(p_cle), p_items,
    jsonb_build_object('full_name', 'Client Test', 'phone', p_tel, 'email', 'client@exemple.test'),
    jsonb_build_object('city', p_ville, 'district', 'Quartier test', 'address', p_adresse),
    p_paiement, 'TEST — commande fictive', p_user)
$$;

grant usage on schema tests to anon, authenticated, service_role;
grant execute on all functions in schema tests to anon, authenticated, service_role;
revoke all on tests.results, tests.catalogue_snapshot from anon, authenticated, service_role;

-- Utilisateurs fictifs (domaine réservé .test)
insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-00000000000a', 'cliente.a@exemple.test'),
  ('b0000000-0000-4000-8000-00000000000b', 'client.b@exemple.test'),
  ('c0000000-0000-4000-8000-00000000000c', 'vendeur@exemple.test'),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion@exemple.test'),
  ('e0000000-0000-4000-8000-00000000000e', 'ancien.admin@exemple.test');
