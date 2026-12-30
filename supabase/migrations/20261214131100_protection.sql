-- =========================================================================
-- AURA PARFUM — Migration 11 : protection des commandes, double
-- authentification des administrateurs, conservation des données clients
--
-- 1. Abus de stock. Avant : une commande pouvait réserver 30 formats × 10
--    unités pendant 48 h, et, sans IP fiable, un compteur commun de
--    30 commandes par heure bloquait TOUS les clients.
--    Désormais :
--    · on limite le stock que des commandes NON CONFIRMÉES peuvent tenir
--      (par commande, par format, par téléphone, par source vérifiée, et au
--      total) ;
--    · au-delà, ce n'est PAS une commande : une DEMANDE DE DISPONIBILITÉ
--      (statut a_verifier, migration 10) est enregistrée si le stock
--      disponible suffit au moment de la demande, SANS réservation ni
--      paiement. La boutique vérifie le stock puis l'accepte
--      (admin_accept_availability_request : réservation atomique, refus si
--      le stock ne suffit plus, jamais de stock négatif) ou l'annule.
--      Aucun client n'est bloqué à cause des autres ;
--    · plus aucun compteur global qui refuse les commandes : la limite par
--      IP ne s'applique qu'avec une IP vérifiée (ORDER_TRUSTED_IP_HEADER) ;
--    · deux premiers envois simultanés d'une même commande ne sont plus
--      comptés deux fois (verrou d'idempotence pris AVANT le comptage).
--    Les seuils sont dans public.order_protection_settings (une ligne).
--
-- 2. Double authentification (MFA). is_admin() exige désormais un jeton de
--    niveau aal2 (revendication « aal » du JWT Supabase Auth, documentée :
--    sans revendication = aal1). Un administrateur connecté par mot de passe
--    seul n'a plus AUCUN droit d'administration (fonctions admin_* ET lecture
--    des tables réservées), seulement les droits d'un client.
--
-- 3. Conservation. Outils d'anonymisation MANUELS (propriétaire, aal2) :
--    rien n'est planifié, aucune commande ni ligne n'est supprimée ; seules
--    les coordonnées personnelles sont remplacées. La durée de conservation
--    est un choix à valider (voir docs/backend.md).
-- =========================================================================

-- ---------- 1. Réglages de protection -----------------------------------------
create table public.order_protection_settings (
  id                         boolean primary key default true check (id),   -- une seule ligne
  -- Unités qu'une commande non confirmée peut réserver (formats suivis).
  hold_max_units_per_order   integer not null default 6   check (hold_max_units_per_order between 1 and 300),
  -- Unités tenues par les commandes non confirmées d'un même téléphone.
  hold_max_units_per_phone   integer not null default 6   check (hold_max_units_per_phone between 1 and 300),
  -- Unités tenues par les commandes non confirmées d'une même IP VÉRIFIÉE.
  hold_max_units_per_source  integer not null default 12  check (hold_max_units_per_source between 1 and 1000),
  -- Part du stock physique d'un format que les commandes non confirmées
  -- peuvent tenir (en %, au moins 1 unité) : un robot ne vide jamais un format.
  hold_max_share_per_variant integer not null default 50  check (hold_max_share_per_variant between 1 and 100),
  -- Unités tenues par TOUTES les commandes non confirmées réunies.
  hold_max_units_unconfirmed integer not null default 40  check (hold_max_units_unconfirmed between 1 and 100000),
  -- Commandes acceptées par heure (au-delà : refus 429, pour ce téléphone / cette IP seulement).
  orders_per_hour_phone      integer not null default 6   check (orders_per_hour_phone between 1 and 1000),
  orders_per_hour_source     integer not null default 30  check (orders_per_hour_source between 1 and 10000),
  updated_at                 timestamptz not null default now()
);
insert into public.order_protection_settings (id) values (true);
create trigger order_protection_settings_updated_at before update on public.order_protection_settings
  for each row execute function public.tg_set_updated_at();

-- Empreintes salées (ip:/tel:) de la demande, pour compter le stock tenu par
-- source ; motif d'une réservation reportée à la confirmation.
alter table public.orders
  add column source_keys text[]
    check (source_keys is null or (cardinality(source_keys) <= 4
           and array_to_string(source_keys, ',') ~ '^(ip|tel):[0-9a-f]{64}(,(ip|tel):[0-9a-f]{64})*$')),
  add column stock_hold_skipped text
    check (stock_hold_skipped is null or stock_hold_skipped in ('commande', 'format', 'telephone', 'source', 'global')),
  add column anonymized_at timestamptz;
create index orders_source_keys_idx on public.orders using gin (source_keys) where source_keys is not null;
-- Clés étrangères sans index (relevé de l'audit).
create index orders_payment_method_idx on public.orders (payment_method);
create index orders_delivery_zone_idx on public.orders (delivery_zone_id);

alter table public.customers add column anonymized_at timestamptz;

-- Frais de livraison inconnus permis pour une demande de disponibilité
-- (zone sur devis) ; « a_chiffrer » exige toujours des frais inconnus.
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'public.orders'::regclass and contype = 'c'
     and pg_get_constraintdef(oid) like '%a_chiffrer%delivery_fee_xof IS NULL%';
  if c is null then
    raise exception 'contrainte a_chiffrer/frais introuvable';
  end if;
  execute format('alter table public.orders drop constraint %I', c);
end
$$;
alter table public.orders
  add constraint orders_fee_status_ck check (
    (status <> 'a_chiffrer' or delivery_fee_xof is null)
    and (delivery_fee_xof is not null or status in ('a_chiffrer', 'a_verifier', 'annulee'))),
  -- Aucun paiement pour une demande non confirmée.
  add constraint orders_request_unpaid_ck check (status <> 'a_verifier' or payment_status = 'non_payee');

-- Transitions : une demande ne devient une commande que par
-- admin_accept_availability_request ; sinon, seule l'annulation est permise.
create or replace function public.order_transition_allowed(
  p_from public.order_status, p_to public.order_status, p_pickup boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'a_verifier'     then p_to = 'annulee'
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

-- Vérifie le stock disponible d'un format suivi SANS le réserver.
create or replace function public._check_line(p_variant uuid, p_qty integer)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.inventory i
              where i.variant_id = p_variant and i.is_tracked and i.on_hand - i.reserved < p_qty) then
    raise exception 'AURA:stock_insuffisant' using errcode = 'P0001';
  end if;
end;
$$;

-- -------------------------------------------------------------------------
-- _place_order : contrat de place_order (migration 8) + p_source_keys.
-- Différences : plafonds de stock tenu par les commandes non confirmées ;
-- au-delà, vérification sans réservation (stock_hold_skipped renseigné).
-- L'empreinte d'idempotence ne dépend PAS des sources : un nouvel essai
-- depuis un autre réseau renvoie la même commande.
-- -------------------------------------------------------------------------
create or replace function public._place_order(
  p_idempotency_key uuid,
  p_items           jsonb,
  p_customer        jsonb,
  p_delivery        jsonb,
  p_payment_method  text,
  p_remarks         text,
  p_auth_user_id    uuid,
  p_source_keys     text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash      text;
  v_existing  public.orders;
  v_zone      public.delivery_zones;
  v_method    public.payment_methods;
  v_prot      public.order_protection_settings;
  v_customer  uuid;
  v_order     public.orders;
  v_city      text := btrim(coalesce(p_delivery ->> 'city', ''));
  v_district  text := btrim(coalesce(p_delivery ->> 'district', ''));
  v_address   text := btrim(coalesce(p_delivery ->> 'address', ''));
  v_name      text := btrim(coalesce(p_customer ->> 'full_name', ''));
  v_phone     text := btrim(coalesce(p_customer ->> 'phone', ''));
  v_email     text := nullif(btrim(coalesce(p_customer ->> 'email', '')), '');
  v_remarks   text := nullif(btrim(coalesce(p_remarks, '')), '');
  v_subtotal  integer := 0;
  v_demo      boolean := false;
  v_lines     integer;
  v_expires   timestamptz;
  v_reserved  boolean := false;
  v_units     integer := 0;
  v_held      integer;
  v_skip      text;
  k           text;
  r           record;
begin
  if p_idempotency_key is null then
    raise exception 'AURA:idempotence_absente' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('aura:place_order:' || p_idempotency_key::text, 0));

  v_hash := encode(sha256(convert_to(jsonb_build_array(
              p_items, p_customer, p_delivery, p_payment_method, v_remarks, p_auth_user_id)::text, 'UTF8')), 'hex');

  select * into v_existing from public.orders where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_hash <> v_hash then
      raise exception 'AURA:idempotence_conflit' using errcode = 'P0001';
    end if;
    return public.order_summary(v_existing.id) || jsonb_build_object('replay', true);
  end if;

  if p_source_keys is not null and (cardinality(p_source_keys) > 4
     or array_to_string(p_source_keys, ',') !~ '^((ip|tel):[0-9a-f]{64}(,(ip|tel):[0-9a-f]{64})*)?$') then
    raise exception 'AURA:requete_invalide' using errcode = 'P0001';
  end if;

  -- ---- Articles : forme, quantités, fusion des doublons ----
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'AURA:panier_vide' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 30 then
    raise exception 'AURA:panier_trop_grand' using errcode = 'P0001';
  end if;

  create temporary table if not exists pg_temp.aura_cart (
    variant_id uuid primary key, qty integer not null
  ) on commit drop;
  truncate pg_temp.aura_cart;

  for r in
    select e.value as it from jsonb_array_elements(p_items) e
  loop
    if coalesce(jsonb_typeof(r.it), '') <> 'object'
       or coalesce(jsonb_typeof(r.it -> 'qty'), '') <> 'number'
       or coalesce(r.it ->> 'qty', '') !~ '^[0-9]{1,2}$'
       or (r.it ->> 'qty')::integer not between 1 and 10 then
      raise exception 'AURA:quantite_invalide' using errcode = 'P0001';
    end if;
    insert into pg_temp.aura_cart (variant_id, qty)
    select v.id, (r.it ->> 'qty')::integer
      from public.product_variants v
      join public.products p on p.id = v.product_id
     where v.is_active and p.is_active
       and case when r.it ? 'sku' then v.sku = r.it ->> 'sku'
                when coalesce(r.it ->> 'variant_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then v.id = (r.it ->> 'variant_id')::uuid
                else false end
    on conflict (variant_id) do update set qty = pg_temp.aura_cart.qty + excluded.qty;
    if not found then
      raise exception 'AURA:article_indisponible' using errcode = 'P0001';
    end if;
  end loop;
  if exists (select 1 from pg_temp.aura_cart where qty > 10) then
    raise exception 'AURA:quantite_invalide' using errcode = 'P0001';
  end if;

  -- ---- Livraison et paiement ----
  select * into v_zone from public.delivery_zones z
   where z.is_active and v_city = any (z.cities)
   order by z.sort_order limit 1;
  if not found then
    raise exception 'AURA:ville_inconnue' using errcode = 'P0001';
  end if;
  select * into v_method from public.payment_methods m where m.is_active and m.id = p_payment_method;
  if not found then
    raise exception 'AURA:paiement_inconnu' using errcode = 'P0001';
  end if;
  if v_method.senegal_only and v_zone.is_international then
    raise exception 'AURA:paiement_indisponible_zone' using errcode = 'P0001';
  end if;

  -- ---- Coordonnées ----
  if char_length(v_name) not between 2 and 120 then
    raise exception 'AURA:nom_invalide' using errcode = 'P0001';
  end if;
  if not public.phone_ok(v_phone, v_zone.is_international) or char_length(v_phone) > 40 then
    raise exception 'AURA:telephone_invalide' using errcode = 'P0001';
  end if;
  if v_email is not null and (char_length(v_email) > 200 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'AURA:email_invalide' using errcode = 'P0001';
  end if;
  if not v_zone.is_pickup and (v_district = '' or char_length(v_address) < 4
                               or char_length(v_district) > 120 or char_length(v_address) > 300) then
    raise exception 'AURA:adresse_invalide' using errcode = 'P0001';
  end if;
  if v_remarks is not null and char_length(v_remarks) > 1000 then
    raise exception 'AURA:remarques_trop_longues' using errcode = 'P0001';
  end if;

  -- ---- Stock tenu par les commandes non confirmées : plafonds ----
  -- Un seul calcul à la fois (verrou de transaction) : deux commandes
  -- simultanées ne peuvent pas dépasser ensemble un plafond. Ordre des
  -- verrous : idempotence → ce verrou → lignes de stock (pas d'interblocage).
  select coalesce(sum(c.qty), 0) into v_units
    from pg_temp.aura_cart c join public.inventory i on i.variant_id = c.variant_id
   where i.is_tracked;
  if v_units > 0 then
    perform pg_advisory_xact_lock(hashtextextended('aura:stock_hold', 0));
    for r in select c.variant_id from pg_temp.aura_cart c order by c.variant_id loop
      perform public._expire_reservations(r.variant_id);      -- libère d'abord les réservations dépassées
    end loop;
    select * into v_prot from public.order_protection_settings;
    if v_units > v_prot.hold_max_units_per_order then
      v_skip := 'commande';
    elsif exists (
        select 1 from pg_temp.aura_cart c join public.inventory i on i.variant_id = c.variant_id
         where i.is_tracked
           and (select coalesce(sum(s.quantity), 0) from public.stock_reservations s
                 where s.variant_id = c.variant_id and s.status = 'active' and s.expires_at is not null) + c.qty
               > greatest(1, (i.on_hand * v_prot.hold_max_share_per_variant) / 100)) then
      v_skip := 'format';
    elsif (select coalesce(sum(s.quantity), 0) from public.stock_reservations s
            where s.status = 'active' and s.expires_at is not null) + v_units > v_prot.hold_max_units_unconfirmed then
      v_skip := 'global';
    else
      foreach k in array coalesce(p_source_keys, '{}'::text[]) loop
        select coalesce(sum(s.quantity), 0) into v_held
          from public.stock_reservations s join public.orders o on o.id = s.order_id
         where s.status = 'active' and s.expires_at is not null and o.source_keys @> array[k];
        if v_held + v_units > (case when k like 'tel:%' then v_prot.hold_max_units_per_phone
                                    else v_prot.hold_max_units_per_source end) then
          v_skip := case when k like 'tel:%' then 'telephone' else 'source' end;
          exit;
        end if;
      end loop;
    end if;
  end if;

  -- ---- Client : compte existant ou nouvel invité ----
  if p_auth_user_id is not null then
    select c.id into v_customer from public.customers c where c.auth_user_id = p_auth_user_id;
    if not found then
      insert into public.customers (auth_user_id, full_name, phone, email)
      values (p_auth_user_id, v_name, v_phone, v_email)
      returning id into v_customer;
    end if;
  else
    insert into public.customers (full_name, phone, email)
    values (v_name, v_phone, v_email)
    returning id into v_customer;
  end if;

  -- ---- Montants : uniquement depuis le catalogue ----
  select coalesce(sum(public.variant_sale_price(v) * c.qty), 0), coalesce(bool_or(v.price_is_demo), false), count(*)
    into v_subtotal, v_demo, v_lines
    from pg_temp.aura_cart c join public.product_variants v on v.id = c.variant_id;

  insert into public.orders (
    order_number, idempotency_key, request_hash, customer_id, status, payment_method,
    delivery_zone_id, subtotal_xof, delivery_fee_xof, total_xof, prices_were_demo,
    delivery_snapshot, remarks, source_keys, stock_hold_skipped)
  values (
    'AUR-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.order_number_seq')::text, 6, '0'),
    p_idempotency_key, v_hash, v_customer,
    case when v_skip is not null then 'a_verifier'::public.order_status
         when v_zone.fee_xof is null then 'a_chiffrer'::public.order_status
         else 'en_attente'::public.order_status end,
    v_method.id, v_zone.id, v_subtotal, v_zone.fee_xof, v_subtotal + coalesce(v_zone.fee_xof, 0), v_demo,
    jsonb_build_object(
      'full_name', v_name, 'phone', v_phone, 'email', v_email,
      'zone', v_zone.label, 'city', v_city, 'pickup', v_zone.is_pickup,
      'district', case when v_zone.is_pickup then null else v_district end,
      'address', case when v_zone.is_pickup then v_zone.cities[1] else v_address end),
    v_remarks, nullif(p_source_keys, '{}'::text[]), v_skip)
  returning * into v_order;

  insert into public.order_items (order_id, variant_id, product_id, product_name, brand_name, sku, ml,
                                  unit_price_xof, list_price_xof, price_was_demo, quantity, line_total_xof)
  select v_order.id, v.id, p.id, p.name, b.name, v.sku, v.ml,
         public.variant_sale_price(v), v.price_xof, v.price_is_demo, c.qty, public.variant_sale_price(v) * c.qty
    from pg_temp.aura_cart c
    join public.product_variants v on v.id = c.variant_id
    join public.products p on p.id = v.product_id
    join public.brands b on b.id = p.brand_id;

  -- ---- Réservation atomique, ou simple vérification si un plafond est atteint ----
  select now() + s.reservation_ttl into v_expires from public.stock_settings s;
  for r in select c.variant_id, c.qty from pg_temp.aura_cart c order by c.variant_id loop
    if v_skip is null then
      if public._reserve_line(v_order.id, r.variant_id, r.qty, v_expires) then
        v_reserved := true;
      end if;
    else
      perform public._check_line(r.variant_id, r.qty);
    end if;
  end loop;
  if v_reserved then
    update public.orders set stock_state = 'reserve' where id = v_order.id;
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (v_order.id, null, v_order.status, p_auth_user_id,
          case when v_skip is null then 'Commande créée'
               else 'Demande de disponibilité, sans réservation (plafond : ' || v_skip || ')' end);

  return public.order_summary(v_order.id)
      || jsonb_build_object('replay', false,
                            'reservation_expires_at', case when v_reserved then v_expires end,
                            'stock_hold_deferred', v_skip is not null);
end;
$$;

-- place_order : même signature et mêmes droits qu'avant (service_role seul).
create or replace function public.place_order(
  p_idempotency_key uuid,
  p_items           jsonb,
  p_customer        jsonb,
  p_delivery        jsonb,
  p_payment_method  text,
  p_remarks         text default null,
  p_auth_user_id    uuid default null)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public._place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                             p_payment_method, p_remarks, p_auth_user_id, null)
$$;

-- -------------------------------------------------------------------------
-- create_order_checked : même signature. Le verrou d'idempotence est pris
-- AVANT le comptage : un second envoi simultané de la même commande attend
-- le premier, voit la commande et n'est pas compté.
-- Limites horaires lues dans order_protection_settings.
-- -------------------------------------------------------------------------
create or replace function public.create_order_checked(
  p_idempotency_key uuid,
  p_items           jsonb,
  p_customer        jsonb,
  p_delivery        jsonb,
  p_payment_method  text,
  p_remarks         text,
  p_auth_user_id    uuid,
  p_rate_keys       text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k       text;
  n       integer;
  v_limit integer;
  v_prot  public.order_protection_settings;
  v_win   timestamptz := date_trunc('hour', now());
begin
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('aura:place_order:' || p_idempotency_key::text, 0));
    if exists (select 1 from public.orders o where o.idempotency_key = p_idempotency_key) then
      -- Commande déjà créée : renvoyée (ou contenu différent refusé), jamais comptée.
      return public._place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                                 p_payment_method, p_remarks, p_auth_user_id, null);
    end if;
  end if;

  if p_rate_keys is null or cardinality(p_rate_keys) > 4 then
    raise exception 'AURA:requete_invalide' using errcode = 'P0001';
  end if;
  select * into v_prot from public.order_protection_settings;
  foreach k in array p_rate_keys loop
    if k is null or k !~ '^(ip|tel):[0-9a-f]{64}$' then
      raise exception 'AURA:requete_invalide' using errcode = 'P0001';
    end if;
    v_limit := case when k like 'ip:%' then v_prot.orders_per_hour_source else v_prot.orders_per_hour_phone end;
    insert into public.order_rate_limits as l (bucket, window_start, hits)
    values (k, v_win, 1)
    on conflict (bucket, window_start) do update set hits = l.hits + 1
    returning l.hits into n;
    if n > v_limit then
      raise exception 'AURA:trop_de_commandes' using errcode = 'P0001';
    end if;
  end loop;

  delete from public.order_rate_limits where window_start < now() - interval '2 days';

  return public._place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                             p_payment_method, p_remarks, p_auth_user_id, p_rate_keys);
end;
$$;

-- -------------------------------------------------------------------------
-- Acceptation d'une demande de disponibilité, après vérification du stock
-- par la boutique (rôle « vente » au moins, jeton aal2).
-- · commande verrouillée et statut exigé a_verifier : une seconde
--   acceptation (simultanée ou non) est refusée (transition_interdite) ;
-- · réservation atomique de chaque format suivi (_reserve_line : mise à jour
--   conditionnelle, jamais de stock négatif) ; si un format manque, TOUT est
--   annulé (AURA:stock_insuffisant) et la demande reste à vérifier ;
-- · la demande devient une commande « en attente » (ou « à chiffrer » si les
--   frais de livraison sont sur devis), avec la même durée de réservation
--   qu'une commande ordinaire. Les plafonds anti-abus ne s'appliquent pas :
--   c'est une décision de la boutique.
-- -------------------------------------------------------------------------
create or replace function public.admin_accept_availability_request(p_order uuid, p_note text default null)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o         public.orders;
  it        record;
  v_expires timestamptz;
  v_to      public.order_status;
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'AURA:commande_inconnue' using errcode = 'P0001';
  end if;
  if o.status <> 'a_verifier' then
    raise exception 'AURA:transition_interdite' using errcode = 'P0001';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'AURA:remarques_trop_longues' using errcode = 'P0001';
  end if;

  select now() + s.reservation_ttl into v_expires from public.stock_settings s;
  for it in
    select i.variant_id, i.quantity from public.order_items i where i.order_id = o.id order by i.variant_id
  loop
    perform public._expire_reservations(it.variant_id);
    perform public._reserve_line(o.id, it.variant_id, it.quantity, v_expires);
  end loop;

  v_to := case when o.delivery_fee_xof is null then 'a_chiffrer'::public.order_status else 'en_attente'::public.order_status end;
  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (o.id, o.status, v_to, auth.uid(),
          coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Disponibilité vérifiée par la boutique'));
  update public.orders
     set status = v_to, stock_state = public._order_stock_state(o.id)
   where id = o.id
  returning * into o;
  return o;
end;
$$;

-- ---------- 2. Double authentification des administrateurs ------------------
-- Niveau du jeton : revendication « aal » (aal1 ou aal2) posée par Supabase
-- Auth ; absente = aal1. Un jeton reste valable jusqu'à son expiration : un
-- facteur retiré ne fait redescendre le niveau qu'au renouvellement du jeton.
create or replace function public.is_admin(p_min_role public.admin_role default 'vente')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (
       select 1 from public.admin_users a
        where a.user_id = auth.uid() and a.is_active and a.role <= p_min_role)
$$;

-- ---------- 3. Conservation des données clients ------------------------------
-- Journal des anonymisations (aucune donnée personnelle), non modifiable.
create table public.data_retention_log (
  id          bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete restrict,
  orders      integer not null check (orders >= 0),
  reason      text not null check (char_length(btrim(reason)) between 3 and 200),
  done_by     uuid,
  done_at     timestamptz not null default now()
);
create trigger data_retention_log_immutable before update or delete on public.data_retention_log
  for each row execute function public.tg_forbid_change();

-- Anonymise UN client sans compte (invité, ou compte supprimé) dont toutes
-- les commandes sont terminées (livrée ou annulée). Conserve : commandes,
-- montants, lignes, statuts, ville et zone de livraison. Remplace : nom,
-- téléphone, e-mail, adresse, quartier, remarques, empreintes de source.
-- Renvoie le nombre de commandes touchées.
create or replace function public._anonymize_customer(p_customer uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.customers;
  n integer;
begin
  select * into c from public.customers where id = p_customer for update;
  if not found then
    raise exception 'AURA:client_inconnu' using errcode = 'P0001';
  end if;
  if c.anonymized_at is not null then
    return 0;
  end if;
  if c.auth_user_id is not null then
    raise exception 'AURA:compte_actif' using errcode = 'P0001';
  end if;
  perform 1 from public.orders o where o.customer_id = p_customer for update;
  if exists (select 1 from public.orders o where o.customer_id = p_customer and o.status not in ('livree', 'annulee')) then
    raise exception 'AURA:commande_en_cours' using errcode = 'P0001';
  end if;

  update public.orders o
     set delivery_snapshot = jsonb_build_object(
           'anonymized', true,
           'zone', o.delivery_snapshot -> 'zone', 'city', o.delivery_snapshot -> 'city',
           'pickup', o.delivery_snapshot -> 'pickup'),
         remarks = null, source_keys = null, anonymized_at = now()
   where o.customer_id = p_customer;
  get diagnostics n = row_count;

  update public.customers
     set full_name = 'Client anonymisé', phone = '000000', email = null, address = null, anonymized_at = now()
   where id = p_customer;

  insert into public.data_retention_log (customer_id, orders, reason, done_by)
  values (p_customer, n, btrim(p_reason), auth.uid());
  return n;
end;
$$;

-- Demande d'effacement d'une personne : propriétaire seulement (aal2).
create or replace function public.admin_anonymize_customer(p_customer uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin('proprietaire') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 200 then
    raise exception 'AURA:motif_obligatoire' using errcode = 'P0001';
  end if;
  return public._anonymize_customer(p_customer, p_reason);
end;
$$;

-- Clients sans compte, non anonymisés, dont toutes les commandes sont
-- terminées et dont la dernière commande date de plus de p_inactive_for.
-- Sans p_confirm : simple décompte, rien n'est modifié. Jamais planifié.
-- Au plus 500 clients par appel.
create or replace function public.admin_anonymize_inactive_customers(
  p_inactive_for interval, p_confirm boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  n    integer := 0;
begin
  if not public.is_admin('proprietaire') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  if p_inactive_for is null or p_inactive_for < interval '30 days' then
    raise exception 'AURA:duree_invalide' using errcode = 'P0001';
  end if;
  for v_id in
    select c.id from public.customers c
     where c.auth_user_id is null and c.anonymized_at is null
       and not exists (select 1 from public.orders o
                        where o.customer_id = c.id
                          and (o.status not in ('livree', 'annulee') or o.created_at > now() - p_inactive_for))
       and c.created_at <= now() - p_inactive_for
     order by c.created_at
     limit 500
  loop
    n := n + 1;
    if coalesce(p_confirm, false) then
      perform public._anonymize_customer(v_id, 'Conservation : inactif depuis ' || p_inactive_for::text);
    end if;
  end loop;
  return n;
end;
$$;

-- -------------------------------------------------------------------------
-- Droits et RLS (mêmes règles que la migration 6)
-- -------------------------------------------------------------------------
revoke all on public.order_protection_settings, public.data_retention_log from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter table public.order_protection_settings enable row level security;
alter table public.data_retention_log enable row level security;
grant select on public.order_protection_settings, public.data_retention_log to authenticated;
create policy order_protection_settings_admin on public.order_protection_settings for select to authenticated
  using ((select public.is_admin('gestion')));
create policy data_retention_log_admin on public.data_retention_log for select to authenticated
  using ((select public.is_admin('proprietaire')));

revoke all on function public._check_line(uuid, integer) from public, anon, authenticated;
revoke all on function public._place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) from public, anon, authenticated;
revoke all on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) from public, anon, authenticated;
revoke all on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) from public, anon, authenticated;
revoke all on function public.is_admin(public.admin_role) from public;
revoke all on function public._anonymize_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_anonymize_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_accept_availability_request(uuid, text) from public, anon, authenticated;
revoke all on function public.order_transition_allowed(public.order_status, public.order_status, boolean) from public, anon;
revoke all on function public.admin_anonymize_inactive_customers(interval, boolean) from public, anon, authenticated;

grant execute on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) to service_role;
grant execute on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) to service_role;
grant execute on function public.is_admin(public.admin_role) to anon, authenticated;
grant execute on function public.admin_anonymize_customer(uuid, text) to authenticated;
grant execute on function public.admin_accept_availability_request(uuid, text) to authenticated;
grant execute on function public.order_transition_allowed(public.order_status, public.order_status, boolean) to authenticated;
grant execute on function public.admin_anonymize_inactive_customers(interval, boolean) to authenticated;
