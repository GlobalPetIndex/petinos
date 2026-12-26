-- 048_accounts_import.sql ── 客户资源库 + Excel 导入
--
-- 为什么不是直接写 petinos.gpi_master：
--   gpi_master 是**全局共享**的 98k 企业索引（无 tenant_id），它是 GPI 的资产，
--   用来搜索和发现。用户导入的是**他自己的**客户/供应商名单，带他自己的联系人、
--   自己的标签、自己的归属人。两者混在一张表里，任何一个租户的导入都会污染
--   所有人的搜索，而且 RLS 无法只保护其中一部分行。
--
--   所以：petinos.accounts 是租户私有的企业档案；gpi_master 继续做全局索引。
--   （未来打通的方式是 accounts.gpi_id → gpi_master.id，那是另一张关联表的事。）
--
-- 为什么导入要分 batch + row 两张表：
--   470 行的表格不可能一次全对。用户需要先看「这 20 列我识别成了哪些字段」、
--   「哪几行重复了」、「哪些国家没认出来」，确认之后再落库。落库之后还要能回答
--   「这批是什么时候、谁、用什么映射导入的」——这是审计线，事后补不回来。
--
--   因此：import_batches（一次导入）/ import_rows（暂存每一行）/
--        accounts（正式档案）/ account_contacts（联系人）。

-- ---------------------------------------------------------------- accounts ---

CREATE TABLE IF NOT EXISTS petinos.accounts (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL DEFAULT 'tenant-demo',

  -- customer：客户；supplier：供应商；both：既买又卖；prospect：还没成交的线索
  kind             text NOT NULL DEFAULT 'customer'
                     CHECK (kind IN ('customer','supplier','both','prospect')),

  name             text NOT NULL,
  -- 去重用的名称归一化键（小写、去法律后缀、去标点）。由应用层写入，
  -- 不用生成列：归一逻辑必须和应用里的 nameKey() 完全一致，两处实现迟早漂移。
  name_key         text,
  name_en          text,
  name_local       text,

  country          text,
  country_code     char(2),
  province         text,
  city             text,
  address          text,

  website          text,
  -- 去重键：同一租户下同一个域名就是同一家公司。小写、无 www、无协议。
  domain           text,

  email            text,
  phone            text,

  business_type    text,             -- manufacturer/trader/retailer/... 见 import/normalize.mjs
  categories       text[] NOT NULL DEFAULT '{}',
  description      text,
  description_en   text,

  founder          text,
  founded_year     int CHECK (founded_year IS NULL OR (founded_year BETWEEN 1600 AND 2200)),
  employee_count   text,
  annual_revenue   text,
  certifications   text,
  brand            text,
  logo_url         text,
  customer_refs    text,
  export_countries text,

  -- 来源与审计
  source           text NOT NULL DEFAULT 'excel_import',
  source_batch_id  text,
  source_row_no    int,

  -- 数据质量：报表中台的「商机质量」按企业背景质量算，评分在导入时算一次，
  -- 之后可以被人工覆盖，所以它是普通列而不是生成列。
  quality_score    int CHECK (quality_score IS NULL OR (quality_score BETWEEN 0 AND 100)),
  quality_flags    text[] NOT NULL DEFAULT '{}',

  tags             text[] NOT NULL DEFAULT '{}',
  owner_user_id    text,

  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- 同一租户内同一域名唯一。domain 为 NULL 的行不受约束（PostgreSQL 里 NULL
-- 互不相等），这正是我们要的：没有域名的公司只能靠应用层按名称提示重复，
-- 不能因此拒绝入库。
CREATE UNIQUE INDEX IF NOT EXISTS accounts_tenant_domain_uniq
  ON petinos.accounts (tenant_id, domain)
  WHERE domain IS NOT NULL;

CREATE INDEX IF NOT EXISTS accounts_tenant_name_idx
  ON petinos.accounts (tenant_id, lower(name));
-- 名称 + 国家是域名缺失时的去重键。这份真实样本 470 行里只有约 5% 有网站，
-- 只按域名去重等于没去重。
CREATE INDEX IF NOT EXISTS accounts_tenant_namekey_idx
  ON petinos.accounts (tenant_id, name_key, country_code);
CREATE INDEX IF NOT EXISTS accounts_tenant_kind_idx
  ON petinos.accounts (tenant_id, kind);
CREATE INDEX IF NOT EXISTS accounts_country_idx
  ON petinos.accounts (tenant_id, country_code);
CREATE INDEX IF NOT EXISTS accounts_quality_idx
  ON petinos.accounts (tenant_id, quality_score DESC);

CREATE TABLE IF NOT EXISTS petinos.account_contacts (
  id              bigserial PRIMARY KEY,
  tenant_id       text NOT NULL DEFAULT 'tenant-demo',
  account_id      text NOT NULL REFERENCES petinos.accounts(id) ON DELETE CASCADE,
  name            text,
  title           text,
  email           text,
  phone           text,
  is_primary      boolean NOT NULL DEFAULT false,
  source_batch_id text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_contacts_account_idx
  ON petinos.account_contacts (account_id);
CREATE INDEX IF NOT EXISTS account_contacts_tenant_email_idx
  ON petinos.account_contacts (tenant_id, lower(email));

-- ------------------------------------------------------------ import batch ---

CREATE TABLE IF NOT EXISTS petinos.import_batches (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL DEFAULT 'tenant-demo',
  filename        text NOT NULL,
  file_bytes      int,
  file_sha256     text,             -- 同一份文件重复上传时直接提示，不再解析一遍
  sheet           text,
  headers         jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- mapping: {"name":2,"country":0,...}；mapping_source: {"name":"header"|"values"|"model"|"manual"}
  mapping         jsonb NOT NULL DEFAULT '{}'::jsonb,
  mapping_source  jsonb NOT NULL DEFAULT '{}'::jsonb,
  model_provider  text,             -- ollama / openai / llamacpp / null（纯规则）
  model_name      text,
  model_notes     text,
  kind            text NOT NULL DEFAULT 'customer'
                    CHECK (kind IN ('customer','supplier','both','prospect')),
  rows_total      int NOT NULL DEFAULT 0,
  rows_ready      int NOT NULL DEFAULT 0,
  rows_duplicate  int NOT NULL DEFAULT 0,
  rows_invalid    int NOT NULL DEFAULT 0,
  rows_committed  int NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'preview'
                    CHECK (status IN ('preview','committed','discarded')),
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  committed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS import_batches_tenant_idx
  ON petinos.import_batches (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS import_batches_sha_idx
  ON petinos.import_batches (tenant_id, file_sha256);

CREATE TABLE IF NOT EXISTS petinos.import_rows (
  id                 bigserial PRIMARY KEY,
  tenant_id          text NOT NULL DEFAULT 'tenant-demo',
  batch_id           text NOT NULL REFERENCES petinos.import_batches(id) ON DELETE CASCADE,
  row_no             int NOT NULL,
  raw                jsonb NOT NULL,
  normalized         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status             text NOT NULL DEFAULT 'ready'
                       CHECK (status IN ('ready','duplicate','invalid','skipped','imported')),
  issues             text[] NOT NULL DEFAULT '{}',
  -- duplicate 时指向已存在的档案，让用户在预览页就能看到「这条跟谁重复了」
  matched_account_id text,
  account_id         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, row_no)
);
CREATE INDEX IF NOT EXISTS import_rows_batch_idx
  ON petinos.import_rows (batch_id, status);

-- --------------------------------------------------------------------- RLS ---
-- 046 的 DO 块只覆盖了当时已存在的表，这里新建的 4 张表必须自己补一遍，
-- 否则这四张「租户私有数据」会是全库唯一没开 RLS 的表 —— 正好是最不该漏的。
DO $$
DECLARE
  t record;
  n_ok int := 0;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r'
       AND n.nspname = 'petinos'
       AND c.relname IN ('accounts','account_contacts','import_batches','import_rows')
  LOOP
    EXECUTE format('ALTER TABLE petinos.%I ENABLE ROW LEVEL SECURITY', t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON petinos.%I', t.tbl);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON petinos.%I
        FOR ALL
        USING (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
        WITH CHECK (petinos.current_tenant() IS NULL OR tenant_id = petinos.current_tenant())
    $f$, t.tbl);
    n_ok := n_ok + 1;
  END LOOP;
  RAISE NOTICE '048: RLS 已启用 % 张新表', n_ok;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.accounts, petinos.account_contacts,
      petinos.import_batches, petinos.import_rows TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.account_contacts_id_seq,
      petinos.import_rows_id_seq TO petinos_app;
