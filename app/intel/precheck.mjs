import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const { Pool } = pg;
const HERE = path.dirname(fileURLToPath(import.meta.url));
for (const line of fs.readFileSync(path.join(HERE, '..', '..', 'sandbox', '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const limit = Number(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] || 200);
const concurrency = Number(process.argv.find(a => a.startsWith('--concurrency='))?.split('=')[1] || 12);
const enable = process.argv.includes('--enable');
const pool = new Pool({ host: '127.0.0.1', port: 55432, database: 'petinos', user: 'petinos_app', password: process.env.PETINOS_APP_PASSWORD, max: 10 });
const rows = (await pool.query(
  `SELECT id,name,url FROM petinos.intel_sources
   WHERE active=false AND source_type='company_site' ORDER BY id LIMIT $1`, [limit]
)).rows;

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 PetInOS-Precheck/1.0';
async function probe(url) {
  for (const u of [url, url.replace(/^https:/, 'http:')]) {
    try {
      const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(8000) });
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !/text\/html|text\/xml|application\/xhtml/.test(ct)) return { ok: false, status: r.status, error: `HTTP ${r.status} ${ct}` };
      const html = (await r.text()).slice(0, 400000);
      let rss = '';
      for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = m[0];
        if (!/application\/(rss|atom)\+xml|text\/xml/i.test(tag)) continue;
        const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
        if (href) { rss = new URL(href, u).href; break; }
      }
      let newsroom = '';
      const links = [...html.matchAll(/href=["']([^"']+)["']/gi)].map(x => x[1]);
      const cand = links.find(x => /news|blog|press|media|updates|newsroom|company-news/i.test(x) && !/\.(jpg|png|css|js)$/i.test(x));
      if (cand) { try { newsroom = new URL(cand, u).href; } catch {} }
      return { ok: true, status: r.status, rss_url: rss, newsroom_url: newsroom, checked_at: new Date().toISOString() };
    } catch (e) {
      if (u.startsWith('http:')) return { ok: false, status: 0, error: e.name === 'TimeoutError' ? 'timeout' : 'fetch failed' };
    }
  }
  return { ok: false, status: 0, error: 'fetch failed' };
}

const results = []; let done = 0;
async function worker() {
  while (rows.length) {
    const s = rows.shift(); if (!s) return;
    const r = await probe(s.url);
    results.push({ ...s, ...r }); done++;
    await pool.query(`UPDATE petinos.intel_sources SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('precheck',$1::jsonb) WHERE id=$2`, [JSON.stringify(r), s.id]);
    console.log(`[${done}] ${r.ok ? 'OK' : 'FAIL'} ${s.name.slice(0,50)} ${r.rss_url ? 'RSS' : r.newsroom_url ? 'NEWS' : ''} ${r.error || ''}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
const summary = {
  total: results.length, ok: results.filter(x => x.ok).length, fail: results.filter(x => !x.ok).length,
  rss: results.filter(x => x.rss_url).length, newsroom: results.filter(x => x.newsroom_url).length,
  enabled: 0, results
};
if (enable) {
  const ids = results.filter(x => x.ok).map(x => x.id);
  if (ids.length) {
    const r = await pool.query('UPDATE petinos.intel_sources SET active=true WHERE id = ANY($1::bigint[]) AND active=false', [ids]);
    summary.enabled = r.rowCount;
  }
}
fs.mkdirSync(path.join(HERE, '..', 'reports'), { recursive: true });
fs.writeFileSync(path.join(HERE, '..', 'reports', 'tier2-precheck.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ total: summary.total, ok: summary.ok, fail: summary.fail, rss: summary.rss, newsroom: summary.newsroom, enabled: summary.enabled }, null, 2));
await pool.end();
