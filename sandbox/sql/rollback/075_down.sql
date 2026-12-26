-- 075 回滚：收回给 petinos_app 的写权限。
--
-- ⚠️ 顺序有要求：**先把应用账号切回 petinos，再跑这个**。
-- petinos_app 现在是线上应用实际使用的角色，直接 REVOKE 会让它在下一笔写入时
-- 报 permission denied（读还能读，写立刻炸）。回滚 075 通常意味着"要退回
-- bypassrls 的老状态"，那本来就该连账号一起退：
--     /opt/petinos/deploy/docker-compose.prod.yml 里 PGUSER 改回 petinos
--     docker compose -f docker-compose.prod.yml up -d app
--
-- 仅仅想撤销授权、仍要保留 petinos_app 的话，不要跑这个文件。

BEGIN;

-- 恢复到 046 时期的权限形状：petin_core 只读、序列不给、无默认权限
REVOKE INSERT, UPDATE, DELETE ON
  petin_core.companies,
  petin_core.contacts,
  petin_core.quotes,
  petin_core.quote_lines
FROM petinos_app;

REVOKE USAGE ON SEQUENCE petin_core.quote_lines_id_seq FROM petinos_app;

REVOKE DELETE ON
  petinos.doc_no_seq,
  petinos.intel_runs,
  petinos.quote_versions,
  petinos.sync_runs
FROM petinos_app;

ALTER DEFAULT PRIVILEGES FOR ROLE petinos IN SCHEMA petinos, petin_core
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM petinos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE petinos IN SCHEMA petinos, petin_core
  REVOKE USAGE, SELECT ON SEQUENCES FROM petinos_app;

COMMIT;
