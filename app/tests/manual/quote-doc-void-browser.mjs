/**
 * 「单据作废」的真浏览器验收（不进常规回归，需要本机有 Chrome）。
 *
 * 静态断言只能证明"按钮的 data-action 写对了"，证不了"点了以后界面对不对"。
 * 这条路要的是三件事在屏幕上真的成立：
 *   1. 有效单据旁边有「作废」按钮；
 *   2. 点了弹的是页面内的弹窗（不是浏览器原生 prompt —— 原生对话框抓不到也点不了，
 *      这轮所有交互都在页面里，就是为了能被自动化验到）；
 *   3. 作废之后那一格变成划掉的灰 pill + 原因，「作废」按钮消失。
 *
 * 用法：
 *   PETINOS_PW='...' PUPPETEER_CORE=/path/to/puppeteer-core.js \
 *   node app/tests/manual/quote-doc-void-browser.mjs
 *
 * 跑完会把自己造的那张 PI 删掉、并把报价状态放回去。
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
const PW = process.env.PETINOS_PW || '';
const EMAIL = process.env.PETINOS_EMAIL || 'scott@example.com';
const CORE = process.env.PUPPETEER_CORE || '/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOT = process.env.SHOT_DIR || '/tmp';

if (!PW) { console.log('SKIP 没给 PETINOS_PW'); process.exit(77); }
if (!fs.existsSync(CORE)) { console.log(`SKIP 找不到 puppeteer-core：${CORE}`); process.exit(77); }
if (!fs.existsSync(CHROME)) { console.log(`SKIP 找不到 Chrome：${CHROME}`); process.exit(77); }

const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();

/* 找一张有产品行、状态在可开单区间内的报价 */
const Q = psql(`SELECT q.id FROM petin_core.quotes q
                  JOIN petin_core.quote_lines l ON l.quote_id = q.id
                 WHERE q.tenant_id='tenant-demo'
                 GROUP BY q.id ORDER BY q.id LIMIT 1`);
if (!Q) { console.log('SKIP 沙箱里没有带产品行的报价'); process.exit(77); }
const qBefore = psql(`SELECT status FROM petin_core.quotes WHERE id='${Q}'`);
psql(`DELETE FROM petinos.quote_documents WHERE doc_no LIKE 'VOID-B-%'`);

/* 登录拿 cookie */
const lr = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PW }),
});
if (lr.status !== 200) { console.log(`SKIP 登录失败（${lr.status}）：先确认 PETINOS_PW`); process.exit(77); }
const rawCookie = (lr.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ');
if (!rawCookie) { console.log('SKIP 登录没拿到 cookie'); process.exit(77); }

/* 造一张 PI 供作废 */
const mk = await fetch(`${BASE}/api/quotes/${encodeURIComponent(Q)}/documents`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: rawCookie },
  body: JSON.stringify({ doc_type: 'PI', doc_no: 'VOID-B-PI-1' }),
});
if (mk.status !== 201) { console.log(`SKIP 造 PI 失败（${mk.status}）：${(await mk.text()).slice(0, 200)}`); process.exit(77); }

const cleanup = () => {
  try {
    psql(`DELETE FROM petinos.quote_documents WHERE doc_no LIKE 'VOID-B-%'`);
    /* 事件必须跟着单据一起清：只删行不删事件，就是这个功能要根治的那种不一致
       （时间线上留下"发过一张不存在的单"）。第一版漏了这句，沙箱里攒了 6 条孤立事件。 */
    psql(`DELETE FROM petinos.events WHERE payload->>'doc_no' LIKE 'VOID-B-%'`);
    psql(`UPDATE petin_core.quotes SET status='${qBefore.replace(/'/g, "''")}' WHERE id='${Q}'`);
  } catch {}
};

const { default: puppeteer } = await import(CORE);
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
  defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

let pass = 0, fail = 0;
const check = (name, c, extra = '') => {
  console.log(`${c ? 'OK  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`);
  c ? pass++ : fail++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  await page.setCookie(...rawCookie.split('; ').map(kv => {
    const i = kv.indexOf('=');
    return { name: kv.slice(0, i), value: kv.slice(i + 1), domain: new URL(BASE).hostname, path: '/' };
  }));
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  check('登录态被页面接受（没被踢回登录页）', !/登录|login/i.test(await page.title()) && await page.evaluate(() => !!document.querySelector('#view')));

  /* 打开这张报价详情 */
  await page.evaluate(id => window.openQuote(id), Q);
  await page.waitForFunction(() => document.querySelectorAll('[data-action="quote-doc-void"]').length > 0, { timeout: 15000 });

  const before = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('[data-action="quote-doc-void"]')];
    const btn = btns.find(b => b.dataset.no === 'VOID-B-PI-1');
    if (!btn) return null;
    return { label: btn.textContent.trim(), type: btn.dataset.type, id: btn.dataset.id };
  });
  check('有效单据旁边出现「作废」按钮', before && before.label === '作废', JSON.stringify(before));
  check('按钮带上单据类型（弹窗标题要用）', before && before.type === 'PI', JSON.stringify(before));

  /* 点开弹窗 */
  await page.evaluate(() => [...document.querySelectorAll('[data-action="quote-doc-void"]')]
    .find(b => b.dataset.no === 'VOID-B-PI-1').click());
  await page.waitForSelector('#qv-reason', { timeout: 5000 });
  const modal = await page.evaluate(() => ({
    head: (document.querySelector('#modal .modal-head h2') || {}).textContent || '',
    hasTextarea: !!document.querySelector('#qv-reason'),
    hasSave: !!document.querySelector('[data-action="quote-doc-void-save"]'),
    backHidden: document.querySelector('#modal-back').hidden,
  }));
  check('点「作废」弹出页面内弹窗（不是原生 prompt）', modal.hasTextarea && modal.hasSave && !modal.backHidden, JSON.stringify(modal));
  check('弹窗标题写清是哪张单', /VOID-B-PI-1/.test(modal.head), modal.head);
  await page.screenshot({ path: `${SHOT}/void-1-modal.png` });

  /* 空原因必须先被拦住 */
  await page.evaluate(() => document.querySelector('[data-action="quote-doc-void-save"]').click());
  await sleep(400);
  const blocked = await page.evaluate(() => ({
    stillOpen: !document.querySelector('#modal-back').hidden,
    toast: (document.querySelector('#toast') || {}).textContent || '',
  }));
  check('不写原因点确认 → 弹窗不关、给出提示', blocked.stillOpen && /原因/.test(blocked.toast), JSON.stringify(blocked));

  /* 填原因并确认 */
  await page.type('#qv-reason', '发错号了，客户还没收到');
  await page.evaluate(() => document.querySelector('[data-action="quote-doc-void-save"]').click());
  await page.waitForFunction(() => document.querySelector('#modal-back').hidden, { timeout: 10000 });
  await sleep(1200);

  const after = await page.evaluate(() => {
    /* 必须精确抓 span.pill：外层包裹 span 的 textContent 也含单号，
       抓到它就会得到"没有删除线"的假失败（第一版就是这么错的）。 */
    const pill = [...document.querySelectorAll('#view span.pill')]
      .find(p => /VOID-B-PI-1/.test(p.textContent || ''));
    if (!pill) return null;
    const box = pill.closest('span[title]') || pill.parentElement;
    return {
      struck: /line-through/.test(getComputedStyle(pill).textDecorationLine || ''),
      pillText: pill.textContent.trim(),
      boxText: (box.textContent || '').replace(/\s+/g, ' ').trim(),
      tip: box.getAttribute('title') || '',
      voidBtns: [...document.querySelectorAll('[data-action="quote-doc-void"]')].map(b => b.dataset.no),
    };
  });
  check('作废后那张单变成划掉的 pill', after && after.pillText.includes('VOID-B-PI-1'), JSON.stringify(after));
  check('作废后 pill 有删除线（一眼看出"这张不算数"）', after && after.struck, JSON.stringify(after));
  check('作废后在页面上能看到原因', after && /发错号了/.test(after.boxText), after && after.boxText);
  check('悬停提示里带作废人与时间', after && /作废人/.test(after.tip) && /作废原因/.test(after.tip), after && after.tip);
  check('那张单的「作废」按钮已经消失（不能重复点）', after && !after.voidBtns.includes('VOID-B-PI-1'),
    after && JSON.stringify(after.voidBtns));
  await page.screenshot({ path: `${SHOT}/void-2-after.png` });

  /* 流程卡片里要说明"有作废件" */
  const flowNote = await page.evaluate(() => {
    const t = document.body.innerText || '';
    const m = t.match(/本单有 \d+ 张单据已作废[^\n]*/);
    return m ? m[0] : '';
  });
  console.log(`     （流程卡片上的作废提示：${flowNote || '这张报价详情页不渲染 flow warnings，跳过）'}`);

  check('页面没有 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check(`未捕获异常：${e.message}`, false);
} finally {
  await browser.close();
  cleanup();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
