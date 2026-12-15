-- =========================================================================
-- AURA PARFUM — Kit I7 : contrôle des protections (migrations 12 à 15)
--
-- À exécuter dans le SQL Editor du PROJET DE TEST seulement (après
-- preparer.sql : le marqueur aura_test est exigé). RIEN N'EST CONSERVÉ :
-- tout le travail se fait dans un bloc annulé à la fin par une exception
-- interne ; seules les lignes de résultat sont renvoyées. Aucune donnée
-- réelle n'est lue ni modifiée durablement ; données fictives uniquement.
--
-- Contrôles : présence des migrations 12 à 14, seuils 3 / 15 / 50,
-- quota par téléphone, quota par IP vérifiée, doublon, plafond global
-- (avec une commande ordinaire acceptée pendant la saturation), purge des
-- empreintes (7 jours, réservation active protégée, relance sans effet),
-- droits par colonne de orders (authenticated, anon) ; migration 15 :
-- type de réponse des fonctions admin_* (14 champs), droits EXECUTE des
-- fonctions publiques et internes, réponse réelle d'admin_set_delivery_fee
-- sur une commande fictive « sur devis » et refus de la fonction interne,
-- sous l'identité d'un administrateur actif en aal2 (rôle authenticated).
-- Hypothèse à confirmer sur la plateforme : l'utilisateur du SQL Editor
-- (postgres) peut prendre les rôles authenticated et anon (« set local role »).
-- Chaque ligne : « OK », « ÉCHEC » ou « NON TESTÉ » + détail.
-- =========================================================================

create or replace function pg_temp.aura_controle_protection()
returns table (ordre int, controle text, resultat text, detail text)
language plpgsql
as $f$
declare
  res   jsonb := '[]'::jsonb;
  n     int;
  k     text;
  v_sku text;
  v_ids uuid[];
  r     jsonb;
  v_adm uuid;
  v_14  constant text := 'cancel_reason,cancelled_at,confirmed_at,created_at,delivery_fee_xof,id,is_availability_request,'
                         'order_number,payment_status,status,stock_state,subtotal_xof,total_xof,updated_at';
  -- Ajoute une ligne de résultat (les variables survivent à l'annulation finale).
begin
  if to_regnamespace('aura_test') is null then
    return query select 0, 'marqueur du projet de test (schéma aura_test, posé par preparer.sql)'::text, 'REFUS'::text,
                        'exécuter d''abord preparer.sql sur le PROJET DE TEST ; rien n''a été fait'::text;
    return;
  end if;

  begin                                                   -- bloc annulé à la fin
    -- 1. Migrations présentes
    res := res || jsonb_build_object('o', 1, 'c', 'migrations 12 à 14 présentes (réglages, contrôle des demandes, purge, colonne générée, index)',
      'ok', to_regprocedure('public._request_guard(text[])') is not null
        and to_regprocedure('public._purge_source_keys(integer)') is not null
        and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'is_availability_request')
        and to_regclass('public.orders_source_keys_age_idx') is not null and to_regclass('public.orders_requests_idx') is not null
        and to_regclass('public.data_retention_log_customer_idx') is not null, 'd', '');
    res := res || jsonb_build_object('o', 2, 'c', 'seuils : 3 demandes / téléphone, 15 / IP vérifiée, 50 au total (24 h)',
      'ok', (select (requests_per_day_phone, requests_per_day_source, requests_pending_max) = (3, 15, 50) from public.order_protection_settings),
      'd', (select requests_per_day_phone || ' / ' || requests_per_day_source || ' / ' || requests_pending_max from public.order_protection_settings));

    -- Format suivi bien approvisionné (préparé par preparer.sql) ; plafonds de stock tenu neutralisés pour ce bloc.
    v_sku := 'LATTAFA-ASAD-100';
    update public.order_protection_settings set requests_pending_max = 100000, hold_max_units_unconfirmed = 100000;

    -- 3. Quota par téléphone
    k := 'tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex');
    n := 0;
    for i in 7..10 loop
      begin
        perform public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', i)),
          '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
          'wave', 'TEST I7 — contrôle (annulé)', null, array[k]);
        n := n + 1;
      exception when others then
        if sqlerrm <> 'AURA:trop_de_demandes' then raise; end if;
      end;
    end loop;
    res := res || jsonb_build_object('o', 3, 'c', 'quota par téléphone : 3 demandes acceptées, la 4e refusée', 'ok', n = 3, 'd', n || ' acceptée(s)');

    -- 4. Doublon (même téléphone, même panier, encore à vérifier)
    k := 'tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex');
    perform public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 7)),
      '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
      'wave', 'TEST I7 — contrôle (annulé)', null, array[k]);
    begin
      perform public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 7)),
        '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
        'wave', 'TEST I7 — contrôle (annulé)', null, array[k]);
      res := res || jsonb_build_object('o', 4, 'c', 'doublon refusé (demande_en_double)', 'ok', false, 'd', 'accepté');
    exception when others then
      res := res || jsonb_build_object('o', 4, 'c', 'doublon refusé (demande_en_double)', 'ok', sqlerrm = 'AURA:demande_en_double', 'd', sqlerrm);
    end;

    -- 5. Quota par IP vérifiée (réglé à 2 dans ce bloc)
    update public.order_protection_settings set requests_per_day_source = 2;
    k := 'ip:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex');
    n := 0;
    for i in 1..3 loop
      begin
        perform public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 7)),
          '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
          'wave', 'TEST I7 — contrôle (annulé)', null,
          array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex'), k]);
        n := n + 1;
      exception when others then
        if sqlerrm <> 'AURA:trop_de_demandes' then raise; end if;
      end;
    end loop;
    res := res || jsonb_build_object('o', 5, 'c', 'quota par IP vérifiée (3 téléphones, quota 2) : 2 acceptées, la 3e refusée', 'ok', n = 2, 'd', n || ' acceptée(s)');

    -- 6. Plafond global (réglé à « en attente + 1 » dans ce bloc)
    update public.order_protection_settings set requests_pending_max =
      (select count(*)::int + 1 from public.orders where status = 'a_verifier' and created_at > now() - interval '24 hours');
    n := 0;
    for i in 1..3 loop
      begin
        perform public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 7)),
          '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
          'wave', 'TEST I7 — contrôle (annulé)', null,
          array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex')]);
        n := n + 1;
      exception when others then
        if sqlerrm <> 'AURA:demandes_saturees' then raise; end if;
      end;
    end loop;
    r := public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 1)),
      '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
      'wave', 'TEST I7 — contrôle (annulé)', null, array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex')]);
    res := res || jsonb_build_object('o', 6, 'c', 'plafond global : 1 place, 1 demande acceptée, 2 refusées ; commande ordinaire acceptée et réservée',
      'ok', n = 1 and r ->> 'status' = 'en_attente' and r ->> 'reservation_expires_at' is not null, 'd', n || ' acceptée(s), ordinaire : ' || (r ->> 'status'));

    -- 7. Purge des empreintes
    select array_agg((x ->> 'order_id')::uuid) into v_ids from (
      select public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', 'XERJOFF-NAXOS-100', 'qty', 1)),
        '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
        'wave', 'TEST I7 — contrôle (annulé)', null,
        array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex')]) x
        from generate_series(1, 3)) t;
    r := public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', v_sku, 'qty', 1)),
      '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 1"}',
      'wave', 'TEST I7 — contrôle (annulé)', null, array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex')]);
    update public.orders set created_at = now() - interval '8 days' where id = any(v_ids) or id = (r ->> 'order_id')::uuid;
    loop exit when public._purge_source_keys(1000) = 0; end loop;
    res := res || jsonb_build_object('o', 7, 'c', 'purge : empreintes de plus de 7 jours effacées ; réservation non confirmée active : conservées ; relance sans effet',
      'ok', not exists (select 1 from public.orders where id = any(v_ids) and source_keys is not null)
        and (select source_keys is not null from public.orders where id = (r ->> 'order_id')::uuid)
        and public._purge_source_keys(200) = 0,
      'd', '');

    -- 8. Droits par colonne (comme PostgREST : rôle du site)
    perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000000"}', true);
    set local role authenticated;
    begin
      execute 'select source_keys from public.orders limit 0';
      n := 0;
    exception when insufficient_privilege then n := 1;
    end;
    begin
      execute 'select order_number, status, total_xof from public.orders limit 0';
      n := n + 10;
    exception when insufficient_privilege then null;
    end;
    reset role;
    res := res || jsonb_build_object('o', 8, 'c', 'authenticated : colonne interne refusée, colonnes du site lisibles', 'ok', n = 11, 'd', '');
    set local role anon;
    begin
      execute 'select order_number from public.orders limit 0';
      n := 0;
    exception when insufficient_privilege then n := 1;
    end;
    reset role;
    res := res || jsonb_build_object('o', 9, 'c', 'anon : commandes illisibles', 'ok', n = 1, 'd', '');

    -- 10. Migration 15 : type de réponse des fonctions admin_*
    select string_agg(a.attname, ',' order by a.attname collate "C") into k from pg_attribute a
     where a.attrelid = (select t.typrelid from pg_type t where t.oid = to_regtype('public.admin_order_result'))
       and a.attnum > 0 and not a.attisdropped;
    res := res || jsonb_build_object('o', 10, 'c', 'migration 15 : les 3 fonctions admin_* sur une commande renvoient admin_order_result (14 champs) ; aucune fonction admin_* ne renvoie une ligne de orders',
      'ok', coalesce(k = v_14, false)
        and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('admin_set_order_status', 'admin_set_delivery_fee', 'admin_accept_availability_request')
              and p.prorettype = to_regtype('public.admin_order_result')) = 3
        and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname like 'admin\_%' and p.prorettype = 'public.orders'::regtype),
      'd', coalesce((select string_agg(p.proname || ' → ' || format_type(p.prorettype, null), ', ' order by p.proname) from pg_proc p
              where p.pronamespace = 'public'::regnamespace
                and p.proname in ('admin_set_order_status', 'admin_set_delivery_fee', 'admin_accept_availability_request')), 'fonctions absentes'));

    -- 11. Migration 15 : droits EXECUTE (publiques : authenticated seulement ; internes : aucun rôle du site)
    select string_agg(x.f || ' : ' || x.pb, ' ; ') into k from (
      select v.f, case
          when to_regprocedure(v.f) is null then 'absente'
          when has_function_privilege('anon', to_regprocedure(v.f), 'EXECUTE') then 'exécutable par anon'
          when has_function_privilege('authenticated', to_regprocedure(v.f), 'EXECUTE') and not v.pub then 'exécutable par authenticated'
          when not has_function_privilege('authenticated', to_regprocedure(v.f), 'EXECUTE') and v.pub then 'refusée à authenticated'
          when not coalesce((select 'search_path=""' = any(p.proconfig) and (p.prosecdef or not v.def)
                               from pg_proc p where p.oid = to_regprocedure(v.f)), false) then 'SECURITY DEFINER ou search_path vide manquant'
        end pb
        from (values ('public.admin_set_order_status(uuid,public.order_status,text)', true, true),
                     ('public.admin_set_delivery_fee(uuid,integer)', true, true),
                     ('public.admin_accept_availability_request(uuid,text)', true, true),
                     ('public._admin_set_order_status(uuid,public.order_status,text)', false, true),
                     ('public._admin_set_delivery_fee(uuid,integer)', false, true),
                     ('public._admin_accept_availability_request(uuid,text)', false, true),
                     ('public._admin_order_result(public.orders)', false, false)) v(f, pub, def)) x
     where x.pb is not null;
    res := res || jsonb_build_object('o', 11, 'c', 'migration 15 : droits EXECUTE (3 fonctions publiques : authenticated seulement ; 4 fonctions internes : ni anon ni authenticated)',
      'ok', k is null, 'd', coalesce(k, ''));

    -- 12. Migration 15 : réponse réelle et refus de la fonction interne, en administrateur actif aal2
    select a.user_id into v_adm from public.admin_users a where a.is_active and a.role <= 'vente' order by a.created_at limit 1;
    if v_adm is null then
      res := res || jsonb_build_object('o', 12, 'c', 'migration 15 : réponse de 14 champs, fonction interne refusée à un administrateur aal2',
        'ok', null, 'd', 'aucun administrateur actif : créer le compte administrateur de test');
    else
      begin
        r := public.create_order_checked(gen_random_uuid(), jsonb_build_array(jsonb_build_object('sku', 'XERJOFF-NAXOS-100', 'qty', 1)),
          '{"full_name":"Client Test Controle","phone":"770000000","email":""}', '{"city":"Autre pays de la CEDEAO","district":"Quartier test","address":"Adresse de test 1"}',
          'wave', 'TEST I7 — contrôle (annulé)', null, array['tel:' || encode(sha256(convert_to('controle|' || gen_random_uuid(), 'UTF8')), 'hex')]);
        perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_adm, 'aal', 'aal2')::text, true);
        set local role authenticated;
        select string_agg(x, ',' order by x collate "C") into k
          from jsonb_object_keys(to_jsonb(public.admin_set_delivery_fee((r ->> 'order_id')::uuid, 5000))) x;
        begin
          perform public._admin_set_order_status((r ->> 'order_id')::uuid, 'annulee', 'TEST I7 — contrôle');
          n := 0;
        exception when insufficient_privilege then n := 1;
        end;
        reset role;
        res := res || jsonb_build_object('o', 12, 'c', 'migration 15 : réponse de 14 champs, fonction interne refusée à un administrateur aal2',
          'ok', coalesce(k = v_14, false) and n = 1,
          'd', case when coalesce(k = v_14, false) then '14 champs' else 'champs : ' || coalesce(k, 'aucun') end
               || case when n = 1 then '' else ' ; _admin_set_order_status ACCEPTÉE' end);
      exception when others then
        reset role;
        res := res || jsonb_build_object('o', 12, 'c', 'migration 15 : réponse de 14 champs, fonction interne refusée à un administrateur aal2',
          'ok', false, 'd', sqlstate || ' ' || sqlerrm);
      end;
    end if;

    raise exception using errcode = 'P0001', message = 'AURA_CONTROLE_ANNULER';
  exception when others then
    reset role;
    if sqlerrm <> 'AURA_CONTROLE_ANNULER' then
      res := res || jsonb_build_object('o', 99, 'c', 'contrôle interrompu (tout est annulé)', 'ok', false, 'd', sqlstate || ' ' || sqlerrm);
    end if;
  end;

  return query
    select (x ->> 'o')::int, x ->> 'c',
           case when x ->> 'ok' is null then 'NON TESTÉ' when (x ->> 'ok')::boolean then 'OK' else 'ÉCHEC' end, coalesce(x ->> 'd', '')
      from jsonb_array_elements(res) x order by 1;
end;
$f$;

select * from pg_temp.aura_controle_protection();
