select
  count(*) as lignes_stock,
  count(*) filter (where is_tracked = false) as stocks_non_suivis,
  count(*) filter (where is_tracked = true) as stocks_suivis,
  coalesce(sum(on_hand), 0) as quantite_physique,
  coalesce(sum(reserved), 0) as quantite_reservee
from public.inventory;
