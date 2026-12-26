/* 084 · 智能体审批闸门：模型可以提议写操作，但不能自己按下去
 *
 * ── 为什么一定要有这张表 ────────────────────────────────────────────
 * 一旦给模型注册了"能改数据"的工具，问题就从"它答得对不对"变成
 * "它会不会在你没看见的时候把事做了"。inbox 那条链子里已经有现成的答案：
 * 草稿必须 approved 才能发（email_drafts_sent_requires_approval 是库约束，
 * 不是代码里的 if）。同一个原则要抬到工具层：
 *
 *     读类工具（查企业库、查报价、查抑制名单）—— 直接执行，没有副作用；
 *     写类工具（建任务、建开发信草稿、改状态）—— 落这张表，等人点；
 *     外发类（发信）—— 一律走已有草稿确认，不在这里开口子。
 *
 * 为什么不是"写类工具也直接执行、事后看日志"：
 *   日志能告诉你它做了什么，不能阻止它做。而智能体的失误是**成批**的
 *   —— 一次循环里连写 10 家客户，等你在日志里发现时已经写完了。
 *
 * ── 为什么结果也存回来（result / error）───────────────────────────
 *   审批通过后由服务端代执行，执行结果必须能被"那个提出申请的模型回合"之外
 *   的人看到：谁批的、执行成功没有、返回了什么。只存 args 不存 result，
 *   出了问题只能靠再查一遍业务表反推。
 */

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.agent_approvals (
  id          text        PRIMARY KEY,
  tenant_id   text        NOT NULL,
  run_id      text        NOT NULL DEFAULT '',
  tool        text        NOT NULL,
  args        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  summary     text        NOT NULL DEFAULT '',   -- 一句话人话：「给 X 建任务：跟进报价」
  risk        text        NOT NULL DEFAULT 'write',
  status      text        NOT NULL DEFAULT 'pending',
  result      jsonb,
  error       text        NOT NULL DEFAULT '',
  created_by  text        NOT NULL DEFAULT '',
  decided_by  text        NOT NULL DEFAULT '',
  decided_at  timestamptz,
  executed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_approvals_status_chk
    CHECK (status IN ('pending','approved','rejected','executed','failed')),
  CONSTRAINT agent_approvals_risk_chk
    CHECK (risk IN ('write','send')),
  /* 批准/拒绝必须有决定人 —— 「谁批的」不能是空字符串。
     待审状态则不能有决定人，否则就是绕过闸门直接写了个 approved。 */
  CONSTRAINT agent_approvals_decided_chk
    CHECK ((status = 'pending' AND decided_by = '' AND decided_at IS NULL)
        OR (status <> 'pending' AND decided_by <> '' AND decided_at IS NOT NULL)),
  CONSTRAINT agent_approvals_error_chk
    CHECK (status <> 'failed' OR error <> '')
);

CREATE INDEX IF NOT EXISTS agent_approvals_pending_idx
  ON petinos.agent_approvals (tenant_id, status, created_at DESC)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS agent_approvals_run_idx
  ON petinos.agent_approvals (tenant_id, run_id);

ALTER TABLE petinos.agent_approvals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname='petinos' AND tablename='agent_approvals'
                    AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON petinos.agent_approvals
      FOR ALL
      USING (tenant_id = petinos.current_tenant())
      WITH CHECK (tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.agent_approvals TO petinos_app;

/* 把"智能体循环"登记成一个技能。
 * agent_runs.skill_id 有外键指向 skills —— 不登记，多步循环跑完的记账会
 * 直接失败（而且是在 logAgentRun 的 catch 里失败，业务看着正常、账却没了）。
 * 这正是第一次跑 agent-loop 时踩到的：工具全跑通，agent_runs 一条没有。 */
INSERT INTO petinos.skills (id, name, version, manifest, status, installed_by)
VALUES ('agent-loop', '智能体循环', '1.0.0',
        '{"kind":"agent-loop","tools":"company_search,contact_find,suppression_check,quote_find,inbox_find,task_create,outreach_draft","gate":"read=execute,write=approval"}'::jsonb,
        'enabled', 'migration-084')
ON CONFLICT (id) DO NOTHING;

/* 自检：RLS 必须是严格的（无 IS NULL 后门），否则审批列表会跨租户可见 ——
 * 那等于把别人待批的写操作摆在面前。 */
DO $$
DECLARE pol int;
BEGIN
  SELECT count(*) INTO pol FROM pg_policies
   WHERE schemaname='petinos' AND tablename='agent_approvals'
     AND (coalesce(qual,'') LIKE '%IS NULL%' OR coalesce(with_check,'') LIKE '%IS NULL%');
  IF pol > 0 THEN RAISE EXCEPTION '084 自检失败：agent_approvals 的策略带 IS NULL 后门'; END IF;
  RAISE NOTICE '084 OK：审批闸门表就绪（RLS fail-closed）';
END $$;

COMMIT;
