-- 068 down：撤掉生产单发工厂留痕
-- 只回滚结构。"发给谁、哪天发的、工厂承诺哪天交"会一起丢掉 ——
-- 这些是交期争执时唯一的凭据，回滚前先导出来：
--   \copy (SELECT id, order_id, supplier_id, issued_at, issued_via, factory_ack_at, commit_date
--            FROM petinos.production_orders WHERE issued_at IS NOT NULL) TO 'production_issue.csv' CSV HEADER

BEGIN;

ALTER TABLE petinos.production_orders
  DROP CONSTRAINT IF EXISTS production_orders_commit_chk,
  DROP CONSTRAINT IF EXISTS production_orders_ack_chk,
  DROP CONSTRAINT IF EXISTS production_orders_issued_via_chk;

DROP INDEX IF EXISTS petinos.production_orders_commit_idx;

ALTER TABLE petinos.production_orders
  DROP COLUMN IF EXISTS commit_date,
  DROP COLUMN IF EXISTS factory_ack_at,
  DROP COLUMN IF EXISTS issued_via,
  DROP COLUMN IF EXISTS issued_at,
  DROP COLUMN IF EXISTS supplier_order_id,
  DROP COLUMN IF EXISTS supplier_id;

COMMIT;
