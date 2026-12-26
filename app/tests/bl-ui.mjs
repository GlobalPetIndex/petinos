/**
 * 提单卡的渲染冒烟（不需要浏览器）。
 *
 * blCard 是纯函数（只吃数据、只吐 HTML），所以可以脱开页面直接验。
 * 要钉住的是三条会直接导致"证据缺失"的产品约束：
 *   1. 未放单时给的是「登记放单」按钮，不是一句"暂无"——没有入口就不会有留痕；
 *   2. 已放单未签收时，下一步必须是「标记客户已签收」，绝不能再出现放单按钮；
 *   3. 尾款未收的红字要在点开之前就在卡片上看得见，不能等 409 弹出来才说。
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

check('app.js 能在裸壳里加载，blCard 可用', () => {
  if (typeof sb.blCard !== 'function') throw new Error(`blCard 是 ${typeof sb.blCard}`);
});

const base = {
  id: 'shp-1', shipment_no: 'SHP-20261101-01', status: 'departed', atd: '2026-10-20',
  currency: 'USD', bl: { state: 'none', state_label: '未放单' },
};
const payBlocked = {
  blocking: true, unpaid: 9390.68, currency: 'USD',
  items: [{ seq: 1, label: '定金', balance: 2817.2 }, { seq: 2, label: '尾款', balance: 6573.48 }],
  note: '放单前应到账的期次还有 2 期没收清',
};

/* ── 1. 未放单 ─────────────────────────────────────────────────────────── */
const none = sb.blCard(base, payBlocked);
check('未放单给的是「登记放单」按钮，不是"暂无"', () => {
  if (!none.includes('data-action="bl-release"')) throw new Error('没有放单入口');
  if (!/未放单/.test(none)) throw new Error('没有状态标签');
});
check('尾款未收的红字在卡片上就看得见，不用等 409', () => {
  if (!none.includes('9,390.68')) throw new Error('没点出未收金额');
  if (!/第 1 期/.test(none) || !/第 2 期/.test(none)) throw new Error('没点名是哪几期');
});
check('已离港时不再提示"先记 ATD"', () => {
  if (none.includes('先记 ATD')) throw new Error('已离港还提示要记 ATD');
});
const notDeparted = sb.blCard({ ...base, status: 'booked', atd: null }, { blocking: false, note: '' });
check('未离港时提示要先记 ATD 并推进（不让人一头撞上 409）', () => {
  if (!notDeparted.includes('先记 ATD')) throw new Error('没提示未离港');
});

/* ── 2. 已放单 · 待签收 ────────────────────────────────────────────────── */
const released = {
  ...base,
  bl: {
    state: 'released', state_label: '已放单 · 待签收',
    no: 'MEDU1234567', type: 'original', type_label: '正本提单',
    courier: 'DHL', tracking: 'DHL-99887766',
    released_at: '2026-11-01', received_at: null,
    days_since_release: 3, days_since_received: null, awaiting_receipt: true,
  },
};
const rel = sb.blCard(released, { blocking: false, note: '' });
check('已放单把提单号 / 类型 / 放单日 / 快递单号都印出来', () => {
  for (const s of ['MEDU1234567', '正本提单', '2026-11-01', 'DHL-99887766']) {
    if (!rel.includes(s)) throw new Error(`缺「${s}」`);
  }
});
check('待签收时下一步是「标记客户已签收」', () => {
  if (!rel.includes('data-action="bl-receive"')) throw new Error('没有签收入口');
});
check('待签收时不再出现「登记放单」（重复放单是最容易出的脏数据）', () => {
  if (rel.includes('data-action="bl-release"')) throw new Error('还有放单按钮');
});
check('3 天没签收不算异常，不弹红字', () => {
  if (rel.includes('pipe-gate-note blocked')) throw new Error('第 3 天就报警，会变成狼来了');
});

const stale = sb.blCard({
  ...released,
  bl: { ...released.bl, days_since_release: 21 },
}, { blocking: false, note: '' });
check('正本寄出 21 天仍未见签收 → 红字提醒现在就去查快递', () => {
  if (!stale.includes('pipe-gate-note blocked')) throw new Error('没报警');
  if (!/21 天/.test(stale)) throw new Error('没说出多少天');
});

/* ── 3. 已签收 ────────────────────────────────────────────────────────── */
const received = {
  ...base,
  bl: {
    ...released.bl, state: 'received', state_label: '客户已签收',
    received_at: '2026-11-04', days_since_received: 2, awaiting_receipt: false,
  },
};
const rec = sb.blCard(received, { blocking: false, note: '' });
check('已签收显示签收日与绿色状态', () => {
  if (!rec.includes('2026-11-04')) throw new Error('没显示签收日');
  if (!rec.includes('pill green')) throw new Error('没标绿');
});
check('已签收后不再出现「标记客户已签收」', () => {
  if (rec.includes('data-action="bl-receive"')) throw new Error('签收后还能再点签收');
});
check('已签收也不出现「登记放单」', () => {
  if (rec.includes('data-action="bl-release"')) throw new Error('还能重复放单');
});

/* ── 4. 电放 ──────────────────────────────────────────────────────────── */
const telex = sb.blCard({
  ...base,
  bl: {
    state: 'released', state_label: '已放单 · 待签收',
    no: 'MEDU7654321', type: 'telex', type_label: '电放提单',
    courier: '', tracking: '',
    released_at: '2026-11-01', received_at: null,
    days_since_release: 1, days_since_received: null, awaiting_receipt: false,
  },
}, { blocking: false, note: '' });
check('电放没快递单号时说明"未记快递"，不当成错误', () => {
  if (!telex.includes('未记快递')) throw new Error('没有说明');
  if (telex.includes('pipe-gate-note blocked')) throw new Error('电放被当成异常');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
