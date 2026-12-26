/**
 * 抽查弹窗里的中文 —— 扫描脚本只覆盖 28 个导航视图，弹窗是盲区。
 *
 * 只点"打开类"动作（new / edit / detail / open），绝不点 delete / toggle / run / send，
 * 否则抽查会变成写操作。
 */
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './_pw.mjs';

/* 地址与账号不能再写死：生产冒烟要指向 app.example.com 上的实例，
   本地回归指向 127.0.0.1:7081。写死的话只有本地能跑，这条检查就永远不会
   在真正出问题的地方（生产）跑过。 */
const BASE = (process.env.PETINOS_BASE || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const WANT = (process.argv.find((a) => a.startsWith('--lang=')) || '').split('=')[1] || 'en';
const SAFE = /(new|edit|detail|open|view)$/i;
const opened = new Map();
const external = [];   /* 外部内容（客户来信原文），跳过但留痕 */
let modalShown = 0;   /* 真的被打开过的弹窗次数 —— 不是"有中文的弹窗数" */

if (!process.env.PETINOS_PW) {
  console.error('需要 PETINOS_PW（工作台登录口令）');
  process.exit(2);
}

const b = await launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await p.evaluate((l) => localStorage.setItem('petinos.lang', l), WANT);
await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await p.fill('#login-email', EMAIL).catch(() => {});
await p.fill('#login-password', process.env.PETINOS_PW);
await p.click('#lg-submit');
await p.waitForSelector('.nav[data-view]', { timeout: 20000 });

const views = await p.$$eval('.nav[data-view]', (els) => [...new Set(els.map((e) => e.dataset.view))]);

for (const v of views) {
  await p.evaluate((view) => {
    const btn = [...document.querySelectorAll('.nav[data-view]')].find((x) => x.dataset.view === view);
    if (btn) btn.click();
  }, v);
  /* 等这一屏真的渲染完，再收集 action。
   *
   * 原来是固定 500ms。实测同一份代码连跑两次，一次打开 30 个弹窗、一次 34 个 ——
   * 慢的那几个视图（intel、inbox 要先拉数据）按钮还没进 DOM，于是"这一轮没扫到"。
   * 后果不是报错，而是字典键时绿时红：某条只在那个弹窗里出现的键，
   * 这一轮被判"屏幕上不存在"，下一轮又活过来，没人能从这种抖动里看出真问题。
   *
   * 先等容器出现，再多给 700ms 让异步数据落地。等不到也不致命（catch 掉），
   * 那种情况会在下面"一个弹窗都没打开"或覆盖数异常时暴露出来。 */
  await p.waitForSelector('#view .page, #view .empty, #view .kpis', { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(700);

  const actions = await p.$$eval('[data-action]', (els) =>
    [...new Set(els.map((e) => e.dataset.action).filter(Boolean))]
  );
  for (const act of actions.filter((a) => SAFE.test(a))) {
    await p.evaluate((a) => {
      const el = document.querySelector(`[data-action="${a}"]`);
      if (el) el.click();
    }, act);
    const shown = await p.evaluate(async () => {
      /* 必须**等**一小会儿：有的弹窗是先请求再渲染（邮件台要读一整封来信），
         点完立刻读 #modal-back 一定是 hidden，于是这类弹窗被当成"没弹出"
         永久跳过 —— 恰恰是最需要检查的那几个页面被漏掉。
         上限 2.5 秒：超过就认为真的没弹。 */
      const back = document.getElementById('modal-back');
      for (let i = 0; i < 25; i++) {
        if (back && !back.hidden && document.getElementById('modal')?.innerHTML.trim()) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    });
    if (!shown) continue;
    modalShown += 1;
    await p.waitForTimeout(350);
    const cjk = await p.evaluate(() => {
      const box = document.getElementById('modal');
      if (!box) return { text: [], ext: [] };
      const CJK = /[\u4e00-\u9fff]/;
      const out = [];
      const ext = [];
      const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const t = (n.nodeValue || '').trim();
        if (!t || !CJK.test(t)) continue;
        /* 客户来信原文属于外部内容，不参与翻译：翻译客户原话＝篡改证据。
           被跳过的节点由扫描器记下来，i18n-leak 会断言它们只能落在
           mail-body 这类固定容器上，防止这个口子被拿去藏没翻的界面文案。

           cls 必须取**容器**的类名，不能只取直接父节点的：
           `data-i18n-skip` 常常贴在 <select class="data-name"> 上，而中文
           在它的 <option> 里 —— option 自己没有类名，只取 parentElement.className
           会拼出一个空串，于是 i18n-leak 把「供应商下拉里的公司名」判成
           「skip 贴到了非外部内容的容器上」，一次报出 64 条假阳性。
           视图扫描（i18n-scan.mjs）本来就是 host + 自身两段拼，
           两边口径必须一致，否则同一段 HTML 在两份产物里判出两种结论。 */
        const host = n.parentElement && n.parentElement.closest('[data-i18n-skip="external"]');
        if (host) {
          const cls = ((host.className || '') + ' ' + (n.parentElement.className || '')).trim();
          ext.push({ cls, text: t.slice(0, 120) });
          continue;
        }
        out.push(t);
      }
      for (const el of box.querySelectorAll('*')) {
        if (el.closest('[data-i18n-skip="external"]')) continue;
        for (const a of ['placeholder', 'title', 'aria-label']) {
          const val = el.getAttribute && el.getAttribute(a);
          /* 不加 [placeholder] 前缀：字典要按"屏幕上那串字"逐字匹配，
             带上前缀反而要多维护一套带前缀的键。同一个串出现在
             文本和属性里，译文本来就该一样。 */
          if (val && CJK.test(val)) out.push(val);
        }
      }
      return { text: out, ext };
    });
    for (const t of cjk.text) {
      const key = `${v} / ${act}`;
      if (!opened.has(key)) opened.set(key, new Set());
      opened.get(key).add(t);
    }
    for (const e of cjk.ext) external.push({ view: v, action: act, ...e });
    await p.keyboard.press('Escape').catch(() => {});
    await p.evaluate(() => {
      const b2 = document.querySelector('[data-action="close-modal"]');
      if (b2) b2.click();
    });
    await p.waitForTimeout(200);
  }
}

await b.close();

/* 输出成 JSON，跟视图扫描同样的消费方式：verify 直接读它做判据。
   去重后的 key 是"屏幕上真实出现的那串字"，不是弹窗名。 */
const all = new Map();
for (const [where, set] of opened) {
  for (const t of set) {
    if (!all.has(t)) all.set(t, new Set());
    all.get(t).add(where);
  }
}
const payload = {
  generatedAt: new Date().toISOString(),
  lang: WANT,
  modals: modalShown,
  count: all.size,
  externalCount: external.length,
  external,
  text: Object.fromEntries([...all.entries()].sort((a, b) => b[1].size - a[1].size).map(([k, v]) => [k, [...v]])),
};
const dest = path.join(path.dirname(new URL(import.meta.url).pathname), `i18n-dom-modal-${WANT}.json`);
fs.writeFileSync(dest, JSON.stringify(payload, null, 2), 'utf8');

/* 「0 条残留」只有在**确实打开过弹窗**时才算数。
   早先这里用"有中文的弹窗数"当覆盖数，于是一个弹窗都没打开时会安静地
   报出"0 条"—— 那是最坏的一种绿：看起来全清干净了，其实什么都没测。 */
if (!modalShown) {
  console.log('✗ 一个弹窗都没打开 —— 判定扫描失败，不能当"0 条残留"');
  process.exit(1);
}
/* 中文模式下弹窗里必须有中文。一条都没有，说明选择器或渲染变了，
   这时报"0 条"会把扫描坏掉伪装成好消息。 */
if (WANT === 'zh' && !all.size) {
  console.log('✗ 中文模式下弹窗里一条中文都没扫到 —— 判定扫描失败');
  process.exit(1);
}
/* 两种语言语义相反：zh 是基线（有中文才正常），en 是残留（有中文就是没翻完）。 */
console.log(`弹窗中文 ${all.size} 条 / 打开 ${modalShown} 次弹窗（lang=${WANT}）→ ${dest}`);
process.exit(WANT === 'en' && all.size ? 1 : 0);
