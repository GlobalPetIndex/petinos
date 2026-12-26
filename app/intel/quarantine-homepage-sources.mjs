/* 把"填的是站点首页"的信源停用并打标记。
 *
 * 背景（实测）：沙箱 intel_sources 共 2,000 行，其中 1,988 行 URL 是 https://site.com 这种
 * 裸首页；336 个活跃源里 328 个是首页。采集器只能从首页扒一个 <title>，于是"情报流"
 * 里出现的是各国公司官网标语（立陶宛语口号、日语"異物検査機の総合メーカー"、中文"深圳好甜
 * 宠物科技有限公司官方网站"），不是行业新闻。
 *
 * 这不是删数据：行还在、名字还在、可编辑，只是 active=false + metadata.needs_feed_url=true，
 * 运营在信源管理里把 URL 换成真实的 /rss 后重新启用即可。
 *
 *   node app/intel/quarantine-homepage-sources.mjs --dry
 *   node app/intel/quarantine-homepage-sources.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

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

async function main() {
  loadEnv();
  const dry = process.argv.includes('--dry');
  if (!process.env.PETINOS_APP_PASSWORD) throw new Error('PETINOS_APP_PASSWORD missing');
  const pool = new Pool({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 55432),
    database: process.env.PGDATABASE || 'petinos',
    user: process.env.PGUSER || 'petinos_app',
    password: process.env.PETINOS_APP_PASSWORD,
    max: 4,
  });
  try {
    const before = (await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE active)::int AS active,
              count(*) FILTER (WHERE active AND url ~* '^https?://[^/]+/?$')::int AS active_homepage
         FROM petinos.intel_sources`)).rows[0];
    console.log(`before: total=${before.total} active=${before.active} active_homepage=${before.active_homepage}`);

    if (dry) {
      const sample = (await pool.query(
        `SELECT id,name,url FROM petinos.intel_sources
          WHERE active AND url ~* '^https?://[^/]+/?$' ORDER BY id LIMIT 5`)).rows;
      console.log('would deactivate (sample):');
      for (const s of sample) console.log(`  #${s.id} ${s.name} ${s.url}`);
      return;
    }

    const r = await pool.query(
      `UPDATE petinos.intel_sources
          SET active = false,
              metadata = metadata || '{"needs_feed_url": true}'::jsonb
        WHERE active
          AND url ~* '^https?://[^/]+/?$'`);
    const after = (await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE active)::int AS active,
              count(*) FILTER (WHERE metadata->>'needs_feed_url' = 'true')::int AS flagged
         FROM petinos.intel_sources`)).rows[0];
    console.log(`deactivated ${r.rowCount} homepage sources`);
    console.log(`after: total=${after.total} active=${after.active} flagged=${after.flagged}`);
    const still = (await pool.query(
      `SELECT id,name,url,tier FROM petinos.intel_sources WHERE active ORDER BY tier,id`)).rows;
    console.log('remaining active sources:');
    for (const s of still) console.log(`  #${s.id} [T${s.tier}] ${s.name} ${s.url}`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exit(1); });
}
