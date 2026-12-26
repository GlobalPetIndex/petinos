-- 065 down：撤掉付款计划
--
-- 只回滚结构。已经排好的分期会一起消失 —— 回滚前先导出
-- petinos.payment_schedule，否则客户的付款条款要重新谈一遍。
-- （正常操作是"别回滚"，分期只增不减。）

BEGIN;

ALTER TABLE petinos.receipts DROP COLUMN IF EXISTS schedule_id;

DROP INDEX IF EXISTS petinos.receipts_schedule_idx;
DROP INDEX IF EXISTS petinos.payment_schedule_due_idx;
DROP INDEX IF EXISTS petinos.payment_schedule_order_idx;

DROP TABLE IF EXISTS petinos.payment_schedule;

COMMIT;
