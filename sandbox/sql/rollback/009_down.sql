DELETE FROM petinos.quote_versions WHERE quote_id='Q-2026-0148' AND version=2 AND actor='scott';
ALTER TABLE petinos.approvals DROP COLUMN IF EXISTS total_steps;
ALTER TABLE petinos.approvals DROP COLUMN IF EXISTS step;
ALTER TABLE petinos.approvals DROP COLUMN IF EXISTS required_role;
