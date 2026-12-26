-- 068 · 生产单发工厂留痕（P0-3）
--
-- 缺口是具体的：production_orders 有收款方式、收款状态、生产状态，
-- 但**没有"这单交给了哪家工厂"**，也没有"什么时候发出去的、工厂哪一天回的签、
-- 承诺哪天做完"。于是交期风险只能等客户来问才发现 ——
-- 工厂口头说 12 月 5 号，系统里写着 11 月 20 号，两边都不知道对不上。
--
-- 六列各自承担一个判断：
--   supplier_id        交给哪家工厂。空 = 还没定工厂，未定工厂的单不该发出去
--   supplier_order_id  可空：若这家工厂另有采购单（对账/应付走 supplier_orders），在这里挂钩
--   issued_at          发给工厂的日期。有了它"已发单"才是事实
--   issued_via         通过什么发的（邮件/微信/供应商门户/打印纸质/其他）
--   factory_ack_at     工厂回签确认日。没回签就等于对方没认这张单
--   commit_date        工厂承诺的完工/交货日。整件事的目的就是把这句口头承诺落到库里
--
-- 为什么不把 issued_* 放在 supplier_orders 上：发给工厂的正文就是生产单
-- （品名/数量/收款方式/交期），采购单是另一条线（单价/应付/账期）。
-- 两条线各自完整，不互相冒充；真要关联时用 supplier_order_id 挂钩即可。

ALTER TABLE petinos.production_orders
  ADD COLUMN IF NOT EXISTS supplier_id       text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supplier_order_id text,
  ADD COLUMN IF NOT EXISTS issued_at         date,
  ADD COLUMN IF NOT EXISTS issued_via        text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS factory_ack_at    date,
  ADD COLUMN IF NOT EXISTS commit_date       date;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_issued_via_chk') THEN
    ALTER TABLE petinos.production_orders
      ADD CONSTRAINT production_orders_issued_via_chk
      CHECK (issued_via IN ('', 'email', 'im', 'portal', 'print', 'other'));
  END IF;
  -- 回签不可能早于发单；没发出去的单更不可能有回签
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_ack_chk') THEN
    ALTER TABLE petinos.production_orders
      ADD CONSTRAINT production_orders_ack_chk
      CHECK (
        (factory_ack_at IS NULL OR issued_at IS NOT NULL)
        AND (factory_ack_at IS NULL OR issued_at IS NULL OR factory_ack_at >= issued_at)
      );
  END IF;
  -- 承诺交期不可能早于发单日
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_commit_chk') THEN
    ALTER TABLE petinos.production_orders
      ADD CONSTRAINT production_orders_commit_chk
      CHECK (commit_date IS NULL OR issued_at IS NULL OR commit_date >= issued_at);
  END IF;
END $$;

-- 「本周哪些工厂承诺要交货」是每天都会问的一句，走索引。
CREATE INDEX IF NOT EXISTS production_orders_commit_idx
  ON petinos.production_orders (tenant_id, commit_date) WHERE commit_date IS NOT NULL;

COMMENT ON COLUMN petinos.production_orders.supplier_id IS '承接这张生产单的工厂（petinos.accounts.id）；空 = 未定工厂';
COMMENT ON COLUMN petinos.production_orders.issued_at IS '发给工厂的日期；未定工厂不能发单';
COMMENT ON COLUMN petinos.production_orders.commit_date IS '工厂承诺的完工/交货日；晚于订单 ETD 即为交期风险';
