/* 086 · 自动化任务多一种 kind：agent_goal（让智能体按日程自己跑）
 *
 * ── 为什么这一步必须动约束 ─────────────────────────────────────────
 * 服务端已经认了 agent_goal（AUTOMATION_KINDS 白名单、参数校验、执行分支都写了），
 * 但库里 automation_jobs_kind_chk 只允许 daily_prospecting / followup_scan。
 * 于是接口报 500 —— 而且是在 INSERT 那一刻才炸，前端看到的是"建不出来"，
 * 后端日志里是一句 check constraint 违例。
 *
 * 这正是"枚举写两处必然漂移"的老毛病：代码一份、约束一份。约束不能省
 * （它挡的是脏 kind 进入调度器），所以每加一种 kind 就得同步放行一次。
 *
 * ── 为什么不用 DROP + ADD 的默认写法 ───────────────────────────────
 * 迁移每次启动都会全量重跑。无脑 DROP 再 ADD 也能过，但如果未来有人把
 * 这段抄到别的表上、或给约束换名字，IF EXISTS / IF NOT EXISTS 守卫能保证
 * 重复执行不出错。这里用"已存在就先删再建"，并让定义收敛到同一个表达式。
 */

BEGIN;

ALTER TABLE petinos.automation_jobs DROP CONSTRAINT IF EXISTS automation_jobs_kind_chk;
ALTER TABLE petinos.automation_jobs ADD CONSTRAINT automation_jobs_kind_chk
  CHECK (kind = ANY (ARRAY['daily_prospecting'::text, 'followup_scan'::text, 'agent_goal'::text]));

/* 自检：三种 kind 都必须被接受，且脏 kind 仍要被拒。
   只验"能插进去"不够 —— 把 CHECK 整个删掉也能插进去。 */
DO $$
DECLARE ok_n int;
BEGIN
  SELECT count(*) INTO ok_n FROM pg_constraint
   WHERE conrelid='petinos.automation_jobs'::regclass AND conname='automation_jobs_kind_chk'
     AND pg_get_constraintdef(oid) LIKE '%agent_goal%';
  IF ok_n <> 1 THEN RAISE EXCEPTION '086 自检失败：kind 约束没放行 agent_goal'; END IF;

  BEGIN
    INSERT INTO petinos.automation_jobs (id, tenant_id, kind, name, run_at, params, created_by)
    VALUES ('job-mig086-probe', 'tenant-mig086-probe', 'not_a_kind', 'probe', '09:00', '{}'::jsonb, 'migration-086');
    RAISE EXCEPTION '086 自检失败：脏 kind 竟然能插进去（约束等于没有）';
  EXCEPTION WHEN check_violation THEN
    NULL;   -- 预期：被约束挡下
  END;

  RAISE NOTICE '086 OK：automation_jobs 接受 agent_goal，脏 kind 仍被拒';
END $$;

COMMIT;
