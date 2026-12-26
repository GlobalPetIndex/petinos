/* 单证商品图：把明细行的图取回来内联成 data URI。
 *
 * 为什么要有这个模块，而不是写在 server.mjs 里：
 *   Chrome 打印 file:// 页面时不等远程图片加载，--print-to-pdf 常在图片回来之前
 *   就快照，PDF 上是一片空白且**不报错**。这条链路的失败模式全是"看起来正常"，
 *   靠肉眼截图核对根本分不出"图没取到"和"图取到了但渲染折叠了"。
 *   所以逻辑必须能被断言：见 app/tests/doc-photos.mjs。
 *
 * 两条硬规则：
 *   1. 取不到就留空，绝不拿占位图冒充商品图；
 *   2. 取不到必须把 photo / image / image_url 一起清空 —— 模板的回落顺序是
 *      photo || image || image_url，只清 photo 等于把死 URL 又交回模板。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PHOTO_CACHE = new Map();                  // src -> { v, at }（v === null 表示"上一次取失败了"）
const PHOTO_TTL = 15 * 60 * 1000;
const PHOTO_FAIL_TTL = 5 * 60 * 1000;           // 失败也缓存，否则同一张死图每导一次都要等满 5s 超时
const PHOTO_MAX_ONE = 600 * 1024;               // 单张上限
const PHOTO_MAX_TOTAL = 6 * 1024 * 1024;        // 单份单据上限
const PHOTO_TIMEOUT = 5000;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** 只给测试用：清掉缓存，让"第二遍更快"这类断言不互相污染。 */
export function resetPhotoCache() { PHOTO_CACHE.clear(); photoStats.fetches = 0; photoStats.hits = 0; }

/** 取图计数。别用"耗时"来断言去重/缓存 —— 计时会被别的用例遗留的 DNS 回收污染，
 *  实测同一个用例能从 18ms 飘到 658ms，飘完还看不出是缓存没生效还是环境在抖。 */
export const photoStats = { fetches: 0, hits: 0 };

function photoCacheGet(src) {
  const hit = PHOTO_CACHE.get(src);
  if (!hit) return undefined;
  const ttl = hit.v === null ? PHOTO_FAIL_TTL : PHOTO_TTL;
  if (Date.now() - hit.at > ttl) { PHOTO_CACHE.delete(src); return undefined; }
  return hit.v;                                 // 可能是 null：调用方要区分"没缓存"与"缓存了失败"
}
function photoCacheSet(src, v) {
  if (PHOTO_CACHE.size > 300) {                 // 粗暴一点，清掉最旧的一批
    const cut = Date.now() - PHOTO_TTL / 2;
    for (const [k, x] of PHOTO_CACHE) if (x.at < cut) PHOTO_CACHE.delete(k);
    if (PHOTO_CACHE.size > 300) PHOTO_CACHE.clear();
  }
  PHOTO_CACHE.set(src, { v, at: Date.now() });
}

export async function fetchPhotoDataUri(src) {
  const cached = photoCacheGet(src);
  if (cached === null) throw new Error('此前取图失败（5 分钟内不再重试）');
  if (cached) { photoStats.hits++; return cached; }
  photoStats.fetches++;
  const done = uri => { photoCacheSet(src, uri); return uri; };

  if (/^data:image\//i.test(src)) return done(src);

  if (/^https?:\/\//i.test(src)) {
    const r = await fetch(src, { signal: AbortSignal.timeout(PHOTO_TIMEOUT), redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!PHOTO_TYPES.has(ct)) throw new Error(`不是图片（${ct || '未知类型'}）`);
    const declared = Number(r.headers.get('content-length') || 0);
    if (declared > PHOTO_MAX_ONE) throw new Error(`图片过大 ${Math.round(declared / 1024)}KB`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > PHOTO_MAX_ONE) throw new Error(`图片过大 ${Math.round(buf.length / 1024)}KB`);
    return done(`data:${ct};base64,${buf.toString('base64')}`);
  }

  if (src.startsWith('/')) {
    /* 只认 public 目录下的本地图：src 是库里的自由文本，必须挡住 ../../ 把任意文件读进 PDF */
    const rel = src.replace(/^\/+/, '').split('?')[0];
    const pubRoot = path.resolve(APP_ROOT, 'public');
    const abs = path.resolve(pubRoot, rel);
    if (abs !== pubRoot && !abs.startsWith(pubRoot + path.sep)) throw new Error('路径越界');
    const buf = fs.readFileSync(abs);
    if (buf.length > PHOTO_MAX_ONE) throw new Error(`图片过大 ${Math.round(buf.length / 1024)}KB`);
    const ext = path.extname(abs).toLowerCase();
    const ct = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[ext];
    if (!ct) throw new Error(`不支持的本地图片类型 ${ext}`);
    return done(`data:${ct};base64,${buf.toString('base64')}`);
  }

  throw new Error('不支持的图片来源');
}

/** 把每行的图内联进 data.photo（无明细时把 data 自己当唯一一行）。
 *  返回统计，供日志核对"到底几张真的进去了"。 */
export async function hydrateLinePhotos(data) {
  const lines = Array.isArray(data?.lines) && data.lines.length ? data.lines : [data];
  const wanted = lines.map(l => String(l?.photo || l?.image || l?.image_url || '').trim());
  const uniq = [...new Set(wanted.filter(Boolean))];
  if (!uniq.length) return { filled: 0, blanked: 0, missed: 0, notes: [] };

  const map = new Map(); const failed = new Set(); const notes = []; let total = 0;
  await Promise.all(uniq.map(async src => {
    if (/^data:image\//i.test(src)) { map.set(src, src); return; }
    try {
      const uri = await fetchPhotoDataUri(src);
      if (total + uri.length > PHOTO_MAX_TOTAL) { failed.add(src); notes.push(`${src} -> 超过单份单据总量上限`); return; }
      total += uri.length; map.set(src, uri);
    } catch (e) {
      failed.add(src); photoCacheSet(src, null);
      notes.push(`${src} -> ${e?.message || e}`);
    }
  }));

  let filled = 0, blanked = 0;
  lines.forEach((l, i) => {
    if (!l) return;
    const u = map.get(wanted[i]);
    if (u) { l.photo = u; filled++; return; }
    if (wanted[i]) { l.photo = ''; l.image = ''; l.image_url = ''; blanked++; }
  });
  return { filled, blanked, missed: failed.size, notes };
}
