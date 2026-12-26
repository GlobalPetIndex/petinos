/**
 * 客户报价页（quote.html）的结构回归。
 *
 * 为什么要有这一层：这一页的行为验证需要真浏览器（见 tests/manual/quote-ui-browser.mjs），
 * 而真浏览器跑不进常规回归。于是把"曾经真出过问题、且用源码就能判定"的点钉在这里 ——
 * 每一条都对应一次线上或截图里抓到的真实缺陷，不是为了凑数：
 *
 *   1. 用 window.prompt() 收 PO 号 —— iOS Safari 会吞掉连续的 prompt，
 *      Android WebView 干脆不弹，客户点了「确认接受」什么都没发生。
 *   2. 标记圆片塞在「产品」单元格里 —— 手机下那一列只有 ~112px，
 *      四个中文字正好顶满边框，产品名稍长还断行。
 *   3. 点了标记之后，"为什么不能整单确认"的提示不出现在页面上 ——
 *      提示只写在 render() 里，而点标记只走 syncMarkBar()，于是客户看到的是
 *      一个灰掉、又不知道为什么灰的按钮。
 *   4. 客户确认完，"确认接受"按钮仍然可点 —— 再点只会撞 409 already used。
 *   5. 数量输入框被全局 input[type=text]{width:100%} 抢走宽度，
 *      加减号被推到两端、数字被裁掉一位。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const FILE = path.join(HERE, '..', 'public', 'quote.html');
if (!fs.existsSync(FILE)) { console.log('SKIP quote-ui-static（找不到 quote.html）'); process.exit(77); }
const html = fs.readFileSync(FILE, 'utf8');

/* 只看脚本与样式本身，别把 HTML 里的注释文字当成代码判据 */
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const mobileCss = (css.match(/@media\s*\(max-width:760px\)\s*\{([\s\S]*?)\n\}/) || [, ''])[1];
/* 注释里会大段引用"原来用的是 window.prompt()"，不剥掉就会把讲解当成违规。
   判据只认会执行的代码。 */
const scriptsNoComment = scripts
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };
const has = (s, sub, m) => ok(s.includes(sub), m || `缺少 ${sub}`);

/* 0. 内联脚本本身要能解析 —— 语法错的页面在这里就该红，而不是等客户打不开 */
check('内联脚本可以解析（node --check）', () => {
  const tmp = path.join('/tmp', `quote-inline-${process.pid}.js`);
  fs.writeFileSync(tmp, scripts);
  try { execFileSync('node', ['--check', tmp], { stdio: 'pipe' }); }
  finally { try { fs.unlinkSync(tmp); } catch {} }
});

/* 1. 不再用浏览器原生弹窗收集信息 */
check('不再用 window.prompt / confirm / alert 跟客户交互', () => {
  ok(!/\bwindow\.prompt\s*\(/.test(scriptsNoComment), '还有 window.prompt(');
  ok(!/(^|[^.\w])prompt\s*\(/.test(scriptsNoComment), '还有裸 prompt(');
  ok(!/\bwindow\.confirm\s*\(/.test(scriptsNoComment), '还有 window.confirm(');
});

/* 2. 确认面板的必备件 */
check('确认面板：遮罩 + PO 输入 + 提交 + 关闭 + Esc 都要在', () => {
  ok(/\.id\s*=\s*'sheet'/.test(scripts), '没有生成 #sheet 遮罩');
  ok(/className\s*=\s*'sheet'/.test(scripts), '没有 .sheet 样式类');
  has(scripts, 'rc-po', '没有 PO 号输入框');
  has(scripts, 'sheet-submit', '没有提交按钮');
  has(scripts, 'function closeSheet', '没有 closeSheet()');
  ok(/Escape[\s\S]{0,60}closeSheet/.test(scripts), 'Esc 没有绑定关闭');
  has(scripts, 'sheet-close', '没有取消按钮');
});
check('面板在手机上贴底、桌面居中（不会顶到屏幕外）', () => {
  has(css, 'env(safe-area-inset-bottom', '没处理 iPhone 底部安全区');
  ok(/@media\s*\(min-width:640px\)[\s\S]{0,120}sheet/.test(css), '没有桌面端居中规则');
});

/* 3. 标记圆片横跨整行，而不是挤在产品列里 */
check('逐行标记独占一整行（colspan），不再塞进产品单元格', () => {
  has(scripts, 'class="marks-row"', '没有 marks-row');
  has(scripts, 'colspan="5"', '标记行没有跨列');
  const pnameCell = scripts.match(/<td><div class="pname">[\s\S]{0,220}?<\/td>/);
  ok(pnameCell, '没找到产品单元格');
  ok(!pnameCell[0].includes('markChips'), '产品单元格里还在渲染 markChips');
});
check('标记行不出现双分隔线', () => {
  has(css, 'tr[data-sku] td{border-bottom:0}', '商品行的底线没去掉');
  has(css, '.marks-row td{border-bottom:1px solid var(--line2)', '标记行没有自己的底线');
});

/* 4. 点标记后提示条会跟着刷新（否则按钮灰得没理由） */
check('标完一行会同时刷新「为什么不能整单确认」的提示', () => {
  has(scripts, 'function acceptWarnHtml', '没有 acceptWarnHtml()');
  const sync = scripts.match(/function syncMarkBar\(\)[\s\S]*?\n\}/);
  ok(sync, '没找到 syncMarkBar');
  ok(sync[0].includes('accept-warn'), 'syncMarkBar 没有刷新 #accept-warn');
  ok(sync[0].includes('acceptWarnHtml'), 'syncMarkBar 没有重新计算提示内容');
});
check('提示条在页面里有一个稳定挂载点', () => {
  has(scripts, 'id="accept-warn"', '没有 #accept-warn 容器');
});

/* 5. 已确认后按钮锁死，文案也换掉 */
check('客户已确认后「确认接受」按钮锁死并改文案', () => {
  has(scripts, 'const alreadyAccepted', '没有 alreadyAccepted()');
  ok(/alreadyAccepted\(\)[\s\S]{0,80}已确认接受/.test(scripts), '按钮没有切成「已确认接受」');
  ok(/if\s*\(alreadyAccepted\(\)\)\s*return/.test(scripts), '点击入口没有兜底拦截');
});

/* 6. 数量输入框宽度不被全局规则抢走 */
check('数量输入框用 flex-basis 顶住全局 input{width:100%}', () => {
  ok(/\.qty input\{flex:0 0 62px/.test(css), ' .qty input 没有 flex:0 0 62px');
});

/* 7. 手机上不再靠 2×2 硬塞 */
check('移动端标记不再用 2×2 网格硬塞', () => {
  ok(!/\.marks\{display:grid/.test(mobileCss), '移动端还在把 .marks 改成 grid');
});
check('移动端每行商品改成卡片式两行布局', () => {
  has(mobileCss, 'grid-template-columns:minmax(0,1fr) 96px', '没有固定第二列（各行会错位）');
  has(mobileCss, 'grid-area:2/1', '数量控件没有排到第二行');
  has(mobileCss, 'thead{display:none}', '手机上没有隐藏表头');
});

/* 8. 客户页不能把内部状态枚举直接显示出来 */
check('每个报价状态都有中文文案（客户页不出现 po_confirmed 这种内部枚举）', () => {
  const map = scripts.match(/function statusText\(s\)\s*\{[\s\S]*?\n\}/);
  ok(map, '没找到 statusText()');
  const need = ['draft', 'revising', 'pending_approval', 'approved', 'sent', 'feedback',
                'accepted', 'rejected', 'po_confirmed', 'production', 'in_production',
                'shipped', 'completed', 'closed', 'cancelled'];
  const missing = need.filter(s => !new RegExp(`\\b${s}\\s*:`).test(map[0]));
  ok(!missing.length, `缺少中文文案：${missing.join(', ')}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
