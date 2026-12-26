-- 040 · 租户偏好（规格 5.15）
--
-- tenants 原来只有 id/name/plan，设置页里的"默认币种 / 语言 / 时区 / 品牌"
-- 没有落点。这里补成列而不是塞一个 settings jsonb，理由是这三项会被
-- 报表、报价、时间显示反复读取，放进 jsonb 之后每次都要在 SQL 里解 JSON，
-- 还失去类型约束。品牌色与 logo 属于展示层，放 jsonb 也行，但它们同样是
-- 前端每次渲染都要用的，一并对齐成列更省事。

ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS currency   char(3) NOT NULL DEFAULT 'USD';
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS locale     text    NOT NULL DEFAULT 'zh-CN';
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS timezone   text    NOT NULL DEFAULT 'Asia/Shanghai';
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS logo_url   text    NOT NULL DEFAULT '';
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS brand_color text   NOT NULL DEFAULT '#0f6b57';
ALTER TABLE petinos.tenants ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN petinos.tenants.currency IS '默认报价/报表币种，不改变已有单据上的币种';
COMMENT ON COLUMN petinos.tenants.locale IS '界面语言，目前只有 zh-CN / en 两种文案资源';
COMMENT ON COLUMN petinos.tenants.timezone IS '日期与"今天"的判定基准，服务器一律存 UTC';
