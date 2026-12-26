'use strict';

/**
 * Embedded PostgreSQL lifecycle for the PetInOS desktop app.
 *
 * Why this module exists
 * ----------------------
 * 0.2.0 shipped a sidecar that assumed somebody else had already started a
 * Postgres on 127.0.0.1:55432 — when nothing was there the user got a dialog
 * saying "please check that your local Postgres is running". That is not
 * "download and it works". This module owns the whole lifecycle instead:
 *
 *     initdb (first run only) -> pg_ctl start -> CREATE DATABASE petinos
 *
 * The server binaries live in <Resources>/pg and are relocatable: every
 * dylib reference goes through `@loader_path/../lib` (LC_RPATH), so the
 * bundle keeps working after being moved into /Applications. That is the
 * property we depend on, and it is verified — not assumed — by
 * `electron/prepare-pg.sh` and by the smoke test in docs/PG-EMBEDDED.md.
 *
 * Three decisions worth knowing about
 * -----------------------------------
 * 1. **The port is discovered, not hard-coded.** 55432 is the default, but a
 *    developer machine often already has a Postgres bound there (this repo's
 *    own docker-compose does). If we cannot bind, we walk 55432..55462 and
 *    take the first free one. `postmaster.pid` is the source of truth for
 *    which port *our* instance is on, so a second launch of the app reuses
 *    the running cluster instead of failing to bind.
 *
 * 2. **Auth is scram, not trust.** initdb writes a generated password into
 *    `<userData>/pg-secret.json` (mode 0600) and configures
 *    `--auth-host=scram-sha-256`. Local-only traffic, but a trust rule on
 *    127.0.0.1 means *any* local account can read the tenant database.
 *
 * 3. **Settings go into an include file, not `-o`.** Passing
 *    `-o "-c foo='/path with space'"` through pg_ctl means re-implementing
 *    Postgres' own quoting rules. Instead we write `petinos.auto.conf` and
 *    add one `include` line to postgresql.conf, once. Port changes then cost
 *    a file rewrite rather than an quoting bug.
 */

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const PG_MAJOR = 18;
const DEFAULT_PORT = 55432;
const PORT_SCAN = 30; // 55432 .. 55462
const DB_NAME = 'petinos';
const SUPERUSER = 'petinos';

function noop() {}

function portIsFree(port) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function readPidFile(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const pid = Number(lines[0]);
    const port = Number(lines[3]);
    if (!Number.isFinite(pid) || pid <= 0) return null;
    if (!pidAlive(pid)) return null;
    return { pid, port: Number.isFinite(port) && port > 0 ? port : null };
  } catch {
    return null;
  }
}

function run(cmd, args, opts = {}) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => resolve({ code: -1, out, err: err + '\n' + e.message }));
    child.on('close', code => resolve({ code, out, err }));
  });
}

function createPgManager(opts = {}) {
  const resourcesPath = opts.resourcesPath || process.resourcesPath || '';
  const userDataDir = opts.userDataDir;
  const dbg = opts.debug || noop;

  const dataDir = path.join(userDataDir, 'pgdata');
  const logFile = path.join(userDataDir, 'pg.log');
  const secretFile = path.join(userDataDir, 'pg-secret.json');
  const autoConf = path.join(dataDir, 'petinos.auto.conf');

  let ensuring = null;
  let startedByUs = false;
  let activePort = null;

  function pgRoot() {
    const candidates = [
      path.join(resourcesPath, 'pg'),
      path.join(__dirname, 'pg'),
      path.join(__dirname, '..', 'electron', 'pg')
    ];
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, 'bin', 'pg_ctl')) &&
          fs.existsSync(path.join(dir, 'bin', 'initdb')) &&
          fs.existsSync(path.join(dir, 'bin', 'postgres'))) {
        return dir;
      }
    }
    return null;
  }

  function resolveModule(name) {
    const candidates = [
      path.join(resourcesPath, 'sidecar', 'node_modules', name),
      path.join(__dirname, '..', 'app', 'node_modules', name),
      name
    ];
    for (const c of candidates) {
      try { return require(c); } catch { /* next */ }
    }
    throw new Error('cannot resolve node module: ' + name);
  }

  function loadSecret() {
    try {
      const raw = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
      if (raw && typeof raw.password === 'string' && raw.password.length >= 24) return raw.password;
    } catch { /* regenerate below */ }
    const password = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(secretFile, JSON.stringify({ password, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    try { fs.chmodSync(secretFile, 0o600); } catch {}
    return password;
  }

  function binVersion() {
    const r = spawnSync(path.join(pgRoot() || '', 'bin', 'postgres'), ['--version'], { encoding: 'utf8' });
    const m = /(\d+)\.(\d+)/.exec(r.stdout || '');
    return m ? { major: Number(m[1]), raw: (r.stdout || '').trim() } : null;
  }

  async function initdb(root, password) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const pwFile = path.join(userDataDir, '.pgpw.tmp');
    fs.writeFileSync(pwFile, password, { mode: 0o600 });
    dbg('initdb -> ' + dataDir);
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    delete env.PGDATA;
    const r = await run(path.join(root, 'bin', 'initdb'), [
      '-D', dataDir,
      '-U', SUPERUSER,
      '--pwfile', pwFile,
      '--auth-local=trust',
      '--auth-host=scram-sha-256',
      '-E', 'UTF8',
      '--locale=C'
    ], { env });
    try { fs.unlinkSync(pwFile); } catch {}
    if (r.code !== 0) {
      throw new Error('initdb failed (' + r.code + '): ' + (r.err || r.out).trim().slice(-800));
    }
    dbg('initdb ok');
  }

  function writeAutoConf(port) {
    const body = [
      '# Written by PetInOS on every launch. Do not edit: changes are overwritten.',
      "listen_addresses = '127.0.0.1'",
      'port = ' + port,
      'max_connections = 40',
      "log_min_messages = 'warning'",
      'log_line_prefix = \'%m [%p] \'',
      "timezone = 'UTC'",
      "datestyle = 'iso, mdy'",
      'fsync = on',
      'synchronous_commit = on'
    ].join('\n') + '\n';
    fs.writeFileSync(autoConf, body, { mode: 0o600 });

    const main = path.join(dataDir, 'postgresql.conf');
    const includeLine = "include = 'petinos.auto.conf'";
    let text = '';
    try { text = fs.readFileSync(main, 'utf8'); } catch { text = ''; }
    if (!text.includes('petinos.auto.conf')) {
      fs.appendFileSync(main, '\n# --- PetInOS embedded instance ---\n' + includeLine + '\n');
    }
  }

  async function pickPort() {
    const pid = readPidFile(path.join(dataDir, 'postmaster.pid'));
    if (pid && pid.port) {
      dbg('reusing running cluster on port ' + pid.port + ' (pid ' + pid.pid + ')');
      return { port: pid.port, alreadyRunning: true };
    }
    for (let p = DEFAULT_PORT; p < DEFAULT_PORT + PORT_SCAN; p++) {
      if (await portIsFree(p)) return { port: p, alreadyRunning: false };
    }
    throw new Error('no free port in ' + DEFAULT_PORT + '..' + (DEFAULT_PORT + PORT_SCAN - 1));
  }

  async function startServer(root, port) {
    writeAutoConf(port);
    dbg('pg_ctl start port=' + port);
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    delete env.PGDATA;
    const r = await run(path.join(root, 'bin', 'pg_ctl'), [
      'start', '-D', dataDir, '-l', logFile, '-w', '-t', '60'
    ], { env });
    if (r.code !== 0) {
      let tail = '';
      try { tail = fs.readFileSync(logFile, 'utf8').split('\n').slice(-25).join('\n'); } catch {}
      throw new Error('pg_ctl start failed (' + r.code + '): ' + (r.err || r.out).trim().slice(-500) + '\n' + tail);
    }
    startedByUs = true;
    dbg('pg_ctl start ok');
  }

  async function ensureDatabase(port, password) {
    const pg = resolveModule('pg');
    const client = new pg.Client({
      host: '127.0.0.1', port, user: SUPERUSER, password, database: 'postgres'
    });
    await client.connect();
    try {
      const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
      if (exists.rowCount === 0) {
        await client.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0`);
        dbg('created database ' + DB_NAME);
      }
    } finally {
      await client.end().catch(noop);
    }
  }

  /* Make the login roles' passwords match what this launch will authenticate
   * with.
   *
   * Migration 001 sets them once, from the password passed to the migration
   * run. If that value ever differed from the current one — a local.json left
   * over from 0.2.0, a profile copied between machines, a bug fixed after the
   * fact — the cluster keeps the old hash and every query fails with
   * "password authentication failed". There is no user-facing way to recover
   * from that short of deleting pgdata, so reconcile on every boot instead.
   * ALTER ROLE is idempotent and costs ~2 ms. */
  async function syncRolePasswords(info) {
    const pg = resolveModule('pg');
    const client = new pg.Client({
      host: info.host, port: info.port, user: info.user,
      password: info.password, database: info.database
    });
    await client.connect();
    const changed = [];
    try {
      for (const role of ['petinos_app', 'petin_ro']) {
        const r = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
        if (r.rowCount === 0) continue; // migrations have not created it yet
        await client.query(`ALTER ROLE ${role} PASSWORD ${client.escapeLiteral(info.password)}`);
        changed.push(role);
      }
    } finally {
      await client.end().catch(noop);
    }
    if (changed.length) dbg('role passwords reconciled: ' + changed.join(', '));
    return changed;
  }

  async function ensureOnce() {
    const root = pgRoot();
    if (!root) {
      throw new Error('embedded PostgreSQL binaries not found — expected <Resources>/pg/bin/pg_ctl');
    }
    const v = binVersion();
    dbg('binaries ' + root + ' version=' + (v ? v.raw : 'unknown'));

    if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
      dbg('no cluster in ' + dataDir + ' — initialising');
      await initdb(root, loadSecret());
    } else {
      const onDisk = Number(fs.readFileSync(path.join(dataDir, 'PG_VERSION'), 'utf8').trim().split('.')[0]);
      if (v && onDisk !== v.major) {
        throw new Error(
          'local cluster was created by PostgreSQL ' + onDisk + ' but this build ships ' + v.raw + '. ' +
          'Remove ' + dataDir + ' to re-initialise (local data will be lost).'
        );
      }
    }

    const { port, alreadyRunning } = await pickPort();
    activePort = port;
    if (!alreadyRunning) await startServer(root, port);

    const password = loadSecret();
    await ensureDatabase(port, password);

    return {
      host: '127.0.0.1',
      port,
      user: SUPERUSER,
      password,
      database: DB_NAME,
      dataDir,
      reused: alreadyRunning
    };
  }

  return {
    /** Boot the cluster if needed. Idempotent and concurrency-safe. */
    ensure() {
      if (!ensuring) {
        ensuring = ensureOnce().catch(err => { ensuring = null; throw err; });
      }
      return ensuring;
    },

    get port() { return activePort; },

    /** Reconcile petinos_app / petin_ro passwords with the current secret. */
    syncRolePasswords(info) {
      return syncRolePasswords(info);
    },

    /** Stop the cluster if this process is the one that started it. */
    stopSync() {
      if (!startedByUs) return { stopped: false, reason: 'not started by this process' };
      const root = pgRoot();
      if (!root) return { stopped: false, reason: 'binaries missing' };
      const r = spawnSync(path.join(root, 'bin', 'pg_ctl'), [
        'stop', '-D', dataDir, '-m', 'fast', '-w', '-t', '15'
      ], { encoding: 'utf8', timeout: 20000 });
      startedByUs = false;
      dbg('pg_ctl stop code=' + r.status);
      return { stopped: r.status === 0, code: r.status };
    },

    /** Run the SQL migration set against the embedded cluster. */
    async migrate(info) {      const sidecar = sidecarDirFrom(resourcesPath);
      const runner = path.join(sidecar, 'migrate.mjs');
      if (!fs.existsSync(runner)) throw new Error('migration runner missing: ' + runner);
      dbg('migrate via ' + runner);
      const r = await run(process.execPath, [runner], {
        cwd: sidecar,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          PGHOST: info.host,
          PGPORT: String(info.port),
          PGUSER: info.user,
          PGPASSWORD: info.password,
          PGDATABASE: info.database,
          // Deterministic on purpose: migration 001 does
          //   CREATE ROLE petinos_app LOGIN PASSWORD :'app_password'
          // so the role's password is exactly what we pass here. It must equal
          // what the sidecar will authenticate with, or every query fails with
          // "password authentication failed" at first launch.
          PETINOS_APP_PASSWORD: info.password,
          PETIN_RO_PASSWORD: info.password,
          PATH: process.env.PATH || '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin'
        }
      });
      if (r.code !== 0) {
        throw new Error('migrations failed (' + r.code + '): ' + (r.err || r.out).trim().slice(-1200));
      }
      return (r.out || '').trim();
    }
  };
}

function sidecarDirFrom(resourcesPath) {
  const candidates = [
    path.join(resourcesPath || '', 'sidecar'),
    path.join(__dirname, '..', 'app')
  ];
  for (const d of candidates) if (fs.existsSync(path.join(d, 'server.mjs'))) return d;
  return candidates[0];
}

module.exports = { createPgManager, PG_MAJOR, DB_NAME };
