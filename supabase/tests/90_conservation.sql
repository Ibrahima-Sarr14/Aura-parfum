-- Conservation des données clients (migration 11) : anonymisation MANUELLE
-- par le propriétaire (aal2). Rien n'est planifié ; aucune commande supprimée.
reset role;
select set_config('tests.file', '90_conservation', false);
insert into auth.users (id, email) values ('f0000000-0000-4000-8000-00000000000f', 'proprietaire@exemple.test')
on conflict (id) do nothing;
insert into public.admin_users (user_id, role, is_active) values
  ('c0000000-0000-4000-8000-00000000000c', 'vente', true),
  ('d0000000-0000-4000-8000-00000000000d', 'gestion', true),
  ('f0000000-0000-4000-8000-00000000000f', 'proprietaire', true)
on conflict (user_id) do nothing;

create function tests.une(p_cle text, p_user uuid default null) returns jsonb language sql as $$
  select tests.commande(p_cle, jsonb_build_array(jsonb_build_object('sku', current_setting('t.libre'), 'qty', 2)),
                        p_user => p_user, p_tel => '77 555 44 33', p_adresse => 'Rue privée 7, porte bleue')
$$;
grant execute on function tests.une(text, uuid) to service_role;

select tests.login(null);
set role service_role;
select set_config('t.g1', tests.une('cons-1')::text, false);
select set_config('t.ga', tests.une('cons-a', 'a0000000-0000-4000-8000-00000000000a')::text, false);
reset role;
select set_config('t.c1', (select customer_id::text from public.orders where id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid), false);
select set_config('t.ca', (select customer_id::text from public.orders where id = (current_setting('t.ga')::jsonb ->> 'order_id')::uuid), false);

-- ---- Droits ----
select tests.login('f0000000-0000-4000-8000-00000000000f', 'aal1');
set role authenticated;
select tests.throws('propriétaire sans double authentification (aal1) : refusé',
  $$select public.admin_anonymize_customer(current_setting('t.c1')::uuid, 'Demande d''effacement')$$, 'AURA:acces_refuse');
reset role;
select tests.login_admin('d0000000-0000-4000-8000-00000000000d');
set role authenticated;
select tests.throws('gestion (aal2) : refusé, propriétaire seulement',
  $$select public.admin_anonymize_customer(current_setting('t.c1')::uuid, 'Demande d''effacement')$$, 'AURA:acces_refuse');
select tests.throws('gestion (aal2) : traitement par lot refusé',
  $$select public.admin_anonymize_inactive_customers(interval '2 years')$$, 'AURA:acces_refuse');
reset role;
select tests.login(null);
set role anon;
select tests.throws('visiteur : ne lit pas le journal de conservation', $$select * from public.data_retention_log$$, '42501');
reset role;

-- ---- Garde-fous ----
select tests.login_admin('f0000000-0000-4000-8000-00000000000f');
set role authenticated;
select tests.throws('commande en cours (en attente) : anonymisation refusée',
  $$select public.admin_anonymize_customer(current_setting('t.c1')::uuid, 'Demande d''effacement')$$, 'AURA:commande_en_cours');
select tests.throws('client avec compte actif : refusé (le compte se supprime d''abord)',
  $$select public.admin_anonymize_customer(current_setting('t.ca')::uuid, 'Demande d''effacement')$$, 'AURA:compte_actif');
select tests.throws('motif obligatoire',
  $$select public.admin_anonymize_customer(current_setting('t.c1')::uuid, ' ')$$, 'AURA:motif_obligatoire');
select tests.throws('lot : durée inférieure à 30 jours refusée',
  $$select public.admin_anonymize_inactive_customers(interval '7 days', true)$$, 'AURA:duree_invalide');
reset role;

-- ---- Anonymisation d'un invité dont la commande est livrée ----
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select public.admin_set_order_status((current_setting('t.g1')::jsonb ->> 'order_id')::uuid, 'confirmee');
select public.admin_set_order_status((current_setting('t.g1')::jsonb ->> 'order_id')::uuid, 'en_preparation');
select public.admin_set_order_status((current_setting('t.g1')::jsonb ->> 'order_id')::uuid, 'expediee');
select public.admin_set_order_status((current_setting('t.g1')::jsonb ->> 'order_id')::uuid, 'livree');
reset role;
select set_config('t.avant', (select row(subtotal_xof, delivery_fee_xof, total_xof, status, order_number)::text
                               from public.orders where id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid), false);
select set_config('t.lignes', (select count(*)::text from public.order_items where order_id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid), false);
select set_config('t.hist', (select count(*)::text from public.order_status_history where order_id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid), false);

select tests.login_admin('f0000000-0000-4000-8000-00000000000f');
set role authenticated;
select tests.ok('commande livrée : anonymisation acceptée (1 commande)',
  public.admin_anonymize_customer(current_setting('t.c1')::uuid, 'Demande d''effacement (test)') = 1);
select tests.ok('second appel : rien à faire (0)',
  public.admin_anonymize_customer(current_setting('t.c1')::uuid, 'Demande d''effacement (test)') = 0);
select tests.ok('journal : une entrée, sans donnée personnelle, visible du propriétaire',
  (select count(*) from public.data_retention_log where customer_id = current_setting('t.c1')::uuid) = 1
  and not exists (select 1 from public.data_retention_log where reason like '%77%' or reason like '%Rue%'));
reset role;
select tests.ok('fiche client : nom, téléphone, e-mail et adresse remplacés',
  (select full_name = 'Client anonymisé' and phone = '000000' and email is null and address is null and anonymized_at is not null
     from public.customers where id = current_setting('t.c1')::uuid));
select tests.ok('commande : montants, statut et référence CONSERVÉS',
  (select row(subtotal_xof, delivery_fee_xof, total_xof, status, order_number)::text
     from public.orders where id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid) = current_setting('t.avant'));
select tests.ok('commande : lignes et historique conservés',
  (select count(*)::text from public.order_items where order_id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid) = current_setting('t.lignes')
  and (select count(*)::text from public.order_status_history where order_id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid) = current_setting('t.hist'));
select tests.ok('commande : coordonnées de livraison, remarques et empreintes effacées ; ville et zone gardées',
  (select delivery_snapshot ->> 'full_name' is null and delivery_snapshot ->> 'phone' is null and delivery_snapshot ->> 'email' is null
          and delivery_snapshot ->> 'address' is null and delivery_snapshot ->> 'district' is null
          and delivery_snapshot ->> 'city' = 'Dakar' and delivery_snapshot ? 'zone'
          and remarks is null and source_keys is null and anonymized_at is not null
          and delivery_snapshot::text not like '%555%' and delivery_snapshot::text not like '%porte bleue%'
     from public.orders where id = (current_setting('t.g1')::jsonb ->> 'order_id')::uuid));
select tests.throws('journal de conservation : non modifiable',
  $$update public.data_retention_log set reason = 'autre'$$, 'AURA:journal_non_modifiable%');
select tests.throws('journal de conservation : non supprimable',
  $$delete from public.data_retention_log$$, 'AURA:journal_non_modifiable%');

-- ---- Traitement par lot : décompte sans modification, puis confirmation ----
-- Trois invités fictifs « anciens » (dates reculées) : livré, annulé, en attente.
select tests.login(null);
set role service_role;
select tests.une('cons-v1'); select tests.une('cons-v2'); select tests.une('cons-v3');
reset role;
-- Recherche par clé d'idempotence hors du rôle authenticated : cette colonne
-- n'est pas lisible par le site (migration 13).
select set_config('t.vids', (select string_agg(id::text, ',') from public.orders
                              where idempotency_key in (tests.cle('cons-v1'), tests.cle('cons-v2'))), false);
select tests.login_admin('c0000000-0000-4000-8000-00000000000c');
set role authenticated;
select public.admin_set_order_status(v::uuid, 'annulee', 'Test conservation')
  from unnest(string_to_array(current_setting('t.vids'), ',')) v;
reset role;
update public.orders set created_at = now() - interval '3 years'
 where idempotency_key in (tests.cle('cons-v1'), tests.cle('cons-v2'), tests.cle('cons-v3'));
update public.customers set created_at = now() - interval '3 years'
 where id in (select customer_id from public.orders where idempotency_key in (tests.cle('cons-v1'), tests.cle('cons-v2'), tests.cle('cons-v3')));
select set_config('t.nb_anon', (select count(*)::text from public.customers where anonymized_at is not null), false);

select tests.login_admin('f0000000-0000-4000-8000-00000000000f');
set role authenticated;
select tests.ok('lot sans confirmation : décompte (2 : la commande en attente est exclue)',
  public.admin_anonymize_inactive_customers(interval '2 years') = 2);
reset role;
select tests.ok('… et rien n''a été modifié',
  (select count(*)::text from public.customers where anonymized_at is not null) = current_setting('t.nb_anon'));
select tests.login_admin('f0000000-0000-4000-8000-00000000000f');
set role authenticated;
select tests.ok('lot confirmé : 2 clients anonymisés', public.admin_anonymize_inactive_customers(interval '2 years', true) = 2);
reset role;
select tests.ok('… la commande en attente et le client avec compte restent intacts',
  (select c.anonymized_at is null and c.phone = '77 555 44 33' from public.customers c join public.orders o on o.customer_id = c.id
    where o.idempotency_key = tests.cle('cons-v3'))
  and (select anonymized_at is null from public.customers where id = current_setting('t.ca')::uuid));
select tests.ok('… les commandes récentes ne sont pas concernées',
  (select count(*) from public.customers where anonymized_at is not null) = current_setting('t.nb_anon')::int + 2);
select tests.ok('aucune commande supprimée par l''anonymisation',
  (select count(*) from public.orders where idempotency_key in (tests.cle('cons-1'), tests.cle('cons-v1'), tests.cle('cons-v2'), tests.cle('cons-v3'))) = 4);
