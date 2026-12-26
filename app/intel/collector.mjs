import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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
  if (!process.env.PETINOS_APP_PASSWORD) throw new Error('PETINOS_APP_PASSWORD missing');
}

const db = () => new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 55432),
  database: process.env.PGDATABASE || 'petinos',
  user: process.env.PGUSER || 'petinos_app',
  password: process.env.PETINOS_APP_PASSWORD,
  max: 4
});

/* 实体解码要覆盖老式 HTML 实体与十六进制数字实体：RSS 里 `World&apos;s` 不解码，
   情报流标题里就直接显示 "World&apos;s"（线上真出现过）。 */
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', deg: '°', middot: '·', bull: '•', euro: '€', pound: '£', yen: '¥',
};
const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&([a-z][a-z0-9]*);/gi, (m, n) => (NAMED[n.toLowerCase()] ?? m));

const strip = s => decode(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function tag(block, names) {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${n}>`, 'i'));
    if (m) return decode(m[1]).trim();
  }
  return '';
}

function isBareHomepage(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.pathname === '' || u.pathname === '/';
  } catch { return false; }
}

function parseFeed(xml, source) {
  const itemBlocks = [...xml.matchAll(/<item[\s\S]*?<\/item>/gi)].map(m => m[0]);
  const entryBlocks = itemBlocks.length ? [] : [...xml.matchAll(/<entry[\s\S]*?<\/entry>/gi)].map(m => m[0]);
  const blocks = itemBlocks.length ? itemBlocks : entryBlocks;
  return blocks.slice(0, 30).map(b => {
    let link = tag(b, ['link']);
    if (!link) {
      const m = b.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (m) link = m[1];
    }
    const title = strip(tag(b, ['title']));
    const summary = strip(tag(b, ['description', 'summary', 'content:encoded', 'content'])).slice(0, 1200);
    const date = tag(b, ['pubDate', 'published', 'updated', 'dc:date']);
    return { title, url: link, summary, published: date || null };
  }).filter(x => x.title && x.url);
}

function parseHtml(html, source) {
  const title = strip((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const desc = strip((html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || [])[1] || '');
  const og = strip((html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i) || [])[1] || '');
  return title || og ? [{ title: title || og, url: source.url, summary: desc, published: null }] : [];
}

function categoryOf(text) {
  const t = text.toLowerCase();
  if (/(fund|rais|invest|acquis|merger|ipo|valuation|融资|投资|收购|并购|上市)/.test(t)) return 'investment';
  if (/(launch|new product|unveil|introduc|新品|上市|发布)/.test(t)) return 'product';
  if (/(market|growth|forecast|report|survey|市场|增长|报告|趋势)/.test(t)) return 'market';
  if (/(regulat|law|ban|fda|policy|recall|法规|监管|召回)/.test(t)) return 'regulation';
  if (/(appoint|ceo|partnership|expand|factory|合作|扩产|任命)/.test(t)) return 'company';
  if (/(award|show|expo|conference|展会|论坛|大奖)/.test(t)) return 'event';
  return 'other';
}

function importanceOf(text, source) {
  const t = text.toLowerCase();
  let n = 20;
  if (source.tier === 1) n += 25; else if (source.tier === 2) n += 12;
  if (/(fund|rais|acquis|merger|ipo|收购|融资)/.test(t)) n += 20;
  if (/(launch|new product|新品|上市)/.test(t)) n += 10;
  if (/(market|growth|report|市场|报告)/.test(t)) n += 8;
  return Math.min(99, n);
}

async function fetchText(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'PetInOS-Intel/0.1 (+https://petin.os)', 'Accept': 'application/rss+xml, application/atom+xml, text/html, */*' },
    signal: AbortSignal.timeout(18000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  return { body, contentType: res.headers.get('content-type') || '' };
}

/* 试抓探测：不动库、只回答"这个地址能不能解析出条目"。
   灌源脚本先过这一关再决定要不要激活 —— 免得把一堆首页/403 源标成启用，
   定时器跑完只留一堆 last_status='error'。 */
export async function probeFeed(url) {
  try {
    const { body, contentType } = await fetchText(url);
    const isFeed = /xml|rss|atom/i.test(contentType) || /^\s*<\?xml|^\s*<rss|^\s*<feed/i.test(body);
    if (!isFeed && isBareHomepage(url)) {
      return { ok: false, isFeed, count: 0, homepage: true, error: '首页不是订阅地址：请填 RSS/Atom 或栏目页 URL' };
    }
    const entries = isFeed ? parseFeed(body, {}) : parseHtml(body, { url });
    const first = entries[0] || null;
    return {
      ok: entries.length > 0, isFeed, count: entries.length,
      sample: first ? first.title.slice(0, 120) : '', published: first ? first.published : null,
      contentType: contentType.split(';')[0],
    };
  } catch (e) {
    return { ok: false, isFeed: false, count: 0, error: String(e.message).slice(0, 160) };
  }
}

export async function collectSource(pool, source, companyIndex = []) {
  const run = await pool.query(
    `INSERT INTO petinos.intel_runs (source_id,status) VALUES ($1,'running') RETURNING id`, [source.id]
  );
  const runId = run.rows[0].id;
  let fetched = 0, added = 0;
  try {
    const { body, contentType } = await fetchText(source.url);
    const isFeed = /xml|rss|atom/i.test(contentType) || /^\s*<\?xml|^\s*<rss|^\s*<feed/i.test(body);
    /* 首页不是信源。库里 2,000 个预置源有 1,988 个填的是 https://site.com，
       采集器只能从首页扒一个 <title>，于是"情报流"里塞满各国公司官网标语
       （实测抓到过立陶宛语口号、日语"異物検査機の総合メーカー"）。
       这类源直接判失败，让人去补真实的 /rss 或栏目页地址。 */
    if (!isFeed && isBareHomepage(source.url)) {
      throw new Error('首页不是订阅地址：请填 RSS/Atom 或栏目页 URL');
    }
    const entries = isFeed ? parseFeed(body, source) : parseHtml(body, source);
    fetched = entries.length;
    for (const e of entries) {
      const text = `${e.title} ${e.summary}`;
      const cat = categoryOf(text);
      const imp = importanceOf(text, source);
      /* 去重键用 URL 而不是标题：标题改一个字（或我们修了实体解码）就会算成新条目，
         同一条新闻在情报流里出现两遍。URL 才是这条新闻的身份。 */
      const hash = crypto.createHash('sha1').update(`${source.id}|${e.url || 't:' + e.title}`).digest('hex');
      const ins = await pool.query(
        `INSERT INTO petinos.intel_items (source_id,title,url,canonical_url,published_at,summary,content,category,importance,language,content_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (content_hash) DO UPDATE
           SET title = EXCLUDED.title,
               summary = EXCLUDED.summary,
               url = EXCLUDED.url,
               published_at = COALESCE(EXCLUDED.published_at, petinos.intel_items.published_at)
         RETURNING id`,
        [source.id, e.title.slice(0,500), e.url, e.url, e.published ? new Date(e.published) : null,
         e.summary.slice(0,1200), e.summary.slice(0,6000), cat, imp,
         /[\u4e00-\u9fff]/.test(text) ? 'zh' : 'en', hash]
      );
      if (ins.rowCount) {
        added++;
        const itemId = ins.rows[0].id;
        let cid = source.company_id || '';
        if (!cid) {
          const hay = `${e.title} ${e.summary}`.toLowerCase();
          const hit = companyIndex.find(x => x.re.test(hay));
          if (hit) cid = hit.id;
        }
        if (cid) {
          await pool.query(`INSERT INTO petinos.intel_item_companies (item_id,company_id,confidence) VALUES ($1,$2,1.0) ON CONFLICT DO NOTHING`, [itemId, cid]);
        }
      }
    }
    await pool.query(
      `UPDATE petinos.intel_sources SET last_fetched_at=now(), last_status='ok', last_error=NULL WHERE id=$1`, [source.id]
    );
    await pool.query(`UPDATE petinos.intel_runs SET status='done', finished_at=now(), fetched=$1, new_items=$2 WHERE id=$3`, [fetched, added, runId]);
    return { source: source.name, fetched, added, status: 'ok' };
  } catch (e) {
    await pool.query(`UPDATE petinos.intel_sources SET last_fetched_at=now(), last_status='error', last_error=$1 WHERE id=$2`, [String(e.message).slice(0,500), source.id]);
    await pool.query(`UPDATE petinos.intel_runs SET status='failed', finished_at=now(), fetched=$1, new_items=$2, error=$3 WHERE id=$4`, [fetched, added, String(e.message).slice(0,500), runId]);
    return { source: source.name, fetched, added, status: 'error', error: String(e.message).slice(0,200) };
  }
}

export async function runIntelBatch(limit = 5, force = false) {
  loadEnv();
  const pool = db();
  try {
    const sources = (await pool.query(
      `SELECT id,name,url,source_type,company_id,country,language,tier,active,fetch_interval_minutes
       FROM petinos.intel_sources
       WHERE active = true
         AND ($2::boolean OR last_fetched_at IS NULL OR last_fetched_at < now() - (fetch_interval_minutes || ' minutes')::interval)
       ORDER BY tier, last_fetched_at NULLS FIRST, id
       LIMIT $1`, [limit, force]
    )).rows;
    const companies = (await pool.query(
      `SELECT id,name FROM petinos.gpi_master
       WHERE length(name) >= 5 AND confidence >= 0.55
       ORDER BY confidence DESC NULLS LAST LIMIT 20000`
    )).rows;
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const badAlias = new Set(['food','foods','pet','pets','pet food','group','brand','brands','company','companies','holding','holdings','international','product','products','supply','supplies','retail','retailer','market','markets','health','care','service','services','leading','global','france','spain','italy','germany','china','japan','united states','united kingdom','llc','ltd','inc','company','the company','pet brands','animal health','close about']);
    const companyIndex = [];
    for (const c of companies) {
      const full = String(c.name).toLowerCase().replace(/\s+/g, ' ').trim();
      if (full.length < 4 || full.length > 100 || /close about|since its founding/.test(full) || badAlias.has(full)) continue;
      const aliases = new Set([full]);
      for (const p of full.split(/[()|/,]|\s+-\s+/)) {
        const a = p.trim();
        if (a.length >= 4 && !badAlias.has(a)) aliases.add(a);
      }
      const noLegal = full.replace(/\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|sarl|srl|spa|bv|nv|ag|oy|ab|as|aps|pty|plc|group|holdings|international)\b/g, '').trim();
      if (noLegal.length >= 4 && !badAlias.has(noLegal)) aliases.add(noLegal);
      for (const name of aliases) {
        const re = /[\u4e00-\u9fff]/.test(name) ? new RegExp(esc(name), 'i') : new RegExp(`\\b${esc(name)}\\b`, 'i');
        companyIndex.push({ name, id: c.id, re });
      }
    }
    companyIndex.sort((a, b) => b.name.length - a.name.length);
    const results = [];
    for (const s of sources) results.push(await collectSource(pool, s, companyIndex));
    return { sources: sources.length, results };
  } finally {
    await pool.end();
  }
}

async function main() {
  const limit = Number(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] || 5);
  const r = await runIntelBatch(limit, true);
  console.log(JSON.stringify(r, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exit(1); });
}
