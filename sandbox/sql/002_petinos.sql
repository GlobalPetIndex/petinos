-- 002: PetInOS 扩展域（不复制 PetIn 核心记录，只引用其 ID）
CREATE SCHEMA IF NOT EXISTS petinos;
GRANT USAGE, CREATE ON SCHEMA petinos TO petinos_app;

CREATE TABLE petinos.evidence (
  id            bigserial PRIMARY KEY,
  entity_type   text NOT NULL,
  entity_id     text NOT NULL,
  field         text NOT NULL,
  value         text,
  authority     text NOT NULL CHECK (authority IN ('L0','L1','L2','L3')),
  source        text NOT NULL,
  source_url    text,
  observed_at   timestamptz NOT NULL DEFAULT now(),
  confidence    numeric(4,3) DEFAULT 1.000,
  UNIQUE (entity_type, entity_id, field, source)
);
CREATE INDEX evidence_entity_idx ON petinos.evidence(entity_type, entity_id);

CREATE TABLE petinos.events (
  id             bigserial PRIMARY KEY,
  aggregate_type text NOT NULL,
  aggregate_id   text NOT NULL,
  type           text NOT NULL,
  payload        jsonb NOT NULL DEFAULT '{}',
  actor          text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_agg_idx ON petinos.events(aggregate_type, aggregate_id, created_at DESC);

CREATE TABLE petinos.approvals (
  id           bigserial PRIMARY KEY,
  entity_type  text NOT NULL,
  entity_id    text NOT NULL,
  gate         text NOT NULL CHECK (gate IN ('outbound','price','commitment','document')),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by text NOT NULL,
  approved_by  text,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz
);

CREATE TABLE petinos.skills (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  version      text NOT NULL,
  manifest     jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'installed' CHECK (status IN ('installed','enabled','disabled')),
  installed_by text NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petinos.agent_runs (
  id             text PRIMARY KEY,
  skill_id       text REFERENCES petinos.skills(id),
  context        jsonb NOT NULL DEFAULT '{}',
  prompt_version text,
  model          text,
  tokens_in      int,
  tokens_out     int,
  cost_cents     numeric(10,2),
  tool_calls     jsonb NOT NULL DEFAULT '[]',
  output         text,
  status         text NOT NULL DEFAULT 'done',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petinos.risk_alerts (
  id          bigserial PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  code        text NOT NULL,
  severity    text NOT NULL CHECK (severity IN ('low','medium','high')),
  reason      text NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE petinos.feature_flags (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  tenant_id  text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE petinos.sync_state (
  entity       text PRIMARY KEY,
  cursor       text,
  last_sync_at timestamptz
);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA petinos TO petinos_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA petinos TO petinos_app;

INSERT INTO petinos.evidence (entity_type, entity_id, field, value, authority, source) VALUES
  ('company','company-195285','employees','11-50','L1','gpi_directory'),
  ('company','company-195285','categories','dog leashes, harnesses, training','L1','gpi_directory'),
  ('company','company-195285','annual_revenue','$5-10M','L0','gpi_directory'),
  ('company','company-195285','reach','missing','L0','petinos_check'),
  ('quote','Q-2026-0148','freight','1020.00','L2','freight_quote_2026-10-29'),
  ('quote','Q-2026-0148','fx','7.12','L2','fx_snapshot_2026-10-29');

INSERT INTO petinos.skills (id, name, version, manifest, status, installed_by) VALUES
  ('quote-pro','报价助手','2.3.0','{"permissions":{"read":["quote","product","company"],"write":["quote.draft"],"external":[]},"triggers":[{"type":"command","value":"/quote"}],"tools":["quote.compute","catalog.match","fx.snapshot"]}','enabled','scott'),
  ('board-keeper','看板管家','1.8.0','{"permissions":{"read":["opportunity","company"],"write":["opportunity.stage"],"external":[]},"triggers":[{"type":"event","value":"opportunity.stalled"}],"tools":["pipeline.review"]}','enabled','scott'),
  ('order-weekly','订单进度周报','1.2.0','{"permissions":{"read":["order","production","document"],"write":["report.generate"],"external":["email"]},"triggers":[{"type":"cron","value":"0 9 * * 1"}],"tools":["report.order_progress","email.draft"]}','enabled','scott'),
  ('risk-watch','交付风险预警','1.5.0','{"permissions":{"read":["order","production","document","shipment"],"write":["risk.alert"],"external":[]},"triggers":[{"type":"event","value":"production.milestone.late"}],"tools":["risk.evaluate","production.get_timeline"]}','installed','scott');

INSERT INTO petinos.feature_flags (key, value) VALUES
  ('petinos.quote_engine', '{"enabled":true}'),
  ('petinos.cloud_model', '{"enabled":false,"provider":"ollama"}'),
  ('petinos.agent_writes', '{"enabled":false}');

INSERT INTO petinos.risk_alerts (entity_type, entity_id, code, severity, reason) VALUES
  ('order','order-0031','delivery_delay','high','DYE-02 染料批次延期 2 天，ETD 可能从 11/18 推迟到 11/20'),
  ('order','order-0031','document_blocked','high','LEASH-014 缺 REACH 报告，PL 无法签发'),
  ('quote','Q-2026-0148','margin_below_floor','medium','毛利 22.4%，低于目标 24%');
