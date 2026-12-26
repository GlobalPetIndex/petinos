-- 039 · 船务演示数据（幂等）
--
-- 五条覆盖五种处境，且故意把三类风险都铺出来，让「今天」与风险中心有东西可测：
--   shp-101 计划中、ETD 5 天后、没订舱            → etd_no_booking（中）
--   shp-102 已订舱、ETD 已过 3 天仍未离港          → overdue_departure（高）
--   shp-103 已离港、有甩柜异常                    → exception（高）
--   shp-104 已到港 20 天、没清关                  → clearance_pending（中）
--   shp-105 已派送，全部日期齐全                  → 无风险（对照组）
--
-- 装箱明细用真实量级：40HQ 标称 76.4 m³、载重 26 t。shp-101 是 220 箱 22.4 m³
-- （利用率 29%，宠物用品泡货偏多、常常装不满柜，这是常态而不是缺陷）；
-- shp-102 是 60 箱 22.8 m³（单箱 0.38 m³ 的大件，箱数少但占位）。

INSERT INTO petinos.shipments
  (id, tenant_id, shipment_no, order_id, quote_id, mode, container_type, booking_no, so_no,
   carrier, forwarder, pol, pod, etd, eta, atd, ata, cut_off, docs_cut_off,
   cleared_at, delivered_at, status, freight, surcharges, insurance, dest_charges, currency,
   exception, exception_at, notes, created_by,
   stage_entered_at, created_at, updated_at)
VALUES
  ('shp-101','tenant-demo','SHP-20261105-01','order-0031','Q-2026-0148','sea','40HQ','','',
   'Maersk','Ningbo Global','Ningbo','Hamburg',
   current_date + 5, current_date + 33, NULL, NULL, current_date + 2, current_date + 1,
   NULL, NULL,'planning',
   1850, 240, 95, 420,'USD','', NULL,
   '客户要求 12 月中前到仓，ETD 不能再滑','admin@example.com',
   now() - interval '6 days', now() - interval '6 days', now() - interval '2 days'),

  ('shp-102','tenant-demo','SHP-20261021-02','SO-2025-0110','Q-2025-0110','sea','40HQ','BK-4471902','SO-88213',
   'COSCO','Sinotrans','Ningbo','Los Angeles',
   current_date - 3, current_date + 18, NULL, NULL, current_date - 5, current_date - 6,
   NULL, NULL,'booked',
   2400, 310, 120, 560,'USD','', NULL,
   '船公司通知改配下一班，等新 SO','admin@example.com',
   now() - interval '9 days', now() - interval '9 days', now() - interval '3 days'),

  ('shp-103','tenant-demo','SHP-20261012-03',NULL,NULL,'sea','20GP','BK-4460117','SO-88044',
   'Evergreen','Kerry Logistics','Shanghai','Busan',
   current_date - 12, current_date + 3, current_date - 11, NULL, current_date - 14, current_date - 15,
   NULL, NULL,'departed',
   980, 150, 60, 210,'USD','甩柜：原船爆舱，顺延一周，客户已口头同意', now() - interval '2 days',
   '','admin@example.com',
   now() - interval '11 days', now() - interval '14 days', now() - interval '2 days'),

  ('shp-104','tenant-demo','SHP-20260918-04','order-0031',NULL,'sea','20GP','BK-4401220','SO-87120',
   'ONE','DHL Global Forwarding','Ningbo','Rotterdam',
   current_date - 32, current_date - 20, current_date - 31, current_date - 19, current_date - 34, current_date - 35,
   NULL, NULL,'arrived',
   1120, 180, 70, 240,'EUR','', NULL,
   '等客户提供 EORI 后才能清关','admin@example.com',
   now() - interval '19 days', now() - interval '32 days', now() - interval '19 days'),

  ('shp-105','tenant-demo','SHP-20260815-05','SO-2025-0110',NULL,'sea','40GP','BK-4310880','SO-86530',
   'Hapag-Lloyd','Sinotrans','Ningbo','Vancouver',
   current_date - 58, current_date - 38, current_date - 58, current_date - 37, current_date - 60, current_date - 61,
   current_date - 34, current_date - 31,'delivered',
   2050, 260, 90, 380,'USD','', NULL,
   '已签收，POD 归档','admin@example.com',
   now() - interval '31 days', now() - interval '58 days', now() - interval '31 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO petinos.shipment_lines
  (tenant_id, shipment_id, line_no, sku, description, qty, cartons, qty_per_carton, cbm_per_carton, gross_kg_per_carton)
VALUES
  ('tenant-demo','shp-101',1,'PET-LEASH-12','反光狗绳 12mm', 9600, 0, 60, 0.095, 11.5),
  ('tenant-demo','shp-101',2,'PET-HARNESS-M','胸背 M 码', 2400, 0, 40, 0.120, 9.8),
  ('tenant-demo','shp-102',1,'PET-BED-L','宠物窝 L', 1200, 0, 20, 0.380, 8.4),
  ('tenant-demo','shp-103',1,'PET-BOWL-S','不锈钢碗 S', 6000, 0, 100, 0.055, 12.0),
  ('tenant-demo','shp-104',1,'PET-TOY-ROPE','棉绳玩具', 4800, 0, 80, 0.048, 7.2),
  ('tenant-demo','shp-105',1,'PET-CLIPPER','指甲剪', 5000, 0, 100, 0.032, 6.5)
ON CONFLICT (shipment_id, line_no) DO NOTHING;

-- 合计值由明细汇总（与运行时的重算逻辑同一公式），避免种子数据与代码打架
UPDATE petinos.shipments s SET
  packages = agg.cartons,
  cbm = agg.cbm,
  gross_weight = agg.kg
FROM (
  SELECT shipment_id,
         SUM(ctn)::int                        AS cartons,
         ROUND(SUM(ctn * cbm_per_carton), 3)  AS cbm,
         ROUND(SUM(ctn * gross_kg_per_carton), 2) AS kg
    FROM (
      SELECT l.*,
             CASE WHEN l.qty_per_carton > 0
                  THEN CEIL(l.qty::numeric / l.qty_per_carton)
                  ELSE l.cartons END AS ctn
        FROM petinos.shipment_lines l
       WHERE l.shipment_id LIKE 'shp-10%'
    ) t
   GROUP BY shipment_id
) agg
WHERE s.id = agg.shipment_id;
