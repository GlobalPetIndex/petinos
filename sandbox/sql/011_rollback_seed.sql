-- 011: 版本回滚演示种子（draft 报价 + 两个版本）
ALTER SEQUENCE petin_core.quote_id_seq RESTART WITH 150;

INSERT INTO petin_core.quotes
  (id, company_id, incoterm, currency, status, version, cost_total, total, margin_pct, valid_until, created_at)
VALUES
  ('Q-2026-0149', 'company-159279', 'FOB Ningbo', 'USD', 'draft', 2, 6090.00, 7752.00, 21.44, '2026-12-05', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO petin_core.quote_lines (quote_id, sku, product, qty, unit_cost, unit_price)
SELECT 'Q-2026-0149', v.sku, v.product, v.qty, v.unit_cost, v.unit_price
FROM (VALUES
  ('HARNESS-001','多点训练胸背',1200,2.90,3.70),
  ('LEASH-014','反光尼龙牵引绳',1800,1.10,1.38),
  ('BOWL-009','可折叠旅行碗',900,0.70,0.92)
) AS v(sku,product,qty,unit_cost,unit_price)
WHERE NOT EXISTS (SELECT 1 FROM petin_core.quote_lines WHERE quote_id='Q-2026-0149');

INSERT INTO petinos.quote_versions (quote_id, version, cost_total, total, margin_pct, snapshot, actor, created_at)
VALUES
  ('Q-2026-0149', 1, 6090.00, 8040.00, 24.25,
   '{"incoterm":"FOB Ningbo","currency":"USD","valid_until":"2026-12-05","lines":[{"sku":"HARNESS-001","product":"多点训练胸背","qty":1200,"unit_cost":2.90,"unit_price":3.85},{"sku":"LEASH-014","product":"反光尼龙牵引绳","qty":1800,"unit_cost":1.10,"unit_price":1.42},{"sku":"BOWL-009","product":"可折叠旅行碗","qty":900,"unit_cost":0.70,"unit_price":0.96}]}'::jsonb,
   'scott', now() - interval '3 days'),
  ('Q-2026-0149', 2, 6090.00, 7752.00, 21.44,
   '{"incoterm":"FOB Ningbo","currency":"USD","valid_until":"2026-12-05","lines":[{"sku":"HARNESS-001","product":"多点训练胸背","qty":1200,"unit_cost":2.90,"unit_price":3.70},{"sku":"LEASH-014","product":"反光尼龙牵引绳","qty":1800,"unit_cost":1.10,"unit_price":1.38},{"sku":"BOWL-009","product":"可折叠旅行碗","qty":900,"unit_cost":0.70,"unit_price":0.92}]}'::jsonb,
   'scott', now() - interval '1 day')
ON CONFLICT (quote_id, version) DO NOTHING;
