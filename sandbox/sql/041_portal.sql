-- 041 客户门户：共享商品库 + 客户可加减数量 + 单线沟通 + 业务与主管联系方式
--
-- 为什么单独建两张表而不是复用 quote_terms.feedback：
--   1. 数量变更要能被业务"一键采纳"，采纳前后必须逐行留痕（qty_before/qty_after），
--      塞进一行自由文本里就没法程序化处理；
--   2. 单线沟通是持续多条、有方向、有已读的，本质上不是"报价的一个字段"。
--
-- 客户侧的边界（由 API 强制，不是靠前端自觉）：
--   · 只能改 qty，单价一律取报价行原值 —— 客户无权定价；
--   · 减量不得低于该 SKU 的 MOQ（products.moq，取不到则不设限）；
--   · 消息按 share_id 隔离，A 客户的 token 读不到 B 客户的任何一条；
--   · PDF 默认关闭（allow_pdf=false），要业务显式打开才能下载。

-- 1) quote_shares 扩列 ------------------------------------------------------
ALTER TABLE petinos.quote_shares ADD COLUMN IF NOT EXISTS catalog_id bigint
  REFERENCES petinos.catalogs(id) ON DELETE SET NULL;
ALTER TABLE petinos.quote_shares ADD COLUMN IF NOT EXISTS sales_user_id text
  REFERENCES petinos.users(id) ON DELETE SET NULL;
/* 默认 false：发给客户的链接不带下载能力，需要业务显式打开。
   历史上公开端点 /pdf 是无条件放行的，这次一并收紧。 */
ALTER TABLE petinos.quote_shares ADD COLUMN IF NOT EXISTS allow_pdf boolean NOT NULL DEFAULT false;
ALTER TABLE petinos.quote_shares ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

COMMENT ON COLUMN petinos.quote_shares.catalog_id IS '共享给这个客户的商品库；null=不共享';
COMMENT ON COLUMN petinos.quote_shares.sales_user_id IS '对接业务员；客户页据此显示业务与其直属主管';
COMMENT ON COLUMN petinos.quote_shares.allow_pdf IS '是否允许客户下载 PDF；默认否';

-- 2) 客户发起的数量变更 -----------------------------------------------------
CREATE TABLE IF NOT EXISTS petinos.quote_change_requests (
  id             bigserial PRIMARY KEY,
  tenant_id      text NOT NULL DEFAULT 'tenant-demo',
  share_id       bigint NOT NULL REFERENCES petinos.quote_shares(id) ON DELETE CASCADE,
  quote_id       text NOT NULL,
  /* [{sku, product, qty_before, qty_after, unit_price, line_amount}] */
  lines          jsonb NOT NULL,
  amount_before  numeric(14,2),
  amount_after   numeric(14,2),
  note           text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'pending',
  created_at     timestamptz NOT NULL DEFAULT now(),
  handled_at     timestamptz,
  handled_by     text,
  CONSTRAINT qcr_status_chk CHECK (status IN ('pending','accepted','rejected'))
);
CREATE INDEX IF NOT EXISTS qcr_share_idx ON petinos.quote_change_requests (share_id, created_at DESC);
CREATE INDEX IF NOT EXISTS qcr_tenant_status_idx ON petinos.quote_change_requests (tenant_id, status);

-- 3) 单线消息 ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS petinos.portal_messages (
  id                    bigserial PRIMARY KEY,
  tenant_id             text NOT NULL DEFAULT 'tenant-demo',
  share_id              bigint NOT NULL REFERENCES petinos.quote_shares(id) ON DELETE CASCADE,
  direction             text NOT NULL,
  author_name           text NOT NULL DEFAULT '',
  body                  text NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  read_by_sales_at      timestamptz,
  read_by_customer_at   timestamptz,
  CONSTRAINT pm_direction_chk CHECK (direction IN ('customer','sales'))
);
/* 单线隔离靠 share_id：一个客户一条线，业务看到的是自己名下所有线 */
CREATE INDEX IF NOT EXISTS pm_share_idx ON petinos.portal_messages (share_id, id);
CREATE INDEX IF NOT EXISTS pm_unread_idx ON petinos.portal_messages (tenant_id, direction, read_by_sales_at);

-- 4) 视图：业务侧一眼看到哪些线有未读、哪些变更待处理 -------------------------
CREATE OR REPLACE VIEW petinos.v_portal_inbox AS
SELECT s.id            AS share_id,
       s.tenant_id,
       s.quote_id,
       s.token,
       s.status        AS share_status,
       s.expires_at,
       s.sales_user_id,
       s.catalog_id,
       s.allow_pdf,
       COALESCE(s.customer_name, '') AS customer_name,
       (SELECT count(*) FROM petinos.portal_messages m
         WHERE m.share_id = s.id AND m.direction = 'customer' AND m.read_by_sales_at IS NULL) AS unread_from_customer,
       (SELECT count(*) FROM petinos.quote_change_requests r
         WHERE r.share_id = s.id AND r.status = 'pending') AS pending_changes,
       (SELECT max(m.created_at) FROM petinos.portal_messages m WHERE m.share_id = s.id) AS last_message_at
  FROM petinos.quote_shares s;

-- 5) 授权 ------------------------------------------------------------------
-- 迁移由 petinos（超级用户）执行，应用连的是 petinos_app。没有显式 GRANT，
-- 新表对应用就是"存在但无权访问"——接口会 500，而 psql 里查得到，很容易误判。
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.quote_change_requests TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.quote_change_requests_id_seq TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.portal_messages TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.portal_messages_id_seq TO petinos_app;
GRANT SELECT ON petinos.v_portal_inbox TO petinos_app;
