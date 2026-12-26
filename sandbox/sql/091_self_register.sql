-- 091 自助注册：网站自己的注册路由所需的最小数据库能力。
--
-- 设计约束（与 SSO 迁移 076/077 同一套 fail-closed 原则）：
--   1. 注册发生在"还没有会话、还没有租户上下文"的时刻，普通查询在 RLS
--      fail-closed 下看不到任何行。所以建租户+首用户必须走 SECURITY DEFINER。
--   2. 每个新账号拿到**自己的租户**，不是塞进 tenant-demo —— 否则所有人
--      互相看得见对方的商机、客户和邮件。
--   3. email 在 users 上是 UNIQUE，函数里先显式判重，给出可读错误而不是
--      让 UNIQUE 约束抛 23505 把 500 返回给前端。
--   4. 首用户角色固定 admin（自己租户的管理员），不能由请求方指定 role。

CREATE OR REPLACE FUNCTION petinos.auth_register(
  p_email text, p_name text, p_password_hash text, p_company text DEFAULT ''
) RETURNS TABLE (id text, tenant_id text, email text, name text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, petinos AS $$
DECLARE
  v_email text := lower(btrim(p_email));
  v_name  text := btrim(coalesce(p_name, ''));
  v_company text := btrim(coalesce(p_company, ''));
  v_user_id text;
  v_tenant_id text;
  v_tenant_name text;
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' THEN
    RAISE EXCEPTION '邮箱格式不对' USING ERRCODE = '22023';
  END IF;
  IF v_name = '' THEN
    v_name := split_part(v_email, '@', 1);
  END IF;
  IF length(v_name) > 120 THEN
    v_name := left(v_name, 120);
  END IF;

  IF EXISTS (SELECT 1 FROM petinos.users u WHERE lower(u.email) = v_email) THEN
    RAISE EXCEPTION '这个邮箱已经注册过了，请直接登录' USING ERRCODE = '23505';
  END IF;

  v_tenant_name := CASE WHEN v_company = '' THEN v_name || ' 的工作台' ELSE left(v_company, 200) END;
  v_user_id := 'usr-' || replace(gen_random_uuid()::text, '-', '');
  v_tenant_id := 'tenant-' || replace(gen_random_uuid()::text, '-', '');

  INSERT INTO petinos.tenants (id, name, plan)
    VALUES (v_tenant_id, v_tenant_name, 'local');

  INSERT INTO petinos.users (id, tenant_id, email, name, role, password_hash, status)
    VALUES (v_user_id, v_tenant_id, v_email, v_name, 'admin', p_password_hash, 'active');

  INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
    VALUES (v_tenant_id, 'user', v_user_id, 'user.self_registered',
            jsonb_build_object('email', v_email, 'company', v_company), 'system');

  RETURN QUERY SELECT v_user_id, v_tenant_id, v_email, v_name, 'admin'::text;
END;
$$;

REVOKE ALL ON FUNCTION petinos.auth_register(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION petinos.auth_register(text, text, text, text) TO petinos_app;

-- 自检：函数必须是 SECURITY DEFINER，且 petinos_app 有执行权。
-- fail-closed 下少了任何一条，注册都会以"表不存在/权限不足"失败。
DO $$
DECLARE v_secdef text; v_grant text;
BEGIN
  SELECT p.prosecdef::text INTO v_secdef
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname='petinos' AND p.proname='auth_register' AND p.pronargs=4;
  SELECT has_function_privilege('petinos_app', 'petinos.auth_register(text,text,text,text)', 'EXECUTE')::text
    INTO v_grant;
  IF v_secdef IS DISTINCT FROM 'true' OR v_grant IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '091 注册函数自检失败：secdef=% grant=%', v_secdef, v_grant;
  END IF;
END $$;
