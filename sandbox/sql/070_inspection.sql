-- 070 · 验货 / 出货 QC 挂单（P2）
--
-- 订单详情页从第一版起就写着「生产进度、ETD、单证、验货、装柜」，但"验货"
-- 从来没有数据落过地 —— 只有一个 LLM playbook 按钮。于是三件事一直靠微信：
--   1. 验了没、谁验的、什么时候验的；
--   2. 结论是什么（通过 / 有条件通过 / 不通过），抽了多少、几件缺陷；
--   3. 不通过还发走了没有 —— 这是索赔与退货的真正源头。
--
-- 不塞进 events、也不塞进 orders 的 jsonb：验货是**可数、可查、可挂报告号**的记录，
-- 一次订单可能验 1 次也可能验 4 次（初期/中期/尾期/监装），塞 jsonb 就再也算不出
-- "这一单尾期验货 pass 了没"。
--
-- 三档缺陷而不是一档"不合格数"：critical（致命/安全项）、major（主要）、minor（次要）。
-- AQL 抽样里这三档的判定标准完全不同，混成一个数就没法对外解释为什么判不通过。
--
-- 让步接收（concession）是 fail 之后**唯一**的合法出路：客户书面同意接受
-- 不合格批。没有它，判了 fail 的单子只能返工——而现实中确实存在"客户说算了，
-- 赶船期先发"。把它记成三个字段（谁同意、哪天、为什么），比留一个 force 后门诚实。

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.inspections (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL DEFAULT 'tenant-demo',
  order_id            text NOT NULL,
  quote_id            text,
  production_order_id bigint,
  shipment_id         text,
  kind                text NOT NULL DEFAULT 'final',   -- initial / mid / final / loading
  inspector           text NOT NULL DEFAULT '',        -- 谁验的（客户、自己、第三方工程师）
  agency              text NOT NULL DEFAULT '',        -- 第三方机构：SGS / BV / Intertek …
  scheduled_at        date,                            -- 约定验货日
  inspected_at        date,                            -- 实际验货日
  aql                 text NOT NULL DEFAULT '',        -- 抽样标准，如 "2.5" / "AQL 2.5 CRITICAL 0"
  sample_size         integer,                         -- 抽了多少件
  critical_defects    integer NOT NULL DEFAULT 0,
  major_defects       integer NOT NULL DEFAULT 0,
  minor_defects       integer NOT NULL DEFAULT 0,
  result              text NOT NULL DEFAULT 'pending',  -- pending / pass / conditional / fail
  concession          boolean NOT NULL DEFAULT false,   -- 让步接收
  concession_by       text NOT NULL DEFAULT '',
  concession_at       date,
  report_no           text NOT NULL DEFAULT '',
  notes               text NOT NULL DEFAULT '',
  created_by          text NOT NULL DEFAULT '',
  created_at          timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_kind_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_kind_chk CHECK (kind IN ('initial', 'mid', 'final', 'loading'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_result_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_result_chk CHECK (result IN ('pending', 'pass', 'conditional', 'fail'));
  END IF;
  -- 缺陷数不能是负数，总数不能超过抽样数（超了说明抽样数填错了，
  -- 而"抽 20 件发现 25 个缺陷"这种行会让缺陷率算出 125%，没人信）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_defect_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_defect_chk CHECK (
        critical_defects >= 0 AND major_defects >= 0 AND minor_defects >= 0
        AND (sample_size IS NULL OR sample_size >= 0)
        AND (sample_size IS NULL OR critical_defects + major_defects + minor_defects <= sample_size)
      );
  END IF;
  -- 致命缺陷零容忍：AQL 里 critical 的判定值就是 0，抽到一件就不能判通过。
  -- 这条规则如果只写在文档里，下一次就会有人手滑选 pass。
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_pass_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_pass_chk CHECK (result <> 'pass' OR critical_defects = 0);
  END IF;
  -- 让步接收只对 fail 有意义，且必须说清是谁、哪天同意的
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_concession_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_concession_chk CHECK (
        concession = false
        OR (result = 'fail' AND concession_by <> '' AND concession_at IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inspections_date_chk') THEN
    ALTER TABLE petinos.inspections
      ADD CONSTRAINT inspections_date_chk CHECK (
        inspected_at IS NULL OR scheduled_at IS NULL OR inspected_at >= scheduled_at
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS inspections_order_idx
  ON petinos.inspections (tenant_id, order_id, inspected_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS inspections_shipment_idx
  ON petinos.inspections (tenant_id, shipment_id) WHERE shipment_id IS NOT NULL;
-- 报告号按租户唯一：两家客户的验货报告撞号是正常的（都叫 SGS-2026-001），
-- 在同一个租户里撞号才说明抄错了。test_reports 当年用的是全局唯一，别学。
CREATE UNIQUE INDEX IF NOT EXISTS inspections_report_no_key
  ON petinos.inspections (tenant_id, report_no) WHERE report_no <> '';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'petinos' AND c.relname = 'inspections' AND c.relkind = 'r') THEN
    ALTER TABLE petinos.inspections ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.inspections;
    CREATE POLICY tenant_isolation ON petinos.inspections
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.inspections TO petinos_app;

COMMENT ON TABLE  petinos.inspections IS '验货记录：一单可多次（初期/中期/尾期/监装），结论与让步接收决定能否离港';
COMMENT ON COLUMN petinos.inspections.kind IS 'initial 初期 / mid 中期 / final 尾期（出货前）/ loading 监装';
COMMENT ON COLUMN petinos.inspections.result IS 'pending 待验 / pass 通过 / conditional 有条件通过 / fail 不通过';
COMMENT ON COLUMN petinos.inspections.concession IS '让步接收：客户书面同意接受不合格批，是 fail 后唯一的放行路径';
COMMENT ON COLUMN petinos.inspections.critical_defects IS '致命/安全项缺陷；不为 0 时不允许判 pass（AQL critical=0）';

COMMIT;
