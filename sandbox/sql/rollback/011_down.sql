DELETE FROM petinos.quote_versions WHERE quote_id='Q-2026-0149';
DELETE FROM petin_core.quote_lines WHERE quote_id='Q-2026-0149';
DELETE FROM petin_core.quotes WHERE id='Q-2026-0149';
ALTER SEQUENCE petin_core.quote_id_seq RESTART WITH 149;
