DROP TABLE IF EXISTS petinos.sync_runs;
DROP TABLE IF EXISTS petinos.gpi_index;
DELETE FROM petinos.sync_state WHERE entity='gpi_companies';
