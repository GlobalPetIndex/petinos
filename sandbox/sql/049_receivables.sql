-- 049_receivables.sql · 回款与欠款（应收账款）
--
-- 报表中台要的五块里，「回款」「欠款」在库中原本没有任何落点：
--   petin_core.orders 只有金额与状态，petinos.production_orders 只有
--   payment_status 这个枚举（pending/partial/paid 之类），既不记录收了多少钱，
--   也不记录什么时候收到、按什么方式收的。于是「回款」无法统计，
--   「欠款」只能凭 payment_status 猜，猜出来的账龄一定是错的。
--
-- 这里立一张流水表 + 一个纯推导的应收口径，不新建「应收单」实体：
--
--   应收  = petin_core.orders.amount           （订单金额即应收，一张订单一条应收）
--   已收  = Σ petinos.receipts.amount          （同一 order_id 下所有流水，支持部分收款）
--   欠款  = max(应收 - 已收, 0)                （超收不倒挂成负欠款，单独提示）
--   到期日 = 订单 created_at::date + tenants.ar_terms_days
--   账龄   = current_date - 到期日              （正数表示已逾期天数）
--
-- 为什么不建 receivables 表：应收单要么由订单自动生成（那就等于订单的投影，
-- 多一份冗余就多一份不同步），要么由人手工建（那就必须有录入界面与对账流程，
-- 属于另一个功能）。流水表没有这个问题——它只记"钱到了"，永远不会和订单矛盾。

-- --------------------------------------------------------------- 账期配置 ---
-- 到期日需要一个账期。放在 tenants 上而不是订单上：同一个租户的客户账期
-- 通常一致，逐单配置会带来一个「忘了填」的空洞。将来要按客户差异化，
-- 再加 accounts.ar_terms_days 覆盖即可，COALESCE 顺序已经预留好了。
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS ar_terms_days int NOT NULL DEFAULT 30;
ALTER TABLE petinos.tenants DROP CONSTRAINT IF EXISTS tenants_ar_terms_chk;
ALTER TABLE petinos.tenants
  ADD CONSTRAINT tenants_ar_terms_chk CHECK (ar_terms_days BETWEEN 0 AND 365);

-- ------------------------------------------------------- 商机 → 客户档案 ---
-- 「商机质量」的用户口径是「企业背景质量」，而背景质量分在 accounts.quality_score
-- 上（导入时按网站/邮箱/电话/地址/品类等字段加权算出）。商机原本只能通过
-- company_id 挂到 petin_core.companies（那是 GPI 的只读副本，只有 trust_score）。
-- 加一个 account_id，让从客户资源库导入的企业可以直接挂商机，质量分随即可算。
ALTER TABLE petinos.opportunities ADD COLUMN IF NOT EXISTS account_id text;
ALTER TABLE petinos.opportunities DROP CONSTRAINT IF EXISTS opportunities_account_fk;
ALTER TABLE petinos.opportunities
  ADD CONSTRAINT opportunities_account_fk FOREIGN KEY (account_id)
  REFERENCES petinos.accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS opportunities_account_id_idx
  ON petinos.opportunities (tenant_id, account_id);

-- ------------------------------------------------------------- 回款流水 ---
CREATE TABLE IF NOT EXISTS petinos.receipts (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  -- 至少挂到订单或报价之一；两者都空就是一笔无主的钱，对不上任何应收
  order_id    text,
  quote_id    text,
  company_id  text,
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  currency    char(3) NOT NULL DEFAULT 'USD',
  method      text NOT NULL DEFAULT 'tt',
  -- 到账日（用 date 不用 timestamptz：账是按天对的，时区换算只会制造分歧）
  received_at date NOT NULL DEFAULT CURRENT_DATE,
  reference   text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receipts_link_chk CHECK (order_id IS NOT NULL OR quote_id IS NOT NULL),
  CONSTRAINT receipts_method_chk CHECK (method IN
    ('tt','lc','dp','da','alipay','wechat','paypal','card','cash','offset','other')),
  CONSTRAINT receipts_currency_chk CHECK (currency ~ '^[A-Z]{3}$')
);

-- 外键单独加、单独判存在：CREATE TABLE IF NOT EXISTS 遇到已存在的表会整段跳过，
-- 把 FK 写在建表语句里，表一旦先被建过就永远补不上约束。
ALTER TABLE petinos.receipts DROP CONSTRAINT IF EXISTS receipts_order_fk;
ALTER TABLE petinos.receipts
  ADD CONSTRAINT receipts_order_fk FOREIGN KEY (order_id)
  REFERENCES petin_core.orders(id) ON DELETE CASCADE;
ALTER TABLE petinos.receipts DROP CONSTRAINT IF EXISTS receipts_quote_fk;
ALTER TABLE petinos.receipts
  ADD CONSTRAINT receipts_quote_fk FOREIGN KEY (quote_id)
  REFERENCES petin_core.quotes(id) ON DELETE SET NULL;
ALTER TABLE petinos.receipts DROP CONSTRAINT IF EXISTS receipts_company_fk;
ALTER TABLE petinos.receipts
  ADD CONSTRAINT receipts_company_fk FOREIGN KEY (company_id)
  REFERENCES petin_core.companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS receipts_tenant_date_idx
  ON petinos.receipts (tenant_id, received_at DESC);
CREATE INDEX IF NOT EXISTS receipts_order_idx
  ON petinos.receipts (tenant_id, order_id);

-- ---------------------------------------------------------------- 记账事件 ---
-- 收款是财务动作，审计要看"谁在什么时候记了这笔"。events 表已有统一事件流，
-- 这里只补一个索引让「按订单查事件」不必全表扫。
CREATE INDEX IF NOT EXISTS events_aggregate_idx
  ON petinos.events (tenant_id, aggregate_type, aggregate_id);

-- ------------------------------------------------------------------- RLS ---
-- 046 的 DO 块只覆盖当时已存在的表。receipts 是租户私有财务数据，
-- 必须自己补 RLS，否则它就是全库唯一敞开的钱账。tenants 是共享配置表，
-- 046 里已按 tenant_id 处理，这里不重复。
DO $$
DECLARE
  n_ok int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'petinos' AND c.relname = 'receipts' AND c.relkind = 'r') THEN
    ALTER TABLE petinos.receipts ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.receipts;
    CREATE POLICY tenant_isolation ON petinos.receipts
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
    n_ok := 1;
  END IF;
  RAISE NOTICE '049: receipts RLS 已启用 (%), ar_terms_days 与 opportunities.account_id 已就位', n_ok;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.receipts TO petinos_app;

