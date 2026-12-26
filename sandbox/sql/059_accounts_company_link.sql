-- 059：把「本地客户库（accounts）」接到「客户主档（petin_core.companies）」
--
-- 为什么要这一列：
--   报价单的外键是 petin_core.quotes.company_id → petin_core.companies.id。
--   导入进来的客户落在 petinos.accounts，id 在 companies 里并不存在。
--   于是「从客户卡片直接新建报价」一定会撞 foreign key，用户点一次错一次。
--
--   有了 company_id，线索「转成客户主档」只发生一次，之后所有单据都挂在
--   同一个 companies.id 上；没有这一列，就只能靠名字猜，早晚猜出两家同名公司。
--
-- 关系方向是 accounts → companies（一个客户主档可被多条线索指向），
-- 所以外键放在 accounts 侧，ON DELETE SET NULL：主档被删不该连带删客户档案。

BEGIN;

ALTER TABLE petinos.accounts
  ADD COLUMN IF NOT EXISTS company_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'accounts_company_id_fkey'
       AND conrelid = 'petinos.accounts'::regclass
  ) THEN
    ALTER TABLE petinos.accounts
      ADD CONSTRAINT accounts_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES petin_core.companies(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS accounts_company_idx
  ON petinos.accounts (tenant_id, company_id);

COMMENT ON COLUMN petinos.accounts.company_id IS
  '转成客户主档后的 petin_core.companies.id；为 NULL 表示还只是线索，没开过单';

COMMIT;
