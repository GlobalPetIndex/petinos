-- 057：成本口径显形 + HARNESS 拆分两个型号 + 清掉两张 QA 测试报价
--
-- 三件事，都是用户 2026-11-01 拍板的：
--   ① 8 条 JFP 商品的 unit_cost 装的是零售价，不是采购成本。
--      不改数字（改成空的要动商业数据），加 cost_basis 让它在界面上显形。
--   ② Q-2026-0152 / Q-2026-0153 是 QA 测试单（闭环测试牵引绳 / 自动审批测试），删除。
--   ③ HARNESS-001 在两个报价里是两种货（反光尼龙胸背 4.10 / 多点训练胸背 2.90），
--      按两个型号处理：拆出 HARNESS-002，把报价行指过去。

BEGIN;

-- ── ① 成本口径显形 ───────────────────────────────────────────────────────
-- 为什么加列而不是清空 unit_cost：清空是破坏性的，而且「空」和「真的 0」分不清。
-- 加一个显式的来源标签，界面就能直接标「成本=零售价（未采购）」，报表也能按它排除。
ALTER TABLE petinos.products
  ADD COLUMN IF NOT EXISTS cost_basis text NOT NULL DEFAULT '';

COMMENT ON COLUMN petinos.products.cost_basis IS
  '成本口径来源：空=常规采购成本；retail_imported=从零售价导入，不等于采购成本；'
  'quoted=取自报价行；manual=人工录入';

-- 判据用导入痕迹，不用「等于某个数字」：
-- 这 8 条都是 source_url 指向 example.com 商品页、notes 写明从公开目录导入。
UPDATE petinos.products
   SET cost_basis = 'retail_imported', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND source_url LIKE '%example.com%'
   AND notes LIKE 'Imported from example.com%'
   AND unit_cost > 0
   AND cost_basis = '';

-- 补建的 2 条主档成本取自报价行，标 quoted
UPDATE petinos.products
   SET cost_basis = 'quoted', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND sku IN ('BOWL-009', 'LEASH-014')
   AND cost_basis = '';

-- 原有的 3 条演示数据（HARNESS-001 / LED-HARNESS-003 / TRAVEL-022）是手工录的样例成本
UPDATE petinos.products
   SET cost_basis = 'manual', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND sku IN ('HARNESS-001', 'LED-HARNESS-003', 'TRAVEL-022')
   AND cost_basis = '';

-- ── ③ HARNESS-001 是两种货，拆出 HARNESS-002 ─────────────────────────────
-- 证据：同一个 HARNESS-001 在 Q-2025-0110 是「反光尼龙胸背」@ 成本 4.10，
-- 在 Q-2026-0148 / Q-2026-0149 是「多点训练胸背」@ 成本 2.90。
-- 成本差 1.4 倍，不是同一个 SKU 的价格波动，是两种货。
INSERT INTO petinos.products
  (tenant_id, sku, name, product_type, category, materials, specs, unit,
   moq, lead_time_days, unit_cost, currency, stock_qty, warehouse, status, notes, cost_basis)
VALUES
  ('tenant-demo', 'HARNESS-002', '多点训练胸背', 'stock', 'Dog / Harness & Collars',
   '', '', 'PCS', 1200, 30, 2.90, 'USD', 0, '杭州仓', 'active',
   '2026-11-01 从 HARNESS-001 拆出：原 HARNESS-001 在 Q-2025-0110 是「反光尼龙胸背」@4.10，'
   '在 Q-2026-0148/0149 是「多点训练胸背」@2.90，成本差 1.4 倍，判定为两个型号。'
   '成本与 MOQ 均取自报价行（Q-2026-0148 2400 pcs、Q-2026-0149 1200 pcs，成本均 2.90）。'
   '材质与规格报价行未记录，待供应商确认后补。',
   'quoted')
ON CONFLICT (tenant_id, sku) DO NOTHING;

-- 把两张单里品名是「多点训练胸背」的行指向新 SKU。
-- 写死品名做条件，避免误伤同一张单里真的反光尼龙胸背。
UPDATE petin_core.quote_lines
   SET sku = 'HARNESS-002'
 WHERE sku = 'HARNESS-001'
   AND product LIKE '%多点训练%';

-- ── ② 删除两张 QA 测试报价 ───────────────────────────────────────────────
-- 先把子表清干净再删主表；漏一张就会留下孤儿行，报表计数又对不上。
DELETE FROM petin_core.quote_lines
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_line_details
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_versions
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_terms
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_documents
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_shares
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.quote_change_requests
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.production_orders
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petin_core.orders
 WHERE quote_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.approvals
 WHERE entity_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petinos.events
 WHERE aggregate_id IN ('Q-2026-0152', 'Q-2026-0153');
DELETE FROM petin_core.quotes
 WHERE id IN ('Q-2026-0152', 'Q-2026-0153');

COMMIT;
