-- 045_password_reset.sql ── P0-2 找回密码 / 重置链接
--
-- 设计取舍（与 sessions 表保持同一纪律）：
--   1. 只存 sha256(token)，不存明文。库被读走 / 备份文件外泄，都换不来一条可用链接。
--   2. 一个用户同时只有一条 pending —— 否则「我发的这条到底还有效吗」没人答得上来。
--      新签发即把旧的置 revoked，旧链接立即失效，不需要人工清理。
--   3. 状态机而不是删行：used / revoked 都要留痕，"这个链接被谁用过、什么时候"是安全事件的唯一证据。
--   4. channel 记来源：admin（管理员签发链接）/ self（本人自助申请）/ email（邮件投递成功）。
--      没有邮件通道时，self 会产生一条「发不出去」的记录，正好给管理员当待办队列。

CREATE TABLE IF NOT EXISTS petinos.password_resets (
  id              bigserial PRIMARY KEY,
  token_hash      text NOT NULL UNIQUE,
  user_id         text NOT NULL REFERENCES petinos.users(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  email_canonical text NOT NULL DEFAULT '',
  channel         text NOT NULL DEFAULT 'admin',
  status          text NOT NULL DEFAULT 'pending',
  issued_by       text NOT NULL DEFAULT '',
  issued_ip       text NOT NULL DEFAULT '',
  delivered       boolean NOT NULL DEFAULT false,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  used_ip         text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pr_channel_chk CHECK (channel IN ('admin', 'self', 'email')),
  CONSTRAINT pr_status_chk  CHECK (status  IN ('pending', 'used', 'revoked'))
);

-- 同一用户只允许一条活链接
CREATE UNIQUE INDEX IF NOT EXISTS password_resets_one_pending_uk
  ON petinos.password_resets (user_id) WHERE status = 'pending';

-- 管理员待办：自助申请了但邮件没发出去
CREATE INDEX IF NOT EXISTS password_resets_undelivered_idx
  ON petinos.password_resets (created_at DESC)
  WHERE status = 'pending' AND delivered = false AND channel = 'self';

-- 防刷：按 IP 数最近签发量
CREATE INDEX IF NOT EXISTS password_resets_ip_idx
  ON petinos.password_resets (issued_ip, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.password_resets TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.password_resets_id_seq TO petinos_app;
