-- 062：单据币种扩到 GBP / JPY
--
-- 为什么改：056 当时把单据币种锁死在 CNY / USD / EUR，理由是「没有成交过的币种
-- 不许混进单据」。但前端报价单的币种下拉里一直摆着 GBP —— 业务上确实有英国客户，
-- 选 GBP 提交会撞 DB 的 CHECK 变成 500。也就是说「锁死三种」这个决定本身成了缺陷：
-- 前端允许的东西后端不认，且报的是 500 不是 400。
--
-- 这次不是把限制拆掉，而是**补齐缺口**：先确认真实汇率拿得到（否则多一个币种
-- 就是多一条断掉的折算链），再放开。汇率取自 ECB 口径 frankfurter，2026-10-30，
-- 与 056 种下的 USD->CNY / USD->EUR 同日同源，交叉折算才有可比性。
--
-- 交叉验算（避免单一源出错的静默后果）：
--   源① frankfurter：GBP 0.74633 / JPY 157.25
--   源② open.er-api：GBP 0.746948 / JPY 157.49531
--   偏差 0.08% / 0.16%，两个独立源一致，采信 frankfurter。
--
-- 汇率只种 USD 基准的两条边，反向与交叉交给 lib/fx.mjs 的 buildRates() 现算：
-- GBP->CNY = (1/0.74633) × 6.6529 ≈ 8.9142，JPY->CNY = 6.6529/157.25 ≈ 0.0423。
-- 手工算出来的数写进库，日后汇率一动就跟实际不符；算的规则只该有一处。

BEGIN;

-- ── 1. 放开两张单据表的币种枚举 ──────────────────────────────────────────
-- 先 DROP 再 ADD，而不是「ADD 一个更宽的」—— 两个 CHECK 同时存在时取交集，
-- 旧的 IN (CNY,USD,EUR) 还在就永远写不进 GBP。
ALTER TABLE petin_core.quotes
  DROP CONSTRAINT IF EXISTS quotes_currency_chk;
ALTER TABLE petin_core.quotes
  ADD CONSTRAINT quotes_currency_chk
  CHECK (upper(trim(currency)) IN ('CNY','USD','EUR','GBP','JPY'));

ALTER TABLE petinos.production_orders
  DROP CONSTRAINT IF EXISTS production_orders_currency_chk;
ALTER TABLE petinos.production_orders
  ADD CONSTRAINT production_orders_currency_chk
  CHECK (upper(trim(currency)) IN ('CNY','USD','EUR','GBP','JPY'));

-- ── 2. 真实汇率（同日同源，可交叉折算）─────────────────────────────────
INSERT INTO petinos.fx_rates (base_ccy, quote_ccy, rate, as_of, source)
VALUES ('USD', 'GBP', 0.74633, DATE '2026-10-30', 'frankfurter')
ON CONFLICT (base_ccy, quote_ccy, as_of) DO NOTHING;

INSERT INTO petinos.fx_rates (base_ccy, quote_ccy, rate, as_of, source)
VALUES ('USD', 'JPY', 157.25, DATE '2026-10-30', 'frankfurter')
ON CONFLICT (base_ccy, quote_ccy, as_of) DO NOTHING;

-- ── 3. 自检：五条折算边必须真的能走通 ────────────────────────────────────
-- 迁移写完就自检，不留「以为通了其实不通」的余地。
-- 判定口径与 buildRates 一致：显式边 + 反向倒数 + 经 USD 交叉。
-- 注意别把 USD 自己放进「需要 USD->USD」的检查里 —— fx_rates_pair_chk 禁止
-- base = quote，那一行永远不存在，自检会假报警。
DO $$
DECLARE
  missing text := '';
  ccy   text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM petinos.fx_rates WHERE base_ccy = 'USD' AND quote_ccy = 'CNY'
  ) THEN
    missing := missing || ' USD->CNY';
  END IF;
  FOREACH ccy IN ARRAY ARRAY['EUR','GBP','JPY'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM petinos.fx_rates
       WHERE base_ccy = 'USD' AND quote_ccy = ccy
    ) THEN
      missing := missing || ' USD->' || ccy;
    END IF;
  END LOOP;
  IF missing <> '' THEN
    RAISE EXCEPTION '缺少显式汇率边:% —— 放开币种会造出无法折算的单据', missing;
  END IF;
END $$;

COMMIT;

-- ── 4. 授权（petinos_app 不是表属主）─────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'petinos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.fx_rates TO petinos_app;
    GRANT USAGE, SELECT ON SEQUENCE petinos.fx_rates_id_seq TO petinos_app;
  END IF;
END $$;
