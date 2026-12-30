-- Point d'entrée de la fonction serveur : create_order_checked (migration 9).
reset role;
select set_config('tests.file', '70_create_order', false);
select set_config('t.ip', 'ip:' || encode(sha256('ip-test-70'::bytea), 'hex'), false);
select set_config('t.tel', 'tel:' || encode(sha256('tel-test-70'::bytea), 'hex'), false);
-- Format sans suivi de stock (non touché par les autres fichiers) : la limite est testée seule.
select set_config('t.sku', (select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
                              where v.is_active and not i.is_tracked order by v.sku desc limit 1), false);

create function tests.co(p_cle text, p_keys text[], p_items jsonb default null, p_ville text default 'Dakar')
returns jsonb language sql as $$
  select public.create_order_checked(tests.cle(p_cle),
    coalesce(p_items, jsonb_build_array(jsonb_build_object('sku', current_setting('t.sku'), 'qty', 1))),
    jsonb_build_object('full_name', 'Client Test', 'phone', '77 000 00 70', 'email', 'client@exemple.test'),
    jsonb_build_object('city', p_ville, 'district', 'Quartier test', 'address', 'Adresse de test 70'),
    'wave', 'TEST — commande fictive', null, p_keys)
$$;
grant execute on function tests.co(text, text[], jsonb, text) to anon, authenticated, service_role;

-- ---- Droits ----
select tests.ok('create_order_checked : service_role seulement',
  has_function_privilege('service_role', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE')
  and not has_function_privilege('anon', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE'));
select tests.ok('order_rate_limits : RLS active, aucun droit pour le site',
  (select relrowsecurity from pg_class where oid = 'public.order_rate_limits'::regclass)
  and not has_table_privilege('anon', 'public.order_rate_limits', 'SELECT')
  and not has_table_privilege('authenticated', 'public.order_rate_limits', 'SELECT,INSERT,UPDATE,DELETE'));
select tests.login(null);
set role anon;
select tests.throws('visiteur : appel direct refusé', $$select tests.co('co-anon', array[current_setting('t.ip')])$$, '42501');
reset role;
select tests.login('a0000000-0000-4000-8000-00000000000a');
set role authenticated;
select tests.throws('client connecté : appel direct refusé', $$select tests.co('co-auth', array[current_setting('t.ip')])$$, '42501');
reset role;

-- ---- Clés de limite ----
select tests.login(null);
set role service_role;
select tests.throws('clés de limite absentes : refus', $$select tests.co('co-k1', null)$$, 'AURA:requete_invalide');
select tests.throws('clé de limite en clair (pas une empreinte) : refus', $$select tests.co('co-k2', array['ip:192.168.1.1'])$$, 'AURA:requete_invalide');
select tests.throws('plus de 4 clés : refus',
  $$select tests.co('co-k3', array[current_setting('t.ip'), current_setting('t.ip'), current_setting('t.ip'), current_setting('t.ip'), current_setting('t.ip')])$$,
  'AURA:requete_invalide');

-- ---- Commande normale ----
select set_config('t.o1', tests.co('co-1', array[current_setting('t.ip'), current_setting('t.tel')])::text, false);
reset role;
select tests.ok('commande créée : référence serveur, montants de la base',
  current_setting('t.o1')::jsonb ->> 'order_number' ~ '^AUR-[0-9]{4}-[0-9]{6}$'
  and (current_setting('t.o1')::jsonb ->> 'subtotal_xof')::int
      = (select public.variant_sale_price(v) from public.product_variants v where sku = current_setting('t.sku'))
  and (current_setting('t.o1')::jsonb ->> 'delivery_fee_xof')::int = 3000);
select tests.ok('compteurs : 1 commande pour l''IP et le téléphone',
  (select count(*) from public.order_rate_limits where hits = 1 and bucket in (current_setting('t.ip'), current_setting('t.tel'))) = 2);

-- ---- Nouvel essai : jamais compté, même commande ----
select tests.login(null);
set role service_role;
select set_config('t.o1b', tests.co('co-1', array[current_setting('t.ip'), current_setting('t.tel')])::text, false);
reset role;
select tests.ok('même clé : même référence, replay, compteurs inchangés',
  current_setting('t.o1b')::jsonb ->> 'order_number' = current_setting('t.o1')::jsonb ->> 'order_number'
  and (current_setting('t.o1b')::jsonb ->> 'replay')::boolean
  and (select max(hits) from public.order_rate_limits where bucket = current_setting('t.tel')) = 1);

-- ---- Commande refusée : non comptée ----
select tests.login(null);
set role service_role;
select tests.throws('ville inconnue : refusée', $$select tests.co('co-2', array[current_setting('t.ip'), current_setting('t.tel')], p_ville => 'Paris')$$, 'AURA:ville_inconnue');
reset role;
select tests.ok('… et non comptée', (select hits from public.order_rate_limits where bucket = current_setting('t.tel')) = 1);

-- ---- Limite par téléphone : 6 commandes par heure ----
select tests.login(null);
set role service_role;
select tests.co('co-l' || g, array[current_setting('t.ip'), current_setting('t.tel')]) from generate_series(2, 6) g;
select tests.throws('7e commande du même téléphone dans l''heure : refusée',
  $$select tests.co('co-l7', array[current_setting('t.ip'), current_setting('t.tel')])$$, 'AURA:trop_de_commandes');
select tests.ok('… mais une commande déjà créée reste accessible (même clé)',
  (tests.co('co-l3', array[current_setting('t.ip'), current_setting('t.tel')]) ->> 'replay')::boolean);
reset role;
select tests.ok('… la commande refusée n''a rien réservé ni créé',
  not exists (select 1 from public.orders where idempotency_key = tests.cle('co-l7')));

-- ---- Limite par IP : 30 par heure ----
reset role;
delete from public.order_rate_limits;
insert into public.order_rate_limits values (current_setting('t.ip'), date_trunc('hour', now()), 30);
select tests.login(null);
set role service_role;
select tests.throws('31e commande de la même IP dans l''heure : refusée',
  $$select tests.co('co-ip31', array[current_setting('t.ip')])$$, 'AURA:trop_de_commandes');
reset role;
-- Fenêtre précédente : compteur ignoré, puis purgé au-delà de 2 jours
insert into public.order_rate_limits values ('ip:' || encode(sha256('vieux'::bytea), 'hex'), now() - interval '3 days', 99);
delete from public.order_rate_limits where bucket = current_setting('t.ip');
select tests.login(null);
set role service_role;
select tests.lives('nouvelle heure : commande acceptée', $$select tests.co('co-ip-ok', array[current_setting('t.ip')])$$);
reset role;
select tests.ok('compteurs de plus de 2 jours purgés',
  not exists (select 1 from public.order_rate_limits where window_start < now() - interval '2 days'));
