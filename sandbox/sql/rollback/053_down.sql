-- 053_down.sql ── 回滚 HS 编码表
-- 注意：products.hs_code 是新增列，回滚会连带丢掉已录入的 SKU 级归类。
-- 生产回滚前先 `\copy (SELECT sku, hs_code FROM petinos.products WHERE hs_code IS NOT NULL) TO ...`
DROP TABLE IF EXISTS petinos.hs_categories;
ALTER TABLE petinos.products DROP COLUMN IF EXISTS hs_code;
