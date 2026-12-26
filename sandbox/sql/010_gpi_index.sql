-- 010: GPI 本地索引 + 同步运行记录（只读源 -> 本地索引）
CREATE TABLE petinos.gpi_index (
  id                text PRIMARY KEY,
  gpi_id            bigint UNIQUE NOT NULL,
  name              text NOT NULL,
  country           text NOT NULL,
  country_code      char(2) NOT NULL,
  city              text,
  business_type     text NOT NULL,
  categories        text[] NOT NULL DEFAULT '{}',
  employees         text,
  annual_revenue    text,
  verified          boolean NOT NULL DEFAULT false,
  trust_score       int,
  source_authority  text NOT NULL DEFAULT 'L1',
  source_updated_at timestamptz,
  indexed_at        timestamptz NOT NULL DEFAULT now(),
  checksum          text NOT NULL,
  is_deleted        boolean NOT NULL DEFAULT false,
  search_text       text NOT NULL DEFAULT ''
);
CREATE INDEX gpi_index_search_idx ON petinos.gpi_index USING gin (to_tsvector('simple', search_text));
CREATE INDEX gpi_index_country_idx ON petinos.gpi_index(country_code) WHERE is_deleted = false;
CREATE INDEX gpi_index_fresh_idx ON petinos.gpi_index(source_updated_at DESC);

CREATE TABLE petinos.sync_runs (
  id            bigserial PRIMARY KEY,
  entity        text NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('full','incremental')),
  status        text NOT NULL CHECK (status IN ('running','done','failed')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  source_count  int,
  upserted      int,
  skipped       int,
  soft_deleted  int,
  cursor_before text,
  cursor_after  text,
  error         text
);

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.gpi_index TO petinos_app;
GRANT SELECT, INSERT, UPDATE ON petinos.sync_runs TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.sync_runs_id_seq TO petinos_app;

INSERT INTO petinos.sync_state (entity) VALUES ('gpi_companies')
ON CONFLICT (entity) DO NOTHING;
