/**
 * 生产单发工厂块的渲染冒烟（不需要浏览器）。
 *
 * productionBlock 是纯函数（只吃数据、只吐 HTML），可以脱开页面验。
 * 要钉住的是三条会让"发单留痕"失效的约束：
 *   1. 未定工厂时也要给出入口（指派工厂），不能只显示"未定"就完了；
 *   2. 已发单待回签时，下一步必须是「工厂已回签」，不能再出现「发给工厂」；
 *   3. 承诺交期晚于 ETD 要在这一块里当场标红，不能只在报表里出现。
 */
import vm from 'node:vm';
import fs from 'node:fs';

const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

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

check('app.js 能在裸壳里加载，productionBlock 可用', () => {
  if (typeof sb.productionBlock !== 'function') throw new Error(`productionBlock 是 ${typeof sb.productionBlock}`);
});

const quote = { id: 'Q-1', total: 12000, currency: 'USD' };
const base = {
  id: 5, production_status: 'pending_payment', payment_status: 'received',
  payment_method: 'T/T 30% deposit', payment_reference: '', received_amount: 3600,
  supplier_id: '', supplier_name: '', issued_at: null, issued_via: '', issued_via_label: '',
  factory_ack_at: null, commit_date: null, etd: null, late_days: null, late_risk: false,
  issue_state: 'draft',
};

const draft = sb.productionBlock([base], quote);
check('未定工厂时给「指派工厂」入口（否则永远发不出去）', () => {
  if (!draft.includes('data-action="po-supplier"')) throw new Error('没有指派入口');
  if (!draft.includes('未定工厂')) throw new Error('没标出未定工厂');
});
check('未发单时给「发给工厂」，不给「工厂已回签」', () => {
  if (!draft.includes('data-action="po-issue"')) throw new Error('没有发单入口');
  if (draft.includes('data-action="po-ack"')) throw new Error('未发单却有回签按钮');
});
check('未发单时状态标「未发工厂」', () => {
  if (!draft.includes('未发工厂')) throw new Error('状态标签不对');
});

const issued = sb.productionBlock([{
  ...base, supplier_id: 'acct-sup-nb', supplier_name: 'Ningbo PetHome Furniture Co., Ltd.',
  issued_at: '2026-10-28', issued_via: 'email', issued_via_label: '邮件', issue_state: 'issued',
}], quote);
check('已发单显示工厂名、发单日与发送方式', () => {
  for (const s of ['Ningbo PetHome', '2026-10-28', '邮件']) if (!issued.includes(s)) throw new Error(`缺「${s}」`);
});
check('已发单时下一步是「工厂已回签」，不再给「发给工厂」', () => {
  if (!issued.includes('data-action="po-ack"')) throw new Error('没有回签入口');
  if (issued.includes('data-action="po-issue"')) throw new Error('还能重复发单');
});
check('已有工厂时按钮文案是「换工厂」', () => {
  if (!issued.includes('换工厂')) throw new Error('文案不对');
});

const acked = sb.productionBlock([{
  ...base, supplier_id: 'acct-sup-nb', supplier_name: 'Ningbo PetHome', issued_at: '2026-10-28',
  issued_via_label: '邮件', issue_state: 'acked', factory_ack_at: '2026-10-29',
  commit_date: '2026-11-18', etd: '2026-11-18', late_days: 0, late_risk: false,
}], quote);
check('已回签显示回签日与承诺交期', () => {
  for (const s of ['2026-10-29', '2026-11-18']) if (!acked.includes(s)) throw new Error(`缺「${s}」`);
});
check('已回签后不再出现回签按钮', () => {
  if (acked.includes('data-action="po-ack"')) throw new Error('还能重复回签');
});

const late = sb.productionBlock([{
  ...base, supplier_id: 'acct-sup-nb', supplier_name: 'Ningbo PetHome', issued_at: '2026-10-28',
  issued_via_label: '邮件', issue_state: 'acked', factory_ack_at: '2026-10-29',
  commit_date: '2026-12-05', etd: '2026-11-20', late_days: 15, late_risk: true,
}], quote);
check('承诺晚于 ETD 当场标红并说出晚几天', () => {
  if (!late.includes('pipe-gate-note blocked')) throw new Error('没标红');
  if (!/晚 15 天/.test(late)) throw new Error('没说出晚几天');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
