-- 069 down：撤掉样品版本 / 样品费 / 报告挂单
-- 只回滚结构。已经记下的版次关系、样品费、报告归属会一起丢：
--   \copy (SELECT id, product, sku, kind, version, parent_id, fee, fee_currency, approved_at
--            FROM petinos.samples) TO 'samples_versions.csv' CSV HEADER
--   \copy (SELECT id, report_no, sample_id FROM petinos.test_reports WHERE sample_id IS NOT NULL)
--       TO 'test_reports_sample.csv' CSV HEADER
--   \copy (SELECT id, sample_id, amount, currency FROM petinos.receipts WHERE sample_id IS NOT NULL)
--       TO 'receipts_sample.csv' CSV HEADER
--
-- 注意：回滚会**删掉**挂 sample_id 的收款行。不删就加不回 063 那条
-- "必须有订单或报价"的约束 —— 样品费收款本来就不挂订单，两条约束无法共存。

BEGIN;

DROP INDEX IF EXISTS petinos.test_reports_sample_idx;
ALTER TABLE petinos.test_reports DROP COLUMN IF EXISTS sample_id;

-- 收款约束要还原成 063 的样子：先删掉带 sample_id 的两条，再补回"必须有订单或报价"。
-- 顺序不能反 —— 样品费收款行（order_id/quote_id 皆空）还在时加回旧约束会直接失败。
ALTER TABLE petinos.receipts DROP CONSTRAINT IF EXISTS receipts_sample_only_chk;
ALTER TABLE petinos.receipts DROP CONSTRAINT IF EXISTS receipts_link_chk;
DELETE FROM petinos.receipts WHERE sample_id IS NOT NULL;
ALTER TABLE petinos.receipts ADD CONSTRAINT receipts_link_chk
  CHECK (order_id IS NOT NULL OR quote_id IS NOT NULL);

DROP INDEX IF EXISTS petinos.receipts_sample_idx;
ALTER TABLE petinos.receipts DROP COLUMN IF EXISTS sample_id;

DROP INDEX IF EXISTS petinos.samples_parent_idx;
ALTER TABLE petinos.samples
  DROP CONSTRAINT IF EXISTS samples_parent_chk,
  DROP CONSTRAINT IF EXISTS samples_version_chk,
  DROP CONSTRAINT IF EXISTS samples_kind_chk;

ALTER TABLE petinos.samples
  DROP COLUMN IF EXISTS fee_currency,
  DROP COLUMN IF EXISTS fee,
  DROP COLUMN IF EXISTS approved_at,
  DROP COLUMN IF EXISTS parent_id,
  DROP COLUMN IF EXISTS version,
  DROP COLUMN IF EXISTS kind;

COMMIT;
