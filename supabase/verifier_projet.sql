-- =========================================================================
-- AURA PARFUM — Contrôle d'un projet Supabase après application des migrations
--
-- LECTURE SEULE : aucune écriture, aucune suppression. À coller dans
-- l'éditeur SQL du projet (Dashboard → SQL Editor) ou à exécuter avec psql.
-- Chaque ligne du résultat est un contrôle : « OK » ou « ÉCHEC » + détail.
-- Mêmes règles que supabase/tests/60_securite.sql (testées en local).
-- =========================================================================
with
pub_tables as (
  select c.oid, c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'),
pub_funcs as (
  select p.oid, p.proname, p.prosecdef, p.proconfig, p.prosrc
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'),
attendu(nom) as (values
  ('brands'), ('products'), ('product_variants'), ('variant_price_history'),
  ('inventory'), ('stock_movements'), ('customers'), ('delivery_zones'),
  ('payment_methods'), ('orders'), ('order_items'), ('order_status_history'),
  ('admin_users'), ('stock_settings'), ('stock_reservations'), ('order_rate_limits'),
  ('order_protection_settings'), ('data_retention_log')),
controles(ordre, controle, ok, detail) as (
  select 1, 'PostgreSQL 15 ou plus récent',
         current_setting('server_version_num')::int >= 150000,
         current_setting('server_version')
  union all
  select 2, 'les 18 tables existent',
         not exists (select 1 from attendu a where not exists (select 1 from pub_tables t where t.relname = a.nom)),
         coalesce((select string_agg(a.nom, ', ') from attendu a
                    where not exists (select 1 from pub_tables t where t.relname = a.nom)), 'aucune manquante')
  union all
  select 3, 'RLS activée sur toutes les tables du schéma public',
         not exists (select 1 from pub_tables where not relrowsecurity),
         coalesce((select string_agg(relname, ', ') from pub_tables where not relrowsecurity), 'toutes')
  union all
  -- Contrôles 4, 5 et 7 : droits RÉELS lus dans le catalogue (aclexplode), et non
  -- dans information_schema, qui ne montre que les droits des rôles dont
  -- l'utilisateur courant est membre (vide pour supabase_read_only_user).
  -- Un droit compte s'il est accordé au rôle, à PUBLIC, ou à un rôle dont il est
  -- membre (même sans héritage : anon et authenticated sont « noinherit » mais
  -- pourraient en prendre les droits par SET ROLE).
  select 4, 'visiteur (anon) : SELECT sur le catalogue public seulement',
         (select coalesce(array_agg(d order by d collate "C"), '{}') from (
            select distinct c.relname || ':' || x.privilege_type as d
              from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
               and (x.grantee = 0 or pg_has_role('anon', x.grantee, 'MEMBER'))) s)
         = array['brands:SELECT', 'delivery_zones:SELECT', 'payment_methods:SELECT', 'product_variants:SELECT', 'products:SELECT'],
         coalesce((select string_agg(d, ', ' order by d collate "C") from (
            select distinct c.relname || ':' || x.privilege_type || case when x.grantee = 0 then ' (PUBLIC)' else '' end as d
              from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
               and (x.grantee = 0 or pg_has_role('anon', x.grantee, 'MEMBER'))) s), 'aucun droit')
  union all
  select 5, 'client connecté : aucune écriture au niveau des tables',
         not exists (select 1
                       from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
                        and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
                        and x.privilege_type <> 'SELECT'),
         coalesce((select string_agg(d, ', ' order by d collate "C") from (
            select distinct c.relname || ':' || x.privilege_type || case when x.grantee = 0 then ' (PUBLIC)' else '' end as d
              from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
               and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
               and x.privilege_type <> 'SELECT') s), 'aucune')
  union all
  -- Contrôle 6 : droits RÉELS par colonne (aclexplode sur pg_attribute.attacl),
  -- même règle que 4, 5 et 7 (rôle, PUBLIC, ou rôle dont authenticated est membre).
  -- Anomalie : une écriture (INSERT, UPDATE) hors des 9 droits de la fiche client,
  -- ou un droit quelconque sur une colonne interne de orders.
  -- Les droits de TABLE (qui couvrent toutes les colonnes) relèvent du contrôle 5.
  select 6, 'client connecté : écriture limitée aux colonnes de sa fiche',
         not exists (select 1
                       from pg_attribute a join pg_class c on c.oid = a.attrelid
                       cross join lateral aclexplode(a.attacl) x
                      where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped
                        and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
                        and ((x.privilege_type in ('INSERT', 'UPDATE')
                              and c.relname || ':' || x.privilege_type || ':' || a.attname <> all (array[
                                  'customers:INSERT:address', 'customers:INSERT:auth_user_id', 'customers:INSERT:email',
                                  'customers:INSERT:full_name', 'customers:INSERT:phone', 'customers:UPDATE:address',
                                  'customers:UPDATE:email', 'customers:UPDATE:full_name', 'customers:UPDATE:phone']))
                             or (c.relname = 'orders'
                                 and a.attname in ('source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash')))),
         coalesce((select string_agg(d, ', ' order by d collate "C") from (
            select distinct c.relname || ':' || x.privilege_type || ':' || a.attname || ' ('
                   || case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end || ')' as d
              from pg_attribute a join pg_class c on c.oid = a.attrelid
              cross join lateral aclexplode(a.attacl) x
             where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped
               and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
               and ((x.privilege_type in ('INSERT', 'UPDATE')
                     and c.relname || ':' || x.privilege_type || ':' || a.attname <> all (array[
                         'customers:INSERT:address', 'customers:INSERT:auth_user_id', 'customers:INSERT:email',
                         'customers:INSERT:full_name', 'customers:INSERT:phone', 'customers:UPDATE:address',
                         'customers:UPDATE:email', 'customers:UPDATE:full_name', 'customers:UPDATE:phone']))
                    or (c.relname = 'orders'
                        and a.attname in ('source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash')))) s),
                  'colonnes de customers uniquement')
  union all
  select 7, 'aucune séquence accessible au site',
         not exists (select 1
                       from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) x
                      where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
                        and (x.grantee = 0 or pg_has_role('anon', x.grantee, 'MEMBER')
                             or pg_has_role('authenticated', x.grantee, 'MEMBER'))),
         coalesce((select string_agg(d, ', ' order by d collate "C") from (
            select distinct c.relname || ':' || x.privilege_type || ' ('
                   || case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end || ')' as d
              from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) x
             where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
               and (x.grantee = 0 or pg_has_role('anon', x.grantee, 'MEMBER')
                    or pg_has_role('authenticated', x.grantee, 'MEMBER'))) s), 'aucune')
  union all
  select 8, 'fonctions SECURITY DEFINER : search_path vide',
         not exists (select 1 from pub_funcs where prosecdef and not coalesce('search_path=""' = any (proconfig), false)),
         coalesce((select string_agg(proname, ', ') from pub_funcs
                    where prosecdef and not coalesce('search_path=""' = any (proconfig), false)), 'toutes')
  union all
  select 9, 'fonctions exécutables par anon : liste fermée',
         (select coalesce(array_agg(proname::text order by proname), '{}') from pub_funcs
           where has_function_privilege('anon', oid, 'EXECUTE'))
         = array['is_admin', 'variant_availability', 'variant_sale_price'],
         (select string_agg(proname, ', ' order by proname) from pub_funcs where has_function_privilege('anon', oid, 'EXECUTE'))
  union all
  select 10, 'fonctions exécutables par authenticated : liste fermée',
         (select coalesce(array_agg(proname::text order by proname), '{}') from pub_funcs
           where has_function_privilege('authenticated', oid, 'EXECUTE'))
         = array['admin_accept_availability_request', 'admin_anonymize_customer', 'admin_anonymize_inactive_customers',
                 'admin_record_stock_movement', 'admin_release_expired_reservations', 'admin_set_delivery_fee',
                 'admin_set_order_status', 'admin_set_variant_price',
                 'is_admin', 'order_transition_allowed', 'owns_order', 'variant_availability', 'variant_sale_price'],
         (select string_agg(proname, ', ' order by proname) from pub_funcs where has_function_privilege('authenticated', oid, 'EXECUTE'))
  union all
  select 11, 'create_order_checked et place_order : service_role seulement',
         has_function_privilege('service_role', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE')
         and has_function_privilege('service_role', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE')
         and not has_function_privilege('anon', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE')
         and not has_function_privilege('authenticated', 'public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[])', 'EXECUTE')
         and not has_function_privilege('anon', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE')
         and not has_function_privilege('authenticated', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE'),
         ''
  union all
  select 12, 'release_expired_reservations : ni anon ni authenticated',
         not has_function_privilege('anon', 'public.release_expired_reservations()', 'EXECUTE')
         and not has_function_privilege('authenticated', 'public.release_expired_reservations()', 'EXECUTE'),
         ''
  union all
  select 13, 'fonctions internes (_*) : aucun rôle du site',
         not exists (select 1 from pub_funcs where proname like '\_%'
                       and (has_function_privilege('anon', oid, 'EXECUTE') or has_function_privilege('authenticated', oid, 'EXECUTE'))),
         ''
  union all
  select 14, 'catalogue importé (40 produits, 51 formats)',
         (select count(*) from public.products) = 40 and (select count(*) from public.product_variants) = 51,
         (select count(*) from public.products) || ' produits, ' || (select count(*) from public.product_variants) || ' formats'
  union all
  select 15, 'aucune commande ni réservation (base neuve)',
         (select count(*) from public.orders) = 0 and (select count(*) from public.stock_reservations) = 0,
         (select count(*) from public.orders) || ' commande(s), ' || (select count(*) from public.stock_reservations) || ' réservation(s)'
  union all
  select 16, 'stock cohérent : réservé ≤ physique, aucune valeur négative',
         not exists (select 1 from public.inventory where on_hand < 0 or reserved < 0 or reserved > on_hand),
         ''
  union all
  select 17, 'stock réservé = somme des réservations actives (formats suivis)',
         not exists (select 1 from public.inventory i
                      where i.is_tracked
                        and i.reserved <> coalesce((select sum(r.quantity) from public.stock_reservations r
                                                     where r.variant_id = i.variant_id and r.status = 'active'), 0)),
         ''
  union all
  select 19, 'administration : double authentification exigée (is_admin vérifie aal2)',
         (select prosrc from pub_funcs where proname = 'is_admin') like '%''aal2''%',
         'migration 11'
  union all
  select 21, 'demandes de disponibilité : aucun paiement tant que la boutique n''a pas accepté',
         exists (select 1 from pg_constraint where conrelid = 'public.orders'::regclass and conname = 'orders_request_unpaid_ck')
         and exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'order_status' and e.enumlabel = 'a_verifier'),
         'migrations 10 et 11'
  union all
  select 20, 'protection des commandes : réglages présents (une ligne)',
         (select count(*) from public.order_protection_settings) = 1,
         (select 'par commande ' || hold_max_units_per_order || ', par téléphone ' || hold_max_units_per_phone
                 || ', par source ' || hold_max_units_per_source || ', non confirmées ' || hold_max_units_unconfirmed
                 || ', commandes/h téléphone ' || orders_per_hour_phone || ', source ' || orders_per_hour_source
                 || ', demandes/24 h téléphone ' || requests_per_day_phone || ', source ' || requests_per_day_source
                 || ', demandes en attente ' || requests_pending_max
            from public.order_protection_settings)
  union all
  -- Contrôle 22 : interdictions lues dans les ACL (même règle que 4 à 7 : rôle,
  -- PUBLIC, ou rôle dont authenticated est membre, même « noinherit » via SET ROLE) :
  -- aucun SELECT sur la table orders, aucun SELECT sur les 4 colonnes internes.
  -- Exigence (droit EFFECTIF du site) : is_availability_request reste lisible.
  select 22, 'commandes : colonnes internes illisibles par le site (source_keys, stock_hold_skipped, idempotency_key, request_hash)',
         not exists (select 1 from aclexplode((select coalesce(relacl, acldefault('r', relowner)) from pg_class
                                               where oid = 'public.orders'::regclass)) x
                      where x.privilege_type = 'SELECT'
                        and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER')))
         and not exists (select 1 from pg_attribute a cross join lateral aclexplode(a.attacl) x
                          where a.attrelid = 'public.orders'::regclass and not a.attisdropped
                            and a.attname in ('source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash')
                            and x.privilege_type = 'SELECT'
                            and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER')))
         and has_column_privilege('authenticated', 'public.orders', 'is_availability_request', 'SELECT'),
         coalesce((select string_agg(d, ', ' order by d collate "C") from (
            select 'orders:SELECT (table entière, '
                   || case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end || ')' as d
              from aclexplode((select coalesce(relacl, acldefault('r', relowner)) from pg_class
                                where oid = 'public.orders'::regclass)) x
             where x.privilege_type = 'SELECT'
               and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
            union
            select 'orders:SELECT:' || a.attname || ' ('
                   || case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end || ')'
              from pg_attribute a cross join lateral aclexplode(a.attacl) x
             where a.attrelid = 'public.orders'::regclass and not a.attisdropped
               and a.attname in ('source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash')
               and x.privilege_type = 'SELECT'
               and (x.grantee = 0 or pg_has_role('authenticated', x.grantee, 'MEMBER'))
            union
            select 'is_availability_request illisible'
             where not has_column_privilege('authenticated', 'public.orders', 'is_availability_request', 'SELECT')) s),
                  'migration 13')
  union all
  select 23, 'fonctions admin_* : aucune ne renvoie une ligne complète de commande (colonnes internes)',
         to_regtype('public.admin_order_result') is not null
         and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                          and p.proname like 'admin\_%' and p.prorettype = 'public.orders'::regtype)
         and not exists (select 1 from pg_attribute a
                          where a.attrelid = (select typrelid from pg_type where oid = to_regtype('public.admin_order_result'))
                            and a.attname in ('source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash')),
         'migration 15'
  union all
  select 18, 'administrateur propriétaire déclaré',
         exists (select 1 from public.admin_users where role = 'proprietaire' and is_active),
         'à faire après la création du compte du propriétaire'
)
select ordre, controle, case when ok then 'OK' else 'ÉCHEC' end as resultat, coalesce(detail, '') as detail
  from controles order by ordre;

-- Requête complémentaire (projet Supabase uniquement) : migrations enregistrées.
-- select version, name from supabase_migrations.schema_migrations order by version;
