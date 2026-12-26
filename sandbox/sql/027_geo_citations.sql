ALTER TABLE petinos.geo_runs ADD COLUMN IF NOT EXISTS citations text[] NOT NULL DEFAULT '{}';
