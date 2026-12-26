-- 094 工单/支持流程（PetInOS 本地版）。
--
-- 官网 app/support.py 的 SupportTicket 模型迁入：owner_wp_user_id → tenant_id，
-- 三态 open/answered/closed 保持不变。附件表这次不迁（官网靠 doc_store 哈希存储，
-- PetInOS 侧的文档存储语义不同，硬迁会产生两种互相看不懂的字节地址）；
-- context_url 保留，足够让第一句回复就知道是从哪个页面发起的。
--
-- 全部表启用 RLS fail-closed：租户只能看/改自己的工单。

CREATE TABLE IF NOT EXISTS petinos.support_tickets (
  id                bigserial PRIMARY KEY,
  tenant_id         text NOT NULL REFERENCES petinos.tenants(id) ON DELETE CASCADE,
  subject           varchar(200) NOT NULL,
  body              text NOT NULL DEFAULT '',
  category          varchar(32) NOT NULL DEFAULT 'other',
  status            varchar(16) NOT NULL DEFAULT 'open',
  severity          varchar(16) NOT NULL DEFAULT 'normal',
  context_url       varchar(500) NOT NULL DEFAULT '',
  created_by        text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  answered_at       timestamptz,
  closed_at         timestamptz,
  CONSTRAINT support_tickets_status_chk CHECK (status IN ('open','answered','closed')),
  CONSTRAINT support_tickets_severity_chk CHECK (severity IN ('low','normal','high','urgent'))
);
CREATE INDEX IF NOT EXISTS support_tickets_tenant_idx ON petinos.support_tickets(tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS petinos.support_ticket_messages (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES petinos.tenants(id) ON DELETE CASCADE,
  ticket_id   bigint NOT NULL REFERENCES petinos.support_tickets(id) ON DELETE CASCADE,
  author      varchar(8) NOT NULL DEFAULT 'user',
  body        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_messages_author_chk CHECK (author IN ('user','team'))
);
CREATE INDEX IF NOT EXISTS support_messages_ticket_idx ON petinos.support_ticket_messages(tenant_id, ticket_id, created_at);

ALTER TABLE petinos.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE petinos.support_tickets FORCE ROW LEVEL SECURITY;
ALTER TABLE petinos.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE petinos.support_ticket_messages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_tickets_tenant_isolation ON petinos.support_tickets;
CREATE POLICY support_tickets_tenant_isolation ON petinos.support_tickets
  FOR ALL TO petinos_app USING (tenant_id = petinos.current_tenant())
  WITH CHECK (tenant_id = petinos.current_tenant());
DROP POLICY IF EXISTS support_messages_tenant_isolation ON petinos.support_ticket_messages;
CREATE POLICY support_messages_tenant_isolation ON petinos.support_ticket_messages
  FOR ALL TO petinos_app USING (tenant_id = petinos.current_tenant())
  WITH CHECK (tenant_id = petinos.current_tenant());

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.support_tickets, petinos.support_ticket_messages TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.support_tickets_id_seq, petinos.support_ticket_messages_id_seq TO petinos_app;
