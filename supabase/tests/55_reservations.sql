-- Réservations de stock : atomicité, expiration, libération, sortie unique.
-- Tests séquentiels ; la concurrence réelle est testée par concurrence.mjs.
reset role;
select set_config('tests.file', '55_reservations', false);
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true)
on conflict (user_id) do nothing;
select set_config('t.l75', (select id::text from public.product_variants where sku = 'PDM-LAYTON-75'), false);
select set_config('t.l125', (select id::text from public.product_variants where sku = 'PDM-LAYTON-125'), false);
select set_config('t.phi', (select id::text from public.product_variants where sku = 'DIPTYQUE-PHILOSYKOS-100'), false);

-- Stock fictif : 1 × Layton 75, 2 × Layton 125
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_record_stock_movement(current_setting('t.l75')::uuid, 'reception', 1, 'Test réservations', null);
select public.admin_record_stock_movement(current_setting('t.l125')::uuid, 'reception', 2, 'Test réservations', null);
reset role;

-- ---- Réservation à la création, sur plusieurs formats ----
select tests.login(null);
set role service_role;
select set_config('t.r1', tests.commande('res-1', '[{"sku":"PDM-LAYTON-75","qty":1},{"sku":"PDM-LAYTON-125","qty":1}]')::text, false);
reset role;
select tests.ok('création : les deux formats sont réservés',
  (select count(*) from public.stock_reservations where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid and status = 'active') = 2
  and (select reserved from public.inventory where variant_id = current_setting('t.l75')::uuid) = 1
  and (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1);
select tests.ok('création : la réservation expire dans 48 h',
  (select bool_and(expires_at between now() + interval '47 hours' and now() + interval '49 hours')
     from public.stock_reservations where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid)
  and current_setting('t.r1')::jsonb ->> 'reservation_expires_at' is not null);
select tests.ok('création : état stock de la commande « reserve »',
  (select stock_state = 'reserve' from public.orders where id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid));

select tests.login(null);
set role service_role;
select tests.throws('commande multi-formats dont un format manque : refusée',
  $$select tests.commande('res-2', '[{"sku":"PDM-LAYTON-125","qty":1},{"sku":"PDM-LAYTON-75","qty":1}]')$$, 'AURA:stock_insuffisant');
reset role;
select tests.ok('… et aucune réservation partielle ne reste (Layton 125 toujours réservé 1 fois)',
  (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1
  and not exists (select 1 from public.orders where idempotency_key = tests.cle('res-2')));

-- ---- Même clé d'idempotence ----
select tests.login(null);
set role service_role;
select set_config('t.r1b', tests.commande('res-1', '[{"sku":"PDM-LAYTON-75","qty":1},{"sku":"PDM-LAYTON-125","qty":1}]')::text, false);
reset role;
select tests.ok('nouvelle tentative, même clé : même commande, aucune réservation en plus',
  current_setting('t.r1b')::jsonb ->> 'order_id' = current_setting('t.r1')::jsonb ->> 'order_id'
  and (current_setting('t.r1b')::jsonb ->> 'replay')::boolean
  and (select count(*) from public.stock_reservations where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid) = 2
  and (select reserved from public.inventory where variant_id = current_setting('t.l75')::uuid) = 1);

-- ---- Double confirmation ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('confirmation', $$select public.admin_set_order_status((current_setting('t.r1')::jsonb ->> 'order_id')::uuid, 'confirmee')$$);
select tests.throws('seconde confirmation refusée',
  $$select public.admin_set_order_status((current_setting('t.r1')::jsonb ->> 'order_id')::uuid, 'confirmee')$$, 'AURA:transition_interdite');
reset role;
select tests.ok('confirmation : réservations conservées, sans expiration, rien de réservé en double',
  (select count(*) from public.stock_reservations where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid
     and status = 'active' and expires_at is null) = 2
  and (select reserved from public.inventory where variant_id = current_setting('t.l75')::uuid) = 1
  and (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1);

-- ---- Annulation ----
select tests.login(null);
set role service_role;
select set_config('t.r3', tests.commande('res-3', '[{"sku":"PDM-LAYTON-125","qty":1}]')::text, false);
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('annulation', $$select public.admin_set_order_status((current_setting('t.r3')::jsonb ->> 'order_id')::uuid, 'annulee', 'Test : annulée par le client')$$);
select tests.throws('seconde annulation refusée',
  $$select public.admin_set_order_status((current_setting('t.r3')::jsonb ->> 'order_id')::uuid, 'annulee', 'encore')$$, 'AURA:transition_interdite');
reset role;
select tests.ok('annulation : réservation « liberee », stock réservé revenu à 1',
  (select status = 'liberee' from public.stock_reservations where order_id = (current_setting('t.r3')::jsonb ->> 'order_id')::uuid)
  and (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1);
select tests.ok('double libération impossible (_close_reservation renvoie false, stock inchangé)',
  not public._close_reservation((select id from public.stock_reservations where order_id = (current_setting('t.r3')::jsonb ->> 'order_id')::uuid), 'liberee')
  and (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1);

-- ---- Expiration ----
select tests.login(null);
set role service_role;
select set_config('t.r4', tests.commande('res-4', '[{"sku":"PDM-LAYTON-125","qty":1}]')::text, false);
select tests.throws('Layton 125 épuisé (2 réservés sur 2) : commande refusée',
  $$select tests.commande('res-5a', '[{"sku":"PDM-LAYTON-125","qty":1}]')$$, 'AURA:stock_insuffisant');
reset role;
-- Le temps passe : la réservation de r4 est dépassée.
update public.stock_reservations set expires_at = now() - interval '1 minute'
 where order_id = (current_setting('t.r4')::jsonb ->> 'order_id')::uuid;
select tests.login(null);
set role service_role;
select set_config('t.r5', tests.commande('res-5b', '[{"sku":"PDM-LAYTON-125","qty":1}]')::text, false);
reset role;
select tests.ok('réservation dépassée libérée au passage : la nouvelle commande est acceptée',
  current_setting('t.r5')::jsonb ->> 'status' = 'en_attente'
  and (select status = 'expiree' from public.stock_reservations where order_id = (current_setting('t.r4')::jsonb ->> 'order_id')::uuid)
  and (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 2);
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('confirmer une commande dont la réservation a expiré et le stock est repris : refusé',
  $$select public.admin_set_order_status((current_setting('t.r4')::jsonb ->> 'order_id')::uuid, 'confirmee')$$, 'AURA:stock_insuffisant');
reset role;
select tests.ok('… la commande reste « en_attente », sans réservation',
  (select status = 'en_attente' and stock_state = 'aucun' from public.orders where id = (current_setting('t.r4')::jsonb ->> 'order_id')::uuid));

update public.stock_reservations set expires_at = now() - interval '1 minute'
 where order_id = (current_setting('t.r5')::jsonb ->> 'order_id')::uuid;
select tests.login(null);
set role service_role;
select tests.ok('expiration planifiée : 1 réservation libérée', public.release_expired_reservations() = 1);
select tests.ok('expiration planifiée relancée : rien à libérer (pas de double libération)', public.release_expired_reservations() = 0);
reset role;
select tests.ok('après expiration : Layton 125 réservé 1 fois (commande confirmée r1)',
  (select reserved from public.inventory where variant_id = current_setting('t.l125')::uuid) = 1);
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('le stock revenu, la commande expirée peut être confirmée (nouvelle réservation)',
  $$select public.admin_set_order_status((current_setting('t.r4')::jsonb ->> 'order_id')::uuid, 'confirmee')$$);
reset role;
select tests.ok('… une seule réservation active pour cette commande, sans expiration',
  (select count(*) from public.stock_reservations where order_id = (current_setting('t.r4')::jsonb ->> 'order_id')::uuid
     and status = 'active' and expires_at is null) = 1);

-- ---- Expédition ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select public.admin_set_order_status((current_setting('t.r1')::jsonb ->> 'order_id')::uuid, 'en_preparation');
select tests.lives('expédition avec réservations valides', $$select public.admin_set_order_status((current_setting('t.r1')::jsonb ->> 'order_id')::uuid, 'expediee')$$);
select tests.lives('livraison', $$select public.admin_set_order_status((current_setting('t.r1')::jsonb ->> 'order_id')::uuid, 'livree')$$);
reset role;
select tests.ok('sortie unique : 1 mouvement « vente » par format, stock diminué une fois',
  (select count(*) from public.stock_movements where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid and reason = 'vente') = 2
  and (select on_hand = 0 and reserved = 0 from public.inventory where variant_id = current_setting('t.l75')::uuid)
  and (select on_hand = 1 and reserved = 1 from public.inventory where variant_id = current_setting('t.l125')::uuid));
select tests.ok('double sortie impossible (_close_reservation sur une réservation consommée)',
  not public._close_reservation((select id from public.stock_reservations
    where order_id = (current_setting('t.r1')::jsonb ->> 'order_id')::uuid and variant_id = current_setting('t.l75')::uuid), 'consommee'));
select tests.throws('double sortie impossible (index unique sur les mouvements « vente »)',
  $$insert into public.stock_movements (variant_id, reason, delta_on_hand, order_id)
    values (current_setting('t.l75')::uuid, 'vente', -1, (current_setting('t.r1')::jsonb ->> 'order_id')::uuid)$$, '23505');

-- Expédition sans réservation valide : commande passée quand le format n'était
-- pas suivi, suivi commencé ensuite.
select tests.login(null);
set role service_role;
select set_config('t.r7', tests.commande('res-7', '[{"sku":"DIPTYQUE-PHILOSYKOS-100","qty":1}]')::text, false);
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select public.admin_set_order_status((current_setting('t.r7')::jsonb ->> 'order_id')::uuid, 'confirmee');
select public.admin_set_order_status((current_setting('t.r7')::jsonb ->> 'order_id')::uuid, 'en_preparation');
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select public.admin_record_stock_movement(current_setting('t.phi')::uuid, 'reception', 5, 'Test réservations', null);
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('expédition d''un format suivi sans réservation valide : refusée',
  $$select public.admin_set_order_status((current_setting('t.r7')::jsonb ->> 'order_id')::uuid, 'expediee')$$, 'AURA:reservation_invalide');
reset role;
select tests.ok('… stock intact', (select on_hand = 5 and reserved = 0 from public.inventory where variant_id = current_setting('t.phi')::uuid));

-- ---- Protection des réservations ----
select tests.throws('une réservation close ne se modifie pas',
  $$update public.stock_reservations set status = 'active', closed_at = null
     where order_id = (current_setting('t.r3')::jsonb ->> 'order_id')::uuid$$, 'AURA:reservation_close');
select tests.throws('une réservation ne se supprime pas', $$delete from public.stock_reservations$$, 'AURA:journal_non_modifiable%');
select tests.login(null);
set role anon;
select tests.throws('visiteur : ne lit pas les réservations', $$select * from public.stock_reservations$$, '42501');
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;
select tests.ok('client : ne voit aucune réservation', (select count(*) from public.stock_reservations) = 0);
select tests.throws('client : ne déclenche pas les expirations',
  $$select public.admin_release_expired_reservations()$$, 'AURA:acces_refuse');
select tests.throws('client : ne crée pas de réservation',
  $$select public._reserve_line(gen_random_uuid(), current_setting('t.l125')::uuid, 1, null)$$, '42501');
reset role;

-- ---- Invariants ----
select tests.ok('stock réservé = somme des réservations actives (tous formats)',
  not exists (select 1 from public.inventory i
               where i.reserved <> coalesce((select sum(r.quantity) from public.stock_reservations r
                                              where r.variant_id = i.variant_id and r.status = 'active'), 0)));
select tests.ok('stock et réservé = somme des mouvements (tous formats)',
  not exists (select 1 from public.inventory i
               where i.on_hand <> coalesce((select sum(m.delta_on_hand) from public.stock_movements m where m.variant_id = i.variant_id), 0)
                  or i.reserved <> coalesce((select sum(m.delta_reserved) from public.stock_movements m where m.variant_id = i.variant_id), 0)));
