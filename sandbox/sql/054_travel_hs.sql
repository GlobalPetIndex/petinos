-- 054_travel_hs.sql ── travel 品类补 HS，并修掉那条自相矛盾的明细
--
-- 背景：`TRAVEL-022` 在商品主档与合规台账里都是「可折叠旅行碗（PP/硅胶，500ml）」，
-- 但报价 Q-2026-0148 的明细写的是「航空托运软包」。两边是两种完全不同的货
-- （塑料餐具 vs 纺织制成品），HS 不可能共用一个码。
--
-- 用户 2026-11-01 确认：以商品主档为准，那行是碗。
-- 判据（当时给用户的证据）：
--   · 主档 + 合规台账两处都记 PP/硅胶 500ml，报价明细一处不同；
--   · 该行成本 2.35 / 售价 2.60 —— 航空托运软包 FOB 一般 8–25 美元，2.60 不现实；
--   · 同一张报价里已经有 BOWL-009 这个碗的 SKU，再让旅行碗占用 travel 前缀说不通。
-- 副作用（已知并接受）：Q-2026-0148 会出现两条「可折叠旅行碗」
--   （BOWL-009 @0.96 与 TRAVEL-022 @2.60），价格不同的两个型号。
--
-- 为什么这行只在迁移里改一次、不做成通用同步：
--   库里还有其他「明细品名与主档不一致」的行（例如 HARNESS-001 主档是「反光尼龙胸背」，
--   两张报价里都写「多点训练胸背」）。那是**不同产品**的差异，不是笔误，没有用户确认
--   不能按主档批量覆盖 —— 那等于把客户当时看到的货改掉。

-- ------------------------------------------------------- travel 品类 ---
-- 塑料制宠物碗按「塑料制餐具及厨房用具」归 3924.10。
-- 材质判定的顺序：PP 为主体 → 39 章；硅胶只做防滑底不改变主体；
-- 若整件为硅胶则归 4016.93，若为不锈钢则归 7323.93。
INSERT INTO petinos.hs_categories
  (tenant_id, category_key, hs6, hs_national, label_zh, label_en, status, basis, source)
VALUES
  ('tenant-demo', 'travel', '392410', '3924100000',
   '塑料制餐具及厨房用具（可折叠宠物碗）', 'Tableware and kitchenware of plastics (folding pet bowl)', 'confirmed',
   'PP 为主体的宠物喂食碗按塑料制餐具归 3924.10；硅胶防滑底不改变主体材质，'
   '整件硅胶才归 4016.93，不锈钢件归 7323.93。'
   '注意：本类目前只有这一个碗。若以后把航空箱/软包放进 travel，'
   '必须在该 SKU 上单独设 hs_code，不能跟着本行。',
   '中国税则 3924.1000；跨境宠物餐具申报指南（塑料碗 3924.10 / 不锈钢 7323.93 / 硅胶 4016.93）')
ON CONFLICT (tenant_id, category_key) DO NOTHING;

-- ------------------------------------------- 修掉那条写成软包的明细 ---
-- 只改 TRAVEL-022 这一行：用户确认过，且不影响其他 SKU 的品名。
-- 幂等：product 已经等于主档名时不动。
UPDATE petin_core.quote_lines l
   SET product = p.name
  FROM petinos.products p
 WHERE l.sku = 'TRAVEL-022'
   AND p.sku = 'TRAVEL-022'
   AND p.tenant_id = 'tenant-demo'
   AND l.product <> p.name;

-- --------------------------------------------------------- RLS/授权 ---
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.hs_categories TO petinos_app;
