-- Catalogue importé : contenu, prix p15, idempotence de l'import.
reset role;
select set_config('tests.file', '10_catalogue', false);

select tests.ok('40 produits actifs', (select count(*) from public.products where is_active) = 40);
select tests.ok('51 formats actifs', (select count(*) from public.product_variants where is_active) = 51);
select tests.ok('22 marques actives', (select count(*) from public.brands where is_active) = 22);
select tests.ok('aucune huile d''exemple importée', not exists (select 1 from public.products where id like 'huile-%'));
select tests.ok('aucun format découverte importé', not exists (select 1 from public.product_variants where is_discovery));
select tests.ok('tous les prix restent des prix de démonstration', not exists (select 1 from public.product_variants where not price_is_demo));
select tests.ok('Khamrah 100 ml = 19 500 FCFA', (select price_xof from public.product_variants where sku = 'LATTAFA-KHAMRAH-100') = 19500);
select tests.ok('Layton 75 ml = 167 500 FCFA', (select price_xof from public.product_variants where sku = 'PDM-LAYTON-75') = 167500);
select tests.ok('aucune promotion (comme p15)', not exists (select 1 from public.product_variants where promo_xof is not null));

-- Idempotence : l'import a été exécuté deux fois avant ces tests.
select tests.ok('aucun SKU en double', (select count(*) = count(distinct sku) from public.product_variants));
select tests.ok('aucun couple produit/contenance en double',
  (select count(*) = count(distinct (product_id, ml)) from public.product_variants));
select tests.ok('2e import : mêmes formats, mêmes identifiants internes',
  (select count(*) from tests.catalogue_snapshot s join public.product_variants v on v.sku = s.sku and v.id = s.variant_id) = 51
  and (select count(*) from public.product_variants) = 51);
select tests.ok('2e import : historique des prix inchangé (1 ligne par format)',
  (select count(*) from public.variant_price_history) = 51
  and not exists (select 1 from tests.catalogue_snapshot s
                   where s.history_rows <> (select count(*) from public.variant_price_history h where h.variant_id = s.variant_id)));

-- Stock : rien d'inventé
select tests.ok('51 lignes de stock, toutes « non suivi » et à 0',
  (select count(*) from public.inventory) = 51
  and not exists (select 1 from public.inventory where is_tracked or on_hand <> 0 or reserved <> 0));
select tests.ok('aucun mouvement de stock', not exists (select 1 from public.stock_movements));

-- Livraison et paiement
select tests.ok('4 zones de livraison', (select count(*) from public.delivery_zones where is_active) = 4);
select tests.ok('CEDEAO : sur devis et hors Sénégal',
  (select fee_xof is null and is_international from public.delivery_zones where id = 'cedeao'));
select tests.ok('Retrait en boutique : gratuit', (select fee_xof = 0 and is_pickup from public.delivery_zones where id = 'boutique'));
select tests.ok('3 moyens de paiement, paiement à la livraison réservé au Sénégal',
  (select count(*) from public.payment_methods where is_active) = 3
  and (select senegal_only from public.payment_methods where id = 'livraison'));
