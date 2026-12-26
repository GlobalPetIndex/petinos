-- 092 本地免登录选管理员：RLS fail-closed 下 bootstrap 请求还没有租户上下文，
-- 直接查 users 会得到 0 行（和 auth_login 当初踩的是同一个坑）。
-- 这里用 SECURITY DEFINER 把"选本机管理员"封成函数，跟 auth_login 同安全模型。

CREATE OR REPLACE FUNCTION petinos.auth_local_admin()
RETURNS TABLE (id text, tenant_id text, email text, name text, role text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
  SELECT u.id, u.tenant_id, u.email, u.name, u.role
    FROM petinos.users u
   WHERE u.status = 'active' AND u.role = 'admin'
   ORDER BY CASE WHEN u.email = 'admin@example.com' THEN 0 ELSE 1 END, u.created_at
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION petinos.auth_local_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.auth_local_admin() TO petinos_app;

DO $$
DECLARE v_secdef text; v_grant text;
BEGIN
  SELECT p.prosecdef::text INTO v_secdef
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='petinos' AND p.proname='auth_local_admin' AND p.pronargs=0;
  SELECT has_function_privilege('petinos_app','petinos.auth_local_admin()','EXECUTE')::text INTO v_grant;
  IF v_secdef IS DISTINCT FROM 'true' OR v_grant IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '092 自检失败：secdef=% grant=%', v_secdef, v_grant;
  END IF;
END $$;
