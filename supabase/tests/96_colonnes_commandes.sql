-- Colonnes de « orders » lisibles par le site (migration 13) : un client lit
-- ses commandes sans les colonnes internes ; l'administration garde ce dont
-- elle a besoin ; anon n'a rien ; les fonctions serveur sont inchangées.
reset role;
select set_config('tests.file', '96_colonnes_commandes', false);
insert into public.admin_users (user_id, role, is_active) values ('c0000000-0000-4000-8000-00000000000c', 'vente', true)
on conflict (user_id) do nothing;

select set_config('t.c1', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 6), false);
select tests.login(null);
set role service_role;
select set_config('t.oa', tests.commande('col-a', jsonb_build_array(jsonb_build_object('sku', current_setting('t.c1'), 'qty', 1)),
  p_user => 'a0000000-0000-4000-8000-00000000000a', p_tel => '77 960 00 01')::text, false);
select set_config('t.ob', tests.commande('col-b', jsonb_build_array(jsonb_build_object('sku', current_setting('t.c1'), 'qty', 2)),
  p_user => 'b0000000-0000-4000-8000-00000000000b', p_tel => '77 960 00 02')::text, false);
reset role;
select set_config('t.refb', current_setting('t.ob')::jsonb ->> 'order_number', false);

-- ---- Droits déclarés ----
select tests.ok('droits : authenticated lit exactement les 23 colonnes prévues de orders (sans les 4 colonnes internes)',
  (select array_agg(column_name::text order by column_name) from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'orders'
      and has_column_privilege('authenticated', 'public.orders', c.column_name, 'SELECT'))
  = array['anonymized_at', 'cancel_reason', 'cancelled_at', 'channel', 'confirmed_at', 'created_at', 'customer_id',
          'delivery_fee_xof', 'delivery_snapshot', 'delivery_zone_id', 'discount_xof', 'id', 'is_availability_request',
          'order_number', 'payment_method', 'payment_status', 'prices_were_demo', 'remarks', 'status', 'stock_state',
          'subtotal_xof', 'total_xof', 'updated_at']);
select tests.ok('droits : aucune des colonnes source_keys, stock_hold_skipped, idempotency_key, request_hash pour authenticated',
  not has_column_privilege('authenticated', 'public.orders', 'source_keys', 'SELECT')
  and not has_column_privilege('authenticated', 'public.orders', 'stock_hold_skipped', 'SELECT')
  and not has_column_privilege('authenticated', 'public.orders', 'idempotency_key', 'SELECT')
  and not has_column_privilege('authenticated', 'public.orders', 'request_hash', 'SELECT'));
select tests.ok('droits : plus de droit de TABLE sur orders pour authenticated ; aucune écriture',
  not has_table_privilege('authenticated', 'public.orders', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'));
select tests.ok('droits : anon n''a aucun droit sur orders, ni table ni colonne',
  not has_table_privilege('anon', 'public.orders', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
  and not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'orders'
                   and has_column_privilege('anon', 'public.orders', c.column_name, 'SELECT, INSERT, UPDATE, REFERENCES')));
select tests.ok('RLS de orders inchangée (activée, une seule politique de lecture)',
  (select relrowsecurity from pg_class where oid = 'public.orders'::regclass)
  and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'orders') = 1);
select tests.ok('is_availability_request = (stock_hold_skipped renseigné) sur toutes les commandes',
  not exists (select 1 from public.orders where is_availability_request is distinct from (stock_hold_skipped is not null)));
select tests.throws('is_availability_request ne peut pas être écrite (colonne générée)',
  $$update public.orders set is_availability_request = true where false$$, '428C9');

-- ---- 1. Client : ses commandes, avec les colonnes nécessaires ----
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;
select tests.ok('1. client A : lit ses commandes avec les colonnes de « Mon compte » (api.js)',
  (select count(*) from (select o.order_number, o.status, o.subtotal_xof, o.delivery_fee_xof, o.total_xof, o.created_at, o.delivery_snapshot,
                                (select count(*) from public.order_items i where i.order_id = o.id) n
                           from public.orders o) x) >= 1
  and exists (select 1 from public.orders where order_number = current_setting('t.oa')::jsonb ->> 'order_number'));
select tests.ok('1. client A : lit les lignes de sa commande (order_items)',
  exists (select 1 from public.order_items i where i.order_id = (current_setting('t.oa')::jsonb ->> 'order_id')::uuid));
select tests.ok('1. client A : lit is_availability_request (déjà connu du client), sans le motif',
  (select is_availability_request from public.orders where order_number = current_setting('t.oa')::jsonb ->> 'order_number') = false);

-- ---- 2. Client : colonnes internes refusées ----
select tests.throws('2. client : source_keys refusée', $$select source_keys from public.orders$$, '42501');
select tests.throws('2. client : stock_hold_skipped refusée', $$select stock_hold_skipped from public.orders$$, '42501');
select tests.throws('2. client : idempotency_key refusée', $$select idempotency_key from public.orders$$, '42501');
select tests.throws('2. client : request_hash refusée', $$select request_hash from public.orders$$, '42501');
select tests.throws('2. client : « select * » refusé (comme select=* de PostgREST)', $$select * from public.orders$$, '42501');
select tests.throws('2. client : ligne entière (to_json) refusée', $$select to_json(o) from public.orders o$$, '42501');
select tests.throws('2. client : filtre sur une colonne interne refusé (pas de déduction par filtre)',
  $$select order_number from public.orders where stock_hold_skipped is not null$$, '42501');
select tests.throws('2. client : tri sur une colonne interne refusé', $$select order_number from public.orders order by request_hash$$, '42501');

-- ---- 3. Client : pas les commandes d'un autre ----
select tests.ok('3. client A : ne voit pas la commande du client B', not exists (select 1 from public.orders where order_number = current_setting('t.refb')));
select tests.ok('3. client A : ne voit que ses propres commandes',
  not exists (select 1 from public.orders o where o.customer_id not in (select c.id from public.customers c where c.auth_user_id = 'a0000000-0000-4000-8000-00000000000a')));
select tests.ok('3. client A : ne voit pas les lignes de la commande de B',
  not exists (select 1 from public.order_items i where i.order_id = (current_setting('t.ob')::jsonb ->> 'order_id')::uuid));
reset role;

-- ---- 4. Visiteur anonyme ----
select tests.login(null);
set role anon;
select tests.throws('4. visiteur : lecture des commandes refusée', $$select order_number from public.orders$$, '42501');
select tests.throws('4. visiteur : comptage des commandes refusé', $$select count(*) from public.orders$$, '42501');
reset role;

-- ---- 5. Administration (aal2) ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.ok('5. administrateur aal2 : liste des demandes avec les colonnes de administration.js (filtre is_availability_request)',
  (select count(*) from (select id, order_number, status, created_at, subtotal_xof, delivery_fee_xof, total_xof, prices_were_demo,
                                payment_method, delivery_zone_id, stock_state, delivery_snapshot, remarks, cancel_reason
                           from public.orders where is_availability_request order by created_at desc, id desc limit 26) x) >= 1);
select tests.ok('5. administrateur aal2 : voit les commandes de tous les clients',
  exists (select 1 from public.orders where order_number = current_setting('t.refb'))
  and exists (select 1 from public.orders where order_number = current_setting('t.oa')::jsonb ->> 'order_number'));
select tests.ok('5. administrateur aal2 : compteurs (count) toujours possibles',
  (select count(*) from public.orders where is_availability_request and status = 'a_verifier') >= 0);
select tests.throws('5. administrateur aal2 : colonnes internes refusées aussi (inutiles à l''écran)', $$select source_keys from public.orders$$, '42501');
select tests.lives('5. administrateur aal2 : annulation par la fonction d''administration',
  $$select public.admin_set_order_status((select id from public.orders where order_number = current_setting('t.refb')), 'annulee', 'Test colonnes')$$);
reset role;
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal1');
set role authenticated;
select tests.ok('5. administrateur aal1 : aucune commande visible (RLS inchangée)', not exists (select 1 from public.orders));
reset role;

-- ---- 6. Fonctions serveur ----
select tests.login(null);
set role service_role;
select set_config('t.os', public.create_order_checked(tests.cle('col-srv'),
  jsonb_build_array(jsonb_build_object('sku', current_setting('t.c1'), 'qty', 1)),
  jsonb_build_object('full_name', 'Client Test', 'phone', '77 960 00 03', 'email', ''),
  jsonb_build_object('city', 'Dakar', 'district', 'Quartier test', 'address', 'Adresse de test 96'),
  'wave', 'TEST — colonnes', null, array['tel:' || encode(sha256(convert_to('col|77 960 00 03', 'UTF8')), 'hex')])::text, false);
select tests.ok('6. create_order_checked fonctionne et enregistre les empreintes',
  (select source_keys is not null and idempotency_key is not null and request_hash is not null
     from public.orders where id = (current_setting('t.os')::jsonb ->> 'order_id')::uuid));
select tests.ok('6. rejeu (même clé) : même commande', (public.create_order_checked(tests.cle('col-srv'),
  jsonb_build_array(jsonb_build_object('sku', current_setting('t.c1'), 'qty', 1)),
  jsonb_build_object('full_name', 'Client Test', 'phone', '77 960 00 03', 'email', ''),
  jsonb_build_object('city', 'Dakar', 'district', 'Quartier test', 'address', 'Adresse de test 96'),
  'wave', 'TEST — colonnes', null, array['tel:' || encode(sha256(convert_to('col|77 960 00 03', 'UTF8')), 'hex')]) ->> 'replay')::boolean);
select tests.ok('6. service_role garde l''accès complet (fonction serveur)', has_table_privilege('service_role', 'public.orders', 'SELECT'));
reset role;
select tests.ok('6. purge des empreintes toujours exécutable par le serveur', public._purge_source_keys(200) >= 0);
