/**
 * 工作台中英切换的结构回归（静态，不需要浏览器）。
 *
 * 这条守的是三个"看起来没问题、用起来才发现"的坑：
 *
 *  1. **脚本顺序**。i18n.js 依赖 i18n-dict.js 先定义 window.PETINOS_I18N_EN；
 *     反过来加载时字典是空对象，运行时一条都翻不出来，而且**不报错** ——
 *     所有文案原样中文，看起来像"功能没做"。
 *  2. **两个语言开关打架**。登录页有自己的 login-i18n（存
 *     petinos.login.lang），工作台有 petinos.lang。如果工作台的运行时去翻译
 *     登录卡片，就会出现"登录页开关写着中文、页面显示英文"。
 *  3. **切不回中文**。运行时是就地改 textNode，不记原文就永远还原不了。
 *
 * 自带反向自检：拿故意写坏的样本喂同一组判据，抓不到就 exit 2。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PUB = path.join(HERE, '..', 'public');
const HTML = path.join(PUB, 'index.html');
const CSS = path.join(PUB, 'app.css');
const RT = path.join(PUB, 'i18n.js');
const DICT = path.join(PUB, 'i18n-dict.js');

for (const f of [HTML, CSS, RT, DICT]) {
  if (!fs.existsSync(f)) {
    console.log(`SKIP i18n-ui（缺少 ${path.basename(f)}）`);
    process.exit(77);
  }
}

const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ');
const stripJsComments = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ').replace(/<!--[\s\S]*?-->/g, ' ');

const html = stripHtmlComments(fs.readFileSync(HTML, 'utf8'));
const css = fs.readFileSync(CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
const rt = stripJsComments(fs.readFileSync(RT, 'utf8'));

/** 判据：脚本顺序、开关存在、CSS 规则、运行时纪律。 */
function inspect({ htmlSrc, cssSrc, rtSrc }) {
  const bad = [];

  const iDict = htmlSrc.indexOf('src="/i18n-dict.js"');
  const iRt = htmlSrc.indexOf('src="/i18n.js"');
  const iApp = htmlSrc.indexOf('src="/app.js"');
  if (iDict < 0) bad.push('index.html 没有加载 /i18n-dict.js');
  if (iRt < 0) bad.push('index.html 没有加载 /i18n.js');
  if (iDict >= 0 && iRt >= 0 && iDict > iRt) bad.push('脚本顺序错：i18n.js 在 i18n-dict.js 之前（字典会是空的）');
  if (iRt >= 0 && iApp >= 0 && iRt > iApp) bad.push('脚本顺序错：i18n.js 在 app.js 之后（首屏已渲染完才挂载）');

  if (!/id="lang-switch"/.test(htmlSrc)) bad.push('index.html 缺 #lang-switch（工作台里没有语言开关）');
  for (const l of ['zh', 'en']) {
    if (!new RegExp(`data-set-lang="${l}"`).test(htmlSrc)) bad.push(`语言开关缺 ${l} 按钮`);
  }

  if (!/\.lang-switch\s*\{/.test(cssSrc)) bad.push('app.css 缺 .lang-switch 规则');
  if (!/\.lang-switch\s+button\.on\s*\{/.test(cssSrc)) bad.push('app.css 缺 .lang-switch button.on（选中态不可见）');

  /* 运行时纪律 */
  if (!/#login-screen/.test(rtSrc)) bad.push('运行时没有排除 #login-screen（会和登录页 i18n 抢同一个 DOM）');
  if (!/WeakMap/.test(rtSrc)) bad.push('运行时没有用 WeakMap 记原文（切不回中文）');
  if (/\bsetAttribute\(\s*['"]value['"]/.test(rtSrc)) bad.push('运行时在改 input 的 value（那是用户数据，不能翻）');
  if (!/MutationObserver/.test(rtSrc)) bad.push('运行时没有观察器（重渲染后的文案不会跟着翻）');
  if (!/petinos\.lang/.test(rtSrc)) bad.push('运行时的存储键不是 petinos.lang（会和登录页互相覆盖）');
  return bad;
}

const problems = inspect({ htmlSrc: html, cssSrc: css, rtSrc: rt });

/** 判据：模式表每个元素都必须是 [正则, 字符串或函数]。
 *
 *  这条守的是一个真踩过的坑：数组最后一项漏了尾逗号，后面接着写新规则时
 *  JS 会把它解析成**下标访问**，而不是新数组元素 —— 语法检查照样通过，
 *  模式表里却多出一个 undefined 空洞，运行到那条就 TypeError，
 *  整个翻译全崩。`node --check` 抓不到，只有逐个查元素类型能抓到。
 *
 *  跨 realm 不能用 instanceof RegExp（vm 里造的正则在外面不是同一个构造函数），
 *  改用 Object.prototype.toString。
 */
function inspectPat(pat) {
  const bad = [];
  if (!Array.isArray(pat)) return ['模式表不是一个数组'];
  if (pat.length < 60) bad.push(`模式表只有 ${pat.length} 条，明显不完整`);
  /* 必须用下标 for，不能用 forEach：漏逗号造成的空洞是**稀疏数组**，
     forEach 会直接跳过它 —— 那正是这条判据要抓的东西。 */
  for (let i = 0; i < pat.length; i++) {
    const e = pat[i];
    if (!Array.isArray(e)) bad.push(`#${i} 不是 [正则, 译文] 二元组（实际 ${typeof e}）`);
    else if (Object.prototype.toString.call(e[0]) !== '[object RegExp]') bad.push(`#${i} 第一项不是正则`);
    else if (!(typeof e[1] === 'string' || typeof e[1] === 'function')) bad.push(`#${i} 第二项既不是字符串也不是函数`);
  }
  return bad;
}

/* ── 字典完整性 ───────────────────────────────────────────────────────── */
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(DICT, 'utf8'), sandbox, { filename: 'i18n-dict.js' });
const dict = sandbox.window.PETINOS_I18N_EN || {};
const keys = Object.keys(dict);
const CJK = /[\u4e00-\u9fff]/;

if (keys.length < 500) problems.push(`字典只有 ${keys.length} 条，明显不完整（可翻叶子约 762 条）`);
const noCjk = keys.filter((k) => !CJK.test(k));
if (noCjk.length) problems.push(`字典有 ${noCjk.length} 个键不含中文（不可能是界面原文）：${noCjk.slice(0, 5).join('、')}`);
const badVal = keys.filter((k) => !String(dict[k]).trim());
if (badVal.length) problems.push(`字典有 ${badVal.length} 条空译文：${badVal.slice(0, 5).join('、')}`);

const src = fs.readFileSync(DICT, 'utf8');
const seen = new Map();
for (const m of src.matchAll(/^\s*'((?:[^'\\]|\\.)*)'\s*:/gm)) {
  seen.set(m[1], (seen.get(m[1]) || 0) + 1);
}
const dup = [...seen.entries()].filter(([, n]) => n > 1);
if (dup.length) problems.push(`字典有 ${dup.length} 个重复键（后者会静默覆盖前者）：${dup.slice(0, 3).map(([k]) => k).join('、')}`);

/* ── 模式表完整性 ─────────────────────────────────────────────────────── */
const pat = sandbox.window.PETINOS_I18N_PAT || [];
for (const p of inspectPat(pat)) problems.push(p);

/* ── 反向自检 ─────────────────────────────────────────────────────────── */
const BAD = {
  htmlSrc: '<div id="langs"></div><script src="/app.js"></script><script src="/i18n.js"></script>',
  cssSrc: '.badge{color:red}',
  rtSrc: 'function t(){ return 1 } setAttribute("value", x)'
};
const badCaught = inspect(BAD);
if (badCaught.length < 6) {
  console.log(`✗ 自检失败：坏样本只抓到 ${badCaught.length} 条（应 ≥6）—— 判据抓不住回归，不能报绿`);
  console.log(`  抓到：${badCaught.join(' | ') || '（空）'}`);
  process.exit(2);
}

const GOOD = {
  htmlSrc:
    '<div class="lang-switch" id="lang-switch"><button data-set-lang="zh">中文</button><button data-set-lang="en">EN</button></div>' +
    '<script src="/i18n-dict.js"></script><script src="/i18n.js"></script><script src="/app.js"></script>',
  cssSrc: '.lang-switch{display:flex}.lang-switch button.on{background:#163d2a}',
  rtSrc: 'var o=new WeakMap();var m=new MutationObserver(f);#login-screen;localStorage.getItem("petinos.lang")'
};
const goodProblems = inspect(GOOD);
if (goodProblems.length) {
  console.log(`✗ 自检失败：合规样本被误判 ${goodProblems.length} 条 —— 判据太紧，会长期误报`);
  console.log(`  误判：${goodProblems.join(' | ')}`);
  process.exit(2);
}

/* 模式表判据也要自检：造一个"漏尾逗号"之后的形态（undefined 空洞）+ 一条合规表。 */
const patBad = new Array(70);
patBad[0] = [/^x$/, 'y'];
patBad[69] = [/^z$/, function () { return 'w'; }];
const patBadCaught = inspectPat(patBad);
if (patBadCaught.length < 2) {
  console.log(`✗ 自检失败：带空洞的模式表只抓到 ${patBadCaught.length} 条 —— 判据抓不住漏逗号`);
  process.exit(2);
}
if (inspectPat(Array.from({ length: 70 }, () => [/^x$/, 'y'])).length) {
  console.log('✗ 自检失败：合规模式表被误判 —— 判据太紧');
  process.exit(2);
}

if (problems.length) {
  console.log(`✗ 中英切换有 ${problems.length} 条问题：`);
  for (const p of problems) console.log(`  · ${p}`);
  process.exit(1);
}

console.log(`I18N UI OK（开关接线、脚本顺序、字典 ${keys.length} 条、模式 ${pat.length} 条、运行时纪律 6 项）`);
