-- 生产：让 petinos_app 具备"等价于当前 petinos 应用账号"的最小写权限。
--
-- 背景：应用一直用 petinos（superuser + BYPASSRLS + 表 owner），所以 56 条
-- tenant_isolation 策略从未生效。切到 petinos_app（rolsuper=f / rolbypassrls=f）
-- 之后策略才真正生效，但它的权限是按 046 那份清单配的，比真实用法窄。
-- 本脚本只补"应用确实会写、但当前没有权限"的那几项，不多给。
--
-- 已取证（生产，2026-11-01）：
--   petin_core.companies / contacts / quotes / quote_lines  缺 INSERT,UPDATE,DELETE
--   petin_core.quote_lines_id_seq                           缺 USAGE
--   petinos.doc_no_seq / intel_runs / quote_versions / sync_runs 缺 DELETE
-- 其余 60 张租户表 SELECT 全有，INSERT/UPDATE 只缺上述几张。

BEGIN;

-- 1) petin_core 的写入（server.mjs 会 UPDATE petin_core.quotes，导入/报价会 INSERT）
GRANT INSERT, UPDATE, DELETE ON
  petin_core.companies,
  petin_core.contacts,
  petin_core.quotes,
  petin_core.quote_lines
TO petinos_app;

-- 2) 序列：报价行自增
GRANT USAGE ON SEQUENCE petin_core.quote_lines_id_seq TO petinos_app;

-- 3) 几个"只有 DELETE 缺"的表（运行记录清理、报价版本、同步批次）
GRANT DELETE ON
  petinos.doc_no_seq,
  petinos.intel_runs,
  petinos.quote_versions,
  petinos.sync_runs
TO petinos_app;

-- 4) 将来新建的表/序列自动继承同样的权限。
--    不做这一步，下一次迁移加了新表，petinos_app 就要等到线上报错才发现没权限。
ALTER DEFAULT PRIVILEGES FOR ROLE petinos IN SCHEMA petinos, petin_core
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO petinos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE petinos IN SCHEMA petinos, petin_core
  GRANT USAGE, SELECT ON SEQUENCES TO petinos_app;

-- 5) 自检：补齐后仍然缺的，必须为空；非空就整笔回滚，不留"一半能用"的状态
--
-- 写法说明（踩过坑）：不能写成 `FROM (SELECT ... WHERE relkind='S') s WHERE NOT
-- has_sequence_privilege(...)`。Postgres 会把子查询展平，函数调用可能先于
-- relkind 过滤求值，于是对着 pg_toast_* 调用 has_sequence_privilege，直接报
-- `"pg_toast_16386" is not a sequence` 把整笔事务回滚掉。
-- 改成一进一出：先用只读 catalog 的查询（不含任何权限函数）把候选行取出来，
-- 再逐行判权限，求值顺序就固定了。
DO $$
DECLARE
  r record;
  bad text := '';
BEGIN
  FOR r IN
    SELECT n.nspname AS sch, c.relname AS rel, c.relkind AS kind, c.oid AS oid
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('petinos','petin_core')
       AND c.relkind IN ('r','S')
     ORDER BY n.nspname, c.relname
  LOOP
    IF r.kind = 'r' THEN
      IF NOT has_table_privilege('petinos_app', r.oid, 'SELECT')
      OR NOT has_table_privilege('petinos_app', r.oid, 'INSERT')
      OR NOT has_table_privilege('petinos_app', r.oid, 'UPDATE') THEN
        bad := bad || r.sch || '.' || r.rel || ' ';
      END IF;
    ELSE
      IF NOT has_sequence_privilege('petinos_app', r.oid, 'USAGE') THEN
        bad := bad || 'seq:' || r.sch || '.' || r.rel || ' ';
      END IF;
    END IF;
  END LOOP;

  IF bad <> '' THEN
    RAISE EXCEPTION 'petinos_app 仍有缺失权限，已回滚：%', bad;
  END IF;
  RAISE NOTICE 'petinos_app 权限自检通过：petinos/petin_core 全部表 SELECT+INSERT+UPDATE、全部序列 USAGE 均已具备';
END $$;

COMMIT;
