CREATE TABLE IF NOT EXISTS petinos.quote_shares (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  quote_id    text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  viewed_at   timestamptz,
  accepted_at timestamptz,
  status      text NOT NULL DEFAULT 'active',
  customer_name text NOT NULL DEFAULT '',
  customer_note text NOT NULL DEFAULT '',
  customer_po text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS quote_shares_quote_idx ON petinos.quote_shares(quote_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.quote_shares TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_shares_id_seq TO petinos_app;
