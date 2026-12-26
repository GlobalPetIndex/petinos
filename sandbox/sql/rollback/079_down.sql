-- 079 回滚：删掉自动化 / 任务 / 双语对照这一批对象
--
-- 注意两件事：
--   1. 删列会**丢掉已生成的译文与归档时间**。原文列不受影响。
--   2. automation_jobs / tasks 删掉后，对应的运行记录与关联也一并消失
--      （它们本来就没有独立价值：没有任务，运行记录无从解释）。
--
-- 用法：psql "$PETINOS_PSQL" -v ON_ERROR_STOP=1 -f sandbox/sql/rollback/079_down.sql
BEGIN;

DROP FUNCTION IF EXISTS petinos.automation_tenants();

DROP TABLE IF EXISTS petinos.task_links;
DROP TABLE IF EXISTS petinos.tasks;
DROP TABLE IF EXISTS petinos.prospect_targets;
DROP TABLE IF EXISTS petinos.automation_runs;
DROP TABLE IF EXISTS petinos.automation_jobs;

ALTER TABLE petinos.email_drafts DROP CONSTRAINT IF EXISTS email_drafts_kind_chk;
ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_kind_chk CHECK (
  kind IN ('reply', 'follow_up', 'quote_send', 'order_update', 'reminder')
);
ALTER TABLE petinos.email_drafts
  DROP COLUMN IF EXISTS subject_zh,
  DROP COLUMN IF EXISTS body_text_zh,
  DROP COLUMN IF EXISTS translated_at,
  DROP COLUMN IF EXISTS translation_model,
  DROP COLUMN IF EXISTS task_id;

ALTER TABLE petinos.inbox_messages DROP CONSTRAINT IF EXISTS inbox_archived_chk;
ALTER TABLE petinos.inbox_messages
  DROP COLUMN IF EXISTS subject_zh,
  DROP COLUMN IF EXISTS body_text_zh,
  DROP COLUMN IF EXISTS translated_at,
  DROP COLUMN IF EXISTS translation_model,
  DROP COLUMN IF EXISTS archived_at;

COMMIT;
