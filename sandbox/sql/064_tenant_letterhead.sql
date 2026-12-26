-- 064：公司抬头（letterhead）
--
-- 缺陷：出口商自己的抬头在库里根本没地方存。
--   petinos.tenants 只有 name / logo_url / brand_color / currency / locale /
--   timezone / ar_terms_days / ap_terms_days —— 没有地址、电话、银行、SWIFT、
--   收款人、签章人，也没有报关用的境内发货人编码。
--
-- 后果不是"少填一个字段"，是三处硬伤：
--   1. PI / CI 的 BANK INFORMATION 块永远是空的。FOB TT 30% 的客户拿到一张
--      没有银行信息的 PI，等于拿到一张催他"先别打钱"的单子。
--   2. 报价单 / 合同的卖方抬头只能退化成纯文字公司名，没有地址电话，
--      客户核对主体时只能去邮件里翻签名。
--   3. 报关三件套（报关单/报关发票/报关箱单）的「境内发货人 (91XXXXXXXXXXX)」
--      需要海关注册编码，模板 field 是 seller_code —— 库中没有可用值。
--
-- 为什么放在 tenants 而不是别处：抬头是**租户级**的唯一一份，不是逐张单据
-- 各自填的。放在单据 data 里，第二张单就要重新抄一遍，抄错的那一刻两份单
-- 的出口商主体就不一致了。
--
-- 为什么单据 data 仍然优先：这里只提供"默认值"。某张单要换收款账户、
-- 或者走离岸主体，仍然可以在单据 data 里覆盖，不会被这里锁死。

BEGIN;

ALTER TABLE petinos.tenants
  -- 主体
  ADD COLUMN IF NOT EXISTS legal_name     text,
  ADD COLUMN IF NOT EXISTS tax_id         text,          -- 纳税人识别号 / 统一社会信用代码
  ADD COLUMN IF NOT EXISTS customs_code   text,          -- 海关注册编码（报关单 91 开头那串）
  -- 地址（拆开存：报关单与产地证要分字段，拼成一坨就拆不回来了）
  ADD COLUMN IF NOT EXISTS address        text,
  ADD COLUMN IF NOT EXISTS city           text,
  ADD COLUMN IF NOT EXISTS province       text,
  ADD COLUMN IF NOT EXISTS postcode       text,
  ADD COLUMN IF NOT EXISTS country        text,
  ADD COLUMN IF NOT EXISTS country_code   character(2),
  -- 联系
  ADD COLUMN IF NOT EXISTS phone          text,
  ADD COLUMN IF NOT EXISTS email          text,
  ADD COLUMN IF NOT EXISTS website        text,
  -- 收款行（PI 的 BANK INFORMATION 块四项）
  ADD COLUMN IF NOT EXISTS bank_name       text,
  ADD COLUMN IF NOT EXISTS bank_address    text,
  ADD COLUMN IF NOT EXISTS bank_account_name text,       -- Account Name / 收款人
  ADD COLUMN IF NOT EXISTS bank_account    text,         -- Account No.
  ADD COLUMN IF NOT EXISTS bank_swift      text,
  -- 签章与页脚
  ADD COLUMN IF NOT EXISTS signatory       text,         -- 签字人姓名（打印在 Signatory 一行）
  ADD COLUMN IF NOT EXISTS letterhead_note text;         -- 页脚补充条款，盖在三段默认条款之后

COMMENT ON COLUMN petinos.tenants.legal_name        IS '单证上的出口商全称；空则回落到 name';
COMMENT ON COLUMN petinos.tenants.customs_code      IS '海关注册编码，报关单「境内发货人」用';
COMMENT ON COLUMN petinos.tenants.bank_account_name IS 'Account Name，PI 银行块第一行';
COMMENT ON COLUMN petinos.tenants.bank_account      IS 'Account No.，PI 银行块第三行';
COMMENT ON COLUMN petinos.tenants.signatory         IS '签字人姓名；空则不打印 Signatory 行';

COMMIT;
