-- 014: 合规台账（产品 / 测试要求 / 测试报告 / 验厂）
CREATE TABLE IF NOT EXISTS petinos.compliance_products (
  id            bigserial PRIMARY KEY,
  company_id    text REFERENCES petinos.gpi_master(id) ON DELETE SET NULL,
  sku           text NOT NULL,
  name          text NOT NULL,
  category      text NOT NULL,
  materials     text NOT NULL DEFAULT '',
  markets       text[] NOT NULL DEFAULT '{}',
  has_electronics boolean NOT NULL DEFAULT false,
  notes         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sku)
);

CREATE TABLE IF NOT EXISTS petinos.test_requirements (
  id          bigserial PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES petinos.compliance_products(id) ON DELETE CASCADE,
  market      text NOT NULL,
  customer    text NOT NULL DEFAULT '',
  standard    text NOT NULL,
  test_items  text NOT NULL DEFAULT '',
  sample_qty  text NOT NULL DEFAULT '',
  lab         text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'required' CHECK (status IN ('required','available','missing','expired','not_applicable')),
  notes       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS petinos.test_reports (
  id              bigserial PRIMARY KEY,
  product_id      bigint NOT NULL REFERENCES petinos.compliance_products(id) ON DELETE CASCADE,
  requirement_id  bigint REFERENCES petinos.test_requirements(id) ON DELETE SET NULL,
  report_no       text NOT NULL UNIQUE,
  lab             text NOT NULL DEFAULT '',
  standard        text NOT NULL DEFAULT '',
  issue_date      date,
  expiry_date     date,
  models_covered  text NOT NULL DEFAULT '',
  colors_covered  text NOT NULL DEFAULT '',
  result          text NOT NULL DEFAULT 'pass',
  file_path       text NOT NULL DEFAULT '',
  notes           text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS petinos.factory_audits (
  id            bigserial PRIMARY KEY,
  company_id    text REFERENCES petinos.gpi_master(id) ON DELETE SET NULL,
  factory_name  text NOT NULL,
  audit_type    text NOT NULL,
  standard      text NOT NULL DEFAULT '',
  audit_body    text NOT NULL DEFAULT '',
  grade         text NOT NULL DEFAULT '',
  issue_date    date,
  expiry_date   date,
  report_no     text NOT NULL UNIQUE,
  cap_status    text NOT NULL DEFAULT 'none',
  file_path     text NOT NULL DEFAULT '',
  notes         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_reports_expiry_idx ON petinos.test_reports(expiry_date);
CREATE INDEX IF NOT EXISTS factory_audits_expiry_idx ON petinos.factory_audits(expiry_date);

CREATE OR REPLACE VIEW petinos.v_compliance_expiry AS
SELECT 'test_report'::text AS kind, r.id, r.report_no AS ref, r.product_id,
       p.name AS item_name, r.expiry_date, (r.expiry_date - CURRENT_DATE)::int AS days_left,
       r.standard, r.lab AS owner
FROM petinos.test_reports r LEFT JOIN petinos.compliance_products p ON p.id = r.product_id
UNION ALL
SELECT 'factory_audit'::text AS kind, a.id, a.report_no AS ref, NULL::bigint AS product_id,
       a.factory_name AS item_name, a.expiry_date, (a.expiry_date - CURRENT_DATE)::int AS days_left,
       a.standard, a.audit_body AS owner
FROM petinos.factory_audits a;
