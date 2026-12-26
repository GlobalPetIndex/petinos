DROP TABLE IF EXISTS petinos.production_orders;
DROP TABLE IF EXISTS petinos.quote_documents;
DROP TABLE IF EXISTS petinos.quote_line_details;
DROP TABLE IF EXISTS petinos.quote_terms;
ALTER TABLE petinos.products DROP COLUMN IF EXISTS tier_prices;
ALTER TABLE petinos.products DROP COLUMN IF EXISTS testing_requirements;
