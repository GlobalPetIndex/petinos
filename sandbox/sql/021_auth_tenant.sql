CREATE TABLE IF NOT EXISTS petinos.tenants (
  id text PRIMARY KEY,
  name text NOT NULL,
  plan text NOT NULL DEFAULT 'local',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES petinos.tenants(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','manager','sales','finance')),
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS petinos.sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES petinos.users(id) ON DELETE CASCADE,
  tenant_id text NOT NULL REFERENCES petinos.tenants(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON petinos.sessions(expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.tenants, petinos.users, petinos.sessions TO petinos_app;

INSERT INTO petinos.tenants (id,name,plan) VALUES ('tenant-demo','PetInOS Demo','local') ON CONFLICT DO NOTHING;
INSERT INTO petinos.users (id,tenant_id,email,name,role,password_hash) VALUES
 ('user-admin','tenant-demo','admin@example.com','Admin','admin','scrypt$ca13b133d9e52ae96388eb8a53e88584$114258de0c2adbc98a4a3c25c61423def794ad140f22657f5c1e468cc9b7e98e4d8e353e9114306109f918df48817d188a4920c26864527f84ec38c29f19ab19'),
 ('user-scott','tenant-demo','scott@example.com','Admin User','sales','scrypt$ca13b133d9e52ae96388eb8a53e88584$114258de0c2adbc98a4a3c25c61423def794ad140f22657f5c1e468cc9b7e98e4d8e353e9114306109f918df48817d188a4920c26864527f84ec38c29f19ab19'),
 ('user-linda','tenant-demo','linda@example.com','Linda Zhou','manager','scrypt$ca13b133d9e52ae96388eb8a53e88584$114258de0c2adbc98a4a3c25c61423def794ad140f22657f5c1e468cc9b7e98e4d8e353e9114306109f918df48817d188a4920c26864527f84ec38c29f19ab19'),
 ('user-grace','tenant-demo','grace@example.com','Grace Lin','finance','scrypt$ca13b133d9e52ae96388eb8a53e88584$114258de0c2adbc98a4a3c25c61423def794ad140f22657f5c1e468cc9b7e8e4d8e353e9114306109f918df48817d188a4920c26864527f84ec38c29f19ab19')
ON CONFLICT (email) DO NOTHING;
