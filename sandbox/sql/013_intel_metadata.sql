-- 013: 信源分级元数据（Tier1 / Tier2、xlsx 等级、采集方式）
ALTER TABLE petinos.intel_sources ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS intel_sources_tier_idx ON petinos.intel_sources(tier);
