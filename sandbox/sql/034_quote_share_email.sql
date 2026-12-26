ALTER TABLE petinos.quote_shares ADD COLUMN IF NOT EXISTS customer_email text NOT NULL DEFAULT '';
