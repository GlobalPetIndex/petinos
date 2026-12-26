-- 001: 模拟 PetIn 核心库（真实环境由 PetIn 只读副本/只读账号替代）
CREATE SCHEMA IF NOT EXISTS petin_core;

CREATE TABLE petin_core.companies (
  id              text PRIMARY KEY,
  gpi_id          bigint UNIQUE NOT NULL,
  name            text NOT NULL,
  country         text NOT NULL,
  country_code    char(2) NOT NULL,
  city            text,
  business_type   text NOT NULL,
  categories      text[] NOT NULL DEFAULT '{}',
  employees       text,
  annual_revenue  text,
  verified        boolean NOT NULL DEFAULT false,
  trust_score     int,
  source          text NOT NULL DEFAULT 'gpi_directory',
  source_authority text NOT NULL DEFAULT 'L1',
  observed_at     timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petin_core.contacts (
  id          text PRIMARY KEY,
  company_id  text NOT NULL REFERENCES petin_core.companies(id),
  name        text NOT NULL,
  title       text,
  email       text,
  whatsapp    text,
  unlocked    boolean NOT NULL DEFAULT false,
  source      text NOT NULL DEFAULT 'gpi',
  observed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petin_core.quotes (
  id            text PRIMARY KEY,
  company_id    text NOT NULL REFERENCES petin_core.companies(id),
  incoterm      text NOT NULL,
  currency      char(3) NOT NULL,
  status        text NOT NULL,
  version       int NOT NULL DEFAULT 1,
  cost_total    numeric(14,2) NOT NULL,
  total         numeric(14,2) NOT NULL,
  margin_pct    numeric(5,2) NOT NULL,
  valid_until   date,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petin_core.quote_lines (
  id         bigserial PRIMARY KEY,
  quote_id   text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  sku        text NOT NULL,
  product    text NOT NULL,
  qty        int NOT NULL CHECK (qty > 0),
  unit_cost  numeric(10,2) NOT NULL,
  unit_price numeric(10,2) NOT NULL
);

CREATE TABLE petin_core.orders (
  id          text PRIMARY KEY,
  quote_id    text NOT NULL REFERENCES petin_core.quotes(id),
  company_id  text NOT NULL REFERENCES petin_core.companies(id),
  po_no       text NOT NULL,
  status      text NOT NULL,
  amount      numeric(14,2) NOT NULL,
  currency    char(3) NOT NULL,
  progress    int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  etd         date,
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO petin_core.companies
  (id, gpi_id, name, country, country_code, city, business_type, categories, employees, annual_revenue, verified, trust_score)
VALUES
  ('company-195285', 900001, 'Demo Buyer North', 'United States', 'US', 'Demo City', 'retailer',
   ARRAY['dog leashes','harnesses','training'], '11-50', '$5-10M', true, 82),
  ('company-170530', 900002, 'Demo Buyer West', 'United States', 'US', 'Sample Town', 'retailer',
   ARRAY['leashes','collars'], '1-10', '$1-5M', false, 71),
  ('company-176732', 900003, 'Demo Distributor Europe', 'Germany', 'DE', 'Exampleburg', 'distributor',
   ARRAY['leashes','pet accessories'], '11-50', '$5-10M', true, 76),
  ('company-202389', 900004, 'Demo Retail Lab', 'Germany', 'DE', 'Teststadt', 'retailer',
   ARRAY['harnesses','travel'], '51-200', '$10-50M', true, 80),
  ('company-159279', 900005, 'Demo Brand Studio', 'United Kingdom', 'GB', 'Exampleton', 'brand',
   ARRAY['dog harness','collars'], '11-50', '$5-10M', false, 74),
  ('company-176000', 900006, 'Demo Distribution Hub', 'Canada', 'CA', 'Sample Harbour', 'distributor',
   ARRAY['pet supplies','leashes'], '51-200', '$10-50M', true, 88);

INSERT INTO petin_core.contacts (id, company_id, name, title, email, unlocked) VALUES
  ('contact-demo-001', 'company-195285', 'Demo Buyer', 'Purchasing Manager', 'buyer@example.com', true),
  ('contact-demo-002', 'company-195285', 'Demo Owner', 'Owner', NULL, false),
  ('contact-demo-003', 'company-159279', 'Demo Category Buyer', 'Category Buyer', NULL, false);

INSERT INTO petin_core.quotes
  (id, company_id, incoterm, currency, status, version, cost_total, total, margin_pct, valid_until)
VALUES
  ('Q-2026-0148', 'company-195285', 'FOB Example Port', 'USD', 'pending_approval', 3, 14295.00, 18420.00, 22.40, CURRENT_DATE+14);

INSERT INTO petin_core.quote_lines (quote_id, sku, product, qty, unit_cost, unit_price) VALUES
  ('Q-2026-0148', 'HARNESS-001', 'Demo training harness', 2400, 2.90, 3.85),
  ('Q-2026-0148', 'LEASH-014', 'Demo reflective leash', 3600, 1.10, 1.42),
  ('Q-2026-0148', 'BOWL-009', 'Demo travel bowl', 1800, 0.70, 0.96),
  ('Q-2026-0148', 'TRAVEL-022', 'Demo travel bag', 900, 2.35, 2.60);

INSERT INTO petin_core.orders
  (id, quote_id, company_id, po_no, status, amount, currency, progress, etd)
VALUES
  ('order-0031', 'Q-2026-0148', 'company-195285', 'PO-DEMO-001', 'in_production', 18420.00, 'USD', 65, CURRENT_DATE+21);

-- 只读账号：模拟 GPI/PetIn 提供的只读副本账号
CREATE ROLE petin_ro LOGIN PASSWORD :'ro_password';
GRANT CONNECT ON DATABASE petinos TO petin_ro;
GRANT USAGE ON SCHEMA petin_core TO petin_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA petin_core TO petin_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA petin_core GRANT SELECT ON TABLES TO petin_ro;

-- 应用账号：可写 petinos 扩展表，只读 core
CREATE ROLE petinos_app LOGIN PASSWORD :'app_password';
GRANT CONNECT ON DATABASE petinos TO petinos_app;
GRANT USAGE ON SCHEMA petin_core TO petinos_app;
GRANT SELECT ON ALL TABLES IN SCHEMA petin_core TO petinos_app;
