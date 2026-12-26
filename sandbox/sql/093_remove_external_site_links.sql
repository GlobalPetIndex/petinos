-- 093 彻底断开与 GlobalPetIndex / JustForPetStore 的外部站点联通。
--
-- 边界（重要，避免误删业务资产）：
--   ✅ 删：外部身份源的 SQL 函数（076/077 装的 auth_sso_*）
--   ✅ 删：外部同步的游标/运行记录（sync_state / sync_runs 中的 gpi_companies、jfps 行）
--   ✅ 删：外部身份冲突探针记录（identity_conflict 中 site='gpi'/'jfps'）
--   ❌ 留：petinos.gpi_master / gpi_index / gpi_contacts 里已落库的企业数据
--        —— 那是本地业务资产（98k+ 行，被商机选客/企业名录/笔记/日历/退信回写
--        共 32 处引用），不是"与外站的联通"。删掉会让工作台核心功能失效。
--
-- 执行前备份：/tmp/petinos-backup-auth/{sync_state,sync_runs,identity_conflict}.csv

-- 1) 外部身份源函数：业务代码已全部返回 410，这些函数没有任何活调用。
DROP FUNCTION IF EXISTS petinos.auth_sso_provision(text, text, text, text);
DROP FUNCTION IF EXISTS petinos.auth_sso_provision(text, text, text);
DROP FUNCTION IF EXISTS petinos.auth_sso_redeem(text, text, text, timestamptz);
DROP FUNCTION IF EXISTS petinos.auth_sso_lookup(text);

-- 2) 同步元数据：只删外部实体，保留其它实体（fx/inbox 等）的同步游标。
DELETE FROM petinos.sync_runs
 WHERE lower(entity) LIKE 'gpi%' OR lower(entity) LIKE 'jfps%';
DELETE FROM petinos.sync_state
 WHERE lower(entity) LIKE 'gpi%' OR lower(entity) LIKE 'jfps%';

-- 3) 身份冲突探针：这些都是"外站邮箱与本地邮箱撞车"的历史记录。
DELETE FROM petinos.identity_conflict
 WHERE lower(site) IN ('gpi', 'jfps', 'globalpetindex', 'justforpetstore');

-- 4) 自检：外部身份函数必须都已经不存在。
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
   WHERE ns.nspname='petinos' AND p.proname LIKE 'auth_sso_%';
  IF n <> 0 THEN
    RAISE EXCEPTION '093 自检失败：仍有 % 个外部 SSO 函数', n;
  END IF;
END $$;
