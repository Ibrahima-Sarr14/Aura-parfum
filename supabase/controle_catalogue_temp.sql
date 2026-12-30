select
  (select count(*) from public.brands) as marques,
  (select count(*) from public.products) as produits,
  (select count(*) from public.product_variants) as formats,
  (select count(*) from public.inventory) as lignes_stock,
  (select count(*) from public.variant_price_history) as historiques_prix;
