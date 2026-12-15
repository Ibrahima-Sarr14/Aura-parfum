-- =========================================================================
-- AURA PARFUM — Migration 12 : protection anti-abus des demandes de
-- disponibilité (a_verifier)
--
-- Constat (audit phase 20) : une demande a_verifier ne réserve rien, donc
-- aucun plafond de stock tenu ne la limite. Seul le compteur horaire par
-- téléphone (6 par heure, fenêtre FIXE) la freinait : en changeant de
-- numéro, ou en envoyant autour d'un changement d'heure, on pouvait remplir
-- sans fin la liste des demandes à vérifier.
--
-- Ajouts (aucune règle existante supprimée ni affaiblie) :
--   1. Fenêtre GLISSANTE de 60 minutes pour les limites horaires existantes
--      (6 par téléphone, 30 par IP vérifiée) : compteurs par minute, plus de
--      doublement au changement d'heure. Seuils inchangés.
--   2. Demande en double : même téléphone, mêmes formats et mêmes quantités,
--      demande encore « à vérifier » depuis moins de 24 h → refus 409, sans
--      révéler la référence existante. Même panier depuis un AUTRE numéro, ou
--      panier différent : accepté (deux clients peuvent vouloir le même parfum).
--   3. Quota de demandes sur 24 h glissantes, par téléphone (3) et par IP
--      vérifiée (15, adresses partagées prises en compte), compté sur les
--      demandes créées, quel que soit leur sort → refus 429.
--   4. Soupape globale : au plus 50 demandes « à vérifier » créées sur 24 h
--      glissantes ; au-delà, nouvelles demandes refusées (429) avec renvoi
--      vers WhatsApp. Les commandes ordinaires (avec réservation) ne sont
--      jamais touchées. Retour automatique à la normale en 24 h.
--   5. Conservation : les empreintes salées (orders.source_keys) sont
--      effacées 7 jours après la commande, sauf réservation non confirmée
--      encore active (elles servent à compter le stock tenu par source).
-- Seuils réglables dans order_protection_settings ; jamais envoyés au site.
-- Aucune donnée en clair : seulement les empreintes déjà calculées par la
-- fonction create-order (sha256 salé par un secret serveur).
-- =========================================================================

-- ---------- 1. Réglages ----------
alter table public.order_protection_settings
  -- Demandes de disponibilité créées sur 24 h glissantes, par téléphone.
  add column requests_per_day_phone  integer not null default 3  check (requests_per_day_phone between 1 and 100),
  -- … par IP VÉRIFIÉE (adresse parfois partagée : réseau mobile, bureau).
  add column requests_per_day_source integer not null default 15 check (requests_per_day_source between 1 and 1000),
  -- Demandes encore « à vérifier » créées sur 24 h glissantes, tous clients réunis.
  add column requests_pending_max    integer not null default 50 check (requests_pending_max between 1 and 100000);

-- ---------- 2. Contrôle d'une demande de disponibilité ----------
-- Appelé par _place_order seulement quand la commande devient une demande
-- (v_skip renseigné), après lecture du panier dans pg_temp.aura_cart.
create or replace function public._request_guard(p_source_keys text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prot  public.order_protection_settings;
  v_since timestamptz := now() - interval '24 hours';
  k       text;
  n       integer;
  v_limit integer;
begin
  select * into v_prot from public.order_protection_settings;

  -- Doublon : même téléphone, même panier (formats ET quantités), encore à vérifier.
  foreach k in array coalesce(p_source_keys, '{}'::text[]) loop
    continue when k not like 'tel:%';
    if exists (
      select 1 from public.orders o
       where o.status = 'a_verifier' and o.created_at > v_since and o.source_keys @> array[k]
         and not exists (select i.variant_id, i.quantity from public.order_items i where i.order_id = o.id
                         except select c.variant_id, c.qty from pg_temp.aura_cart c)
         and not exists (select c.variant_id, c.qty from pg_temp.aura_cart c
                         except select i.variant_id, i.quantity from public.order_items i where i.order_id = o.id)) then
      raise exception 'AURA:demande_en_double' using errcode = 'P0001';
    end if;
  end loop;

  -- Quota par source (téléphone, IP vérifiée) sur 24 h glissantes.
  foreach k in array coalesce(p_source_keys, '{}'::text[]) loop
    select count(*) into n from public.orders o
     where o.stock_hold_skipped is not null and o.created_at > v_since and o.source_keys @> array[k];
    v_limit := case when k like 'tel:%' then v_prot.requests_per_day_phone else v_prot.requests_per_day_source end;
    if n >= v_limit then
      raise exception 'AURA:trop_de_demandes' using errcode = 'P0001';
    end if;
  end loop;

  -- Soupape globale : la liste des demandes à vérifier reste bornée.
  select count(*) into n from public.orders o where o.status = 'a_verifier' and o.created_at > v_since;
  if n >= v_prot.requests_pending_max then
    raise exception 'AURA:demandes_saturees' using errcode = 'P0001';
  end if;
end;
$$;

-- ---------- 3. _place_order : identique à la migration 11, plus l'appel à _request_guard ----------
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

  -- ---- Demande de disponibilité : protections anti-abus (migration 12) ----
  -- Toujours sous le verrou « aura:stock_hold » (v_skip n'est fixé que dans
  -- la section verrouillée) : des demandes simultanées sont comptées en série.
  if v_skip is not null then
    perform public._request_guard(p_source_keys);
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

-- ---------- 3 bis. Conservation limitée des empreintes de source ----------
-- Efface orders.source_keys des commandes de plus de 7 jours, au plus p_limit
-- lignes par appel (les plus anciennes d'abord). Garde les empreintes d'une
-- commande qui tient encore une réservation NON confirmée (active, avec
-- échéance) : ce sont exactement celles que comptent les plafonds de stock
-- tenu par téléphone / IP (_place_order). Les règles de demandes n'utilisent
-- que les dernières 24 h : rien d'utile n'est effacé.
-- Relançable sans effet : une empreinte effacée n'est plus sélectionnée.
-- « skip locked » : deux commandes simultanées ne s'attendent jamais ici ;
-- une ligne verrouillée par une autre transaction est reprise à l'appel suivant.
-- Appelée par create_order_checked à chaque commande (pas de tâche planifiée) :
-- sans nouvelle commande, l'effacement attend la commande suivante.
create index orders_source_keys_age_idx on public.orders (created_at) where source_keys is not null;

create or replace function public._purge_source_keys(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.orders o set source_keys = null
   where o.id in (select x.id from public.orders x
                   where x.source_keys is not null and x.created_at < now() - interval '7 days'
                     and not exists (select 1 from public.stock_reservations s
                                      where s.order_id = x.id and s.status = 'active' and s.expires_at is not null)
                   order by x.created_at
                   limit greatest(1, least(coalesce(p_limit, 200), 1000))
                   for update of x skip locked);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------- 4. create_order_checked : fenêtre glissante et conservation limitée ----------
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
  v_win   timestamptz := date_trunc('minute', now());   -- compteurs par minute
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
    on conflict (bucket, window_start) do update set hits = l.hits + 1;
    -- Fenêtre glissante : les 60 dernières minutes, quelle que soit l'heure pile.
    select coalesce(sum(l.hits), 0) into n from public.order_rate_limits l
     where l.bucket = k and l.window_start > now() - interval '1 hour';
    if n > v_limit then
      raise exception 'AURA:trop_de_commandes' using errcode = 'P0001';
    end if;
  end loop;

  delete from public.order_rate_limits where window_start < now() - interval '2 days';
  -- Conservation : empreintes de source de plus de 7 jours effacées par lots.
  perform public._purge_source_keys(200);

  return public._place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                             p_payment_method, p_remarks, p_auth_user_id, p_rate_keys);
end;
$$;

-- ---------- 5. Droits (mêmes règles que la migration 11) ----------
revoke all on function public._request_guard(text[]) from public, anon, authenticated;
revoke all on function public._purge_source_keys(integer) from public, anon, authenticated;
revoke all on function public._place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) from public, anon, authenticated;
revoke all on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) from public, anon, authenticated;
grant execute on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) to service_role;
