-- =========================================================================
-- AURA PARFUM — Migration 15 : réponses limitées des fonctions admin_*
--
-- Problème (D12, phase 23) : admin_set_order_status, admin_set_delivery_fee et
-- admin_accept_availability_request renvoyaient la ligne COMPLÈTE de
-- public.orders. Une valeur renvoyée par une fonction n'est pas soumise aux
-- droits par colonne (migration 13) : l'administrateur recevait donc
-- source_keys, stock_hold_skipped, idempotency_key et request_hash, ainsi que
-- les coordonnées de livraison et les remarques, inutiles à l'interface.
--
-- Correction, sans toucher aux migrations précédentes ni aux données :
--   1. type public.admin_order_result : les seuls champs utiles à
--      administration.js (référence, statuts, montants, dates, motif) ;
--   2. les trois fonctions existantes sont RENOMMÉES en fonctions internes
--      _admin_* (corps, verrous, transitions, réservations inchangés), sans
--      aucun droit pour le site ;
--   3. trois fonctions publiques de même nom et mêmes paramètres les
--      remplacent : contrôle is_admin('vente') (donc aal2), appel de la
--      fonction interne, réponse réduite. Mêmes erreurs AURA:… qu'avant.
-- Les colonnes internes restent en base et lisibles par le serveur
-- (service_role) ; la RLS n'est pas modifiée.
-- =========================================================================

create type public.admin_order_result as (
  id                      uuid,
  order_number            text,
  status                  public.order_status,
  payment_status          public.payment_status,
  stock_state             public.order_stock_state,
  subtotal_xof            integer,
  delivery_fee_xof        integer,
  total_xof               integer,
  cancel_reason           text,
  created_at              timestamptz,
  updated_at              timestamptz,
  confirmed_at            timestamptz,
  cancelled_at            timestamptz,
  is_availability_request boolean
);

-- Réduction d'une ligne de commande à la réponse d'administration.
create function public._admin_order_result(o public.orders)
returns public.admin_order_result
language sql
immutable
set search_path = ''
as $$
  select row(o.id, o.order_number, o.status, o.payment_status, o.stock_state,
             o.subtotal_xof, o.delivery_fee_xof, o.total_xof, o.cancel_reason,
             o.created_at, o.updated_at, o.confirmed_at, o.cancelled_at,
             o.is_availability_request)::public.admin_order_result
$$;

-- ---------- 1. Anciennes fonctions → fonctions internes ----------
alter function public.admin_set_order_status(uuid, public.order_status, text)
  rename to _admin_set_order_status;
alter function public.admin_set_delivery_fee(uuid, integer)
  rename to _admin_set_delivery_fee;
alter function public.admin_accept_availability_request(uuid, text)
  rename to _admin_accept_availability_request;

-- ---------- 2. Fonctions publiques à réponse réduite ----------
create function public.admin_set_order_status(
  p_order uuid, p_to public.order_status, p_note text default null)
returns public.admin_order_result
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  return public._admin_order_result(public._admin_set_order_status(p_order, p_to, p_note));
end;
$$;

create function public.admin_set_delivery_fee(p_order uuid, p_fee integer)
returns public.admin_order_result
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  return public._admin_order_result(public._admin_set_delivery_fee(p_order, p_fee));
end;
$$;

create function public.admin_accept_availability_request(p_order uuid, p_note text default null)
returns public.admin_order_result
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin('vente') then
    raise exception 'AURA:acces_refuse' using errcode = '42501';
  end if;
  return public._admin_order_result(public._admin_accept_availability_request(p_order, p_note));
end;
$$;

-- ---------- 3. Droits ----------
revoke all on function public._admin_order_result(public.orders) from public, anon, authenticated;
revoke all on function public._admin_set_order_status(uuid, public.order_status, text) from public, anon, authenticated;
revoke all on function public._admin_set_delivery_fee(uuid, integer) from public, anon, authenticated;
revoke all on function public._admin_accept_availability_request(uuid, text) from public, anon, authenticated;

revoke all on function public.admin_set_order_status(uuid, public.order_status, text) from public, anon, authenticated;
revoke all on function public.admin_set_delivery_fee(uuid, integer) from public, anon, authenticated;
revoke all on function public.admin_accept_availability_request(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.admin_set_delivery_fee(uuid, integer) to authenticated;
grant execute on function public.admin_accept_availability_request(uuid, text) to authenticated;

comment on type public.admin_order_result is
  'Réponse des fonctions admin_* sur une commande : aucune colonne interne (migration 15).';
