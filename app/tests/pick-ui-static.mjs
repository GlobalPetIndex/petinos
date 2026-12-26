/**
 * 选品界面的结构回归（静态，不需要浏览器）。
 *
 * 对应的真实缺陷：报价单「新建报价 · 选品」和「再次选品」两个界面，
 * 商品只有一行文字（`SKU · 名称`），没有缩略图。727 个 SKU 里同系列
 * 不同尺寸的猫爬架名字几乎一样 —— 只能靠读标题选，选错就是一张错的
 * 报价单。第一版把这个坑说出来时，界面上连图的位置都没有。
 *
 * 这个缺陷的性质和 login-ui-static 里那条一样：**功能全对**。
 * 勾选能选、加入能加、价格能算 —— 任何只查"能不能选到商品"的测试
 * 都是绿的。肉眼才看得出"这里本该有张图"。
 *
 * 所以把判据钉在源码层：
 *   1. 选品区不许再退回原生 `<select id="n-product" multiple>`
 *   2. 选品卡片渲染函数里必须有 `<img` 与 `pick-th`
 *   3. app.css 必须有 `.pick-th` 与 `.pick-th img` 两条规则
 *      （只有 img 没有尺寸规则 → 图片按原图大小撑破卡片，比没图更糟）
 *   4. 「再次选品」的表格必须有缩略图单元格
 *
 * 自带反向自检：拿故意写坏的样本喂同一个判据，抓不到就 exit 2。
 */
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const APP = path.join(HERE, '..', 'public', 'app.js');
const CSS = path.join(HERE, '..', 'public', 'app.css');
if (!fs.existsSync(APP) || !fs.existsSync(CSS)) {
  console.log('SKIP pick-ui-static（找不到 app.js / app.css）');
  process.exit(77);
}

/* 剥注释：上面的讲解会原样引用坏写法（`<select multiple>`），
   不剥就把说明本身当成违规。这是本项目踩过多次的坑。
   三处都要剥：块注释、行注释，**以及模板字符串里的 HTML 注释** ——
   选品区那段说明就写在 `innerHTML` 的模板串里，只剥前两种会自己咬自己。 */
const stripJs = (s) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

const js = stripJs(fs.readFileSync(APP, 'utf8'));
const css = stripCss(fs.readFileSync(CSS, 'utf8'));

const problems = [];

/* ── 判据 1：不许退回原生多选下拉 ─────────────────────────────────────── */
function nativeMultiSelects(src) {
  return [...src.matchAll(/<select[^>]*\bmultiple\b[^>]*>/gi)].map((m) => m[0]);
}

/* ── 判据 2：卡片渲染函数里要有图 ─────────────────────────────────────── */
function pickCardSource(src) {
  const start = src.indexOf('function pickCardHtml');
  if (start < 0) return '';
  /* 到下一个顶层 function 为止，够用且不依赖花括号配对。 */
  const rest = src.slice(start + 10);
  const next = rest.search(/\n(?:async )?function /);
  return next < 0 ? rest : rest.slice(0, next);
}

/* ── 判据 3：CSS 两条规则都要在 ───────────────────────────────────────── */
function hasCssRule(src, selector) {
  return new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{').test(src);
}

/* ── 判据 4：再次选品的表格有缩略图单元格 ─────────────────────────────── */
function rePickTableHasThumb(src) {
  const start = src.indexOf('qa-table');
  if (start < 0) return false;
  const end = src.indexOf('quote-add-product-save', start);
  const block = src.slice(start, end < 0 ? start + 4000 : end);
  return block.includes('pick-th');
}

function inspect({ jsSrc, cssSrc }) {
  const bad = [];
  const native = nativeMultiSelects(jsSrc);
  if (native.length) bad.push(`选品区还在用原生多选下拉：${native[0].slice(0, 60)}`);

  const card = pickCardSource(jsSrc);
  if (!card) bad.push('找不到 pickCardHtml()，选品卡片渲染函数不存在');
  else {
    if (!card.includes('pick-th')) bad.push('pickCardHtml() 里没有 pick-th 容器');
    if (!/<img\b/i.test(card)) bad.push('pickCardHtml() 里没有 <img>，商品图没渲染');
  }

  if (!hasCssRule(cssSrc, '.pick-th')) bad.push('app.css 缺 .pick-th 规则（容器没有尺寸）');
  if (!hasCssRule(cssSrc, '.pick-th img')) bad.push('app.css 缺 .pick-th img 规则（图片会撑破卡片）');

  if (!rePickTableHasThumb(jsSrc)) bad.push('「再次选品」表格里没有缩略图单元格');
  return bad;
}

const found = inspect({ jsSrc: js, cssSrc: css });
problems.push(...found);

/* ── 反向自检：坏样本必须被抓出来，合规样本必须干净 ───────────────────── */
const BAD_JS = `
function pickCardHtml(x) { return '<option value="1">A</option>'; }
$('#modal').innerHTML = '<select id="n-product" multiple size="6"></select>';
var qa = '<table class="table qa-table"><tbody></tbody></table>';
`;
const BAD_CSS = `\n.pick-th { width: 42px }\n`;
const GOOD_JS = `
function pickCardHtml(x) { return '<label class="pick-card"><span class="pick-th"><img src="a.png" alt=""></span></label>'; }
var qa = '<table class="table qa-table"><tbody><tr><td><span class="pick-th"></span></td></tr></tbody></table>';
`;
const GOOD_CSS = `\n.pick-th { width: 42px }\n.pick-th img { width: 100% }\n`;

const badCaught = inspect({ jsSrc: BAD_JS, cssSrc: BAD_CSS });
const goodClean = inspect({ jsSrc: GOOD_JS, cssSrc: GOOD_CSS });

if (badCaught.length < 4) {
  console.log(`✗ 自检失败：坏样本只抓到 ${badCaught.length} 条（应 ≥4）—— 这个测试抓不住回归，不能报绿`);
  console.log(`  抓到：${badCaught.join(' | ') || '（空）'}`);
  process.exit(2);
}
if (goodClean.length) {
  console.log(`✗ 自检失败：合规样本被误判 ${goodClean.length} 条 —— 判据太紧，会长期误报`);
  console.log(`  误判：${goodClean.join(' | ')}`);
  process.exit(2);
}

if (problems.length) {
  console.log(`✗ 选品界面缺图，共 ${problems.length} 条：`);
  for (const p of problems) console.log(`  · ${p}`);
  process.exit(1);
}

console.log('PICK UI OK（选品卡片带缩略图；无原生多选下拉；再次选品有图）');
