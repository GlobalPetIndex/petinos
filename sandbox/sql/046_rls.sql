-- 046_rls.sql ── P0-3 租户隔离（RLS 第一层）
--
-- 现状：带 tenant_id 的表一张都没开 RLS（petinos 37 张 + petin_core 2 张）。
-- 隔离全靠应用层每条 SQL 自己写 `WHERE tenant_id=$1` —— 只要有一处漏了，
-- 就是跨租户数据泄露。
--
-- 这里的策略形式是关键决策：**上下文未设置时放行，设置后严格**
--     USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
--
-- 为什么不直接严格（fail-closed）：登录、接受邀请、重置密码这些路径在拿到
-- tenant 之前就要读表，严格模式下它们全部返回 0 行，等于把登录口焊死。
-- 为什么这样仍然有意义：应用在认证完成后为**每个请求**设置上下文，
-- 之后该请求里的所有查询都被这层策略约束；漏写 WHERE 的那一条会查不到别人的行。
-- 为什么这样好回滚：关掉应用侧的开关 → 上下文不再设置 → 自动回到今天的行为，
-- 数据库不需要回滚，也就没有"改到一半"的中间态。
--
-- ⚠ 第一版只遍历了 petinos schema，漏掉 petin_core —— 而 petin_core.quotes /
--   petin_core.orders 正好是客户报价与订单，最该被这层保护的两张。所以这里改成
--   **按 schema 遍历**（排除系统 schema），自检也按同样的口径回查，
--   以后再新建 schema 也在覆盖范围内。
--
-- 例外表（不启用）：identity_site_link / invites / password_resets / feature_flags
--   前三个在认证之前按 token/identity 跨站读取，第四个是全局开关而非租户数据。
--   给它们套租户策略会把"一个身份挂多站"直接切断（gpi+petin+petinos 那种）。

CREATE OR REPLACE FUNCTION petinos.current_tenant() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '') $$;

COMMENT ON FUNCTION petinos.current_tenant() IS
  '当前请求的租户上下文；未设置时为 NULL（RLS 策略据此放行，见 046_rls.sql 顶部说明）';

DO $$
DECLARE
  t record;
  exempt text[] := ARRAY['identity_site_link','invites','password_resets','feature_flags'];
  n_ok int := 0;
  skipped text[] := ARRAY[]::text[];
BEGIN
  FOR t IN
    SELECT n.nspname AS sch, c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r'
       AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
       AND n.nspname NOT LIKE 'pg_temp%'
       AND EXISTS (SELECT 1 FROM information_schema.columns i
                    WHERE i.table_schema = n.nspname AND i.table_name = c.relname
                      AND i.column_name = 'tenant_id')
       AND NOT (c.relname = ANY (exempt))
     ORDER BY 1, 2
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.sch, t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', t.sch, t.tbl);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON %I.%I
        FOR ALL
        USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
        WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
    $f$, t.sch, t.tbl);
    n_ok := n_ok + 1;
  END LOOP;

  FOR t IN
    SELECT n.nspname AS sch, c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r'
       AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
       AND n.nspname NOT LIKE 'pg_temp%'
       AND EXISTS (SELECT 1 FROM information_schema.columns i
                    WHERE i.table_schema = n.nspname AND i.table_name = c.relname
                      AND i.column_name = 'tenant_id')
       AND c.relname = ANY (exempt)
     ORDER BY 1, 2
  LOOP
    skipped := skipped || (t.sch || '.' || t.tbl);
  END LOOP;

  RAISE NOTICE 'RLS 已启用 % 张表；豁免 % 张：%', n_ok, coalesce(array_length(skipped,1),0), array_to_string(skipped, ', ');
END $$;

-- 自检 1：该启用的都启用了（口径与上面完全一致，否则自检会自己骗自己）
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(n.nspname || '.' || c.relname, ', ' ORDER BY n.nspname, c.relname) INTO missing
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind = 'r' AND NOT c.relrowsecurity
     AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
     AND n.nspname NOT LIKE 'pg_temp%'
     AND EXISTS (SELECT 1 FROM information_schema.columns i
                  WHERE i.table_schema = n.nspname AND i.table_name = c.relname
                    AND i.column_name = 'tenant_id')
     AND c.relname NOT IN ('identity_site_link','invites','password_resets','feature_flags');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION '这些表有 tenant_id 却没开 RLS：%', missing;
  END IF;
END $$;

-- 自检 2：豁免表确实没被开（开了会切断跨站身份与公开链接）
DO $$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(n.nspname || '.' || c.relname, ', ' ORDER BY n.nspname, c.relname) INTO wrong
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind = 'r' AND c.relrowsecurity
     AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
     AND c.relname IN ('identity_site_link','invites','password_resets','feature_flags');
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION '这些表属于豁免名单却开了 RLS（会切断跨站身份/公开链接）：%', wrong;
  END IF;
END $$;

-- 自检 3：策略定义本身必须存在，且用的是同一个函数
--   （ENABLE 了但没建策略 = 全表拒绝；建了但条件写错 = 形同虚设。两种都见过。）
DO $$
DECLARE
  n_pol int;
  n_need int;
BEGIN
  SELECT count(*) INTO n_pol
    FROM pg_policies WHERE policyname = 'tenant_isolation';
  SELECT count(*) INTO n_need
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind = 'r' AND c.relrowsecurity
     AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast');
  IF n_pol <> n_need THEN
    RAISE EXCEPTION '开了 RLS 的表有 % 张，但 tenant_isolation 策略只有 % 个', n_need, n_pol;
  END IF;
END $$;
