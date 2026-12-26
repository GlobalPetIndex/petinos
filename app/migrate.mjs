#!/usr/bin/env node
/**
 * PetInOS · SQL migration runner (no psql required).
 *
 * Production applies `sandbox/sql/*.sql` with `psql -1 -v ON_ERROR_STOP=1`
 * (see deploy/entrypoint.sh). The desktop build cannot: the embedded
 * PostgreSQL ships only initdb/pg_ctl/postgres — no psql — because psql drags
 * in readline and adds ~14 MB for a feature we do not need. So this file does
 * what entrypoint.sh does, in Node, using the `pg` client the sidecar already
 * depends on.
 *
 * Parity with entrypoint.sh, and the three places it deliberately differs:
 *
 *   same:  files are applied in name order, one transaction per file, any
 *          error aborts the whole run
 *   same:  `*down*` files are skipped
 *   same:  the two psql variables 001_core_mock.sql needs (:ro_password and
 *          :app_password) are substituted — psql's `:'name'` syntax is not
 *          SQL, and a raw driver would send it to the server verbatim
 *
 *   diff 1: applied files are recorded in public.schema_migrations. psql has
 *           no such bookkeeping, so entrypoint.sh relies on every migration
 *           being re-runnable. Most of ours are (`IF NOT EXISTS`), but
 *           `CREATE ROLE petin_ro` in 001 is not — re-running from scratch
 *           against an existing cluster fails there. Tracking makes the
 *           desktop app's "run migrations on every launch" cheap and safe.
 *   diff 2: a file that changed *after* being applied is reported as drift
 *           rather than silently ignored. Rewriting history is how a laptop
 *           and production end up with different schemas and nobody notices.
 *   diff 3: the whole run is skipped in one round-trip when nothing changed,
 *           so a warm launch costs a connect + one SELECT.
 *
 * Exit codes: 0 ok, 1 migration error, 2 config error.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const QUIET = process.env.PETINOS_MIGRATE_QUIET === '1';

// In the shipped bundle the migrations sit next to this file
// (Resources/sidecar/sandbox/sql). In the source tree they are one level up
// from app/ (repo-root/sandbox/sql). Both are legitimate; try both.
function findSqlDir() {
  const candidates = [
    process.env.PETINOS_SQL_DIR,
    path.join(HERE, 'sandbox', 'sql'),
    path.join(HERE, '..', 'sandbox', 'sql')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.readdirSync(dir).some(f => f.endsWith('.sql'))) return dir;
    } catch { /* next */ }
  }
  return candidates[candidates.length - 1];
}

const SQL_DIR = findSqlDir();

const log = (...a) => { if (!QUIET) console.log(...a); };

function fail(code, msg) {
  console.error('[migrate] ' + msg);
  process.exit(code);
}

const host = process.env.PGHOST || '127.0.0.1';
const port = Number(process.env.PGPORT || 55432);
const database = process.env.PGDATABASE || 'petinos';
const user = process.env.PGUSER || 'petinos';
const password = process.env.PGPASSWORD || process.env.PETINOS_APP_PASSWORD || '';

if (!fs.existsSync(SQL_DIR)) fail(2, 'sql directory not found: ' + SQL_DIR);

// 001_core_mock.sql hard-codes `GRANT CONNECT ON DATABASE petinos`, so a
// different PGDATABASE would half-apply and fail on the grant.
if (database !== 'petinos') {
  fail(2, 'migrations require PGDATABASE=petinos, got ' + database);
}

const vars = {
  app_password: process.env.PETINOS_APP_PASSWORD || password,
  ro_password: process.env.PETIN_RO_PASSWORD || process.env.PETINOS_APP_PASSWORD || password
};

/** Replace psql's `:'name'` with a properly escaped SQL string literal. */
function substitute(sql, file) {
  return sql.replace(/:'([A-Za-z_][A-Za-z0-9_]*)'/g, (match, name) => {
    if (!(name in vars)) fail(2, `unknown psql variable :'${name}' in ${file}`);
    return "'" + String(vars[name]).replace(/'/g, "''") + "'";
  });
}

function checksum(text) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function listMigrations() {
  return fs.readdirSync(SQL_DIR)
    .filter(f => f.endsWith('.sql'))
    .filter(f => !f.toLowerCase().includes('down'))
    .sort()
    .map(f => ({ file: f, version: f.replace(/\.sql$/, ''), full: path.join(SQL_DIR, f) }));
}

const client = new pg.Client({ host, port, database, user, password });
client.on('error', e => console.error('[migrate] client error: ' + e.message));

try {
  await client.connect();
} catch (e) {
  fail(2, `cannot connect to ${user}@${host}:${port}/${database} — ${e.message}`);
}

await client.query(`
  CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version    text PRIMARY KEY,
    checksum   text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    duration_ms integer
  )`);

const rows = (await client.query('SELECT version, checksum FROM public.schema_migrations')).rows;
const applied = new Map(rows.map(r => [r.version, r.checksum]));

const all = listMigrations();
const pending = [];
const drifted = [];

for (const m of all) {
  let body;
  try {
    body = fs.readFileSync(m.full, 'utf8');
  } catch (e) {
    fail(2, 'cannot read ' + m.file + ': ' + e.message);
  }
  m.sql = substitute(body, m.file);
  m.sum = checksum(m.sql);
  if (!applied.has(m.version)) pending.push(m);
  else if (applied.get(m.version) !== m.sum) drifted.push(m.version);
}

if (drifted.length) {
  console.warn('[migrate] WARNING: applied migration(s) changed on disk since they were run: ' +
    drifted.join(', ') + ' — the database was NOT re-applied.');
}

if (pending.length === 0) {
  log(`[migrate] up to date (${all.length} migrations, 0 pending)`);
  await client.end();
  process.exit(0);
}

log(`[migrate] ${pending.length} pending of ${all.length}`);

let done = 0;
for (const m of pending) {
  const t0 = Date.now();
  try {
    await client.query('BEGIN');
    await client.query(m.sql);
    await client.query(
      'INSERT INTO public.schema_migrations (version, checksum, duration_ms) VALUES ($1, $2, $3)',
      [m.version, m.sum, Date.now() - t0]
    );
    await client.query('COMMIT');
    done++;
    log(`[migrate]   ok  ${m.version} (${Date.now() - t0}ms)`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`[migrate] FAILED ${m.version}: ${e.message}`);
    if (e.position) console.error(`[migrate]   at position ${e.position} of the statement`);
    if (e.detail) console.error(`[migrate]   detail: ${e.detail}`);
    console.error(`[migrate]   ${done} file(s) committed before this one; this file rolled back.`);
    await client.end().catch(() => {});
    process.exit(1);
  }
}

const total = (await client.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n;
log(`[migrate] done — ${done} applied, ${total} total tracked`);
await client.end();
