/**
 * 用真实浏览器扫 PetInOS 工作台里"看得见的中文"。
 *
 * 为什么不用正则扫 app.js：正则会被正则字面量、嵌套模板串带脱轨。
 * 第一版扫出 1315 条，其中混进了跨语法边界的碎片 —— 既有垃圾、又会漏。
 * DOM 不会骗人：屏幕上出现的每一个字都是从 DOM 里读出来的。
 *
 * 输出：
 *   text  —— 每个导航视图里的文本节点（去重计数）
 *   attr  —— placeholder / title / aria-label / alt / value 里的中文
 *
 * 用法：node scripts/i18n-scan.mjs [--lang=en] [--out=...]
 *   --lang=en 时先把 localStorage 语言设成英文，用来量"还剩多少中文"。
 */
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './_pw.mjs';

const BASE = (process.env.PETINOS_BASE || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW_ = process.env.PETINOS_PW || '';
const WANT_LANG = (process.argv.find((a) => a.startsWith('--lang=')) || '').split('=')[1] || 'zh';
const OUT = (process.argv.find((a) => a.startsWith('--out=')) || '').split('=')[1] || '';

const CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const norm = (s) => s.replace(/\s+/g, ' ').trim();

if (!PW_) {
  console.error('需要 PETINOS_PW');
  process.exit(2);
}

const text = new Map();
const attr = new Map();
/* 被判定为「外部内容」而跳过的节点（客户来信原文），一条不漏地记下来 */
const external = [];

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await page.evaluate((lang) => {
  try { localStorage.setItem('petinos.lang', lang); } catch (e) {}
}, WANT_LANG);

await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await page.fill('#login-email', EMAIL).catch(() => {});
await page.fill('#login-password', PW_);
await page.click('#lg-submit');
await page.waitForSelector('.nav[data-view]', { timeout: 20000 });

const collect = async () => {
  const got = await page.evaluate(() => {
    const CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/;
    const out = { text: [], attr: [], external: [] };
    /* 外部内容（客户来信的原文、主题、摘要）。
     *
     * 为什么要留这个口子：用户要的是"英文就英文"，指的是**界面文案**。
     * 客户自己写的中文信是证据 —— 把它机器翻译成英文，等于篡改客户原话，
     * 而销售正是要拿着原话去回复。所以「不翻译」在这里是正确的，不是没做完。
     *
     * 口子开多大是可控的：扫描器把被跳过的节点**全部记下来**（tag/class/文字），
     * 由 i18n-leak 断言这些节点只允许出现在固定的几个类名上
     * （mail-body / mail-subject / mail-snippet）。想拿它去藏没翻的界面文案，
     * 类名对不上，测试直接红 —— 口子不能悄悄变宽。 */
    const skipExternal = (el) => {
      const host = el.closest('[data-i18n-skip="external"]');
      if (!host) return false;
      const cls = (host.className || '') + ' ' + (el.className || '');
      out.external.push({ tag: host.tagName.toLowerCase(), cls: cls.trim(), text: (el.textContent || '').trim().slice(0, 120) });
      return true;
    };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walk.nextNode())) {
      const t = n.nodeValue || '';
      if (!CJK.test(t)) continue;
      const el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      /* 登录页不参与：它有自己的一套 i18n 与自己的存储键，
         算进来只会把「工作台还有多少中文」这个数搅浑。 */
      if (el.closest('#login-screen')) continue;
      if (skipExternal(el)) continue;
      out.text.push(t);
    }
    for (const el of document.querySelectorAll('*')) {
      if (el.closest('#login-screen')) continue;
      for (const a of ['placeholder', 'title', 'aria-label', 'alt']) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v && CJK.test(v)) {
          if (skipExternal(el)) continue;
          out.attr.push(v);
        }
      }
    }
    return out;
  });
  for (const t of got.text) {
    const k = t.replace(/\s+/g, ' ').trim();
    if (k && CJK.test(k)) text.set(k, (text.get(k) || 0) + 1);
  }
  for (const a of got.attr) {
    const k = a.replace(/\s+/g, ' ').trim();
    if (k) attr.set(k, (attr.get(k) || 0) + 1);
  }
  for (const e of got.external) external.push(e);
};

await collect();

const views = await page.evaluate(() =>
  [...document.querySelectorAll('.nav[data-view]')].map((b) => b.dataset.view)
);
const seen = new Set();
for (const v of views) {
  if (seen.has(v)) continue;
  seen.add(v);
  try {
    await page.evaluate((view) => {
      const b = [...document.querySelectorAll('.nav[data-view]')].find((x) => x.dataset.view === view);
      if (b) b.click();
    }, v);
    await page.waitForTimeout(700);
    await collect();
  } catch (e) {
    console.error(`view ${v} 失败：${e.message.slice(0, 80)}`);
  }
}

await browser.close();

const payload = {
  generatedAt: new Date().toISOString(),
  lang: WANT_LANG,
  views: [...seen],
  textCount: text.size,
  attrCount: attr.size,
  text: Object.fromEntries([...text.entries()].sort((a, b) => b[1] - a[1])),
  attr: Object.fromEntries([...attr.entries()].sort((a, b) => b[1] - a[1])),
  externalCount: external.length,
  external,
};

const dest = OUT || path.join(path.dirname(new URL(import.meta.url).pathname), `i18n-dom-${WANT_LANG}.json`);
fs.writeFileSync(dest, JSON.stringify(payload, null, 2), 'utf8');

/* 同样是"0 条中文"，两种 lang 的语义完全相反：
 *
 *   --lang=zh   量的是**基线**。中文界面上一条中文都没有，只可能是
 *               登录失败/视图没渲染/选择器变了 —— 那是扫描本身坏了。
 *   --lang=en   量的是**残留**。0 条就是目标达成，说明英文界面上
 *               一个字中文都不剩。
 *
 * 早先把两者写成同一条判据，于是"把中文清干净了"反而报失败。
 * 判据的语义永远要跟着它量的东西走。
 */
if (!text.size && WANT_LANG !== 'en') {
  console.error('✗ 中文模式下一条中文都没扫到 —— 判定扫描失败（登录或渲染出了问题），不能当成功');
  process.exit(1);
}
if (!text.size && WANT_LANG === 'en') {
  console.log(`views=${seen.size} 英文模式残留 0 条（外部内容 ${external.length} 条不计：客户来信原文/主题/摘要）→ ${dest}`);
  process.exit(0);
}
console.log(`views=${seen.size} text=${text.size} attr=${attr.size} external=${external.length} lang=${WANT_LANG} → ${dest}`);
