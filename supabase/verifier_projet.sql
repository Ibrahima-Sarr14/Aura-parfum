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
  select p.oid, p.proname, p.prosecdef, p.proconfig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'),
attendu(nom) as (values
  ('brands'), ('products'), ('product_variants'), ('variant_price_history'),
  ('inventory'), ('stock_movements'), ('customers'), ('delivery_zones'),
  ('payment_methods'), ('orders'), ('order_items'), ('order_status_history'),
  ('admin_users'), ('stock_settings'), ('stock_reservations'), ('order_rate_limits')),
controles(ordre, controle, ok, detail) as (
  select 1, 'PostgreSQL 15 ou plus récent',
         current_setting('server_version_num')::int >= 150000,
         current_setting('server_version')
  union all
  select 2, 'les 16 tables existent',
         not exists (select 1 from attendu a where not exists (select 1 from pub_tables t where t.relname = a.nom)),
         coalesce((select string_agg(a.nom, ', ') from attendu a
                    where not exists (select 1 from pub_tables t where t.relname = a.nom)), 'aucune manquante')
  union all
  select 3, 'RLS activée sur toutes les tables du schéma public',
         not exists (select 1 from pub_tables where not relrowsecurity),
         coalesce((select string_agg(relname, ', ') from pub_tables where not relrowsecurity), 'toutes')
  union all
  select 4, 'visiteur (anon) : SELECT sur le catalogue public seulement',
         (select coalesce(array_agg(table_name || ':' || privilege_type order by table_name, privilege_type), '{}')
            from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public')
         = array['brands:SELECT', 'delivery_zones:SELECT', 'payment_methods:SELECT', 'product_variants:SELECT', 'products:SELECT'],
         (select string_agg(table_name || ':' || privilege_type, ', ' order by table_name)
            from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public')
  union all
  select 5, 'client connecté : aucune écriture au niveau des tables',
         not exists (select 1 from information_schema.role_table_grants
                      where grantee = 'authenticated' and table_schema = 'public' and privilege_type <> 'SELECT'),
         coalesce((select string_agg(table_name || ':' || privilege_type, ', ')
                     from information_schema.role_table_grants
                    where grantee = 'authenticated' and table_schema = 'public' and privilege_type <> 'SELECT'), 'aucune')
  union all
  select 6, 'client connecté : écriture limitée aux colonnes de sa fiche',
         (select coalesce(array_agg(distinct table_name || ':' || privilege_type || ':' || column_name), '{}')
            from information_schema.column_privileges
           where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE'))
         <@ array['customers:INSERT:address', 'customers:INSERT:auth_user_id', 'customers:INSERT:email',
                  'customers:INSERT:full_name', 'customers:INSERT:phone', 'customers:UPDATE:address',
                  'customers:UPDATE:email', 'customers:UPDATE:full_name', 'customers:UPDATE:phone'],
         'colonnes de customers uniquement'
  union all
  select 7, 'aucune séquence accessible au site',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = 'public' and c.relkind = 'S'
                        and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE'))),
         ''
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
         = array['admin_record_stock_movement', 'admin_release_expired_reservations', 'admin_set_delivery_fee',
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
  select 18, 'administrateur propriétaire déclaré',
         exists (select 1 from public.admin_users where role = 'proprietaire' and is_active),
         'à faire après la création du compte du propriétaire'
)
select ordre, controle, case when ok then 'OK' else 'ÉCHEC' end as resultat, coalesce(detail, '') as detail
  from controles order by ordre;

-- Requête complémentaire (projet Supabase uniquement) : migrations enregistrées.
-- select version, name from supabase_migrations.schema_migrations order by version;
