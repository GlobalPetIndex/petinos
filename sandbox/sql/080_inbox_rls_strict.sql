/* 080：把收件箱两张表的 RLS 策略从 fail-open 改回 fail-closed。
 *
 * ── 为什么要有这一支 ────────────────────────────────────────────────
 * 078 建 inbox_messages / email_drafts 时，策略模板抄的是早期那种"宽容版"：
 *
 *     USING (current_tenant() IS NULL OR tenant_id = current_tenant())
 *
 * 语义是"没有租户上下文 ⇒ 看得见所有租户"。这在单租户演示里毫无感觉，
 * 但它把 fail-closed 变成了 fail-open：任何一个忘了包 withTenant() 的请求，
 * 拿到的不是空集，而是所有人的收件箱和草稿。
 *
 * 常规用例抓不到它 —— 它们都带着上下文跑，一路全绿。是 rls 套件第 5 步
 * 「不设上下文逐表 SELECT，必须 0 行」把它照出来的：
 *   email_drafts 无上下文可见 18 行、inbox_messages 可见 6 行。
 *
 * ── 为什么单独一支，而不是回改 078 ──────────────────────────────────
 * 078 可能已经在别的环境跑过了。回改历史迁移，会让"跑过 078 的库"和
 * "新跑的库"处于两种状态，而版本号相同 —— 那种不一致最难查。
 * 078 的模板也一并改掉了，新库直接就是对的；这一支负责把老库掰回来。
 *
 * 幂等：只动"策略里真的带 IS NULL"的那几条，已经是严格相等的库跑它什么也不做。
 */
DO $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT tablename, policyname
      FROM pg_policies
     WHERE schemaname = 'petinos'
       AND tablename IN ('inbox_messages', 'email_drafts')
       AND (coalesce(qual, '') LIKE '%IS NULL%' OR coalesce(with_check, '') LIKE '%IS NULL%')
  LOOP
    EXECUTE format('DROP POLICY %I ON petinos.%I', r.policyname, r.tablename);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON petinos.%I
        FOR ALL
        USING (tenant_id = petinos.current_tenant())
        WITH CHECK (tenant_id = petinos.current_tenant())
    $f$, r.tablename);
    n := n + 1;
    RAISE NOTICE '已将 petinos.% 的策略改为严格相等', r.tablename;
  END LOOP;
  IF n = 0 THEN
    RAISE NOTICE '080：没有需要修正的策略（本来就是严格相等）';
  ELSE
    RAISE NOTICE '080：修正了 % 张表', n;
  END IF;
END $$;

/* 自检：这两张表修完之后，USING 和 WITH CHECK 都必须严格相等。
 * 只报 NOTICE 是不够的 —— 迁移"成功"而策略仍然是宽的，正是这次要杜绝的形态。
 *
 * 范围只到这两张表：全库还有 54 张表的 WITH CHECK 带同样的 IS NULL 分支，
 * 那是 074 的另一个缺口（它只 ALTER 了 USING），由 081 统一收口。
 * 在这里一并断言全库，会让本迁移为不属于它的历史债报错。 */
DO $$
DECLARE c integer; names text;
BEGIN
  SELECT count(*), string_agg(tablename || '.' || policyname, ', ')
    INTO c, names
    FROM pg_policies
   WHERE schemaname = 'petinos'
     AND tablename IN ('inbox_messages', 'email_drafts')
     AND (coalesce(qual, '') LIKE '%IS NULL%' OR coalesce(with_check, '') LIKE '%IS NULL%');
  IF c > 0 THEN
    RAISE EXCEPTION '收件箱两张表仍有 % 条策略带 IS NULL 后门：%', c, names;
  END IF;
END $$;
