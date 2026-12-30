-- Création des commandes par place_order (rôle service_role = future fonction serveur).
reset role;
select set_config('tests.file', '30_commandes', false);
select tests.login(null);
set role service_role;

-- ---- Commande simple ----
select set_config('t.c1', tests.commande('c1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]')::text, false);
select tests.ok('un parfum, Dakar : 19 500 + 3 000 = 22 500',
  (current_setting('t.c1')::jsonb ->> 'total_xof')::int = 22500
  and (current_setting('t.c1')::jsonb ->> 'delivery_fee_xof')::int = 3000);
select tests.ok('statut initial « en_attente »', current_setting('t.c1')::jsonb ->> 'status' = 'en_attente');
select tests.ok('numéro attribué par le serveur', (current_setting('t.c1')::jsonb ->> 'order_number') ~ '^AUR-[0-9]{4}-[0-9]{6}$');
select tests.ok('commande marquée « prix de démonstration »', (current_setting('t.c1')::jsonb ->> 'prices_were_demo')::boolean);

-- ---- Tentative de fraude sur le prix ----
select set_config('t.fraude', tests.commande('fraude',
  '[{"sku":"LATTAFA-KHAMRAH-100","qty":1,"price":1,"price_xof":1,"unit_price_xof":1,"total":1}]')::text, false);
select tests.ok('prix envoyé par le client ignoré (19 500 appliqué)',
  (current_setting('t.fraude')::jsonb -> 'items' -> 0 ->> 'unit_price_xof')::int = 19500
  and (current_setting('t.fraude')::jsonb ->> 'total_xof')::int = 22500);

-- ---- Plusieurs parfums, formats et quantités (même cas que les tests p15) ----
select set_config('t.c2', tests.commande('c2',
  '[{"sku":"PDM-LAYTON-75","qty":2},{"sku":"PDM-LAYTON-125","qty":1},{"sku":"DIPTYQUE-PHILOSYKOS-100","qty":3},{"sku":"LATTAFA-KHAMRAH-100","qty":1}]',
  'Saint-Louis')::text, false);
select tests.ok('plusieurs formats, Saint-Louis : 831 500 + 5 000 = 836 500',
  (current_setting('t.c2')::jsonb ->> 'subtotal_xof')::int = 831500
  and (current_setting('t.c2')::jsonb ->> 'total_xof')::int = 836500
  and jsonb_array_length(current_setting('t.c2')::jsonb -> 'items') = 4);

-- ---- Lignes en double fusionnées ----
select set_config('t.c3', tests.commande('c3',
  '[{"sku":"LATTAFA-ASAD-100","qty":1},{"sku":"LATTAFA-ASAD-100","qty":2}]')::text, false);
select tests.ok('lignes identiques fusionnées (1 ligne × 3)',
  jsonb_array_length(current_setting('t.c3')::jsonb -> 'items') = 1
  and (current_setting('t.c3')::jsonb -> 'items' -> 0 ->> 'quantity')::int = 3);

-- ---- Commandes répétées (idempotence) ----
select set_config('t.n_avant', (select count(*) from public.orders)::text, false);
select set_config('t.c1bis', tests.commande('c1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]')::text, false);
select tests.ok('même clé, même contenu : même commande, aucun doublon',
  current_setting('t.c1bis')::jsonb ->> 'order_id' = current_setting('t.c1')::jsonb ->> 'order_id'
  and (current_setting('t.c1bis')::jsonb ->> 'replay')::boolean
  and (select count(*) from public.orders)::text = current_setting('t.n_avant'));
select tests.throws('même clé, autre contenu : refusé',
  $$select tests.commande('c1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":2}]')$$, 'AURA:idempotence_conflit');
select tests.throws('clé d''idempotence absente : refusée',
  $$select public.place_order(null, '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', '{"full_name":"Client Test","phone":"770000000"}', '{"city":"Dakar","district":"Q","address":"Adresse 12"}', 'wave')$$,
  'AURA:idempotence_absente');

-- ---- Données invalides ----
select tests.throws('panier vide', $$select tests.commande('inv1', '[]')$$, 'AURA:panier_vide');
select tests.throws('panier qui n''est pas une liste', $$select tests.commande('inv2', '{"sku":"LATTAFA-KHAMRAH-100"}')$$, 'AURA:panier_vide');
select tests.throws('quantité 0', $$select tests.commande('inv3', '[{"sku":"LATTAFA-KHAMRAH-100","qty":0}]')$$, 'AURA:quantite_invalide');
select tests.throws('quantité 11', $$select tests.commande('inv4', '[{"sku":"LATTAFA-KHAMRAH-100","qty":11}]')$$, 'AURA:quantite_invalide');
select tests.throws('quantité décimale', $$select tests.commande('inv5', '[{"sku":"LATTAFA-KHAMRAH-100","qty":2.5}]')$$, 'AURA:quantite_invalide');
select tests.throws('quantité en texte', $$select tests.commande('inv6', '[{"sku":"LATTAFA-KHAMRAH-100","qty":"2"}]')$$, 'AURA:quantite_invalide');
select tests.throws('quantité absente', $$select tests.commande('inv7', '[{"sku":"LATTAFA-KHAMRAH-100"}]')$$, 'AURA:quantite_invalide');
select tests.throws('quantité négative', $$select tests.commande('inv8', '[{"sku":"LATTAFA-KHAMRAH-100","qty":-1}]')$$, 'AURA:quantite_invalide');
select tests.throws('lignes fusionnées au-delà de 10', $$select tests.commande('inv9', '[{"sku":"LATTAFA-KHAMRAH-100","qty":6},{"sku":"LATTAFA-KHAMRAH-100","qty":5}]')$$, 'AURA:quantite_invalide');
select tests.throws('SKU inconnu', $$select tests.commande('inv10', '[{"sku":"INEXISTANT-100","qty":1}]')$$, 'AURA:article_indisponible');
select tests.throws('format retiré du catalogue', $$select tests.commande('inv11', '[{"sku":"PRODUIT-TEST-RETIRE-50","qty":1}]')$$, 'AURA:article_indisponible');
select tests.throws('identifiant de format mal formé', $$select tests.commande('inv12', '[{"variant_id":"1 or 1=1","qty":1}]')$$, 'AURA:article_indisponible');
select tests.throws('ville inconnue', $$select tests.commande('inv13', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Paris')$$, 'AURA:ville_inconnue');
select tests.throws('moyen de paiement inconnu', $$select tests.commande('inv14', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Dakar', 'carte')$$, 'AURA:paiement_inconnu');
select tests.throws('paiement à la livraison refusé hors Sénégal',
  $$select tests.commande('inv15', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Autre pays de la CEDEAO', 'livraison', null, '+225 07 00 00 00 00')$$,
  'AURA:paiement_indisponible_zone');
select tests.throws('téléphone sénégalais invalide', $$select tests.commande('inv16', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Dakar', 'wave', null, '123')$$, 'AURA:telephone_invalide');
select tests.throws('adresse manquante (livraison)', $$select tests.commande('inv17', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Dakar', 'wave', null, '77 000 00 00', '')$$, 'AURA:adresse_invalide');
select tests.throws('nom trop court',
  $$select public.place_order(tests.cle('inv18'), '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', '{"full_name":"A","phone":"770000000"}', '{"city":"Dakar","district":"Q","address":"Adresse 12"}', 'wave')$$,
  'AURA:nom_invalide');
select tests.ok('aucune commande créée par les essais invalides',
  not exists (select 1 from public.orders o where o.idempotency_key in (
    select tests.cle('inv' || g) from generate_series(1, 18) g)));

-- ---- Retrait en boutique et CEDEAO ----
select set_config('t.c4', tests.commande('c4', '[{"sku":"LATTAFA-ASAD-100","qty":1}]',
  'Retrait en boutique — Parcelles Assainies', 'livraison', null, '77 000 00 00', '')::text, false);
select tests.ok('retrait en boutique : sans adresse, frais 0, total 16 000',
  (current_setting('t.c4')::jsonb ->> 'total_xof')::int = 16000
  and (current_setting('t.c4')::jsonb ->> 'delivery_fee_xof')::int = 0);
select set_config('t.c5', tests.commande('c5', '[{"sku":"LATTAFA-ASAD-100","qty":1}]',
  'Autre pays de la CEDEAO', 'wave', null, '+225 07 00 00 00 00')::text, false);
select tests.ok('CEDEAO : « à chiffrer », frais inconnus, total hors livraison',
  current_setting('t.c5')::jsonb ->> 'status' = 'a_chiffrer'
  and current_setting('t.c5')::jsonb ->> 'delivery_fee_xof' is null
  and (current_setting('t.c5')::jsonb ->> 'total_xof')::int = 16000);

-- ---- Historisation des prix ----
reset role;
select tests.throws('une ligne de commande ne peut pas être modifiée',
  $$update public.order_items set unit_price_xof = 1$$, 'AURA:journal_non_modifiable%');
update public.product_variants set price_xof = 25000 where sku = 'LATTAFA-KHAMRAH-100';
select tests.ok('changer le prix du catalogue ne change pas une commande passée',
  (select unit_price_xof from public.order_items i join public.orders o on o.id = i.order_id
    where o.id = (current_setting('t.c1')::jsonb ->> 'order_id')::uuid) = 19500
  and (select total_xof from public.orders where id = (current_setting('t.c1')::jsonb ->> 'order_id')::uuid) = 22500);
select tests.ok('le changement de prix est historisé',
  (select count(*) from public.variant_price_history h join public.product_variants v on v.id = h.variant_id
    where v.sku = 'LATTAFA-KHAMRAH-100') = 2);
update public.product_variants set price_xof = 19500 where sku = 'LATTAFA-KHAMRAH-100';  -- retour au prix p15
select tests.throws('l''historique des prix ne peut pas être effacé',
  $$delete from public.variant_price_history$$, 'AURA:journal_non_modifiable%');
select tests.ok('chaque commande a son historique de statut initial',
  not exists (select 1 from public.orders o where not exists (
    select 1 from public.order_status_history h where h.order_id = o.id and h.from_status is null)));
select tests.ok('cohérence des montants de toutes les commandes',
  not exists (select 1 from public.orders o
    where o.subtotal_xof <> (select sum(line_total_xof) from public.order_items i where i.order_id = o.id)));
