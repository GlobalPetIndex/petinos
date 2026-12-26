CREATE TABLE IF NOT EXISTS petinos.departments (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  name        text NOT NULL,
  parent_id   bigint REFERENCES petinos.departments(id) ON DELETE SET NULL,
  sort_order  int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE petinos.users ADD COLUMN IF NOT EXISTS department_id bigint REFERENCES petinos.departments(id) ON DELETE SET NULL;
ALTER TABLE petinos.users ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE petinos.users ADD COLUMN IF NOT EXISTS manager_id text REFERENCES petinos.users(id) ON DELETE SET NULL;
ALTER TABLE petinos.users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE TABLE IF NOT EXISTS petinos.user_permissions (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL,
  user_id     text NOT NULL REFERENCES petinos.users(id) ON DELETE CASCADE,
  permission  text NOT NULL,
  allowed     boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id,user_id,permission)
);
CREATE INDEX IF NOT EXISTS departments_tenant_idx ON petinos.departments(tenant_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.departments, petinos.user_permissions TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.departments_id_seq, petinos.user_permissions_id_seq TO petinos_app;

INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order)
SELECT 'tenant-demo','管理层',NULL,1 WHERE NOT EXISTS (SELECT 1 FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层');
INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order)
SELECT 'tenant-demo','销售部',(SELECT id FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层' LIMIT 1),2 WHERE NOT EXISTS (SELECT 1 FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='销售部');
INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order)
SELECT 'tenant-demo','采购/产品',(SELECT id FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层' LIMIT 1),3 WHERE NOT EXISTS (SELECT 1 FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='采购/产品');
INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order)
SELECT 'tenant-demo','财务',(SELECT id FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层' LIMIT 1),4 WHERE NOT EXISTS (SELECT 1 FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='财务');
INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order)
SELECT 'tenant-demo','品质/合规',(SELECT id FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层' LIMIT 1),5 WHERE NOT EXISTS (SELECT 1 FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='品质/合规');
UPDATE petinos.users SET department_id=(SELECT id FROM petinos.departments WHERE tenant_id='tenant-demo' AND name='管理层' LIMIT 1) WHERE email='admin@example.com' AND department_id IS NULL;
