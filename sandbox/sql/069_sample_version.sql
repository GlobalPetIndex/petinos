-- 069 · 样品版本 / 样品费 / 检测报告挂单（P1）
--
-- 三件事在真实打样里是绑在一起的，缺一样就断：
--
--   1. **版次**。客户说"第二版袖口松一点"，寄回去的是第几版？以前 samples 只有
--      一条条记录，两版之间没有关系，"这版是不是上次那版改的"要靠人记。
--      所以加 version（第几版）+ parent_id（从哪一版改的）+ kind（初样/产前样/
--      生产样/船样）。产前样不是另一种东西，它是样品的一个**种类**，混进
--      status 会把"寄没寄"和"是什么样"搅在一起。
--
--   2. **样品费**。打样通常收钱（有的抵大货、有的不退）。以前样品费无处可记，
--      只能塞备注，于是"这单样品收了 800、抵了尾款"永远对不上账。
--      fee 是应收，实际收款走 receipts.sample_id —— 一个口径，不新开一套账。
--
--   3. **检测报告挂单**。test_reports 只挂 product_id/requirement_id，
--      挂不到"这一单的产前样"。客户问"这个 SKU 的报告是哪次送检的"，
--      只能靠报告号去猜。加 sample_id 就能从样品直接翻到报告。
--
-- 都不新建表：样品本来是"一次寄送行为"，版本是它的属性，不是新实体。

BEGIN;

ALTER TABLE petinos.samples
  ADD COLUMN IF NOT EXISTS kind          text NOT NULL DEFAULT 'initial',
  ADD COLUMN IF NOT EXISTS version       integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS parent_id     text,
  ADD COLUMN IF NOT EXISTS approved_at   date,
  ADD COLUMN IF NOT EXISTS fee           numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_currency  char(3) NOT NULL DEFAULT 'USD';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'samples_kind_chk') THEN
    ALTER TABLE petinos.samples
      ADD CONSTRAINT samples_kind_chk
      CHECK (kind IN ('initial', 'pab', 'pp', 'shipment'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'samples_version_chk') THEN
    ALTER TABLE petinos.samples
      ADD CONSTRAINT samples_version_chk CHECK (version >= 1 AND fee >= 0);
  END IF;
  -- 自己不能是自己的上一版
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'samples_parent_chk') THEN
    ALTER TABLE petinos.samples
      ADD CONSTRAINT samples_parent_chk CHECK (parent_id IS NULL OR parent_id <> id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS samples_parent_idx ON petinos.samples (tenant_id, parent_id) WHERE parent_id IS NOT NULL;

COMMENT ON COLUMN petinos.samples.version IS '第几版；修订一次 +1，不覆盖旧版（旧版是客户"当初看的那个"）';
COMMENT ON COLUMN petinos.samples.kind IS 'initial 初样 / pab 产前样 / pp 生产样 / shipment 船样';
COMMENT ON COLUMN petinos.samples.fee IS '应收样品费；实收走 petinos.receipts.sample_id，不在这里记已收';
COMMENT ON COLUMN petinos.samples.approved_at IS '客户确认这一版的日期；版本能否推进看它';

-- 样品收款：一笔钱可以只对应样品（打样费），不对应任何订单。
-- receipts 现有的 order_id/quote_id 都不强制，所以这里只需要一个可空的 sample_id。
ALTER TABLE petinos.receipts ADD COLUMN IF NOT EXISTS sample_id text;
CREATE INDEX IF NOT EXISTS receipts_sample_idx ON petinos.receipts (tenant_id, sample_id) WHERE sample_id IS NOT NULL;
COMMENT ON COLUMN petinos.receipts.sample_id IS '样品费收款；与 order_id 互斥使用，不参与订单应收口径';

-- 063 的 receipts_link_chk 只认 order_id / quote_id：样品费收款两者皆空，
-- 会被这条约束直接打回 —— 而且报的是约束名，看不出"样品费不能单独收"。
-- 这里把它放开到 sample_id，同时补一条反向互斥：挂了样品就不能再挂订单/报价，
-- 让库和接口说的是同一句话（接口里那条 400 只是提前告知，不是唯一防线）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_link_chk'
              AND pg_get_constraintdef(oid) NOT LIKE '%sample_id%') THEN
    ALTER TABLE petinos.receipts DROP CONSTRAINT receipts_link_chk;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_link_chk') THEN
    ALTER TABLE petinos.receipts ADD CONSTRAINT receipts_link_chk
      CHECK (order_id IS NOT NULL OR quote_id IS NOT NULL OR sample_id IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_sample_only_chk') THEN
    ALTER TABLE petinos.receipts ADD CONSTRAINT receipts_sample_only_chk
      CHECK (sample_id IS NULL OR (order_id IS NULL AND quote_id IS NULL));
  END IF;
END $$;

-- 检测报告挂单：挂到具体的这一份样品（哪一版、哪次送检）
ALTER TABLE petinos.test_reports ADD COLUMN IF NOT EXISTS sample_id text;
CREATE INDEX IF NOT EXISTS test_reports_sample_idx ON petinos.test_reports (tenant_id, sample_id) WHERE sample_id IS NOT NULL;
COMMENT ON COLUMN petinos.test_reports.sample_id IS '关联的样品（petinos.samples.id）；产前样送检时填';

COMMIT;
