INSERT INTO petinos.tenants (id,name,plan) VALUES ('tenant-acme','Acme Pet Trading','local') ON CONFLICT DO NOTHING;
INSERT INTO petinos.users (id,tenant_id,email,name,role,password_hash) VALUES
 ('user-acme','tenant-acme','acme@example.com','Acme Admin','admin','scrypt$ca13b133d9e52ae96388eb8a53e88584$114258de0c2adbc98a4a3c25c61423def794ad140f22657f5c1e468cc9b7e98e4d8e353e9114306109f918df48817d188a4920c26864527f84ec38c29f19ab19')
ON CONFLICT (email) DO NOTHING;
