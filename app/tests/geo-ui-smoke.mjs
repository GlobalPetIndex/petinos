/**
 * 无浏览器的渲染冒烟测试。
 *
 * 本沙箱里 Chromium 起不来（about:blank 都崩），所以不能靠截图验收前端。
 * 退一步：用 DOM stub 在 Node 里把 app.js 真跑一遍，然后调用三个受影响的
 * 渲染函数（列表 / 判定页 / 客户档案），断言它产出的 HTML 里有该有的东西。
 *
 * 它抓不到"样式错位"，但能抓到模板字符串写错、变量未定义、字段名拼错 —— 
 * 也就是这次改动真正可能出错的地方。
 */
import vm from 'node:vm';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = process.env.PETINOS_API || 'http://127.0.0.1:7081';

/* ── 自带夹具 ───────────────────────────────────────────────────────────
   不能依赖库里现成的客户：那些行随时会被采纳、被删、被改，测试就会开始"狼来了"。
   自己造三条，跑完删掉。id 与名字都带进程号，两个用途：
     · id 带 tag  → 清理时按前缀删，不会误删别人
     · 名字带 tag → 列表用 q=<tag> 搜，只会有这三条，不受别人数据量与分页影响 */
const TAG = `geo-ui-${process.pid}`;
const NEED_MISSING = `${TAG}-missing`;   // 缺国家，应出判定标签
const NEED_KNOWN = `${TAG}-known`;       // 已有国家，不该出判定标签
const NEED_AMBIG = `${TAG}-ambig`;       // 分不清，不该有采纳按钮
const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();
const wipe = () => { try { psql(`DELETE FROM petinos.accounts WHERE id LIKE '${TAG}%'`); } catch {} };
const seed = () => {
  psql(`INSERT INTO petinos.accounts (id,tenant_id,name,country,country_code,province,city,address,phone,kind) VALUES
    ('${NEED_MISSING}','tenant-demo','Hondenvoer De Vries ${TAG}',NULL,NULL,'Noord-Brabant','Son','Ekkersrijt 1501, 5692 AN Son, Nederland','+31 499 123456','customer'),
    ('${NEED_KNOWN}','tenant-demo','Baker Street Supplies ${TAG}','英国','GB',NULL,'London','12 Baker Street, London W1U 3BW',NULL,'customer'),
    ('${NEED_AMBIG}','tenant-demo','Congo Trading SARL ${TAG}',NULL,NULL,NULL,NULL,'Avenue du Commerce 5, Congo',NULL,'customer')`);
};
wipe(); 
try { seed(); } catch (e) {
  /* 没有沙箱库就跑不了（夹具要真行）。用 77 表示"没跑"，
     run-all 会归到 SKIP —— 不能算通过，否则这个测试永远绿着却什么都没验。 */
  console.log(`SKIP geo-ui-smoke（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
process.on('exit', wipe);

/* 末尾补一句导出：app.js 里的 S 是 const，const 不会挂到全局对象上
   （浏览器里也一样），所以从外面拿不到。加一行显式暴露，只影响这个测试。 */
const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  + '\nglobalThis.__S = S;\n';

/* ── DOM stub ─────────────────────────────────────────────────────────── */
const madeEls = new Map();
function mkEl(sel = '') {
  const el = {
    __sel: sel, innerHTML: '', textContent: '', value: '', dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
    focus() {}, blur() {}, setAttribute() {}, getAttribute: () => null,
    querySelector: s => mkEl(s), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }),
    closest: () => null, scrollIntoView() {},
  };
  if (sel) madeEls.set(sel, el);
  return el;
}
const viewEl = mkEl('#view');
const document = {
  querySelector: sel => (sel === '#view' ? viewEl : (madeEls.get(sel) || mkEl(sel))),
  getElementById: id => (id === 'view' ? viewEl : (madeEls.get('#' + id) || mkEl('#' + id))),
  querySelectorAll: () => [],
  createElement: () => mkEl(),
  addEventListener() {}, removeEventListener() {},
  body: mkEl('body'), documentElement: mkEl('html'),
};
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const noopTimer = () => ({ unref() {}, close() {} });

const ctx = {
  document, console,
  window: null,
  navigator: { userAgent: 'node', language: 'zh-CN' },
  location: { href: BASE + '/', hostname: '127.0.0.1', pathname: '/', search: '', hash: '' },
  localStorage: storage, sessionStorage: storage,
  setInterval: noopTimer, setTimeout: (f) => { try { f(); } catch {} return { unref() {} }; },
  clearInterval() {}, clearTimeout() {},
  requestAnimationFrame: f => { try { f(0); } catch {} return 0; },
  EventSource: class { constructor() {} close() {} addEventListener() {} },
  alert() {}, confirm: () => false, prompt: () => null,
  URL, URLSearchParams, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
  RegExp, Error, Promise, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
  /* 相对路径补成绝对：app.js 里全是 api('/api/...') */
  fetch: (p, o) => fetch(String(p).startsWith('http') ? p : BASE + String(p), o),
  AbortController,
};
ctx.window = ctx;
ctx.globalThis = ctx;

/* ── 跑 app.js ────────────────────────────────────────────────────────── */
const sandbox = vm.createContext(ctx);
let bootErr = null;
try { vm.runInContext(SRC, sandbox, { filename: 'app.js' }); }
catch (e) { bootErr = e; }

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const need = (html, ...subs) => {
  for (const s of subs) if (!html.includes(s)) throw new Error(`HTML 里没有「${s}」`);
};
const forbid = (html, ...subs) => {
  for (const s of subs) if (html.includes(s)) throw new Error(`HTML 里不该有「${s}」`);
};

console.log(`启动 app.js：${bootErr ? '有报错 → ' + bootErr.message : '无报错'}`);

/* 启动报错是真实风险的信号，但不是这次改动引入的也得区分开：
   所以只报出来，不让它决定通过与否（下面三条才是这次的验收项）。 */
check('app.js 能在 DOM stub 里加载并暴露渲染函数', () => {
  for (const f of ['showEnterprises', 'showGeoScan', 'openEnterprise', 'geoPill']) {
    if (typeof sandbox[f] !== 'function') throw new Error(`${f} 不是函数（${typeof sandbox[f]}）`);
  }
});

/* ── 1. 客户列表 ──────────────────────────────────────────────────────── */
/* 用 q=<tag> 收窄到自带的三条：不然列表第一页由 quality_score 排序决定，
   库里客户一多，夹具行就掉到第二页，测试会莫名其妙开始红。 */
sandbox.__S.entQ = TAG; sandbox.__S.entCountry = ''; sandbox.__S.entType = ''; sandbox.__S.entOffset = 0;
try { await sandbox.showEnterprises(); } catch (e) { throw new Error('showEnterprises 抛错：' + e.message); }
const listHtml = viewEl.innerHTML;
check('客户列表渲染出卡片', () => { if (!listHtml.includes('ent-card')) throw new Error('没有 ent-card'); });
check('缺国家的行有「疑似」或「分不清」或「国家待补」标签', () => {
  need(listHtml, NEED_MISSING);
  const ok = listHtml.includes('疑似') || listHtml.includes('分不清') || listHtml.includes('国家待补');
  if (!ok) throw new Error('一个判定标签都没有');
});
check('已有国家的行不挂「疑似」标签', () => {
  /* NEED_KNOWN 已经是 GB，它的卡片里不该再出现 geoPill 的产物 */
  const seg = listHtml.split(`data-id="${NEED_KNOWN}"`)[1] || '';
  const card = seg.slice(0, seg.indexOf('</article>'));
  if (card.includes('疑似')) throw new Error('已确定国家的行还挂着"疑似"');
});
check('页头出现缺国家家数与判定入口', () => {
  if (!/按地址判定国家（\d+）/.test(listHtml)) throw new Error('没有判定入口按钮');
});

/* ── 2. 判定页 ────────────────────────────────────────────────────────── */
sandbox.__S.geoScan = null;
try { await sandbox.showGeoScan(); } catch (e) { throw new Error('showGeoScan 抛错：' + e.message); }
const scanHtml = viewEl.innerHTML;
check('判定页渲染出扫描统计', () => need(scanHtml, '扫了', '已写库'));
check('判定页按四档分组', () => need(scanHtml, '确定', '分不清', '判不出来'));
check('判定页有单条采纳按钮，且没有「全部采纳」', () => {
  need(scanHtml, 'data-action="geo-adopt"');
  forbid(scanHtml, '全部采纳', '一键采纳', '批量采纳');
});
check('分不清的行不给采纳按钮', () => {
  /* 找到 Congo 那一行的四列内容，里面只能是「不采纳」 */
  const i = scanHtml.indexOf('Congo Trading');
  if (i < 0) throw new Error('判定页里没有 Congo 那一行');
  const row = scanHtml.slice(i, scanHtml.indexOf('</tr>', i));
  if (row.includes('geo-adopt')) throw new Error('分不清的行竟然有采纳按钮');
  need(row, '不采纳');
});

/* ── 3. 客户档案 ──────────────────────────────────────────────────────── */
try { await sandbox.openEnterprise(NEED_MISSING); } catch (e) { throw new Error('openEnterprise 抛错：' + e.message); }
const detailHtml = viewEl.innerHTML;
check('客户档案出现「国家判定」卡', () => need(detailHtml, '国家判定', '为什么'));
check('判定卡把依据逐条列出来', () => need(detailHtml, 'nederland', '电话区号'));
check('判定卡有采纳按钮', () => need(detailHtml, 'data-action="geo-adopt-here"'));
try { await sandbox.openEnterprise(NEED_KNOWN); } catch (e) { throw new Error('openEnterprise(known) 抛错：' + e.message); }
check('已确定国家的档案没有判定卡', () => forbid(viewEl.innerHTML, '国家判定'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
