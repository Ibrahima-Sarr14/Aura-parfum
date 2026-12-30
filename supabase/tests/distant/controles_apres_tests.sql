-- =========================================================================
-- AURA PARFUM — Kit I7 : contrôles SQL après les tests distants
--
-- LECTURE SEULE. À exécuter dans le SQL Editor du PROJET DE TEST, après
-- `tests_distants.mjs` (étapes ecriture puis expiration), EN PLUS de
-- supabase/verifier_projet.sql (dont le contrôle 15 « base neuve » est alors
-- normalement en ÉCHEC : les commandes de test existent).
-- Chaque ligne : « OK », « ÉCHEC » ou « NON TESTÉ » + détail.
-- Les contrôles pg_cron sont évalués seulement si l'extension est présente.
-- =========================================================================
with
cron_present as (select to_regclass('cron.job') is not null and to_regclass('cron.job_run_details') is not null as ok),
dyn as (
  select
    case when (select ok from cron_present) then (xpath('/row/n/text()', query_to_xml(
      $q$select count(*) as n from cron.job
          where jobname = 'aura-liberer-reservations' and active
            and command ilike '%public.release_expired_reservations()%'$q$, false, true, '')))[1]::text::int end as job,
    case when (select ok from cron_present) then (xpath('/row/n/text()', query_to_xml(
      $q$select count(*) as n from cron.job_run_details d join cron.job j on j.jobid = d.jobid
          where j.jobname = 'aura-liberer-reservations' and d.status = 'succeeded'
            and d.start_time > now() - interval '30 minutes'$q$, false, true, '')))[1]::text::int end as reussites,
    case when (select ok from cron_present) then (xpath('/row/n/text()', query_to_xml(
      $q$select count(*) as n from cron.job_run_details d join cron.job j on j.jobid = d.jobid
          where j.jobname = 'aura-liberer-reservations' and d.status = 'failed'
            and d.start_time > now() - interval '24 hours'$q$, false, true, '')))[1]::text::int end as echecs
),
tst as (select o.* from public.orders o where o.remarks like 'TEST I7%'),
controles(ordre, controle, ok, detail) as (
  select 1, 'marqueur du projet de test présent (schéma aura_test)',
         to_regnamespace('aura_test') is not null
           and coalesce(obj_description(to_regnamespace('aura_test'), 'pg_namespace'), '') like 'projet-de-test-%',
         coalesce(obj_description(to_regnamespace('aura_test'), 'pg_namespace'), 'absent')
  union all
  select 2, 'aucune commande réelle : toutes les commandes sont marquées TEST',
         not exists (select 1 from public.orders where coalesce(remarks, '') not like 'TEST%'),
         (select count(*) from public.orders where coalesce(remarks, '') not like 'TEST%') || ' commande(s) non marquée(s)'
  union all
  select 3, 'commandes de test créées par le kit',
         exists (select 1 from tst), (select count(*) from tst) || ' commande(s) TEST I7'
  union all
  select 4, 'total = sous-total + frais − remise (commandes de test)',
         not exists (select 1 from tst where total_xof <> subtotal_xof + coalesce(delivery_fee_xof, 0) - discount_xof), ''
  union all
  select 5, 'sous-total = somme des lignes (commandes de test)',
         not exists (select 1 from tst o where o.subtotal_xof <>
                       (select coalesce(sum(i.line_total_xof), 0) from public.order_items i where i.order_id = o.id)), ''
  union all
  select 6, 'prix appliqués = prix catalogue (aucun prix venu du navigateur)',
         not exists (select 1 from public.order_items i join tst o on o.id = i.order_id
                       join public.product_variants v on v.id = i.variant_id
                      where i.unit_price_xof not in (v.price_xof, coalesce(v.promo_xof, v.price_xof))),
         (select count(*) from public.order_items i join tst o on o.id = i.order_id) || ' ligne(s) contrôlée(s)'
  union all
  select 7, 'idempotence : une clé = une commande (clés uniques)',
         (select count(*) from public.orders) = (select count(distinct idempotency_key) from public.orders), ''
  union all
  select 8, 'format épuisé (MFK-GRAND-SOIR-70) jamais vendu par le kit',
         not exists (select 1 from public.order_items i join tst o on o.id = i.order_id where i.sku = 'MFK-GRAND-SOIR-70'), ''
  union all
  select 9, 'dernière unité (BACCARAT-70) attribuée au plus une fois à la fois',
         (select count(*) from public.stock_reservations r join public.product_variants v on v.id = r.variant_id
           where v.sku = 'MFK-BACCARAT-ROUGE-540-EXTRAIT-70' and r.status = 'active') <= 1, ''
  union all
  select 10, 'stock cohérent : réservé ≤ physique, aucune valeur négative',
         not exists (select 1 from public.inventory where on_hand < 0 or reserved < 0 or reserved > on_hand), ''
  union all
  select 11, 'réservé = somme des réservations actives',
         not exists (select 1 from public.inventory i where i.is_tracked and i.reserved <>
                       coalesce((select sum(r.quantity) from public.stock_reservations r
                                  where r.variant_id = i.variant_id and r.status = 'active'), 0)), ''
  union all
  select 12, 'chaque réservation close a un mouvement de libération ou de vente',
         not exists (select 1 from public.stock_reservations r join tst o on o.id = r.order_id
                      where r.status in ('liberee', 'expiree')
                        and not exists (select 1 from public.stock_movements m
                                         where m.order_id = r.order_id and m.variant_id = r.variant_id and m.reason = 'liberation')), ''
  union all
  select 13, 'aucune réservation active expirée depuis plus de 20 minutes (libération automatique)',
         not exists (select 1 from public.stock_reservations
                      where status = 'active' and expires_at < now() - interval '20 minutes'),
         (select count(*) from public.stock_reservations where status = 'active' and expires_at < now() - interval '20 minutes') || ' en retard'
  union all
  select 14, 'expiration testée : réservations TEST expirées sur AMBER-OUD',
         exists (select 1 from public.stock_reservations r join tst o on o.id = r.order_id
                   join public.product_variants v on v.id = r.variant_id
                  where v.sku = 'ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75' and r.status = 'expiree'),
         'faire d''abord : select aura_test.vieillir_reservations(); puis attendre pg_cron'
  union all
  select 15, 'limites de fréquence : uniquement des empreintes (aucune IP ni numéro en clair)',
         not exists (select 1 from public.order_rate_limits where bucket !~ '^(ip|tel):[0-9a-f]{64}$'), ''
  union all
  select 16, 'pg_cron : tâche aura-liberer-reservations active',
         (select job from dyn) = 1,
         case when not (select ok from cron_present) then 'NON TESTÉ : extension pg_cron absente' else (select job from dyn) || ' tâche(s)' end
  union all
  select 17, 'pg_cron : au moins une exécution réussie dans les 30 dernières minutes',
         (select reussites from dyn) > 0,
         case when not (select ok from cron_present) then 'NON TESTÉ : extension pg_cron absente' else (select reussites from dyn) || ' réussite(s)' end
  union all
  select 18, 'pg_cron : aucun échec dans les 24 dernières heures',
         (select echecs from dyn) = 0,
         case when not (select ok from cron_present) then 'NON TESTÉ : extension pg_cron absente' else (select echecs from dyn) || ' échec(s)' end
)
select ordre, controle,
       case when ok is null then 'NON TESTÉ' when ok then 'OK' else 'ÉCHEC' end as resultat,
       coalesce(detail, '') as detail
  from controles order by ordre;
