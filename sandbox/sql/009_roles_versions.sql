-- 009: 审批角色 + 版本对比种子
ALTER TABLE petinos.approvals
  ADD COLUMN IF NOT EXISTS required_role text NOT NULL DEFAULT 'manager',
  ADD COLUMN IF NOT EXISTS step int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS total_steps int NOT NULL DEFAULT 1;

UPDATE petinos.approvals
   SET required_role = 'manager', step = 1, total_steps = 1
 WHERE entity_type = 'quote' AND required_role IS NULL;

-- v2：报价上涨前的版本，用于版本 diff 演示
INSERT INTO petinos.quote_versions (quote_id, version, cost_total, total, margin_pct, snapshot, actor, created_at)
SELECT 'Q-2026-0148', 2, 13700.00, 18165.00, 24.58,
       jsonb_build_object(
         'incoterm', 'FOB Ningbo',
         'currency', 'USD',
         'valid_until', '2026-11-10',
         'lines', jsonb_build_array(
           jsonb_build_object('sku','HARNESS-001','product','多点训练胸背','qty',2400,'unit_cost',2.90,'unit_price',3.80),
           jsonb_build_object('sku','LEASH-014','product','反光尼龙牵引绳','qty',3600,'unit_cost',1.05,'unit_price',1.40),
           jsonb_build_object('sku','BOWL-009','product','可折叠旅行碗','qty',1800,'unit_cost',0.70,'unit_price',0.95),
           jsonb_build_object('sku','TRAVEL-022','product','航空托运软包','qty',900,'unit_cost',2.20,'unit_price',2.55)
         )
       ), 'scott', now() - interval '2 days'
WHERE NOT EXISTS (
  SELECT 1 FROM petinos.quote_versions WHERE quote_id='Q-2026-0148' AND version=2
);
