-- Protection contre les abus de stock (migration 11) : plafonds du stock tenu
-- par les commandes non confirmées, réservation reportée, limites horaires.
-- Tests séquentiels (une connexion) ; la concurrence réelle : concurrence.mjs.
reset role;
select set_config('tests.file', '80_protection', false);
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true)
on conflict (user_id) do nothing;

-- Trois formats encore non suivis, réservés à ce fichier.
select set_config('t.s1', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku limit 1 offset 0), false);
select set_config('t.s2', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku limit 1 offset 1), false);
select set_config('t.s3', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                             where v.is_active and not i.is_tracked order by v.sku limit 1 offset 2), false);
select set_config('t.libre', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                                where v.is_active and not i.is_tracked order by v.sku desc limit 1), false);

select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.s1')), 'reception', 30, 'Test protection', null);
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.s2')), 'reception', 30, 'Test protection', null);
select public.admin_record_stock_movement((select id from public.product_variants where sku = current_setting('t.s3')), 'reception', 2, 'Test protection', null);
reset role;

-- Réglages par défaut proposés, puis plafond global = stock déjà tenu + 30.
select tests.ok('réglages par défaut : 6 / commande, 50 % / format, 6 / téléphone, 12 / source, 40 au total, 6 et 30 commandes par heure',
  (select (hold_max_units_per_order, hold_max_share_per_variant, hold_max_units_per_phone, hold_max_units_per_source,
           hold_max_units_unconfirmed, orders_per_hour_phone, orders_per_hour_source) = (6, 50, 6, 12, 40, 6, 30)
     from public.order_protection_settings));
select set_config('t.base', (select coalesce(sum(quantity), 0)::text from public.stock_reservations
                              where status = 'active' and expires_at is not null), false);
update public.order_protection_settings set hold_max_units_unconfirmed = current_setting('t.base')::int + 30;

-- Commande via le point d'entrée serveur ; empreintes fictives (sha256 d'un libellé).
create function tests.cc(p_cle text, p_tel text, p_ip text, p_items jsonb)
returns jsonb language sql as $$
  select public.create_order_checked(tests.cle(p_cle), p_items,
    jsonb_build_object('full_name', 'Client Test', 'phone', p_tel, 'email', 'client@exemple.test'),
    jsonb_build_object('city', 'Dakar', 'district', 'Quartier test', 'address', 'Adresse de test 80'),
    'wave', 'TEST — commande fictive', null,
    array['tel:' || encode(sha256(convert_to(p_tel, 'UTF8')), 'hex')]
      || case when p_ip is null then '{}'::text[] else array['ip:' || encode(sha256(convert_to(p_ip, 'UTF8')), 'hex')] end)
$$;
create function tests.it(p_sku text, p_qty integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('sku', current_setting(p_sku), 'qty', p_qty)) $$;
create function tests.tenu(p_sku text) returns integer language sql security definer set search_path = '' as $$
  select i.reserved from public.inventory i join public.product_variants v on v.id = i.variant_id
   where v.sku = current_setting(p_sku) $$;
create function tests.motif(p_res jsonb) returns text language sql security definer set search_path = '' as $$
  select stock_hold_skipped from public.orders where id = (p_res ->> 'order_id')::uuid $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

select tests.login(null);
set role service_role;

-- ---- Plafond par commande ----
select set_config('t.p1', tests.cc('pr-1', '77 100 00 01', '198.51.100.1', tests.it('t.s1', 7))::text, false);
select tests.ok('7 unités dans une commande (plafond 6) : DEMANDE de disponibilité (a_verifier), sans réservation',
  current_setting('t.p1')::jsonb ->> 'status' = 'a_verifier'
  and (current_setting('t.p1')::jsonb ->> 'stock_hold_deferred')::boolean
  and current_setting('t.p1')::jsonb ->> 'reservation_expires_at' is null
  and tests.motif(current_setting('t.p1')::jsonb) = 'commande' and tests.tenu('t.s1') = 0);

-- ---- Plafond par téléphone (stock tenu par ses commandes non confirmées) ----
select set_config('t.p2', tests.cc('pr-2', '77 100 00 02', '198.51.100.2', tests.it('t.s1', 4))::text, false);
select tests.ok('4 unités : réservées', not (current_setting('t.p2')::jsonb ->> 'stock_hold_deferred')::boolean
  and tests.tenu('t.s1') = 4);
select set_config('t.p3', tests.cc('pr-3', '77 100 00 02', '198.51.100.3', tests.it('t.s1', 3))::text, false);
select tests.ok('même téléphone, 4 + 3 > 6 : acceptée sans réservation (motif téléphone)',
  tests.motif(current_setting('t.p3')::jsonb) = 'telephone' and tests.tenu('t.s1') = 4);
select set_config('t.p4', tests.cc('pr-4', '77 100 00 02', '198.51.100.4', tests.it('t.s1', 2))::text, false);
select tests.ok('même téléphone, 4 + 2 = 6 : réservée', tests.motif(current_setting('t.p4')::jsonb) is null and tests.tenu('t.s1') = 6);

-- ---- Plafond par source vérifiée (IP) ----
select tests.cc('pr-5', '77 100 00 05', '198.51.100.9', tests.it('t.s2', 6));
select tests.cc('pr-6', '77 100 00 06', '198.51.100.9', tests.it('t.s2', 6));
select set_config('t.p7', tests.cc('pr-7', '77 100 00 07', '198.51.100.9', tests.it('t.s2', 1))::text, false);
select tests.ok('même IP vérifiée, 12 unités tenues : la suivante est acceptée sans réservation (motif source)',
  tests.motif(current_setting('t.p7')::jsonb) = 'source' and tests.tenu('t.s2') = 12);

-- ---- Plafond par format : un robot qui change de numéro à chaque commande ----
select tests.cc('pr-bot-' || g, '77 2' || lpad(g::text, 2, '0') || ' 00 00', null, tests.it('t.s2', 3)) from generate_series(1, 12) g;
select tests.ok('12 commandes de 12 numéros différents : toutes acceptées, aucune refusée',
  (select count(*) from public.orders where idempotency_key in (select tests.cle('pr-bot-' || g) from generate_series(1, 12) g)) = 12);
select tests.ok('… mais les commandes non confirmées ne tiennent pas plus de 50 % du format (15 sur 30)',
  tests.tenu('t.s2') = 15
  and (select count(*) from public.orders where stock_hold_skipped = 'format'
         and idempotency_key in (select tests.cle('pr-bot-' || g) from generate_series(1, 12) g)) = 11,
  tests.tenu('t.s2')::text);
select tests.ok('… et la moitié du stock reste disponible pour les vrais clients',
  (select on_hand - reserved from public.inventory i join public.product_variants v on v.id = i.variant_id
    where v.sku = current_setting('t.s2')) = 15);

-- ---- Plafond global (toutes commandes non confirmées réunies) ----
reset role;
update public.order_protection_settings set hold_max_units_unconfirmed =
  (select coalesce(sum(quantity), 0)::int from public.stock_reservations where status = 'active' and expires_at is not null) + 3;
select tests.login(null);
set role service_role;
select set_config('t.pg', tests.cc('pr-glob', '77 100 00 30', null, tests.it('t.s1', 4))::text, false);
select tests.ok('plafond global atteint (+3 restant, 4 demandées) : acceptée sans réservation (motif global)',
  tests.motif(current_setting('t.pg')::jsonb) = 'global'
  and (select sum(quantity) from public.stock_reservations where status = 'active' and expires_at is not null)
      = (select hold_max_units_unconfirmed from public.order_protection_settings) - 3);
reset role;
update public.order_protection_settings set hold_max_units_unconfirmed = current_setting('t.base')::int + 30;
select tests.login(null);
set role service_role;

-- ---- La réservation reportée vérifie quand même le stock ----
select tests.throws('réservation reportée, stock insuffisant (2 en stock, 7 demandées) : refusée',
  $$select tests.cc('pr-8', '77 100 00 08', null, tests.it('t.s3', 7))$$, 'AURA:stock_insuffisant');
select tests.ok('… sans rien créer', not exists (select 1 from public.orders where idempotency_key = tests.cle('pr-8')));

-- ---- Nouvel essai d'une commande reportée : même commande, non comptée ----
select set_config('t.p1b', tests.cc('pr-1', '77 100 00 01', '198.51.100.1', tests.it('t.s1', 7))::text, false);
reset role;
select tests.ok('nouvel essai : même référence, replay, compteur du téléphone inchangé (1)',
  current_setting('t.p1b')::jsonb ->> 'order_number' = current_setting('t.p1')::jsonb ->> 'order_number'
  and (current_setting('t.p1b')::jsonb ->> 'replay')::boolean
  and (select hits from public.order_rate_limits where bucket = 'tel:' || encode(sha256(convert_to('77 100 00 01', 'UTF8')), 'hex')) = 1);
select tests.ok('empreintes de source enregistrées sur la commande, jamais en clair',
  (select bool_and(k ~ '^(ip|tel):[0-9a-f]{64}$') from public.orders o, unnest(o.source_keys) k)
  and not exists (select 1 from public.orders where array_to_string(source_keys, ',') like '%198.51%' or array_to_string(source_keys, ',') like '%77 1%'));
select tests.ok('verrou d''idempotence pris AVANT le comptage (contrôle du code ; la concurrence réelle : concurrence.mjs)',
  (select position('pg_advisory_xact_lock' in prosrc) between 1 and position('insert into public.order_rate_limits' in prosrc)
     from pg_proc where proname = 'create_order_checked'));

-- ---- Demande acceptée puis confirmée : le stock est réservé à l'acceptation ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select set_config('t.acc', (public.admin_accept_availability_request((current_setting('t.p1')::jsonb ->> 'order_id')::uuid)).status::text, false);
select tests.ok('demande acceptée par la boutique : commande « en attente », 7 unités réservées avec échéance',
  current_setting('t.acc') = 'en_attente'
  and tests.tenu('t.s1') = 13
  and exists (select 1 from public.stock_reservations where order_id = (current_setting('t.p1')::jsonb ->> 'order_id')::uuid
                and status = 'active' and expires_at is not null and quantity = 7));
select public.admin_set_order_status((current_setting('t.p1')::jsonb ->> 'order_id')::uuid, 'confirmee');
reset role;
select tests.ok('confirmation : 7 unités réservées sans échéance, état « reserve »',
  tests.tenu('t.s1') = 13
  and (select stock_state from public.orders where id = (current_setting('t.p1')::jsonb ->> 'order_id')::uuid) = 'reserve'
  and exists (select 1 from public.stock_reservations where order_id = (current_setting('t.p1')::jsonb ->> 'order_id')::uuid
                and status = 'active' and expires_at is null and quantity = 7));

-- ---- Expiration : le stock tenu redevient disponible pour le même téléphone ----
update public.stock_reservations set expires_at = now() - interval '1 minute'
 where status = 'active' and expires_at is not null
   and order_id in (select id from public.orders where idempotency_key in (tests.cle('pr-2'), tests.cle('pr-4')));
select tests.login(null);
set role service_role;
select set_config('t.p9', tests.cc('pr-9', '77 100 00 02', '198.51.100.10', tests.it('t.s1', 5))::text, false);
reset role;
select tests.ok('réservations dépassées libérées au passage : le même téléphone peut de nouveau réserver',
  tests.motif(current_setting('t.p9')::jsonb) is null
  and (select count(*) from public.stock_reservations where status = 'expiree'
         and order_id in (select id from public.orders where idempotency_key in (tests.cle('pr-2'), tests.cle('pr-4')))) = 2
  and tests.tenu('t.s1') = 7 + 5);

-- ---- Plus de compteur global qui bloque tout le monde ----
select tests.login(null);
set role service_role;
select tests.cc('pr-sans-ip-' || g, '76 3' || lpad(g::text, 2, '0') || ' 00 00', null, tests.it('t.libre', 1)) from generate_series(1, 31) g;
reset role;
select tests.ok('sans IP vérifiée : 31 clients différents dans l''heure, tous acceptés (aucune limite commune)',
  (select count(*) from public.orders where idempotency_key in (select tests.cle('pr-sans-ip-' || g) from generate_series(1, 31) g)) = 31);

-- ---- Limites horaires réglables ----
update public.order_protection_settings set orders_per_hour_phone = 2;
select tests.login(null);
set role service_role;
select tests.cc('pr-h1', '78 400 00 01', null, tests.it('t.libre', 1));
select tests.cc('pr-h2', '78 400 00 01', null, tests.it('t.libre', 1));
select tests.throws('limite par téléphone réglée à 2 : 3e commande refusée (429)',
  $$select tests.cc('pr-h3', '78 400 00 01', null, tests.it('t.libre', 1))$$, 'AURA:trop_de_commandes');
select tests.lives('… un autre téléphone n''est pas touché', $$select tests.cc('pr-h4', '78 400 00 02', null, tests.it('t.libre', 1))$$);
reset role;
update public.order_protection_settings set orders_per_hour_phone = 6, hold_max_units_unconfirmed = 40;

-- ---- Droits sur les réglages ----
select tests.login(null);
set role anon;
select tests.throws('visiteur : ne lit pas les réglages de protection', $$select * from public.order_protection_settings$$, '42501');
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a', 'aal2');
set role authenticated;
select tests.ok('client : ne voit pas les réglages', (select count(*) from public.order_protection_settings) = 0);
select tests.throws('client : ne modifie pas les réglages', $$update public.order_protection_settings set hold_max_units_per_order = 300$$, '42501');
reset role;
select tests.throws('réglage hors bornes : refusé par la contrainte',
  $$update public.order_protection_settings set hold_max_units_per_order = 0$$, '23514');

-- ---- Invariants après tous les essais ----
select tests.ok('stock réservé = somme des réservations actives',
  not exists (select 1 from public.inventory i
               where i.reserved <> coalesce((select sum(r.quantity) from public.stock_reservations r
                                              where r.variant_id = i.variant_id and r.status = 'active'), 0)));
select tests.ok('aucun stock négatif ni réservé au-delà du physique',
  not exists (select 1 from public.inventory where on_hand < 0 or reserved < 0 or reserved > on_hand));
