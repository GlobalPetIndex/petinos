/**
 * 客户报价页的真浏览器验收（不进常规回归，需要本机有 Chrome）。
 *
 * prompt() 时代这条路根本没法自动测 —— 弹的是浏览器原生对话框，抓不到也点不了。
 * 现在全是页面内元素，可以把"客户点了什么、页面变成什么样"逐步断言。
 *
 * 用法：
 *   QUOTE_TOKEN=<分享 token> \
 *   PUPPETEER_CORE=/path/to/puppeteer-core/lib/puppeteer/puppeteer-core.js \
 *   node app/tests/manual/quote-ui-browser.mjs
 *
 * 前置：该 token 对应的报价处于可确认状态（没有既有确认记录、分享链接 active）。
 * 跑完会消耗掉这条链接的"确认"机会，所以请用专门造的夹具，别拿正在用的客户链接跑。
 */
import fs from 'node:fs';

const TOKEN = process.env.QUOTE_TOKEN || '';
const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
const CORE = process.env.PUPPETEER_CORE || '';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOT = process.env.SHOT_DIR || '/tmp';

if (!TOKEN) { console.log('SKIP 没给 QUOTE_TOKEN（这脚本要一条可确认的分享链接）'); process.exit(77); }
if (!CORE || !fs.existsSync(CORE)) { console.log('SKIP 没给 PUPPETEER_CORE（指向 puppeteer-core 入口文件）'); process.exit(77); }
if (!fs.existsSync(CHROME)) { console.log(`SKIP 找不到 Chrome：${CHROME}`); process.exit(77); }

const { default: puppeteer } = await import(CORE);
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
  defaultViewport: { width: 375, height: 812, deviceScaleFactor: 2 },   // iPhone SE，最窄的一档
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

await page.goto(`${BASE}/q/${TOKEN}`, { waitUntil: 'networkidle2' });
await page.waitForSelector('[data-act="accept"]');

/* A. 标记圆片：点「更新报价」→ 整单确认被禁用，并且页面上写清原因 */
await page.click('.mark[data-mark="requote"]');
await new Promise(r => setTimeout(r, 200));
const marked = await page.evaluate(() => {
  const btn = document.querySelector('#btn-accept');
  return {
    on: !!document.querySelector('.mark.on.requote'),
    disabled: btn.disabled,
    warn: (document.querySelector('.notice.warn') || {}).innerText || '',
    marksEnabled: !document.querySelector('#btn-marks').disabled,
  };
});
check('标记能点中', marked.on);
check('标了非「同意」就禁用整单确认', marked.disabled);
check('页面上写明为什么不能点（不只是 title）', /不是「同意」/.test(marked.warn) && /暂时不能点/.test(marked.warn));
check('逐行意见可以提交', marked.marksEnabled);
await page.screenshot({ path: `${SHOT}/quote-ui-marked.png`, fullPage: true });

/* B. 再点一次取消标记 → 整单确认恢复 */
await page.click('.mark[data-mark="requote"]');
await new Promise(r => setTimeout(r, 200));
check('再点一次取消标记，确认恢复可用', await page.evaluate(() => !document.querySelector('#btn-accept').disabled));

/* C. 点「确认接受」→ 页面内面板（不再弹 prompt） */
await page.click('[data-act="accept"]');
await page.waitForSelector('#sheet', { timeout: 5000 });
await new Promise(r => setTimeout(r, 250));
const sheetText = await page.$eval('#sheet', el => el.innerText);
check('出现页面内确认面板', /确认接受本报价/.test(sheetText));
check('面板里有 PO 号输入', !!(await page.$('#rc-po')));
await page.screenshot({ path: `${SHOT}/quote-ui-sheet.png` });

/* D. 填完提交 */
await page.type('#rc-name', 'UI 验收 · 张');
await page.type('#rc-po', 'PO-UI-9901');
await page.type('#rc-note', '请按 12/20 前出运');
await page.click('#sheet [data-act="sheet-submit"]');

await page.waitForFunction(() => !document.querySelector('#sheet'), { timeout: 8000 });
await new Promise(r => setTimeout(r, 600));
const body = await page.$eval('body', el => el.innerText);
check('提交后面板关闭', true);
check('页面变为「已确认」并回显 PO 号', /已确认接受/.test(body) && /PO-UI-9901/.test(body));

const done = await page.evaluate(() => {
  const b = document.querySelector('#btn-accept');
  return { disabled: b.disabled, label: b.textContent.trim(), marksLocked: [...document.querySelectorAll('.mark')].every(m => m.disabled) };
});
check('确认后按钮锁死并改文案', done.disabled && done.label === '已确认接受', `"${done.label}"`);
check('确认后逐行标记也锁住', done.marksLocked);
await page.screenshot({ path: `${SHOT}/quote-ui-done.png`, fullPage: true });

check('全程没有 JS 报错', errs.length === 0, errs.slice(0, 2).join(' | '));

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
