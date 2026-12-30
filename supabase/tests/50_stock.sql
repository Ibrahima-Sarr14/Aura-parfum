-- Contrôles de stock et circuit de la commande (données fictives).
reset role;
select set_config('tests.file', '50_stock', false);
-- Mécanique du stock elle-même : plafond par format (migration 11) désactivé
-- le temps de ce fichier (petits stocks de 3 unités), rétabli à la fin.
update public.order_protection_settings set hold_max_share_per_variant = 100;
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true),
  ('e0000000-0000-4000-8000-00000000000e', 'gestion', false);
select set_config('t.asad', (select id::text from public.product_variants where sku = 'LATTAFA-ASAD-100'), false);

-- ---- Droits sur les mouvements manuels ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('rôle « vente » : pas de mouvement de stock',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'reception', 3)$$, 'AURA:acces_refuse');
reset role;
select tests.login_admin('e0000000-0000-4000-8000-00000000000e');
set role authenticated;
select tests.throws('administrateur désactivé : refusé',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'reception', 3)$$, 'AURA:acces_refuse');

reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select tests.lives('rôle « gestion » : réception de 3 flacons (fictifs)',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'reception', 3, 'Réception test', null)$$);
select tests.ok('le suivi du stock commence à la première réception',
  (select is_tracked and on_hand = 3 and reserved = 0 from public.inventory where variant_id = current_setting('t.asad')::uuid));
select tests.ok('disponibilité publique : « disponible » sans quantité',
  (select availability from public.variant_availability() where variant_id = current_setting('t.asad')::uuid) = 'disponible');
select tests.throws('« vente » manuelle interdite (réservée aux commandes)',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'vente', 1)$$, 'AURA:mouvement_interdit');
select tests.throws('perte avec quantité négative refusée',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'perte', -1)$$, 'AURA:mouvement_interdit');
select tests.throws('ajustement sans motif refusé',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'ajustement', -1)$$, 'AURA:motif_obligatoire');
select tests.throws('perte supérieure au stock refusée',
  $$select public.admin_record_stock_movement(current_setting('t.asad')::uuid, 'perte', 5)$$, 'AURA:stock_insuffisant');
select tests.throws('le stock ne se modifie pas directement, même par un administrateur',
  $$update public.inventory set on_hand = 100$$, '42501');

-- ---- Commandes et stock suivi ----
reset role;
select tests.login(null);
set role service_role;
select tests.throws('commande au-delà du stock suivi refusée (4 > 3)',
  $$select tests.commande('stock-trop', '[{"sku":"LATTAFA-ASAD-100","qty":4}]')$$, 'AURA:stock_insuffisant');
select set_config('t.s1', tests.commande('stock-1', '[{"sku":"LATTAFA-ASAD-100","qty":2}]')::text, false);
select tests.ok('commande dans la limite du stock acceptée', current_setting('t.s1')::jsonb ->> 'status' = 'en_attente');
select tests.ok('format non suivi : commande possible (fonctionnement actuel)',
  (tests.commande('stock-non-suivi', '[{"sku":"LATTAFA-KHAMRAH-100","qty":10}]') ->> 'status') = 'en_attente');

reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('transition interdite : en attente → livrée',
  $$select public.admin_set_order_status((current_setting('t.s1')::jsonb ->> 'order_id')::uuid, 'livree')$$, 'AURA:transition_interdite');
select tests.lives('confirmation par le rôle « vente »',
  $$select public.admin_set_order_status((current_setting('t.s1')::jsonb ->> 'order_id')::uuid, 'confirmee')$$);
select tests.ok('le rôle « vente » consulte le stock (lecture seule)',
  (select reserved from public.inventory where variant_id = current_setting('t.asad')::uuid) = 2);
reset role;
select tests.ok('confirmation : 2 flacons réservés', (select on_hand = 3 and reserved = 2 from public.inventory
  where variant_id = current_setting('t.asad')::uuid));
select tests.ok('disponibilité publique : « stock_limite » (1 restant)',
  (select availability from public.variant_availability() where variant_id = current_setting('t.asad')::uuid) = 'stock_limite');
select tests.login(null);
set role service_role;
select tests.throws('commande au-delà du stock disponible (réservations déduites) refusée',
  $$select tests.commande('stock-2', '[{"sku":"LATTAFA-ASAD-100","qty":2}]')$$, 'AURA:stock_insuffisant');

reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('annulation sans motif refusée',
  $$select public.admin_set_order_status((current_setting('t.s1')::jsonb ->> 'order_id')::uuid, 'annulee')$$, 'AURA:motif_obligatoire');
select tests.lives('annulation avec motif',
  $$select public.admin_set_order_status((current_setting('t.s1')::jsonb ->> 'order_id')::uuid, 'annulee', 'Test : client injoignable')$$);
reset role;
select tests.ok('annulation : réservation libérée', (select on_hand = 3 and reserved = 0 from public.inventory
  where variant_id = current_setting('t.asad')::uuid));
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('une commande annulée ne peut plus changer',
  $$select public.admin_set_order_status((current_setting('t.s1')::jsonb ->> 'order_id')::uuid, 'confirmee')$$, 'AURA:transition_interdite');
reset role;

-- ---- Circuit complet : confirmée → préparation → expédiée → livrée ----
select tests.login(null);
set role service_role;
select set_config('t.s3', tests.commande('stock-3', '[{"sku":"LATTAFA-ASAD-100","qty":1}]')::text, false);
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('confirmée', $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'confirmee')$$);
select tests.lives('en préparation', $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'en_preparation')$$);
select tests.throws('livraison à domicile : pas de « prête au retrait »',
  $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'prete_retrait')$$, 'AURA:transition_interdite');
select tests.lives('expédiée', $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'expediee')$$);
reset role;
select tests.ok('expédition : 1 flacon sorti, réservation consommée',
  (select on_hand = 2 and reserved = 0 from public.inventory where variant_id = current_setting('t.asad')::uuid));
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.lives('livrée', $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'livree')$$);
select tests.throws('livrée : statut final',
  $$select public.admin_set_order_status((current_setting('t.s3')::jsonb ->> 'order_id')::uuid, 'annulee', 'test')$$, 'AURA:transition_interdite');
reset role;
select tests.ok('livraison : pas de seconde sortie de stock',
  (select on_hand = 2 and reserved = 0 from public.inventory where variant_id = current_setting('t.asad')::uuid));
select tests.ok('stock = somme exacte des mouvements',
  (select i.on_hand = coalesce(sum(m.delta_on_hand), 0) and i.reserved = coalesce(sum(m.delta_reserved), 0)
     from public.inventory i left join public.stock_movements m on m.variant_id = i.variant_id
    where i.variant_id = current_setting('t.asad')::uuid group by i.on_hand, i.reserved));
select tests.ok('historique complet des statuts (5 étapes)',
  (select count(*) from public.order_status_history where order_id = (current_setting('t.s3')::jsonb ->> 'order_id')::uuid) = 5);
select tests.throws('les mouvements de stock ne peuvent pas être modifiés',
  $$update public.stock_movements set delta_on_hand = 100$$, 'AURA:journal_non_modifiable%');
select tests.throws('les mouvements de stock ne peuvent pas être supprimés',
  $$delete from public.stock_movements$$, 'AURA:journal_non_modifiable%');
select tests.throws('le stock ne peut pas devenir négatif (contrainte)',
  $$update public.inventory set on_hand = -1 where variant_id = current_setting('t.asad')::uuid$$, '23514');

-- ---- Livraison sur devis (CEDEAO) ----
select tests.login(null);
set role service_role;
select set_config('t.s4', tests.commande('stock-cedeao', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]',
  'Autre pays de la CEDEAO', 'wave', null, '+225 07 00 00 00 00')::text, false);
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('« à chiffrer » ne peut pas être confirmée avant les frais',
  $$select public.admin_set_order_status((current_setting('t.s4')::jsonb ->> 'order_id')::uuid, 'confirmee')$$, 'AURA:transition_interdite');
select tests.lives('frais de livraison fixés (15 000, fictif)',
  $$select public.admin_set_delivery_fee((current_setting('t.s4')::jsonb ->> 'order_id')::uuid, 15000)$$);
reset role;
select tests.ok('total recalculé : 19 500 + 15 000 = 34 500, statut « en_attente »',
  (select total_xof = 34500 and status = 'en_attente' from public.orders
    where id = (current_setting('t.s4')::jsonb ->> 'order_id')::uuid));

-- ---- Prix modifié par un administrateur « gestion » ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.throws('rôle « vente » : ne change pas les prix',
  $$select public.admin_set_variant_price(current_setting('t.asad')::uuid, 1)$$, 'AURA:acces_refuse');
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select tests.throws('prix promotionnel supérieur au prix refusé',
  $$select public.admin_set_variant_price(current_setting('t.asad')::uuid, 16000, 17000)$$, '23514');
select tests.lives('rôle « gestion » : changement de prix (16 000 → 16 000, promotion 15 000)',
  $$select public.admin_set_variant_price(current_setting('t.asad')::uuid, 16000, 15000, true)$$);
reset role;
select tests.ok('changement de prix tracé avec son auteur',
  (select changed_by = 'd0000000-0000-4000-8000-00000000000d' and promo_xof = 15000 from public.variant_price_history
    where variant_id = current_setting('t.asad')::uuid order by id desc limit 1));
update public.product_variants set promo_xof = null where id = current_setting('t.asad')::uuid;   -- retour à l'état p15
update public.order_protection_settings set hold_max_share_per_variant = 50;                      -- réglage proposé
