DROP FUNCTION IF EXISTS petin_core.api_set_quote_status(text, text);
DROP FUNCTION IF EXISTS petin_core.api_update_quote(text, text, char, numeric, numeric, numeric, date, jsonb);
DROP FUNCTION IF EXISTS petin_core.api_create_quote(text, text, char, numeric, numeric, numeric, date, jsonb, text);
DROP TABLE IF EXISTS petinos.quote_versions;
DROP SEQUENCE IF EXISTS petin_core.quote_id_seq;
DROP INDEX IF EXISTS petinos.risk_open_unique;
