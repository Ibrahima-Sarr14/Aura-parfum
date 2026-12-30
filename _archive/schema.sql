-- =========================================================================
-- AURA PARFUM — schéma Supabase
-- À coller dans Supabase > SQL Editor > New query > Run.
-- Réexécutable sans risque (create if not exists / drop policy if exists).
--
-- Principe : le site publie avec la clé publique « anon ». La sécurité repose
-- UNIQUEMENT sur ces règles RLS.
--   · Un visiteur (même sans compte) peut ENVOYER une commande, une demande de
--     consultation ou une inscription à la lettre. Il ne peut rien LIRE.
--   · Un client connecté ne lit que ses propres commandes, profil, liste de
--     désirs et panier.
--   · Personne ne peut modifier ni supprimer une commande depuis le site.
--   · L'équipe de la boutique lit et traite les commandes depuis le tableau de
--     bord Supabase (Table Editor), qui contourne le RLS.
-- Correspond à assets/js/api.js (noms de tables et de colonnes identiques).
-- =========================================================================

-- ---------- Profils (1 ligne par compte) ---------------------------------
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null default '' check (char_length(full_name) <= 120),
  phone      text not null default '' check (char_length(phone) <= 40),
  address    text not null default '' check (char_length(address) <= 300),
  updated_at timestamptz not null default now()
);

-- ---------- Commandes -----------------------------------------------------
create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  order_ref        text not null unique check (char_length(order_ref) between 4 and 32),
  user_id          uuid references auth.users (id) on delete set null,
  items            jsonb not null
                   check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 50),
  total_xof        integer not null check (total_xof >= 0),
  delivery_fee_xof integer check (delivery_fee_xof is null or delivery_fee_xof >= 0),
  delivery_address jsonb,
  payment_method   text not null check (payment_method in ('wave', 'orange-money', 'livraison')),
  payment_phone    text check (payment_phone is null or char_length(payment_phone) <= 40),
  remarks          text check (remarks is null or char_length(remarks) <= 1000),
  phone            text not null check (char_length(phone) between 6 and 40),
  email            text check (email is null or char_length(email) <= 200),
  status           text not null default 'nouvelle'
                   check (status in ('nouvelle', 'confirmee', 'payee', 'expediee', 'livree', 'annulee')),
  created_at       timestamptz not null default now()
);
create index if not exists orders_user_idx    on public.orders (user_id, created_at desc);
create index if not exists orders_created_idx on public.orders (created_at desc);

-- ---------- Lettre d'information -----------------------------------------
create table if not exists public.newsletter (
  id         uuid primary key default gen_random_uuid(),
  email      text not null
             check (char_length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  created_at timestamptz not null default now()
);
create unique index if not exists newsletter_email_uq on public.newsletter (lower(email));

-- ---------- Consultations privées (formulaire de contact) -----------------
create table if not exists public.consultations (
  id             uuid primary key default gen_random_uuid(),
  full_name      text not null check (char_length(full_name) between 1 and 120),
  phone          text check (phone is null or char_length(phone) <= 40),
  email          text check (email is null or char_length(email) <= 200),
  preferred_date date,
  notes          text check (notes is null or char_length(notes) <= 2000),
  status         text not null default 'nouvelle' check (status in ('nouvelle', 'planifiee', 'terminee', 'annulee')),
  created_at     timestamptz not null default now()
);

-- ---------- Liste de désirs ----------------------------------------------
create table if not exists public.wishlist (
  user_id    uuid not null references auth.users (id) on delete cascade,
  parfum_id  text not null check (char_length(parfum_id) between 1 and 120),
  created_at timestamptz not null default now(),
  primary key (user_id, parfum_id)
);

-- ---------- Panier synchronisé (client connecté) --------------------------
create table if not exists public.carts (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  items      jsonb not null default '[]'::jsonb
             check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50),
  updated_at timestamptz not null default now()
);

-- =========================================================================
-- RLS : tout est fermé par défaut, on ouvre au cas par cas.
-- =========================================================================
alter table public.profiles      enable row level security;
alter table public.orders        enable row level security;
alter table public.newsletter    enable row level security;
alter table public.consultations enable row level security;
alter table public.wishlist      enable row level security;
alter table public.carts         enable row level security;

-- Profils : chacun voit et modifie le sien.
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists profiles_insert_own on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_insert_own on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Commandes : envoi libre (invité ou connecté), lecture de ses propres commandes.
-- Le statut ne peut être que « nouvelle » à la création ; aucune modification
-- ni suppression côté site.
drop policy if exists orders_insert on public.orders;
drop policy if exists orders_select_own on public.orders;
create policy orders_insert on public.orders for insert to anon, authenticated
  with check (status = 'nouvelle' and (user_id is null or user_id = auth.uid()));
create policy orders_select_own on public.orders for select to authenticated
  using (user_id = auth.uid());

-- Lettre et consultations : envoi seul, jamais de lecture.
drop policy if exists newsletter_insert on public.newsletter;
create policy newsletter_insert on public.newsletter for insert to anon, authenticated with check (true);

drop policy if exists consultations_insert on public.consultations;
create policy consultations_insert on public.consultations for insert to anon, authenticated
  with check (status = 'nouvelle');

-- Liste de désirs et panier : propriétaire uniquement.
drop policy if exists wishlist_own on public.wishlist;
create policy wishlist_own on public.wishlist for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists carts_own on public.carts;
create policy carts_own on public.carts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =========================================================================
-- Supabase > Authentication > Providers : activer « Email ». Pour un lancement
-- simple, laissez la confirmation d'e-mail activée (compte.js gère `needsConfirm`).
-- =========================================================================
