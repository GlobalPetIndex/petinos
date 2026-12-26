-- 067 down：撤掉单据号序列的 RLS
-- 只回滚结构。撤掉后应用角色能读到其它租户的取号进度，属于有意放松，确认再执行。

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema = 'petinos' AND table_name = 'doc_no_seq') THEN
    DROP POLICY IF EXISTS tenant_isolation ON petinos.doc_no_seq;
    ALTER TABLE petinos.doc_no_seq DISABLE ROW LEVEL SECURITY;
  END IF;
END $$;

COMMIT;
