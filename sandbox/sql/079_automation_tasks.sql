-- 079 · 自动化任务 / 开发信目标 / 任务实体 / 邮件双语与归档
--
-- 这一批解决四件事，四件事必须一起做，缺一条链路就断：
--   1. 每天自动从企业库（gpi_index，98,295 家）里挑 N 家写开发信
--   2. 邮件详情要能中英对照看（原文永不覆盖）
--   3. 回信要能"基于客户原文 + AI 润色"
--   4. 邮件要能归档到客户档案，并能挂到一个**任务**上
--
-- 为什么"每天一次"必须写进数据库约束而不是 if 判断：
--   定时器跑在进程里，进程重启、手动点「立即运行」、多实例部署都会重复触发。
--   代码里的 `if (lastRunDay === today) return` 只在单进程单次启动内有效。
--   所以 automation_runs 上有 (tenant_id, job_id, day) 的部分唯一索引 ——
--   同一天同一任务最多一条 running/done，抢跑的那一次直接被库拒掉。
--
-- 为什么开发信目标要单独一张表（prospect_targets）：
--   "挑 10 家"如果只记在草稿里，第二天再跑就不知道昨天联系过谁，
--   结果是同一家连锁店每周收到一封"初次接触"的开发信 —— 这是最伤信誉的错。
--   所以 (tenant_id, gpi_id) 唯一：一家企业一辈子只被开发一次，除非人工解除。
--
-- 为什么双语存两列而不是运行时翻译：
--   翻译要调模型（有成本、有延迟、有失败）。每打开一次邮件就重翻一次，
--   既烧钱又不稳定（同一封信两次译出不同措辞，用户会以为数据在变）。
--   译文落库 + 记 translated_at / 模型名，界面加「机器翻译」标记；
--   原文列一个字都不动，出争议时永远以原文为准。

BEGIN;

/* ══ 1. 自动化任务 ══════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS petinos.automation_jobs (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  kind        text NOT NULL,
  name        text NOT NULL,
  enabled     boolean NOT NULL DEFAULT true,
  /* 每天几点跑（本地时刻）。用 time 而不是 cron 表达式：这一批只有"每天一次"
     这一种需求，而 cron 能表达的复杂度会诱导人写出"每 5 分钟一次"，
     然后一天给 200 家公司发开发信。 */
  run_at      time NOT NULL DEFAULT '09:00',
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_run_at timestamptz,
  last_status text,
  last_error  text NOT NULL DEFAULT '',
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT automation_jobs_kind_chk CHECK (kind IN ('daily_prospecting', 'followup_scan')),
  CONSTRAINT automation_jobs_name_chk CHECK (length(btrim(name)) > 0),
  CONSTRAINT automation_jobs_status_chk CHECK (last_status IS NULL OR last_status IN ('running', 'done', 'failed', 'skipped'))
);
CREATE INDEX IF NOT EXISTS automation_jobs_due_idx ON petinos.automation_jobs (tenant_id, enabled, run_at);

CREATE TABLE IF NOT EXISTS petinos.automation_runs (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  job_id      text NOT NULL REFERENCES petinos.automation_jobs(id) ON DELETE CASCADE,
  day         date NOT NULL,
  status      text NOT NULL DEFAULT 'running',
  trigger     text NOT NULL DEFAULT 'schedule',   -- schedule 定时 / manual 手动点
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  summary     jsonb NOT NULL DEFAULT '{}'::jsonb,
  error       text NOT NULL DEFAULT '',
  CONSTRAINT automation_runs_status_chk CHECK (status IN ('running', 'done', 'failed', 'skipped')),
  /* 失败必须留下原因，否则"为什么今天没跑出东西"只能靠猜。 */
  CONSTRAINT automation_runs_failed_chk CHECK (status <> 'failed' OR length(btrim(error)) > 0),
  /* 完成必须有结束时间：跑完不写时间，"卡住"和"跑完"在库里长得一样。 */
  CONSTRAINT automation_runs_done_chk CHECK (status <> 'done' OR finished_at IS NOT NULL)
);
/* 一天一次的地基。trigger 不参与：手动点也要受这一天一次约束，
   否则紧急点两下就发了两批。要补跑就等第二天，或人工解除当天的 run。 */
CREATE UNIQUE INDEX IF NOT EXISTS automation_runs_once_per_day
  ON petinos.automation_runs (tenant_id, job_id, day)
  WHERE status IN ('running', 'done');
CREATE INDEX IF NOT EXISTS automation_runs_recent_idx ON petinos.automation_runs (tenant_id, started_at DESC);

/* ══ 2. 开发信目标（去重的落脚点） ══════════════════════════════════ */
CREATE TABLE IF NOT EXISTS petinos.prospect_targets (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',
  job_id       text REFERENCES petinos.automation_jobs(id) ON DELETE SET NULL,
  run_id       text REFERENCES petinos.automation_runs(id) ON DELETE SET NULL,
  /* 企业库主键（petinos.gpi_index.id，形如 PC-000A0863F6） */
  gpi_id       text NOT NULL,
  company_name text NOT NULL DEFAULT '',
  country      text NOT NULL DEFAULT '',
  city         text NOT NULL DEFAULT '',
  email        text NOT NULL DEFAULT '',
  score        numeric(5,2) NOT NULL DEFAULT 0,
  /* 凭什么挑中它。没有理由的分数，用户第三天就不看了。 */
  reasons      jsonb NOT NULL DEFAULT '[]'::jsonb,
  product_skus jsonb NOT NULL DEFAULT '[]'::jsonb,
  draft_id     text,
  status       text NOT NULL DEFAULT 'selected',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prospect_targets_status_chk CHECK (status IN ('selected', 'drafted', 'approved', 'sent', 'replied', 'skipped', 'archived')),
  CONSTRAINT prospect_targets_email_chk CHECK (email = '' OR position('@' in email) > 0)
);
/* 一家企业只开发一次。要重发得人工删掉这一行 —— 让"再发一次"成为一个
   需要动手的决定，而不是定时器自己决定。 */
CREATE UNIQUE INDEX IF NOT EXISTS prospect_targets_once
  ON petinos.prospect_targets (tenant_id, gpi_id);
CREATE INDEX IF NOT EXISTS prospect_targets_run_idx ON petinos.prospect_targets (tenant_id, run_id);
CREATE INDEX IF NOT EXISTS prospect_targets_status_idx ON petinos.prospect_targets (tenant_id, status);

/* ══ 3. 任务（独立实体，可挂邮件/客户/单据） ══════════════════════════ */
CREATE TABLE IF NOT EXISTS petinos.tasks (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL DEFAULT 'tenant-demo',
  title         text NOT NULL,
  detail        text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'open',
  priority      text NOT NULL DEFAULT 'normal',
  due_date      date,
  owner_user_id text,
  owner_name    text NOT NULL DEFAULT '',
  company_id    text,
  source        text NOT NULL DEFAULT 'manual',
  job_id        text REFERENCES petinos.automation_jobs(id) ON DELETE SET NULL,
  run_id        text REFERENCES petinos.automation_runs(id) ON DELETE SET NULL,
  closed_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tasks_status_chk CHECK (status IN ('open', 'doing', 'done', 'cancelled')),
  CONSTRAINT tasks_priority_chk CHECK (priority IN ('low', 'normal', 'high')),
  CONSTRAINT tasks_title_chk CHECK (length(btrim(title)) > 0),
  /* 关闭必须写时间。否则"这单到底什么时候结的"只能翻 events 猜。 */
  CONSTRAINT tasks_closed_chk CHECK (status NOT IN ('done', 'cancelled') OR closed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS tasks_open_idx ON petinos.tasks (tenant_id, status, due_date);
CREATE INDEX IF NOT EXISTS tasks_company_idx ON petinos.tasks (tenant_id, company_id);

CREATE TABLE IF NOT EXISTS petinos.task_links (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  task_id     text NOT NULL REFERENCES petinos.tasks(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT task_links_entity_chk CHECK (entity_type IN ('inbox', 'draft', 'quote', 'order', 'account', 'document', 'opportunity', 'prospect'))
);
/* 同一封邮件挂到同一个任务上两次没有意义，唯一约束顺手挡掉重复点击。 */
CREATE UNIQUE INDEX IF NOT EXISTS task_links_once
  ON petinos.task_links (tenant_id, task_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS task_links_entity_idx ON petinos.task_links (tenant_id, entity_type, entity_id);

/* ══ 4. 双语对照与归档 ══════════════════════════════════════════════
 * 原文列（subject / body_text）一个字都不改；译文另开列。
 * 这样"客户到底写了什么"永远有据可查，也便于以后换模型重译。 */
ALTER TABLE petinos.inbox_messages
  ADD COLUMN IF NOT EXISTS subject_zh      text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS body_text_zh    text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS translated_at   timestamptz,
  ADD COLUMN IF NOT EXISTS translation_model text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS archived_at     timestamptz;

/* 归档必须带时间：status='archived' 但 archived_at 为空，说明有人绕过接口写库，
   这种行在"归档了多久没回访"的报表里会变成负数天数。 */
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_archived_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_archived_chk
      CHECK (status <> 'archived' OR archived_at IS NOT NULL);
  END IF;
END $$;

/* 去信草稿也要能对照：开发信是英文写的，业务员要看得懂才敢确认。 */
ALTER TABLE petinos.email_drafts
  ADD COLUMN IF NOT EXISTS subject_zh   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS body_text_zh text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS translated_at timestamptz,
  ADD COLUMN IF NOT EXISTS translation_model text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS task_id      text;

/* 开发信（outreach）是一种新的去信类型：不是回信、不是催款、不是报价。 */
ALTER TABLE petinos.email_drafts DROP CONSTRAINT IF EXISTS email_drafts_kind_chk;
ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_kind_chk CHECK (
  kind IN ('reply', 'follow_up', 'quote_send', 'order_update', 'reminder', 'outreach')
);

/* ══ 5. 租户隔离 + 应用角色授权 ═════════════════════════════════════
 * 与 074 的口径一致：策略是**严格相等**，不留 `current_tenant() IS NULL` 的后门。
 * 代价是自动化调度器必须显式带上租户上下文（服务端走 withTenant()），
 * 这是对的 —— "漏设上下文"应该表现为什么也看不见，而不是看见所有人。 */
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_jobs', 'automation_runs', 'prospect_targets', 'tasks', 'task_links'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'petinos' AND c.relname = t AND c.relkind = 'r') THEN
      EXECUTE format('ALTER TABLE petinos.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON petinos.%I', t);
      EXECUTE format($f$
        CREATE POLICY tenant_isolation ON petinos.%I
          FOR ALL
          USING (tenant_id = petinos.current_tenant())
          WITH CHECK (tenant_id = petinos.current_tenant())
      $f$, t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.%I TO petinos_app', t);
    END IF;
  END LOOP;
END $$;

/* ══ 6. 调度器的跨租户引导 ══════════════════════════════════════════
 * fail-closed 之后，进程里那个"没有任何上下文"的连接是一行都读不到的 ——
 * 于是定时器根本不知道"有哪些租户配了任务"。这里给一个只回答租户 id 的
 * SECURITY DEFINER 函数：返回的是 j.tenant_id，不含任何业务字段。
 * 这与 074 里 auth_session / auth_share 的定位一致：跨租户读口子必须
 * 入参不可枚举、返回最小字段、且只服务于"先知道租户"这一步。
 */
CREATE OR REPLACE FUNCTION petinos.automation_tenants()
RETURNS TABLE (tenant_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = petinos, pg_temp
AS $$
  SELECT DISTINCT j.tenant_id FROM petinos.automation_jobs j WHERE j.enabled;
$$;
REVOKE ALL ON FUNCTION petinos.automation_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.automation_tenants() TO petinos_app;

COMMENT ON TABLE petinos.automation_jobs IS '自动化任务定义：每天几点、对谁做什么；参数放 params，执行记录在 automation_runs';
COMMENT ON TABLE petinos.automation_runs IS '每次执行的落地记录；(tenant, job, day) 部分唯一 → 同一天最多跑一次，手动点也不例外';
COMMENT ON TABLE petinos.prospect_targets IS '开发信目标：(tenant, gpi_id) 唯一 → 一家企业只开发一次，重复触达要人工解除';
COMMENT ON COLUMN petinos.prospect_targets.reasons IS '凭什么挑中这家（品类匹配/认证/规模/邮箱质量），界面上逐条显示';
COMMENT ON TABLE petinos.tasks IS '任务：可手工建，也可由自动化批次生成；关联对象放 task_links';
COMMENT ON TABLE petinos.task_links IS '任务与业务对象的多对多关联（邮件/草稿/报价/订单/客户/单据/商机）';
COMMENT ON COLUMN petinos.inbox_messages.body_text_zh IS '机器译文，仅用于阅读；原文 body_text 永不覆盖';
COMMENT ON COLUMN petinos.email_drafts.body_text_zh IS '去信的中文对照，供业务员确认前阅读';

COMMIT;
