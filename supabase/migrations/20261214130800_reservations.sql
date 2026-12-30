-- =========================================================================
-- AURA PARFUM — Migration 8 : réservations de stock atomiques avec expiration
--
-- Problème corrigé (constaté avec deux connexions PostgreSQL simultanées) :
-- place_order vérifiait le stock sans le réserver. Deux clients pouvaient
-- obtenir chacun une commande pour la dernière unité.
--
-- Désormais, pour chaque format dont le stock est suivi :
--   · place_order RÉSERVE dans la même transaction que la commande, par une
--     mise à jour conditionnelle unique (« reserved + q si disponible ») :
--     PostgreSQL sérialise les deux mises à jour concurrentes sur la ligne de
--     stock, la seconde relit la valeur à jour et échoue proprement ;
--   · la réservation expire (48 h par défaut, public.stock_settings) tant que
--     la commande n'est pas confirmée ; la confirmation la rend permanente ;
--   · chaque réservation a un état (active → consommee | liberee | expiree)
--     qui ne change qu'une fois : une double libération ou une double sortie
--     de stock est impossible, même si deux traitements se croisent ;
--   · l'expédition (ou la remise) exige une réservation active pour chaque
--     format suivi.
-- Les formats non suivis restent commandables sans réservation (inchangé).
-- =========================================================================

-- ---------- Réglage : durée de réservation --------------------------------
create table public.stock_settings (
  id              boolean primary key default true check (id),   -- une seule ligne
  reservation_ttl interval not null default interval '48 hours'
                  check (reservation_ttl between interval '5 minutes' and interval '30 days'),
  updated_at      timestamptz not null default now()
);
insert into public.stock_settings (id) values (true);
create trigger stock_settings_updated_at before update on public.stock_settings
  for each row execute function public.tg_set_updated_at();

-- ---------- Réservations ------------------------------------------------------
create type public.reservation_status as enum ('active', 'consommee', 'liberee', 'expiree');

create table public.stock_reservations (
  id           bigint generated always as identity primary key,
  order_id     uuid not null references public.orders (id) on delete restrict,
  variant_id   uuid not null references public.product_variants (id) on delete restrict,
  quantity     integer not null check (quantity between 1 and 10),
  status       public.reservation_status not null default 'active',
  expires_at   timestamptz,               -- null : sans expiration (commande confirmée)
  created_at   timestamptz not null default now(),
  closed_at    timestamptz,
  close_reason text check (close_reason is null or char_length(close_reason) <= 200),
  check ((status = 'active') = (closed_at is null))
);
-- Une seule réservation active par commande et par format.
create unique index stock_reservations_active_uq on public.stock_reservations (order_id, variant_id) where status = 'active';
create index stock_reservations_expiry_idx on public.stock_reservations (expires_at) where status = 'active' and expires_at is not null;
create index stock_reservations_variant_idx on public.stock_reservations (variant_id) where status = 'active';

-- Une réservation close ne change plus ; ni commande, ni format, ni quantité
-- ne changent jamais ; aucune suppression.
create or replace function public.tg_stock_reservation_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'AURA:journal_non_modifiable (stock_reservations)' using errcode = 'P0001';
  end if;
  if old.status <> 'active'
     or new.order_id <> old.order_id or new.variant_id <> old.variant_id or new.quantity <> old.quantity
     or new.created_at <> old.created_at then
    raise exception 'AURA:reservation_close' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger stock_reservations_guard before update or delete on public.stock_reservations
  for each row execute function public.tg_stock_reservation_guard();

-- Garde-fou : une commande ne sort qu'une fois du stock pour un format.
create unique index stock_movements_one_sale_uq on public.stock_movements (order_id, variant_id) where reason = 'vente';

-- ---------- Opérations internes (aucun rôle du site ne peut les appeler) ----

-- Réserve q unités pour une commande. Renvoie false si le format n'est pas
-- suivi (rien à réserver) ; lève AURA:stock_insuffisant si le disponible ne
-- suffit pas. La mise à jour conditionnelle est l'opération atomique.
create or replace function public._reserve_line(
  p_order uuid, p_variant uuid, p_qty integer, p_expires timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.inventory
     set reserved = reserved + p_qty
   where variant_id = p_variant and is_tracked and on_hand - reserved >= p_qty;
  if not found then
    if exists (select 1 from public.inventory where variant_id = p_variant and is_tracked) then
      raise exception 'AURA:stock_insuffisant' using errcode = 'P0001';
    end if;
    return false;                                   -- format non suivi
  end if;
  insert into public.stock_movements (variant_id, reason, delta_reserved, order_id, created_by)
  values (p_variant, 'reservation', p_qty, p_order, auth.uid());
  insert into public.stock_reservations (order_id, variant_id, quantity, expires_at)
  values (p_order, p_variant, p_qty, p_expires);
  return true;
end;
$$;

-- Ferme une réservation active (consommée, libérée ou expirée) et met le stock
-- à jour. Renvoie false si elle n'était plus active : la mise à jour
-- « where status = 'active' » verrouille la ligne, un second appel concurrent
-- attend puis ne trouve plus rien à fermer.
create or replace function public._close_reservation(
  p_reservation bigint, p_status public.reservation_status, p_reason text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.stock_reservations;
begin
  if p_status = 'active' then
    raise exception 'AURA:mouvement_interdit' using errcode = 'P0001';
  end if;
  update public.stock_reservations
     set status = p_status, closed_at = now(), close_reason = p_reason
   where id = p_reservation and status = 'active'
  returning * into r;
  if not found then
    return false;
  end if;
  if p_status = 'consommee' then
    update public.inventory set on_hand = on_hand - r.quantity, reserved = reserved - r.quantity
     where variant_id = r.variant_id;
    insert into public.stock_movements (variant_id, reason, delta_on_hand, delta_reserved, order_id, note, created_by)
    values (r.variant_id, 'vente', -r.quantity, -r.quantity, r.order_id, p_reason, auth.uid());
  else
    update public.inventory set reserved = reserved - r.quantity where variant_id = r.variant_id;
    insert into public.stock_movements (variant_id, reason, delta_reserved, order_id, note, created_by)
    values (r.variant_id, 'liberation', -r.quantity, r.order_id,
            coalesce(p_reason, case p_status when 'expiree' then 'Réservation expirée' else 'Réservation libérée' end),
            auth.uid());
  end if;
  -- État « stock » de la commande tenu à jour (sa ligne est déjà verrouillée
  -- par l'appelant : admin_set_order_status ou _expire_reservations).
  update public.orders set stock_state = public._order_stock_state(r.order_id) where id = r.order_id;
  return true;
end;
$$;

-- Expire les réservations dépassées d'un format (ou de tous si null).
-- Verrouille la réservation ET sa commande sans jamais attendre (SKIP LOCKED) :
-- une commande en cours de traitement (confirmation…) est laissée à ce
-- traitement, et aucun interblocage n'est possible avec lui.
create or replace function public._expire_reservations(p_variant uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  n integer := 0;
begin
  for v_id in
    select r.id from public.stock_reservations r
      join public.orders o on o.id = r.order_id
     where r.status = 'active' and r.expires_at is not null and r.expires_at <= now()
       and (p_variant is null or r.variant_id = p_variant)
     order by r.variant_id, r.id
     for update of r, o skip locked
  loop
    if public._close_reservation(v_id, 'expiree') then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- Réservations d'une commande pour les formats suivis : prolonge sans limite
-- celles qui sont actives et non dépassées, expire les dépassées, réserve ce
-- qui manque (lève AURA:stock_insuffisant si impossible).
create or replace function public._secure_order_stock(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  it record;
  v_res bigint;
begin
  for it in
    select i.variant_id, i.quantity from public.order_items i where i.order_id = p_order order by i.variant_id
  loop
    select r.id into v_res from public.stock_reservations r
     where r.order_id = p_order and r.variant_id = it.variant_id and r.status = 'active'
     for update;
    if found then
      if exists (select 1 from public.stock_reservations r where r.id = v_res and r.expires_at <= now()) then
        perform public._close_reservation(v_res, 'expiree');
        perform public._reserve_line(p_order, it.variant_id, it.quantity, null);
      else
        update public.stock_reservations set expires_at = null where id = v_res;
      end if;
    else
      perform public._reserve_line(p_order, it.variant_id, it.quantity, null);
    end if;
  end loop;
end;
$$;

-- État « stock » d'une commande, déduit de ses réservations.
create or replace function public._order_stock_state(p_order uuid)
returns public.order_stock_state
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.stock_reservations r where r.order_id = p_order and r.status = 'consommee') then 'sorti'
    when exists (select 1 from public.stock_reservations r where r.order_id = p_order and r.status = 'active') then 'reserve'
    else 'aucun' end::public.order_stock_state
$$;

-- -------------------------------------------------------------------------
-- place_order : même contrat qu'en migration 7, avec réservation atomique.
-- -------------------------------------------------------------------------
create or replace function public.place_order(
  p_idempotency_key uuid,
  p_items           jsonb,
  p_customer        jsonb,
  p_delivery        jsonb,
  p_payment_method  text,
  p_remarks         text default null,
  p_auth_user_id    uuid default null)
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
  r           record;
begin
  if p_idempotency_key is null then
    raise exception 'AURA:idempotence_absente' using errcode = 'P0001';
  end if;

  -- Deux envois simultanés avec la même clé : le second attend le premier,
  -- puis renvoie la même commande (aucune double réservation).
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
    delivery_snapshot, remarks)
  values (
    'AUR-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.order_number_seq')::text, 6, '0'),
    p_idempotency_key, v_hash, v_customer,
    case when v_zone.fee_xof is null then 'a_chiffrer'::public.order_status else 'en_attente'::public.order_status end,
    v_method.id, v_zone.id, v_subtotal, v_zone.fee_xof, v_subtotal + coalesce(v_zone.fee_xof, 0), v_demo,
    jsonb_build_object(
      'full_name', v_name, 'phone', v_phone, 'email', v_email,
      'zone', v_zone.label, 'city', v_city, 'pickup', v_zone.is_pickup,
      'district', case when v_zone.is_pickup then null else v_district end,
      'address', case when v_zone.is_pickup then v_zone.cities[1] else v_address end),
    v_remarks)
  returning * into v_order;

  insert into public.order_items (order_id, variant_id, product_id, product_name, brand_name, sku, ml,
                                  unit_price_xof, list_price_xof, price_was_demo, quantity, line_total_xof)
  select v_order.id, v.id, p.id, p.name, b.name, v.sku, v.ml,
         public.variant_sale_price(v), v.price_xof, v.price_is_demo, c.qty, public.variant_sale_price(v) * c.qty
    from pg_temp.aura_cart c
    join public.product_variants v on v.id = c.variant_id
    join public.products p on p.id = v.product_id
    join public.brands b on b.id = p.brand_id;

  -- ---- Réservation atomique (formats suivis), toujours dans le même ordre
  --      pour éviter les interblocages entre commandes concurrentes ----
  select now() + s.reservation_ttl into v_expires from public.stock_settings s;
  for r in select c.variant_id, c.qty from pg_temp.aura_cart c order by c.variant_id loop
    perform public._expire_reservations(r.variant_id);        -- libère d'abord les réservations dépassées
    if public._reserve_line(v_order.id, r.variant_id, r.qty, v_expires) then
      v_reserved := true;
    end if;
  end loop;
  if v_reserved then
    update public.orders set stock_state = 'reserve' where id = v_order.id;
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (v_order.id, null, v_order.status, p_auth_user_id, 'Commande créée');

  return public.order_summary(v_order.id)
      || jsonb_build_object('replay', false,
                            'reservation_expires_at', case when v_reserved then v_expires end);
end;
$$;

-- -------------------------------------------------------------------------
-- Changement de statut : réservations au lieu de mouvements directs.
--   → confirmee / en_preparation : réservations sécurisées (sans expiration),
--                                  ce qui manque est réservé ou refusé ;
--   → expediee / livree           : chaque format suivi doit avoir une
--                                  réservation active, consommée une seule fois ;
--   → annulee                    : réservations actives libérées.
-- La commande est verrouillée (FOR UPDATE) : deux changements simultanés sont
-- traités l'un après l'autre, le second voit le nouveau statut.
-- -------------------------------------------------------------------------
create or replace function public.admin_set_order_status(
  p_order uuid, p_to public.order_status, p_note text default null)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o        public.orders;
  v_pickup boolean;
  it       record;
  v_res    bigint;
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'AURA:commande_inconnue' using errcode = 'P0001';
  end if;
  select z.is_pickup into v_pickup from public.delivery_zones z where z.id = o.delivery_zone_id;
  if not public.order_transition_allowed(o.status, p_to, v_pickup) then
    raise exception 'AURA:transition_interdite' using errcode = 'P0001';
  end if;
  if p_to = 'annulee' and nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'AURA:motif_obligatoire' using errcode = 'P0001';
  end if;

  if p_to in ('confirmee', 'en_preparation') then
    perform public._secure_order_stock(o.id);
  -- Sortie du stock : à l'expédition, ou à la remise d'une commande « prête au
  -- retrait ». Une commande déjà expédiée ne ressort jamais du stock à la livraison.
  elsif p_to = 'expediee' or (p_to = 'livree' and o.status = 'prete_retrait') then
    for it in
      select i.variant_id, inv.is_tracked
        from public.order_items i join public.inventory inv on inv.variant_id = i.variant_id
       where i.order_id = o.id order by i.variant_id
    loop
      select r.id into v_res from public.stock_reservations r
       where r.order_id = o.id and r.variant_id = it.variant_id and r.status = 'active'
       for update;
      if found then
        if not public._close_reservation(v_res, 'consommee', 'Sortie : ' || p_to) then
          raise exception 'AURA:reservation_invalide' using errcode = 'P0001';
        end if;
      elsif it.is_tracked then
        raise exception 'AURA:reservation_invalide' using errcode = 'P0001';
      end if;
    end loop;
  elsif p_to = 'annulee' then
    for v_res in
      select r.id from public.stock_reservations r
       where r.order_id = o.id and r.status = 'active' order by r.variant_id
    loop
      perform public._close_reservation(v_res, 'liberee', 'Commande annulée');
    end loop;
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (o.id, o.status, p_to, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''));

  update public.orders set
    status = p_to,
    stock_state = public._order_stock_state(o.id),
    confirmed_at = case when p_to = 'confirmee' then now() else confirmed_at end,
    cancelled_at = case when p_to = 'annulee' then now() else cancelled_at end,
    cancel_reason = case when p_to = 'annulee' then btrim(p_note) else cancel_reason end
  where id = o.id
  returning * into o;
  return o;
end;
$$;

-- -------------------------------------------------------------------------
-- Expiration planifiée (à appeler régulièrement, par ex. pg_cron toutes les
-- 15 min — non configuré ici). place_order expire aussi, au passage, les
-- réservations dépassées des formats qu'il demande.
-- -------------------------------------------------------------------------
create or replace function public.release_expired_reservations()
returns integer
language sql
security definer
set search_path = ''
as $$ select public._expire_reservations(null) $$;

create or replace function public.admin_release_expired_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  return public._expire_reservations(null);
end;
$$;

-- Les commandes « reserve » ou « sorti » existantes gardent leur état ; les
-- réservations n'existaient pas avant cette migration (aucune base en service).

-- -------------------------------------------------------------------------
-- Droits et RLS
-- -------------------------------------------------------------------------
revoke all on public.stock_settings, public.stock_reservations from anon, authenticated;
-- Séquences créées par cette migration (colonnes identity) : mêmes règles que la migration 6.
revoke all on all sequences in schema public from anon, authenticated;
alter table public.stock_settings enable row level security;
alter table public.stock_reservations enable row level security;
grant select on public.stock_settings, public.stock_reservations to authenticated;
create policy stock_settings_admin on public.stock_settings for select to authenticated
  using ((select public.is_admin('gestion')));
create policy stock_reservations_admin on public.stock_reservations for select to authenticated
  using ((select public.is_admin('vente')));

revoke all on function public.tg_stock_reservation_guard() from public, anon, authenticated;
revoke all on function public._reserve_line(uuid, uuid, integer, timestamptz) from public, anon, authenticated;
revoke all on function public._close_reservation(bigint, public.reservation_status, text) from public, anon, authenticated;
revoke all on function public._expire_reservations(uuid) from public, anon, authenticated;
revoke all on function public._secure_order_stock(uuid) from public, anon, authenticated;
revoke all on function public._order_stock_state(uuid) from public, anon, authenticated;
revoke all on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) from public, anon, authenticated;
revoke all on function public.admin_set_order_status(uuid, public.order_status, text) from public, anon, authenticated;
revoke all on function public.release_expired_reservations() from public, anon, authenticated;
revoke all on function public.admin_release_expired_reservations() from public, anon, authenticated;

grant execute on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) to service_role;
grant execute on function public.release_expired_reservations() to service_role;
grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.admin_release_expired_reservations() to authenticated;
