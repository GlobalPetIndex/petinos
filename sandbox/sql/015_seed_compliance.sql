-- 015: 合规台账演示数据（Mac 沙箱）
INSERT INTO petinos.compliance_products (company_id, sku, name, category, materials, markets, has_electronics, notes)
VALUES
 (NULL,'HARNESS-001','反光尼龙胸背','harness','尼龙织带/金属扣/反光条',ARRAY['US','EU'],false,'主力 SKU，客户要求 EN71 + REACH'),
 (NULL,'TRAVEL-022','可折叠旅行碗','travel','PP/硅胶',ARRAY['US','EU'],false,'食品接触材料'),
 (NULL,'LED-HARNESS-003','LED 发光胸背','harness','尼龙/PCBA/LED/锂电池',ARRAY['US','EU'],true,'含电池，需电池指令/EN60825')
ON CONFLICT (sku) DO NOTHING;

INSERT INTO petinos.test_requirements (product_id, market, customer, standard, test_items, sample_qty, lab, status, notes)
SELECT p.id, v.market, v.customer, v.standard, v.items, v.qty, v.lab, v.status, v.notes
FROM petinos.compliance_products p
JOIN (VALUES
 ('HARNESS-001','EU','Retailer A','EN71 + REACH','EN71-1/2/3, REACH SVHC, 15PAHs, AZO, Formaldehyde','3 pcs','SGS','available','2026 报告已覆盖黑色/蓝色'),
 ('HARNESS-001','US','Retailer A','CPSIA + CA Prop 65','Lead, Cadmium, Phthalates, Tracking Label','3 pcs','Intertek','required','客户 2027 上架，需补测'),
 ('TRAVEL-022','EU','Retailer B','LFGB + EN71','Food contact, PAHs, Phthalates, Migration','5 pcs','TUV','missing','食品接触报告未做'),
 ('LED-HARNESS-003','EU','Retailer C','CE + RoHS + EN71','EMC, RoHS, EN71, Battery 2006/66/EC, EN60825','5 pcs','BV','available','LED 等级测试风险高')
) AS v(sku, market, customer, standard, items, qty, lab, status, notes) ON p.sku = v.sku;

INSERT INTO petinos.test_reports (product_id, requirement_id, report_no, lab, standard, issue_date, expiry_date, models_covered, colors_covered, result, notes)
SELECT p.id, r.id, v.report_no, v.lab, v.standard, v.issue, v.expiry, v.models, v.colors, v.result, v.notes
FROM (VALUES
 ('HARNESS-001','EU','SGS-2026-H001','SGS','EN71 + REACH',CURRENT_DATE-120,CURRENT_DATE+240,'HARNESS-001','black/blue','pass','有效'),
 ('HARNESS-001','EU','SGS-2025-H001','SGS','EN71 + REACH',CURRENT_DATE-400,CURRENT_DATE+15,'HARNESS-001','red','pass','15 天内到期，需更新'),
 ('LED-HARNESS-003','EU','BV-2025-L003','BV','CE + RoHS + EN71',CURRENT_DATE-450,CURRENT_DATE-15,'LED-HARNESS-003','black','pass','已过期，客户已暂停下单')
) AS v(sku, market, report_no, lab, standard, issue, expiry, models, colors, result, notes)
JOIN petinos.compliance_products p ON p.sku=v.sku
JOIN petinos.test_requirements r ON r.product_id=p.id AND r.market=v.market
ON CONFLICT (report_no) DO NOTHING;

INSERT INTO petinos.factory_audits (company_id, factory_name, audit_type, standard, audit_body, grade, issue_date, expiry_date, report_no, cap_status, notes)
VALUES
 (NULL,'合作工厂 A（匿名）','BSCI','BSCI 2.0','SGS','C',CURRENT_DATE-340,CURRENT_DATE+25,'BSCI-2025-A','closed','C 级，客户通常接受；25 天后到期'),
 (NULL,'合作工厂 A（匿名）','Sedex','SMETA 4P','Intertek','Orange',CURRENT_DATE-120,CURRENT_DATE+240,'SEDEX-2026-A','closed','橙色，可合作'),
 (NULL,'合作工厂 B（匿名）','C-TPAT','C-TPAT','客户审核','Pass',CURRENT_DATE-400,CURRENT_DATE-30,'CTPAT-2025-B','open','反恐报告过期，CAP 未关闭')
ON CONFLICT (report_no) DO NOTHING;
