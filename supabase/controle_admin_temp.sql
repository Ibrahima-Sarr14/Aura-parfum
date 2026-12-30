select
  rolname,
  has_table_privilege(rolname, 'public.admin_users', 'SELECT') as peut_lire,
  has_table_privilege(rolname, 'public.admin_users', 'INSERT') as peut_ajouter,
  has_table_privilege(rolname, 'public.admin_users', 'UPDATE') as peut_modifier,
  has_table_privilege(rolname, 'public.admin_users', 'DELETE') as peut_supprimer
from pg_roles
where rolname in ('anon', 'authenticated', 'service_role', 'postgres')
order by rolname;
