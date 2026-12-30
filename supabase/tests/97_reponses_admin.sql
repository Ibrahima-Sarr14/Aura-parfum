-- Réponses des fonctions admin_* sur une commande (migration 15, D12) :
-- aucune colonne interne, mêmes contrôles (aal2), même logique, données
-- internes conservées en base ; fonctions internes _admin_* fermées au site.
-- Et la requête de « Mon compte » (api.js, D11) : un administrateur aal2 qui
-- est aussi client ne voit que ses propres commandes.
reset role;
select set_config('tests.file', '97_reponses_admin', false);
insert into public.admin_users (user_id, role, is_active) values ('c0000000-0000-4000-8000-00000000000c', 'vente', true)
on conflict (user_id) do nothing;

-- ---- Déclarations ----
select tests.ok('D12 : les 3 fonctions renvoient public.admin_order_result',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prorettype = 'public.admin_order_result'::regtype and p.proname like 'admin\_%')
  = array['admin_accept_availability_request', 'admin_set_delivery_fee', 'admin_set_order_status']);
select tests.ok('D12 : plus aucune fonction admin_* ne renvoie une ligne complète de orders (ni de setof orders)',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%'
               and p.prorettype = 'public.orders'::regtype));
select tests.ok('D12 : admin_order_result = 14 champs, sans colonne interne ni coordonnée',
  (select array_agg(a.attname::text order by a.attnum) from pg_attribute a
    where a.attrelid = (select typrelid from pg_type where oid = 'public.admin_order_result'::regtype) and a.attnum > 0)
  = array['id', 'order_number', 'status', 'payment_status', 'stock_state', 'subtotal_xof', 'delivery_fee_xof', 'total_xof',
          'cancel_reason', 'created_at', 'updated_at', 'confirmed_at', 'cancelled_at', 'is_availability_request']);
select tests.ok('D12 : fonctions internes _admin_* et _admin_order_result : ni anon ni authenticated',
  not has_function_privilege('authenticated', 'public._admin_set_order_status(uuid, public.order_status, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._admin_set_delivery_fee(uuid, integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._admin_accept_availability_request(uuid, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._admin_order_result(public.orders)', 'EXECUTE')
  and not has_function_privilege('anon', 'public._admin_set_order_status(uuid, public.order_status, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public._admin_accept_availability_request(uuid, text)', 'EXECUTE'));
select tests.ok('D12 : fonctions publiques : authenticated oui, anon non ; definer avec search_path vide',
  has_function_privilege('authenticated', 'public.admin_set_order_status(uuid, public.order_status, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_set_delivery_fee(uuid, integer)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_accept_availability_request(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_set_order_status(uuid, public.order_status, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_set_delivery_fee(uuid, integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_accept_availability_request(uuid, text)', 'EXECUTE')
  and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                   and p.proname in ('admin_set_order_status', 'admin_set_delivery_fee', 'admin_accept_availability_request')
                   and not (p.prosecdef and coalesce('search_path=""' = any (p.proconfig), false))));

-- ---- Données fictives : commandes de A, B, C (l'administrateur est aussi client), demande, CEDEAO ----
select set_config('t.s1', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 9), false);
select set_config('t.s2', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku desc limit 1 offset 10), false);
select public._apply_stock_movement((select id from public.product_variants where sku = current_setting('t.s2')), 'reception', 20, 0, null, 'Test 97', null);
select tests.login(null);
set role service_role;
select set_config('t.oa', tests.commande('rep-a', jsonb_build_array(jsonb_build_object('sku', current_setting('t.s1'), 'qty', 1)),
  p_user => 'a0000000-0000-4000-8000-00000000000a', p_tel => '77 960 97 01')::text, false);
select set_config('t.oc', tests.commande('rep-c', jsonb_build_array(jsonb_build_object('sku', current_setting('t.s1'), 'qty', 1)),
  p_user => 'c0000000-0000-4000-8000-00000000000c', p_tel => '77 960 97 03')::text, false);
select set_config('t.od', tests.commande('rep-d', jsonb_build_array(jsonb_build_object('sku', current_setting('t.s2'), 'qty', 7)),
  p_tel => '77 960 97 04')::text, false);
select set_config('t.oe', tests.commande('rep-e', jsonb_build_array(jsonb_build_object('sku', current_setting('t.s1'), 'qty', 1)),
  'Autre pays de la CEDEAO', 'wave', null, '+225 07 00 00 97 05')::text, false);
reset role;
select tests.ok('préparation : une demande « à vérifier » et une commande « à chiffrer »',
  current_setting('t.od')::jsonb ->> 'status' = 'a_verifier' and current_setting('t.oe')::jsonb ->> 'status' = 'a_chiffrer');

-- ---- D11 : requête de « Mon compte » (api.js) pour un administrateur aal2 ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.ok('D11 (cause) : en aal2, la RLS laisse l''administrateur lire les commandes des autres (voulu pour l''administration)',
  exists (select 1 from public.orders where order_number = current_setting('t.oa')::jsonb ->> 'order_number'));
select tests.ok('D11 : requête de « Mon compte » (fiche du compte, puis customer_id) = ses seules commandes',
  (select array_agg(o.order_number) from public.orders o
    where o.customer_id = (select c.id from public.customers c where c.auth_user_id = auth.uid()))
  = array[current_setting('t.oc')::jsonb ->> 'order_number']);

-- ---- D12 : comportement et réponses (administrateur aal2) ----
select set_config('t.r1', to_jsonb(public.admin_accept_availability_request((current_setting('t.od')::jsonb ->> 'order_id')::uuid, 'Test 97'))::text, false);
select tests.ok('acceptation : en_attente, stock réservé, réponse réduite',
  current_setting('t.r1')::jsonb ->> 'status' = 'en_attente'
  and current_setting('t.r1')::jsonb ->> 'stock_state' = 'reserve'
  and not (current_setting('t.r1')::jsonb ?| array['source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash',
                                                  'delivery_snapshot', 'remarks', 'customer_id']));
select tests.throws('deuxième acceptation : transition interdite',
  $$select public.admin_accept_availability_request((current_setting('t.od')::jsonb ->> 'order_id')::uuid)$$, 'AURA:transition_interdite');
select set_config('t.r2', to_jsonb(public.admin_set_delivery_fee((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 12000))::text, false);
select tests.ok('frais de livraison : en_attente, total recalculé, réponse réduite',
  current_setting('t.r2')::jsonb ->> 'status' = 'en_attente'
  and (current_setting('t.r2')::jsonb ->> 'delivery_fee_xof')::int = 12000
  and (current_setting('t.r2')::jsonb ->> 'total_xof')::int = (current_setting('t.r2')::jsonb ->> 'subtotal_xof')::int + 12000
  and not (current_setting('t.r2')::jsonb ?| array['source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash', 'delivery_snapshot']));
select tests.throws('frais négatifs : refusés comme avant', $$select public.admin_set_delivery_fee((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, -1)$$,
  'AURA:frais_invalides');
select set_config('t.r3', to_jsonb(public.admin_set_order_status((current_setting('t.od')::jsonb ->> 'order_id')::uuid, 'annulee', 'Test 97 : annulation'))::text, false);
select tests.ok('annulation : motif renvoyé, réponse réduite',
  current_setting('t.r3')::jsonb ->> 'status' = 'annulee' and current_setting('t.r3')::jsonb ->> 'cancel_reason' = 'Test 97 : annulation'
  and not (current_setting('t.r3')::jsonb ?| array['source_keys', 'idempotency_key', 'request_hash', 'stock_hold_skipped']));
select tests.throws('annulation sans motif : refusée comme avant',
  $$select public.admin_set_order_status((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 'annulee', null)$$);
select tests.throws('fonction interne appelée directement par l''administrateur : refusée',
  $$select public._admin_set_order_status((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 'annulee', 'x')$$, '42501');
reset role;
-- (tests.commande passe par place_order, sans empreintes de source : source_keys est vérifiée par espace_client_admin.mjs)
select tests.ok('annulation : réservation libérée, données internes conservées en base',
  not exists (select 1 from public.stock_reservations r where r.order_id = (current_setting('t.od')::jsonb ->> 'order_id')::uuid and r.status = 'active')
  and (select idempotency_key is not null and request_hash is not null and stock_hold_skipped is not null
         from public.orders where id = (current_setting('t.od')::jsonb ->> 'order_id')::uuid));

-- ---- Contrôles d'accès inchangés ----
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal1');
set role authenticated;
select tests.throws('administrateur aal1 : admin_set_order_status refusée',
  $$select public.admin_set_order_status((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 'annulee', 'x')$$, 'AURA:acces_refuse');
select tests.throws('administrateur aal1 : admin_set_delivery_fee refusée',
  $$select public.admin_set_delivery_fee((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 1)$$, 'AURA:acces_refuse');
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;
select tests.throws('client : admin_accept_availability_request refusée',
  $$select public.admin_accept_availability_request((current_setting('t.oa')::jsonb ->> 'order_id')::uuid)$$, 'AURA:acces_refuse');
select tests.ok('client : « Mon compte » = exactement les commandes que la RLS lui attribue, dont la nouvelle',
  (select array_agg(o.order_number order by o.order_number) from public.orders o
    where o.customer_id = (select c.id from public.customers c where c.auth_user_id = auth.uid()))
  = (select array_agg(o.order_number order by o.order_number) from public.orders o)
  and exists (select 1 from public.orders o where o.order_number = current_setting('t.oa')::jsonb ->> 'order_number')
  and not exists (select 1 from public.orders o where o.order_number = current_setting('t.oc')::jsonb ->> 'order_number'));
reset role;
select tests.login(null);
set role anon;
select tests.throws('visiteur : fonctions admin_* inaccessibles',
  $$select public.admin_set_order_status((current_setting('t.oe')::jsonb ->> 'order_id')::uuid, 'annulee', 'x')$$, '42501');
reset role;
