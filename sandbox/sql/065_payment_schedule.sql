-- 065：付款计划（定金 / 尾款分期）与回款核销
--
-- 缺陷：receipts 只有 amount / currency / method / received_at / reference。
--   FOB TT 30% 的客户打来 2,400 美元，系统只知道"收到 2,400"，
--   不知道这一单应收 8,000、这 2,400 是 30% 定金、剩下 5,600 的到期条件是"见提单副本"。
--
-- 后果不是"少看一个数"，是三件事都做不了：
--   1. 催款催不到点上 —— reports/ar 按**整单**算逾期，30% 已到、70% 应当到期时，
--      系统里这张单既不算逾期（总账上有收款）也看不出该催哪一期；
--   2. PI 上的 30% / 70% 是手打的，改一次订单金额，两个百分比不会跟着变；
--   3. 业务交接时说不清"这单钱收了几成"。
--
-- 设计取舍：
--   · 比例与金额都存 —— 比例是**条款**（30%），金额是**当时的算式结果**。
--     只存金额，改订单金额后条款与实收对不上；只存比例，客户谈价减免后
--     末期的金额就不是简单的比例乘出来了。两个都存，冲突时以金额为准，
--     并在界面上标出"比例×订单金额≠金额"让业务自己看。
--   · status 由 receipts 重算，不允许手工设成 paid —— 账是钱说了算，
--     不是点了按钮说了算。要消掉一期（客户免了尾款）用 waived。
--   · receipts 加 schedule_id 做核销；不给 schedule_id 时按最早未付期次顺序
--     自动分摊（客户打钱很少说"这是第二期"）。

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.payment_schedule (
  id          text        PRIMARY KEY,
  tenant_id   text        NOT NULL,
  order_id    text        NOT NULL,
  quote_id    text,
  seq         integer     NOT NULL,                    -- 第几期，从 1 开始
  label       text        NOT NULL DEFAULT '',         -- 定金 / 尾款 / 发货前
  ratio       numeric(6,3),                            -- 30.000 表示 30%，可空
  amount      numeric     NOT NULL,                    -- 本期应收
  currency    character(3) NOT NULL,
  trigger     text        NOT NULL DEFAULT 'manual',   -- 见下方 TRIGGER 注释
  due_date    date,
  status      text        NOT NULL DEFAULT 'pending',
  paid_amount numeric     NOT NULL DEFAULT 0,
  paid_at     timestamptz,
  note        text        NOT NULL DEFAULT '',
  created_by  text        NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_schedule_order_seq_uniq UNIQUE (tenant_id, order_id, seq),
  CONSTRAINT payment_schedule_amount_chk CHECK (amount >= 0),
  CONSTRAINT payment_schedule_paid_chk   CHECK (paid_amount >= 0),
  CONSTRAINT payment_schedule_status_chk CHECK (status IN ('pending','partial','paid','waived'))
);

-- trigger 的取值，与前端下拉一一对应。写成年月日式的自由文本就查不出来了：
--   pi_confirmed    PI 确认后（定金）
--   before_shipment 发货前 / 生产完成
--   bl_copy        见提单副本（FOB 尾款最常见）
--   on_arrival     到港前 / 到港后
--   after_delivery 收货后（OA/账期）
--   manual         其它，按 due_date 提
COMMENT ON COLUMN petinos.payment_schedule.trigger IS
  'pi_confirmed | before_shipment | bl_copy | on_arrival | after_delivery | manual';

CREATE INDEX IF NOT EXISTS payment_schedule_order_idx
  ON petinos.payment_schedule (tenant_id, order_id, seq);
CREATE INDEX IF NOT EXISTS payment_schedule_due_idx
  ON petinos.payment_schedule (tenant_id, due_date)
  WHERE status IN ('pending','partial');

-- 核销外键。用 SET NULL 而不是 CASCADE：删一笔回款不该把分期计划一起删掉，
-- 计划是条款、回款是流水，流水没了计划还在，重算一次就回到未付状态。
ALTER TABLE petinos.receipts
  ADD COLUMN IF NOT EXISTS schedule_id text;

CREATE INDEX IF NOT EXISTS receipts_schedule_idx
  ON petinos.receipts (tenant_id, schedule_id)
  WHERE schedule_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'petinos' AND c.relname = 'payment_schedule' AND c.relkind = 'r') THEN
    ALTER TABLE petinos.payment_schedule ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.payment_schedule;
    CREATE POLICY tenant_isolation ON petinos.payment_schedule
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
    RAISE NOTICE '065: payment_schedule 已建表并启用 RLS';
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.payment_schedule TO petinos_app;

COMMIT;
