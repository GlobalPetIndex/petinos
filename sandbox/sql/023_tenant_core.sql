ALTER TABLE petin_core.quotes ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petin_core.orders ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.approvals ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.risk_alerts ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.events ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.quote_versions ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.evidence ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.compliance_products ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.test_requirements ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.test_reports ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.factory_audits ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
ALTER TABLE petinos.compliance_reminders ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'tenant-demo';
CREATE INDEX IF NOT EXISTS quotes_tenant_idx ON petin_core.quotes(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_tenant_idx ON petin_core.orders(tenant_id, created_at DESC);

DROP VIEW IF EXISTS petinos.v_compliance_expiry;
CREATE VIEW petinos.v_compliance_expiry AS
SELECT 'test_report'::text AS kind, r.id, r.report_no AS ref, r.product_id,
       p.name AS item_name, r.expiry_date, (r.expiry_date - CURRENT_DATE)::int AS days_left,
       r.standard, r.lab AS owner, r.tenant_id
FROM petinos.test_reports r LEFT JOIN petinos.compliance_products p ON p.id = r.product_id
UNION ALL
SELECT 'factory_audit'::text AS kind, a.id, a.report_no AS ref, NULL::bigint AS product_id,
       a.factory_name AS item_name, a.expiry_date, (a.expiry_date - CURRENT_DATE)::int AS days_left,
       a.standard, a.audit_body AS owner, a.tenant_id
FROM petinos.factory_audits a;
GRANT SELECT ON petinos.v_compliance_expiry TO petinos_app;
