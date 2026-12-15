-- =========================================================================
-- AURA PARFUM — Migration 13 : colonnes de « orders » lisibles par le site
--
-- Constat (audit phase 21, D7) : « authenticated » avait le droit SELECT sur
-- TOUTE la table orders. La RLS (orders_read) limite les LIGNES (un client ne
-- voit que ses commandes, un administrateur aal2 voit tout), mais pas les
-- COLONNES : un client pouvait lire, sur ses propres commandes, des données
-- internes inutiles pour lui :
--   source_keys        empreintes salées (anti-abus)
--   stock_hold_skipped motif du plafond atteint (révèle les règles internes)
--   idempotency_key    clé d'idempotence
--   request_hash       empreinte de la requête
--
-- Solution : droits par COLONNE (mécanisme standard de PostgreSQL, appliqué
-- tel quel par PostgREST). Le droit de table est retiré, puis rendu colonne
-- par colonne, sans ces quatre colonnes. La RLS est inchangée. Aucun droit
-- pour anon. Les fonctions SECURITY DEFINER (création de commande,
-- administration, purge) lisent toujours toutes les colonnes : elles
-- s'exécutent avec les droits de leur propriétaire.
--
-- L'administration filtrait les demandes de disponibilité sur
-- stock_hold_skipped. Elle utilise désormais is_availability_request, colonne
-- GÉNÉRÉE (non modifiable) qui ne dit que « commande issue d'une demande » :
-- le client le sait déjà (réponse « demande_disponibilite »), sans le motif.
--
-- Conséquence pour l'API : « select=* » sur orders est refusé à
-- authenticated (42501) ; le site demande déjà des colonnes nommées
-- (api.js, administration.js). Une colonne ajoutée plus tard ne sera PAS
-- lisible par le site tant qu'elle n'est pas ajoutée explicitement ici
-- (choix sûr par défaut).
-- =========================================================================

alter table public.orders
  add column is_availability_request boolean
    generated always as (stock_hold_skipped is not null) stored;

-- Liste des demandes (administration) : filtre + tri par date, puis id.
create index orders_requests_idx on public.orders (created_at desc, id desc)
  where is_availability_request;

revoke select on public.orders from anon, authenticated;
grant select (
  id, order_number, customer_id, status, payment_status, stock_state,
  payment_method, delivery_zone_id, channel,
  subtotal_xof, delivery_fee_xof, discount_xof, total_xof, prices_were_demo,
  delivery_snapshot, remarks,
  created_at, updated_at, confirmed_at, cancelled_at, cancel_reason, anonymized_at,
  is_availability_request
) on public.orders to authenticated;
