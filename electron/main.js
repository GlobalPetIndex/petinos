const { app, BrowserWindow, Menu, shell, session, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const http = require('node:http');
const { createPgManager } = require('./pg');
const { createUpdater } = require('./updates');

/* Public builds are local-first. Cloud mode is opt-in via an injected URL. */
const PRODUCTION_URL = String(process.env.PETINOS_CLOUD_URL || '').trim();
const LOCAL_URL = 'http://127.0.0.1:7081';
/* Single source of truth: Info.plist (built from VERSION by the release
 * script) and package.json. This used to be a hardcoded literal, and the
 * 0.3.2 build shipped with `0.3.1` in it — Info.plist said 0.3.2, the About
 * menu said 0.3.1, and any version comparison built on it would have been
 * wrong in one direction or the other. */
const APP_VERSION = app.getVersion();
let win = null;
let updater = null;
let sidecar = null;
let pgManager = null;
let booting = null;
let shuttingDown = false;
function dbg(msg) { try { fs.appendFileSync('/tmp/petinos-sidecar-debug.log', new Date().toISOString() + ' ' + msg + '\n'); } catch {} }
const LOCAL_PORT = Number(process.env.PETINOS_LOCAL_PORT || 7081);
const LOCAL_API = `http://127.0.0.1:${LOCAL_PORT}`;

// Without this, Electron derives the userData directory from package.json's
// "name" — which is `petinos-desktop`, an internal slug. That puts the local
// database in ~/Library/Application Support/petinos-desktop, a path no user
// (or support engineer) would ever guess. Setting the name early fixes the
// directory, the app menu title and the About panel in one go.
// Scott-PetInOS：本地个人版，与线上公开版 PetInOS 用不同的 userData 目录，
// 避免 cookie 与本地数据库（pgdata）跟线上版互相覆盖 —— 这正是登录态「刷新回退」的一个根因。
app.setName('Scott-PetInOS');

// QA hook: lets a test run boot a completely isolated profile (own pgdata,
// own local.json) without touching the user's real ~/Library/Application Support.
if (process.env.PETINOS_USER_DATA) {
  try { app.setPath('userData', process.env.PETINOS_USER_DATA); } catch (e) { console.error('userData override', e.message); }
}

function baseUrl() {
  return process.env.PETINOS_APP_URL || LOCAL_URL;
}

function sidecarDir() {
  const candidates = [
    path.join(process.resourcesPath || '', 'sidecar'),
    path.join(__dirname, '..', 'app'),
    path.join(__dirname, '..', '..', 'sidecar'),
    path.join(__dirname, 'sidecar')
  ];
  for (const d of candidates) if (fs.existsSync(path.join(d, 'server.mjs'))) return d;
  return candidates[0];
}
function localJsonPath() {
  return path.join(app.getPath('userData'), 'local.json');
}
function readLocalJson() {
  try {
    const p = localJsonPath();
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch (e) { dbg('local.json unreadable: ' + e.message); }
  return {};
}
function writeLocalJson(patch) {
  const next = { ...readLocalJson(), ...patch };
  try {
    fs.mkdirSync(path.dirname(localJsonPath()), { recursive: true });
    fs.writeFileSync(localJsonPath(), JSON.stringify(next, null, 2), { mode: 0o600 });
  } catch (e) { dbg('local.json write failed: ' + e.message); }
  return next;
}
function localConfig() {
  const cfg = readLocalJson();
  return {
    PGHOST: process.env.PETINOS_LOCAL_PGHOST || cfg.PGHOST || '127.0.0.1',
    PGPORT: process.env.PETINOS_LOCAL_PGPORT || cfg.PGPORT || '55432',
    PGUSER: process.env.PETINOS_LOCAL_PGUSER || cfg.PGUSER || 'petinos',
    PGPASSWORD: process.env.PETINOS_LOCAL_PGPASSWORD || cfg.PGPASSWORD || '',
    PGDATABASE: process.env.PETINOS_LOCAL_PGDATABASE || cfg.PGDATABASE || 'petinos',
    PETINOS_APP_PASSWORD: process.env.PETINOS_LOCAL_APP_PASSWORD || cfg.PETINOS_APP_PASSWORD || '',
    MODEL_PROVIDER: process.env.PETINOS_LOCAL_MODEL_PROVIDER || cfg.MODEL_PROVIDER || 'ollama',
    OLLAMA_URL: process.env.PETINOS_LOCAL_OLLAMA_URL || cfg.OLLAMA_URL || 'http://127.0.0.1:11434',
    OLLAMA_MODEL: process.env.PETINOS_LOCAL_OLLAMA_MODEL || cfg.OLLAMA_MODEL || 'qwen2.5:7b',
    LLAMA_BASE_URL: process.env.PETINOS_LOCAL_LLAMA_BASE_URL || cfg.LLAMA_BASE_URL || 'http://127.0.0.1:8080/v1',
    LLAMA_MODEL: process.env.PETINOS_LOCAL_LLAMA_MODEL || cfg.LLAMA_MODEL || 'local-model'
  };
}
function health(url = LOCAL_API + '/api/health') {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const req = http.get(url, res => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => {
        if (res.statusCode !== 200) return finish(null);
        try { finish(JSON.parse(b)); } catch { finish(null); }
      });
      res.on('error', () => finish(null));
    });
    req.setTimeout(800, () => { finish(null); req.destroy(); });
    req.on('error', () => finish(null));
    setTimeout(() => { finish(null); req.destroy(); }, 1200).unref();
  });
}
function getPgManager() {
  if (!pgManager) {
    pgManager = createPgManager({
      resourcesPath: process.resourcesPath,
      userDataDir: app.getPath('userData'),
      debug: dbg
    });
  }
  return pgManager;
}

/* Boot the local stack: embedded Postgres -> migrations -> sidecar.
 *
 * Order matters and is the whole point of 0.3.1. 0.2.0 spawned the sidecar
 * first and then gave up with "please check that your local Postgres is
 * running" — an instruction the user could not follow, because we never
 * shipped one. Now the database is ours: initialise the cluster on first
 * launch, apply migrations, and only then start the API.
 *
 * Every failure path returns a readable reason instead of a generic dialog.
 * Callers decide what to do with it (main window offers cloud mode). */
async function bootLocal() {
  if (booting) return booting;
  booting = (async () => {
    const cfg = localConfig();

    /* Escape hatch for shops that already run their own PostgreSQL.
     * Default is the embedded cluster: an existing local.json must never be
     * able to silently point the app at some unrelated database (0.2.0's
     * local.json on this very machine still says PGPORT=5432, PGUSER=maintainer).
     * So embedded wins unless the user explicitly opts out. */
    const ownDb = process.env.PETINOS_SKIP_EMBEDDED_PG === '1' || cfg.USE_SYSTEM_PG === true;
    let dbCfg;
    if (ownDb) {
      dbg(`boot: using external postgres ${cfg.PGHOST}:${cfg.PGPORT}/${cfg.PGDATABASE} as ${cfg.PGUSER}`);
      dbCfg = { ...cfg };
    } else {
      dbg('boot: db step (embedded)');
      const info = await getPgManager().ensure();
      dbg(`boot: pg ready on ${info.host}:${info.port} reused=${info.reused}`);

      dbg('boot: migrate step');
      const mig = await getPgManager().migrate(info);
      if (mig) dbg('boot: ' + mig.split('\n').slice(-1)[0]);

      // 001 creates the login roles once. Reconcile them every boot so a
      // cluster built with a different password still authenticates.
      await getPgManager().syncRolePasswords(info);

      dbCfg = {
        ...cfg,
        PGHOST: info.host,
        PGPORT: String(info.port),
        PGUSER: info.user,
        PGPASSWORD: info.password,
        PGDATABASE: info.database,
        /* Both of these MUST be the embedded cluster's password, with no
         * fallback to local.json. app/server.mjs authenticates with
         * PETINOS_APP_PASSWORD (not PGPASSWORD) — migration 001 creates the
         * petinos_app role with whatever we passed to the migration runner.
         * A leftover local.json from 0.2.0 still carries a password for the
         * user's own Postgres; letting it win produced
         *   {"error":"password authentication failed for user \"petinos\""}
         * and the app fell back to cloud mode after a 30s health timeout. */
        PETINOS_APP_PASSWORD: info.password,
        PETIN_RO_PASSWORD: info.password
      };
    }

    dbg('boot: sidecar step');
    const ok = await startSidecar(dbCfg);
    if (!ok) throw new Error('本地 API 启动失败，详见 /tmp/petinos-sidecar-debug.log');
    return { ok: true, port: dbCfg.PGPORT };
  })().finally(() => { booting = null; });
  return booting;
}

async function startSidecar(cfg) {
  dbg('ensure start, local=' + LOCAL_API);
  /* 7081 健康 ≠ 是自己的 sidecar：可能是别的 PetInOS 实例（或开发沙箱）占着端口。
     用 /api/health 回带的 dbPort 和嵌入式 PG 的端口比对，能分辨「自己的」还是「别人的」。 */
  const h0 = await health();
  if (h0 && Number(h0.dbPort) === Number(cfg.PGPORT)) { dbg('sidecar already healthy (own)'); return true; }
  if (h0) {
    dbg('port conflict: 7081 answered dbPort=' + h0.dbPort + ' but embedded pg=' + cfg.PGPORT);
    throw new Error(`本地端口 7081 已被另一个实例占用（数据库端口 ${h0.dbPort} ≠ 本机 ${cfg.PGPORT}）。请关闭其他 PetInOS 实例后重试。`);
  }
  if (sidecar && !sidecar.killed) {
    for (let i = 0; i < 30; i++) { const h = await health(); if (h && Number(h.dbPort) === Number(cfg.PGPORT)) return true; await new Promise(r => setTimeout(r, 500)); }
    return false;
  }
  const dir = sidecarDir();
  const server = path.join(dir, 'server.mjs');
  if (!fs.existsSync(server)) throw new Error('本地 sidecar 未打包：找不到 ' + server);
  dbg('spawn ' + server + ' cwd=' + dir + ' pg=' + cfg.PGPORT + ' user=' + cfg.PGUSER + ' model=' + cfg.OLLAMA_MODEL);
  sidecar = spawn(process.execPath, [server], {
    cwd: dir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      BIND_HOST: '127.0.0.1',
      PETINOS_API_PORT: String(LOCAL_PORT),
      AUTH_ENFORCE: '1',
      /* 本地 APP 免登录：让 sidecar 只在本机开放一次性 bootstrap 端点。
         server.mjs 侧还会再核来源 IP，两个条件缺一不可。 */
      PETINOS_LOCAL_MODE: '1',
      PETINOS_NOTIFY: 'off',
      ...cfg,
      PATH: process.env.PATH || '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  sidecar.stdout.on('data', d => console.log('[sidecar]', String(d).trim()));
  sidecar.stderr.on('data', d => console.error('[sidecar]', String(d).trim()));
  sidecar.on('error', e => dbg('spawn error: ' + e.message));
  sidecar.on('exit', code => { dbg('sidecar exit ' + code); console.log('[sidecar] exit', code); });
  for (let i = 0; i < 60; i++) {
    const h = await health(); if (h && Number(h.dbPort) === Number(cfg.PGPORT)) { dbg('sidecar healthy at ' + i); return true; }
    await new Promise(r => setTimeout(r, 500));
  }
  dbg('sidecar failed to become healthy');
  return false;
}

/** Kept for the Environment menu: boot and fall back to cloud on failure. */
async function ensureLocalBackend() {
  try {
    await bootLocal();
    return true;
  } catch (e) {
    dbg('bootLocal failed: ' + e.message);
    await dialog.showMessageBox({
      type: 'error',
      message: '本地模式启动失败',
      detail: e.message + '\n\n可以继续使用云端模式，数据与功能一致。',
      buttons: ['使用云端模式', '知道了'],
      defaultId: 0
    });
    return false;
  }
}

/* First-run mode choice. Native dialog rather than a web page: it appears
 * before any window exists, so there is no renderer to ask, and it is the one
 * moment where "cloud or local?" is a fair question — after this, the answer
 * is remembered in userData/local.json and switchable from the menu. */
async function resolveStartupMode() {
  const switches = process.argv.slice(1).filter(a => a.startsWith('--')).join(' ');
  dbg(`startup: argv=[${process.argv.slice(1).join(' ')}] switches=[${switches}] env=${process.env.PETINOS_MODE || '-'}`);
  const forced = process.env.PETINOS_MODE || (app.commandLine.hasSwitch('local') ? 'local'
    : app.commandLine.hasSwitch('cloud') ? 'cloud' : '');
  if (forced === 'local' || forced === 'cloud') return forced;
  const saved = readLocalJson().MODE;
  if (saved === 'local' || saved === 'cloud') return saved;

  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['云端模式', '本地模式'],
    defaultId: 0,
    cancelId: 0,
    message: '选择运行模式',
    detail: [
      PRODUCTION_URL ? `云端模式：连接发行方显式配置的地址 ${PRODUCTION_URL}` : '云端模式未配置；当前版本仅支持本地模式。',
      '本地模式：数据库与模型接口全部运行在这台电脑上，数据不出本机，可离线使用。首次启动需要初始化数据库（约 1 分钟，仅一次）。',
      '',
      '之后可以在菜单「Environment」中随时切换。'
    ].join('\n')
  });
  const mode = response === 1 && PRODUCTION_URL ? 'cloud' : 'local';
  writeLocalJson({ MODE: mode });
  dbg('first run mode chosen: ' + mode);
  return mode;
}

function splashPage(title, detail) {
  const html = `<!doctype html><meta charset="utf-8"><title>Scott-PetInOS</title>
<style>
  html,body{height:100%;margin:0;background:#fdfaf4;color:#1f2421;
    font:14px/1.6 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;
    display:flex;align-items:center;justify-content:center;-webkit-user-select:none}
  .w{text-align:center;max-width:420px;padding:0 24px}
  .b{font-size:19px;font-weight:650;letter-spacing:.2px;margin-bottom:6px}
  .s{font-size:12px;color:#7a8479;letter-spacing:.6px;text-transform:uppercase;margin-bottom:26px}
  .d{color:#5b635c;font-size:13px;white-space:pre-line}
  .p{margin:24px auto 0;width:190px;height:3px;border-radius:3px;background:#e6e2d8;overflow:hidden}
  .p i{display:block;height:100%;width:38%;background:#2f6b4f;border-radius:3px;
    animation:m 1.35s ease-in-out infinite}
  @keyframes m{0%{transform:translateX(-100%)}100%{transform:translateX(360%)}}
</style>
<div class="w">
  <div class="b">${title}</div>
  <div class="s">Scott-PetInOS</div>
  <div class="d">${detail}</div>
  <div class="p"><i></i></div>
</div>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

/** Boot local mode with a splash window, falling back to cloud on failure. */
async function startLocalMode() {
  createWindow(splashPage('正在启动本地模式', '首次启动需要初始化本机数据库并导入基础数据，请稍候…'));
  try {
    const r = await bootLocal();
    dbg('local ready, db port ' + r.port);
    /* 免登录：先拿本机管理员会话，再加载页面。必须在 loadURL 之前完成，
       否则前端 bootAuth() 先看到 401 就把登录页亮出来了。
       失败不阻断启动 —— 退回登录页让用户输入邮箱密码，比卡在启动页好。 */
    let autologin = false;
    try {
      const res = await fetch(LOCAL_API + '/api/auth/local-bootstrap', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
      });
      /* Node 的 fetch 不共享 Electron 渲染进程的 cookie jar —— 必须把
         Set-Cookie 显式写进 defaultSession，否则浏览器加载页面时仍然没会话。 */
      const setCookie = res.headers.get('set-cookie') || '';
      const m = /(?:^|;\s*)(petinos_session)=([^;]+)/.exec(setCookie);
      if (res.ok && m) {
        await session.defaultSession.cookies.set({
          url: LOCAL_API, name: m[1], value: m[2], httpOnly: true, sameSite: 'lax',
          expirationDate: Math.floor(Date.now()/1000) + 7*24*3600
        });
        autologin = true;
      }
      dbg('local bootstrap ' + res.status + (autologin ? ' (auto-login)' : ''));
    } catch (e) { dbg('local bootstrap failed: ' + e.message); }
    writeLocalJson({ MODE: 'local' });
    win.loadURL(LOCAL_API);
    return true;
  } catch (e) {
    dbg('local boot failed: ' + e.message);
    const { response } = await dialog.showMessageBox({
      type: 'error',
      message: '本地模式启动失败',
      detail: e.message + '\n\n可以改用云端模式继续使用，功能与数据一致。',
      buttons: ['使用云端模式', '退出'],
      defaultId: 0,
      cancelId: 0
    });
    if (response === 0) {
      writeLocalJson({ MODE: 'cloud' });
      win.loadURL(PRODUCTION_URL);
      return false;
    }
    app.quit();
    return false;
  }
}

function createWindow(url = baseUrl()) {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'Scott-PetInOS',
    backgroundColor: '#fdfaf4',
    show: false,
    icon: fs.existsSync(path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'))
      ? path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png') : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.once('ready-to-show', () => { win.show(); win.focus(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\/(app\.petin\.ai|127\.0\.0\.1|localhost)(:|\/|$)/.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 760 } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    let host = '';
    try { host = new URL(url).hostname; } catch {}
    if (host && !['app.example.com', '127.0.0.1', 'localhost'].includes(host)) {
      event.preventDefault(); shell.openExternal(url);
    }
  });
  win.webContents.on('context-menu', () => {
    Menu.buildFromTemplate([
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
    ]).popup({ window: win });
  });
  // The renderer asks for the current status on boot (ipc), but a check that
  // finished while the splash page was still showing would otherwise be lost.
  // Replaying it on every load also covers Reload / mode switches.
  win.webContents.on('did-finish-load', () => {
    const st = getUpdater().getStatus();
    if (st.state !== 'idle') {
      try { win.webContents.send('petinos:update-status', st); } catch {}
    }
    qaShoot();
  });
  win.loadURL(url);
  return win;
}

/* QA hook, inactive unless PETINOS_QA_SHOT is set.
 *
 * Release verification needs a picture of the actual packaged window: the
 * update banner is injected by preload into a page we do not control, and
 * "it should be there" is not evidence. capturePage() works on a window that
 * is not on screen, so this runs headless-ish over SSH too.
 *
 *   PETINOS_QA_SHOT=/tmp/shot.png PETINOS_QA_SHOT_DELAY=6000 ...
 *     -> writes the PNG, dumps a few facts to /tmp/petinos-qa.json, quits 0.
 */
function qaShoot() {
  const target = process.env.PETINOS_QA_SHOT;
  if (!target) return;
  const delay = Number(process.env.PETINOS_QA_SHOT_DELAY || 6000);
  setTimeout(async () => {
    try {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(target, img.toPNG());
      const probe = await win.webContents.executeJavaScript(`(() => ({
        title: document.title,
        url: location.href,
        banner: (document.body && document.body.textContent || '').includes('可以下载'),
        dismissed: (() => { try { return localStorage.getItem('petinos.update.dismissed'); } catch (e) { return null; } })()
      }))()`);
      const info = {
        shot: target,
        appVersion: APP_VERSION,
        update: getUpdater().getStatus(),
        probe
      };
      fs.writeFileSync('/tmp/petinos-qa.json', JSON.stringify(info, null, 2));
      dbg('qa shot written ' + target);
      console.log('QA ' + JSON.stringify(info.probe) + ' state=' + info.update.state);
      setTimeout(() => app.quit(), 300);
    } catch (e) {
      dbg('qa shot failed: ' + e.message);
      try { fs.writeFileSync('/tmp/petinos-qa.json', JSON.stringify({ error: e.message })); } catch {}
      app.quit();
    }
  }, delay);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => win?.webContents.reload() },
      { label: 'Back', accelerator: isMac ? 'Cmd+[' : 'Alt+Left', click: () => { if (win?.webContents.canGoBack()) win.webContents.goBack(); } },
      { label: 'Forward', accelerator: isMac ? 'Cmd+]' : 'Alt+Right', click: () => { if (win?.webContents.canGoForward()) win.webContents.goForward(); } },
      { type: 'separator' },
      { role: 'toggleDevTools' },
      { role: 'togglefullscreen' }
    ]},
    { label: 'Environment', submenu: [
      ...(PRODUCTION_URL ? [{ label: 'Cloud · configured URL', click: () => { writeLocalJson({ MODE: 'cloud' }); win?.loadURL(PRODUCTION_URL); } }] : []),
      { label: 'Local · 本机模式（离线）', click: async () => { await startLocalMode(); } },
      { type: 'separator' },
      { label: 'Open in Browser', click: () => { if (win) shell.openExternal(win.webContents.getURL()); } }
    ]},
    { role: 'help', submenu: [
      { label: `Scott-PetInOS ${APP_VERSION}`, enabled: false },
      { label: 'Check for Updates…', click: () => checkForUpdates({ interactive: true }) },
      { type: 'separator' },
      ...(PRODUCTION_URL ? [{ label: 'Open configured cloud URL', click: () => shell.openExternal(PRODUCTION_URL) }] : [])
    ]}
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------ updates ---
 *
 * The feed is polled, not enforced: see electron/updates.js for why there is
 * no Squirrel auto-install here. This block is only plumbing — who hears about
 * a result, and what a click on "download" opens. */
function broadcastUpdate(status) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue;
    try { w.webContents.send('petinos:update-status', status); } catch {}
  }
}

function getUpdater() {
  if (!updater) {
    updater = createUpdater({
      version: APP_VERSION,
      platform: process.platform === 'darwin' ? 'darwin' : 'win32',
      arch: process.arch,
      /* Scott-PetInOS 个人版用独立更新源，与线上公开版 petinos-latest 隔离：
         本地版不会因为线上版发新版就弹「可以下载」的横幅。 */
      feedUrl: process.env.PETINOS_UPDATE_FEED || '',
      debug: dbg,
      onStatus: broadcastUpdate
    });
  }
  return updater;
}

async function checkForUpdates({ interactive = false } = {}) {
  const u = getUpdater();
  const st = await u.check({ force: interactive });
  if (!interactive) return st;
  if (st.state === 'available') {
    const mb = st.bytes ? ` · ${(st.bytes / 1048576).toFixed(0)} MB` : '';
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: `PetInOS ${st.latest} 可以下载了`,
      detail: [
        `当前版本 ${st.current}${mb}`,
        st.notes.length ? '\n更新内容：\n' + st.notes.map(n => '· ' + n).join('\n') : '',
        '\n下载后手动拖入「应用程序」覆盖即可，本机数据不受影响。',
        '已下载并继续使用的旧版本可以一直用下去。'
      ].filter(Boolean).join('\n'),
      buttons: ['下载', '稍后'],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) shell.openExternal(st.downloadUrl);
  } else if (st.state === 'current') {
    await dialog.showMessageBox({
      type: 'info',
      message: '已是最新版本',
      detail: `当前 PetInOS ${st.current}，更新源没有更新的版本。`,
      buttons: ['好']
    });
  } else if (st.state === 'error') {
    await dialog.showMessageBox({
      type: 'warning',
      message: '检查更新失败',
      detail: '无法连接更新源（离线模式下正常）。\n\n' + (st.error || ''),
      buttons: ['好']
    });
  }
  return st;
}

function registerUpdateIpc() {
  ipcMain.handle('petinos:update-check', async () => getUpdater().check({ force: true }));
  ipcMain.handle('petinos:update-status', () => getUpdater().getStatus());
  ipcMain.handle('petinos:update-open', async () => {
    const st = getUpdater().getStatus();
    if (st.state === 'available' && st.downloadUrl) {
      await shell.openExternal(st.downloadUrl);
      return { ok: true, opened: st.downloadUrl };
    }
    return { ok: false, error: '未配置发行方下载地址' };
  });
  ipcMain.handle('petinos:app-info', () => ({
    version: APP_VERSION,
    platform: process.platform,
    arch: process.arch
  }));
}


const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  /* SIGTERM/SIGINT do not run `before-quit` on their own — Node terminates on
   * the default disposition. Without these two lines, `kill <app>` (or a
   * logout that escalates, or CI) leaves a postmaster running against
   * ~/Library/Application Support/PetInOS/pgdata. The next launch recovers by
   * reusing the live cluster, but an orphaned database process holding 40 MB
   * of shared memory is not something to leave behind on purpose. */
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => { dbg('signal ' + sig + ' -> quit'); app.quit(); });
  }
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(['clipboard-read', 'clipboard-write', 'notifications'].includes(permission));
    });
    buildMenu();
    registerUpdateIpc();
    const mode = await resolveStartupMode();
    dbg('startup mode=' + mode);
    if (mode === 'local') {
      await startLocalMode();
    } else {
      createWindow(PRODUCTION_URL);
    }
    // Started after the first window exists so an "available" result has
    // somewhere to land. Failures are silent by design: local mode is often
    // genuinely offline, and a modal on launch would be hostile.
    getUpdater().start();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (updater) { try { updater.stop(); } catch {} }
    if (sidecar && !sidecar.killed) { try { sidecar.kill(); } catch {} }
    if (pgManager) {
      // Synchronous on purpose: an async stop here would race app teardown and
      // leave an orphaned postmaster holding the data directory lock.
      try { const r = pgManager.stopSync(); dbg('pg stop ' + JSON.stringify(r)); } catch (e) { dbg('pg stop failed ' + e.message); }
    }
  });
}
