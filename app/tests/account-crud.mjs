/**
 * 客户档案新建 / 编辑的验收。
 *
 * 这条链路以前只有"导入 Excel"一个入口：想手工加一家客户、想改个电话，
 * 没有地方可点。这里把两半都验一遍 ——
 *   接口：真的写进库、真的校验、真的不撞唯一键
 *   界面：弹窗模板不报错、字段齐全、保存走对的方法（新建 POST / 编辑 PUT）
 *
 * 数据自带夹具（name 与 domain 都带进程号），跑完删掉；
 * 与库里现成的客户完全隔离，库里数据多了少了都不会让这个测试变色。
 */
import vm from 'node:vm';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = process.env.PETINOS_API || 'http://127.0.0.1:7081';
const TAG = `acc-crud-${process.pid}`;

const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();
const wipe = () => { try { psql(`DELETE FROM petinos.accounts WHERE name LIKE '${TAG}%'`); } catch {} };

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const need = (html, ...subs) => {
  for (const s of subs) if (!html.includes(s)) throw new Error(`HTML 里没有「${s}」`);
};

/* 沙箱库不可达就别假装通过 */
try { psql('SELECT 1'); } catch (e) {
  console.log(`SKIP account-crud（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
wipe();
process.on('exit', wipe);

/* 074 之后 RLS 是 fail-closed：匿名请求一行都看不见，连"新建客户"也会因为没有
   租户上下文而落不了库。所以这里先登录，把会话 cookie 带进每个请求。
   没给 PETINOS_PW 时不中止，让断言自己报"看不到数据"。 */
let COOKIE = '';
if (process.env.PETINOS_PW) {
  const email = process.env.PETINOS_EMAIL || 'admin@example.com';
  const r = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: process.env.PETINOS_PW }),
  });
  const jar = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  COOKIE = jar.map(c => c.split(';')[0]).join('; ');
  console.log(`     [auth] ${r.status === 200 ? '已登录 ' + email : '登录失败 HTTP ' + r.status}`);
}

const call = async (method, path, body) => {
  const headers = { 'Content-Type': 'application/json' };
  if (COOKIE) headers.Cookie = COOKIE;
  const r = await fetch(BASE + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null;
  try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

/* ── 1. 接口 ──────────────────────────────────────────────────────────── */
const A = await call('POST', '/api/accounts', {
  name: `${TAG}-主档`, kind: 'customer', name_en: 'Yiwu Petjoy Trading Co., Ltd.',
  country_code: 'cn', country: '中国', province: '浙江省', city: '义乌',
  address: '浙江省义乌市北苑街道机场路 588 号', phone: '+86 579 8888 0000',
  email: 'sales@petjoy.example', website: 'https://petjoy.example',
  domain: 'PetJoy.Example', categories: '宠物玩具, 猫爬架', business_type: '贸易商', brand: 'PetJoy',
});
check('新建返回 201 且带回整行', () => {
  if (A.status !== 201) throw new Error(`HTTP ${A.status} ${JSON.stringify(A.body).slice(0, 120)}`);
  if (!A.body.id) throw new Error('没有 id');
});
const ID = A.body.id;
check('新建时国家码大写、域名小写', () => {
  if (A.body.country_code !== 'CN') throw new Error(`country_code=${A.body.country_code}`);
  if (A.body.domain !== 'petjoy.example') throw new Error(`domain=${A.body.domain}`);
});
check('品类逗号串被拆成数组', () => {
  const c = A.body.categories || [];
  if (c.length !== 2) throw new Error(`categories=${JSON.stringify(c)}`);
  if (c[0] !== '宠物玩具') throw new Error(`首项是 ${c[0]}`);
});
check('来源标记为 manual（与导入批次可区分）', () => {
  if (A.body.source !== 'manual') throw new Error(`source=${A.body.source}`);
});

const B = await call('PUT', `/api/accounts/${ID}`, { phone: '+86 579 9999 1111', city: '杭州' });
check('部分更新只改传了的字段', () => {
  if (B.status !== 200) throw new Error(`HTTP ${B.status}`);
  if (B.body.phone !== '+86 579 9999 1111') throw new Error('电话没改');
  if (B.body.city !== '杭州') throw new Error('城市没改');
  if (B.body.name !== `${TAG}-主档`) throw new Error('名称被清掉了');
  if (B.body.domain !== 'petjoy.example') throw new Error('域名被清掉了');
});

check('名称为空 → 400', () => {
  return call('POST', '/api/accounts', { name: '   ' }).then(r => {
    if (r.status !== 400) throw new Error(`HTTP ${r.status}`);
  });
});

const C = await call('POST', '/api/accounts', { name: `${TAG}-坏码`, country_code: 'DD' });
check('废止的国家码 DD → 400', () => {
  if (C.status !== 400) throw new Error(`HTTP ${C.status}（DD 不该被接受）`);
  if (!/ISO/.test(C.body.error || '')) throw new Error(`错误话术不对：${C.body.error}`);
});

/* 这一条是 accounts 表最实际的坑：唯一索引是 (tenant_id, domain) WHERE domain IS NOT NULL。
   如果空域名写成空串而不是 NULL，第二家没填域名的客户就会撞键。 */
const D1 = await call('POST', '/api/accounts', { name: `${TAG}-无域名甲` });
const D2 = await call('POST', '/api/accounts', { name: `${TAG}-无域名乙` });
check('两家都没填域名也不撞唯一键（空域名存 NULL）', () => {
  if (D1.status !== 201 || D2.status !== 201) throw new Error(`HTTP ${D1.status}/${D2.status}`);
  if (D1.body.domain !== null) throw new Error(`domain 应是 null，实际 ${JSON.stringify(D1.body.domain)}`);
});

const E = await call('PUT', `/api/accounts/${ID}`, {});
check('空 payload → 400，不是把整行清空', () => {
  if (E.status !== 400) throw new Error(`HTTP ${E.status}`);
});

const F = await call('PUT', '/api/accounts/acc-does-not-exist', { city: 'X' });
check('不存在的 id → 404', () => {
  if (F.status !== 404) throw new Error(`HTTP ${F.status}`);
});

const G = await call('POST', '/api/accounts', { name: `${TAG}-撞域名`, domain: 'petjoy.example' });
check('域名撞车 → 409 且话术可读', () => {
  if (G.status !== 409) throw new Error(`HTTP ${G.status}`);
  if (!/域名/.test(G.body.error || '')) throw new Error(`错误话术不对：${G.body.error}`);
});

/* ── 2. 界面（DOM stub 跑真 app.js） ─────────────────────────────────── */
const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  + '\nglobalThis.__S = S;\nglobalThis.__api = null;\n';

const madeEls = new Map();
function mkEl(sel = '') {
  const el = {
    __sel: sel, innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, hidden: false,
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

/* 记下真实请求：界面最怕的是"编辑"走成 POST（会多开一家客户）。 */
const seen = [];
const ctx = {
  document, console, window: null,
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
  fetch: (p, o) => {
    const url = String(p);
    seen.push({ url, method: (o && o.method) || 'GET', body: o && o.body });
    /* 前端代码在 vm 里跑，它发出的请求也要带会话 —— 否则 fail-closed 之后
       "保存成功"会变成静默 0 行写入，界面测试全绿而库没变。 */
    const opts = o ? { ...o } : {};
    if (COOKIE) opts.headers = { ...(opts.headers || {}), Cookie: COOKIE };
    return fetch(url.startsWith('http') ? url : BASE + url, opts);
  },
  AbortController,
};
ctx.window = ctx;
ctx.globalThis = ctx;

const sandbox = vm.createContext(ctx);
let bootErr = null;
try { vm.runInContext(SRC, sandbox, { filename: 'app.js' }); }
catch (e) { bootErr = e; }

check('app.js 能在 DOM stub 里加载，且新函数已暴露', () => {
  for (const f of ['accountModal', 'saveAccount', 'showEnterprises', 'openEnterprise']) {
    if (typeof sandbox[f] !== 'function') throw new Error(`${f} 不是函数（${typeof sandbox[f]}）`);
  }
});
if (bootErr) console.log(`     （启动期有报错：${bootErr.message}）`);

/* 2.1 新建弹窗 */
sandbox.accountModal({});
const modal = madeEls.get('#modal');
const newHtml = modal ? modal.innerHTML : '';
check('新建弹窗渲染出来（不是空白）', () => { if (!newHtml.includes('新建客户')) throw new Error('弹窗没有标题'); });
check('新建弹窗字段齐全', () => need(newHtml,
  'id="acc-name"', 'id="acc-kind"', 'id="acc-name-en"', 'id="acc-name-local"',
  'id="acc-cc"', 'id="acc-country"', 'id="acc-province"', 'id="acc-city"',
  'id="acc-address"', 'id="acc-phone"', 'id="acc-email"', 'id="acc-website"',
  'id="acc-domain"', 'id="acc-btype"', 'id="acc-brand"', 'id="acc-cats"', 'id="acc-desc"'));
check('新建弹窗有保存按钮，且没有 id（走 POST 而不是 PUT）', () => {
  need(newHtml, 'data-action="account-save"');
  const hid = /id="acc-id" value="([^"]*)"/.exec(newHtml);
  if (!hid) throw new Error('没有隐藏的 acc-id');
  if (hid[1] !== '') throw new Error(`新建时 acc-id 应是空，实际「${hid[1]}」`);
});

/* 2.2 编辑弹窗预填 */
const row = (await call('GET', `/api/accounts?q=${encodeURIComponent(TAG + '-主档')}`)).body;
const target = (row.items || []).find(x => x.id === ID);
sandbox.accountModal(target);
const editHtml = madeEls.get('#modal').innerHTML;
check('编辑弹窗标题是「编辑客户」', () => { if (!editHtml.includes('编辑客户')) throw new Error('标题没变'); });
check('编辑弹窗把已有值填进输入框', () => need(editHtml,
  `value="${ID}"`, `value="${target.name}"`, 'value="CN"', 'value="杭州"'));
check('编辑弹窗把品类数组还原成逗号串', () => need(editHtml, '宠物玩具, 猫爬架'));

/* 2.3 保存：编辑必须走 PUT，不能走 POST */
const setVal = (sel, v) => { const el = document.querySelector(sel); el.value = v; return el; };
/* stub 不解析 innerHTML，所以 hidden input 的 value 不会被浏览器那样"自动填好"，
   这里手动补上 —— 上面那条正则已经单独验过模板里确实写进了 id。 */
setVal('#acc-id', ID);
setVal('#acc-name', target.name);
setVal('#acc-kind', 'customer');
setVal('#acc-name-en', 'Yiwu Petjoy Trading Co., Ltd. (edited)');
'#acc-name-local #acc-cc #acc-country #acc-province #acc-address #acc-phone #acc-email #acc-website #acc-domain #acc-btype #acc-brand #acc-cats #acc-desc'
  .split(' ').forEach(s => setVal(s, ''));
setVal('#acc-city', '宁波');
seen.length = 0;
await sandbox.saveAccount();
const put = seen.find(x => x.method === 'PUT');
check('编辑保存走 PUT /api/accounts/<id>', () => {
  if (!put) throw new Error(`没发出 PUT，实际：${JSON.stringify(seen.map(x => x.method + ' ' + x.url))}`);
  if (!put.url.includes(ID)) throw new Error(`PUT 打到了 ${put.url}`);
});
check('编辑保存没有误发 POST（否则会多开一家客户）', () => {
  if (seen.some(x => x.method === 'POST' && /\/api\/accounts$/.test(x.url))) throw new Error('多发了 POST');
});
const after = (await call('GET', `/api/accounts/${ID}`)).body;
const acc = after.account || after;
check('编辑真的落库了', () => {
  if (acc.city !== '宁波') throw new Error(`city=${acc.city}`);
  if (!/edited/.test(acc.name_en || '')) throw new Error(`name_en=${acc.name_en}`);
});

/* 2.4 入口存在 */
sandbox.__S.entQ = TAG; sandbox.__S.entCountry = ''; sandbox.__S.entType = ''; sandbox.__S.entOffset = 0;
try { await sandbox.showEnterprises(); } catch (e) { throw new Error('showEnterprises 抛错：' + e.message); }
check('客户列表页头有「+ 新建客户」入口', () => need(viewEl.innerHTML, 'data-action="account-new"'));
try { await sandbox.openEnterprise(ID); } catch (e) { throw new Error('openEnterprise 抛错：' + e.message); }
check('客户档案页有「编辑档案」入口且带 id', () => need(viewEl.innerHTML, 'data-action="account-edit"', `data-id="${ID}"`));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
