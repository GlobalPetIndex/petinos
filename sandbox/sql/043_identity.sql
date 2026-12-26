-- 043 · 身份枢纽（A 方案：落在第二代 petinos 库）
--
-- 拍板依据：2026-10-31《三站账户同步与自助注册评估》A①/B①/C①。
-- PRD V1 §3.1/§3.2/§3.3 定的模型是「一个身份 + 三处投影」：
--   identity（主） 1 ── N identity_site_link（派生）
-- 「同步」是双向复制，冲突永远收敛不了；投影是单向派生，最坏只是某站登录失败。
--
-- 三条硬约束，写进表结构而不是只写在文档里：
--   1. 钱不进身份库。付费主体仍在 GPI（Stripe/Apple）与 JFPS（WooCommerce），
--      这里只回答"谁是谁、在哪站有账号"，不存 plan 也不存金额。
--   2. email_canonical 唯一，且归一化只能有一个函数（服务端 canonicalEmail）。
--      角色邮箱（info@/sales@）不自动合并，一律落 identity_conflict 等人工裁决。
--   3. site_link 唯一键是 (site, local_user_id)，不是 (identity, site)。
--      一个人在同一站只该有一个本地账号；如果真有两个，那是要人来合并的冲突，
--      不能靠唯一键悄悄吞掉其中一个。

/* ── 1) 身份 ─────────────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS petinos.identity (
  id              text PRIMARY KEY,
  email_canonical text        NOT NULL UNIQUE,
  email_display   text        NOT NULL DEFAULT '',
  display_name    text        NOT NULL DEFAULT '',
  status          text        NOT NULL DEFAULT 'active',
  merged_into     text        REFERENCES petinos.identity(id) ON DELETE SET NULL,
  note            text        NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT identity_status_chk CHECK (status IN ('active','provisional','disabled','merged'))
);
COMMENT ON COLUMN petinos.identity.email_canonical IS 'canonicalEmail() 的结果，唯一合并判据；不要在这里做去点/去+tag，那会误合并真人';
COMMENT ON COLUMN petinos.identity.status IS 'provisional=免注册直通进来还没认领（档②）；merged=已并入 merged_into';

/* ── 2) 站点投影 ─────────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS petinos.identity_site_link (
  id            bigserial PRIMARY KEY,
  identity_id   text        NOT NULL REFERENCES petinos.identity(id) ON DELETE CASCADE,
  site          text        NOT NULL,
  local_user_id text        NOT NULL,
  role          text        NOT NULL DEFAULT '',
  status        text        NOT NULL DEFAULT 'active',
  tenant_id     text,
  meta          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  linked_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  CONSTRAINT isl_site_chk   CHECK (site IN ('gpi','jfps','petin','petinos')),
  CONSTRAINT isl_status_chk CHECK (status IN ('active','provisional','revoked')),
  CONSTRAINT isl_site_user_uk UNIQUE (site, local_user_id)
);
CREATE INDEX IF NOT EXISTS isl_identity_idx ON petinos.identity_site_link(identity_id);
CREATE INDEX IF NOT EXISTS isl_tenant_idx   ON petinos.identity_site_link(tenant_id);
COMMENT ON COLUMN petinos.identity_site_link.site IS 'gpi/jfps=WordPress 站；petin=第一代 example.com；petinos=第二代工作台';
COMMENT ON COLUMN petinos.identity_site_link.local_user_id IS 'wp_user_id（WP 站）或 users.id（两代 PG）';

/* ── 3) 冲突队列：角色邮箱 / 一址多号 ───────────────────────────────── */
CREATE TABLE IF NOT EXISTS petinos.identity_conflict (
  id              bigserial PRIMARY KEY,
  email_canonical text        NOT NULL,
  site            text        NOT NULL,
  local_user_id   text        NOT NULL DEFAULT '',
  reason          text        NOT NULL,
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status          text        NOT NULL DEFAULT 'pending',
  created_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  CONSTRAINT ic_status_chk CHECK (status IN ('pending','merged','ignored')),
  CONSTRAINT ic_uk UNIQUE (email_canonical, site, local_user_id)
);

/* ── 4) 邀请（C 档①：先「开通」，不是「注册」）─────────────────────── */
CREATE TABLE IF NOT EXISTS petinos.invites (
  id               bigserial PRIMARY KEY,
  token            text        NOT NULL UNIQUE,
  tenant_id        text        NOT NULL REFERENCES petinos.tenants(id) ON DELETE CASCADE,
  email            text        NOT NULL,
  email_canonical  text        NOT NULL,
  name             text        NOT NULL DEFAULT '',
  role             text        NOT NULL DEFAULT 'sales',
  invited_by       text        NOT NULL DEFAULT '',
  note             text        NOT NULL DEFAULT '',
  status           text        NOT NULL DEFAULT 'pending',
  expires_at       timestamptz NOT NULL,
  accepted_at      timestamptz,
  accepted_user_id text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invites_status_chk CHECK (status IN ('pending','accepted','revoked'))
);
CREATE INDEX IF NOT EXISTS invites_tenant_idx ON petinos.invites(tenant_id, status);
-- 同一租户同一邮箱只能有一张未使用的邀请：否则发两张，客户点哪张都对，账就乱了
CREATE UNIQUE INDEX IF NOT EXISTS invites_one_pending_uk
  ON petinos.invites(email_canonical, tenant_id) WHERE status = 'pending';

/* ── 5) 授权：迁移由 petinos 超户执行，应用连 petinos_app ───────────── */
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.identity            TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.identity_site_link  TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.identity_site_link_id_seq   TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.identity_conflict   TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.identity_conflict_id_seq    TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.invites             TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.invites_id_seq              TO petinos_app;

/* ── 6) 回填：第二代自己的账号（同库，可直接回填）───────────────────── */
INSERT INTO petinos.identity (id, email_canonical, email_display, display_name, status, created_at)
SELECT 'idn-' || replace(gen_random_uuid()::text, '-', ''),
       lower(btrim(u.email)), btrim(u.email), COALESCE(u.name, ''),
       CASE WHEN u.status = 'active' THEN 'active' ELSE 'disabled' END,
       COALESCE(u.created_at, now())
  FROM petinos.users u
 WHERE COALESCE(btrim(u.email), '') <> ''
ON CONFLICT (email_canonical) DO NOTHING;

INSERT INTO petinos.identity_site_link (identity_id, site, local_user_id, role, status, tenant_id, linked_at)
SELECT i.id, 'petinos', u.id, COALESCE(u.role, ''),
       CASE WHEN u.status = 'active' THEN 'active' ELSE 'revoked' END,
       u.tenant_id, COALESCE(u.created_at, now())
  FROM petinos.users u
  JOIN petinos.identity i ON i.email_canonical = lower(btrim(u.email))
ON CONFLICT (site, local_user_id) DO NOTHING;

/* 角色邮箱先入队，别等合并之后才发现 info@ 和 info@ 是两家公司 */
INSERT INTO petinos.identity_conflict (email_canonical, site, local_user_id, reason, payload)
SELECT lower(btrim(u.email)), 'petinos', u.id, 'role_mailbox',
       jsonb_build_object('email', u.email, 'name', u.name, 'source', 'backfill-043')
  FROM petinos.users u
 WHERE lower(btrim(u.email)) ~ '^(info|sales|contact|support|admin|office|hello|service|marketing|enquiry|inquiry|hr|finance|billing|noreply|no-reply)@'
ON CONFLICT (email_canonical, site, local_user_id) DO NOTHING;

/* ── 7) 运维视图：一眼看这个人在几个站有账号 ────────────────────────── */
CREATE OR REPLACE VIEW petinos.v_identity AS
SELECT i.id, i.email_canonical, i.display_name, i.status,
       (SELECT count(*)::int FROM petinos.identity_site_link l WHERE l.identity_id = i.id) AS link_count,
       (SELECT string_agg(l.site || ':' || l.local_user_id, ' ' ORDER BY l.site)
          FROM petinos.identity_site_link l WHERE l.identity_id = i.id) AS sites,
       (SELECT count(*)::int FROM petinos.identity_site_link l
         WHERE l.identity_id = i.id AND l.status = 'active') AS active_links,
       i.created_at
  FROM petinos.identity i;
GRANT SELECT ON petinos.v_identity TO petinos_app;
