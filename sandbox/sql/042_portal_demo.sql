-- 042 客户门户演示数据
--
-- 为什么必须先补组织关系：客户要看到"业务的直属主管"，而生产 users 里
-- manager_id 和 title 全是空 —— 没有主管链就无处可取。按真实岗位补：
--   Admin User（销售） → 直属主管 Linda Zhou（销售经理）
--
-- 幂等：UPDATE 只在空值时写；INSERT 用 WHERE NOT EXISTS。

-- 1) 组织关系 ---------------------------------------------------------------
UPDATE petinos.users SET title = '销售经理' WHERE id = 'user-linda' AND COALESCE(title,'') = '';
UPDATE petinos.users SET title = '销售'     WHERE id = 'user-scott' AND COALESCE(title,'') = '';
UPDATE petinos.users SET manager_id = 'user-linda'
 WHERE id = 'user-scott' AND manager_id IS NULL
   AND EXISTS (SELECT 1 FROM petinos.users m WHERE m.id = 'user-linda');

-- 2) 共享商品库（客户能看、不能下载） ---------------------------------------
INSERT INTO petinos.catalogs (tenant_id, name, kind, filename, row_count, status)
SELECT 'tenant-demo', '宠物用品目录 2026Q4', 'price_list', '(seed)', 6, 'ready'
 WHERE NOT EXISTS (SELECT 1 FROM petinos.catalogs WHERE tenant_id='tenant-demo' AND name='宠物用品目录 2026Q4');

INSERT INTO petinos.catalog_items (catalog_id, sku, name, spec, price, currency, moq, carton)
SELECT c.id, v.sku, v.name, v.spec, v.price, 'USD', v.moq, v.carton
  FROM petinos.catalogs c,
       (VALUES
         ('LEASH-014',   '反光尼龙牵引绳 1.5m', '1.5m / 4 色',   1.42::numeric, 500,  '60 pcs/ctn'),
         ('HARNESS-001', '反光尼龙胸背',        'S/M/L/XL',      3.85::numeric, 500,  '40 pcs/ctn'),
         ('BOWL-009',    '不锈钢双碗',          '2×450ml',       0.96::numeric, 1000, '24 pcs/ctn'),
         ('TRAVEL-022',  '折叠航空箱',          'M / L',         2.60::numeric, 300,  '10 pcs/ctn'),
         ('TOY-118',     '天然橡胶咬胶',        '6cm / 8cm',     0.58::numeric, 2000, '100 pcs/ctn'),
         ('BED-204',     '可拆洗宠物窝',        'M / L / XL',   14.20::numeric, 120,  '6 pcs/ctn')
       ) AS v(sku,name,spec,price,moq,carton)
 WHERE c.tenant_id='tenant-demo' AND c.name='宠物用品目录 2026Q4'
   AND NOT EXISTS (SELECT 1 FROM petinos.catalog_items i WHERE i.catalog_id=c.id AND i.sku=v.sku);

-- 3) 一条真实报价的客户分享线 ------------------------------------------------
-- Q-2025-0110 状态 approved，可直接分享；sales_user_id 指向 Scott，客户才能看到
-- Scott 与他的主管 Linda。token 固定，便于验收脚本与人工复核。
INSERT INTO petinos.quote_shares (tenant_id, quote_id, token, expires_at, created_by,
                                  catalog_id, sales_user_id, allow_pdf, customer_name)
SELECT 'tenant-demo', 'Q-2025-0110', 'demo-portal-2026', now() + interval '14 days', 'Admin User',
       (SELECT id FROM petinos.catalogs WHERE tenant_id='tenant-demo' AND name='宠物用品目录 2026Q4' LIMIT 1),
       'user-scott', false, 'Leashes and Paws'
 WHERE NOT EXISTS (SELECT 1 FROM petinos.quote_shares WHERE token='demo-portal-2026');

-- 4) 对话开场（让客户一进来就明白这条线是跟谁在聊） --------------------------
INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
SELECT 'tenant-demo', s.id, 'sales', 'Admin User',
       '你好，报价与目录都在这个页面里。数量可以直接加减，价格按原报价执行；改完提交，我这边确认后出正式版本。'
  FROM petinos.quote_shares s
 WHERE s.token='demo-portal-2026'
   AND NOT EXISTS (SELECT 1 FROM petinos.portal_messages m WHERE m.share_id=s.id);
