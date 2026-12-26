-- 055：商品库品类归一 + 缺失主档补建 + 自动投球器 HS（proposed）
--
-- 起因：11 条商品逐条核对品名与实物后发现三类问题
--   ① 品类命名两套并存：`Cat / X`、`Dog / X` 层级式，和 `harness`、`travel` 单词式
--      → 同一实物两个 key，HS 映射要维护两份，覆盖率报表失真
--   ② 品类与实物不符：敞口塑料猫砂盆挂在 `Cat / Litter`（该品类下另外 4 条是猫砂盆柜），
--      TRAVEL-022 是喂食碗却挂 `travel`（travel 是使用场景，不是品类）
--   ③ 品类错了 HS 就跟着错：盆 3924.90 vs 柜 9403.60，之前只能靠 SKU 例外硬兜
--
-- 原则：品类是 HS 的唯一来源（SKU 例外只留给真正例外的单个型号）。
--       品类改对了就把例外撤掉，否则两处真相迟早打架。

BEGIN;

-- ── 1. 品类归一 ──────────────────────────────────────────────────────────

-- 胸背 + 牵引绳同属一个品类，单词 harness 归入层级式命名
UPDATE petinos.products
   SET category = 'Dog / Harness & Collars', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND lower(trim(category)) = 'harness';

-- TRAVEL-022 实物是可折叠喂食碗（500ml / PP + 硅胶），travel 只是使用场景
UPDATE petinos.products
   SET category = 'Dog / Bowls & Feeders', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND lower(trim(category)) = 'travel';

-- 剩下 4 条 Cat / Litter 全是「猫砂盆柜」（带柜体/家具结构），改名说清是柜
UPDATE petinos.products
   SET category = 'Cat / Litter Box Enclosures', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND lower(trim(category)) = 'cat / litter';

-- 敞口高边猫砂盆是一体注塑塑料件，无家具结构，不是柜 → 单独成类
UPDATE petinos.products
   SET category = 'Cat / Litter Boxes', updated_at = now()
 WHERE tenant_id = 'tenant-demo'
   AND sku = 'JFP-LBM-04031-01';

-- ── 2. 映射表跟着改 key，否则商品侧改了 key 会整体掉出覆盖率 ─────────────

UPDATE petinos.hs_categories
   SET category_key = 'dog / harness & collars', updated_at = now()
 WHERE tenant_id = 'tenant-demo' AND category_key = 'harness';

UPDATE petinos.hs_categories
   SET category_key = 'dog / bowls & feeders', updated_at = now()
 WHERE tenant_id = 'tenant-demo' AND category_key = 'travel';

UPDATE petinos.hs_categories
   SET category_key = 'cat / litter box enclosures', updated_at = now()
 WHERE tenant_id = 'tenant-demo' AND category_key = 'cat / litter';

-- 塑料敞口猫砂盆：PP 一体注塑、卫生用具 → 3924.90
INSERT INTO petinos.hs_categories
  (tenant_id, category_key, hs6, hs_national, label_zh, label_en, status, basis, source)
VALUES
  ('tenant-demo', 'cat / litter boxes', '392490', '3924900000',
   '塑料制卫生用具（敞口猫砂盆）', 'Plastic sanitary ware (open litter pan)', 'confirmed',
   '敞口猫砂盆为 PP 一体注塑，无柜体/家具结构，按塑料制卫生用具归 3924.90。'
   '易错点：同品类的「猫砂盆柜」（带柜体、台面、抽屉）属家具，归 9403.60，两者不能混用同一个 HS。',
   '中国税则 3924.9000；品目注释 94.03 仅含家具，塑料盆体不具家具特征')
ON CONFLICT (tenant_id, category_key) DO UPDATE
   SET hs6 = EXCLUDED.hs6, hs_national = EXCLUDED.hs_national,
       label_zh = EXCLUDED.label_zh, label_en = EXCLUDED.label_en,
       status = EXCLUDED.status, basis = EXCLUDED.basis, source = EXCLUDED.source,
       updated_at = now();

-- ── 3. 自动投球器：8509.80 家用电动器具（proposed，不印客户单据）──────────
-- 为什么不给 9503：税则注释 95.03 原文「根据其设计、形状或构成材料可确认为
--   专供动物（例如宠物）玩赏的玩具不归入本品目，而应归入其各自的相应品目」
--   → 宠物玩具被 95.03 明文排除，套 9503 是错的（美国 CBP 有按 9503 的做法，
--     但那是美国口径，不能照搬到中国报关单）。
-- 为什么 8509.80：该品自带电动机/电池、遥控、家用、投射距离 78 ft，
--   符合 8509「自带电动机的家用电动器具」；同类口径：上海欣海报关预归类意见
--   （塑胶宠物玩具 → 8509.8090）、中国（山西）单一窗口「智能喂食器 8509.8090」。
-- 为什么只给 proposed：以上是同类类比，不是该商品的归类决定或预裁定。
--   8 位 8509.80.90 直接引自上述意见；10 位申报码需按当年税则补足，未逐码核实。
-- 备选：8479.89（其他具有独立功能的机器）。最终应由预裁定锁定。
INSERT INTO petinos.hs_categories
  (tenant_id, category_key, hs6, hs_national, label_zh, label_en, status, basis, source)
VALUES
  ('tenant-demo', 'dog / training & enrichment', '850980', '85098090',
   '家用电动器具（宠物自动投球器）', 'Electromechanical domestic appliance (automatic pet ball launcher)', 'proposed',
   '税则注释 95.03 明文排除专供动物玩赏的玩具，故不归 9503；该品自带电动机/电池、遥控、家用，'
   '按 8509.80 其他家用电动器具。属同类类比，非该商品归类决定，故记 proposed。'
   '备选 8479.89（其他具有独立功能的机器）。待预裁定锁定；10 位申报码未逐码核实。',
   '《进出口税则商品及品目注释》95.03 品目注释；上海欣海报关毛小小归类工作室预归类意见（8509.8090）；'
   '中国（山西）国际贸易单一窗口《"它经济"海关商品归类》（智能喂食器 8509.8090）')
ON CONFLICT (tenant_id, category_key) DO UPDATE
   SET hs6 = EXCLUDED.hs6, hs_national = EXCLUDED.hs_national,
       label_zh = EXCLUDED.label_zh, label_en = EXCLUDED.label_en,
       status = EXCLUDED.status, basis = EXCLUDED.basis, source = EXCLUDED.source,
       updated_at = now();

-- ── 4. 补两条缺失主档（报价里在用、主档没有，拿不到 HS）──────────────────
-- 只补有实物、有成本证据的。FLOW-001 / AUTO-001 是 QA 占位 SKU
-- （品名「闭环测试牵引绳」「自动审批测试」，Q-2026-0152/0153 同分钟创建、
--   成本 1.00 售价 1.12/1.50），不建主档——主档是真实可售品的单一真相，
--   把测试占位写进去会让成本/毛利/库存全部失真。

-- BOWL-009 可折叠旅行碗：两单成本一致 0.70（Q-2026-0148 / Q-2026-0149），可信
INSERT INTO petinos.products
  (tenant_id, sku, name, product_type, category, materials, specs, unit,
   moq, lead_time_days, unit_cost, currency, stock_qty, warehouse, status, notes)
VALUES
  ('tenant-demo', 'BOWL-009', '可折叠旅行碗', 'stock', 'Dog / Bowls & Feeders',
   'PP/硅胶', '500ml，灰/绿', 'PCS', 900, 30, 0.70, 'USD', 0, '', 'active',
   '2026-11-01 补建：来自报价行 Q-2026-0148（1800 pcs）与 Q-2026-0149（900 pcs），两单成本一致 0.70。'
   'MOQ 未确认，暂取历史最小订量 900；实际 MOQ 待供应商确认后覆盖。')
ON CONFLICT (tenant_id, sku) DO NOTHING;

-- LEASH-014 反光尼龙牵引绳：成本跨单冲突，取最近两单的 1.10，冲突写进 notes
INSERT INTO petinos.products
  (tenant_id, sku, name, product_type, category, materials, specs, unit,
   moq, lead_time_days, unit_cost, currency, stock_qty, warehouse, status, notes)
VALUES
  ('tenant-demo', 'LEASH-014', '反光尼龙牵引绳', 'stock', 'Dog / Harness & Collars',
   '尼龙/金属扣/反光条', '', 'PCS', 1500, 30, 1.10, 'USD', 0, '', 'active',
   '2026-11-01 补建：来自 Q-2025-0110（1500 pcs @ 2.80）、Q-2026-0148（3600 pcs @ 1.10）、'
   'Q-2026-0149（1800 pcs @ 1.10）。成本跨单不一致（2.80 vs 1.10，差 2.5 倍），'
   '取最近两单的 1.10 入库；Q-2025-0110 那单可能含运费/包装或为旧版报价，待核。'
   'MOQ 未确认，暂取历史最小订量 1500。')
ON CONFLICT (tenant_id, sku) DO NOTHING;

-- ── 5. 撤掉 JFP-LBM-04031-01 的 SKU 例外 ────────────────────────────────
-- 该例外当初唯一的作用是把「品类错了」的盆从「柜」的 9403.60 里救出来。
-- 品类已修对（cat / litter boxes → 3924.90），例外就是重复真相，撤掉。
UPDATE petinos.products
   SET hs_code = NULL, updated_at = now()
 WHERE tenant_id = 'tenant-demo' AND sku = 'JFP-LBM-04031-01';

COMMIT;
