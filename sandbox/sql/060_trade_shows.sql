-- 060：市场中心 · 展会 / Trade Show
--
-- 为什么要有这张表：
--   展会参展商名录每天都在导（第140届广交会 232 行就是一次），导进去之后
--   只是一批 accounts，没有「展」这个容器 —— 于是「这家客户是哪届展会认识的、
--   同一个展还有哪些展商」永远问不出来。
--
-- 关键取舍：参展商**不复制**到本表。
--   展商就是 petinos.accounts 里 source_batch_id = 本表 source_batch_id 的那些行。
--   建一张 trade_show_exhibitors 中间表，等于把同一条客户信息存两份，
--   改一处漏一处，是这类系统最常见的脏数据来源。
--
-- source 三档：
--   import  —— 从导入的名录登记（目前唯一真数据来源）
--   gpi     —— 由 GPI 同步写入（预留，GPI 侧有展会分类后再接）
--   manual  —— 手工建（行业动态里看到的新展，先占位）

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.trade_shows (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL DEFAULT 'tenant-demo',
  name            text NOT NULL,
  name_en         text NOT NULL DEFAULT '',
  edition         text NOT NULL DEFAULT '',
  city            text NOT NULL DEFAULT '',
  country         text NOT NULL DEFAULT '',
  country_code    character(3),
  venue           text NOT NULL DEFAULT '',
  start_date      date,
  end_date        date,
  website         text NOT NULL DEFAULT '',
  category        text NOT NULL DEFAULT '',
  source          text NOT NULL DEFAULT 'import',
  source_batch_id text,
  notes           text NOT NULL DEFAULT '',
  created_by      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trade_shows_tenant_date_idx
  ON petinos.trade_shows (tenant_id, start_date DESC NULLS LAST);
CREATE UNIQUE INDEX IF NOT EXISTS trade_shows_batch_uniq
  ON petinos.trade_shows (tenant_id, source_batch_id)
  WHERE source_batch_id IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trade_shows_source_check') THEN
    ALTER TABLE petinos.trade_shows
      ADD CONSTRAINT trade_shows_source_check CHECK (source IN ('import','gpi','manual'));
  END IF;
END $$;

ALTER TABLE petinos.trade_shows ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation'
                   AND polrelid = 'petinos.trade_shows'::regclass) THEN
    CREATE POLICY tenant_isolation ON petinos.trade_shows FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.trade_shows TO petinos_app;

COMMIT;
