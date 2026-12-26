-- 074 回滚：RLS 策略改回"未设上下文时放行"，并删掉三个引导函数。
--
-- 注意：回滚等于**重新打开那个后门**（任何没设上下文的连接能看到全部租户的行）。
-- 只在应用侧还没跟上（登录/公开链接全挂）时临时回滚，修完代码要立刻重上 074。
-- 回滚后 petinos_app 不再需要 SECURITY DEFINER 引导函数，一并删掉。

BEGIN;

DROP FUNCTION IF EXISTS petinos.auth_session(text);
DROP FUNCTION IF EXISTS petinos.auth_login(text);
DROP FUNCTION IF EXISTS petinos.auth_share(text);

DO $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT ns.nspname AS sch, c.relname AS tbl
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE p.polname = 'tenant_isolation'
       AND ns.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
     ORDER BY ns.nspname, c.relname
  LOOP
    EXECUTE format('ALTER POLICY tenant_isolation ON %I.%I USING ((current_tenant() IS NULL) OR (tenant_id = current_tenant()))', r.sch, r.tbl);
    n := n + 1;
  END LOOP;
  RAISE NOTICE '已回滚 % 张表为 fail-open', n;
END $$;

COMMIT;
