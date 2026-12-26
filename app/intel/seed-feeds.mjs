/* 灌真实信源：只把"实测能解析出条目"的订阅地址写进 intel_sources。
 *
 * 为什么需要这个脚本：预置的 2,000 个源里 1,988 个是**站点首页**（https://site.com），
 * 采集器只能从首页扒一个 <title>，于是"情报流"里全是一行首页标题，不是新闻。
 * 真正该填的是 /rss、/feed、feeds/news 这类订阅地址。
 *
 * 用法：
 *   node app/intel/seed-feeds.mjs --dry        只探测，不写库
 *   node app/intel/seed-feeds.mjs              探测 + 写入（能抓的激活，抓不到的停用并记原因）
 *   node app/intel/seed-feeds.mjs --collect    写完顺手各抓一次，产出真实条目
 *
 * 同 host 已存在的源会就地升级（改 url/分级/启用），不新插一行 ——
 * 否则库里会同时躺一个"首页版"和一个"订阅版"，采集器两边都跑。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { probeFeed, collectSource } from './collector.mjs';

const { Pool } = pg;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV = path.join(HERE, '..', '..', 'sandbox', '.env');

function loadEnv() {
  if (fs.existsSync(ENV)) {
    for (const line of fs.readFileSync(ENV, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
}

const FEEDS = [
  { name: 'Petfood Industry', url: 'https://www.petfoodindustry.com/rss/', host: 'petfoodindustry.com', source_type: 'news', tier: 1, country: 'US', language: 'en', fetch_interval_minutes: 360 },
  { name: 'Pet Food Institute', url: 'https://www.petfoodinstitute.org/feed/', host: 'petfoodinstitute.org', source_type: 'association', tier: 1, country: 'US', language: 'en', fetch_interval_minutes: 720 },
  { name: 'Feed Strategy', url: 'https://www.feedstrategy.com/rss/', host: 'feedstrategy.com', source_type: 'market', tier: 2, country: 'US', language: 'en', fetch_interval_minutes: 720 },
  { name: 'Food Dive', url: 'https://www.fooddive.com/feeds/news/', host: 'fooddive.com', source_type: 'market', tier: 2, country: 'US', language: 'en', fetch_interval_minutes: 720 },
  { name: 'WATT AgNet', url: 'https://www.wattagnet.com/rss/', host: 'wattagnet.com', source_type: 'market', tier: 3, country: 'US', language: 'en', fetch_interval_minutes: 1440 },
  { name: 'Retail Dive', url: 'https://www.retaildive.com/feeds/news/', host: 'retaildive.com', source_type: 'market', tier: 3, country: 'US', language: 'en', fetch_interval_minutes: 720 },
  { name: 'Supply Chain Dive', url: 'https://www.supplychaindive.com/feeds/news/', host: 'supplychaindive.com', source_type: 'market', tier: 3, country: 'US', language: 'en', fetch_interval_minutes: 720 },
];

function db() {
  return new Pool({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 55432),
    database: process.env.PGDATABASE || 'petinos',
    user: process.env.PGUSER || 'petinos_app',
    password: process.env.PETINOS_APP_PASSWORD,
    max: 4,
  });
}

async function main() {
  loadEnv();
  const dry = process.argv.includes('--dry');
  const doCollect = process.argv.includes('--collect');
  if (!process.env.PETINOS_APP_PASSWORD) throw new Error('PETINOS_APP_PASSWORD missing');
  const pool = db();
  const report = [];
  try {
    for (const f of FEEDS) {
      const probe = await probeFeed(f.url);
      const row = { ...f, probe };
      if (!probe.ok) { report.push({ ...row, action: 'skip(probe failed)' }); continue; }

      /* 同 host 的既有行：可能是 https://site.com 这种首页版，就地升级。
         优先挑"本来就是订阅地址"的那一行 —— 同一站点常有两行（全球版/欧洲版），
         改错行会把"Pet Food Industry Europe"这个名字挂到全球 RSS 上。 */
      const exist = (await pool.query(
        `SELECT id, name, url FROM petinos.intel_sources
          WHERE lower(url) LIKE '%' || $1 || '%'
          ORDER BY (url ~* '(/rss|/feed|\\.xml|/atom)') DESC, id LIMIT 1`, [f.host])).rows[0];

      if (dry) { report.push({ ...row, action: exist ? `dry-update #${exist.id}` : 'dry-insert' }); continue; }

      let id;
      if (exist) {
        id = exist.id;
        await pool.query(
          `UPDATE petinos.intel_sources
              SET name=$1, url=$2, source_type=$3, tier=$4, country=$5, language=$6,
                  fetch_interval_minutes=$7, active=true, last_status='ok', last_error=NULL,
                  metadata = metadata || $8::jsonb
            WHERE id=$9`,
          [f.name, f.url, f.source_type, f.tier, f.country, f.language, f.fetch_interval_minutes,
           JSON.stringify({ feed_upgraded_from: exist.url, feed_verified_at: new Date().toISOString(), probe_sample: probe.sample, probe_count: probe.count }), id]);
        report.push({ ...row, action: `updated #${id} (was ${exist.url})`, id });
      } else {
        const r = await pool.query(
          `INSERT INTO petinos.intel_sources
             (name, url, source_type, country, language, tier, active, fetch_interval_minutes, last_status, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,true,$7,'ok',$8) RETURNING id`,
          [f.name, f.url, f.source_type, f.country, f.language, f.tier, f.fetch_interval_minutes,
           JSON.stringify({ added_via: 'seed-feeds', feed_verified_at: new Date().toISOString(), probe_sample: probe.sample, probe_count: probe.count })]);
        id = r.rows[0].id;
        report.push({ ...row, action: `inserted #${id}`, id });
      }

      if (doCollect) {
        const src = (await pool.query(
          `SELECT id,name,url,source_type,company_id,country,language,tier FROM petinos.intel_sources WHERE id=$1`, [id])).rows[0];
        const c = await collectSource(pool, src, []);
        report[report.length - 1].collect = { fetched: c.fetched, added: c.added, status: c.status, error: c.error || '' };
      }
    }
  } finally {
    await pool.end();
  }

  for (const r of report) {
    const p = r.probe || {};
    const c = r.collect ? ` | collect fetched=${r.collect.fetched} added=${r.collect.added} ${r.collect.error || ''}` : '';
    console.log(`${r.action.padEnd(34)} ${String(p.count ?? 0).padStart(3)} items  ${r.name}  ${r.url}${c}`);
    if (p.sample) console.log(`    sample: ${p.sample}`);
    if (p.error) console.log(`    probe error: ${p.error}`);
  }
  console.log(`\n${report.filter(r => r.action.startsWith('inserted')).length} inserted, ${report.filter(r => r.action.startsWith('updated')).length} updated, ${report.filter(r => r.action.startsWith('skip')).length} skipped`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exit(1); });
}
