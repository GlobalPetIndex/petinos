-- 007: 种子报价的版本快照（v3），让版本历史/证据链从第一屏就完整
INSERT INTO petinos.quote_versions (quote_id, version, cost_total, total, margin_pct, snapshot, actor)
SELECT 'Q-2026-0148', 3, 14295.00, 18420.00, 22.40,
       jsonb_build_object(
         'incoterm', 'FOB Ningbo',
         'currency', 'USD',
         'lines', (SELECT jsonb_agg(jsonb_build_object('sku', sku, 'product', product, 'qty', qty, 'unit_cost', unit_cost, 'unit_price', unit_price))
                   FROM petin_core.quote_lines WHERE quote_id = 'Q-2026-0148')
       ), 'scott'
WHERE NOT EXISTS (
  SELECT 1 FROM petinos.quote_versions WHERE quote_id = 'Q-2026-0148' AND version = 3
);
