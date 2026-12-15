-- Demandes de disponibilité (option C, migrations 10 et 11) : au-delà d'un
-- plafond anti-abus, une DEMANDE sans réservation ni paiement ; la boutique
-- l'accepte (réservation atomique) ou l'annule. Tests séquentiels (une
-- connexion) ; les cas simultanés sont dans concurrence.mjs (PostgreSQL réel).
reset role;
select set_config('tests.file', '82_demandes', false);
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true)
on conflict (user_id) do nothing;
select set_config('t.d1', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku limit 1 offset 0), false);
select set_config('t.d3', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku limit 1 offset 1), false);
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.d1')), 'reception', 4, 'Test demandes', null);
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.d3')), 'reception', 20, 'Test demandes', null);
reset role;

create function tests.dem(p_cle text, p_tel text, p_sku text, p_qty integer, p_ville text default 'Dakar')
returns jsonb language sql as $$
  select public.create_order_checked(tests.cle(p_cle),
    jsonb_build_array(jsonb_build_object('sku', current_setting(p_sku), 'qty', p_qty)),
    jsonb_build_object('full_name', 'Client Test', 'phone', p_tel, 'email', 'client@exemple.test'),
    jsonb_build_object('city', p_ville, 'district', 'Quartier test', 'address', 'Adresse de test 82'),
    'wave', 'TEST — commande fictive', null,
    array['tel:' || encode(sha256(convert_to(p_tel, 'UTF8')), 'hex')])
$$;
create function tests.oid(p jsonb) returns uuid language sql as $$ select (p ->> 'order_id')::uuid $$;
create function tests.inv(p_sku text) returns text language sql security definer set search_path = '' as $$
  select i.on_hand || '/' || i.reserved from public.inventory i join public.product_variants v on v.id = i.variant_id
   where v.sku = current_setting(p_sku) $$;
create function tests.statut(p jsonb) returns text language sql security definer set search_path = '' as $$
  select status::text from public.orders where id = (p ->> 'order_id')::uuid $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ---- 1. Commande avec réservation normale (stock 4 : 2 unités ≤ 50 %) ----
select tests.login(null);
set role service_role;
select set_config('t.n', tests.dem('dm-normale', '77 820 00 01', 't.d1', 2)::text, false);
reset role;
select tests.ok('commande normale : « en_attente », 2 unités réservées avec échéance',
  current_setting('t.n')::jsonb ->> 'status' = 'en_attente'
  and current_setting('t.n')::jsonb ->> 'reservation_expires_at' is not null
  and not (current_setting('t.n')::jsonb ->> 'stock_hold_deferred')::boolean
  and tests.inv('t.d1') = '4/2');

-- ---- 2. Demandes de disponibilité, sans réservation ----
select tests.login(null);
set role service_role;
select set_config('t.a', tests.dem('dm-a', '77 820 00 02', 't.d1', 2)::text, false);
select set_config('t.b', tests.dem('dm-b', '77 820 00 03', 't.d1', 2)::text, false);
reset role;
select tests.ok('au-delà de 50 % du format : DEMANDE (a_verifier), aucune réservation, aucune échéance',
  current_setting('t.a')::jsonb ->> 'status' = 'a_verifier' and current_setting('t.b')::jsonb ->> 'status' = 'a_verifier'
  and current_setting('t.a')::jsonb ->> 'reservation_expires_at' is null
  and not exists (select 1 from public.stock_reservations where order_id in (tests.oid(current_setting('t.a')::jsonb), tests.oid(current_setting('t.b')::jsonb)))
  and tests.inv('t.d1') = '4/2');
select tests.ok('demande : non payée, montants calculés par la base, motif « format » et historique explicite',
  (select bool_and(payment_status = 'non_payee' and stock_hold_skipped = 'format' and total_xof = subtotal_xof + delivery_fee_xof)
     from public.orders where id in (tests.oid(current_setting('t.a')::jsonb), tests.oid(current_setting('t.b')::jsonb)))
  and (select note from public.order_status_history where order_id = tests.oid(current_setting('t.a')::jsonb)) like 'Demande de disponibilité%');
select tests.throws('demande : aucun paiement possible tant qu''elle n''est pas acceptée',
  $$update public.orders set payment_status = 'payee' where id = tests.oid(current_setting('t.a')::jsonb)$$, '23514');
select tests.login(null);
set role service_role;
select tests.throws('demande au-delà du stock disponible (3 > 2 libres) : refusée',
  $$select tests.dem('dm-c', '77 820 00 04', 't.d1', 3)$$, 'AURA:stock_insuffisant');
reset role;

-- ---- 3. Rejeu d'une même requête ----
select tests.login(null);
set role service_role;
select set_config('t.a2', tests.dem('dm-a', '77 820 00 02', 't.d1', 2)::text, false);
reset role;
select tests.ok('rejeu de la demande : même référence, toujours a_verifier, replay, non recomptée',
  current_setting('t.a2')::jsonb ->> 'order_number' = current_setting('t.a')::jsonb ->> 'order_number'
  and current_setting('t.a2')::jsonb ->> 'status' = 'a_verifier'
  and (current_setting('t.a2')::jsonb ->> 'replay')::boolean
  and (select hits from public.order_rate_limits where bucket = 'tel:' || encode(sha256(convert_to('77 820 00 02', 'UTF8')), 'hex')) = 1);

-- ---- 4. Droits sur l'acceptation ----
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal1');
set role authenticated;
select tests.throws('administrateur sans double authentification (aal1) : acceptation refusée',
  $$select public.admin_accept_availability_request(tests.oid(current_setting('t.a')::jsonb))$$, 'AURA:acces_refuse');
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a', 'aal2');
set role authenticated;
select tests.throws('client (aal2) : acceptation refusée',
  $$select public.admin_accept_availability_request(tests.oid(current_setting('t.a')::jsonb))$$, 'AURA:acces_refuse');
reset role;
select tests.ok('acceptation : ni visiteur ni service du site sans contrôle (droit accordé à authenticated seulement)',
  not has_function_privilege('anon', 'public.admin_accept_availability_request(uuid, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_accept_availability_request(uuid, text)', 'EXECUTE'));

-- ---- 5. Une demande ne se confirme pas par le circuit ordinaire ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('demande → confirmee directement : refusé',
  $$select public.admin_set_order_status(tests.oid(current_setting('t.a')::jsonb), 'confirmee')$$, 'AURA:transition_interdite');
select tests.throws('demande → en_attente par admin_set_order_status : refusé',
  $$select public.admin_set_order_status(tests.oid(current_setting('t.a')::jsonb), 'en_attente')$$, 'AURA:transition_interdite');

-- ---- 6. Plusieurs demandes, stock insuffisant pour toutes ----
select set_config('t.acc_a', (public.admin_accept_availability_request(tests.oid(current_setting('t.a')::jsonb), 'Stock vérifié en boutique')).status::text, false);
reset role;
select tests.ok('1re demande acceptée : commande « en_attente », 2 unités réservées avec échéance, stock plein (4/4)',
  current_setting('t.acc_a') = 'en_attente' and tests.inv('t.d1') = '4/4'
  and exists (select 1 from public.stock_reservations where order_id = tests.oid(current_setting('t.a')::jsonb)
                and status = 'active' and quantity = 2 and expires_at is not null)
  and (select stock_state from public.orders where id = tests.oid(current_setting('t.a')::jsonb)) = 'reserve');
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('2e demande, plus de stock libre : acceptation refusée (stock_insuffisant)',
  $$select public.admin_accept_availability_request(tests.oid(current_setting('t.b')::jsonb))$$, 'AURA:stock_insuffisant');
select tests.throws('1re demande acceptée une 2e fois : refusé (transition_interdite)',
  $$select public.admin_accept_availability_request(tests.oid(current_setting('t.a')::jsonb))$$, 'AURA:transition_interdite');
reset role;
select tests.ok('aucune survente : 2e demande toujours à vérifier, rien réservé pour elle, réservé = physique (4/4)',
  tests.statut(current_setting('t.b')::jsonb) = 'a_verifier' and tests.inv('t.d1') = '4/4'
  and not exists (select 1 from public.stock_reservations where order_id = tests.oid(current_setting('t.b')::jsonb)));
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('annulation d''une demande sans motif : refusée',
  $$select public.admin_set_order_status(tests.oid(current_setting('t.b')::jsonb), 'annulee')$$, 'AURA:motif_obligatoire');
select tests.lives('annulation d''une demande avec motif',
  $$select public.admin_set_order_status(tests.oid(current_setting('t.b')::jsonb), 'annulee', 'Plus de stock : client prévenu')$$);
reset role;
select tests.ok('… sans mouvement de stock', tests.inv('t.d1') = '4/4'
  and not exists (select 1 from public.stock_movements where order_id = tests.oid(current_setting('t.b')::jsonb)));

-- ---- 7. Expiration des réservations ----
update public.stock_reservations set expires_at = now() - interval '1 minute'
 where status = 'active' and order_id in (tests.oid(current_setting('t.a')::jsonb), tests.oid(current_setting('t.n')::jsonb));
select tests.login(null);
set role service_role;
select tests.ok('libération planifiée : les 2 réservations dépassées sont libérées', public.release_expired_reservations() >= 2);
reset role;
select tests.ok('… stock entièrement libre (4/0), commande acceptée revenue à l''état « aucun »',
  tests.inv('t.d1') = '4/0'
  and (select stock_state from public.orders where id = tests.oid(current_setting('t.a')::jsonb)) = 'aucun');
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('confirmation après expiration : nouvelle réservation, stock suffisant',
  $$select public.admin_set_order_status(tests.oid(current_setting('t.a')::jsonb), 'confirmee')$$);
reset role;
select tests.ok('… réservation permanente de 2 unités (4/2)', tests.inv('t.d1') = '4/2'
  and exists (select 1 from public.stock_reservations where order_id = tests.oid(current_setting('t.a')::jsonb)
                and status = 'active' and expires_at is null));

-- ---- 8. Demande sur devis (CEDEAO) : acceptée → « à chiffrer » ----
select tests.login(null);
set role service_role;
select set_config('t.c', tests.dem('dm-cedeao', '+225 07 00 00 08 82', 't.d3', 7, 'Autre pays de la CEDEAO')::text, false);
reset role;
select tests.ok('demande sur devis (7 unités > 6 par commande) : a_verifier, frais inconnus',
  current_setting('t.c')::jsonb ->> 'status' = 'a_verifier' and current_setting('t.c')::jsonb ->> 'delivery_fee_xof' is null);
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select set_config('t.acc_c', (public.admin_accept_availability_request(tests.oid(current_setting('t.c')::jsonb))).status::text, false);
reset role;
select tests.ok('… acceptée : « a_chiffrer », 7 unités réservées', current_setting('t.acc_c') = 'a_chiffrer' and tests.inv('t.d3') = '20/7');

-- ---- 9. Les demandes non acceptées ne sont jamais touchées par l'expiration ----
select tests.login(null);
set role service_role;
select set_config('t.e', tests.dem('dm-e', '77 820 00 09', 't.d3', 7)::text, false);
select public.release_expired_reservations();
reset role;
select tests.ok('demande en attente de vérification : statut inchangé après une libération planifiée',
  tests.statut(current_setting('t.e')::jsonb) = 'a_verifier');

-- ---- Invariants ----
select tests.ok('aucune demande à vérifier ne tient de stock',
  not exists (select 1 from public.stock_reservations r join public.orders o on o.id = r.order_id
               where o.status = 'a_verifier' and r.status = 'active'));
select tests.ok('aucune demande à vérifier n''est payée',
  not exists (select 1 from public.orders where status = 'a_verifier' and payment_status <> 'non_payee'));
select tests.ok('stock : réservé ≤ physique, jamais négatif, réservé = réservations actives',
  not exists (select 1 from public.inventory i where i.on_hand < 0 or i.reserved < 0 or i.reserved > i.on_hand
                 or i.reserved <> coalesce((select sum(r.quantity) from public.stock_reservations r
                                             where r.variant_id = i.variant_id and r.status = 'active'), 0)));
