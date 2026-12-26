ALTER TABLE petinos.geo_projects ADD COLUMN IF NOT EXISTS schedule_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE petinos.geo_projects ADD COLUMN IF NOT EXISTS schedule_interval_hours int NOT NULL DEFAULT 24;
ALTER TABLE petinos.geo_projects ADD COLUMN IF NOT EXISTS last_scheduled_at timestamptz;
