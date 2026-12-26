CREATE TABLE IF NOT EXISTS petinos.geo_projects (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  name        text NOT NULL,
  domain      text NOT NULL,
  brand       text NOT NULL,
  aliases     text[] NOT NULL DEFAULT '{}',
  keywords    text[] NOT NULL DEFAULT '{}',
  competitors text[] NOT NULL DEFAULT '{}',
  market      text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.geo_provider_keys (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  provider    text NOT NULL,
  model       text NOT NULL DEFAULT '',
  base_url    text NOT NULL DEFAULT '',
  encrypted_key text NOT NULL DEFAULT '',
  enabled     boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider)
);
CREATE TABLE IF NOT EXISTS petinos.geo_runs (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  project_id  bigint NOT NULL REFERENCES petinos.geo_projects(id) ON DELETE CASCADE,
  provider    text NOT NULL,
  model       text NOT NULL DEFAULT '',
  keyword     text NOT NULL,
  prompt      text NOT NULL,
  answer      text NOT NULL DEFAULT '',
  brand_mentioned boolean NOT NULL DEFAULT false,
  domain_cited boolean NOT NULL DEFAULT false,
  citation_count int NOT NULL DEFAULT 0,
  recommendation_rank int,
  competitors_mentioned text[] NOT NULL DEFAULT '{}',
  raw         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS geo_runs_project_idx ON petinos.geo_runs(project_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.geo_projects, petinos.geo_provider_keys, petinos.geo_runs TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.geo_projects_id_seq, petinos.geo_provider_keys_id_seq, petinos.geo_runs_id_seq TO petinos_app;

INSERT INTO petinos.geo_projects (tenant_id,name,domain,brand,aliases,keywords,competitors,market)
VALUES ('tenant-demo','Global Pet Index','example.com','GPI','{GlobalPetIndex,Global Pet Index}','{"pet suppliers","pet product manufacturers","pet brands"}','{Petfood Industry,APPA}','US')
ON CONFLICT DO NOTHING;
