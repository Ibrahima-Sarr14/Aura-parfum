-- Accès publics et privés : visiteur (anon) et client connecté sans droit d'administration.
reset role;
select set_config('tests.file', '20_acces_public', false);

-- Données fictives : un produit retiré du catalogue (inactif).
insert into public.brands (id, name) values ('marque-test', 'Marque Test');
insert into public.products (id, brand_id, name, is_active) values ('produit-test-retire', 'marque-test', 'Produit Test Retiré', false);
insert into public.product_variants (product_id, sku, ml, price_xof, is_active)
  values ('produit-test-retire', 'PRODUIT-TEST-RETIRE-50', 50, 10000, false);

-- ---------------- Visiteur ----------------
select tests.login(null);
set role anon;

select tests.ok('visiteur : lit les 40 produits actifs', (select count(*) from public.products) = 40);
select tests.ok('visiteur : lit les 51 formats actifs', (select count(*) from public.product_variants) = 51);
select tests.ok('visiteur : ne voit pas un produit retiré',
  not exists (select 1 from public.products where id = 'produit-test-retire')
  and not exists (select 1 from public.product_variants where sku = 'PRODUIT-TEST-RETIRE-50'));
select tests.ok('visiteur : lit zones de livraison et moyens de paiement',
  (select count(*) from public.delivery_zones) = 4 and (select count(*) from public.payment_methods) = 3);
select tests.ok('visiteur : disponibilité sans quantités (51 formats « non suivi »)',
  (select count(*) from public.variant_availability() where availability = 'non_suivi') = 51);

select tests.throws('visiteur : ne peut pas modifier un prix',
  $$update public.product_variants set price_xof = 1 where sku = 'LATTAFA-KHAMRAH-100'$$, '42501');
select tests.throws('visiteur : ne peut pas créer de format',
  $$insert into public.product_variants (product_id, sku, ml, price_xof) values ('lattafa-khamrah', 'LATTAFA-KHAMRAH-5', 5, 1)$$, '42501');
select tests.throws('visiteur : ne peut pas supprimer un produit',
  $$delete from public.products where id = 'lattafa-khamrah'$$, '42501');
select tests.throws('visiteur : ne peut pas changer des frais de livraison',
  $$update public.delivery_zones set fee_xof = 0$$, '42501');
select tests.throws('visiteur : n''insère pas de commande directement',
  $$insert into public.orders (order_number, idempotency_key, request_hash, customer_id, status, payment_method, delivery_zone_id, subtotal_xof, total_xof, prices_were_demo, delivery_snapshot)
    values ('AUR-2026-999999', gen_random_uuid(), 'x', gen_random_uuid(), 'livree', 'wave', 'dakar', 1, 1, false, '{}')$$, '42501');
select tests.throws('visiteur : ne lit pas les commandes', $$select * from public.orders$$, '42501');
select tests.throws('visiteur : ne lit pas les lignes de commande', $$select * from public.order_items$$, '42501');
select tests.throws('visiteur : ne lit pas les clients', $$select * from public.customers$$, '42501');
select tests.throws('visiteur : ne lit pas le stock', $$select * from public.inventory$$, '42501');
select tests.throws('visiteur : ne lit pas les mouvements de stock', $$select * from public.stock_movements$$, '42501');
select tests.throws('visiteur : ne lit pas l''historique des prix', $$select * from public.variant_price_history$$, '42501');
select tests.throws('visiteur : ne lit pas les administrateurs', $$select * from public.admin_users$$, '42501');
select tests.throws('visiteur : ne peut pas appeler place_order (réservé au serveur)',
  $$select tests.commande('anon-1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]')$$, '42501');
select tests.throws('visiteur : ne peut pas changer un statut',
  $$select public.admin_set_order_status(gen_random_uuid(), 'livree')$$, '42501');
select tests.throws('visiteur : ne peut pas toucher au stock',
  $$select public._apply_stock_movement((select id from public.product_variants limit 1), 'reception', 100, 0)$$, '42501');
select tests.throws('visiteur : ne peut pas utiliser la séquence des numéros',
  $$select nextval('public.order_number_seq')$$, '42501');

-- ---------------- Client connecté, non administrateur ----------------
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;

select tests.throws('client : ne peut pas modifier un prix',
  $$update public.product_variants set price_xof = 1 where sku = 'LATTAFA-KHAMRAH-100'$$, '42501');
select tests.throws('client : ne peut pas modifier un prix par la fonction d''administration',
  $$select public.admin_set_variant_price((select id from public.product_variants where sku = 'LATTAFA-KHAMRAH-100'), 1)$$,
  'AURA:acces_refuse');
select tests.throws('client : n''insère pas de commande directement',
  $$insert into public.orders (order_number, idempotency_key, request_hash, customer_id, status, payment_method, delivery_zone_id, subtotal_xof, total_xof, prices_were_demo, delivery_snapshot)
    values ('AUR-2026-999998', gen_random_uuid(), 'x', gen_random_uuid(), 'en_attente', 'wave', 'dakar', 1, 1, false, '{}')$$, '42501');
select tests.throws('client : n''insère pas de ligne de commande',
  $$insert into public.order_items (order_id, variant_id, product_id, product_name, brand_name, sku, ml, unit_price_xof, list_price_xof, price_was_demo, quantity, line_total_xof)
    values (gen_random_uuid(), gen_random_uuid(), 'x', 'x', 'x', 'X', 1, 1, 1, false, 1, 1)$$, '42501');
select tests.throws('client : ne modifie pas une commande', $$update public.orders set status = 'livree'$$, '42501');
select tests.throws('client : ne peut pas appeler place_order directement',
  $$select tests.commande('client-1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]')$$, '42501');
select tests.throws('client : ne modifie pas le stock', $$update public.inventory set on_hand = 99$$, '42501');
select tests.throws('client : n''écrit pas de mouvement de stock',
  $$insert into public.stock_movements (variant_id, reason, delta_on_hand) values ((select id from public.product_variants limit 1), 'reception', 5)$$, '42501');
select tests.throws('client : mouvement de stock par la fonction d''administration refusé',
  $$select public.admin_record_stock_movement((select id from public.product_variants limit 1), 'reception', 5)$$, 'AURA:acces_refuse');
select tests.ok('client : ne voit aucune ligne de stock', (select count(*) from public.inventory) = 0);
select tests.ok('client : ne voit pas l''historique des prix', (select count(*) from public.variant_price_history) = 0);
select tests.throws('client : ne peut pas se déclarer administrateur',
  $$insert into public.admin_users (user_id, role) values ('a0000000-0000-4000-8000-00000000000a', 'proprietaire')$$, '42501');
select tests.ok('client : n''est pas administrateur', not public.is_admin('vente'));

reset role;
select tests.ok('les prix n''ont pas changé', (select price_xof from public.product_variants where sku = 'LATTAFA-KHAMRAH-100') = 19500
  and (select count(*) from public.variant_price_history h join public.product_variants v on v.id = h.variant_id where v.sku = 'LATTAFA-KHAMRAH-100') = 1);
