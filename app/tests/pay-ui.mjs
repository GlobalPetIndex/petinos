/**
 * 收款计划卡的渲染冒烟（不需要浏览器）。
 *
 * payScheduleCard 是纯函数（只吃数据、只吐 HTML），所以可以脱开页面直接验。
 * 要钉住的是三条产品约束：
 *   1. 没有分期时给的是**模板按钮**，不是一句"暂未设置"
 *   2. 已收/已豁免的期次上不能出现「登记到账」按钮 —— 否则会被重复核销
 *   3. 逾期要在这一行上标出来，而不是只在页头给个总数
 */
import vm from 'node:vm';
import fs from 'node:fs';

const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

/* app.js 顶部就摸 DOM（$$/document），所以哪怕只调一个纯函数也得给个壳。
   壳薄到只够让模块加载完 —— 一旦某个渲染函数真的开始用 DOM，这里会立刻报错，
   那正是要发现的事。 */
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
let boot = null;
try { vm.runInContext(SRC, sb, { filename: 'app.js' }); } catch (e) { boot = e; }

check('app.js 能在裸壳里加载，payScheduleCard 可用', () => {
  if (typeof sb.payScheduleCard !== 'function') throw new Error(`payScheduleCard 是 ${typeof sb.payScheduleCard}`);
});

const order = { id: 'order-x', amount: 8000, currency: 'USD' };

/* 1. 没有分期 */
const empty = sb.payScheduleCard(order, {
  items: [], summary: {},
  templates: [
    { key: '30-70', label: '30% 定金 + 70% 见提单副本' },
    { key: '50-50', label: '50% 定金 + 50% 发货前' },
  ],
});
check('没有分期时给出模板按钮', () => {
  if (!empty.includes('data-action="pay-plan-create"')) throw new Error('没有创建入口');
  if (!empty.includes('data-template="30-70"')) throw new Error('没有 30-70 模板');
  if (!empty.includes('30% 定金')) throw new Error('模板名没渲染出来');
});
check('没有分期时不显示空表格', () => {
  if (empty.includes('<table')) throw new Error('渲染了一张空表');
});

/* 2. 有分期 */
const items = [
  {
    id: 'p1', seq: 1, label: '定金', ratio: 30, amount: 2400, paid_amount: 2400, balance: 0,
    status: 'paid', trigger: 'pi_confirmed', triggerLabel: 'PI 确认后', due_date: '2026-11-01',
    overdueDays: 0, note: '',
  },
  {
    id: 'p2', seq: 2, label: '尾款', ratio: 70, amount: 5600, paid_amount: 600, balance: 5000,
    status: 'partial', trigger: 'bl_copy', triggerLabel: '见提单副本', due_date: '2026-10-01',
    overdueDays: 31, note: '',
  },
  {
    id: 'p3', seq: 3, label: '赠品补差', ratio: null, amount: 0, paid_amount: 0, balance: 0,
    status: 'waived', trigger: 'manual', triggerLabel: '其它（按到期日）', due_date: null,
    overdueDays: 0, note: '客户自提',
  },
];
const full = sb.payScheduleCard(order, {
  items,
  summary: {
    currency: 'USD', total: 8000, paid: 3000, outstanding: 5000, count: 3, paidCount: 1,
    overdueCount: 1, overdueAmount: 5000, nextSeq: 2, nextDue: '2026-10-01',
  },
  templates: [],
});
check('三期都渲染出来', () => {
  for (const s of ['定金', '尾款', '赠品补差']) if (!full.includes(s)) throw new Error(`没有「${s}」`);
});
check('逾期标在这一行上，不只在页头', () => {
  if (!/逾期\s*31\s*天/.test(full)) throw new Error('行内没有「逾期 31 天」');
});
check('已收的期次没有「登记到账」按钮', () => {
  const seg = full.split('定金')[1].split('<tr>')[0] || '';
  if (seg.includes('data-action="pay-plan-receipt"')) throw new Error('已收那期还有登记按钮');
});
check('已豁免的期次也没有「登记到账」按钮', () => {
  const seg = full.split('赠品补差')[1] || '';
  if (seg.includes('data-action="pay-plan-receipt"')) throw new Error('已豁免那期还有登记按钮');
});
check('未收的期次有「登记到账」按钮，且带上余额', () => {
  if (!/data-action="pay-plan-receipt"[^>]*data-balance="5000"/.test(full)) {
    throw new Error('尾款那行没有带余额的登记按钮');
  }
});
check('金额按币种打印，不是裸数字', () => {
  if (!full.includes('8,000')) throw new Error('应收合计没格式化');
});
check('页头四个汇总数都在', () => {
  for (const s of ['应收合计', '未收', '逾期', '下一期']) if (!full.includes(s)) throw new Error(`缺「${s}」`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
