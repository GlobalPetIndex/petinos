-- 017: 订单上下文演示（历史已批准报价 + 在产订单）
INSERT INTO petin_core.quotes (id, company_id, incoterm, currency, status, version, cost_total, total, margin_pct, valid_until)
VALUES ('Q-2025-0110','company-195285','FOB Ningbo','USD','approved',1,17900,22950,22.00,CURRENT_DATE+30)
ON CONFLICT (id) DO NOTHING;

INSERT INTO petin_core.quote_lines (quote_id, sku, product, qty, unit_cost, unit_price)
SELECT 'Q-2025-0110', v.sku, v.product, v.qty, v.cost, v.price
FROM (VALUES
 ('HARNESS-001','反光尼龙胸背',3000,4.10,5.25),
 ('LEASH-014','反光尼龙牵引绳',2000,2.80,3.60)
) AS v(sku,product,qty,cost,price)
WHERE NOT EXISTS (SELECT 1 FROM petin_core.quote_lines WHERE quote_id='Q-2025-0110' AND sku=v.sku);

INSERT INTO petin_core.orders (id, quote_id, company_id, po_no, status, amount, currency, progress, etd)
VALUES ('SO-2025-0110','Q-2025-0110','company-195285','PO-2025-0110','production',22950,'USD',55,CURRENT_DATE+20)
ON CONFLICT (id) DO NOTHING;
