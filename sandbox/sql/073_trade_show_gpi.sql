-- 073：展会接入 GPI（卡片 / 时间 / 名称 / 参展商数 / 报告）
--
-- 060 建 trade_shows 时就把 source='gpi' 留好了，注释也写着「等 GPI 同步通道
-- 打通，source='gpi' 的展会会自动出现在这里」。这条通道就是本迁移 + 同步脚本 +
-- GPI 侧 /wp-json/gpi/v1/trade-shows 端点。
--
-- 为什么要加列而不是硬塞进现有字段：
--   · exhibitor_count —— 参展商数量是 GPI 侧最硬的指标（term count，29~2672 家），
--     原来的表里完全没地方放。注意它是**数量**，不是名单；名单仍走 GPI 页面，
--     与 060 的「参展商不复制到本表」保持一致。
--   · archive_url / gpi_term_id / gpi_event_id —— 回链与幂等键。没有 gpi_term_id
--     就只能靠 id 字符串拼，改名或改 slug 就会插重。
--   · synced_at —— 上次同步时间。展会数据会改期、改场馆，界面上要能看出
--     「这条是什么时候从 GPI 拿的」，不然改期了还以为是本地写死的。
--
-- 报告单独一张表，不塞 jsonb：
--   报告要能单独检索（按年份、按展系列）、单独失效，也要能指明它是**哪一届**的
--   （GPI 会把 2026 的实地报告挂在 2027 那场展会下，卡上必须写清 edition）。
--   塞进 trade_shows.notes 或 jsonb 之后，这些查询都得在应用层重写一遍。
--
-- id 约定：GPI 来的展会 id = 'gpi:' || slug。这样和本地手工建的（'ts-...'）
-- 天然分开，也不会因为 GPI 改了 term_id 而打架。

BEGIN;

ALTER TABLE petinos.trade_shows
  ADD COLUMN IF NOT EXISTS exhibitor_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS archive_url     text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gpi_term_id     bigint,
  ADD COLUMN IF NOT EXISTS gpi_event_id    bigint,
  ADD COLUMN IF NOT EXISTS synced_at       timestamptz;

/* 同一租户下，一个 GPI 展会 term 只能对应一行。同步靠它做 upsert，
   否则每跑一次就多一行，参展商数还会分叉。 */
CREATE UNIQUE INDEX IF NOT EXISTS trade_shows_gpi_term_uniq
  ON petinos.trade_shows (tenant_id, gpi_term_id)
  WHERE gpi_term_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS petinos.trade_show_reports (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',
  show_id      text NOT NULL REFERENCES petinos.trade_shows(id) ON DELETE CASCADE,
  gpi_post_id  bigint,
  title        text NOT NULL,
  url          text NOT NULL DEFAULT '',
  excerpt      text NOT NULL DEFAULT '',
  /* 这一篇讲的是哪一届（从标题里的年份取）。挂在 2027 的展会下但讲 2026，
     界面必须能分辨，否则等于骗人。 */
  edition      text NOT NULL DEFAULT '',
  /* term = 报告自己打了这个展会；series = 按展会系列跨届匹配 */
  match_kind   text NOT NULL DEFAULT '',
  published_at date,
  synced_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trade_show_reports_show_idx
  ON petinos.trade_show_reports (tenant_id, show_id, published_at DESC NULLS LAST);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trade_show_reports_match_check') THEN
    ALTER TABLE petinos.trade_show_reports
      ADD CONSTRAINT trade_show_reports_match_check
      CHECK (match_kind IN ('', 'term', 'series'));
  END IF;
END $$;

ALTER TABLE petinos.trade_show_reports ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation'
                   AND polrelid = 'petinos.trade_show_reports'::regclass) THEN
    CREATE POLICY tenant_isolation ON petinos.trade_show_reports FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.trade_show_reports TO petinos_app;

COMMENT ON COLUMN petinos.trade_shows.exhibitor_count IS 'GPI 侧参展商数量（term count）；只是数量，名单在 GPI 展会页';
COMMENT ON COLUMN petinos.trade_shows.gpi_term_id     IS 'GPI gpi_trade_show term id；同步的幂等键';
COMMENT ON COLUMN petinos.trade_shows.synced_at       IS '上次从 GPI 同步的时间';
COMMENT ON COLUMN petinos.trade_show_reports.edition  IS '报告讲的是哪一届（年份），可与所属展会的年份不同';

COMMIT;
