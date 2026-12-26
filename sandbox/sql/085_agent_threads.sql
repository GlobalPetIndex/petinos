/* 085 · 智能体会话：把"一句话跑一次"变成能接话的对话
 *
 * ── 为什么非要落库，不能只放在浏览器里 ──────────────────────────────
 * 只要目标能拆成两步以上，人就会说第二句："再给第二家也建一封"、
 * "这家太远了，换一家"。这两句话的前提是**它记得上一轮查到了什么**。
 * 如果历史只存在浏览器变量里，刷新即失忆；而如果每次都让用户把上下文重打一遍，
 * 那它就不是助手，是一个需要人给它写提示词的命令行工具。
 *
 * 存量上下文还有一个看不见的用处：多步循环里模型会反复"忘了自己查过什么"，
 * 于是同一个 company_search 调三次。历史在库里，才能做重复调用检测（见 server
 * 的 agentDupKey）—— 那件事没有持久历史就只能在一个 run 内做。
 *
 * ── 为什么消息和线程分开存 ───────────────────────────────────────────
 * 一条消息一行、seq 递增。要"只取最近 N 条"就是 ORDER BY seq DESC LIMIT N，
 * 不需要解析 JSON 数组；要审计"它某一步为什么这么答"，直接按 run_id 过滤。
 * tool_calls 单独存 jsonb，回填给模型时才能原样拼回 OpenAI 的 assistant 消息
 * —— 少了 tool_calls，模型会以为自己从没调过工具，把同一件事再做一遍。
 *
 * ── 为什么 tenant_id 冗余在消息表上 ──────────────────────────────────
 * RLS 是 fail-closed 的（策略里没有 IS NULL 后门）。消息表若只能靠 JOIN 线程表
 * 才能判断租户，策略就得写成子查询，行级检查变成每行一次 JOIN。冗余一列，
 * 策略退化成 tenant_id = current_tenant()，索引也能直接用。
 */

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.agent_threads (
  id           text        PRIMARY KEY,
  tenant_id    text        NOT NULL,
  title        text        NOT NULL DEFAULT '',
  created_by   text        NOT NULL DEFAULT '',
  turns        integer     NOT NULL DEFAULT 0,   -- 用户说了几句（不是消息条数）
  last_run_id  text        NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS petinos.agent_thread_msgs (
  id           bigserial   PRIMARY KEY,
  thread_id    text        NOT NULL REFERENCES petinos.agent_threads(id) ON DELETE CASCADE,
  tenant_id    text        NOT NULL,
  seq          integer     NOT NULL,
  role         text        NOT NULL,
  content      text        NOT NULL DEFAULT '',
  tool_calls   jsonb,                             -- assistant 那一步提议的调用（回填用）
  tool_call_id text        NOT NULL DEFAULT '',   -- role=tool 时对应的调用
  tool_name    text        NOT NULL DEFAULT '',
  run_id       text        NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_thread_msgs_role_chk CHECK (role IN ('user','assistant','tool')),
  CONSTRAINT agent_thread_msgs_seq_uk UNIQUE (thread_id, seq)
);

CREATE INDEX IF NOT EXISTS agent_threads_recent_idx
  ON petinos.agent_threads (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS agent_thread_msgs_thread_idx
  ON petinos.agent_thread_msgs (thread_id, seq);

ALTER TABLE petinos.agent_threads     ENABLE ROW LEVEL SECURITY;
ALTER TABLE petinos.agent_thread_msgs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname='petinos' AND tablename='agent_threads'
                    AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON petinos.agent_threads
      FOR ALL USING (tenant_id = petinos.current_tenant())
      WITH CHECK (tenant_id = petinos.current_tenant());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname='petinos' AND tablename='agent_thread_msgs'
                    AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON petinos.agent_thread_msgs
      FOR ALL USING (tenant_id = petinos.current_tenant())
      WITH CHECK (tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.agent_threads     TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.agent_thread_msgs TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.agent_thread_msgs_id_seq TO petinos_app;

/* 自检：两张表都要有 fail-closed 策略，且不能带 IS NULL 后门 ——
   会话里装的是客户名、邮箱、报价上下文，跨租户可见等于串号。 */
DO $$
DECLARE n int; bad int;
BEGIN
  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname='petinos' AND tablename IN ('agent_threads','agent_thread_msgs');
  IF n < 2 THEN RAISE EXCEPTION '085 自检失败：只建到 % 条策略', n; END IF;

  SELECT count(*) INTO bad FROM pg_policies
   WHERE schemaname='petinos' AND tablename IN ('agent_threads','agent_thread_msgs')
     AND (coalesce(qual,'') LIKE '%IS NULL%' OR coalesce(with_check,'') LIKE '%IS NULL%');
  IF bad > 0 THEN RAISE EXCEPTION '085 自检失败：会话表策略带 IS NULL 后门'; END IF;

  RAISE NOTICE '085 OK：智能体会话表就绪（线程 + 消息，RLS fail-closed）';
END $$;

COMMIT;
