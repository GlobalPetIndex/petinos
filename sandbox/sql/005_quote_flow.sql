-- 005: 报价闭环（模拟 PetIn 写 API，不直接写 core 表）+ 版本 + 报价技能
CREATE TABLE petinos.quote_versions (
  id          bigserial PRIMARY KEY,
  quote_id    text NOT NULL REFERENCES petin_core.quotes(id) ON DELETE CASCADE,
  version     int NOT NULL,
  cost_total  numeric(14,2) NOT NULL,
  total       numeric(14,2) NOT NULL,
  margin_pct  numeric(5,2) NOT NULL,
  snapshot    jsonb NOT NULL,
  actor       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quote_id, version)
);

CREATE SEQUENCE IF NOT EXISTS petin_core.quote_id_seq START WITH 149;

-- 模拟 PetIn 核心的写接口：真实环境由 PetIn REST API 提供
CREATE OR REPLACE FUNCTION petin_core.api_create_quote(
  p_company_id text,
  p_incoterm   text,
  p_currency   char(3),
  p_cost       numeric,
  p_total      numeric,
  p_margin     numeric,
  p_valid_until date,
  p_lines      jsonb,
  p_actor      text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = petin_core, public AS $$
DECLARE
  qid text;
  line jsonb;
BEGIN
  IF p_total <= 0 THEN RAISE EXCEPTION 'total must be positive'; END IF;
  IF jsonb_array_length(p_lines) = 0 THEN RAISE EXCEPTION 'lines required'; END IF;
  qid := 'Q-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('petin_core.quote_id_seq')::text, 4, '0');
  INSERT INTO petin_core.quotes (id, company_id, incoterm, currency, status, version, cost_total, total, margin_pct, valid_until)
  VALUES (qid, p_company_id, p_incoterm, p_currency, 'draft', 1, p_cost, p_total, p_margin, p_valid_until);
  FOR line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    INSERT INTO petin_core.quote_lines (quote_id, sku, product, qty, unit_cost, unit_price)
    VALUES (qid, line->>'sku', line->>'product', (line->>'qty')::int, (line->>'unit_cost')::numeric, (line->>'unit_price')::numeric);
  END LOOP;
  RETURN qid;
END $$;

CREATE OR REPLACE FUNCTION petin_core.api_update_quote(
  p_quote_id   text,
  p_incoterm   text,
  p_currency   char(3),
  p_cost       numeric,
  p_total      numeric,
  p_margin     numeric,
  p_valid_until date,
  p_lines      jsonb
) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = petin_core, public AS $$
DECLARE
  new_version int;
  line jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM petin_core.quotes WHERE id = p_quote_id AND status IN ('draft','revising')) THEN
    RAISE EXCEPTION 'quote not editable';
  END IF;
  UPDATE petin_core.quotes
     SET incoterm = p_incoterm, currency = p_currency, cost_total = p_cost,
         total = p_total, margin_pct = p_margin, valid_until = p_valid_until,
         version = version + 1
   WHERE id = p_quote_id
   RETURNING version INTO new_version;
  DELETE FROM petin_core.quote_lines WHERE quote_id = p_quote_id;
  FOR line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    INSERT INTO petin_core.quote_lines (quote_id, sku, product, qty, unit_cost, unit_price)
    VALUES (p_quote_id, line->>'sku', line->>'product', (line->>'qty')::int, (line->>'unit_cost')::numeric, (line->>'unit_price')::numeric);
  END LOOP;
  RETURN new_version;
END $$;

CREATE OR REPLACE FUNCTION petin_core.api_set_quote_status(p_quote_id text, p_status text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = petin_core, public AS $$
BEGIN
  UPDATE petin_core.quotes SET status = p_status WHERE id = p_quote_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote not found'; END IF;
END $$;

GRANT EXECUTE ON FUNCTION petin_core.api_create_quote(text, text, char, numeric, numeric, numeric, date, jsonb, text) TO petinos_app;
GRANT EXECUTE ON FUNCTION petin_core.api_update_quote(text, text, char, numeric, numeric, numeric, date, jsonb) TO petinos_app;
GRANT EXECUTE ON FUNCTION petin_core.api_set_quote_status(text, text) TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petin_core.quote_id_seq TO petinos_app;
GRANT SELECT, INSERT, UPDATE ON petinos.quote_versions TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_versions_id_seq TO petinos_app;

-- 去重：同一对象同一风险只保留一个 open
CREATE UNIQUE INDEX IF NOT EXISTS risk_open_unique
  ON petinos.risk_alerts(entity_type, entity_id, code)
  WHERE status = 'open';

-- 修正种子风险的编码：22.4% 是低于目标，不是低于底线
UPDATE petinos.risk_alerts
   SET code = 'margin_below_target', reason = '毛利 22.4%，低于目标 24%（底线 20%）'
 WHERE entity_type = 'quote' AND entity_id = 'Q-2026-0148' AND code = 'margin_below_floor';
