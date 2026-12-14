-- =========================================================================
-- AURA PARFUM — Migration 1 : catalogue (marques, produits, formats, prix)
--
-- Les identifiants produits sont ceux du site (boutique/catalogue.csv) : les
-- paniers, favoris et adresses de fiches existants restent valables.
-- Les prix sont en FCFA entiers. Tant que price_is_demo = true, un prix est
-- un prix de démonstration (boutique.json → demoPrices) et non un prix
-- commercial validé.
-- Droits d'accès et RLS : migration 20261214130600_securite.sql.
-- =========================================================================

-- Mise à jour automatique de updated_at (fonction partagée)
create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------- Marques (maisons) --------------------------------------------
create table public.brands (
  id           text primary key
               check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 80),
  name         text not null unique check (char_length(name) between 1 and 120),
  country      text check (country is null or char_length(country) <= 80),
  founded_year integer check (founded_year is null or founded_year between 1000 and 2100),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger brands_updated_at before update on public.brands
  for each row execute function public.tg_set_updated_at();

-- ---------- Produits ------------------------------------------------------
create table public.products (
  id            text primary key
                check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 60),
  brand_id      text not null references public.brands (id) on update cascade on delete restrict,
  type          text not null default 'parfum' check (type in ('parfum', 'huile')),
  name          text not null check (char_length(name) between 1 and 160),
  concentration text check (concentration is null or char_length(concentration) <= 80),
  gender        text check (gender is null or gender in ('homme', 'femme', 'mixte')),
  family        text check (family is null or char_length(family) <= 80),
  family_group  text check (family_group is null or char_length(family_group) <= 80),
  description   text check (description is null or char_length(description) <= 4000),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index products_brand_idx on public.products (brand_id);
create trigger products_updated_at before update on public.products
  for each row execute function public.tg_set_updated_at();

-- ---------- Formats (variantes) et SKU ------------------------------------
create table public.product_variants (
  id            uuid primary key default gen_random_uuid(),
  product_id    text not null references public.products (id) on update cascade on delete restrict,
  sku           text not null unique
                check (sku ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' and char_length(sku) <= 80),
  ml            integer not null check (ml between 1 and 10000),
  price_xof     integer not null check (price_xof between 1 and 100000000),
  promo_xof     integer check (promo_xof is null or (promo_xof > 0 and promo_xof < price_xof)),
  price_is_demo boolean not null default true,
  is_discovery  boolean not null default false,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (product_id, ml)
);
create trigger product_variants_updated_at before update on public.product_variants
  for each row execute function public.tg_set_updated_at();

-- Prix appliqué à la vente : promotion si elle existe, sinon prix normal.
create or replace function public.variant_sale_price(v public.product_variants)
returns integer
language sql
immutable
set search_path = ''
as $$ select coalesce(v.promo_xof, v.price_xof) $$;

-- ---------- Historique des prix -------------------------------------------
-- Une ligne à la création du format, puis à chaque changement de prix, de
-- promotion ou de statut « démonstration ». Jamais modifiée ni supprimée.
create table public.variant_price_history (
  id            bigint generated always as identity primary key,
  variant_id    uuid not null references public.product_variants (id) on delete restrict,
  price_xof     integer not null,
  promo_xof     integer,
  price_is_demo boolean not null,
  changed_by    uuid,                                   -- auth.uid() de l'administrateur, null = import
  changed_at    timestamptz not null default now()
);
create index variant_price_history_variant_idx on public.variant_price_history (variant_id, changed_at desc);

create or replace function public.tg_variant_price_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     or new.price_xof is distinct from old.price_xof
     or new.promo_xof is distinct from old.promo_xof
     or new.price_is_demo is distinct from old.price_is_demo then
    insert into public.variant_price_history (variant_id, price_xof, promo_xof, price_is_demo, changed_by)
    values (new.id, new.price_xof, new.promo_xof, new.price_is_demo,
            auth.uid());
  end if;
  return new;
end;
$$;
create trigger product_variants_price_history
  after insert or update of price_xof, promo_xof, price_is_demo on public.product_variants
  for each row execute function public.tg_variant_price_history();

-- L'historique est en ajout seul.
create or replace function public.tg_forbid_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'AURA:journal_non_modifiable (%)', tg_table_name using errcode = 'P0001';
end;
$$;
create trigger variant_price_history_immutable
  before update or delete on public.variant_price_history
  for each row execute function public.tg_forbid_change();
