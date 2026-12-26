/* Update checker for PetInOS.
 *
 * Deliberately NOT Electron's built-in `autoUpdater` (Squirrel.Mac).
 *
 * Squirrel.Mac replaces the .app in place, which is the wrong trade for this
 * product: local mode owns a 100+ MB embedded PostgreSQL cluster inside
 * ~/Library/Application Support, and the licence we sell is "you may keep
 * running the version you downloaded". Silently swapping the binary under a
 * paying customer is a bug in that model, not a feature.
 *
 * So: poll a plain JSON feed, compare versions, and tell the user. The
 * download itself is an explicit click, which lands on the notarised dmg.
 * This also keeps us honest — no code path where "checking for updates"
 * implies "and it will install itself".
 *
 * Feed shape (served from the same host as the dmg):
 *   {
 *     "product": "PetInOS", "channel": "stable",
 *     "platform": "darwin", "arch": "arm64",
 *     "version": "0.3.3", "minOS": "12.0",
 *     "releasedAt": "2026-11-01T02:10:00Z",
 *     "notes": ["..."],
 *     "download": { "url": "https://...dmg", "bytes": 189882401, "sha256": "..." },
 *     "page": "https://example.com/download"
 *   }
 */
'use strict';

const https = require('node:https');
const http = require('node:http');

const DEFAULT_FEED = '';
const FIRST_DELAY_MS = 8000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;

/** Numeric semver compare. Returns >0 if a>b, <0 if a<b, 0 if equal.
 *  Tolerates a leading "v", pre-release suffixes and 2-part versions, because
 *  a feed edited by hand will eventually contain all three. */
function compareVersions(a, b) {
  const norm = v => String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map(x => parseInt(x, 10))
    .map(x => (Number.isFinite(x) ? x : 0));
  const pa = norm(a);
  const pb = norm(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function getJson(url, debug) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    const lib = url.startsWith('http://') ? http : https;
    let req;
    try {
      req = lib.get(url, {
        headers: {
          'user-agent': 'PetInOS-Updater',
          accept: 'application/json',
          // Feeds behind Cloudflare answer stale JSON to unknown clients.
          'cache-control': 'no-cache'
        }
      }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          return done(reject, new Error('feed http ' + res.statusCode));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', d => {
          body += d;
          if (body.length > 512 * 1024) { req.destroy(); done(reject, new Error('feed too large')); }
        });
        res.on('end', () => {
          try { done(resolve, JSON.parse(body)); }
          catch (e) { done(reject, new Error('feed not json: ' + e.message)); }
        });
        res.on('error', e => done(reject, e));
      });
    } catch (e) {
      return done(reject, e);
    }
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy();
      done(reject, new Error('feed timeout'));
    });
    req.on('error', e => done(reject, e));
  });
}

function createUpdater(opts) {
  const version = opts.version;
  const platform = opts.platform || 'darwin';
  const arch = opts.arch || 'arm64';
  const feedUrl = opts.feedUrl || process.env.PETINOS_UPDATE_FEED || DEFAULT_FEED;
  const debug = opts.debug || (() => {});
  const onStatus = opts.onStatus || (() => {});

  let timer = null;
  let firstTimer = null;
  let inflight = null;
  let status = {
    state: 'idle',          // idle | checking | current | available | error
    current: version,
    latest: null,
    notes: [],
    downloadUrl: null,
    bytes: 0,
    sha256: null,
    page: null,
    minOS: null,
    releasedAt: null,
    checkedAt: null,
    error: null,
    feed: feedUrl
  };

  function emit(patch) {
    status = { ...status, ...patch };
    try { onStatus(status); } catch (e) { debug('onStatus threw: ' + e.message); }
    return status;
  }

  /** Validate before trusting: a malformed feed must never be able to point
   *  the "download" button at a non-https URL. */
  function validate(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('feed empty');
    const v = String(payload.version || '').trim();
    if (!/^\d+(\.\d+){1,3}([-+].*)?$/.test(v)) throw new Error('feed version invalid: ' + v);
    const dl = payload.download || {};
    const url = String(dl.url || '');
    if (!/^https:\/\/[^\s]+$/i.test(url)) throw new Error('feed download.url must be https');
    const feedPlatform = payload.platform || platform;
    if (feedPlatform !== platform) throw new Error('feed platform ' + feedPlatform + ' != ' + platform);
    return {
      version: v,
      notes: Array.isArray(payload.notes) ? payload.notes.map(String).slice(0, 20) : [],
      downloadUrl: url,
      bytes: Number(dl.bytes) || 0,
      sha256: dl.sha256 ? String(dl.sha256) : null,
      page: /^https:\/\//i.test(String(payload.page || '')) ? String(payload.page) : null,
      minOS: payload.minOS ? String(payload.minOS) : null,
      releasedAt: payload.releasedAt ? String(payload.releasedAt) : null
    };
  }

  async function check({ force = false } = {}) {
    if (inflight) return inflight;
    if (!feedUrl) return emit({ state: 'disabled', latest: null, downloadUrl: null, checkedAt: new Date().toISOString(), error: null });
    // A cached "available" answer is reused for manual re-checks inside the
    // same session unless forced; otherwise the menu item feels broken.
    if (!force && status.state === 'available') return status;
    inflight = (async () => {
      emit({ state: 'checking', error: null });
      try {
        const payload = await getJson(feedUrl, debug);
        const f = validate(payload);
        const cmp = compareVersions(f.version, version);
        debug(`update check: feed=${f.version} current=${version} cmp=${cmp}`);
        if (cmp <= 0) {
          return emit({
            state: 'current', latest: f.version, notes: [], checkedAt: new Date().toISOString(),
            downloadUrl: null, bytes: 0, sha256: null
          });
        }
        return emit({
          state: 'available', latest: f.version, notes: f.notes,
          downloadUrl: f.downloadUrl, bytes: f.bytes, sha256: f.sha256,
          page: f.page, minOS: f.minOS, releasedAt: f.releasedAt,
          checkedAt: new Date().toISOString()
        });
      } catch (e) {
        // Offline is the normal case in local mode — do not alarm the user.
        debug('update check failed: ' + e.message);
        return emit({ state: 'error', error: e.message, checkedAt: new Date().toISOString() });
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  function start() {
    stop();
    firstTimer = setTimeout(() => { check().catch(() => {}); }, FIRST_DELAY_MS);
    timer = setInterval(() => { check({ force: true }).catch(() => {}); }, INTERVAL_MS);
    if (firstTimer.unref) firstTimer.unref();
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
    if (timer) { clearInterval(timer); timer = null; }
  }

  return { check, start, stop, getStatus: () => status, compareVersions };
}

module.exports = { createUpdater, compareVersions, DEFAULT_FEED };
