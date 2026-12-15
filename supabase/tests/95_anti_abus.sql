-- Anti-abus des demandes de disponibilité (migration 12) : plafond global,
-- quotas, conservation limitée des empreintes, réglages et droits.
-- Dernier fichier : il vieillit des commandes et modifie des réglages (rétablis).
-- Tests séquentiels (une connexion PGlite) : la concurrence réelle n'est
-- vérifiée ici que par la structure (verrou, « skip locked »).
reset role;
select set_config('tests.file', '95_anti_abus', false);
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true)
on conflict (user_id) do nothing;

-- ======================= C. Réglages par défaut et droits =======================
select tests.ok('C. défauts : 3 demandes / téléphone, 15 / IP vérifiée, 50 au total, sur 24 h',
  (select (requests_per_day_phone, requests_per_day_source, requests_pending_max) = (3, 15, 50)
     from public.order_protection_settings));
select tests.ok('C. défauts déclarés dans le schéma (colonnes) : 3, 15, 50',
  (select array_agg(column_default order by column_name)::text from information_schema.columns
    where table_schema = 'public' and table_name = 'order_protection_settings'
      and column_name in ('requests_pending_max', 'requests_per_day_phone', 'requests_per_day_source')) = '{50,3,15}');
select tests.ok('C. anon : aucun droit ; authenticated : lecture seule (filtrée par RLS), jamais ajout, modification ni suppression',
  not has_table_privilege('anon', 'public.order_protection_settings', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('authenticated', 'public.order_protection_settings', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_column_privilege('authenticated', 'public.order_protection_settings', 'requests_pending_max', 'UPDATE')
  and not has_column_privilege('anon', 'public.order_protection_settings', 'requests_per_day_phone', 'UPDATE'));
select tests.ok('C. aucune fonction publique ne modifie les réglages (seul le propriétaire, par l''éditeur SQL)',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prosrc ~* 'update\s+public\.order_protection_settings'));
select tests.ok('C. contrôles internes réservés au serveur : _request_guard et _purge_source_keys non exécutables par anon / authenticated',
  not has_function_privilege('anon', 'public._request_guard(text[])', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._request_guard(text[])', 'EXECUTE')
  and not has_function_privilege('anon', 'public._purge_source_keys(integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._purge_source_keys(integer)', 'EXECUTE'));
select tests.login('f0000000-0000-4000-8000-0000000000f5', 'aal2');
set role authenticated;
select tests.ok('C. client connecté (non administrateur) : ne voit pas les réglages', (select count(*) from public.order_protection_settings) = 0);
reset role;
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal2');
set role authenticated;
select tests.ok('C. administrateur « vente » (aal2) : ne voit pas les réglages (réservés à « gestion »)', (select count(*) from public.order_protection_settings) = 0);
reset role;
select tests.login('d0000000-0000-4000-8000-00000000000d', 'aal2');
set role authenticated;
select tests.throws('C. administrateur gestion (aal2) : modification directe des seuils refusée',
  $$update public.order_protection_settings set requests_pending_max = 100000$$, '42501');
reset role;
select tests.login(null);
set role anon;
select tests.throws('C. visiteur : modification des seuils refusée',
  $$update public.order_protection_settings set requests_per_day_phone = 100$$, '42501');
reset role;
select tests.throws('C. seuil hors bornes refusé (0 demande par téléphone)',
  $$update public.order_protection_settings set requests_per_day_phone = 0$$, '23514');
select tests.ok('C. seuils inchangés après les tentatives',
  (select (requests_per_day_phone, requests_per_day_source, requests_pending_max) = (3, 15, 50)
     from public.order_protection_settings));

-- ======================= Préparation =======================
select set_config('t.a1', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 3), false);
select set_config('t.a2', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 4), false);
select set_config('t.libre', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                                where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 5), false);
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.a1')), 'reception', 300, 'Test anti-abus', null);
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.a2')), 'reception', 300, 'Test anti-abus', null);
reset role;

-- Commande par le point d'entrée serveur ; empreintes fictives (sha256 d'un libellé).
create function tests.aa(p_cle text, p_tel text, p_ip text, p_sku text, p_qty integer)
returns jsonb language sql as $$
  select public.create_order_checked(tests.cle('aa-' || p_cle),
    jsonb_build_array(jsonb_build_object('sku', current_setting(p_sku), 'qty', p_qty)),
    jsonb_build_object('full_name', 'Client Test', 'phone', p_tel, 'email', ''),
    jsonb_build_object('city', 'Dakar', 'district', 'Quartier test', 'address', 'Adresse de test 95'),
    'wave', 'TEST — anti-abus fictif', null,
    array['tel:' || encode(sha256(convert_to('aa|' || p_tel, 'UTF8')), 'hex')]
      || case when p_ip is null then '{}'::text[] else array['ip:' || encode(sha256(convert_to('aa|' || p_ip, 'UTF8')), 'hex')] end)
$$;
create function tests.aa_id(p_res text) returns uuid language sql as $$ select (current_setting(p_res)::jsonb ->> 'order_id')::uuid $$;
create function tests.aa_en_attente() returns integer language sql security definer set search_path = '' as $$
  select count(*)::int from public.orders where status = 'a_verifier' and created_at > now() - interval '24 hours' $$;
create function tests.aa_annuler(p_id uuid) returns void language sql as $$
  select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
  set local role authenticated;
  select public.admin_set_order_status(p_id, 'annulee', 'Test anti-abus');
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ======================= A. Plafond global =======================
select tests.ok('A. le plafond global ne compte que les demandes encore « à vérifier » créées sur 24 h glissantes (index status, created_at)',
  (select prosrc from pg_proc where proname = '_request_guard') like '%o.status = ''a_verifier'' and o.created_at > v_since%'
  and (select prosrc from pg_proc where proname = '_request_guard') like '%now() - interval ''24 hours''%'
  and (select prosrc from pg_proc where proname = '_request_guard') not like '%date_trunc%');
select tests.ok('A. concurrence : le contrôle s''exécute après le verrou de transaction « aura:stock_hold » (envois simultanés comptés en série)',
  position('aura:stock_hold' in (select prosrc from pg_proc where proname = '_place_order'))
  between 1 and position('_request_guard' in (select prosrc from pg_proc where proname = '_place_order')));
select tests.ok('A. une demande ne peut naître que de _place_order : aucune transition vers « à vérifier »',
  not exists (select 1 from unnest(enum_range(null::public.order_status)) f, unnest(enum_range(null::public.order_status)) t
               where t = 'a_verifier' and (public.order_transition_allowed(f, t, false) or public.order_transition_allowed(f, t, true))));

select set_config('t.base', tests.aa_en_attente()::text, false);
update public.order_protection_settings set requests_pending_max = current_setting('t.base')::int + 2;
select tests.login(null);
set role service_role;
select set_config('t.g1', tests.aa('g1', '77 951 00 01', null, 't.a1', 7)::text, false);
select set_config('t.g2', tests.aa('g2', '77 951 00 02', null, 't.a1', 7)::text, false);
select tests.ok('A. sous le plafond : 2 demandes de 2 clients acceptées',
  current_setting('t.g1')::jsonb ->> 'status' = 'a_verifier' and current_setting('t.g2')::jsonb ->> 'status' = 'a_verifier');
select tests.throws('A. plafond atteint : nouvelle demande (autre client) refusée',
  $$select tests.aa('g3', '77 951 00 03', null, 't.a1', 7)$$, 'AURA:demandes_saturees');
select set_config('t.g4', tests.aa('g4', '77 951 00 04', null, 't.a1', 2)::text, false);
select tests.ok('A. plafond atteint : commande ordinaire (2 unités) acceptée et réservée',
  current_setting('t.g4')::jsonb ->> 'status' = 'en_attente' and current_setting('t.g4')::jsonb ->> 'reservation_expires_at' is not null);
select set_config('t.g5', tests.aa('g5', '77 951 00 05', null, 't.libre', 9)::text, false);
select tests.ok('A. plafond atteint : commande d''un format non suivi (9 unités, aucune demande possible) acceptée',
  current_setting('t.g5')::jsonb ->> 'status' in ('en_attente', 'a_chiffrer'));
select set_config('t.g6', tests.aa('g1', '77 951 00 01', null, 't.a1', 7)::text, false);
select tests.ok('A. plafond atteint : nouvel essai réseau d''une demande déjà créée renvoie cette demande (replay, non compté)',
  (current_setting('t.g6')::jsonb ->> 'replay')::boolean and tests.aa_id('t.g6') = tests.aa_id('t.g1'));
reset role;
select tests.ok('A. refus : rien enregistré au-delà du plafond', tests.aa_en_attente() = current_setting('t.base')::int + 2);

-- Demandes traitées : règle documentée = seules les demandes encore « à vérifier » comptent.
select tests.aa_annuler(tests.aa_id('t.g1'));
reset role;
select tests.login(null);
set role service_role;
select tests.lives('A. une demande annulée ne compte plus : une nouvelle demande est acceptée',
  $$select tests.aa('g7', '77 951 00 07', null, 't.a1', 7)$$);
select tests.throws('A. … et le plafond s''applique de nouveau', $$select tests.aa('g8', '77 951 00 08', null, 't.a1', 7)$$, 'AURA:demandes_saturees');
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_accept_availability_request(tests.aa_id('t.g2'), 'Test anti-abus');
reset role;
select tests.ok('A. demande acceptée : devient une commande réservée', (select status from public.orders where id = tests.aa_id('t.g2')) = 'en_attente'
  and exists (select 1 from public.stock_reservations where order_id = tests.aa_id('t.g2') and status = 'active'));
select tests.login(null);
set role service_role;
select tests.lives('A. une demande acceptée ne compte plus : une nouvelle demande est acceptée',
  $$select tests.aa('g9', '77 951 00 09', null, 't.a1', 7)$$);
reset role;

-- Fenêtre glissante : pas de remise à zéro au changement de journée.
update public.orders set created_at = now() - interval '23 hours 59 minutes'
 where status = 'a_verifier' and created_at > now() - interval '24 hours';
select tests.login(null);
set role service_role;
select tests.throws('A. demandes d''il y a 23 h 59 (veille au calendrier possible) : toujours comptées, refus',
  $$select tests.aa('g10', '77 951 00 10', null, 't.a1', 7)$$, 'AURA:demandes_saturees');
reset role;
update public.orders set created_at = now() - interval '24 hours 1 minute'
 where status = 'a_verifier' and created_at > now() - interval '24 hours';
select tests.ok('A. 24 h 01 plus tard : plus aucune demande dans la fenêtre', tests.aa_en_attente() = 0);
select tests.login(null);
set role service_role;
select tests.lives('A. 24 h 01 plus tard : les demandes sont de nouveau acceptées, sans intervention',
  $$select tests.aa('g11', '77 951 00 11', null, 't.a1', 7)$$);
reset role;
update public.order_protection_settings set requests_pending_max = 50;

-- Quota par téléphone : toutes les demandes créées comptent, quel que soit leur sort (règle documentée).
select tests.login(null);
set role service_role;
select set_config('t.q1', tests.aa('q1', '77 952 00 01', null, 't.a2', 7)::text, false);
select tests.aa('q2', '77 952 00 01', null, 't.a2', 8);
select tests.aa('q3', '77 952 00 01', null, 't.a2', 9);
reset role;
select tests.aa_annuler(tests.aa_id('t.q1'));
reset role;
select tests.login(null);
set role service_role;
select tests.throws('A. quota par téléphone : une demande annulée reste comptée (3 sur 24 h), 4e refusée',
  $$select tests.aa('q4', '77 952 00 01', null, 't.a2', 10)$$, 'AURA:trop_de_demandes');
reset role;

-- ======================= B. Purge des empreintes =======================
select tests.ok('B. purge : verrous « skip locked » (deux commandes simultanées ne s''attendent pas) et lots bornés',
  (select prosrc from pg_proc where proname = '_purge_source_keys') like '%skip locked%'
  and (select prosrc from pg_proc where proname = '_purge_source_keys') like '%least(coalesce(p_limit, 200), 1000)%'
  and (select prosrc from pg_proc where proname = 'create_order_checked') like '%_purge_source_keys(200)%');

-- 450 commandes ordinaires (format non suivi) et 4 cas particuliers.
select tests.login(null);
set role service_role;
select count(tests.aa('lot-' || g, '76 5' || lpad(g::text, 6, '0'), null, 't.libre', 1)) from generate_series(1, 450) g;
select set_config('t.bR', tests.aa('bR', '77 953 00 01', null, 't.a2', 1)::text, false);  -- réservation non confirmée
select set_config('t.bC', tests.aa('bC', '77 953 00 02', null, 't.a2', 1)::text, false);  -- commande confirmée
select set_config('t.bV', tests.aa('bV', '77 953 00 03', null, 't.a2', 7)::text, false);  -- demande à vérifier
select set_config('t.bY', tests.aa('bY', '77 953 00 04', null, 't.a2', 7)::text, false);  -- demande récente
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_set_order_status(tests.aa_id('t.bC'), 'confirmee', 'Test anti-abus');
reset role;
update public.orders set created_at = now() - interval '8 days'
 where id in (tests.aa_id('t.bR'), tests.aa_id('t.bC'), tests.aa_id('t.bV'));
update public.orders o set created_at = now() - interval '8 days'
  from public.order_items i join public.product_variants v on v.id = i.variant_id
 where i.order_id = o.id and v.sku = current_setting('t.libre') and o.remarks = 'TEST — anti-abus fictif';
update public.orders set created_at = now() - interval '2 days' where id = tests.aa_id('t.bY');

select set_config('t.elig', (select count(*)::text from public.orders x
  where x.source_keys is not null and x.created_at < now() - interval '7 days'
    and not exists (select 1 from public.stock_reservations s where s.order_id = x.id and s.status = 'active' and s.expires_at is not null)), false);
select tests.ok('B. au moins 452 commandes anciennes à effacer (450 + confirmée + demande)', current_setting('t.elig')::int >= 452, current_setting('t.elig'));
-- Photographie de tout ce qui n'est pas une empreinte : la purge ne doit rien changer d'autre.
create function tests.aa_photo() returns text language sql security definer set search_path = '' as $$
  select md5(coalesce(string_agg(concat_ws('|', o.id, o.order_number, o.status, o.payment_status, o.customer_id, o.created_at,
           o.delivery_snapshot, o.remarks, o.stock_hold_skipped, o.total_xof), ',' order by o.id), ''))
         || '/' || (select count(*) from public.order_items) || '/' || (select count(*) from public.customers)
         || '/' || (select count(*) from public.stock_reservations) || '/' || (select count(*) from public.order_status_history)
    from public.orders o $$;
select set_config('t.photo', tests.aa_photo(), false);

select set_config('t.n1', public._purge_source_keys(200)::text, false);
select set_config('t.n2', public._purge_source_keys(200)::text, false);
select tests.ok('B. lots de 200 : 1er appel 200, 2e appel 200', current_setting('t.n1') = '200' and current_setting('t.n2') = '200',
  current_setting('t.n1') || ', ' || current_setting('t.n2'));
select tests.ok('B. les plus anciennes d''abord : il reste exactement le surplus',
  (select count(*) from public.orders x where x.source_keys is not null and x.created_at < now() - interval '7 days'
     and not exists (select 1 from public.stock_reservations s where s.order_id = x.id and s.status = 'active' and s.expires_at is not null))
  = current_setting('t.elig')::int - 400);
select set_config('t.n3', public._purge_source_keys(200)::text, false);
select tests.ok('B. 3e appel : le surplus', current_setting('t.n3')::int = current_setting('t.elig')::int - 400, current_setting('t.n3'));
select tests.ok('B. relance : rien à effacer, aucun effet', public._purge_source_keys(200) = 0 and public._purge_source_keys(1000) = 0);
select tests.ok('B. réservation non confirmée active (8 jours) : empreintes CONSERVÉES',
  (select source_keys from public.orders where id = tests.aa_id('t.bR')) is not null);
select tests.ok('B. commande confirmée de 8 jours : empreintes effacées', (select source_keys from public.orders where id = tests.aa_id('t.bC')) is null);
select tests.ok('B. demande « à vérifier » de 8 jours : empreintes effacées (inutiles aux règles sur 24 h), demande intacte',
  (select source_keys is null and status = 'a_verifier' and stock_hold_skipped = 'commande' from public.orders where id = tests.aa_id('t.bV')));
select tests.ok('B. demande récente (2 jours) : empreintes conservées', (select source_keys from public.orders where id = tests.aa_id('t.bY')) is not null);
select tests.ok('B. aucune autre donnée modifiée (commandes, lignes, clients, réservations, historique)', tests.aa_photo() = current_setting('t.photo'));
-- Réservation libérée (non confirmée, puis expirée) : l'empreinte n'est plus utile.
update public.stock_reservations set expires_at = now() - interval '1 minute' where order_id = tests.aa_id('t.bR') and status = 'active';
select public.release_expired_reservations();
-- La libération rend aussi éligibles d'anciennes commandes des fichiers précédents : lots successifs.
select set_config('t.lots', (select string_agg(public._purge_source_keys(200)::text, ',') from generate_series(1, 6)), false);
select tests.ok('B. réservation expirée puis libérée : empreintes effacées par les lots suivants (puis plus rien à effacer)',
  (select source_keys from public.orders where id = tests.aa_id('t.bR')) is null and current_setting('t.lots') like '%,0',
  current_setting('t.lots'));
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select tests.lives('B. demande ancienne (empreintes effacées) : l''acceptation fonctionne toujours',
  $$select public.admin_accept_availability_request(tests.aa_id('t.bV'), 'Test anti-abus')$$);
reset role;
select tests.ok('B. … elle devient une commande réservée (réservation atomique à l''acceptation)',
  (select status from public.orders where id = tests.aa_id('t.bV')) = 'en_attente'
  and exists (select 1 from public.stock_reservations where order_id = tests.aa_id('t.bV') and status = 'active'));

-- La purge suit chaque commande, y compris par create_order_checked.
update public.orders o set created_at = now() - interval '9 days'
 where o.id in (select id from public.orders where source_keys is not null and created_at > now() - interval '1 hour'
                  and remarks = 'TEST — anti-abus fictif' order by created_at limit 3)
   and not exists (select 1 from public.stock_reservations s where s.order_id = o.id and s.status = 'active' and s.expires_at is not null);
select set_config('t.avant', (select count(*)::text from public.orders where source_keys is not null and created_at < now() - interval '7 days'), false);
select tests.login(null);
set role service_role;
select tests.aa('purge-auto', '77 954 00 01', null, 't.libre', 1);
reset role;
select tests.ok('B. une nouvelle commande déclenche la purge (create_order_checked)',
  current_setting('t.avant')::int > 0
  and (select count(*) from public.orders x where x.source_keys is not null and x.created_at < now() - interval '7 days'
         and not exists (select 1 from public.stock_reservations s where s.order_id = x.id and s.status = 'active' and s.expires_at is not null)) = 0,
  current_setting('t.avant'));

-- ======================= D. Non-régression ciblée =======================
-- Les fichiers précédents tiennent déjà du stock non confirmé : plafond global de stock
-- tenu (migration 11) élargi le temps de ces tests, puis rétabli à 40.
update public.order_protection_settings set hold_max_units_unconfirmed =
  (select coalesce(sum(quantity), 0)::int + 20 from public.stock_reservations where status = 'active' and expires_at is not null);
select tests.login(null);
set role service_role;
select set_config('t.d1', tests.aa('d1', '77 955 00 01', null, 't.a1', 3)::text, false);
select set_config('t.d2', tests.aa('d2', '77 955 00 02', null, 't.a1', 7)::text, false);
reset role;
select tests.ok('D. commande ordinaire : en attente, stock réservé, non payée',
  (select status = 'en_attente' and payment_status = 'non_payee' from public.orders where id = tests.aa_id('t.d1'))
  and exists (select 1 from public.stock_reservations where order_id = tests.aa_id('t.d1') and status = 'active' and quantity = 3));
select tests.ok('D. demande : à vérifier, aucune réservation, non payée',
  (select status = 'a_verifier' and payment_status = 'non_payee' from public.orders where id = tests.aa_id('t.d2'))
  and not exists (select 1 from public.stock_reservations where order_id = tests.aa_id('t.d2')));
select tests.throws('D. aucun paiement possible sur une demande (contrainte)',
  $$update public.orders set payment_status = 'payee' where id = tests.aa_id('t.d2')$$, '23514');
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal1');
set role authenticated;
select tests.throws('D. acceptation par un administrateur aal1 refusée',
  $$select public.admin_accept_availability_request(tests.aa_id('t.d2'), 'x')$$, 'AURA:acces_refuse');
select tests.throws('D. annulation par un administrateur aal1 refusée',
  $$select public.admin_set_order_status(tests.aa_id('t.d2'), 'annulee', 'x')$$, 'AURA:acces_refuse');
reset role;
select tests.login(null);
set role anon;
select tests.throws('D. acceptation par un visiteur refusée', $$select public.admin_accept_availability_request(tests.aa_id('t.d2'), 'x')$$);
select tests.throws('D. annulation par un visiteur refusée', $$select public.admin_set_order_status(tests.aa_id('t.d2'), 'annulee', 'x')$$);
reset role;
select tests.ok('D. demande toujours intacte après les refus',
  (select status from public.orders where id = tests.aa_id('t.d2')) = 'a_verifier');
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal2');
set role authenticated;
select tests.lives('D. acceptation par un administrateur aal2 : réussie', $$select public.admin_accept_availability_request(tests.aa_id('t.d2'), 'Test')$$);
select tests.lives('D. annulation par un administrateur aal2 : réussie', $$select public.admin_set_order_status(tests.aa_id('t.d1'), 'annulee', 'Test')$$);
reset role;
update public.order_protection_settings set hold_max_units_unconfirmed = 40;
select tests.ok('D. réglages rétablis : 3, 15, 50 (et 40 unités tenues au total)',
  (select (requests_per_day_phone, requests_per_day_source, requests_pending_max, hold_max_units_unconfirmed) = (3, 15, 50, 40) from public.order_protection_settings));
