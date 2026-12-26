-- 052_supplier_demo.sql ── 供应商中心演示数据（tenant-demo）
--
-- 目的只有一个：让「比价」有可比的东西。三家供应商、同一批品类、价格与 MOQ
-- 刻意错开，这样页面上能看出价差、起订量换价格、交期差异，而不是三行一样的数字。
--
-- 只在 accounts 里还没有供应商时插入。重复跑迁移不会叠加，也不会覆盖真实档案。

DO $$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM petinos.accounts
   WHERE tenant_id = 'tenant-demo' AND kind IN ('supplier','both');
  IF n > 0 THEN
    RAISE NOTICE '052: 已有 % 家供应商档案，跳过演示数据', n;
    RETURN;
  END IF;

  INSERT INTO petinos.accounts
    (id, tenant_id, kind, name, name_key, country, country_code, city, address,
     email, phone, business_type, categories, quality_score, quality_flags,
     certifications, employee_count, founded_year)
  VALUES
    ('acct-sup-nb', 'tenant-demo', 'supplier', 'Ningbo PetHome Furniture Co., Ltd.', 'ningbo pethome furniture',
     'China', 'CN', 'Ningbo', 'No.88 Jiangnan Road, Yinzhou, Ningbo, Zhejiang',
     'sales@pethome-demo.example.com', '+86 574 8888 1001', 'manufacturer',
     ARRAY['cat furniture','pet beds','wood products'], 86, ARRAY['website','certifications','address'],
     'BSCI, FSC', '201-500', 2009),
    ('acct-sup-sz', 'tenant-demo', 'supplier', 'Shenzhen AquaPaws Electronics Co., Ltd.', 'shenzhen aquapaws electronics',
     'China', 'CN', 'Shenzhen', 'Building C, Baoan Industrial Park, Shenzhen, Guangdong',
     'info@aquapaws-demo.example.com', '+86 755 6666 2002', 'manufacturer',
     ARRAY['pet water fountain','pet feeder','electronics'], 79, ARRAY['website','email','certifications'],
     'CE, RoHS, FCC', '51-200', 2015),
    ('acct-sup-yw', 'tenant-demo', 'both', 'Yiwu HappyTail Trading Co., Ltd.', 'yiwu happytail trading',
     'China', 'CN', 'Yiwu', 'Floor 3, International Trade City District 2, Yiwu, Zhejiang',
     'contact@happytail-demo.example.com', '+86 579 5555 3003', 'trader',
     ARRAY['pet toys','litter box','cat furniture','accessories'], 64, ARRAY['website','phone'],
     '', '11-50', 2018)
  ON CONFLICT (id) DO NOTHING;

  -- 三家报价：同一个品类给出不同价格 / MOQ / 交期，比价才有意义
  INSERT INTO petinos.supplier_quotes
    (id, tenant_id, supplier_id, quote_no, quote_date, valid_until, currency, incoterm,
     payment_terms, lead_time_days, status, source, notes, created_by)
  VALUES
    ('sq-nb-2601', 'tenant-demo', 'acct-sup-nb', 'PH-Q-260914', CURRENT_DATE - 12, CURRENT_DATE + 48,
     'USD', 'FOB Ningbo', 'T/T 30% deposit, 70% before shipment', 25, 'received', 'email',
     '猫爬架含剑麻柱三档，含托盘', 'demo'),
    ('sq-sz-2601', 'tenant-demo', 'acct-sup-sz', 'AP-Q-260915', CURRENT_DATE - 10, CURRENT_DATE + 50,
     'USD', 'FOB Shenzhen', 'T/T 30% deposit, 70% against B/L copy', 30, 'received', 'email',
     '饮水机含 USB 泵，报价含彩盒', 'demo'),
    ('sq-yw-2601', 'tenant-demo', 'acct-sup-yw', 'HT-Q-260916', CURRENT_DATE - 8, CURRENT_DATE + 52,
     'USD', 'FOB Ningbo', 'T/T 100% before shipment', 20, 'received', 'manual',
     '贸易商报价，可拼柜', 'demo')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO petinos.supplier_quote_lines
    (tenant_id, quote_id, sku, product_name, product_key, spec, hs_code, unit, moq, qty, unit_price, carton_qty, gw_per_carton, cbm_per_carton, remark)
  VALUES
    -- 猫爬架：工厂 18.50 / 贸易商 21.80，贸易商 MOQ 更低但单价高 17.8%
    ('tenant-demo', 'sq-nb-2601', 'CT-120', 'Cat Tree Tower 120cm', 'cat tree tower', '120cm, sisal posts, 3 levels', '4421100000', 'PCS', 200, 200, 18.5000, 1, 9.800, 0.1450, '含剑麻柱，托盘另计'),
    ('tenant-demo', 'sq-nb-2601', 'CT-160', 'Cat Tree Tower 160cm', 'cat tree tower', '160cm, sisal posts, 4 levels', '4421100000', 'PCS', 200, 500, 24.3000, 1, 12.500, 0.1980, '阶梯价：500 件'),
    ('tenant-demo', 'sq-yw-2601', 'CT-120T', 'Cat Tree Tower 120cm (trading)', 'cat tree tower', '120cm, 3 levels', '4421100000', 'PCS', 100, 100, 21.8000, 1, 9.600, 0.1420, '可拼柜，不能改色'),
    -- 饮水机：深圳工厂 6.40 / 义乌 7.10
    ('tenant-demo', 'sq-sz-2601', 'WF-2L', 'Smart Pet Water Fountain 2L', 'pet water fountain', '2L, USB pump, filter included', '8509809000', 'PCS', 500, 500, 6.4000, 12, 0.850, 0.0195, '含滤芯 1 只'),
    ('tenant-demo', 'sq-sz-2601', 'WF-3L', 'Smart Pet Water Fountain 3L', 'pet water fountain', '3L, USB pump, filter included', '8509809000', 'PCS', 300, 300, 7.9000, 8, 0.920, 0.0230, ''),
    ('tenant-demo', 'sq-yw-2601', 'WF-2LT', 'Smart Pet Water Fountain 2L (trading)', 'pet water fountain', '2L, USB pump', '8509809000', 'PCS', 300, 300, 7.1000, 12, 0.830, 0.0190, '无滤芯'),
    -- 猫砂盆：义乌更便宜但要 1000 起订
    ('tenant-demo', 'sq-nb-2601', 'LB-55', 'Enclosed Cat Litter Box 55cm', 'enclosed litter box', '55cm, PP, with scoop', '3924900000', 'PCS', 500, 500, 4.2000, 10, 0.640, 0.0320, ''),
    ('tenant-demo', 'sq-yw-2601', 'LB-55T', 'Enclosed Cat Litter Box 55cm (trading)', 'enclosed litter box', '55cm, PP, with scoop', '3924900000', 'PCS', 1000, 1000, 4.0500, 10, 0.620, 0.0310, '1000 件起订')
  ON CONFLICT DO NOTHING;

  -- 两张采购单：一张付了定金（部分欠款），一张只付了样品费（欠款大）
  INSERT INTO petinos.supplier_orders
    (id, tenant_id, supplier_id, po_no, order_date, expected_date, currency, incoterm,
     payment_terms, terms_days, deposit_pct, amount, status, source_quote_id, notes, created_by)
  VALUES
    ('spo-2601', 'tenant-demo', 'acct-sup-nb', 'PO-S-260901', CURRENT_DATE - 20, CURRENT_DATE + 35,
     'USD', 'FOB Ningbo', 'T/T 30% deposit, 70% before shipment', 30, 30, 3700.00, 'in_production',
     'sq-nb-2601', '猫爬架 120cm 200 件', 'demo'),
    ('spo-2602', 'tenant-demo', 'acct-sup-sz', 'PO-S-260902', CURRENT_DATE - 6, CURRENT_DATE + 44,
     'USD', 'FOB Shenzhen', 'T/T 30% deposit, 70% against B/L copy', 45, 30, 3200.00, 'placed',
     'sq-sz-2601', '饮水机 2L 500 件', 'demo')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO petinos.supplier_order_lines
    (tenant_id, order_id, sku, product_name, product_key, spec, unit, qty, unit_price, received_qty, remark)
  VALUES
    ('tenant-demo', 'spo-2601', 'CT-120', 'Cat Tree Tower 120cm', 'cat tree tower', '120cm, sisal posts, 3 levels', 'PCS', 200, 18.5000, 0, ''),
    ('tenant-demo', 'spo-2602', 'WF-2L', 'Smart Pet Water Fountain 2L', 'pet water fountain', '2L, USB pump, filter included', 'PCS', 500, 6.4000, 0, '')
  ON CONFLICT DO NOTHING;

  INSERT INTO petinos.supplier_payments
    (id, tenant_id, supplier_id, order_id, kind, amount, currency, method, paid_at, reference, note, created_by)
  VALUES
    ('spay-2601', 'tenant-demo', 'acct-sup-nb', 'spo-2601', 'deposit', 1110.00, 'USD', 'tt', CURRENT_DATE - 18, 'TT-2609-77120', '30% 定金', 'demo'),
    -- 样品费刻意不挂订单：它不属于任何一张 PO 的货款，挂上去会让那张单的
    -- 已付虚高、欠款虚低。页面上单独归到「未核销」。
    ('spay-2602', 'tenant-demo', 'acct-sup-sz', NULL, 'sample', 200.00, 'USD', 'paypal', CURRENT_DATE - 5, 'PP-2609-3321', '样品费（未核销到订单）', 'demo')
  ON CONFLICT (id) DO NOTHING;

  RAISE NOTICE '052: 供应商演示数据已写入（3 家档案 / 3 张报价 / 8 条明细 / 2 张采购单 / 2 笔付款）';
END $$;
