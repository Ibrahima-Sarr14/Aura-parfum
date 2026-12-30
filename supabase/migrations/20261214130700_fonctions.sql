-- =========================================================================
-- AURA PARFUM — Migration 7 : fonctions sécurisées
--
-- Règles communes à toutes les fonctions SECURITY DEFINER :
--   · search_path vide et noms entièrement qualifiés (pas de détournement
--     par un objet homonyme) ;
--   · aucun SQL dynamique ;
--   · droit d'exécution retiré à PUBLIC, puis accordé au seul rôle prévu ;
--   · les fonctions admin_* vérifient elles-mêmes is_admin() ;
--   · erreurs métier : exception « AURA:code » (code stable, sans donnée
--     personnelle), errcode P0001.
-- =========================================================================

-- -------------------------------------------------------------------------
-- Disponibilité publique : jamais les quantités, seulement un état.
-- -------------------------------------------------------------------------
create or replace function public.variant_availability()
returns table (variant_id uuid, availability text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id,
         case
           when not i.is_tracked then 'non_suivi'
           when i.on_hand - i.reserved <= 0 then 'epuise'
           when i.on_hand - i.reserved <= i.low_stock_threshold then 'stock_limite'
           else 'disponible'
         end
    from public.product_variants v
    join public.products p on p.id = v.product_id and p.is_active
    join public.inventory i on i.variant_id = v.id
   where v.is_active
$$;

-- -------------------------------------------------------------------------
-- Téléphone : mêmes règles que le formulaire du site (checkout.js).
-- -------------------------------------------------------------------------
create or replace function public.phone_ok(p_phone text, p_abroad boolean)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if p_abroad then
    return char_length(d) between 8 and 15;
  end if;
  if left(d, 5) = '00221' then d := substr(d, 6);
  elsif left(d, 3) = '221' and char_length(d) = 12 then d := substr(d, 4);
  end if;
  return d ~ '^(7[05-8][0-9]{7}|33[0-9]{7})$';
end;
$$;

-- -------------------------------------------------------------------------
-- Création d'une commande — réservée à service_role (future Edge Function).
--
-- p_items    : [{"sku": "LATTAFA-KHAMRAH-100", "qty": 2}, …]  (ou "variant_id")
--              Tout prix envoyé est IGNORÉ : le prix vient du catalogue.
-- p_customer : {"full_name", "phone", "email"}
-- p_delivery : {"city", "district", "address"}   (zone déduite de la ville)
-- Même p_idempotency_key + même contenu  → même commande (replay = true).
-- Même p_idempotency_key + autre contenu → erreur idempotence_conflit.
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
  r           record;
begin
  if p_idempotency_key is null then
    raise exception 'AURA:idempotence_absente' using errcode = 'P0001';
  end if;

  -- Empreinte de la demande : détecte une clé réutilisée pour un autre contenu.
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

  -- ---- Stock : seulement pour les formats suivis (verrou de ligne) ----
  perform 1 from public.inventory i join pg_temp.aura_cart c on c.variant_id = i.variant_id
   order by i.variant_id for update of i;
  if exists (
    select 1 from public.inventory i join pg_temp.aura_cart c on c.variant_id = i.variant_id
     where i.is_tracked and i.on_hand - i.reserved < c.qty) then
    raise exception 'AURA:stock_insuffisant' using errcode = 'P0001';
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

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (v_order.id, null, v_order.status, p_auth_user_id, 'Commande créée');

  return public.order_summary(v_order.id) || jsonb_build_object('replay', false);
end;
$$;

-- Récapitulatif d'une commande (pour la réponse de place_order).
create or replace function public.order_summary(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'order_id', o.id, 'order_number', o.order_number, 'status', o.status,
    'subtotal_xof', o.subtotal_xof, 'delivery_fee_xof', o.delivery_fee_xof, 'total_xof', o.total_xof,
    'prices_were_demo', o.prices_were_demo,
    'items', (select jsonb_agg(jsonb_build_object(
                'sku', i.sku, 'name', i.product_name, 'brand', i.brand_name, 'ml', i.ml,
                'unit_price_xof', i.unit_price_xof, 'quantity', i.quantity, 'line_total_xof', i.line_total_xof)
              order by i.id)
                from public.order_items i where i.order_id = o.id))
  from public.orders o where o.id = p_order
$$;

-- -------------------------------------------------------------------------
-- Changement de statut — administrateurs (rôle « vente » au moins).
-- Effets sur le stock (formats suivis seulement) :
--   → confirmee           : réservation
--   → expediee / livree    : sortie du stock (si réservé : la réservation est consommée)
--   → annulee             : libération de la réservation ; si déjà sorti,
--                           le retour se saisit à part (admin_record_stock_movement)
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
  r        record;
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

  -- Stock, ligne par ligne. « held » = quantité encore réservée pour cette
  -- commande (somme de ses mouvements) : un format dont le suivi commence
  -- après la confirmation n'a rien de réservé et sort sans réservation.
  for r in
    select i.variant_id, i.quantity, inv.is_tracked,
           coalesce((select sum(m.delta_reserved) from public.stock_movements m
                      where m.order_id = o.id and m.variant_id = i.variant_id), 0)::integer as held
      from public.order_items i join public.inventory inv on inv.variant_id = i.variant_id
     where i.order_id = o.id order by i.variant_id
  loop
    if p_to = 'confirmee' and r.is_tracked and r.held = 0 then
      perform public._apply_stock_movement(r.variant_id, 'reservation', 0, r.quantity, o.id);
    elsif p_to in ('expediee', 'livree') and o.stock_state <> 'sorti' then
      if r.held > 0 then
        perform public._apply_stock_movement(r.variant_id, 'vente', -r.quantity, -r.held, o.id);
      elsif r.is_tracked then
        perform public._apply_stock_movement(r.variant_id, 'vente', -r.quantity, 0, o.id);
      end if;
    elsif p_to = 'annulee' and r.held > 0 then
      perform public._apply_stock_movement(r.variant_id, 'liberation', 0, -r.held, o.id);
    end if;
  end loop;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (o.id, o.status, p_to, auth.uid(), nullif(btrim(coalesce(p_note, '')), ''));

  update public.orders set
    status = p_to,
    stock_state = case
      when p_to = 'confirmee' and stock_state = 'aucun' then 'reserve'::public.order_stock_state
      when p_to in ('expediee', 'livree') and stock_state <> 'sorti' then 'sorti'::public.order_stock_state
      when p_to = 'annulee' and stock_state = 'reserve' then 'aucun'::public.order_stock_state
      else stock_state end,
    confirmed_at = case when p_to = 'confirmee' then now() else confirmed_at end,
    cancelled_at = case when p_to = 'annulee' then now() else cancelled_at end,
    cancel_reason = case when p_to = 'annulee' then btrim(p_note) else cancel_reason end
  where id = o.id
  returning * into o;
  return o;
end;
$$;

-- Frais d'une livraison sur devis : fixe les frais, recalcule le total et
-- passe la commande « à chiffrer » en « en attente ».
create or replace function public.admin_set_delivery_fee(p_order uuid, p_fee integer)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  if p_fee is null or p_fee < 0 then
    raise exception 'AURA:frais_invalides' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found or o.status <> 'a_chiffrer' then
    raise exception 'AURA:transition_interdite' using errcode = 'P0001';
  end if;
  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (o.id, o.status, 'en_attente', auth.uid(), 'Frais de livraison fixés : ' || p_fee || ' FCFA');
  update public.orders
     set delivery_fee_xof = p_fee, total_xof = subtotal_xof + p_fee - discount_xof, status = 'en_attente'
   where id = o.id
  returning * into o;
  return o;
end;
$$;

-- -------------------------------------------------------------------------
-- Mouvement de stock manuel — administrateurs (rôle « gestion » au moins).
-- reception, retour : quantité > 0 ; perte : quantité > 0 (retirée) ;
-- ajustement : quantité ≠ 0, motif obligatoire. Le premier mouvement active
-- le suivi du stock du format.
-- -------------------------------------------------------------------------
create or replace function public.admin_record_stock_movement(
  p_variant uuid, p_reason public.stock_reason, p_quantity integer,
  p_note text default null, p_unit_cost integer default null)
returns public.inventory
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delta integer;
begin
  if not public.is_admin('gestion') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity = 0 then
    raise exception 'AURA:quantite_invalide' using errcode = 'P0001';
  end if;
  v_delta := case p_reason
    when 'reception' then case when p_quantity > 0 then p_quantity end
    when 'retour'    then case when p_quantity > 0 then p_quantity end
    when 'perte'     then case when p_quantity > 0 then -p_quantity end
    when 'ajustement' then p_quantity
    else null end;   -- reservation, liberation, vente : réservés aux commandes
  if v_delta is null then
    raise exception 'AURA:mouvement_interdit' using errcode = 'P0001';
  end if;
  if p_reason = 'ajustement' and nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'AURA:motif_obligatoire' using errcode = 'P0001';
  end if;
  return public._apply_stock_movement(p_variant, p_reason, v_delta, 0, null, nullif(btrim(coalesce(p_note, '')), ''), p_unit_cost);
end;
$$;

-- -------------------------------------------------------------------------
-- Prix d'un format — administrateurs (rôle « gestion » au moins).
-- L'historique est écrit par le déclencheur de la migration 1.
-- -------------------------------------------------------------------------
create or replace function public.admin_set_variant_price(
  p_variant uuid, p_price integer, p_promo integer default null, p_is_demo boolean default true)
returns public.product_variants
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.product_variants;
begin
  if not public.is_admin('gestion') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  update public.product_variants
     set price_xof = p_price, promo_xof = p_promo, price_is_demo = coalesce(p_is_demo, true)
   where id = p_variant
  returning * into v;
  if not found then
    raise exception 'AURA:format_inconnu' using errcode = 'P0001';
  end if;
  return v;
end;
$$;

-- -------------------------------------------------------------------------
-- Droits d'exécution
-- -------------------------------------------------------------------------
revoke all on function public.variant_availability() from public, anon, authenticated;
revoke all on function public.phone_ok(text, boolean) from public, anon, authenticated;
revoke all on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) from public, anon, authenticated;
revoke all on function public.order_summary(uuid) from public, anon, authenticated;
revoke all on function public.admin_set_order_status(uuid, public.order_status, text) from public, anon, authenticated;
revoke all on function public.admin_set_delivery_fee(uuid, integer) from public, anon, authenticated;
revoke all on function public.admin_record_stock_movement(uuid, public.stock_reason, integer, text, integer) from public, anon, authenticated;
revoke all on function public.admin_set_variant_price(uuid, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public._apply_stock_movement(uuid, public.stock_reason, integer, integer, uuid, text, integer) from public, anon, authenticated;

grant execute on function public.variant_availability() to anon, authenticated;
grant execute on function public.place_order(uuid, jsonb, jsonb, jsonb, text, text, uuid) to service_role;
grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.admin_set_delivery_fee(uuid, integer) to authenticated;
grant execute on function public.admin_record_stock_movement(uuid, public.stock_reason, integer, text, integer) to authenticated;
grant execute on function public.admin_set_variant_price(uuid, integer, integer, boolean) to authenticated;
