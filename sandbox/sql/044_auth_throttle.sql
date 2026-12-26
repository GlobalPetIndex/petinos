-- 044 · 登录尝试流水（节流与锁号的唯一事实来源）
--
-- 为什么要落库而不是放内存：进程一重启就清零的限流等于没有。
-- 为什么要留历史 ok=true 的行：能回答"这个账号最近从哪些 IP 成功登录过"，
--   出事时这是唯一的第一手证据；清理只按时间，不按成败。
--
-- 两个部分索引对应两种攻击形态：
--   只按邮箱限 → 拦不住拿一万个邮箱撒网；
--   只按 IP   限 → 拦不住分布式换 IP 打同一个账号。
-- 所以两个维度都要，且各自计数。

CREATE TABLE IF NOT EXISTS petinos.auth_attempts (
  id              bigserial PRIMARY KEY,
  email_canonical text        NOT NULL DEFAULT '',
  ip              text        NOT NULL DEFAULT '',
  ok              boolean     NOT NULL DEFAULT false,
  reason          text        NOT NULL DEFAULT '',
  user_agent      text        NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 失败行才进索引：成功行只用于事后取证，不参与限流查询
CREATE INDEX IF NOT EXISTS auth_attempts_email_idx
  ON petinos.auth_attempts (email_canonical, created_at DESC) WHERE ok = false;
CREATE INDEX IF NOT EXISTS auth_attempts_ip_idx
  ON petinos.auth_attempts (ip, created_at DESC) WHERE ok = false;
CREATE INDEX IF NOT EXISTS auth_attempts_at_idx
  ON petinos.auth_attempts (created_at DESC);

COMMENT ON COLUMN petinos.auth_attempts.reason IS 'bad_password | no_user | throttled | ok';
COMMENT ON COLUMN petinos.auth_attempts.email_canonical IS 'canonicalEmail() 的结果；锁号按它算，避免大小写绕开';

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.auth_attempts TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.auth_attempts_id_seq TO petinos_app;
