-- 071 · 客户确认留痕（PO + 条款快照）与行级标记（P4-①②⑤）
--
-- 现状的三个洞：
--   1. 客户点了「确认接受」，我们只把 quotes.status 改成 accepted，
--      **接受的是哪一版、当时什么条款、总价多少，一概没记**。
--      业务随后改版（v4 涨价 3%），那份"客户已经同意了 21675"的证据就没了 ——
--      出争议时只能靠邮件和聊天记录各说各话。
--   2. PO 号只有一个 quote_terms.po_no 字段，谁填的、什么时候填的、
--      是客户在门户填的还是业务事后补的，全都看不出来。
--   3. 客户对一份 20 行的报价，只能整体「接受 / 要求调整」——
--      而真实反馈是「这 12 行 OK、3 行价格再谈、2 行不要了、3 行待定」。
--      全靠一段自由文本描述，业务要人肉比对到行。
--
-- 所以两张表：
--   quote_acceptances     —— 确认动作的快照，只增不改（append-only）。每次确认一行。
--   quote_line_decisions  —— 客户对每一行的标记，按 (share, sku) 收敛到最新一条。
--
-- 为什么不把快照塞进 quote_versions.snapshot：
--   那张表是**我方**每次保存报价时写的版本记录，语义是"我发出过什么"；
--   这里要记的是"客户接受了什么"，主角不同、时点不同，
--   而且客户可能在两个版本之间来回（发 v3 → 改 v4 → 客户仍按 v3 确认）。
--   混在一张表里，将来算"未确认的最新版本"会一直算错。
--
-- 为什么不把行标记塞进 quote_change_requests：
--   那张表的语义是"数量变更请求"，有 amount_before/after，业务点"采纳"会
--   直接生成新版本（applyChange）。行标记不是变更请求，采纳它需要业务另外改价，
--   塞进去会让 applyChange 把"客户说这行不要了"当成数量改成 0 去执行。

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.quote_acceptances (
  id             bigserial PRIMARY KEY,
  tenant_id      text NOT NULL DEFAULT 'tenant-demo',
  quote_id       text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  share_id       bigint,
  version        integer NOT NULL,
  total          numeric(14,2) NOT NULL DEFAULT 0,
  cost_total     numeric(14,2) NOT NULL DEFAULT 0,
  margin_pct     numeric(5,2) NOT NULL DEFAULT 0,
  currency       text NOT NULL DEFAULT '',
  incoterm       text NOT NULL DEFAULT '',
  valid_until    date,
  snapshot       jsonb NOT NULL DEFAULT '{}'::jsonb,
  po_no          text NOT NULL DEFAULT '',
  po_source      text NOT NULL DEFAULT 'none',   -- none 未提供 / customer 客户在门户填 / sales 业务补录
  po_recorded_at timestamptz,
  po_recorded_by text NOT NULL DEFAULT '',
  customer_name  text NOT NULL DEFAULT '',
  customer_email text NOT NULL DEFAULT '',
  note           text NOT NULL DEFAULT '',
  source         text NOT NULL DEFAULT 'portal', -- portal 客户在线确认 / sales 业务代客登记（线下确认）
  accepted_by    text NOT NULL DEFAULT '',
  accepted_at    timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_acceptances_po_source_chk') THEN
    ALTER TABLE petinos.quote_acceptances
      ADD CONSTRAINT quote_acceptances_po_source_chk CHECK (po_source IN ('none','customer','sales'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_acceptances_source_chk') THEN
    ALTER TABLE petinos.quote_acceptances
      ADD CONSTRAINT quote_acceptances_source_chk CHECK (source IN ('portal','sales'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_acceptances_version_chk') THEN
    ALTER TABLE petinos.quote_acceptances
      ADD CONSTRAINT quote_acceptances_version_chk CHECK (version >= 1);
  END IF;
  -- PO 号与"谁在什么时候补的"必须同进同退：只有号没有来源，等于又把
  -- 责任推回给"说不清"，这正是这张表要解决的问题。
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_acceptances_po_chk') THEN
    ALTER TABLE petinos.quote_acceptances
      ADD CONSTRAINT quote_acceptances_po_chk CHECK (
        po_no = '' OR (po_source <> 'none' AND po_recorded_by <> '')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS quote_acceptances_quote_idx
  ON petinos.quote_acceptances (tenant_id, quote_id, accepted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS quote_acceptances_po_idx
  ON petinos.quote_acceptances (tenant_id, po_no) WHERE po_no <> '';

CREATE TABLE IF NOT EXISTS petinos.quote_line_decisions (
  id            bigserial PRIMARY KEY,
  tenant_id     text NOT NULL DEFAULT 'tenant-demo',
  share_id      bigint NOT NULL REFERENCES petinos.quote_shares(id) ON DELETE CASCADE,
  quote_id      text NOT NULL,
  sku           text NOT NULL,
  decision      text NOT NULL,                    -- agree 同意 / requote 要更新报价 / cancel 取消 / hold 保留待定
  note          text NOT NULL DEFAULT '',
  qty           integer,                          -- 客户同时给了数量的，记下来给业务参考（不自动改单）
  customer_name text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (share_id, sku)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_line_decisions_decision_chk') THEN
    ALTER TABLE petinos.quote_line_decisions
      ADD CONSTRAINT quote_line_decisions_decision_chk
      CHECK (decision IN ('agree','requote','cancel','hold'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quote_line_decisions_qty_chk') THEN
    ALTER TABLE petinos.quote_line_decisions
      ADD CONSTRAINT quote_line_decisions_qty_chk CHECK (qty IS NULL OR qty > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS quote_line_decisions_quote_idx
  ON petinos.quote_line_decisions (tenant_id, quote_id, updated_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'petinos' AND c.relname = 'quote_acceptances' AND c.relkind = 'r') THEN
    ALTER TABLE petinos.quote_acceptances ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.quote_acceptances;
    CREATE POLICY tenant_isolation ON petinos.quote_acceptances
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'petinos' AND c.relname = 'quote_line_decisions' AND c.relkind = 'r') THEN
    ALTER TABLE petinos.quote_line_decisions ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.quote_line_decisions;
    CREATE POLICY tenant_isolation ON petinos.quote_line_decisions
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.quote_acceptances TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.quote_line_decisions TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_acceptances_id_seq TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_line_decisions_id_seq TO petinos_app;

COMMENT ON TABLE  petinos.quote_acceptances IS '客户确认报价的留痕：接受的是哪一版、当时条款与总价、PO 号与来源；只增不改';
COMMENT ON COLUMN petinos.quote_acceptances.snapshot IS '确认当刻的完整快照（条款+逐行价格数量），改版不影响它';
COMMENT ON COLUMN petinos.quote_acceptances.po_source IS 'none 客户没给 / customer 客户在门户填的 / sales 业务事后补录';
COMMENT ON COLUMN petinos.quote_acceptances.source IS 'portal 客户在线点的 / sales 业务代客登记（线下确认、有邮件凭证）';
COMMENT ON TABLE  petinos.quote_line_decisions IS '客户对报价每一行的标记：同意 / 要更新报价 / 取消 / 保留';
COMMENT ON COLUMN petinos.quote_line_decisions.decision IS 'agree 同意 / requote 要更新报价 / cancel 取消这行 / hold 保留待定';

COMMIT;
