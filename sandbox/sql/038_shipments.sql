-- 038 · 船务（规格 5.10）
--
-- 三件事决定了这张表长什么样：
--   1. 装柜的箱规来自工厂的装箱单，不来自商品主档。products 上没有 cbm/毛重字段
--      也不该有——同一个 SKU 换一次包装箱规就变了，所以箱规挂在 shipment_lines 上。
--   2. 柜型容量是硬约束。利用率 > 100% 不是"提示"，是装不进去，必须让系统算出来
--      而不是让人拿计算器估。
--   3. 状态推进要留痕。七个状态每个都带一个真实日期（订舱日/离港日/到港日/清关日/
--      派送日），没有日期就不算到达——否则"已到港"会变成一句谁都能点的按钮。
--
-- 容器容量取行业标称值（20GP 33.2 / 40GP 67.7 / 40HQ 76.4 CBM），
-- 有效装载率另算，不在这里打折——打折是业务判断，写死在库里会误导。

CREATE TABLE IF NOT EXISTS petinos.shipments (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL DEFAULT 'tenant-demo',
  shipment_no      text NOT NULL DEFAULT '',
  order_id         text REFERENCES petin_core.orders(id) ON DELETE SET NULL,
  quote_id         text REFERENCES petin_core.quotes(id) ON DELETE SET NULL,
  mode             text NOT NULL DEFAULT 'sea',
  container_type   text NOT NULL DEFAULT '',
  booking_no       text NOT NULL DEFAULT '',
  so_no            text NOT NULL DEFAULT '',
  carrier          text NOT NULL DEFAULT '',
  forwarder        text NOT NULL DEFAULT '',
  pol              text NOT NULL DEFAULT '',
  pod              text NOT NULL DEFAULT '',
  etd              date,
  eta              date,
  atd              date,
  ata              date,
  cut_off          date,
  docs_cut_off     date,
  cleared_at       date,
  delivered_at     date,
  status           text NOT NULL DEFAULT 'planning',
  packages         int NOT NULL DEFAULT 0,
  cbm              numeric(10,3) NOT NULL DEFAULT 0,
  gross_weight     numeric(12,2) NOT NULL DEFAULT 0,
  freight          numeric(12,2) NOT NULL DEFAULT 0,
  surcharges       numeric(12,2) NOT NULL DEFAULT 0,
  insurance        numeric(12,2) NOT NULL DEFAULT 0,
  dest_charges     numeric(12,2) NOT NULL DEFAULT 0,
  currency         char(3) NOT NULL DEFAULT 'USD',
  exception        text NOT NULL DEFAULT '',
  exception_at     timestamptz,
  notes            text NOT NULL DEFAULT '',
  created_by       text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  stage_entered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipments_status_chk CHECK (status IN ('planning','booked','stuffed','departed','arrived','cleared','delivered','cancelled')),
  CONSTRAINT shipments_mode_chk CHECK (mode IN ('sea','air','rail','express','land')),
  CONSTRAINT shipments_container_chk CHECK (container_type IN ('','20GP','40GP','40HQ','45HQ','LCL','AIR'))
);

CREATE TABLE IF NOT EXISTS petinos.shipment_lines (
  id                 bigserial PRIMARY KEY,
  tenant_id          text NOT NULL DEFAULT 'tenant-demo',
  shipment_id        text NOT NULL REFERENCES petinos.shipments(id) ON DELETE CASCADE,
  line_no            int NOT NULL,
  sku                text NOT NULL DEFAULT '',
  description        text NOT NULL DEFAULT '',
  qty                int NOT NULL DEFAULT 0,
  cartons            int NOT NULL DEFAULT 0,
  qty_per_carton     int NOT NULL DEFAULT 0,
  cbm_per_carton     numeric(10,4) NOT NULL DEFAULT 0,
  gross_kg_per_carton numeric(10,3) NOT NULL DEFAULT 0,
  UNIQUE (shipment_id, line_no)
);

CREATE INDEX IF NOT EXISTS shipments_tenant_status_idx ON petinos.shipments (tenant_id, status);
CREATE INDEX IF NOT EXISTS shipments_etd_idx           ON petinos.shipments (tenant_id, etd);
CREATE INDEX IF NOT EXISTS shipment_lines_ship_idx     ON petinos.shipment_lines (shipment_id);

COMMENT ON COLUMN petinos.shipments.cbm IS '合计体积，由 shipment_lines 汇总；手工改会被 lines 覆盖';
COMMENT ON COLUMN petinos.shipments.exception IS '甩柜/查验/延误等异常，非空即进风险';

-- 风险判定集中在库里，前端与「今天」都读这一份，避免三处各写一套阈值。
CREATE OR REPLACE VIEW petinos.v_shipment_alerts AS
SELECT
  s.id, s.tenant_id, s.shipment_no, s.status, s.container_type, s.etd, s.eta,
  s.order_id, s.exception,
  CASE
    WHEN s.status IN ('delivered','cancelled') THEN NULL
    WHEN s.exception <> '' THEN 'exception'
    WHEN s.etd IS NOT NULL AND s.etd < current_date AND s.status IN ('planning','booked','stuffed') THEN 'overdue_departure'
    WHEN s.etd IS NOT NULL AND s.etd <= current_date + 7 AND s.status = 'planning' THEN 'etd_no_booking'
    WHEN s.eta IS NOT NULL AND s.eta < current_date AND s.status IN ('booked','stuffed','departed') THEN 'overdue_arrival'
    WHEN s.eta IS NOT NULL AND s.eta <= current_date + 14 AND s.status = 'arrived' THEN 'clearance_pending'
    ELSE NULL
  END AS alert_code,
  CASE
    WHEN s.status IN ('delivered','cancelled') THEN NULL
    WHEN s.exception <> '' THEN 'high'
    WHEN s.etd IS NOT NULL AND s.etd < current_date AND s.status IN ('planning','booked','stuffed') THEN 'high'
    WHEN s.etd IS NOT NULL AND s.etd <= current_date + 7 AND s.status = 'planning' THEN 'medium'
    WHEN s.eta IS NOT NULL AND s.eta < current_date AND s.status IN ('booked','stuffed','departed') THEN 'high'
    WHEN s.eta IS NOT NULL AND s.eta <= current_date + 14 AND s.status = 'arrived' THEN 'medium'
    ELSE NULL
  END AS alert_level,
  CASE
    WHEN s.etd IS NOT NULL THEN (s.etd - current_date)
    ELSE NULL
  END AS days_to_etd,
  (s.freight + s.surcharges + s.insurance + s.dest_charges) AS cost_total,
  s.currency
FROM petinos.shipments s;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.shipments TO petinos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.shipment_lines TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.shipment_lines_id_seq TO petinos_app;
GRANT SELECT ON petinos.v_shipment_alerts TO petinos_app;
