/**
 * 样品版本 / 样品费 / 版本链的渲染冒烟（不需要浏览器）。
 *
 * 三个函数都是纯的（只吃数据、只吐 HTML），所以能脱开页面验。要钉住的是
 * 三件"看不出来就会出事"的事：
 *   1. 版次必须跟种类出现在同一格 —— 客户说"第二版"，表上得能对上 v2；
 *   2. 免费打样写"免费"，不能印 0.00（0 会被读成"没收钱就寄了"）；
 *   3. 版本链要标出当前版是哪一版、哪一版被客户确认过 —— 这是争议时唯一的凭据。
 */
import vm from 'node:vm';
import fs from 'node:fs';

const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

/* 裸壳只够让模块加载完 —— 一旦某个渲染函数真的开始摸 DOM，这里会立刻报错。 */
const mkEl = () => ({
  innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, hidden: false,
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
  focus() {}, blur() {}, setAttribute() {}, getAttribute: () => null,
  querySelector: () => mkEl(), querySelectorAll: () => [],
  getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }), closest: () => null,
});
const document = {
  querySelector: () => mkEl(), getElementById: () => mkEl(), querySelectorAll: () => [],
  createElement: () => mkEl(), addEventListener() {}, body: mkEl(), documentElement: mkEl(),
};
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const ctx = {
  document, console, navigator: { userAgent: 'node', language: 'zh-CN' },
  location: { href: 'http://x/', hostname: 'x', pathname: '/', search: '', hash: '' },
  localStorage: storage, sessionStorage: storage,
  setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }),
  clearInterval() {}, clearTimeout() {}, requestAnimationFrame: () => 0,
  EventSource: class { close() {} addEventListener() {} },
  alert() {}, confirm: () => false, prompt: () => null,
  URL, URLSearchParams, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
  RegExp, Error, Promise, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
  fetch: () => Promise.reject(new Error('no network in this test')), AbortController,
};
ctx.window = ctx; ctx.globalThis = ctx;
const sb = vm.createContext(ctx);
try { vm.runInContext(SRC, sb, { filename: 'app.js' }); } catch (e) {
  console.log(`FAIL app.js 在裸壳里加载失败：${e.message}`);
  process.exit(1);
}

check('app.js 能在裸壳里加载，三个渲染函数都在', () => {
  for (const fn of ['sampleKindCell', 'sampleFeeCell', 'sampleChainHtml']) {
    if (typeof sb[fn] !== 'function') throw new Error(`${fn} 是 ${typeof sb[fn]}`);
  }
});

/* 顶层的 const 进不了 vm 的全局对象（只有 function 声明会），
   要读常量得在同一个 context 里再跑一小段脚本 —— 这也顺便验证了
   这些常量在 app.js 里确实是顶层可访问的。 */
const ctxVal = expr => vm.runInContext(expr, sb);

check('种类字典与服务端四档一致（initial/pab/pp/shipment）', () => {
  const keys = ctxVal('SAMPLE_KIND_KEYS.slice().sort().join(",")');
  if (keys !== 'initial,pab,pp,shipment') throw new Error(`SAMPLE_KIND_KEYS = ${keys}`);
  const want = { initial: '初样', pab: '产前样', pp: '生产样', shipment: '船样' };
  for (const [k, v] of Object.entries(want)) {
    const cn = ctxVal(`SAMPLE_KIND_CN["${k}"]`);
    if (cn !== v) throw new Error(`${k} 的中文是 ${cn}，期望 ${v}`);
  }
});

/* ── 1. 种类 + 版次同一格 ───────────────────────────────────────────────── */
const v1 = sb.sampleKindCell({ kind: 'initial', version: 1 });
check('初样 V1：种类中文 + 版次都出现', () => {
  if (!v1.includes('初样')) throw new Error('没有种类');
  if (!v1.includes('V1')) throw new Error('没有版次');
});
const v2 = sb.sampleKindCell({ kind: 'pab', version: 2, parent_id: 'smp-1' });
check('产前样 V2：标出"改自上一版"并且用 amber 色区分', () => {
  if (!v2.includes('产前样') || !v2.includes('V2')) throw new Error('种类或版次缺失');
  if (!v2.includes('改自上一版')) throw new Error('没有标出来源版本');
  if (!v2.includes('pill amber')) throw new Error('产前样没有用 amber 色');
});
check('脏种类不吞掉（未来新增种类要能看见）', () => {
  const d = sb.sampleKindCell({ kind: 'custom', version: 3 });
  if (!d.includes('custom')) throw new Error('未知种类被吞了');
  if (d.includes('undefined')) throw new Error('出现了 undefined');
});
check('版次缺失时按 V1 显示，不出现 NaN/undefined', () => {
  const d = sb.sampleKindCell({ kind: 'pp' });
  if (!d.includes('V1')) throw new Error('没有兜底成 V1');
  if (/NaN|undefined/.test(d)) throw new Error('出现 NaN/undefined');
});

/* ── 2. 样品费三档 ─────────────────────────────────────────────────────── */
check('免费打样写"免费"，不印 0.00', () => {
  const h = sb.sampleFeeCell({ fee: 0, fee_currency: 'USD' });
  if (!h.includes('免费')) throw new Error('没有写免费');
  if (h.includes('0.00')) throw new Error('印了 0.00');
});
check('未收清：应收 / 已收 / 欠 三个数都在', () => {
  const h = sb.sampleFeeCell({ fee: 800, fee_currency: 'USD', paid_amount: 300, fee_paid: false });
  if (!h.includes('$800.00')) throw new Error('没印应收');
  if (!h.includes('已收 $300.00')) throw new Error('没印已收');
  if (!h.includes('欠 $500.00')) throw new Error('没印欠款');
});
check('收清后写"已收清"，不再算欠款', () => {
  const h = sb.sampleFeeCell({ fee: 800, fee_currency: 'USD', paid_amount: 800, fee_paid: true });
  if (!h.includes('已收清')) throw new Error('没有已收清');
  if (h.includes('欠')) throw new Error('收清了还在算欠');
});
check('币种跟着样品走（EUR 用 €，不是 $）', () => {
  const h = sb.sampleFeeCell({ fee: 500, fee_currency: 'EUR', paid_amount: 0 });
  if (!h.includes('€500.00')) throw new Error(`EUR 没按 € 显示：${h.slice(0, 80)}`);
});

/* ── 3. 版本链 ─────────────────────────────────────────────────────────── */
const chain = [
  { id: 'smp-3', version: 3, kind: 'pp', approved_at: null },
  { id: 'smp-1', version: 1, kind: 'initial', approved_at: '2026-10-20' },
  { id: 'smp-2', version: 2, kind: 'pab', approved_at: null },
];
const ch = sb.sampleChainHtml(chain, 'smp-2');
check('版本链按版次升序排（后端乱序也能看）', () => {
  const i1 = ch.indexOf('V1'), i2 = ch.indexOf('V2'), i3 = ch.indexOf('V3');
  if (!(i1 < i2 && i2 < i3)) throw new Error(`顺序不对：V1@${i1} V2@${i2} V3@${i3}`);
});
check('当前版高亮（on 类只给 smp-2）', () => {
  const nodes = ch.split('smp-node').slice(1);
  const onCount = nodes.filter(n => n.startsWith(' on')).length;
  if (onCount !== 1) throw new Error(`高亮了 ${onCount} 个节点`);
});
check('被客户确认过的那一版要标出来', () => {
  if (!ch.includes('已确认')) throw new Error('没有确认标记');
});
check('空链条给提示而不是空白', () => {
  const h = sb.sampleChainHtml([], 'smp-1');
  if (!h.includes('没有版本记录')) throw new Error('空链条没有提示');
});
check('链条里不出现 undefined/NaN', () => {
  if (/undefined|NaN/.test(ch)) throw new Error('链条出现 undefined/NaN');
});

console.log(`\n${fail ? 'FAIL' : 'PASS'} sample-ui：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
