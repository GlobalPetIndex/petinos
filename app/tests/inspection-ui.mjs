/**
 * 单据链 + 验货卡的渲染冒烟（不需要浏览器）。
 *
 * 这两个卡是纯函数（只吃数据、只吐 HTML），所以能脱开页面验。要钉住的是三件
 * "看不出来就会出事"的事：
 *   1. 缺哪一环必须看得见（虚线格）—— "没验货"比"验了没通过"更常见；
 *   2. 判 fail 未让步时，卡上要直说"不能离港"并给两条正路，且**不能有绕过闸门的按钮**；
 *   3. 缺陷三档分开显示 —— 致命 0 才是"可以过"的前提，合成一个数就看不出区别。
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

check('app.js 能在裸壳里加载，四个渲染函数都在', () => {
  for (const fn of ['traceCard', 'qcCard', 'inspDefects', 'inspPill', 'timelineCard']) {
    if (typeof sb[fn] !== 'function') throw new Error(`${fn} 是 ${typeof sb[fn]}`);
  }
});

/* ── 1. 链路：六格齐全 ─────────────────────────────────────────────────── */
const full = {
  order: { id: 'order-abc', quote_id: 'Q-2026-0001' },
  samples: [{ id: 'smp-1', version: 1, kind: 'initial' }, { id: 'smp-2', version: 2, kind: 'pab' }],
  shipments: [{ id: 'shp-1', shipment_no: 'SHP-20261101-01', status: 'booked' }],
  inspections: [{ id: 'insp-1', kind: 'final', result: 'pass', inspected_at: '2026-11-01', blocking: false, critical_defects: 0, major_defects: 1, minor_defects: 2 }],
  production: [{ id: 77, production_status: 'in_production' }],
};
const h1 = sb.traceCard(full);
const ctxVal = expr => vm.runInContext(expr, sb);

check('六个环节全部画出（报价/样品/订单/生产单/船务/验货）', () => {
  for (const k of ['报价', '样品', '订单', '生产单', '船务', '验货']) {
    if (!h1.includes(`>${k}<`)) throw new Error(`缺环节：${k}`);
  }
});
check('样品显示版次 V1/V2（客户说"第二版"要能对上）', () => {
  if (!h1.includes('V1/V2')) throw new Error('版次没显示成 V1/V2');
});
check('船务单号可点开（带 ship-open 动作与 id）', () => {
  if (!h1.includes('data-action="ship-open"')) throw new Error('船务没有入口');
  if (!h1.includes('shp-1')) throw new Error('船务没有带 id');
});
check('生产单号与状态可见', () => {
  if (!h1.includes('#77')) throw new Error('没显示生产单号');
});

/* ── 2. 链路：缺哪一环要看得见 ─────────────────────────────────────────── */
const empty = sb.traceCard({ order: { id: 'order-x', quote_id: 'Q-1' }, samples: [], shipments: [], inspections: [], production: [] });
check('没有样品 / 船务 / 验货时写清"没有"，不是留空', () => {
  if (!empty.includes('没有寄样')) throw new Error('样品缺环没说明');
  if (!empty.includes('还没安排船务')) throw new Error('船务缺环没说明');
  if (!empty.includes('没验货')) throw new Error('验货缺环没说明');
});
check('缺环用虚线格（off 类至少三处）', () => {
  const n = (empty.match(/trace-cell off/g) || []).length;
  if (n < 3) throw new Error(`只有 ${n} 个虚线格`);
});

/* ── 3. 录货结论影响链路配色 ───────────────────────────────────────────── */
const bad = sb.traceCard({ ...full, inspections: [{ id: 'i2', kind: 'final', result: 'fail', inspected_at: '2026-11-01', blocking: true, critical_defects: 0, major_defects: 4, minor_defects: 3 }] });
check('判不通过时验货格标红（bad 类）', () => {
  if (!bad.includes('trace-cell bad')) throw new Error('验货格没有标红');
});

/* ── 4. 验货卡：不通过 → 讲清两条正路，且没有绕过闸门的按钮 ───────────── */
const qcBlocked = { has: true, blocking: true, note: '尾期验货（出货前）判「不通过」（致命 0 / 主要 4 / 次要 3），未让步接收不能离港' };
const qcCard = sb.qcCard(qcBlocked, [{ id: 'insp-1', kind: 'final', result: 'fail', inspected_at: '2026-11-01', critical_defects: 0, major_defects: 4, minor_defects: 3, report_no: 'SGS-1' }], 'order-abc');
check('卡上直说"不能离港"并给出两条正路', () => {
  if (!qcCard.includes('不能离港')) throw new Error('没说不许离港');
  if (!qcCard.includes('整改后复验通过')) throw new Error('没给复验这条路');
  if (!qcCard.includes('让步接收')) throw new Error('没给让步接收这条路');
});
check('没有任何"强行/忽略/跳过"式按钮（闸门不能有后门）', () => {
  if (/强行|忽略|跳过|force/i.test(qcCard)) throw new Error('出现了绕过闸门的入口');
});
check('不通过的那条记录给「让步接收」按钮（带订单上下文）', () => {
  if (!qcCard.includes('data-action="insp-concede"')) throw new Error('没有让步接收按钮');
  if (!qcCard.includes('data-order="order-abc"')) throw new Error('没带订单 id，保存后无法刷新详情');
});

/* ── 5. 验货卡：已让步 → 给撤回入口 ────────────────────────────────────── */
const qcConceded = { has: true, blocking: false, note: '尾期验货（出货前）：不通过', latest: { result: 'fail', concession: true, concession_by: 'Acme / Jens', concession_at: '2026-11-01' } };
const card2 = sb.qcCard(qcConceded, [{ id: 'insp-1', kind: 'final', result: 'fail', concession: true, inspected_at: '2026-11-01', critical_defects: 0, major_defects: 4, minor_defects: 3 }], 'order-abc');
check('已让步：显示是谁同意的，并给「撤回让步」', () => {
  if (!card2.includes('Acme / Jens')) throw new Error('没显示同意人');
  if (!card2.includes('data-action="insp-revoke"')) throw new Error('没有撤回入口');
});

/* ── 6. 验货卡：没有记录 ──────────────────────────────────────────────── */
const card3 = sb.qcCard({ has: false, blocking: false, note: '这一单还没有验货记录' }, [], 'order-abc');
check('没有记录时给"登记验货"入口，而不是空白', () => {
  if (!card3.includes('data-action="insp-new"')) throw new Error('没有登记入口');
  if (!card3.includes('还没有验货记录')) throw new Error('没有提示');
});

/* ── 7. 缺陷三档分列 ──────────────────────────────────────────────────── */
check('缺陷三档分开显示，并带缺陷率', () => {
  const d = sb.inspDefects({ critical_defects: 1, major_defects: 4, minor_defects: 3, defect_rate: 10 });
  if (!d.includes('致命 1')) throw new Error('没显示致命');
  if (!d.includes('主要 4')) throw new Error('没显示主要');
  if (!d.includes('次要 3')) throw new Error('没显示次要');
  if (!d.includes('10%')) throw new Error('没显示缺陷率');
});
check('零缺陷写"无缺陷"，不打印一串 0', () => {
  const d = sb.inspDefects({ critical_defects: 0, major_defects: 0, minor_defects: 0 });
  if (!d.includes('无缺陷')) throw new Error('零缺陷没有正确文案');
  if (d.includes('致命 0')) throw new Error('还在打印 0');
});
check('结论 pill 的配色与文案（pass 绿 / fail 红 / 待验无色）', () => {
  if (!sb.inspPill('pass').includes('pill green')) throw new Error('pass 不是绿色');
  if (!sb.inspPill('fail').includes('pill red')) throw new Error('fail 不是红色');
  if (!sb.inspPill('pending').includes('待验')) throw new Error('pending 文案不对');
});
check('种类中英对照齐全（初期/中期/尾期/监装）', () => {
  for (const k of ['initial', 'mid', 'final', 'loading']) {
    if (!ctxVal(`INSP_KIND_CN["${k}"]`)) throw new Error(`缺 ${k} 的中文`);
  }
});

/* 按钮加了但分发没接，是这类改动最常见的漏 —— 点了没反应，控制台也不报错。
   这里同时对撞两边：表里两个入口都在，动作分发两条也都连着，且各自的 lang 传对了。 */
check('报告两个入口都在，且中英/纯英文各传对 lang', () => {
  if (!SRC.includes('data-action="insp-pdf"')) throw new Error('没有中英对照报告按钮');
  if (!SRC.includes('data-action="insp-pdf-en"')) throw new Error('没有纯英文报告按钮');
  if (!SRC.includes("action === 'insp-pdf') previewInspPdf(el.dataset.id, 'bi')")) {
    throw new Error('中英对照按钮没接到 bi');
  }
  if (!SRC.includes("action === 'insp-pdf-en') previewInspPdf(el.dataset.id, 'en')")) {
    throw new Error('纯英文按钮没接到 en');
  }
  /* 默认必须是中英对照：漏传 lang 时后端按 bi 走，前端也要一致，别一边默认英文一边默认对照 */
  if (!SRC.includes("lang: lang || 'bi'")) throw new Error('previewInspPdf 的默认语言不是 bi');
});

/* ── 订单时间线卡（P3）：共用这套裸壳，不另抄一份 shim ─────────────────── */
const tlFull = {
  nodes: [
    { key: 'a', group: '报价', label: '报价发出', at: '2026-10-31', status: 'done', note: '', seq: 1 },
    { key: 'b', group: '生产', label: '生产单发工厂', at: null, status: 'pending', note: '还没发出', seq: 2 },
    { key: 'c', group: '验货', label: '尾期验货 · 不通过', at: '2026-11-01', status: 'blocked', note: '不能离港', seq: 3 },
  ],
  counts: { done: 1, pending: 1, blocked: 1 },
  next: { key: 'c', label: '尾期验货 · 不通过', at: '2026-11-01', status: 'blocked', note: '不能离港' },
};
const htl = sb.timelineCard(tlFull);
check('时间线卡：无日期显示 "—"，不出现 Invalid Date / undefined / null', () => {
  for (const bad of ['Invalid Date', 'undefined', 'null']) {
    if (htl.includes(bad)) throw new Error(`卡里出现了 ${bad}`);
  }
  if (!htl.includes('—')) throw new Error('无日期节点没有占位');
});
check('时间线卡：卡住的节点单独标类，并进"下一步"', () => {
  if (!htl.includes('tl-row bad')) throw new Error('blocked 节点没加 bad 类');
  if (!htl.includes('tl-next bad')) throw new Error('下一步没标成卡住');
  if (!htl.includes('不能离港')) throw new Error('下一步没带原因');
});
check('时间线卡：没有数据时不出空卡壳', () => {
  if (sb.timelineCard(null) !== '') throw new Error('null 应返回空串');
  if (sb.timelineCard({}) !== '') throw new Error('无 nodes 应返回空串');
  if (sb.timelineCard({ nodes: [] }) !== '') throw new Error('空 nodes 应返回空串');
});

console.log(`\n${fail ? 'FAIL' : 'PASS'} inspection-ui：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
