-- =========================================================================
-- AURA PARFUM — Migration 3 : clients et profils
--
-- Un client est soit un compte (auth_user_id renseigné : c'est aussi son
-- profil), soit un invité (auth_user_id null) créé par une commande.
-- Les invités ne sont jamais fusionnés par numéro de téléphone : ce serait
-- rattacher les commandes d'une personne à un inconnu qui saisit le même numéro.
-- =========================================================================

create table public.customers (
  id           uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  full_name    text not null check (char_length(btrim(full_name)) between 2 and 120),
  phone        text not null
               check (char_length(phone) between 6 and 40 and phone ~ '^[0-9 +().-]+$'),
  email        text check (email is null or (char_length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  address      text check (address is null or char_length(address) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index customers_phone_idx on public.customers (phone);
create trigger customers_updated_at before update on public.customers
  for each row execute function public.tg_set_updated_at();
