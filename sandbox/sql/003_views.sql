-- 003: 只读视图（给 PetInOS 服务与 Agent 工具使用）
CREATE OR REPLACE VIEW petinos.v_company_search AS
SELECT c.id, c.gpi_id, c.name, c.country, c.country_code, c.city,
       c.business_type, c.categories, c.employees, c.annual_revenue,
       c.verified, c.trust_score, c.source_authority,
       c.observed_at,
       (SELECT count(*) FROM petinos.evidence e
         WHERE e.entity_type = 'company' AND e.entity_id = c.id) AS evidence_count
FROM petin_core.companies c;

CREATE OR REPLACE VIEW petinos.v_quote_check AS
SELECT q.id,
       q.total,
       q.cost_total,
       q.margin_pct,
       coalesce(sum(l.qty * l.unit_price), 0)::numeric(14,2) AS line_total,
       abs(q.total - coalesce(sum(l.qty * l.unit_price), 0)) < 0.01 AS total_matches_lines
FROM petin_core.quotes q
LEFT JOIN petin_core.quote_lines l ON l.quote_id = q.id
GROUP BY q.id, q.total, q.cost_total, q.margin_pct;

GRANT SELECT ON petinos.v_company_search, petinos.v_quote_check TO petinos_app;
GRANT SELECT ON petinos.v_company_search, petinos.v_quote_check TO petin_ro;
