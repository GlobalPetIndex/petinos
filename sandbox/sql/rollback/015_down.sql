DELETE FROM petinos.factory_audits WHERE report_no IN ('BSCI-2025-A','SEDEX-2026-A','CTPAT-2025-B');
DELETE FROM petinos.test_reports WHERE report_no IN ('SGS-2026-H001','SGS-2025-H001','BV-2025-L003');
DELETE FROM petinos.test_requirements WHERE product_id IN (SELECT id FROM petinos.compliance_products WHERE sku IN ('HARNESS-001','TRAVEL-022','LED-HARNESS-003'));
DELETE FROM petinos.compliance_products WHERE sku IN ('HARNESS-001','TRAVEL-022','LED-HARNESS-003');
