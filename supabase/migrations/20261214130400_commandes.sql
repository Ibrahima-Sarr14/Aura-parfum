-- =========================================================================
-- AURA PARFUM — Migration 4 : livraison, moyens de paiement, commandes,
-- lignes de commande, historique des statuts
--
-- Chaque ligne de commande fige le nom, la marque, le SKU, la contenance et
-- le prix appliqués : modifier le catalogue ne change jamais une commande.
-- Aucune commande n'est écrite directement par le site : seule la fonction
-- public.place_order() (migration 7) les crée.
-- =========================================================================

-- ---------- Zones de livraison (copie de boutique.json → delivery) --------
create table public.delivery_zones (
  id               text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  label            text not null check (char_length(label) between 1 and 80),
  fee_xof          integer check (fee_xof is null or fee_xof >= 0),   -- null = sur devis
  is_pickup        boolean not null default false,
  is_international boolean not null default false,                   -- CEDEAO hors Sénégal
  cities           text[] not null default '{}',
  min_days         integer check (min_days is null or min_days >= 0),
  max_days         integer check (max_days is null or max_days >= 0),
  sort_order       integer not null default 0,
  is_active        boolean not null default true,
  updated_at       timestamptz not null default now()
);
create trigger delivery_zones_updated_at before update on public.delivery_zones
  for each row execute function public.tg_set_updated_at();

-- ---------- Moyens de paiement (copie de boutique.json → payments) --------
-- Aucun paiement en ligne : ces moyens sont réglés hors du site.
create table public.payment_methods (
  id           text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  label        text not null check (char_length(label) between 1 and 80),
  senegal_only boolean not null default false,
  sort_order   integer not null default 0,
  is_active    boolean not null default true,
  updated_at   timestamptz not null default now()
);
create trigger payment_methods_updated_at before update on public.payment_methods
  for each row execute function public.tg_set_updated_at();

-- ---------- Statuts ------------------------------------------------------
create type public.order_status as enum (
  'a_chiffrer',      -- livraison sur devis : frais à fixer par la boutique
  'en_attente',      -- reçue, à confirmer
  'confirmee',       -- disponibilité confirmée (stock réservé s'il est suivi)
  'en_preparation',
  'expediee',
  'prete_retrait',   -- retrait en boutique
  'livree',
  'annulee'
);
create type public.payment_status as enum (
  'non_payee', 'en_attente', 'payee', 'partiellement_remboursee', 'remboursee'
);
-- Où en est le stock de la commande : rien, réservé, sorti.
create type public.order_stock_state as enum ('aucun', 'reserve', 'sorti');

-- Transitions autorisées (une seule source de vérité, utilisée par les fonctions).
create or replace function public.order_transition_allowed(
  p_from public.order_status, p_to public.order_status, p_pickup boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'a_chiffrer'     then p_to in ('en_attente', 'annulee')
    when 'en_attente'     then p_to in ('confirmee', 'annulee')
    when 'confirmee'      then p_to in ('en_preparation', 'annulee')
    when 'en_preparation' then (p_to = 'expediee' and not p_pickup)
                            or (p_to = 'prete_retrait' and p_pickup)
                            or p_to = 'annulee'
    when 'expediee'       then p_to = 'livree'
    when 'prete_retrait'  then p_to in ('livree', 'annulee')
    else false            -- livree, annulee : statuts finaux
  end
$$;

-- ---------- Numéro de commande -------------------------------------------
-- AUR-2026-000001 : séquence globale (des numéros peuvent manquer si une
-- création échoue ; les documents comptables auront leur propre numérotation
-- sans trou).
create sequence public.order_number_seq;

-- ---------- Commandes ----------------------------------------------------
create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  order_number      text not null unique check (order_number ~ '^[A-Z]{2,5}-[0-9]{4}-[0-9]{6,}$'),
  idempotency_key   uuid not null unique,            -- un même envoi répété = une seule commande
  request_hash      text not null,                   -- empreinte de la demande liée à cette clé
  customer_id       uuid not null references public.customers (id) on delete restrict,
  status            public.order_status not null,
  payment_status    public.payment_status not null default 'non_payee',
  stock_state       public.order_stock_state not null default 'aucun',
  payment_method    text not null references public.payment_methods (id) on delete restrict,
  delivery_zone_id  text not null references public.delivery_zones (id) on delete restrict,
  channel           text not null default 'site' check (channel in ('site', 'whatsapp', 'boutique')),
  subtotal_xof      integer not null check (subtotal_xof >= 0),
  delivery_fee_xof  integer check (delivery_fee_xof is null or delivery_fee_xof >= 0),
  discount_xof      integer not null default 0 check (discount_xof >= 0),
  total_xof         integer not null,
  prices_were_demo  boolean not null,                -- au moins un prix de démonstration dans la commande
  delivery_snapshot jsonb not null check (jsonb_typeof(delivery_snapshot) = 'object'),
  remarks           text check (remarks is null or char_length(remarks) <= 1000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  confirmed_at      timestamptz,
  cancelled_at      timestamptz,
  cancel_reason     text check (cancel_reason is null or char_length(cancel_reason) <= 500),
  check (total_xof = subtotal_xof + coalesce(delivery_fee_xof, 0) - discount_xof),
  check (discount_xof <= subtotal_xof),
  check ((status = 'a_chiffrer') = (delivery_fee_xof is null) or status = 'annulee')
);
create index orders_customer_idx on public.orders (customer_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at desc);
create index orders_created_idx on public.orders (created_at desc);
create trigger orders_updated_at before update on public.orders
  for each row execute function public.tg_set_updated_at();

-- ---------- Lignes de commande -------------------------------------------
create table public.order_items (
  id             bigint generated always as identity primary key,
  order_id       uuid not null references public.orders (id) on delete restrict,
  variant_id     uuid not null references public.product_variants (id) on delete restrict,
  product_id     text not null,
  product_name   text not null,
  brand_name     text not null,
  sku            text not null,
  ml             integer not null check (ml > 0),
  unit_price_xof integer not null check (unit_price_xof > 0),   -- prix appliqué, figé
  list_price_xof integer not null check (list_price_xof > 0),   -- prix catalogue hors promotion, figé
  price_was_demo boolean not null,
  quantity       integer not null check (quantity between 1 and 10),
  line_total_xof integer not null,
  check (line_total_xof = unit_price_xof * quantity),
  unique (order_id, variant_id)
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_variant_idx on public.order_items (variant_id);

-- Une ligne de commande ne change jamais après création.
create trigger order_items_immutable
  before update or delete on public.order_items
  for each row execute function public.tg_forbid_change();

-- ---------- Historique des statuts ---------------------------------------
create table public.order_status_history (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders (id) on delete restrict,
  from_status public.order_status,
  to_status   public.order_status not null,
  changed_by  uuid,
  note        text check (note is null or char_length(note) <= 500),
  changed_at  timestamptz not null default now()
);
create index order_status_history_order_idx on public.order_status_history (order_id, changed_at);
create trigger order_status_history_immutable
  before update or delete on public.order_status_history
  for each row execute function public.tg_forbid_change();

-- Le stock (migration 2) peut maintenant référencer les commandes.
alter table public.stock_movements
  add constraint stock_movements_order_fk foreign key (order_id) references public.orders (id) on delete restrict;
