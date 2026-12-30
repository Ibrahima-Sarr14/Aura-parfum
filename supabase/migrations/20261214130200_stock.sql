-- =========================================================================
-- AURA PARFUM — Migration 2 : stock et mouvements de stock
--
-- Aucun stock réel n'est connu aujourd'hui : chaque format démarre « non
-- suivi » (is_tracked = false, quantités à 0). Tant qu'un format n'est pas
-- suivi, la commande n'est pas bloquée par le stock (fonctionnement actuel :
-- la boutique confirme la disponibilité). Le suivi commence au premier
-- mouvement saisi par un administrateur (réception, ajustement…).
--
-- Le stock ne change QUE par public._apply_stock_movement(), qui écrit le
-- mouvement et met à jour inventory dans la même transaction.
-- =========================================================================

create table public.inventory (
  variant_id          uuid primary key references public.product_variants (id) on delete restrict,
  is_tracked          boolean not null default false,
  on_hand             integer not null default 0 check (on_hand >= 0),
  reserved            integer not null default 0 check (reserved >= 0),
  low_stock_threshold integer not null default 2 check (low_stock_threshold >= 0),
  updated_at          timestamptz not null default now(),
  check (reserved <= on_hand)
);
create trigger inventory_updated_at before update on public.inventory
  for each row execute function public.tg_set_updated_at();

-- Chaque nouveau format reçoit sa ligne de stock (non suivi).
create or replace function public.tg_variant_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.inventory (variant_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger product_variants_inventory after insert on public.product_variants
  for each row execute function public.tg_variant_inventory();

create type public.stock_reason as enum (
  'reception',    -- marchandise reçue            (+ stock)
  'reservation',  -- commande confirmée            (+ réservé)
  'liberation',   -- réservation annulée           (− réservé)
  'vente',        -- remise au client / expédiée   (− stock, − réservé)
  'retour',       -- produit revenu en boutique    (+ stock)
  'ajustement',   -- correction d'inventaire       (±)
  'perte'         -- casse, vol, péremption        (− stock)
);

create table public.stock_movements (
  id             bigint generated always as identity primary key,
  variant_id     uuid not null references public.product_variants (id) on delete restrict,
  reason         public.stock_reason not null,
  delta_on_hand  integer not null default 0,
  delta_reserved integer not null default 0,
  order_id       uuid,          -- clé étrangère ajoutée par la migration des commandes
  unit_cost_xof  integer check (unit_cost_xof is null or unit_cost_xof >= 0), -- coût d'achat, seulement s'il est connu
  note           text check (note is null or char_length(note) <= 500),
  created_by     uuid,          -- auth.uid() ; null = opération système
  created_at     timestamptz not null default now(),
  check (delta_on_hand <> 0 or delta_reserved <> 0)
);
create index stock_movements_variant_idx on public.stock_movements (variant_id, created_at desc);
create index stock_movements_order_idx on public.stock_movements (order_id) where order_id is not null;

create trigger stock_movements_immutable
  before update or delete on public.stock_movements
  for each row execute function public.tg_forbid_change();

-- Application atomique d'un mouvement. Interne : aucun rôle du site ne peut
-- l'appeler (droits retirés dans la migration de sécurité).
create or replace function public._apply_stock_movement(
  p_variant uuid, p_reason public.stock_reason, p_delta_on_hand integer, p_delta_reserved integer,
  p_order uuid default null, p_note text default null, p_unit_cost integer default null)
returns public.inventory
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.inventory;
begin
  select * into inv from public.inventory where variant_id = p_variant for update;
  if not found then
    raise exception 'AURA:format_inconnu' using errcode = 'P0001';
  end if;
  if inv.on_hand + p_delta_on_hand < 0 or inv.reserved + p_delta_reserved < 0
     or inv.reserved + p_delta_reserved > inv.on_hand + p_delta_on_hand then
    raise exception 'AURA:stock_insuffisant' using errcode = 'P0001';
  end if;
  insert into public.stock_movements (variant_id, reason, delta_on_hand, delta_reserved, order_id, note, unit_cost_xof, created_by)
  values (p_variant, p_reason, p_delta_on_hand, p_delta_reserved, p_order, p_note, p_unit_cost, auth.uid());
  update public.inventory
     set on_hand = on_hand + p_delta_on_hand,
         reserved = reserved + p_delta_reserved,
         is_tracked = true
   where variant_id = p_variant
  returning * into inv;
  return inv;
end;
$$;
