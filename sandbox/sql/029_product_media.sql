ALTER TABLE petinos.products ADD COLUMN IF NOT EXISTS moa numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE petinos.products ADD COLUMN IF NOT EXISTS source_url text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS products_tenant_sku_idx ON petinos.products(tenant_id, sku);
