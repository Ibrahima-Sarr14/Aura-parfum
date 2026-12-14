-- =========================================================================
-- AURA PARFUM — Migration 5 : administrateurs
--
-- Un administrateur est un compte Supabase Auth inscrit ici. L'inscription
-- se fait uniquement depuis le tableau de bord Supabase ou en SQL par le
-- propriétaire : aucune fonction du site ne peut ajouter un administrateur.
-- Ordre des rôles : proprietaire > gestion > vente.
-- =========================================================================

create type public.admin_role as enum ('proprietaire', 'gestion', 'vente');

create table public.admin_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       public.admin_role not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- Vrai si l'utilisateur connecté est un administrateur actif ayant au moins
-- le rôle demandé (l'énumération est ordonnée du plus fort au plus faible).
create or replace function public.is_admin(p_min_role public.admin_role default 'vente')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users a
     where a.user_id = auth.uid() and a.is_active and a.role <= p_min_role
  )
$$;
