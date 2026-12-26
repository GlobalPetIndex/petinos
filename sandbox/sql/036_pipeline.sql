-- 036 · 商机 Pipeline（规格 5.4）
--
-- 设计取舍（写在这里，免得半年后有人问"为什么不直接挂 companies"）：
--   1. 商机自带 account_name / country，**不依赖企业库**。用户明确要求企业库不读 GPI，
--      所以录一条商机的最小输入是「客户名 + 金额」，不需要先在企业库里存在一条记录。
--      company_id / contact_id 是可选的软关联：有就点开 360，没有也不影响看板。
--   2. 五个进行中阶段 + lost 独立池。按规格 3.2，lost 不是一列，是移出看板的结果。
--   3. probability 可为空 → 回落到阶段默认值（视图里算），这样历史数据不会因为
--      改阶段概率而集体失真。
--   4. 金额一律带币种，看板汇总按币种分组，不做折算（折算需要汇率快照，规格 5.6 才做）。

CREATE TABLE IF NOT EXISTS petinos.opportunities (
  id                 text PRIMARY KEY,
  tenant_id          text NOT NULL DEFAULT 'tenant-demo',
  account_name       text NOT NULL,
  country            text NOT NULL DEFAULT '',
  country_code       char(2),
  company_id         text REFERENCES petin_core.companies(id) ON DELETE SET NULL,
  contact_id         text REFERENCES petin_core.contacts(id) ON DELETE SET NULL,
  stage              text NOT NULL DEFAULT 'discovery',
  amount             numeric(14,2) NOT NULL DEFAULT 0,
  currency           char(3) NOT NULL DEFAULT 'USD',
  probability        int CHECK (probability IS NULL OR (probability >= 0 AND probability <= 100)),
  score              int CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  score_reason       text NOT NULL DEFAULT '',
  requirements       text NOT NULL DEFAULT '',
  requirement_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_action        text NOT NULL DEFAULT '',
  next_action_at     timestamptz,
  quote_id           text REFERENCES petin_core.quotes(id) ON DELETE SET NULL,
  quote_amount       numeric(14,2),
  sample_status      text NOT NULL DEFAULT '',
  po_no              text NOT NULL DEFAULT '',
  order_id           text,
  owner_id           text REFERENCES petinos.users(id) ON DELETE SET NULL,
  source             text NOT NULL DEFAULT 'manual',
  lost_reason        text NOT NULL DEFAULT '',
  won_reason         text NOT NULL DEFAULT '',
  stage_entered_at   timestamptz NOT NULL DEFAULT now(),
  last_activity_at   timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  created_by         text NOT NULL DEFAULT '',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opportunities_stage_chk CHECK (stage IN ('discovery','quoting','sampling','negotiating','won','lost')),
  CONSTRAINT opportunities_reason_chk CHECK (
    (lost_reason = '' OR lost_reason IN ('price','delivery','certification','payment','relationship','other'))
    AND (won_reason = '' OR won_reason IN ('price','delivery','certification','payment','relationship','other'))
  )
);

CREATE INDEX IF NOT EXISTS opportunities_tenant_stage_idx ON petinos.opportunities (tenant_id, stage);
CREATE INDEX IF NOT EXISTS opportunities_tenant_owner_idx ON petinos.opportunities (tenant_id, owner_id);
CREATE INDEX IF NOT EXISTS opportunities_account_idx        ON petinos.opportunities (tenant_id, lower(account_name));
CREATE INDEX IF NOT EXISTS opportunities_activity_idx       ON petinos.opportunities (tenant_id, last_activity_at);

COMMENT ON COLUMN petinos.opportunities.account_name IS '客户公司名，自由录入；不要求先在企业库存在';
COMMENT ON COLUMN petinos.opportunities.source IS 'manual / inbound / referral / trade_show，不含 gpi';
COMMENT ON COLUMN petinos.opportunities.stage_entered_at IS '进入当前阶段的时间，停滞检测用 stage_entered_at 与 last_activity_at 取较晚者';
COMMENT ON COLUMN petinos.opportunities.probability IS '空则按阶段默认值（10/30/45/65/100）';

-- 看板视图：加权金额 + 停滞天数一次算好，前端不再重复实现业务公式。
CREATE OR REPLACE VIEW petinos.v_pipeline AS
SELECT
  o.*,
  COALESCE(o.probability,
    CASE o.stage
      WHEN 'discovery'   THEN 10
      WHEN 'quoting'     THEN 30
      WHEN 'sampling'    THEN 45
      WHEN 'negotiating' THEN 65
      WHEN 'won'         THEN 100
      ELSE 0
    END) AS probability_eff,
  ROUND(
    COALESCE(o.amount, 0) *
    COALESCE(o.probability,
      CASE o.stage
        WHEN 'discovery'   THEN 10
        WHEN 'quoting'     THEN 30
        WHEN 'sampling'    THEN 45
        WHEN 'negotiating' THEN 65
        WHEN 'won'         THEN 100
        ELSE 0
      END) / 100.0
  , 2) AS weighted_amount,
  GREATEST(
    FLOOR(EXTRACT(EPOCH FROM (now() - o.last_activity_at)) / 86400),
    FLOOR(EXTRACT(EPOCH FROM (now() - o.stage_entered_at)) / 86400)
  )::int AS stale_days,
  GREATEST(
    o.last_activity_at, o.stage_entered_at
  ) AS last_touch_at
FROM petinos.opportunities o;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.opportunities TO petinos_app;
GRANT SELECT ON petinos.v_pipeline TO petinos_app;
