CREATE TABLE IF NOT EXISTS petinos.compliance_reminders (
  id         bigserial PRIMARY KEY,
  run_date   date NOT NULL,
  kind       text NOT NULL,
  ref        text NOT NULL,
  item_name  text NOT NULL DEFAULT '',
  days_left  int,
  channel    text NOT NULL DEFAULT 'macos',
  status     text NOT NULL DEFAULT 'sent',
  message    text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_date, kind, ref)
);
CREATE INDEX IF NOT EXISTS compliance_reminders_date_idx ON petinos.compliance_reminders(run_date DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.compliance_reminders TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.compliance_reminders_id_seq TO petinos_app;
