ALTER TABLE petinos.products ADD COLUMN IF NOT EXISTS tier_prices jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE petinos.products ADD COLUMN IF NOT EXISTS testing_requirements text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS petinos.quote_terms (
  quote_id text PRIMARY KEY REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  tenant_id text NOT NULL DEFAULT 'tenant-demo',
  payment_terms text NOT NULL DEFAULT '',
  payment_method text NOT NULL DEFAULT '',
  testing_requirements text NOT NULL DEFAULT '',
  production_lead_time int NOT NULL DEFAULT 30,
  notes text NOT NULL DEFAULT '',
  sent_at timestamptz,
  feedback text NOT NULL DEFAULT '',
  feedback_at timestamptz,
  po_no text NOT NULL DEFAULT '',
  pi_no text NOT NULL DEFAULT '',
  accepted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.quote_line_details (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'tenant-demo',
  quote_id text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  line_no int NOT NULL,
  product_id bigint,
  image_url text NOT NULL DEFAULT '',
  moq int NOT NULL DEFAULT 1,
  moa numeric(12,2) NOT NULL DEFAULT 0,
  specs text NOT NULL DEFAULT '',
  tiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  lead_time_days int NOT NULL DEFAULT 30,
  testing_requirements text NOT NULL DEFAULT '',
  UNIQUE (quote_id,line_no)
);
CREATE TABLE IF NOT EXISTS petinos.quote_documents (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'tenant-demo',
  quote_id text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  order_id text,
  doc_type text NOT NULL,
  doc_no text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft',
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.production_orders (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'tenant-demo',
  quote_id text NOT NULL REFERENCES petin_core.quotes(id),
  order_id text,
  payment_method text NOT NULL DEFAULT '',
  payment_status text NOT NULL DEFAULT 'pending',
  production_status text NOT NULL DEFAULT 'pending_payment',
  notes text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_documents_quote_idx ON petinos.quote_documents(quote_id);
CREATE INDEX IF NOT EXISTS production_orders_quote_idx ON petinos.production_orders(quote_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.quote_terms, petinos.quote_line_details, petinos.quote_documents, petinos.production_orders TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_line_details_id_seq, petinos.quote_documents_id_seq, petinos.production_orders_id_seq TO petinos_app;
