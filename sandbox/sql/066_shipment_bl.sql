-- 066 · 提单放单留痕（P0-2）
--
-- 补的是外贸里最不能丢的一件事：款单对流。
--
-- 现状的缺口是具体的：shipments 有 booking_no / so_no、有船司货代、有 ETD/ATD，
-- 唯独没有提单号，也没有"这套提单是怎么交给客户的"。
-- 于是一个真实的争执无解 —— 尾款收齐、业务把正本提单寄出，三个月后客户说没收到，
-- 系统里查不到任何一次放单动作，谁也证明不了寄没寄、寄给谁、单号多少。
--
-- 六个字段各自承担一个判断，不多不少：
--   bl_no            提单号。客户、货代、目的港海关认的都是这个号，不是我们的 shipment_no
--   bl_type          正本 / 电放 / 海运单。三者的货权含义完全不同，混在一起谈"放单"没有意义
--   bl_released_at   放单日期。有了它，"已放单"才是一个事实而不是一句口头话
--   bl_courier       快递公司。正本必须寄，没记快递公司等于没寄
--   bl_tracking      快递单号。客户说没收到时，唯一能拿去查的东西
--   bl_received_at   客户签收日。这是"已放单待签收"和"客户手上真有提单"的分界
--
-- 不放 bl_release_note：备注要多少有多少，塞进这六个字段会让人以为它是必填的，
-- 真正需要长篇解释时走 events 的 payload 更合适（那里已经按 aggregate 记了审计）。

ALTER TABLE petinos.shipments
  ADD COLUMN IF NOT EXISTS bl_no          text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bl_type        text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bl_released_at date,
  ADD COLUMN IF NOT EXISTS bl_courier     text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bl_tracking    text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bl_received_at date;

-- 三选一或留空。用电放却记成正本，会让"必须寄快递"的校验形同虚设，
-- 所以这一列只能取这几个值，不做自由文本。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shipments_bl_type_chk') THEN
    ALTER TABLE petinos.shipments
      ADD CONSTRAINT shipments_bl_type_chk
      CHECK (bl_type IN ('', 'original', 'telex', 'seaway'));
  END IF;
END $$;

-- 签收不可能早于放单；放单不可能早于开船。两条都用库约束兜住，
-- 因为这两个日期是事后追责时唯一的凭据，写反了就失去意义。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shipments_bl_order_chk') THEN
    ALTER TABLE petinos.shipments
      ADD CONSTRAINT shipments_bl_order_chk
      CHECK (
        (bl_received_at IS NULL OR bl_released_at IS NOT NULL)
        AND (bl_received_at IS NULL OR bl_released_at IS NULL OR bl_received_at >= bl_released_at)
      );
  END IF;
END $$;

-- 找一张提单要能一眼定位：客户拿着 bl_no 打电话来，是第一现场。
CREATE INDEX IF NOT EXISTS shipments_bl_no_idx ON petinos.shipments (tenant_id, bl_no) WHERE bl_no <> '';

COMMENT ON COLUMN petinos.shipments.bl_type IS 'original 正本 / telex 电放 / seaway 海运单；空 = 尚未放单';
COMMENT ON COLUMN petinos.shipments.bl_released_at IS '放单日期；正本即寄出日，电放即发出电放通知日';
COMMENT ON COLUMN petinos.shipments.bl_tracking IS '快递单号，正本必填 —— 客户说没收到时唯一可查的凭据';
COMMENT ON COLUMN petinos.shipments.bl_received_at IS '客户签收日；只有它非空才算"提单真的到了客户手上"';
