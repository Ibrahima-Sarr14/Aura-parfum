-- Protection des données d'un autre client.
reset role;
select set_config('tests.file', '40_clients', false);
select tests.login(null);
set role service_role;
select set_config('t.a1', tests.commande('client-a-1', '[{"sku":"LATTAFA-KHAMRAH-100","qty":1}]', 'Dakar', 'wave',
  'a0000000-0000-4000-8000-00000000000a')::text, false);
select set_config('t.b1', tests.commande('client-b-1', '[{"sku":"LATTAFA-ASAD-100","qty":2}]', 'Dakar', 'wave',
  'b0000000-0000-4000-8000-00000000000b')::text, false);
select set_config('t.b2', tests.commande('client-b-2', '[{"sku":"PDM-LAYTON-75","qty":1}]', 'Thiès', 'orange-money',
  'b0000000-0000-4000-8000-00000000000b')::text, false);
reset role;
select tests.ok('deux commandes du même compte : un seul client',
  (select count(*) from public.customers where auth_user_id = 'b0000000-0000-4000-8000-00000000000b') = 1);

-- ---------------- Cliente A ----------------
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;
select tests.ok('A ne voit que sa commande', (select count(*) from public.orders) = 1
  and (select order_number from public.orders) = current_setting('t.a1')::jsonb ->> 'order_number');
select tests.ok('A ne voit pas la commande de B, même avec son identifiant',
  not exists (select 1 from public.orders where id = (current_setting('t.b1')::jsonb ->> 'order_id')::uuid));
select tests.ok('A ne voit pas les lignes de commande de B',
  not exists (select 1 from public.order_items where order_id = (current_setting('t.b1')::jsonb ->> 'order_id')::uuid)
  and (select count(*) from public.order_items) = 1);
select tests.ok('A ne voit pas l''historique des commandes de B',
  (select count(*) from public.order_status_history) = 1);
select tests.ok('A ne voit pas les commandes d''invités', (select count(*) from public.orders o
  join public.customers c on c.id = o.customer_id where c.auth_user_id is null) = 0);
select tests.ok('A ne voit que sa fiche client', (select count(*) from public.customers) = 1
  and (select auth_user_id from public.customers) = 'a0000000-0000-4000-8000-00000000000a');
select tests.lives('A peut modifier son téléphone',
  $$update public.customers set phone = '77 111 11 11' where auth_user_id = 'a0000000-0000-4000-8000-00000000000a'$$);
select tests.throws('A ne peut pas s''attribuer un autre compte',
  $$update public.customers set auth_user_id = 'b0000000-0000-4000-8000-00000000000b'$$, '42501');
select tests.throws('A ne peut pas créer une fiche au nom de B',
  $$insert into public.customers (auth_user_id, full_name, phone) values ('b0000000-0000-4000-8000-00000000000b', 'Faux B', '770000000')$$, '42501');
-- Une mise à jour visant B n'atteint aucune ligne (RLS) : vérifié ci-dessous en tant que propriétaire.
update public.customers set full_name = 'Piraté' where auth_user_id = 'b0000000-0000-4000-8000-00000000000b';
select tests.throws('A ne peut pas supprimer sa commande', $$delete from public.orders$$, '42501');

-- ---------------- Client B ----------------
reset role;
select tests.login('b0000000-0000-4000-8000-00000000000b');
set role authenticated;
select tests.ok('B voit ses deux commandes, pas celle de A', (select count(*) from public.orders) = 2
  and not exists (select 1 from public.orders where id = (current_setting('t.a1')::jsonb ->> 'order_id')::uuid));

-- ---------------- Vérifications (propriétaire de la base) ----------------
reset role;
select tests.ok('la fiche de B n''a pas été modifiée par A',
  (select full_name from public.customers where auth_user_id = 'b0000000-0000-4000-8000-00000000000b') = 'Client Test');
select tests.ok('le téléphone de A a bien changé',
  (select phone from public.customers where auth_user_id = 'a0000000-0000-4000-8000-00000000000a') = '77 111 11 11');
select tests.ok('les coordonnées figées de la commande de A n''ont pas changé',
  (select delivery_snapshot ->> 'phone' from public.orders where id = (current_setting('t.a1')::jsonb ->> 'order_id')::uuid) = '77 000 00 00');
