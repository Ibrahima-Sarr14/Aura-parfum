-- =========================================================================
-- AURA PARFUM — Migration 6 : droits d'accès et règles RLS
--
-- Supabase donne par défaut tous les droits sur les nouvelles tables aux
-- rôles anon et authenticated (le site public). On les retire tous, puis on
-- rouvre uniquement le nécessaire. La RLS est activée partout.
--
-- Rôles :
--   anon           visiteur du site (clé publique)
--   authenticated  client connecté (et administrateur connecté)
--   service_role   fonctions serveur (Edge Functions) — jamais dans le navigateur
-- =========================================================================

-- ---------- 1. Tout fermer -----------------------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

alter table public.brands                enable row level security;
alter table public.products              enable row level security;
alter table public.product_variants      enable row level security;
alter table public.variant_price_history enable row level security;
alter table public.inventory             enable row level security;
alter table public.stock_movements       enable row level security;
alter table public.customers             enable row level security;
alter table public.delivery_zones        enable row level security;
alter table public.payment_methods       enable row level security;
alter table public.orders                enable row level security;
alter table public.order_items           enable row level security;
alter table public.order_status_history  enable row level security;
alter table public.admin_users           enable row level security;

-- Fonctions nécessaires à l'évaluation des règles et aux contrôles en ligne.
-- anon en a besoin aussi : les règles du catalogue l'évaluent (renvoie false sans connexion).
grant execute on function public.is_admin(public.admin_role) to anon, authenticated;
grant execute on function public.variant_sale_price(public.product_variants) to anon, authenticated;
grant execute on function public.order_transition_allowed(public.order_status, public.order_status, boolean) to authenticated;

-- ---------- 2. Catalogue public (lecture seule, éléments actifs) ----------
grant select on public.brands, public.products, public.product_variants,
                public.delivery_zones, public.payment_methods to anon, authenticated;

create policy brands_read on public.brands for select to anon, authenticated
  using (is_active or (select public.is_admin('vente')));
create policy products_read on public.products for select to anon, authenticated
  using (is_active or (select public.is_admin('vente')));
create policy product_variants_read on public.product_variants for select to anon, authenticated
  using (is_active or (select public.is_admin('vente')));
create policy delivery_zones_read on public.delivery_zones for select to anon, authenticated
  using (is_active or (select public.is_admin('vente')));
create policy payment_methods_read on public.payment_methods for select to anon, authenticated
  using (is_active or (select public.is_admin('vente')));
-- Aucune politique insert/update/delete : le catalogue n'est modifié que par
-- l'import (service_role / propriétaire de la base) ou par les fonctions admin_*.

-- ---------- 3. Données internes : administrateurs uniquement -------------
grant select on public.variant_price_history, public.inventory, public.stock_movements to authenticated;
create policy variant_price_history_admin on public.variant_price_history for select to authenticated
  using ((select public.is_admin('gestion')));
create policy inventory_admin on public.inventory for select to authenticated
  using ((select public.is_admin('vente')));
create policy stock_movements_admin on public.stock_movements for select to authenticated
  using ((select public.is_admin('gestion')));

-- ---------- 4. Clients : chacun son profil --------------------------------
grant select on public.customers to authenticated;
grant insert (full_name, phone, email, address, auth_user_id) on public.customers to authenticated;
grant update (full_name, phone, email, address) on public.customers to authenticated;

create policy customers_read on public.customers for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select public.is_admin('vente')));
create policy customers_insert_own on public.customers for insert to authenticated
  with check (auth_user_id = (select auth.uid()));
create policy customers_update_own on public.customers for update to authenticated
  using (auth_user_id = (select auth.uid()))
  with check (auth_user_id = (select auth.uid()));

-- ---------- 5. Commandes : lecture de ses propres commandes ---------------
-- Aucun droit insert/update/delete : création par place_order() (service_role),
-- changements de statut par les fonctions admin_*.
grant select on public.orders, public.order_items, public.order_status_history to authenticated;

create or replace function public.owns_order(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.orders o join public.customers c on c.id = o.customer_id
     where o.id = p_order and c.auth_user_id = auth.uid()
  )
$$;
revoke all on function public.owns_order(uuid) from public, anon, authenticated;
grant execute on function public.owns_order(uuid) to authenticated;

create policy orders_read on public.orders for select to authenticated
  using (
    customer_id in (select c.id from public.customers c where c.auth_user_id = (select auth.uid()))
    or (select public.is_admin('vente'))
  );
create policy order_items_read on public.order_items for select to authenticated
  using (public.owns_order(order_id) or (select public.is_admin('vente')));
create policy order_status_history_read on public.order_status_history for select to authenticated
  using (public.owns_order(order_id) or (select public.is_admin('vente')));

-- ---------- 6. Administrateurs --------------------------------------------
grant select on public.admin_users to authenticated;
create policy admin_users_read on public.admin_users for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin('proprietaire')));
