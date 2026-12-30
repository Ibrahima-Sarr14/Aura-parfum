select
  count(*) as formats,
  count(*) filter (where price_is_demo = true) as prix_demo,
  count(*) filter (where price_is_demo = false) as prix_valides,
  count(*) filter (where is_active = true) as formats_actifs
from public.product_variants;
