/* 081：把 WITH CHECK 也收成严格相等 —— 074 只改了 USING，写入面还留着后门。
 *
 * ── 074 做了什么，漏了什么 ──────────────────────────────────────────
 * 074 把策略从
 *     USING      ((current_tenant() IS NULL) OR tenant_id = current_tenant())
 * 改成
 *     USING      (tenant_id = current_tenant())
 * 但它只写了 `ALTER POLICY ... USING (...)`，**没有写 WITH CHECK**。
 * ALTER POLICY 的两个子句是各自独立的：只给 USING，WITH CHECK 原样保留。
 * 而它末尾的自检也只查 polqual（USING），于是整件事看起来干净。
 *
 * 结果是一半的 fail-closed：
 *     USING      严格 → 没设上下文时**读**不到任何行（074 的成果，真实有效）
 *     WITH CHECK 宽松 → 没设上下文时**写**得进任何租户（这次要补的洞）
 *
 * 后果不是"看得到别人"，而是"能往别人家里塞东西"：一条漏设上下文的 INSERT
 * 会落在 tenant-demo 以外的租户下，而且落进去之后连自己都读不回来
 * （USING 是严格的）—— 这种数据损坏最难追，因为它不报错、不可见、只污染。
 *
 * 实测（sandbox，2026-11-02）：54 条 tenant_isolation 策略的 polwithcheck 里
 * 都带 IS NULL 分支，跨 petinos / petin_core 两个 schema。
 *
 * ── 为什么这是安全的 ────────────────────────────────────────────────
 * 应用层所有写路径本来就必须先有租户上下文：USING 严格意味着"读不到"，
 * 而绝大多数写入是"先读后写"（RETURNING、UPDATE ... WHERE），
 * 读不到就写不下去。所以真正依赖 WITH CHECK 放行的路径，在 074 之后
 * 早就是坏的 —— 这条只是让失败更早、更明确，不会让能用的路径变不能用。
 *
 * 无上下文的合法写入由 SECURITY DEFINER 引导函数承担（074 的 auth_*、079 的
 * automation_tenants），不靠给每张表开口子。
 *
 * ── 幂等 ────────────────────────────────────────────────────────────
 * 只动 polwithcheck 里真的带 IS NULL 的那几条。已经是严格相等的库跑它什么也不做，
 * 生产 entrypoint 的 RUN_MIGRATIONS=1 全量重放不会因此起不来。
 */
BEGIN;

DO $$
DECLARE r record; n int := 0; names text := '';
BEGIN
  FOR r IN
    SELECT ns.nspname AS sch, c.relname AS tbl
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE p.polname = 'tenant_isolation'
       AND ns.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
       AND p.polwithcheck IS NOT NULL
       AND pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%IS NULL%'
     ORDER BY ns.nspname, c.relname
  LOOP
    /* 函数名写全限定：ALTER POLICY 走的是当前会话的 search_path，
       而调用方（psql / entrypoint）的 search_path 不一定是 petinos。 */
    EXECUTE format(
      'ALTER POLICY tenant_isolation ON %I.%I WITH CHECK (tenant_id = petinos.current_tenant())',
      r.sch, r.tbl);
    names := names || r.sch || '.' || r.tbl || ' ';
    n := n + 1;
  END LOOP;

  IF n = 0 THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation') THEN
      RAISE EXCEPTION '库里没有任何 tenant_isolation 策略，迁移中止（表结构可能已变）';
    END IF;
    RAISE NOTICE 'WITH CHECK 无需变更：已是严格相等（重复执行）';
  ELSE
    RAISE NOTICE 'WITH CHECK 已收紧到 % 张表：%', n, names;
  END IF;
END $$;

/* 自检：任何一条 tenant_isolation 策略都不许在 WITH CHECK 或 USING 里留 NULL 分支。
 * 迁移"报成功但没改"比失败更难发现，所以这里必须抛异常而不是 NOTICE。 */
DO $$
DECLARE bad int; names text;
BEGIN
  SELECT count(*), string_agg(ns.nspname || '.' || c.relname, ' ')
    INTO bad, names
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE p.polname = 'tenant_isolation'
     AND (pg_get_expr(p.polqual, p.polrelid) LIKE '%IS NULL%'
          OR pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%IS NULL%');
  IF bad > 0 THEN
    RAISE EXCEPTION '仍有 % 张表保留 NULL 放行分支：%，迁移失败', bad, names;
  END IF;
END $$;

COMMIT;
