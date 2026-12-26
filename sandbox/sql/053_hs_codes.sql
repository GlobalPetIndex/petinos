-- 053_hs_codes.sql ── HS 编码：品类映射表 + 单个 SKU 例外
--
-- 起因：报价单的 HS CODE 列一直是空的。`petin_core.quote_lines` 只有
-- sku/product/qty/unit_cost/unit_price，压根没有 HS 字段；petinos.products
-- 也没有。报价阶段这份数据不存在，只能另建。
--
-- 三个决定，说明白为什么：
--
-- 1. **按品类存一张表，不是给每个 SKU 塞一个码**。
--    HS 归类是「按品类 + 材质 + 用途」判的，一个品类下几十个 SKU 通常共用一个码。
--    码写在每个 SKU 上，品类规则一变就要改几十行，而且回答不了「凭什么这么归」。
--    表里存 category_key → 码，附 basis（归类依据）与 source（出处）。
--
-- 2. **同时保留 products.hs_code 作为单个 SKU 的例外**。
--    实测库里 `Cat / Litter` 这一类混着 MDF 猫砂盆柜（木家具 9403.60）和
--    塑料猫砂盆（3924.90），一个品类码盖不住。例外写在 SKU 上，优先级高于品类。
--
-- 3. **必须有 status，且只有 confirmed 才允许印到客户单据上**。
--    HS 打错不是排版问题，是查验、补税、退单。表里同时存「有官方依据的」
--    和「只是判断但没有出处」的，单据只打前者，后者留空 ——
--    宁可空着让业务看见，也不打一个看着像真的的错码。
--    confirmed = 有《税则注释》/海关归类指南/预裁定/裁定/真实申报实例支撑
--    proposed  = 有合理判断但缺权威出处，等报关行确认
--
-- 4. **按租户分**。同一品类不同公司可能选择不同归类（家具类尤其），
--    而且这是可编辑的业务数据，不能跨租户共享。

-- ------------------------------------------------------- 品类 → HS ---
CREATE TABLE IF NOT EXISTS petinos.hs_categories (
  tenant_id     text        NOT NULL DEFAULT 'tenant-demo',
  -- 归一键：lower(trim(category))，写入前由应用层归一，这里用 CHECK 兜底，
  -- 否则 'Cat / Litter' 和 'cat / litter' 会各存一行，映射随机命中一个
  category_key  text        NOT NULL,
  hs6           char(6)     NOT NULL,
  -- 中国税则 10 位申报码。有就印这个，没有就印 6 位 —— 6 位是国际通用的，
  -- 各国后 4 位不一样，不确定时不编造。
  hs_national   varchar(10),
  label_zh      text        NOT NULL DEFAULT '',
  label_en      text        NOT NULL DEFAULT '',
  status        text        NOT NULL DEFAULT 'proposed',
  basis         text        NOT NULL DEFAULT '',
  source        text        NOT NULL DEFAULT '',
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, category_key),
  CONSTRAINT hs_categories_key_lower_chk CHECK (category_key = lower(category_key)),
  CONSTRAINT hs_categories_hs6_chk        CHECK (hs6 ~ '^[0-9]{6}$'),
  CONSTRAINT hs_categories_nat_chk        CHECK (hs_national IS NULL OR hs_national ~ '^[0-9]{8,10}$'),
  CONSTRAINT hs_categories_status_chk     CHECK (status IN ('confirmed','proposed','rejected'))
);
COMMENT ON COLUMN petinos.hs_categories.status IS
  'confirmed 才允许印到客户单据；proposed 只在系统内当建议显示';

-- ------------------------------------------------- 单个 SKU 的例外 ---
ALTER TABLE petinos.products ADD COLUMN IF NOT EXISTS hs_code varchar(10);
COMMENT ON COLUMN petinos.products.hs_code IS
  '该 SKU 的确切 HS 码，优先级高于 hs_categories；为空则回落到品类映射';

-- ------------------------------------------------------------------ 种子 ---
-- 只种「查得到出处」的。没出处的品类宁可空着（travel / dog training），
-- 空着会在覆盖率报表里显形，编一个码则不会。
INSERT INTO petinos.hs_categories
  (tenant_id, category_key, hs6, hs_national, label_zh, label_en, status, basis, source)
VALUES
  ('tenant-demo', 'harness', '420100', '4201000090',
   '各种材料制成的鞍具及挽具（含牵引绳、狗外套）', 'Saddlery and harness for any animal', 'confirmed',
   '品目 42.01 注释覆盖各种动物用的鞍具、挽具、牵引绳、狗外套；宠物衣物/鞋/帽子也归此，'
   '不按纺织服装章（61/62）或鞋靴章（64）归类。',
   '中国-中东欧国家海关信息中心《宠物用品归类指南》；中国税则 4201000090'),

  ('tenant-demo', 'cat / scratchers & trees', '442199', '4421999090',
   '其他木制品（猫爬架、猫抓板）', 'Other articles of wood (cat trees, scratchers)', 'confirmed',
   '猫爬架以木纤维板（MDF）为主体、外包地毯与剑麻绳，按主要材质归木制品 4421.99；'
   '美国 CBP 裁定 N318801 对同类猫抓板亦判 4421.99.9780。竹制改归 4421.9190。',
   '海关归类指南（贸促会吉林 / 中国-中东欧海关信息中心 / 黄埔海关）；CBP ruling N318801'),

  ('tenant-demo', 'cat / litter', '940360', NULL,
   '其他木家具（猫砂盆柜、猫笼柜）', 'Other wooden furniture (litter box enclosures)', 'confirmed',
   '本类现有商品是 MDF 制成的猫砂盆柜（边桌式/长凳式/双格），属其他木家具 9403.60。'
   '注意：同品类下的塑料猫砂盆不适用，已在该 SKU 上单独设 hs_code=3924900000。'
   '本类若再新增塑料/金属件，需同样按 SKU 覆盖。',
   'CBI《The European market potential for pet furniture》品类编码表；提单实例 wooden cat cage/cabinet → 940360'),

  ('tenant-demo', 'dog / crates & kennels', '940320', NULL,
   '其他金属家具（家具式狗笼）', 'Other metal furniture (crate furniture)', 'proposed',
   '家具式狗笼为铁笼 + MDF 台面：以铁为主体按其他金属家具 9403.20（申报实例「狗笼 铁+MDF」'
   '即 9403200000）；若以木质为主体则为 9403.60。主体材质需报关行按实物确认，故暂标 proposed。',
   '中国税则 9403200000 申报实例（狗笼 铁+MDF）')
ON CONFLICT (tenant_id, category_key) DO NOTHING;

-- ---------------------------------------------------- 单个 SKU 例外 ---
-- 塑料猫砂盆：按「便携式小型卫生器具」归 3924.9000，不能跟着品类走木家具。
UPDATE petinos.products SET hs_code = '3924900000'
 WHERE sku = 'JFP-LBM-04031-01' AND tenant_id = 'tenant-demo' AND coalesce(hs_code,'') = '';

-- ------------------------------------------------ RLS 与授权（同 051）---
DO $$
DECLARE n_ok int := 0;
BEGIN
  EXECUTE 'ALTER TABLE petinos.hs_categories ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON petinos.hs_categories';
  EXECUTE $f$
    CREATE POLICY tenant_isolation ON petinos.hs_categories
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
  $f$;
  n_ok := 1;
  RAISE NOTICE '053: RLS 已启用 % 张新表', n_ok;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.hs_categories TO petinos_app;
