ALTER TABLE petinos.users DROP COLUMN IF EXISTS department_id;
ALTER TABLE petinos.users DROP COLUMN IF EXISTS title;
ALTER TABLE petinos.users DROP COLUMN IF EXISTS manager_id;
ALTER TABLE petinos.users DROP COLUMN IF EXISTS last_login_at;
DROP TABLE IF EXISTS petinos.user_permissions;
DROP TABLE IF EXISTS petinos.departments;
