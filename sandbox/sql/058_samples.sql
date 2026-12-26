-- 058: 样品台账
--
-- 原来"样品"只是报价详情里的一个附件、订单里的一个状态，谁寄了什么、
-- 寄到哪、客户看完说什么，全靠微信和记忆。这一张表把它变成可查的记录。
--
-- 不并进 quote_documents：单据是"文件"，样品是"一次寄送行为"，字段完全不同
-- （快递单号、寄出日期、客户反馈），硬塞进 data jsonb 里就再也查不动了。
--
-- 状态只用四档，别再造枚举：
--   preparing 备样中 → sent 已寄出 → feedback 客户已反馈 → closed 关闭
-- 客户口头说"接受"也算 feedback；closed 表示这一轮结束（成单或否单都行）。
BEGIN;

CREATE TABLE IF NOT EXISTS petinos.samples (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',
  quote_id     text,                     -- 关联报价（可空：先寄样后开单）
  order_id     text,                     -- 成单后回填
  company_id   text,                     -- 收样客户
  product      text NOT NULL DEFAULT '',
  sku          text NOT NULL DEFAULT '',
  qty          numeric(14,3) NOT NULL DEFAULT 0,
  unit         text NOT NULL DEFAULT 'PCS',
  status       text NOT NULL DEFAULT 'preparing',
  sent_at      date,
  courier      text NOT NULL DEFAULT '',
  tracking_no  text NOT NULL DEFAULT '',
  feedback     text NOT NULL DEFAULT '',
  notes        text NOT NULL DEFAULT '',
  created_by   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS samples_tenant_created_idx
  ON petinos.samples (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS samples_tenant_status_idx
  ON petinos.samples (tenant_id, status);
CREATE INDEX IF NOT EXISTS samples_quote_idx
  ON petinos.samples (tenant_id, quote_id);

DO $$
DECLARE n_ok int := 0;
BEGIN
  EXECUTE 'ALTER TABLE petinos.samples ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON petinos.samples';
  EXECUTE $f$
    CREATE POLICY tenant_isolation ON petinos.samples
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
  $f$;
  n_ok := n_ok + 1;
  RAISE NOTICE '058: RLS 已启用 % 张新表', n_ok;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.samples TO petinos_app;

COMMIT;
