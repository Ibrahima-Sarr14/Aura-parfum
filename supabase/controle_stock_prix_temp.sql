select
  count(*) as formats,
  count(*) filter (where price_is_demo = true) as prix_demo,
  count(*) filter (where price_is_demo = false) as prix_valides,
  count(*) filter (where is_active = true) as formats_actifs
from public.product_variants;

select
  count(*) as lignes_stock,
  count(*) filter (where is_tracked = false) as stocks_non_suivis,
  count(*) filter (where is_tracked = true) as stocks_suivis,
  coalesce(sum(on_hand), 0) as quantite_physique,
  coalesce(sum(reserved), 0) as quantite_reservee
from public.inventory;

select
  count(*) as mouvements_stock
from public.stock_movements;
