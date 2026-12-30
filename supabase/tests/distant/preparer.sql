-- =========================================================================
-- AURA PARFUM — Kit I7 : préparation du projet Supabase de TEST
--
-- À exécuter par le propriétaire, dans le SQL Editor du PROJET DE TEST
-- uniquement, avant `tests_distants.mjs --etape ecriture`. Ré-exécutable.
--
-- AVANT D'EXÉCUTER : remplacer les DEUX valeurs ci-dessous.
--   · aura.projet_test : identifiant (ref) du projet de test, 20 caractères,
--     visible dans l'adresse https://<ref>.supabase.co ;
--   · aura.confirmer   : le texte exact  projet-de-test-<ref>
--
-- Refus (aucune écriture) si :
--   · une valeur n'est pas remplacée, ou ne correspond pas à l'autre ;
--   · le marqueur de ce projet (schéma aura_test) désigne un autre projet ;
--   · la base contient une commande qui n'est pas une commande de test
--     (remarque commençant par « TEST ») : base réelle, peut-être la production ;
--   · les migrations ne sont pas appliquées ;
--   · un format utilisé par les tests a une réservation active d'une vraie commande.
--
-- Ce que fait le script (une seule transaction) :
--   1. Pose le marqueur « projet-de-test-<ref> » (schéma aura_test, non exposé
--      par l'API, aucun droit pour le site). Jamais à créer en production.
--   2. Crée deux fonctions d'aide dans aura_test (aucun droit pour le site) :
--        aura_test.vieillir_reservations() : fait expirer les réservations
--          actives des commandes de TEST (pour le test pg_cron) ;
--        aura_test.etat() : état des formats de test.
--   3. Libère les réservations expirées (reprise d'un essai précédent).
--   4. Fixe le stock FICTIF de quatre formats (par mouvements « ajustement »,
--      tracés dans stock_movements avec la note « TEST I7 ») :
--        MFK-GRAND-SOIR-70                    0 unité   (format épuisé)
--        MFK-BACCARAT-ROUGE-540-EXTRAIT-70    1 unité   (dernière unité, concurrence)
--        ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75  4 unités  (réservation plafonnée à 50 %, report, expiration)
--        LATTAFA-ASAD-100                     30 unités (demandes de disponibilité de 7 à 10 unités :
--                                                        étapes protection et administration du kit)
--      et vérifie que XERJOFF-NAXOS-100 n'est pas suivi (commandes ordinaires).
--
-- Jamais : suppression de table ou de ligne, réinitialisation, changement de
-- prix, de catalogue, de droits ou de RLS. Les prix ne sont pas touchés.
-- =========================================================================

begin;

select set_config('aura.projet_test', 'REMPLACER_PAR_LA_REF_DU_PROJET_DE_TEST', true);
select set_config('aura.confirmer',   'REMPLACER_PAR_projet-de-test-<ref>',     true);

do $$
declare
  v_ref   text := current_setting('aura.projet_test');
  v_conf  text := current_setting('aura.confirmer');
  v_marq  text;
  v_reel  integer;
  v_manq  text;
begin
  if v_ref !~ '^[a-z0-9]{20}$' then
    raise exception 'REFUS : aura.projet_test n''est pas un identifiant de projet (20 caractères a-z0-9). Rien n''a été modifié.';
  end if;
  if v_conf <> 'projet-de-test-' || v_ref then
    raise exception 'REFUS : aura.confirmer doit valoir exactement projet-de-test-<ref>. Rien n''a été modifié.';
  end if;

  -- Migrations appliquées ?
  select string_agg(t, ', ') into v_manq
    from unnest(array['orders', 'order_items', 'inventory', 'stock_movements', 'stock_reservations',
                      'stock_settings', 'order_rate_limits', 'product_variants']) t
   where to_regclass('public.' || t) is null;
  if v_manq is not null then
    raise exception 'REFUS : migrations absentes (%). Appliquer d''abord les 9 migrations sur le projet de test.', v_manq;
  end if;

  -- Base réelle ? Toute commande qui n'est pas une commande de test arrête tout.
  select count(*) into v_reel from public.orders where coalesce(remarks, '') not like 'TEST%';
  if v_reel > 0 then
    raise exception 'REFUS : % commande(s) non marquée(s) TEST dans cette base. Ce n''est pas un projet de test vierge (production ?). Rien n''a été modifié.', v_reel;
  end if;

  -- Marqueur du projet de test.
  if to_regnamespace('aura_test') is not null then
    select obj_description('aura_test'::regnamespace, 'pg_namespace') into v_marq;
    if v_marq is distinct from 'projet-de-test-' || v_ref then
      raise exception 'REFUS : ce projet porte le marqueur « % », pas celui du projet déclaré. Rien n''a été modifié.', coalesce(v_marq, 'aucun');
    end if;
  else
    execute 'create schema aura_test';
    execute format('comment on schema aura_test is %L', 'projet-de-test-' || v_ref);
  end if;
  execute 'revoke all on schema aura_test from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema aura_test from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema aura_test from authenticated'; end if;
end
$$;

-- Fonctions d'aide (exécutables seulement par le propriétaire, dans le SQL Editor).
create or replace function aura_test.vieillir_reservations()
returns integer
language sql
set search_path = ''
as $$
  with v as (
    update public.stock_reservations r
       set expires_at = now() - interval '1 minute'
     where r.status = 'active' and r.expires_at is not null
       and r.order_id in (select o.id from public.orders o where o.remarks like 'TEST I7%')
    returning 1)
  select count(*)::integer from v
$$;

create or replace function aura_test.etat()
returns table (sku text, suivi boolean, physique integer, reserve integer, reservations_actives bigint, disponibilite text)
language sql
set search_path = ''
as $$
  select v.sku, i.is_tracked, i.on_hand, i.reserved,
         (select count(*) from public.stock_reservations r where r.variant_id = v.id and r.status = 'active'),
         (select a.availability from public.variant_availability() a where a.variant_id = v.id)
    from public.product_variants v join public.inventory i on i.variant_id = v.id
   where v.sku in ('MFK-GRAND-SOIR-70', 'MFK-BACCARAT-ROUGE-540-EXTRAIT-70',
                   'ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75', 'LATTAFA-ASAD-100', 'XERJOFF-NAXOS-100')
   order by v.sku
$$;

revoke all on function aura_test.vieillir_reservations() from public;
revoke all on function aura_test.etat() from public;

-- Reprise d'un essai précédent : les réservations de TEST expirent et sont libérées.
select aura_test.vieillir_reservations() as reservations_de_test_vieillies;
select public.release_expired_reservations() as reservations_liberees;

do $$
declare
  c record;
  v_id uuid;
  inv public.inventory;
begin
  for c in select * from (values ('MFK-GRAND-SOIR-70', 0),
                                 ('MFK-BACCARAT-ROUGE-540-EXTRAIT-70', 1),
                                 ('ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75', 4),
                                 ('LATTAFA-ASAD-100', 30)) as t(sku, cible) loop
    select v.id into v_id from public.product_variants v where v.sku = c.sku and v.is_active;
    if v_id is null then
      raise exception 'REFUS : format de test % absent ou inactif. Catalogue non importé ?', c.sku;
    end if;
    select * into inv from public.inventory where variant_id = v_id for update;
    if inv.reserved <> 0 then
      raise exception 'REFUS : % a encore % unité(s) réservée(s) par une commande non expirée. Attendre ou annuler cette commande de test.', c.sku, inv.reserved;
    end if;
    if not inv.is_tracked then        -- premier passage : le format devient suivi
      perform public._apply_stock_movement(v_id, 'reception', 1, 0, null, 'TEST I7 — préparation', null);
      inv.on_hand := inv.on_hand + 1;
    end if;
    if inv.on_hand <> c.cible then
      perform public._apply_stock_movement(v_id, 'ajustement', c.cible - inv.on_hand, 0, null, 'TEST I7 — préparation', null);
    end if;
  end loop;

  if exists (select 1 from public.inventory i join public.product_variants v on v.id = i.variant_id
              where v.sku = 'XERJOFF-NAXOS-100' and i.is_tracked) then
    raise exception 'REFUS : XERJOFF-NAXOS-100 est suivi en stock ; les tests de commande ordinaire supposent un format non suivi.';
  end if;
end
$$;

commit;

-- Résultat attendu : GRAND-SOIR 0 (epuise), BACCARAT 1 (stock_limite),
-- AMBER-OUD 4 (disponible), LATTAFA-ASAD 30 (disponible), NAXOS non suivi (non_suivi),
-- aucune réservation active.
select * from aura_test.etat();
