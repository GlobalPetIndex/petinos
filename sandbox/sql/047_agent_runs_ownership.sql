-- 047_agent_runs_ownership.sql ── agent_runs 补主体归属（租户 / 用户 / 部门）
--
-- 现状：petinos.agent_runs 只有 skill_id + context，没有 tenant_id、user_id，
-- 也没有 department_id。一次技能运行花了多少 token、算哪个部门、谁触发的、
-- 能不能审计 —— 全都记不到主体。组织架构和智能体因此是两张皮：部门树里
-- 有人，技能跑完却不知道是谁在用。
--
-- 三个列各自回答一个问题：
--   tenant_id     ── 这次运行属于哪个租户（额度与成本分摊的边界）
--   user_id       ── 谁触发的（审计与个人额度；header 演示路径下为 NULL，
--                    因为那里本来就没有真实用户，编一个比留空更糟）
--   department_id ── 归到哪个部门（部门用量报表）
--
-- tenant_id 之所以能 NOT NULL：表在本次迁移时是空的（实测 0 行），下面的
-- UPDATE 是给"表里已经有数据"这种重放场景准备的，不是必须步骤。应用侧
-- INSERT 现在显式传这三列（server.mjs 的 runQuoteSkill），不依赖数据库默认值 ——
-- 隐式默认到某个租户会把别人的数据标错主体，比报错难查得多。
--
-- ⚠ 顺带修的一个真实泄漏：`GET /api/agent-runs` 原来**完全没有 WHERE 子句**，
--   任何登录用户都能读到所有租户的技能运行记录，`output` 里带着报价毛利和
--   客户上下文。已经在该路由上加 tenant_id 过滤；这里的 RLS 是第二道。
--
-- 回滚：sandbox/sql/rollback/047_down.sql

BEGIN;

ALTER TABLE petinos.agent_runs
  ADD COLUMN IF NOT EXISTS tenant_id text,
  ADD COLUMN IF NOT EXISTS user_id text,
  ADD COLUMN IF NOT EXISTS department_id bigint;

UPDATE petinos.agent_runs SET tenant_id = 'tenant-demo' WHERE tenant_id IS NULL;

ALTER TABLE petinos.agent_runs ALTER COLUMN tenant_id SET NOT NULL;

-- 列表页固定按租户 + 时间倒序取 20 条。
CREATE INDEX IF NOT EXISTS agent_runs_tenant_created_idx
  ON petinos.agent_runs (tenant_id, created_at DESC);

-- 与 046 同口径：未设上下文放行、设了严格。agent_runs 在 046 里没有 tenant_id，
-- 所以当时被跳过 —— 这张表第一次具备被隔离的条件就是现在。
ALTER TABLE petinos.agent_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON petinos.agent_runs;
CREATE POLICY tenant_isolation ON petinos.agent_runs FOR ALL
  USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
  WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());

-- ------------------------------------------------------------------ 自检 ---

DO $$
DECLARE n_cols int; n_idx int; has_rls boolean; has_policy boolean;
BEGIN
  SELECT count(*) INTO n_cols
    FROM information_schema.columns
   WHERE table_schema = 'petinos' AND table_name = 'agent_runs'
     AND column_name IN ('tenant_id', 'user_id', 'department_id');
  IF n_cols <> 3 THEN
    RAISE EXCEPTION 'agent_runs 归属列不全：% / 3', n_cols;
  END IF;

  SELECT count(*) INTO n_idx
    FROM pg_indexes
   WHERE schemaname = 'petinos' AND indexname = 'agent_runs_tenant_created_idx';
  IF n_idx <> 1 THEN
    RAISE EXCEPTION '缺 agent_runs_tenant_created_idx';
  END IF;

  SELECT c.relrowsecurity INTO has_rls
    FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE s.nspname = 'petinos' AND c.relname = 'agent_runs';
  IF NOT coalesce(has_rls, false) THEN
    RAISE EXCEPTION 'agent_runs 没开 RLS';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'petinos' AND tablename = 'agent_runs'
       AND policyname = 'tenant_isolation'
       AND coalesce(qual, '') LIKE '%current_tenant%'
  ) INTO has_policy;
  IF NOT has_policy THEN
    RAISE EXCEPTION 'agent_runs 缺 tenant_isolation 策略（或策略未引用 current_tenant）';
  END IF;

  RAISE NOTICE 'agent_runs：归属三列 + 索引 + RLS 策略就绪';
END $$;

COMMIT;
