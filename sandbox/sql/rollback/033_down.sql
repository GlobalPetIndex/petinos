ALTER TABLE petinos.production_orders DROP COLUMN IF EXISTS payment_received_at;
ALTER TABLE petinos.production_orders DROP COLUMN IF EXISTS payment_reference;
ALTER TABLE petinos.production_orders DROP COLUMN IF EXISTS received_amount;
ALTER TABLE petinos.production_orders DROP COLUMN IF EXISTS confirmed_by;
