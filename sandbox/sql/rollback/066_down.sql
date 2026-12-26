-- 066 down：撤掉提单放单留痕
--
-- 只回滚结构。已经记下的提单号、放单日、快递单号会一起丢掉 ——
-- 这些是"客户说没收到提单"时唯一的凭据，回滚前先导出来：
--   \copy (SELECT id, shipment_no, bl_no, bl_type, bl_released_at, bl_courier, bl_tracking, bl_received_at
--            FROM petinos.shipments WHERE bl_released_at IS NOT NULL) TO 'shipment_bl.csv' CSV HEADER

BEGIN;

ALTER TABLE petinos.shipments
  DROP CONSTRAINT IF EXISTS shipments_bl_order_chk,
  DROP CONSTRAINT IF EXISTS shipments_bl_type_chk;

DROP INDEX IF EXISTS petinos.shipments_bl_no_idx;

ALTER TABLE petinos.shipments
  DROP COLUMN IF EXISTS bl_received_at,
  DROP COLUMN IF EXISTS bl_tracking,
  DROP COLUMN IF EXISTS bl_courier,
  DROP COLUMN IF EXISTS bl_released_at,
  DROP COLUMN IF EXISTS bl_type,
  DROP COLUMN IF EXISTS bl_no;

COMMIT;
