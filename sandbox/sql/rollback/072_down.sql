-- 072 回滚：撤掉单据作废的三列与约束。
-- 刻意**不改**已有行的 status：作废这个事实不该因为一次回滚而消失，
-- 前端 DOC_STATUS_CN 里本来就有 void→「已作废」，界面照样能显示。
-- 只是作废原因/人/时间会随列一起丢掉。要重新上 072 时，先确认没有
-- status='void' 但 voided_at 为空的历史行，否则新加的 CHECK 会加不上。
BEGIN;

ALTER TABLE petinos.quote_documents DROP CONSTRAINT IF EXISTS quote_documents_void_ck;

ALTER TABLE petinos.quote_documents
  DROP COLUMN IF EXISTS void_reason,
  DROP COLUMN IF EXISTS voided_by,
  DROP COLUMN IF EXISTS voided_at;

COMMIT;
