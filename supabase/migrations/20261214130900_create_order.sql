-- =========================================================================
-- AURA PARFUM — Migration 9 : point d'entrée de la fonction serveur create-order
--
-- La fonction Edge « create-order » (supabase/functions/create-order) appelle
-- UNIQUEMENT public.create_order_checked, avec la clé service_role. Elle ajoute
-- à place_order (inchangée) une limite du nombre de commandes, dans la même
-- transaction :
--   · par adresse IP : 30 commandes par heure (beaucoup de clients partagent
--     une IP chez les opérateurs mobiles : limite large) ;
--   · par numéro de téléphone : 6 commandes par heure.
-- Les clés de limite sont des empreintes SHA-256 salées calculées par la
-- fonction serveur : ni IP ni numéro n'est stocké en clair ici.
-- Un nouvel essai avec une clé d'idempotence déjà connue (commande existante)
-- n'est jamais compté ni bloqué : il renvoie la même commande.
-- Une tentative refusée (stock, adresse…) n'est pas comptée : l'erreur annule
-- toute la transaction, compteur compris.
-- =========================================================================

create table public.order_rate_limits (
  bucket       text not null check (bucket ~ '^(ip|tel):[0-9a-f]{64}$'),
  window_start timestamptz not null,
  hits         integer not null check (hits >= 1),
  primary key (bucket, window_start)
);
create index order_rate_limits_window_idx on public.order_rate_limits (window_start);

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
  v_win   timestamptz := date_trunc('hour', now());
begin
  if p_idempotency_key is not null
     and exists (select 1 from public.orders o where o.idempotency_key = p_idempotency_key) then
    -- Commande déjà créée : place_order la renvoie (ou refuse un contenu différent).
    return public.place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                              p_payment_method, p_remarks, p_auth_user_id);
  end if;

  if p_rate_keys is null or cardinality(p_rate_keys) > 4 then
    raise exception 'AURA:requete_invalide' using errcode = 'P0001';
  end if;
  foreach k in array p_rate_keys loop
    if k is null or k !~ '^(ip|tel):[0-9a-f]{64}$' then
      raise exception 'AURA:requete_invalide' using errcode = 'P0001';
    end if;
    v_limit := case when k like 'ip:%' then 30 else 6 end;
    insert into public.order_rate_limits as l (bucket, window_start, hits)
    values (k, v_win, 1)
    on conflict (bucket, window_start) do update set hits = l.hits + 1
    returning l.hits into n;
    if n > v_limit then
      raise exception 'AURA:trop_de_commandes' using errcode = 'P0001';
    end if;
  end loop;

  delete from public.order_rate_limits where window_start < now() - interval '2 days';

  return public.place_order(p_idempotency_key, p_items, p_customer, p_delivery,
                            p_payment_method, p_remarks, p_auth_user_id);
end;
$$;

-- -------------------------------------------------------------------------
-- Droits : table fermée à tous les rôles du site ; fonction réservée au serveur.
-- -------------------------------------------------------------------------
revoke all on public.order_rate_limits from anon, authenticated;
alter table public.order_rate_limits enable row level security;
revoke all on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) from public, anon, authenticated;
grant execute on function public.create_order_checked(uuid, jsonb, jsonb, jsonb, text, text, uuid, text[]) to service_role;
