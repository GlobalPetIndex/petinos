-- 074：RLS 改成"默认拒绝"（fail-closed）
--
-- 046 建 RLS 时用的策略是：
--     USING ((current_tenant() IS NULL) OR (tenant_id = current_tenant()))
-- 左边那一项是为了"没设上下文时不至于把整个应用查空"，但它同时也是一个后门：
-- **任何没设 app.tenant_id 的连接都能看到全部租户的行**。实测（sandbox，2026-11-01）：
-- 用 petinos_app 直接连、不设任何上下文，`SELECT count(*) FROM petinos.accounts`
-- 返回 231 —— 也就是第二个租户的全部客户。54 张表全是这个形状。
--
-- 这类设计的问题不在于"有没有人这么连"，而在于**一次漏设上下文就等于一次越权**，
-- 而漏设上下文是很容易发生的：新写的后台任务、新加的公开端点、忘了 await 的分支、
-- 连接池里借到一条没清干净的连接。默认拒绝把这个错误方向翻过来：
-- 漏设上下文的结果从"看到别人"变成"什么也看不到"，故障可见、不越权。
--
-- 代价是：所有"先看 token、才知道属于哪个租户"的路径不能再直接查表。
-- 本迁移给出三个 SECURITY DEFINER 的引导函数，只回答"这条 token 属于哪个租户/
-- 这个人是谁"，看完立刻 SET LOCAL 上下文，后续查询照常走策略：
--     petinos.auth_session(hash)  登录态 → 用户 + 租户
--     petinos.auth_login(email)   登录 → 用户（含 password_hash）+ 租户
--     petinos.auth_share(token)   公开报价链接 → 租户
-- 这三个函数是**唯一的**跨租户读口子，都带 token/邮箱这种不可枚举的入参，
-- 且只返回引导所需的最小字段（不返回业务数据）。
--
-- 回滚见 rollback/074_down.sql：把策略改回原形状并删掉三个函数。

BEGIN;

/* 1) 所有带 tenant_isolation 策略的表统一改成严格相等。
      注意范围是**全部 schema**，不只是 petinos：P0-3 当年也给 petin_core.quotes
      和 petin_core.orders 挂了同样的策略，只改 petinos 会漏掉报价单与订单
      （实测：改完 petinos 之后，无上下文仍能读到 9 张报价单 / 4 张订单）。 */
DO $$
DECLARE r record; n int := 0; names text := '';
BEGIN
  FOR r IN
    SELECT ns.nspname AS sch, c.relname AS tbl
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE p.polname = 'tenant_isolation'
       AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
       AND pg_get_expr(p.polqual, p.polrelid) LIKE '%IS NULL%'
     ORDER BY ns.nspname, c.relname
  LOOP
    EXECUTE format('ALTER POLICY tenant_isolation ON %I.%I USING (tenant_id = current_tenant())', r.sch, r.tbl);
    names := names || r.sch || '.' || r.tbl || ' ';
    n := n + 1;
  END LOOP;
  -- n = 0 有两种含义，必须分开处理，否则会误伤：
  --   (a) 迁移已经跑过一遍（策略全是严格相等）→ 应当跳过，不能报错。
  --       生产 entrypoint 在 RUN_MIGRATIONS=1 时会把 sandbox/sql/*.sql 全量重放，
  --       一次报错就等于容器起不来。
  --   (b) 库里连 tenant_isolation 策略都没有（表结构被改/换了库）→ 必须报错，
  --       否则迁移"成功"了但什么也没保护。
  IF n = 0 THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation') THEN
      RAISE EXCEPTION '库里没有任何 tenant_isolation 策略，迁移中止（表结构可能已变）';
    END IF;
    RAISE NOTICE 'fail-closed 无需变更：% 张表已是严格相等（重复执行）',
      (SELECT count(*) FROM pg_policy WHERE polname = 'tenant_isolation');
  ELSE
    RAISE NOTICE 'fail-closed 已应用到 % 张表：%', n, names;
  END IF;
END $$;

/* 2) 引导函数。SECURITY DEFINER + 固定 search_path，避免被调用方的 search_path 劫持。
      只给 petinos_app 执行权，PUBLIC 一律收回。 */
CREATE OR REPLACE FUNCTION petinos.auth_session(p_hash text)
RETURNS TABLE (user_id text, tenant_id text, email text, name text, role text, title text,
               department_id text, tenant_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
  SELECT s.user_id, s.tenant_id, u.email, u.name, u.role, u.title,
         u.department_id, t.name
    FROM petinos.sessions s
    JOIN petinos.users u   ON u.id = s.user_id
    JOIN petinos.tenants t ON t.id = s.tenant_id
   WHERE s.token_hash = p_hash
     AND s.expires_at > now()
     AND u.status = 'active'
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION petinos.auth_login(p_email text)
RETURNS TABLE (id text, tenant_id text, email text, name text, role text, status text,
               password_hash text, department_id bigint, title text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
  SELECT u.id, u.tenant_id, u.email, u.name, u.role, u.status,
         u.password_hash, u.department_id, u.title
    FROM petinos.users u
   WHERE lower(u.email) = lower(p_email)
   ORDER BY u.created_at
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION petinos.auth_share(p_token text)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
  SELECT s.tenant_id FROM petinos.quote_shares s WHERE s.token = p_token LIMIT 1;
$$;

REVOKE ALL ON FUNCTION petinos.auth_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION petinos.auth_login(text)   FROM PUBLIC;
REVOKE ALL ON FUNCTION petinos.auth_share(text)   FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.auth_session(text) TO petinos_app;
GRANT EXECUTE ON FUNCTION petinos.auth_login(text)   TO petinos_app;
GRANT EXECUTE ON FUNCTION petinos.auth_share(text)   TO petinos_app;

/* 3) 自检：策略必须已经不含 NULL 分支（跨 schema）。留着 NULL 分支等于迁移没生效，
      却仍然返回 success —— 这种"迁移报告成功但没改"的事故比失败更难发现。 */
DO $$
DECLARE bad int; names text;
BEGIN
  SELECT count(*), string_agg(ns.nspname || '.' || c.relname, ' ')
    INTO bad, names
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE p.polname = 'tenant_isolation'
     AND pg_get_expr(p.polqual, p.polrelid) LIKE '%IS NULL%';
  IF bad > 0 THEN
    RAISE EXCEPTION '仍有 % 张表的策略保留 NULL 放行分支：%，迁移失败', bad, names;
  END IF;
END $$;

COMMIT;
