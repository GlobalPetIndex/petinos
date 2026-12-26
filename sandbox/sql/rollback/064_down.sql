-- 064 down：撤掉公司抬头字段
--
-- 只回滚结构。已经填进去的抬头内容会一起丢掉 —— 回滚前先把
-- petinos.tenants 的这几列导出来，否则客户的银行信息得重新问一遍。
-- （正常操作是"别回滚"，抬头只增不减。）

BEGIN;

ALTER TABLE petinos.tenants
  DROP COLUMN IF EXISTS letterhead_note,
  DROP COLUMN IF EXISTS signatory,
  DROP COLUMN IF EXISTS bank_swift,
  DROP COLUMN IF EXISTS bank_account,
  DROP COLUMN IF EXISTS bank_account_name,
  DROP COLUMN IF EXISTS bank_address,
  DROP COLUMN IF EXISTS bank_name,
  DROP COLUMN IF EXISTS website,
  DROP COLUMN IF EXISTS email,
  DROP COLUMN IF EXISTS phone,
  DROP COLUMN IF EXISTS country_code,
  DROP COLUMN IF EXISTS country,
  DROP COLUMN IF EXISTS postcode,
  DROP COLUMN IF EXISTS province,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS customs_code,
  DROP COLUMN IF EXISTS tax_id,
  DROP COLUMN IF EXISTS legal_name;

COMMIT;
