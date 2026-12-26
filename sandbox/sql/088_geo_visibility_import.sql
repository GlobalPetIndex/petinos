-- 088：官网 GEO/AI 可见度全栈迁入（路线 A 第一阶段：数据层）
--
-- 背景：路线 A 以 PetInOS 为唯一工作台内核，官网 example.com/w/（FastAPI）独有的
-- GEO/AI 可见度能力必须完整迁移。这是官网的**核心差异化资产**：
--   · gc_prompts / gc_prompt_groups ——「技能库」= GEO 监控提示词库
--     （按 brand/manufacturer/wholesale/retailer 分组，daily/manual cadence，
--      问「AI 怎么评价某品牌/品类」）
--   · gc_ai_runs / gc_visibility_scores / gc_reports / gc_answer_citations /
--     gc_answer_mentions —— AI 运行、可见度评分、报告、回答引用/提及
--   · gc_competitors —— 竞品 AI 可见度
--   · geo_prompts / geo_runs / geo_results / geo_score_snapshots /
--     visibility_checks —— GEO 提示词、评分运行、结果、快照、可见度检查
--
-- ⚠️ 表名用 gcx_ 前缀，不是 gc_/geo_：
--   PetInOS 已有 geo_projects / geo_runs / geo_provider_keys（语义完全不同——
--   那是「AI 回答引用检测」，这里是「GEO 评分快照」）。同名会让两套语义撞表，
--   迁移时按语义重命名，不按名字硬套。
--
-- 官网是单租户，PetInOS 是多租户。迁入的表都加 tenant_id（默认 tenant-demo，
-- 官网存量数据归到演示租户），开 RLS fail-closed，与 PetInOS 其它表一致。

BEGIN;

-- 1) 提示词分组 + 提示词（技能库）
CREATE TABLE IF NOT EXISTS petinos.gcx_prompt_groups (
  id          integer     PRIMARY KEY,
  tenant_id   text        NOT NULL DEFAULT 'tenant-demo',
  name        varchar(120) NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.gcx_prompts (
  id           integer      PRIMARY KEY,
  tenant_id    text         NOT NULL DEFAULT 'tenant-demo',
  slug         varchar(160) NOT NULL,
  text         text         NOT NULL,
  group_id     integer,
  surface      varchar(40),
  cadence      varchar(20),
  enabled      boolean      NOT NULL DEFAULT true,
  target_brand varchar(160),
  last_run_at  timestamptz,
  created_at   timestamptz  NOT NULL DEFAULT now()
);

-- 2) AI 运行 + 可见度评分 + 报告 + 引用/提及 + 竞品
CREATE TABLE IF NOT EXISTS petinos.gcx_ai_runs (
  id            integer     PRIMARY KEY,
  tenant_id     text        NOT NULL DEFAULT 'tenant-demo',
  prompt_id     integer,
  surface       varchar(40),
  status        varchar(20),
  raw_answer    text,
  citations_raw text,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE TABLE IF NOT EXISTS petinos.gcx_visibility_scores (
  id                 integer     PRIMARY KEY,
  tenant_id          text        NOT NULL DEFAULT 'tenant-demo',
  prompt_id          integer,
  run_id             integer,
  surface            varchar(40),
  target_brand       varchar(160),
  mention            double precision,
  position           double precision,
  citation           double precision,
  authority          double precision,
  recommendation     double precision,
  entity_accuracy    double precision,
  competitive_share  double precision,
  overall            double precision,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.gcx_reports (
  id          integer     PRIMARY KEY,
  tenant_id   text        NOT NULL DEFAULT 'tenant-demo',
  title       varchar(200),
  report_type varchar(40),
  ref_id      integer,
  payload     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.gcx_answer_citations (
  id       integer     PRIMARY KEY,
  tenant_id text       NOT NULL DEFAULT 'tenant-demo',
  run_id   integer,
  url      text,
  domain   varchar(255),
  title    text,
  position integer
);
CREATE TABLE IF NOT EXISTS petinos.gcx_answer_mentions (
  id           integer      PRIMARY KEY,
  tenant_id    text         NOT NULL DEFAULT 'tenant-demo',
  run_id       integer,
  entity_name  varchar(255),
  entity_type  varchar(40),
  is_competitor boolean     NOT NULL DEFAULT false,
  position     integer
);
CREATE TABLE IF NOT EXISTS petinos.gcx_competitors (
  id         integer      PRIMARY KEY,
  tenant_id  text         NOT NULL DEFAULT 'tenant-demo',
  name       varchar(255),
  notes      text,
  created_at timestamptz  NOT NULL DEFAULT now()
);

-- 3) GEO 提示词 + 运行 + 结果 + 快照 + 可见度检查
CREATE TABLE IF NOT EXISTS petinos.gcx_geo_prompts (
  prompt_id   text PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  prompt      text NOT NULL,
  entity_type text,
  market      text,
  bucket      text
);
CREATE TABLE IF NOT EXISTS petinos.gcx_geo_runs (
  run_id        text PRIMARY KEY,
  tenant_id     text NOT NULL DEFAULT 'tenant-demo',
  started_at    timestamptz NOT NULL DEFAULT now(),
  prompt_count  integer NOT NULL DEFAULT 0,
  platform_count integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS petinos.gcx_geo_results (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL DEFAULT 'tenant-demo',
  run_id           text,
  prompt           text,
  platform         text,
  mention          boolean,
  citation_present boolean,
  citations        jsonb NOT NULL DEFAULT '[]'::jsonb,
  entity_accurate  boolean,
  source_present   boolean,
  position         integer,
  freshness        real,
  geo_score        real
);
CREATE TABLE IF NOT EXISTS petinos.gcx_geo_score_snapshots (
  id              integer PRIMARY KEY,
  tenant_id       text NOT NULL DEFAULT 'tenant-demo',
  company_id      integer,
  overall_score   double precision,
  providers_count integer,
  mentions_count  integer,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.gcx_visibility_checks (
  id             integer     PRIMARY KEY,
  tenant_id      text        NOT NULL DEFAULT 'tenant-demo',
  company_id     integer,
  provider       varchar(40),
  prompt         text,
  raw_response   text,
  mentioned      boolean,
  citations      integer,
  platform_score double precision,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- 4) RLS fail-closed（与 PetInOS 其它表一致）
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'gcx_prompt_groups','gcx_prompts','gcx_ai_runs','gcx_visibility_scores',
    'gcx_reports','gcx_answer_citations','gcx_answer_mentions','gcx_competitors',
    'gcx_geo_prompts','gcx_geo_runs','gcx_geo_results','gcx_geo_score_snapshots',
    'gcx_visibility_checks'
  ]) LOOP
    EXECUTE format('ALTER TABLE petinos.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='petinos' AND tablename=t AND policyname='tenant_isolation') THEN
      EXECUTE format($p$
        CREATE POLICY tenant_isolation ON petinos.%I
          FOR ALL USING (tenant_id = petinos.current_tenant())
          WITH CHECK (tenant_id = petinos.current_tenant())
      $p$, t);
    END IF;
  END LOOP;
END $$;

-- 5) 权限：只给 petinos_app
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'gcx_prompt_groups','gcx_prompts','gcx_ai_runs','gcx_visibility_scores',
    'gcx_reports','gcx_answer_citations','gcx_answer_mentions','gcx_competitors',
    'gcx_geo_prompts','gcx_geo_runs','gcx_geo_results','gcx_geo_score_snapshots',
    'gcx_visibility_checks'
  ]) LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.%I TO petinos_app', t);
  END LOOP;
END $$;

-- 6) 自检：13 张表都要有 fail-closed 策略，且不带 IS NULL 后门。
DO $$
DECLARE n int; bad int; names text;
BEGIN
  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname='petinos' AND tablename LIKE 'gcx_%';
  IF n < 13 THEN RAISE EXCEPTION '088 自检失败：只建到 % 条 gcx 策略（应为 13）', n; END IF;
  SELECT count(*), string_agg(tablename, ' ') INTO bad, names FROM pg_policies
   WHERE schemaname='petinos' AND tablename LIKE 'gcx_%'
     AND (coalesce(qual,'') LIKE '%IS NULL%' OR coalesce(with_check,'') LIKE '%IS NULL%');
  IF bad > 0 THEN RAISE EXCEPTION '088 自检失败：gcx 表策略带 IS NULL 后门：%', names; END IF;
  RAISE NOTICE '088 OK：官网 GEO 全栈 13 表迁入（gcx_ 前缀 + RLS fail-closed）';
END $$;

COMMIT;
