CREATE TABLE IF NOT EXISTS petinos.products (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  sku         text NOT NULL,
  name        text NOT NULL,
  product_type text NOT NULL DEFAULT 'stock' CHECK (product_type IN ('stock','oem')),
  category    text NOT NULL DEFAULT '',
  materials   text NOT NULL DEFAULT '',
  specs       text NOT NULL DEFAULT '',
  unit        text NOT NULL DEFAULT 'PCS',
  moq         int NOT NULL DEFAULT 1,
  lead_time_days int NOT NULL DEFAULT 30,
  unit_cost   numeric(12,2) NOT NULL DEFAULT 0,
  currency    char(3) NOT NULL DEFAULT 'USD',
  stock_qty   int NOT NULL DEFAULT 0,
  reserved_qty int NOT NULL DEFAULT 0,
  warehouse   text NOT NULL DEFAULT '',
  image_url   text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'active',
  notes       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, sku)
);
CREATE TABLE IF NOT EXISTS petinos.oem_projects (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  company_id  text,
  name        text NOT NULL,
  sku         text NOT NULL DEFAULT '',
  stage       text NOT NULL DEFAULT 'brief' CHECK (stage IN ('brief','design','sample','quote','pab','production','closed')),
  target_price numeric(12,2),
  moq         int,
  due_date    date,
  status      text NOT NULL DEFAULT 'open',
  notes       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.catalogs (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('catalog','price_list')),
  filename    text NOT NULL DEFAULT '',
  row_count   int NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'imported',
  imported_at timestamptz NOT NULL DEFAULT now(),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.catalog_items (
  id          bigserial PRIMARY KEY,
  catalog_id  bigint NOT NULL REFERENCES petinos.catalogs(id) ON DELETE CASCADE,
  sku         text NOT NULL DEFAULT '',
  name        text NOT NULL DEFAULT '',
  spec        text NOT NULL DEFAULT '',
  price       numeric(12,2),
  currency    char(3) NOT NULL DEFAULT 'USD',
  moq         int,
  carton      text NOT NULL DEFAULT '',
  image_url   text NOT NULL DEFAULT '',
  raw         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS products_tenant_idx ON petinos.products(tenant_id, product_type);
CREATE INDEX IF NOT EXISTS catalog_items_catalog_idx ON petinos.catalog_items(catalog_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.products, petinos.oem_projects, petinos.catalogs, petinos.catalog_items TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.products_id_seq, petinos.oem_projects_id_seq, petinos.catalogs_id_seq, petinos.catalog_items_id_seq TO petinos_app;

INSERT INTO petinos.products (tenant_id,sku,name,product_type,category,materials,specs,moq,lead_time_days,unit_cost,stock_qty,reserved_qty,warehouse,status)
VALUES
 ('tenant-demo','HARNESS-001','Demo training harness','stock','harness','synthetic nylon','S/M/L; black/blue/red',500,25,4.10,1200,200,'Demo warehouse','active'),
 ('tenant-demo','TRAVEL-022','Demo travel bowl','stock','travel','synthetic PP/silicone','500ml; grey/green',1000,20,1.80,800,0,'Demo warehouse','active'),
 ('tenant-demo','LED-HARNESS-003','Demo light harness','stock','harness','synthetic textile/electronics','S/M/L; black',300,35,8.50,150,50,'Demo warehouse','active')
ON CONFLICT (tenant_id,sku) DO NOTHING;

INSERT INTO petinos.oem_projects (tenant_id,company_id,name,sku,stage,target_price,moq,due_date,notes)
VALUES ('tenant-demo','company-195285','Demo climbing tower OEM project','CATTREE-OEM-01','sample',18.50,500,CURRENT_DATE+30,'Synthetic project for local sandbox testing')
ON CONFLICT DO NOTHING;
