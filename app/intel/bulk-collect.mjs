import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { collectSource } from './collector.mjs';
const { Pool } = pg;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV = path.join(HERE, '..', '..', 'sandbox', '.env');
for (const line of fs.readFileSync(ENV, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const limit = Number(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] || 200);
const concurrency = Number(process.argv.find(a => a.startsWith('--concurrency='))?.split('=')[1] || 12);
const pool = new Pool({
  host: '127.0.0.1', port: 55432, database: 'petinos',
  user: 'petinos_app', password: process.env.PETINOS_APP_PASSWORD, max: 10
});
const sources = (await pool.query(
  `SELECT id,name,url,source_type,company_id,country,language,tier,active,fetch_interval_minutes
   FROM petinos.intel_sources
   WHERE active=true AND source_type='company_site' AND last_fetched_at IS NULL
   ORDER BY id LIMIT $1`, [limit]
)).rows;
const companies = (await pool.query(
  `SELECT id,name FROM petinos.gpi_master WHERE length(name)>=5 AND confidence>=0.55
   ORDER BY confidence DESC NULLS LAST LIMIT 20000`
)).rows;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const index = [];
for (const c of companies) {
  const full = String(c.name).toLowerCase().replace(/\s+/g, ' ').trim();
  if (full.length < 4) continue;
  index.push({ name: full, id: c.id, re: /[\u4e00-\u9fff]/.test(full) ? new RegExp(esc(full), 'i') : new RegExp(`\\b${esc(full)}\\b`, 'i') });
}
index.sort((a, b) => b.name.length - a.name.length);
const results = [];
let done = 0;
async function worker() {
  while (true) {
    const s = sources.shift();
    if (!s) return;
    const r = await collectSource(pool, s, index);
    done++;
    results.push(r);
    console.log(`[${done}/${done + sources.length}] ${r.status} ${r.source} fetched=${r.fetched} added=${r.added}${r.error ? ' err=' + r.error : ''}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
const summary = {
  total: results.length,
  ok: results.filter(r => r.status === 'ok').length,
  error: results.filter(r => r.status === 'error').length,
  items: results.reduce((a, r) => a + (r.added || 0), 0),
  results
};
fs.mkdirSync(path.join(HERE, '..', 'reports'), { recursive: true });
fs.writeFileSync(path.join(HERE, '..', 'reports', 'tier2-collect-summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ total: summary.total, ok: summary.ok, error: summary.error, items: summary.items }, null, 2));
await pool.end();
