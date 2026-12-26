-- 054_down.sql ── 回滚 travel 品类映射
-- 注意：明细品名的修正是数据订正，不回滚（回滚会把客户看到的货名再改错一次）。
DELETE FROM petinos.hs_categories WHERE tenant_id = 'tenant-demo' AND category_key = 'travel';
