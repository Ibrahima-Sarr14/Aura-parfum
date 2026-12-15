-- Contrôles globaux de sécurité (catalogue système PostgreSQL).
reset role;
select set_config('tests.file', '60_securite', false);

select tests.ok('RLS activée sur toutes les tables du schéma public',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  (select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity));

select tests.ok('visiteur : uniquement SELECT, et seulement sur le catalogue public',
  (select coalesce(array_agg(table_name || ':' || privilege_type order by table_name, privilege_type), '{}')
     from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public')
  = array['brands:SELECT', 'delivery_zones:SELECT', 'payment_methods:SELECT', 'product_variants:SELECT', 'products:SELECT'],
  (select string_agg(table_name || ':' || privilege_type, ', ') from information_schema.role_table_grants
    where grantee = 'anon' and table_schema = 'public'));

select tests.ok('client connecté : aucun INSERT/UPDATE/DELETE au niveau des tables',
  not exists (select 1 from information_schema.role_table_grants
               where grantee = 'authenticated' and table_schema = 'public' and privilege_type <> 'SELECT'),
  (select string_agg(table_name || ':' || privilege_type, ', ') from information_schema.role_table_grants
    where grantee = 'authenticated' and table_schema = 'public' and privilege_type <> 'SELECT'));

select tests.ok('client connecté : écriture limitée aux colonnes de sa fiche client',
  (select coalesce(array_agg(distinct table_name || ':' || privilege_type || ':' || column_name order by table_name || ':' || privilege_type || ':' || column_name), '{}')
     from information_schema.column_privileges
    where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE'))
  = array['customers:INSERT:address', 'customers:INSERT:auth_user_id', 'customers:INSERT:email', 'customers:INSERT:full_name',
          'customers:INSERT:phone', 'customers:UPDATE:address', 'customers:UPDATE:email', 'customers:UPDATE:full_name',
          'customers:UPDATE:phone']);

select tests.ok('aucune séquence accessible au site',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'S'
                 and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE'))));

select tests.ok('toutes les fonctions SECURITY DEFINER ont un search_path vide',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prosecdef
                 and not coalesce('search_path=""' = any (p.proconfig), false)),
  (select string_agg(p.proname, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and not coalesce('search_path=""' = any (p.proconfig), false)));

select tests.ok('fonctions exécutables par un visiteur : liste fermée',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE'))
  = array['is_admin', 'variant_availability', 'variant_sale_price'],
  (select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')));

select tests.ok('fonctions exécutables par un client connecté : liste fermée',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  = array['admin_accept_availability_request', 'admin_anonymize_customer', 'admin_anonymize_inactive_customers',
          'admin_record_stock_movement', 'admin_release_expired_reservations', 'admin_set_delivery_fee',
          'admin_set_order_status', 'admin_set_variant_price',
          'is_admin', 'order_transition_allowed', 'owns_order', 'variant_availability', 'variant_sale_price'],
  (select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE')));

select tests.ok('place_order : exécutable par service_role seulement',
  has_function_privilege('service_role', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid)', 'EXECUTE'));

select tests.ok('fonctions de stock internes (_*) : aucun rôle du site',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname like '\_%'
                 and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))));


select tests.ok('chaque fonction admin_* contrôle is_admin()',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname like 'admin\_%' and p.prosrc not like '%public.is_admin(%'));

select tests.ok('aucune fonction du schéma public n''utilise de SQL dynamique (EXECUTE)',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
                 and p.prosrc ~* '\mexecute\M'));
