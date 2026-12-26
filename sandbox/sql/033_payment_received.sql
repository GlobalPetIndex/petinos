ALTER TABLE petinos.production_orders ADD COLUMN IF NOT EXISTS payment_received_at timestamptz;
ALTER TABLE petinos.production_orders ADD COLUMN IF NOT EXISTS payment_reference text NOT NULL DEFAULT '';
ALTER TABLE petinos.production_orders ADD COLUMN IF NOT EXISTS received_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE petinos.production_orders ADD COLUMN IF NOT EXISTS confirmed_by text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS production_orders_payment_idx ON petinos.production_orders(tenant_id,payment_status);
