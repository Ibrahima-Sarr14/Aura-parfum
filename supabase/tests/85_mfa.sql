-- Double authentification des administrateurs (migration 11) : is_admin()
-- exige un jeton aal2. Jetons SIMULÉS (request.jwt.claims, comme PostgREST) :
-- l'émission réelle de la revendication « aal » par Supabase Auth n'est pas
-- testée ici (à vérifier sur le projet de test).
reset role;
select set_config('tests.file', '85_mfa', false);
insert into auth.users (id, email) values ('f0000000-0000-4000-8000-00000000000f', 'proprietaire@exemple.test')
on conflict (id) do nothing;
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true),
  ('f0000000-0000-4000-8000-00000000000f', 'proprietaire', true)
on conflict (user_id) do nothing;
update public.admin_users set is_active = false where user_id = 'e0000000-0000-4000-8000-00000000000e';

-- Deux commandes fictives : cliente A (compte) et un invité.
select tests.login(null);
set role service_role;
select set_config('t.ma', tests.commande('mfa-a', (select jsonb_build_array(jsonb_build_object('sku', current_setting('t.libre'), 'qty', 1))),
                                         p_user => 'a0000000-0000-4000-8000-00000000000a')::text, false);
select set_config('t.mg', tests.commande('mfa-g', (select jsonb_build_array(jsonb_build_object('sku', current_setting('t.libre'), 'qty', 1))))::text, false);
reset role;
select set_config('t.var', (select id::text from public.product_variants where sku = current_setting('t.s3')), false);  -- format déjà suivi (80)

-- ---- Administrateur « vente » ----
select tests.login('c0000000-0000-4000-8000-00000000000c', 'aal1');
set role authenticated;
select tests.ok('vente, aal1 : is_admin faux', not public.is_admin('vente'));
select tests.throws('vente, aal1 : changement de statut refusé',
  $$select public.admin_set_order_status((current_setting('t.mg')::jsonb ->> 'order_id')::uuid, 'confirmee')$$, 'AURA:acces_refuse');
select tests.throws('vente, aal1 : libération des réservations refusée', $$select public.admin_release_expired_reservations()$$, 'AURA:acces_refuse');
select tests.ok('vente, aal1 : aucune commande d''autrui, aucun client, aucun stock visibles',
  (select count(*) from public.orders) = 0 and (select count(*) from public.customers) = 0
  and (select count(*) from public.inventory) = 0 and (select count(*) from public.stock_reservations) = 0);
select tests.ok('vente, aal1 : lit sa propre ligne d''administrateur (pour proposer la double authentification)',
  (select count(*) from public.admin_users) = 1);
reset role;
select tests.login('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.ok('vente, jeton sans revendication aal : traité comme aal1', not public.is_admin('vente'));
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000c","role":"authenticated","aal":"AAL2"}', false);
set role authenticated;
select tests.ok('vente, valeur « AAL2 » (casse différente) : refusée', not public.is_admin('vente'));
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal3"}', false);
set role authenticated;
select tests.ok('vente, valeur inconnue « aal3 » : refusée', not public.is_admin('vente'));
reset role;
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select tests.ok('vente, aal2 : is_admin vrai pour « vente », faux pour « gestion »', public.is_admin('vente') and not public.is_admin('gestion'));
select tests.lives('vente, aal2 : confirmation acceptée',
  $$select public.admin_set_order_status((current_setting('t.mg')::jsonb ->> 'order_id')::uuid, 'confirmee')$$);
select tests.ok('vente, aal2 : voit les commandes et les clients', (select count(*) from public.orders) > 1 and (select count(*) from public.customers) > 1);
select tests.throws('vente, aal2 : mouvement de stock (rôle gestion) refusé',
  $$select public.admin_record_stock_movement(current_setting('t.var')::uuid, 'reception', 1, 'Test MFA', null)$$, 'AURA:acces_refuse');
reset role;

-- ---- Administrateur « gestion » ----
select tests.login('d0000000-0000-4000-8000-00000000000d', 'aal1');
set role authenticated;
select tests.throws('gestion, aal1 : mouvement de stock refusé',
  $$select public.admin_record_stock_movement(current_setting('t.var')::uuid, 'reception', 1, 'Test MFA', null)$$, 'AURA:acces_refuse');
select tests.throws('gestion, aal1 : changement de prix refusé',
  $$select public.admin_set_variant_price(current_setting('t.var')::uuid, 1, null, true)$$, 'AURA:acces_refuse');
select tests.ok('gestion, aal1 : ni historique des prix ni mouvements visibles',
  (select count(*) from public.variant_price_history) = 0 and (select count(*) from public.stock_movements) = 0);
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select tests.lives('gestion, aal2 : mouvement de stock accepté',
  $$select public.admin_record_stock_movement(current_setting('t.var')::uuid, 'reception', 1, 'Test MFA', null)$$);
select tests.ok('gestion, aal2 : voit les mouvements', (select count(*) from public.stock_movements) > 0);
reset role;

-- ---- Administrateur désactivé, client sans rôle ----
select tests.login_admin('e0000000-0000-4000-8000-00000000000e');
set role authenticated;
select tests.ok('administrateur désactivé, aal2 : aucun droit', not public.is_admin('vente'));
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a', 'aal2');
set role authenticated;
select tests.ok('client avec double authentification (aal2) : toujours pas administrateur', not public.is_admin('vente'));
select tests.throws('client aal2 : changement de statut refusé',
  $$select public.admin_set_order_status((current_setting('t.mg')::jsonb ->> 'order_id')::uuid, 'annulee', 'test')$$, 'AURA:acces_refuse');
select tests.throws('client aal2 : anonymisation refusée',
  $$select public.admin_anonymize_customer(gen_random_uuid(), 'test')$$, 'AURA:acces_refuse');
select tests.ok('client aal2 : ne voit que SA commande et SA fiche',
  (select count(*) from public.orders) = (select count(*) from public.orders o join public.customers c on c.id = o.customer_id
                                            where c.auth_user_id = 'a0000000-0000-4000-8000-00000000000a')
  and (select count(*) from public.orders) >= 1
  and (select count(*) from public.customers) = 1);
select tests.throws('client aal2 : ne s''inscrit pas administrateur',
  $$insert into public.admin_users (user_id, role) values ('a0000000-0000-4000-8000-00000000000a', 'proprietaire')$$, '42501');
reset role;
select tests.login('b0000000-0000-4000-8000-00000000000b', 'aal1');
set role authenticated;
select tests.ok('client B : ne voit pas la commande de la cliente A ni celle de l''invité',
  not exists (select 1 from public.orders where id in ((current_setting('t.ma')::jsonb ->> 'order_id')::uuid,
                                                       (current_setting('t.mg')::jsonb ->> 'order_id')::uuid)));
reset role;

-- ---- Code : toutes les fonctions admin_* passent par is_admin ----
select tests.ok('is_admin exige la valeur exacte aal2',
  (select prosrc from pg_proc where proname = 'is_admin') like '%''aal2''%');
