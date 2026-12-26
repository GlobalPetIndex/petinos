-- 089：补建 gcx_companies 表（官网可见度检查引擎的源头表，088 迁移时遗漏）
--
-- 背景：官网可见度检查引擎（/api/visibility/check）维护三张表：
--   companies（被检查的公司主体）
--   visibility_checks（每平台每次探测的原始结果，引用 company_id）
--   geo_score_snapshots（GEO 综合评分快照，引用 company_id）
-- 088 迁移时迁入了 visibility_checks → gcx_visibility_checks 和
--   geo_score_snapshots → gcx_geo_score_snapshots，却漏了 companies 这张源头表。
-- 结果：两张 gcx 表里的 company_id 是悬空引用，可见度检查引擎无法落地。
--
-- 官网 companies 字段：id / name(unique) / industry / country / created_at。
-- 与 PetInOS 已有表无冲突（PetInOS 的 company 概念在 gpi_master/gpi_index 里，
-- 语义是「全球宠物行业企业名录」，这里 gcx_companies 是「做 GEO 可见度检查的
-- 目标主体」，通常是用户自己的品牌/公司，两者不同，不合并）。

BEGIN;

CREATE TABLE IF NOT EXISTS petinos.gcx_companies (
  id          integer      PRIMARY KEY,
  tenant_id   text         NOT NULL DEFAULT 'tenant-demo',
  name        varchar(255) NOT NULL,
  industry    varchar(120) NOT NULL DEFAULT 'pet',
  country     varchar(80)  NOT NULL DEFAULT 'Global',
  created_at  timestamptz  NOT NULL DEFAULT now()
);

ALTER TABLE petinos.gcx_companies ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='petinos' AND tablename='gcx_companies' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON petinos.gcx_companies
      FOR ALL USING (tenant_id = petinos.current_tenant())
      WITH CHECK (tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.gcx_companies TO petinos_app;

-- 自检：策略必须 fail-closed，不带 IS NULL 后门。
DO $$
DECLARE n int; bad int; names text;
BEGIN
  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname='petinos' AND tablename='gcx_companies';
  IF n < 1 THEN RAISE EXCEPTION '089 自检失败：gcx_companies 无策略'; END IF;
  SELECT count(*), string_agg(tablename, ' ') INTO bad, names FROM pg_policies
   WHERE schemaname='petinos' AND tablename='gcx_companies'
     AND (coalesce(qual,'') LIKE '%IS NULL%' OR coalesce(with_check,'') LIKE '%IS NULL%');
  IF bad > 0 THEN RAISE EXCEPTION '089 自检失败：策略带 IS NULL 后门：%', names; END IF;
  RAISE NOTICE '089 OK：gcx_companies 建表 + RLS fail-closed';
END $$;

COMMIT;
