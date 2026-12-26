-- 073 回滚：撤掉 GPI 展会同步加的列与报告表。
--
-- 刻意**不删** source='gpi' 的 trade_shows 行：那些展会是真实存在的行业活动，
-- 只是因为同步通道回滚了而暂时没有来源。删掉等于把已同步的数据当成垃圾。
-- 要彻底清掉时单独执行（见文件末尾注释），别让一次回滚顺手销毁业务数据。
--
-- 注意：回滚后 trade_show_reports 整表消失，报告内容不可恢复 ——
-- 但它是从 GPI 端点每次全量重建的，重上 073 再跑一次同步即可回来。

BEGIN;

DROP TABLE IF EXISTS petinos.trade_show_reports;

DROP INDEX IF EXISTS petinos.trade_shows_gpi_term_uniq;

ALTER TABLE petinos.trade_shows
  DROP COLUMN IF EXISTS synced_at,
  DROP COLUMN IF EXISTS gpi_event_id,
  DROP COLUMN IF EXISTS gpi_term_id,
  DROP COLUMN IF EXISTS archive_url,
  DROP COLUMN IF EXISTS exhibitor_count;

COMMIT;

-- 需要连数据一起清（确认不再同步 GPI 展会时）：
--   DELETE FROM petinos.trade_shows WHERE source = 'gpi';
