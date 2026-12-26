/**
 * 登录页「用 xx 账号登录」入口的结构回归（静态，不需要浏览器）。
 *
 * 这一条对应一个真实缺陷：加第二个身份源（JustForPetStore）时，
 * 按钮的 **HTML 加对了、CSS 没跟上** —— app.css 里写的是
 *   .login-card #lg-sso { … border … }
 * 这是 **id** 选择器。新按钮的 id 是 `lg-sso-jfps`，不匹配，
 * 于是它退化成浏览器默认的蓝色下划线裸链接：
 *   · DOM 里按钮"存在" → 任何只查元素在不在的测试都是绿的
 *   · 点了也能走 → 任何只查跳转的测试也是绿的
 *   · 只有真截一张图，才看得出它根本不是按钮
 *
 * 所以把两条钉在源码层：
 *   1. 所有 `lg-sso*` 的入口必须带 `login-sso` 类（类才是样式的落点）
 *   2. app.css 里不许再用 `.login-card #lg-sso` 这种 id 选择器
 *      —— 只要有人再加第三个身份源，第 1 条就会红
 *
 * 自带反向自检：拿一段**故意写坏**的 html/css 喂给同一个判据，
 * 它必须能抓出来，否则这个测试只会报绿（exit 2 中止）。
 */
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const HTML = path.join(HERE, '..', 'public', 'index.html');
const CSS = path.join(HERE, '..', 'public', 'app.css');
if (!fs.existsSync(HTML) || !fs.existsSync(CSS)) {
  console.log('SKIP login-ui-static（找不到 index.html / app.css）');
  process.exit(77);
}

/* 剥掉注释：讲解里会原样引用坏写法，不剥就把说明当成违规。 */
function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 找出所有 id 以 lg-sso 开头、却没有 login-sso 类的入口。 */
function bareSsoAnchors(html) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = m[0];
    const idm = /\bid="(lg-sso[^"]*)"/.exec(tag);
    if (!idm) continue;
    const clsm = /\bclass="([^"]*)"/.exec(tag);
    const classes = clsm ? clsm[1].split(/\s+/).filter(Boolean) : [];
    if (!classes.includes('login-sso')) out.push(idm[1]);
  }
  return out;
}

/** 找出用 id 选择器给登录入口上样式的规则（这就是当初漏掉第二个按钮的写法）。 */
function idBasedSsoRules(css) {
  const clean = stripCssComments(css);
  const hits = [];
  for (const m of clean.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1].trim();
    if (/\.login-card\s+#lg-sso\b/.test(sel)) hits.push(sel.replace(/\s+/g, ' '));
  }
  return hits;
}

/* ── 反向自检：坏样本必须被判红，否则这个测试没有价值 ── */
const BAD_HTML = '<a class="btn" id="lg-sso-new" href="/x">x</a>';
const BAD_CSS = '.login-card #lg-sso-new{display:flex;border:1px solid}';
if (bareSsoAnchors(BAD_HTML).length === 0) {
  console.log('ABORT 自检失败：缺类的入口没被抓出来，这个测试只会报绿');
  process.exit(2);
}
if (idBasedSsoRules(BAD_CSS).length === 0) {
  console.log('ABORT 自检失败：id 选择器没被抓出来，这个测试只会报绿');
  process.exit(2);
}
/* 正样本也必须放行，否则判据宽到"什么都算违规"。 */
const OK_HTML = '<a class="btn login-sso" id="lg-sso-new" href="/x">x</a>';
const OK_CSS = '.login-card .login-sso{display:flex;border:1px solid}';
if (bareSsoAnchors(OK_HTML).length !== 0 || idBasedSsoRules(OK_CSS).length !== 0) {
  console.log('ABORT 自检失败：合规写法被误判成违规');
  process.exit(2);
}

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const html = fs.readFileSync(HTML, 'utf8');
const css = fs.readFileSync(CSS, 'utf8');

check('登录页每个 lg-sso* 入口都带 login-sso 类（样式才挂得上）', () => {
  const bare = bareSsoAnchors(html);
  if (bare.length) throw new Error(`这些入口缺 login-sso 类：${bare.join(', ')}`);
});

check('app.css 没有用 .login-card #lg-sso 这类 id 选择器', () => {
  const bad = idBasedSsoRules(css);
  if (bad.length) throw new Error(`发现 id 选择器：${bad.join(' | ')}`);
});

check('app.css 里存在 .login-card .login-sso 的按钮样式', () => {
  const clean = stripCssComments(css);
  if (!/\.login-card\s+\.login-sso\s*\{/.test(clean)) {
    throw new Error('找不到 .login-card .login-sso 规则 —— 入口会退化成裸链接');
  }
});

check('GPI / JFPS 外部身份源入口已彻底移除', () => {
  const sso = [...html.matchAll(/<a\b[^>]*\bid="(lg-sso[^"]*)"[^>]*>/g)].map(m => m[0]);
  if (sso.length) throw new Error(`仍有外部身份源入口：${sso.join(' | ')}`);
  if (/api\/auth\/sso\/start/.test(html)) throw new Error('index.html 仍指向已废弃的 /api/auth/sso/start');
  if (!/id="register-open"/.test(html)) throw new Error('缺少网站自注册入口 id="register-open"');
});

if (fail === 0) console.log('LOGIN UI STATIC OK');
process.exit(fail ? 1 : 0);
