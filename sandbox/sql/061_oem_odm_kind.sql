-- 061: OEM / ODM 分流
-- ─────────────────────────────────────────────────────────────────────────
-- 用户要的是「商品中台可以创建现货、OEM/ODM」三种，原来只有 stock + 一个笼统的
-- OEM 项目。OEM 和 ODM 的区别不在命名，在**设计归属**：
--   OEM 客户给图纸/品牌，我方按图生产 → 模具与图纸归客户，报价里不收开发费
--   ODM 我方出设计与方案，客户贴牌   → 开发费/模具费要单独报，单价口径也不同
-- 这两条在报价阶段就是两套算法，混成一个字段以后一定算错，所以加 kind 分开。

ALTER TABLE petinos.oem_projects
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'oem';

ALTER TABLE petinos.oem_projects
  DROP CONSTRAINT IF EXISTS oem_projects_kind_check;
ALTER TABLE petinos.oem_projects
  ADD CONSTRAINT oem_projects_kind_check CHECK (kind IN ('oem', 'odm'));

CREATE INDEX IF NOT EXISTS oem_projects_kind_idx
  ON petinos.oem_projects (tenant_id, kind);

COMMENT ON COLUMN petinos.oem_projects.kind IS
  'oem=客户品牌我方生产；odm=我方设计客户贴牌。开发费/模具费归属不同，报价口径不同。';
