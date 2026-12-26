/* GEO 搜索 grounding（官网 grounding.py 的 Node 重写）。
 *
 * 为什么需要：DeepSeek / 某些 surface 不带原生 citations，为了仍能在 GEO
 * 管线里产出真实「引用」来源，抓公开搜索 HTML 端点提取有机结果 URL。
 *
 * 鲁棒性（对应官网「只有 1 次运行产出过引用」那个 bug 的修复）：
 *   * 多源顺序尝试：DuckDuckGo（主）→ Bing（回退）
 *   * 网络错误 / 限流页（DDG anomaly、Bing 人机验证）指数退避 1s/2s/4s
 *   * 轮换桌面 UA 躲轻量指纹
 *   * 进程内 TTL 缓存（6h）按 query 键，同一 prompt 不反复锤搜索源
 *   * DDG 两种链接形态都要解（直连 href + uddg= 重定向包裹）
 *
 * 纯函数核心 + 一个进程级缓存。ground() 是唯一对外入口，返回
 * [{url, domain, title}]。单测见 app/tests/geo-grounding.mjs（只测纯逻辑，
 * 不真打网络）。
 */

const DDG_URL = 'https://html.duckduckgo.com/html/';
const BING_URL = 'https://www.bing.com/search';
const TIMEOUT = 15;
const DEFAULT_LIMIT = 12;
const MAX_PER_SOURCE = 15;

const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
];

const CACHE_TTL = 6 * 3600; // 6 小时
const _cache = new Map();

export function domainOf(u) {
  try {
    const d = new URL(u).hostname.toLowerCase();
    return d.startsWith('www.') ? d.slice(4) : d;
  } catch {
    return '';
  }
}

/* 解 DDG href / uddg token 为真实 http(s) URL，否则 null。 */
export function resolveToken(token) {
  if (!token) return null;
  let t = token;
  if (t.startsWith('uddg=')) {
    try { t = decodeURIComponent(t.slice(5)); } catch { return null; }
  }
  if (t.startsWith('//')) t = 'https:' + t;
  if (t.includes('uddg=')) {
    const m = t.match(/uddg=([^&]+)/);
    if (m) {
      try { t = decodeURIComponent(m[1]); } catch { return null; }
    }
  }
  if (!t.startsWith('http')) return null;
  const host = (() => { try { return new URL(t).hostname.toLowerCase(); } catch { return ''; } })();
  if (host.endsWith('duckduckgo.com')) return null; // 广告包裹 / 自链
  return t;
}

/* 从 DDG HTML 提取有机结果 URL（纯函数，可单测）。 */
export function parseDdgHtml(html) {
  const out = [];
  const seen = new Set();
  const re = /class="result__a"[^>]*href="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const u = resolveToken(m[1]);
    if (u && !seen.has(u)) { seen.add(u); out.push(u); }
  }
  if (out.length === 0) {
    const re2 = /uddg=([^"&]+)/g;
    while ((m = re2.exec(html)) !== null) {
      const u = resolveToken('uddg=' + m[1]);
      if (u && !seen.has(u)) { seen.add(u); out.push(u); }
    }
  }
  return out;
}

/* 从 Bing HTML 提取有机结果 URL（纯函数，可单测）。 */
export function parseBingHtml(html) {
  const out = [];
  const seen = new Set();
  const re = /<li class="b_algo"[^>]*>[\s\S]*?<h2>\s*<a[^>]*href="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const u = m[1];
    let host = '';
    try { host = new URL(u).hostname.toLowerCase(); } catch { continue; }
    if (u.startsWith('http') && !host.includes('bing.com') && !host.includes('microsoft.com') && !seen.has(u)) {
      seen.add(u); out.push(u);
    }
  }
  return out;
}

function isRateLimited(html, source) {
  const h = String(html || '').toLowerCase();
  if (source === 'ddg') return h.includes('ratelimit') || h.includes('unusual traffic') || h.includes('anomaly');
  if (source === 'bing') return h.includes('captcha') || h.includes('are you human') || h.includes('verify you are human');
  return false;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function _fetch(url, { data = null, params = null, source = 'ddg' } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const headers = { 'User-Agent': UAS[attempt % UAS.length], 'Accept-Language': 'en-US,en;q=0.9' };
      let r;
      if (data) {
        r = await fetch(url, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(data).toString(), signal: AbortSignal.timeout(TIMEOUT * 1000),
        });
      } else {
        const qs = params ? '?' + new URLSearchParams(params).toString() : '';
        r = await fetch(url + qs, { headers, signal: AbortSignal.timeout(TIMEOUT * 1000) });
      }
      if (!r.ok) throw new Error(`http ${r.status}`);
      const html = await r.text();
      if (isRateLimited(html, source)) { await sleep(2 * (attempt + 1) * 1000); continue; }
      return html;
    } catch {
      await sleep(1 * (2 ** attempt) * 1000);
    }
  }
  return null;
}

function addUrl(url, out, seen, limit) {
  if (seen.has(url)) return;
  seen.add(url);
  out.push({ url, domain: domainOf(url), title: '' });
}

async function ddg(query, limit, seen, out) {
  const html = await _fetch(DDG_URL, { data: { q: query }, source: 'ddg' });
  if (html === null) return;
  for (const u of parseDdgHtml(html)) {
    addUrl(u, out, seen, limit);
    if (out.length >= limit) return;
  }
}

async function bing(query, limit, seen, out) {
  const html = await _fetch(BING_URL, { params: { q: query, count: MAX_PER_SOURCE }, source: 'bing' });
  if (html === null) return;
  for (const u of parseBingHtml(html)) {
    addUrl(u, out, seen, limit);
    if (out.length >= limit) return;
  }
}

const SOURCES = [['ddg', ddg], ['bing', bing]];

/* 对外唯一入口：返回 [{url, domain, title}]。 */
export async function ground(query, limit = DEFAULT_LIMIT) {
  const q = String(query || '').trim();
  if (!q) return [];
  const need = Math.max(3, Math.min(limit, MAX_PER_SOURCE));
  const c = _cache.get(q);
  if (c && (Date.now() - c[0] < CACHE_TTL * 1000) && c[1].length >= need) return c[1].slice(0, limit);

  const out = [];
  const seen = new Set();
  for (const [, fn] of SOURCES) {
    try { await fn(q, limit, seen, out); } catch { /* 单源失败不致命 */ }
    if (out.length >= limit) break;
  }
  const res = out.slice(0, limit);
  _cache.set(q, [Date.now(), res]);
  return res;
}
