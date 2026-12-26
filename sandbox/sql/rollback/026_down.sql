ALTER TABLE petinos.geo_projects DROP COLUMN IF EXISTS schedule_enabled;
ALTER TABLE petinos.geo_projects DROP COLUMN IF EXISTS schedule_interval_hours;
ALTER TABLE petinos.geo_projects DROP COLUMN IF EXISTS last_scheduled_at;
