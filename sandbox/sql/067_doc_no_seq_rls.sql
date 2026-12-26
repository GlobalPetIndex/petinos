-- 067 · 单据号序列补 RLS
--
-- 063 建这张表时给了 tenant_id 却没开行级安全，是漏的：RLS 自检脚本
-- （app/tests/rls.sh 第 5 步「全表扫描」）当场指着它报了出来。
--
-- 后果不算大但要修：petinos.doc_no_seq 存的是每个租户每种单据类型的当日流水号。
-- 没有 RLS 时，应用角色能读到别人家的取号进度，也能把别人的 last_no 改小 ——
-- 后者会让两家客户拿到同一个单据号。单据号重复在报关和收汇环节是要解释的。
--
-- 策略与 065 payment_schedule 完全一致：current_tenant() 为 NULL 时不限制
-- （后台任务、迁移、运维脚本没有租户上下文），有上下文就只认自己那一行。

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema = 'petinos' AND table_name = 'doc_no_seq') THEN
    ALTER TABLE petinos.doc_no_seq ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tenant_isolation ON petinos.doc_no_seq;
    CREATE POLICY tenant_isolation ON petinos.doc_no_seq
      FOR ALL
      USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
      WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant());
  END IF;
END $$;

COMMIT;

-- 自检：应该看到 rowsecurity = true 且有一条 tenant_isolation 策略。
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'petinos.doc_no_seq'::regclass;
--   SELECT polname FROM pg_policy WHERE polrelid = 'petinos.doc_no_seq'::regclass;
