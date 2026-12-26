-- 012: 98k 企业库 + 行业情报站
CREATE TABLE petinos.gpi_master (
  id                 text PRIMARY KEY,
  name               text NOT NULL,
  name_en            text,
  name_local         text,
  country            text,
  country_code       char(2),
  region             text,
  province           text,
  city               text,
  address            text,
  website            text,
  domain             text,
  business_type      text,
  business_type_label text,
  categories         text,
  description        text,
  founded_year       int,
  employee_count     text,
  annual_revenue     text,
  source_count       int DEFAULT 1,
  source_files       text,
  source_priority    numeric(4,3),
  confidence         numeric(4,3),
  quality_flags      text,
  has_email          boolean DEFAULT false,
  has_phone          boolean DEFAULT false,
  search_text        text NOT NULL DEFAULT '',
  imported_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gpi_master_search_idx ON petinos.gpi_master USING gin (to_tsvector('simple', search_text));
CREATE INDEX gpi_master_country_idx ON petinos.gpi_master(country_code);
CREATE INDEX gpi_master_type_idx ON petinos.gpi_master(business_type);
CREATE INDEX gpi_master_confidence_idx ON petinos.gpi_master(confidence DESC);

CREATE TABLE petinos.gpi_contacts (
  id            bigserial PRIMARY KEY,
  company_id    text NOT NULL REFERENCES petinos.gpi_master(id) ON DELETE CASCADE,
  contact_name  text,
  contact_title text,
  email         text,
  phone         text,
  source_file   text,
  source_row    int
);
CREATE INDEX gpi_contacts_company_idx ON petinos.gpi_contacts(company_id);

CREATE TABLE petinos.intel_sources (
  id                    bigserial PRIMARY KEY,
  name                  text NOT NULL,
  url                   text NOT NULL UNIQUE,
  source_type           text NOT NULL CHECK (source_type IN ('news','company_site','investment','market','association','event','other')),
  company_id            text REFERENCES petinos.gpi_master(id) ON DELETE SET NULL,
  country               text,
  language              text DEFAULT 'en',
  tier                  int NOT NULL DEFAULT 3,
  active                boolean NOT NULL DEFAULT false,
  fetch_interval_minutes int NOT NULL DEFAULT 720,
  last_fetched_at       timestamptz,
  last_status           text,
  etag                  text,
  last_modified         text,
  last_error            text,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intel_sources_active_idx ON petinos.intel_sources(active);
CREATE INDEX intel_sources_company_idx ON petinos.intel_sources(company_id);

CREATE TABLE petinos.intel_items (
  id            bigserial PRIMARY KEY,
  source_id     bigint NOT NULL REFERENCES petinos.intel_sources(id) ON DELETE CASCADE,
  title         text NOT NULL,
  url           text,
  canonical_url text,
  published_at  timestamptz,
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  summary       text,
  content       text,
  category      text,
  importance    int NOT NULL DEFAULT 30,
  language      text,
  content_hash  text UNIQUE NOT NULL,
  is_sample     boolean NOT NULL DEFAULT false
);
CREATE INDEX intel_items_pub_idx ON petinos.intel_items(published_at DESC NULLS LAST);
CREATE INDEX intel_items_cat_idx ON petinos.intel_items(category);
CREATE INDEX intel_items_source_idx ON petinos.intel_items(source_id);

CREATE TABLE petinos.intel_item_companies (
  item_id    bigint NOT NULL REFERENCES petinos.intel_items(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES petinos.gpi_master(id) ON DELETE CASCADE,
  confidence numeric(3,2) DEFAULT 1.0,
  PRIMARY KEY (item_id, company_id)
);

CREATE TABLE petinos.intel_runs (
  id          bigserial PRIMARY KEY,
  source_id   bigint REFERENCES petinos.intel_sources(id) ON DELETE SET NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL DEFAULT 'running',
  fetched     int DEFAULT 0,
  new_items   int DEFAULT 0,
  error       text
);

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.gpi_master TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.gpi_contacts TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.intel_sources TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.intel_items TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.intel_item_companies TO petinos_app;
GRANT SELECT, INSERT, UPDATE ON petinos.intel_runs TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.gpi_contacts_id_seq TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.intel_sources_id_seq TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.intel_items_id_seq TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.intel_runs_id_seq TO petinos_app;
