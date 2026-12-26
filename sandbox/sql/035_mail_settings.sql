CREATE TABLE IF NOT EXISTS petinos.mail_settings (
  tenant_id      text PRIMARY KEY,
  host           text NOT NULL DEFAULT '',
  port           int NOT NULL DEFAULT 587,
  username       text NOT NULL DEFAULT '',
  encrypted_pass text NOT NULL DEFAULT '',
  from_addr      text NOT NULL DEFAULT '',
  notify_emails  text NOT NULL DEFAULT '',
  tls            boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text NOT NULL DEFAULT ''
);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.mail_settings TO petinos_app;
