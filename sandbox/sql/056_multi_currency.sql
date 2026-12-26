-- 056：多货币与实时汇率
--
-- 目标：报价单与供应商生产单都能选 CNY / USD / EUR，并接入实时汇率。
--
-- 三条设计决定（都有代价，写在这里免得以后被改掉）：
--  ① **汇率必须冻结在单据上**。单据金额是「单据币种」，折合本位币的汇率与汇率日
--     一起存进单据行。已开出的单再打印必须原样，不能按当天汇率重算——
--     否则同一张 PI 这周印出来和下周印出来折合金额不同，对账时无法解释。
--  ② **汇率来源分三层**：手工钉住（财务锁汇）> 实时抓取 > 库内最后一条。
--     抓取失败不许挡住出单，但要带 stale 标记让界面显形。
--  ③ **本位币固定 CNY**。多币种库存货值不能直接相加，必须折算到本位币。

BEGIN;

-- ── 1. 汇率历史表 ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS petinos.fx_rates (
  id         bigserial PRIMARY KEY,
  base_ccy   char(3)      NOT NULL,
  quote_ccy  char(3)      NOT NULL,
  rate       numeric(18,8) NOT NULL,
  as_of      date         NOT NULL,
  source     text         NOT NULL DEFAULT 'frankfurter',
  fetched_at timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT fx_rates_rate_chk CHECK (rate > 0),
  CONSTRAINT fx_rates_pair_chk CHECK (base_ccy <> quote_ccy),
  UNIQUE (base_ccy, quote_ccy, as_of)
);
CREATE INDEX IF NOT EXISTS fx_rates_latest_idx
  ON petinos.fx_rates (base_ccy, quote_ccy, as_of DESC);

-- ── 2. 手工钉住（锁汇 / 合同汇率）────────────────────────────────────────
CREATE TABLE IF NOT EXISTS petinos.fx_manual (
  base_ccy   char(3)       NOT NULL,
  quote_ccy  char(3)       NOT NULL,
  rate       numeric(18,8) NOT NULL,
  note       text          NOT NULL DEFAULT '',
  updated_by text,
  updated_at timestamptz   NOT NULL DEFAULT now(),
  PRIMARY KEY (base_ccy, quote_ccy),
  CONSTRAINT fx_manual_rate_chk CHECK (rate > 0),
  CONSTRAINT fx_manual_pair_chk CHECK (base_ccy <> quote_ccy)
);

-- ── 3. 单据冻结列 ────────────────────────────────────────────────────────
ALTER TABLE petin_core.quotes
  ADD COLUMN IF NOT EXISTS fx_base   char(3),
  ADD COLUMN IF NOT EXISTS fx_rate   numeric(18,8),
  ADD COLUMN IF NOT EXISTS fx_as_of  date,
  ADD COLUMN IF NOT EXISTS fx_source text;

ALTER TABLE petinos.production_orders
  ADD COLUMN IF NOT EXISTS currency  char(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS fx_base   char(3),
  ADD COLUMN IF NOT EXISTS fx_rate   numeric(18,8),
  ADD COLUMN IF NOT EXISTS fx_as_of  date,
  ADD COLUMN IF NOT EXISTS fx_source text;

-- ── 4. 首次抓取的种子汇率（真实抓取，不是编的）──────────────────────────
-- 来源：api.frankfurter.dev/v1/latest?base=USD&symbols=CNY,EUR
--   抓取时间 2026-11-01，汇率日 2026-10-30（ECB 工作日口径）
INSERT INTO petinos.fx_rates (base_ccy, quote_ccy, rate, as_of, source)
VALUES ('USD', 'CNY', 6.6529, DATE '2026-10-30', 'frankfurter')
ON CONFLICT (base_ccy, quote_ccy, as_of) DO NOTHING;

INSERT INTO petinos.fx_rates (base_ccy, quote_ccy, rate, as_of, source)
VALUES ('USD', 'EUR', 0.89509, DATE '2026-10-30', 'frankfurter')
ON CONFLICT (base_ccy, quote_ccy, as_of) DO NOTHING;

-- ── 5. 存量单据补冻结汇率 ────────────────────────────────────────────────
-- 已有的 8 张报价单全是 USD，用上面这条真实汇率补，来源标 seed_2026-10-30，
-- 让它们从现在起每次打印都一致。不补 NULL 会让同一张单每次打印都可能变。
UPDATE petin_core.quotes
   SET fx_base = 'CNY',
       fx_rate = CASE upper(trim(currency))
                   WHEN 'USD' THEN 6.6529
                   WHEN 'EUR' THEN round(6.6529 / 0.89509, 4)   -- 经 USD 交叉，别手算
                   ELSE 1
                 END,
       fx_as_of = DATE '2026-10-30',
       fx_source = 'seed_2026-10-30'
 WHERE fx_rate IS NULL;

-- 生产单币种默认继承其报价单，不要一律 USD
UPDATE petinos.production_orders p
   SET currency = upper(trim(q.currency))
  FROM petin_core.quotes q
 WHERE q.id = p.quote_id
   AND p.currency = 'USD'
   AND upper(trim(q.currency)) <> 'USD';

UPDATE petinos.production_orders p
   SET fx_base = q.fx_base, fx_rate = q.fx_rate,
       fx_as_of = q.fx_as_of, fx_source = q.fx_source
  FROM petin_core.quotes q
 WHERE q.id = p.quote_id
   AND p.fx_rate IS NULL;

-- ── 6. 没有任何产品成交过的币种不许混进单据 ──────────────────────────────
-- 报价单与生产单只允许三种币种，避免出现 GBP 之类的单据把折算链搞断
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'quotes_currency_chk'
  ) THEN
    ALTER TABLE petin_core.quotes
      ADD CONSTRAINT quotes_currency_chk CHECK (upper(trim(currency)) IN ('CNY','USD','EUR'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_currency_chk'
  ) THEN
    ALTER TABLE petinos.production_orders
      ADD CONSTRAINT production_orders_currency_chk CHECK (upper(trim(currency)) IN ('CNY','USD','EUR'));
  END IF;
END $$;

COMMIT;

-- ── 7. 授权（应用账号 petinos_app 不是表属主，必须显式授）────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'petinos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.fx_rates, petinos.fx_manual TO petinos_app;
    GRANT USAGE, SELECT ON SEQUENCE petinos.fx_rates_id_seq TO petinos_app;
  END IF;
END $$;

-- ── 8. 冻结汇率的写入口 ──────────────────────────────────────────────────
-- petin_core 是列级授权：应用账号对 quotes 只有 SELECT + UPDATE(status, tenant_id)。
-- 直接 UPDATE fx_* 会 42501，所以按现有 api_create_quote / api_set_quote_status
-- 的同一套做法，走 SECURITY DEFINER 函数，而不是去放宽列权限。
CREATE OR REPLACE FUNCTION petin_core.api_set_quote_fx(
  p_id text, p_base char(3), p_rate numeric, p_as_of date, p_source text
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = petin_core, public AS $$
  UPDATE petin_core.quotes
     SET fx_base = p_base, fx_rate = p_rate, fx_as_of = p_as_of, fx_source = p_source
   WHERE id = p_id;
$$;

REVOKE ALL ON FUNCTION petin_core.api_set_quote_fx(text, char(3), numeric, date, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'petinos_app') THEN
    GRANT EXECUTE ON FUNCTION petin_core.api_set_quote_fx(text, char(3), numeric, date, text) TO petinos_app;
  END IF;
END $$;
