-- rollback/047_down.sql ── 撤回 agent_runs 归属
--
-- 只删本迁移加的东西，不动数据行。tenant_id 列一旦有了值就是业务数据，
-- 删列等于丢证据 —— 真要回到旧结构，先确认没有依赖这三列做统计。
--
-- 应用侧要先回退（server.mjs 的 runQuoteSkill 显式写这三列），否则 INSERT
-- 会因为列不存在而失败。顺序：先回代码，再跑这个。

BEGIN;

DROP POLICY IF EXISTS tenant_isolation ON petinos.agent_runs;
ALTER TABLE petinos.agent_runs DISABLE ROW LEVEL SECURITY;
DROP INDEX IF EXISTS petinos.agent_runs_tenant_created_idx;

ALTER TABLE petinos.agent_runs
  DROP COLUMN IF EXISTS department_id,
  DROP COLUMN IF EXISTS user_id,
  DROP COLUMN IF EXISTS tenant_id;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'petinos' AND table_name = 'agent_runs'
       AND column_name = 'tenant_id'
  ) THEN
    RAISE EXCEPTION 'tenant_id 仍在，回滚没生效';
  END IF;
  RAISE NOTICE 'agent_runs 已回到 047 之前的结构';
END $$;

COMMIT;
