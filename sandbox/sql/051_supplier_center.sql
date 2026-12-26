-- 051_supplier_center.sql ── 供应商中心：档案 / 报价 / 采购订单 / 结款 / 欠款
--
-- 五个决定，先说清楚为什么，因为后面每一条都影响能不能算对账：
--
-- 1. **供应商档案不另建表**，复用 petinos.accounts(kind in 'supplier','both')。
--    同一家工厂往往既供货又采购（both），两套档案必然一边改一边没改；
--    导入功能已经能识别供应商列，再建一张 supplier 表等于把去重逻辑做两遍。
--
-- 2. **采购订单不塞进 petin_core.orders**。那张表是「卖给客户」的单，有客户 PO、
--    信用证、ETD、生产进度；供应商单是「从工厂买」的单，关心的是预付比例、账期、
--    到货。两者口径相反（应收 vs 应付），共用一张表就等于让应收和应付共用一个
--    金额列，报表里迟早会把两边加在一起。
--
-- 3. **报价头 + 明细两张表**。比价要回答「同一 SKU 在不同供应商、不同时间报了多少」，
--    单行表存不下有效期与版本；头表管「谁在哪天按什么贸易术语报的」，明细管「每项多少钱」。
--
-- 4. **付款流水独立于采购单**。现实里一笔预付款可能覆盖多张单，一张单也可能分三次付，
--    把 paid_amount 写在订单行上，永远对不上银行流水。流水只记「钱出去了」。
--
-- 5. **比价结果落库**。AI 给的建议要能被复查（谁在什么时候、拿什么数字、模型说了什么），
--    否则出了问题只剩一段聊天记录。

-- ------------------------------------------------------------- 应付账期 ---
-- 与 049 的 ar_terms_days 对称：应收看客户的账期，应付看供应商给我们的账期。
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS ap_terms_days int NOT NULL DEFAULT 30;
ALTER TABLE petinos.tenants DROP CONSTRAINT IF EXISTS tenants_ap_terms_chk;
ALTER TABLE petinos.tenants
  ADD CONSTRAINT tenants_ap_terms_chk CHECK (ap_terms_days BETWEEN 0 AND 365);

-- --------------------------------------------------------------- 供应商报价 ---
CREATE TABLE IF NOT EXISTS petinos.supplier_quotes (
  id             text PRIMARY KEY,
  tenant_id      text NOT NULL DEFAULT 'tenant-demo',
  -- accounts.id 且该账号 kind 必须是 supplier/both（应用层校验，不在这里做复合外键：
  -- accounts.kind 可能从 prospect 改成 supplier，用触发器挡会把正常改档也拦住）
  supplier_id    text NOT NULL,
  quote_no       text NOT NULL DEFAULT '',
  quote_date     date NOT NULL DEFAULT CURRENT_DATE,
  valid_until    date,
  currency       char(3) NOT NULL DEFAULT 'USD',
  incoterm       text NOT NULL DEFAULT 'FOB',
  payment_terms  text NOT NULL DEFAULT '',
  lead_time_days int CHECK (lead_time_days IS NULL OR lead_time_days BETWEEN 0 AND 365),
  moq_total      int,
  status         text NOT NULL DEFAULT 'received'
                   CHECK (status IN ('draft','received','confirmed','expired','rejected')),
  -- 报价从哪来：手工录 / 邮件 / Excel 导入 / 模型解析。审计要知道数字的来源。
  source         text NOT NULL DEFAULT 'manual'
                   CHECK (source IN ('manual','email','excel','ai_parse')),
  file_ref       text NOT NULL DEFAULT '',
  notes          text NOT NULL DEFAULT '',
  created_by     text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_quotes_supplier_idx
  ON petinos.supplier_quotes (tenant_id, supplier_id, quote_date DESC);
CREATE INDEX IF NOT EXISTS supplier_quotes_valid_idx
  ON petinos.supplier_quotes (tenant_id, valid_until);

CREATE TABLE IF NOT EXISTS petinos.supplier_quote_lines (
  id             bigserial PRIMARY KEY,
  tenant_id      text NOT NULL DEFAULT 'tenant-demo',
  quote_id       text NOT NULL REFERENCES petinos.supplier_quotes(id) ON DELETE CASCADE,
  sku            text NOT NULL DEFAULT '',
  product_name   text NOT NULL,
  -- 归一化品名键（小写、去规格/颜色/标点）。比价靠它把「20V 无绳电钻套装」和
  -- 「20V Cordless Drill Set」认成同一件东西。由应用层写入，与导入的 nameKey 同源。
  product_key    text NOT NULL,
  spec           text NOT NULL DEFAULT '',
  hs_code        text NOT NULL DEFAULT '',
  unit           text NOT NULL DEFAULT 'PCS',
  moq            int NOT NULL DEFAULT 1 CHECK (moq >= 1),
  -- 该单价对应的数量档。阶梯报价（1000 件 1.20 / 5000 件 1.05）就靠这个区分。
  qty            int NOT NULL DEFAULT 0 CHECK (qty >= 0),
  -- 4 位小数：单价常到 0.1250 这种量级，2 位会把差异抹平。
  unit_price     numeric(14,4) NOT NULL CHECK (unit_price >= 0),
  carton_qty     int,
  gw_per_carton  numeric(10,3),
  cbm_per_carton numeric(10,4),
  remark         text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS supplier_quote_lines_quote_idx
  ON petinos.supplier_quote_lines (quote_id);
CREATE INDEX IF NOT EXISTS supplier_quote_lines_key_idx
  ON petinos.supplier_quote_lines (tenant_id, product_key);

-- --------------------------------------------------------------- 采购订单 ---
CREATE TABLE IF NOT EXISTS petinos.supplier_orders (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL DEFAULT 'tenant-demo',
  supplier_id     text NOT NULL,
  po_no           text NOT NULL DEFAULT '',
  order_date      date NOT NULL DEFAULT CURRENT_DATE,
  expected_date   date,
  currency        char(3) NOT NULL DEFAULT 'USD',
  incoterm        text NOT NULL DEFAULT 'FOB',
  payment_terms   text NOT NULL DEFAULT '',
  -- 到期日 = order_date + COALESCE(terms_days, tenants.ap_terms_days)。
  -- 单张单可以谈更长的账期，所以允许逐单覆盖。
  terms_days      int CHECK (terms_days IS NULL OR terms_days BETWEEN 0 AND 365),
  deposit_pct     numeric(5,2) NOT NULL DEFAULT 0 CHECK (deposit_pct BETWEEN 0 AND 100),
  amount          numeric(14,2) NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','placed','confirmed','in_production','shipped','received','cancelled')),
  source_quote_id text REFERENCES petinos.supplier_quotes(id) ON DELETE SET NULL,
  notes           text NOT NULL DEFAULT '',
  created_by      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_orders_supplier_idx
  ON petinos.supplier_orders (tenant_id, supplier_id, order_date DESC);
CREATE INDEX IF NOT EXISTS supplier_orders_status_idx
  ON petinos.supplier_orders (tenant_id, status);

CREATE TABLE IF NOT EXISTS petinos.supplier_order_lines (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',
  order_id     text NOT NULL REFERENCES petinos.supplier_orders(id) ON DELETE CASCADE,
  sku          text NOT NULL DEFAULT '',
  product_name text NOT NULL,
  product_key  text NOT NULL DEFAULT '',
  spec         text NOT NULL DEFAULT '',
  unit         text NOT NULL DEFAULT 'PCS',
  qty          int NOT NULL CHECK (qty > 0),
  unit_price   numeric(14,4) NOT NULL CHECK (unit_price >= 0),
  received_qty int NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  remark       text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS supplier_order_lines_order_idx
  ON petinos.supplier_order_lines (order_id);

-- ------------------------------------------------------------------- 结款 ---
CREATE TABLE IF NOT EXISTS petinos.supplier_payments (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  supplier_id text NOT NULL,
  -- 付款可以只挂供应商（预付款还没落到具体单据上），所以 order_id 可空。
  -- 但那样就无法抵扣任何应付，页面必须把它单独标成「未核销」。
  order_id    text REFERENCES petinos.supplier_orders(id) ON DELETE CASCADE,
  kind        text NOT NULL DEFAULT 'balance'
                CHECK (kind IN ('deposit','balance','freight','sample','refund','other')),
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  currency    char(3) NOT NULL DEFAULT 'USD',
  method      text NOT NULL DEFAULT 'tt'
                CHECK (method IN ('tt','lc','dp','da','alipay','wechat','paypal','card','cash','offset','other')),
  paid_at     date NOT NULL DEFAULT CURRENT_DATE,
  reference   text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_payments_currency_chk CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE INDEX IF NOT EXISTS supplier_payments_order_idx
  ON petinos.supplier_payments (tenant_id, order_id);
CREATE INDEX IF NOT EXISTS supplier_payments_date_idx
  ON petinos.supplier_payments (tenant_id, paid_at DESC);

-- --------------------------------------------------------------- 比价记录 ---
CREATE TABLE IF NOT EXISTS petinos.supplier_quote_analyses (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',
  product_key  text NOT NULL,
  product_name text NOT NULL DEFAULT '',
  currency     char(3),
  target_qty   int,
  -- stats 是**算出来的**事实（各家单价、价差、MOQ、交期、供应商背景分），
  -- narrative 是模型基于 stats 写的解读。两者分开存，是为了将来模型换了、
  -- 结论变了，还能拿同一份 stats 重新跑一遍，也知道当时的数字是什么。
  stats        jsonb NOT NULL DEFAULT '{}'::jsonb,
  narrative    text NOT NULL DEFAULT '',
  model        text NOT NULL DEFAULT '',
  provider     text NOT NULL DEFAULT '',
  latency_ms   int,
  created_by   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_quote_analyses_key_idx
  ON petinos.supplier_quote_analyses (tenant_id, product_key, created_at DESC);

-- ------------------------------------------------------------------- RLS ---
-- 046 的 DO 块只覆盖当时已存在的表，051 新建的 6 张表必须自己补一遍。
-- 供应商报价是**采购底价**，泄漏出去等于把成本表交给对手，比客户名单更敏感。
DO $$
DECLARE
  t record;
  n_ok int := 0;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r'
       AND n.nspname = 'petinos'
       AND c.relname IN ('supplier_quotes','supplier_quote_lines','supplier_orders',
                         'supplier_order_lines','supplier_payments','supplier_quote_analyses')
  LOOP
    EXECUTE format('ALTER TABLE petinos.%I ENABLE ROW LEVEL SECURITY', t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON petinos.%I', t.tbl);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON petinos.%I
        FOR ALL
        USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
        WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
    $f$, t.tbl);
    n_ok := n_ok + 1;
  END LOOP;
  RAISE NOTICE '051: RLS 已启用 % 张新表', n_ok;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  petinos.supplier_quotes, petinos.supplier_quote_lines,
  petinos.supplier_orders, petinos.supplier_order_lines,
  petinos.supplier_payments, petinos.supplier_quote_analyses TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE
  petinos.supplier_quote_lines_id_seq, petinos.supplier_order_lines_id_seq TO petinos_app;
