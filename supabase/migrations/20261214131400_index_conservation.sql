-- =========================================================================
-- AURA PARFUM — Migration 14 : index de data_retention_log.customer_id
--
-- Constat (audit phase 21, D8) : la clé étrangère customer_id (on delete
-- restrict) n'a pas d'index. Vérifié : seul l'index de la clé primaire (id)
-- existe ; aucun doublon.
-- Utilité réelle, modeste : la table ne reçoit qu'une ligne par
-- anonymisation et les clients ne sont jamais supprimés par l'application.
-- L'index évite un parcours complet de la table si une fiche client est un
-- jour supprimée (contrôle de la clé étrangère) ou recherchée dans ce
-- journal, et répond à l'alerte « unindexed foreign keys » du conseiller de
-- performance de Supabase. Coût négligeable (table très petite, ajout seul).
-- =========================================================================

create index data_retention_log_customer_idx on public.data_retention_log (customer_id);
