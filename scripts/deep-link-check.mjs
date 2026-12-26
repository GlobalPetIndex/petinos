#!/usr/bin/env node
/**
 * 深度链路检查（deep link check）
 *
 * 目的：把"站点看着能打开"升级成"每一条链路都实测过"。分六组：
 *   A. 官网（example.com）公开页      —— 跟完重定向链后必须 200，且不能跳出本站
 *   B. 官网（example.com）鉴权页      —— 未登录跟完链后必须落在 /login
 *   C. PetInOS 静态资源与页面      —— 必须 200
 *   D. PetInOS API 未认证探测      —— 必须是 401/403/404/405，绝不能 200
 *   E. 站内链接（从种子页扒出的）  —— 跟完链后必须 2xx 或 401/403
 *   F. 跨站外链                     —— 域名根 + 抽样路径探活
 *
 * 两个设计要点：
 *   1) 判据一律接收"探测结果对象"，不是裸状态码。第一版写成 `(s)=>s===404` 而
 *      record 传的是对象，所有判据恒为 false —— 靠 --self-test 才抓出来。
 *   2) --self-test 造一条幽灵路径，expect=200 时必须判红、expect=404 时必须判绿。
 *      只能报绿的检查等于没检查；这条自检在本轮真的抓到了上面那个 bug。
 *
 * 用法：
 *   node scripts/deep-link-check.mjs
 *   node scripts/deep-link-check.mjs --site http://127.0.0.1:3000 --app http://127.0.0.1:7081
 *   node scripts/deep-link-check.mjs --no-crawl
 *   node scripts/deep-link-check.mjs --json /tmp/deep.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const SITE = opt('--site', 'https://example.com').replace(/\/+$/, '');
const APP = opt('--app', 'https://app.example.com').replace(/\/+$/, '');
const CONC = Number(opt('--concurrency', '6'));
const TIMEOUT = Number(opt('--timeout', '25000'));
const HOPS = Number(opt('--hops', '5'));
const JSON_OUT = opt('--json', '');
const DO_CRAWL = !flag('--no-crawl');
const SELF_TEST = flag('--self-test');

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/* ────────────────────────── 判据 ──────────────────────────
   入参统一是"探测结果对象"。 */
const OK = (r) => r.status >= 200 && r.status < 300;
const REDIR = (r) => r.status >= 300 && r.status < 400;
const GATED = (r) => r.status === 401 || r.status === 403;
const NOTFOUND = (r) => r.status === 404 || r.status === 410;

/* ── A. 官网公开页（未登录也必须能看） ── */
const SITE_PUBLIC = [
  '/', '/about', '/pricing', '/download', '/procurement', '/geo-intelligence',
  '/categories', '/suppliers', '/tools',
  '/tools/landed-cost-calculator', '/tools/moq-calculator', '/tools/retail-margin-calculator',
  '/login', '/auth/register', '/chat', '/chat/embed',
  '/llms.txt', '/robots.txt', '/sitemap.xml',
];

/* 遗留路由：允许它们重定向，但必须重定向到本站某个 200 的页面（不是死链、不是跳出） */
const SITE_LEGACY = ['/landing', '/v5', '/home-v4', '/dashboard', '/country-categories.html', '/country-manufacturers.html'];

/* ── B. 官网鉴权页（未登录必须落 /login） ── */
const SITE_GATED = [
  '/w', '/w/today', '/w/orders', '/w/quotes', '/w/docs', '/w/docs/new', '/w/products',
  '/w/customers', '/w/suppliers', '/w/settings', '/w/billing', '/w/reports', '/w/buy',
  '/w/container', '/w/categories', '/w/crm', '/w/leads', '/w/inquiries', '/w/invoices',
  '/w/marketplace', '/w/procurement', '/w/support', '/w/alerts', '/w/account', '/w/api',
  '/w/authority', '/w/citations', '/w/competitor', '/w/country', '/w/draft', '/w/entity',
  '/w/find', '/w/geo', '/w/geo-audit', '/w/geo-content', '/w/geo-discovery', '/w/gpi',
  '/w/integrations', '/w/mentions', '/w/optimization', '/w/prompts', '/w/rankings',
  '/w/reconcile', '/w/seo', '/w/tenant', '/w/visibility', '/w/white-label', '/w/overview',
];

/* ── C. PetInOS 静态资源 ── */
const APP_ASSETS = [
  '/', '/index.html', '/import.html', '/invite.html', '/reset.html', '/quote.html',
  '/app.js', '/app.css', '/favicon.ico',
];

/* ── D. 未认证时"合法"的非 401 结局（白名单必须显式，宁可少不可多） ── */
const API_UNAUTH_EXPECT = {
  '/api/health': OK,                        // 健康检查本来就要免鉴权
  // POST-only 端点用 GET 打：穿过鉴权门后没有 handler 匹配 → 404。
  // 严格说 405 更规范，但 404 不泄露"这个端点存在"，是安全的默认，不算缺陷。
  '/api/auth/login': (r) => r.status === 400 || r.status === 404 || r.status === 405,
  '/api/auth/me': GATED,                    // 未登录就该 401
  '/api/auth/sso/start': REDIR,             // 302 到 GPI，这正是它的意义
  '/api/auth/sso': (r) => r.status === 400 || GATED(r), // 缺 token
};

/* ── E. 抓取种子 ── */
const CRAWL_SEEDS = ['/', '/pricing', '/download', '/about', '/categories', '/suppliers', '/tools', '/procurement', '/login'];

/* ────────────────────────── HTTP ────────────────────────── */

async function probe(url) {
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'user-agent': UA, accept: '*/*', 'accept-language': 'en-US,en;q=0.9' },
      signal: ac.signal,
    });
    const ctype = res.headers.get('content-type') || '';
    const clen = Number(res.headers.get('content-length') || 0);
    /* 只对"可能是页面"的响应读正文，并且限 3MB：
       下载页上挂着 190MB 的 .dmg，读全文会直接撞 25s 超时 —— 第一轮就是这么误报的。
       链路的健康度只看状态码，正文只有抓内链时才需要。 */
    const wantBody = /text\/|json|xml|javascript/i.test(ctype) && clen < 3_000_000;
    let text = '';
    if (wantBody) {
      text = await res.text();
    } else {
      try {
        await res.body?.cancel();
      } catch {
        /* 已消费或已关闭，忽略 */
      }
    }
    return {
      status: res.status,
      location: res.headers.get('location') || '',
      type: ctype,
      len: clen || Buffer.byteLength(text),
      ms: Date.now() - started,
      text,
      err: '',
    };
  } catch (e) {
    return {
      status: 0, location: '', type: '', len: 0, ms: Date.now() - started, text: '',
      err: e.name === 'AbortError' ? `timeout ${TIMEOUT}ms` : String(e.message || e),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 跟完重定向链，返回每一跳；最后一跳就是落点。 */
async function chain(url) {
  const hops = [];
  let cur = url;
  for (let i = 0; i < HOPS; i++) {
    const r = await probe(cur);
    hops.push({ url: cur, ...r, text: i === 0 ? r.text : '' });
    if (r.err) break;
    if (REDIR(r) && r.location) {
      try {
        cur = new URL(r.location, cur).toString();
      } catch {
        break;
      }
      continue;
    }
    break;
  }
  return hops;
}

async function pool(items, worker, concurrency = CONC) {
  const out = new Array(items.length);
  let i = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) return;
      out[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return out;
}

/* ────────────────────────── 结果收集 ────────────────────────── */

const results = [];

function record(group, url, hops, verdict, note = '') {
  const final = hops[hops.length - 1] || { status: 0, location: '', len: 0, ms: 0, err: 'no hop' };
  const ok = verdict(final, hops);
  results.push({
    group,
    url,
    status: hops[0] ? hops[0].status : 0,
    finalStatus: final.status,
    hops: hops.map((h) => `${h.status}${h.location ? '→' + h.location : ''}`),
    finalUrl: final.url || '',
    len: final.len,
    ms: hops.reduce((a, h) => a + h.ms, 0),
    err: hops.map((h) => h.err).filter(Boolean).join('; '),
    ok,
    note,
  });
  return ok;
}

const sameOrigin = (a, b) => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

/* ────────────────────────── 主流程 ────────────────────────── */

async function main() {
  const t0 = Date.now();
  console.log(`\n深度链路检查  site=${SITE}  app=${APP}  concurrency=${CONC}  maxHops=${HOPS}\n`);

  /* 反向自检：判据必须能同时判红和判绿，否则后面的结论不可信。 */
  if (SELF_TEST) {
    const ghostUrl = `${SITE}/__no_such_route_${Date.now()}`;
    const g = await chain(ghostUrl);
    const a = record('self-check', 'ghost-as-200(应判红)', g, OK, '故意错判');
    const b = record('self-check', 'ghost-as-404(应判绿)', g, NOTFOUND, '');
    console.log(
      `自检: 幽灵路径 status=${g[0] ? g[0].status : 0} ` +
        `expect200=${a ? '❌ FAIL(判据没区分能力)' : '✅ 正确判红'}  ` +
        `expect404=${b ? '✅ 正确判绿' : '❌ FAIL(判据没区分能力)'}`
    );
    if (a || !b) {
      console.error('ABORT: 判据没有区分能力，后面的结果不可信');
      process.exit(2);
    }
  }

  /* A. 官网公开页 */
  console.log('[A] 官网公开页 …');
  await pool(SITE_PUBLIC, async (p) => {
    const h = await chain(SITE + p);
    record('A-site-public', p, h, (f) => OK(f) && sameOrigin(f.url, SITE), '');
  });

  /* A'. 遗留路由：允许 3xx，但落点必须本站 200 */
  console.log("[A'] 官网遗留路由 …");
  await pool(SITE_LEGACY, async (p) => {
    const h = await chain(SITE + p);
    record('A2-site-legacy', p, h, (f) => OK(f) && sameOrigin(f.url, SITE), '');
  });

  /* B. 官网鉴权页：落点必须是 /login */
  console.log('[B] 官网鉴权页 …');
  await pool(SITE_GATED, async (p) => {
    const h = await chain(SITE + p);
    record('B-site-gated', p, h, (f) => OK(f) && /\/login(\?|$|\/)/.test(f.url), '');
  });

  /* C. PetInOS 静态资源 */
  console.log('[C] PetInOS 静态资源 …');
  await pool(APP_ASSETS, async (p) => {
    const h = await chain(APP + p);
    record('C-app-asset', p, h, OK, '');
  });

  /* D. PetInOS API 未认证 */
  console.log('[D] PetInOS API 未认证探测 …');
  const apiRoutes = collectApiRoutes();
  await pool(apiRoutes, async (p) => {
    const h = await probe(APP + p);
    const expected = API_UNAUTH_EXPECT[p];
    const verdict = expected || ((f) => GATED(f) || NOTFOUND(f) || f.status === 405);
    record('D-app-api-unauth', p, [h], verdict, expected ? '白名单' : '');
  });

  /* E/F. 抓取 */
  if (DO_CRAWL) {
    console.log('[E] 抓取站内链接与跨站外链 …');
    const internal = new Map();
    const external = new Map();
    for (const seed of CRAWL_SEEDS) {
      const r = await probe(SITE + seed);
      if (!r.text) continue;
      for (const href of extractLinks(r.text)) {
        const abs = absolutize(href, SITE + seed);
        if (!abs) continue;
        let u;
        try {
          u = new URL(abs);
        } catch {
          continue;
        }
        if (sameOrigin(abs, SITE)) {
          const p = u.pathname + (u.search || '');
          if (!internal.has(p)) internal.set(p, new Set());
          internal.get(p).add(seed);
        } else if (u.protocol === 'http:' || u.protocol === 'https:') {
          if (!external.has(u.origin)) external.set(u.origin, new Set());
          external.get(u.origin).add(abs);
        }
      }
    }
    console.log(`    站内 ${internal.size} 条（去重）/ 外域 ${external.size} 个`);

    await pool([...internal.keys()], async (p) => {
      const h = await chain(SITE + p);
      record('E-site-internal', p, h, (f) => OK(f) || GATED(f),
        `来自 ${[...internal.get(p)].slice(0, 3).join(',')}`);
    });

    console.log(`[F] 跨站外链探活（${external.size} 域）…`);
    for (const [origin, urls] of external) {
      const h = await chain(origin + '/');
      record('F-site-external', origin + '/', h,
        (f) => OK(f) || REDIR(f) || [403, 429, 451].includes(f.status),
        `引用 ${urls.size} 处${[403, 429, 451].includes(h[0] && h[0].status) ? '（被 WAF/限流，非坏链）' : ''}`);
      for (const s of [...urls].slice(0, 3)) {
        if (s.replace(/\/+$/, '') === origin) continue;
        const hh = await chain(s);
        record('F-site-external', s, hh,
          (f) => OK(f) || REDIR(f) || [403, 429, 451].includes(f.status), '');
      }
    }
  }

  /* ── 报告 ── */
  const LABEL = {
    'self-check': '⚠ 自检（含 1 条故意错的）',
    'A-site-public': 'A 官网公开页',
    'A2-site-legacy': "A' 官网遗留路由",
    'B-site-gated': 'B 官网鉴权页',
    'C-app-asset': 'C PetInOS 资源',
    'D-app-api-unauth': 'D PetInOS API 未认证',
    'E-site-internal': 'E 站内链接',
    'F-site-external': 'F 跨站外链',
  };

  const byGroup = new Map();
  for (const r of results) {
    if (!byGroup.has(r.group)) byGroup.set(r.group, []);
    byGroup.get(r.group).push(r);
  }

  console.log('\n──────────────────────── 汇总 ────────────────────────');
  let bad = 0;
  let total = 0;
  for (const [g, rows] of byGroup) {
    if (g === 'self-check') continue; // 自检里有一条是故意错的，不计入总数
    const fail = rows.filter((r) => !r.ok);
    bad += fail.length;
    total += rows.length;
    console.log(`${fail.length === 0 ? '✅' : '❌'} ${(LABEL[g] || g).padEnd(24)} ${String(rows.length).padStart(4)} 条   FAIL ${fail.length}`);
  }

  if (bad > 0) {
    console.log('\n──────────────────── 失败明细 ────────────────────');
    for (const [g, rows] of byGroup) {
      if (g === 'self-check') continue;
      const fail = rows.filter((r) => !r.ok);
      if (!fail.length) continue;
      console.log(`\n### ${LABEL[g] || g}`);
      for (const r of fail) {
        console.log(`  ${String(r.finalStatus || 'ERR').padEnd(4)} ${r.url}`);
        console.log(`       链: ${r.hops.join('  ')}${r.err ? '   ' + r.err : ''}${r.note ? '   ' + r.note : ''}`);
      }
    }
  }

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n合计 ${total} 条，FAIL ${bad} 条，用时 ${secs}s`);

  if (JSON_OUT) {
    fs.writeFileSync(
      JSON_OUT,
      JSON.stringify({ site: SITE, app: APP, at: new Date().toISOString(), total, bad, results }, null, 1)
    );
    console.log(`明细已写入 ${JSON_OUT}`);
  }

  process.exit(bad === 0 ? 0 : 1);
}

/* ────────────────────────── 工具 ────────────────────────── */

function collectApiRoutes() {
  const src = fs.readFileSync(path.join(REPO, 'app', 'server.mjs'), 'utf8');
  const set = new Set();
  for (const m of src.matchAll(/'(\/api\/[A-Za-z0-9/_.:-]+)'/g)) {
    const p = m[1];
    if (p.includes(':') || p.endsWith('/')) continue;
    set.add(p);
  }
  return [...set].sort();
}

function extractLinks(html) {
  const out = [];
  for (const m of html.matchAll(/(?:href|src)\s*=\s*["']([^"']+)["']/gi)) out.push(m[1]);
  return out;
}

function absolutize(href, base) {
  const h = String(href || '').trim();
  if (!h) return '';
  if (/^(mailto:|tel:|javascript:|data:|#)/i.test(h)) return '';
  try {
    return new URL(h, base).toString();
  } catch {
    return '';
  }
}

main().catch((e) => {
  console.error('ABORT:', e);
  process.exit(2);
});
