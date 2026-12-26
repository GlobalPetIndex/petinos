/**
 * 英文模式「零中文泄漏」的端到端回归。
 *
 * 为什么单独立一套、而不是塞进 i18n-ui：
 *   i18n-ui 是纯静态检查（读 HTML/CSS/JS 源码），不需要浏览器、几百毫秒跑完；
 *   这一套要真起 chromium、真登录、真点 28 个导航页和 20 个弹窗，两分钟。
 *   混在一起的结果是有人嫌慢，把整套摘掉 —— 摘掉之后英文界面里还剩多少中文
 *   就再也没人知道了。
 *
 * 判据（全部量「结果」，不量「我做了哪些改动」）：
 *   1. 中文基线必须**有**中文（视图 ≥900 条、弹窗 ≥150 条、弹窗打开 ≥15 次）
 *      —— 少了说明选择器或渲染变了，此时"英文 0 条残留"毫无意义
 *   2. 英文模式必须**没有**中文（视图 0 条、弹窗 0 条）
 *   3. scripts/i18n-verify.mjs 的字典对齐检查通过
 *
 * 自带反向自检：喂一份故意带残留的样本，判据抓不到就 exit 2。
 *
 * 退出码：0 通过 / 1 有残留 / 2 自检坏 / 77 前提不满足（没浏览器、没口令、服务没起）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadChromium } from '../../scripts/_pw.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const SCRIPTS = path.join(HERE, '..', '..', 'scripts');
const BASE = (process.env.PETINOS_BASE || process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');

/* 覆盖下限。不是"大概这么多"，而是**这条检查能不能证明任何事**的门槛：
   下限调低到 0 就等于没有检查，调太高又会因为少一个视图就一直红。
   实测基线（2026-10，28 视图 / 20 弹窗）：视图 1019、弹窗 238。 */
const FLOOR = { viewZh: 900, modalZh: 150, modals: 15 };

function skip(msg) {
  console.log(`SKIP i18n-leak（${msg}）`);
  process.exit(77);
}

/* ── 前提 1：浏览器驱动 ─────────────────────────────────────────── */
try {
  loadChromium();
} catch (e) {
  skip(e.code === 'PW_MISSING' ? '找不到 chromium 驱动，设 PETINOS_PW_CORE 后重试' : e.message);
}

/* ── 前提 2：口令 ──────────────────────────────────────────────── */
if (!process.env.PETINOS_PW) skip('未给 PETINOS_PW，登录不了工作台');

/* ── 前提 3：服务在跑 ──────────────────────────────────────────── */
try {
  const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) skip(`${BASE}/api/health 返回 ${r.status}`);
} catch {
  skip(`${BASE} 连不上（先起服务）`);
}

/* ── 跑四路扫描：zh 立基线，en 量残留 ────────────────────────────
 * 顺序必须是 zh → en：两个脚本都按 localStorage 切语言，
 * 各自新开一个浏览器上下文，互不影响；但先跑 zh 能保证
 * 即使 en 那一步崩了，弹窗中文基线也已经在磁盘上（verify 判据 1 要用）。
 */
const steps = [
  ['视图 · 中文基线', 'i18n-scan.mjs', ['--lang=zh']],
  ['弹窗 · 中文基线', 'i18n-modal-scan.mjs', ['--lang=zh']],
  ['视图 · 英文残留', 'i18n-scan.mjs', ['--lang=en']],
  ['弹窗 · 英文残留', 'i18n-modal-scan.mjs', ['--lang=en']]
];
const failed = [];
for (const [label, file, args] of steps) {
  try {
    const out = execFileSync('node', [path.join(SCRIPTS, file), ...args], {
      encoding: 'utf8',
      timeout: 300000,
      env: { ...process.env, PETINOS_BASE: BASE }
    });
    console.log(`  ${label}：${out.trim().split('\n').pop()}`);
  } catch (e) {
    /* 残留非零是**结果**不是崩溃，留给下面的判据去讲；
       真正的崩溃（timeout / 语法错）在这里记一笔。 */
    const msg = `${e.stdout || ''}${e.stderr || ''}`.trim() || e.message;
    console.log(`  ${label}：${msg.split('\n').pop()}`);
    if (e.killed || e.signal || /Error|Cannot|undefined/.test(msg)) {
      failed.push(`${label} 没跑成：${msg.split('\n').slice(-3).join(' / ')}`);
    }
  }
}

/* ── 读产物 + 判 ────────────────────────────────────────────────── */
const readJson = (f) => {
  const p = path.join(SCRIPTS, f);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
};

/* 「外部内容」白名单：只允许这几类容器跳过翻译。
 *
 * 为什么需要这条：客户的来信原文、主题、摘要是**证据**，把它机器翻译掉就是篡改
 * —— 销售要拿着客户原话去回复。所以这几处不翻是对的，不是没做完。
 *
 * 为什么必须钉死类名：`data-i18n-skip` 一旦可以随便贴，它就变成第二个白名单，
 * 而且是没人看得见的白名单 —— 谁都可以拿它把自己没翻的界面文案藏起来，
 * 测试照样全绿。所以断言被跳过的节点只能落在下面这几种容器里，
 * 贴到别处直接红。 */
const EXTERNAL_OK = ['mail-body', 'mail-subject', 'mail-snippet', 'mail-from', 'data-name', 'data-text'];

/* 界面词全集：从字典里读，不另维护一份。
 *
 * 为什么要这条：类名白名单只回答"贴在哪种容器上"，不回答"贴的内容该不该翻"。
 * 只要容器带 data-text，任何文本都能跳过翻译 —— 包括「关联任务」这种纯界面文案。
 * 于是判据会全绿，而英文界面上少了一整块文案。这是**只能报绿**的典型坏味道。
 *
 * 这条补上另一半：被跳过的那串字，如果本身就在字典里（说明它就是界面词，
 * 我们已经为它写过译文），那它不是数据，是藏起来的漏翻。
 * 数据长什么样：`跟进开发信：Society Dog`、`东莞展宏织带有限公司 · CN` ——
 * 整串都不是字典键，判据不会误伤。 */
const dictSandbox = { window: {} };
let DICT_KEYS = new Set();
try {
  const vm = await import('node:vm');
  vm.createContext(dictSandbox);
  vm.runInContext(fs.readFileSync(path.join(HERE, '..', 'public', 'i18n-dict.js'), 'utf8'), dictSandbox, {
    filename: 'i18n-dict.js'
  });
  DICT_KEYS = new Set(Object.keys(dictSandbox.window.PETINOS_I18N_EN || {}));
  if (!DICT_KEYS.size) throw new Error('字典读出来是空的');
} catch (e) {
  console.log(`✗ 读不到字典，外部内容判据无法成立：${e.message}`);
  process.exit(2);
}

function judgeExternal(scan) {
  const bad = [];
  for (const e of scan?.external || []) {
    const cls = String(e.cls || '');
    const t = String(e.text || '').trim();
    if (!EXTERNAL_OK.some((k) => cls.includes(k))) {
      bad.push(`data-i18n-skip="external" 贴在了非外部内容的容器上（class="${cls}"，文字 ${JSON.stringify(String(e.text || '').slice(0, 40))}）`);
      continue;
    }
    if (DICT_KEYS.has(t)) {
      bad.push(`「${t}」是界面词（字典第 ${DICT_KEYS.size} 条里已经有它的译文），却被标成外部内容跳过翻译 —— 这是把漏翻藏进白名单`);
    }
  }
  return bad;
}

function judge({ vZh, vEn, mZh, mEn }) {
  const bad = [];
  const nKeys = (o) => (o && o.text ? Object.keys(o.text).length : 0);
  const nAttr = (o) => (o && o.attr ? Object.keys(o.attr).length : 0);

  if (!vZh) bad.push('缺视图中文基线（i18n-dom-zh.json）—— 没法判断扫描是否真的看见过界面');
  if (!mZh) bad.push('缺弹窗中文基线（i18n-dom-modal-zh.json）');
  if (!vEn) bad.push('缺视图英文结果（i18n-dom-en.json）');
  if (!mEn) bad.push('缺弹窗英文结果（i18n-dom-modal-en.json）');

  if (vZh) {
    const base = nKeys(vZh) + nAttr(vZh);
    if (base < FLOOR.viewZh) bad.push(`视图中文基线只有 ${base} 条（<${FLOOR.viewZh}）—— 扫描没真跑起来，结论不成立`);
    if (!vZh.views || vZh.views < 20) bad.push(`只扫到 ${vZh.views || 0} 个视图（<20）—— 导航或登录出了问题`);
  }
  if (mZh) {
    const base = nKeys(mZh);
    if (base < FLOOR.modalZh) bad.push(`弹窗中文基线只有 ${base} 条（<${FLOOR.modalZh}）—— 弹窗没真打开`);
    if (!mZh.modals || mZh.modals < FLOOR.modals) bad.push(`只打开过 ${mZh.modals || 0} 次弹窗（<${FLOOR.modals}）`);
  }
  if (vEn) {
    const left = nKeys(vEn) + nAttr(vEn);
    if (left) {
      bad.push(`英文视图仍有 ${left} 条中文：`);
      for (const k of [...Object.keys(vEn.text || {}), ...Object.keys(vEn.attr || {})].slice(0, 12)) {
        bad.push(`    · ${JSON.stringify(k)}`);
      }
    }
  }
  if (mEn) {
    const left = nKeys(mEn);
    if (left) {
      bad.push(`英文弹窗仍有 ${left} 条中文：`);
      for (const k of Object.keys(mEn.text || {}).slice(0, 12)) bad.push(`    · ${JSON.stringify(k)}`);
    }
    if (!mEn.modals || mEn.modals < FLOOR.modals) {
      bad.push(`英文模式只打开过 ${mEn.modals || 0} 次弹窗（<${FLOOR.modals}）—— "0 条残留"不算数`);
    }
  }
  return bad;
}

/* ── 反向自检：判据必须抓得住坏样本 ────────────────────────────────
 * 只能报绿的判据没有价值。这里喂一份"看起来像真的"但带 2 条残留的样本，
 * 抓不到就说明判据坏了，直接 exit 2 —— 不允许它去评真实数据。 */
const selfBad = judge({
  vZh: { views: 28, text: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`t${i}`, 1])), attr: {} },
  vEn: { text: { 报价单: 1 }, attr: { 客户: 2 } },
  mZh: { modals: 20, text: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`m${i}`, 1])) },
  mEn: { modals: 20, text: { 交期: 1 } }
});
if (selfBad.filter((s) => /仍有/.test(s)).length < 2) {
  console.log(`✗ 自检失败：带残留的样本只抓到 ${selfBad.length} 类问题 —— 判据抓不住泄漏，不能报绿`);
  process.exit(2);
}
/* 反过来：干净样本不许被判红，否则判据太紧，长期误报没人看 */
const selfGood = judge({
  vZh: { views: 28, text: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`t${i}`, 1])), attr: {} },
  vEn: { text: {}, attr: {} },
  mZh: { modals: 20, text: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`m${i}`, 1])) },
  mEn: { modals: 20, text: {} }
});
if (selfGood.length) {
  console.log(`✗ 自检失败：干净样本被误判 ${selfGood.length} 条 —— 判据太紧，会长期误报`);
  for (const s of selfGood) console.log(`  · ${s}`);
  process.exit(2);
}

const got = { vZh: readJson('i18n-dom-zh.json'), vEn: readJson('i18n-dom-en.json'), mZh: readJson('i18n-dom-modal-zh.json'), mEn: readJson('i18n-dom-modal-en.json') };
const problems = [...failed, ...judge(got), ...judgeExternal(got.vEn), ...judgeExternal(got.mEn)];

/* 反向自检：把 skip 贴到界面容器上必须被抓到，否则这条判据形同虚设。
 *
 * 四个样本，两类各一正一负 —— 只测"抓得住坏样本"是不够的：
 * 一个把什么都判红的判据同样没用（它会让所有人学会忽略这条报警）。 */
if (!DICT_KEYS.has('关联任务') || DICT_KEYS.has('跟进开发信：Society Dog')) {
  console.log('✗ 自检失败：字典样本不符合预期（「关联任务」应在、「跟进开发信：…」不应在）—— 第二类外部内容判据无法验证，不能报绿');
  process.exit(2);
}
const selfExt = judgeExternal({
  external: [
    { cls: 'page-head', text: '工作台' },                       // 类名不对 → 必须报
    { cls: 'mail-body', text: '客户原话' },                      // 真数据 → 不许报
    { cls: 'data-text', text: '关联任务' },                      // 界面词被当数据藏 → 必须报
    { cls: 'data-text', text: '跟进开发信：Society Dog' }         // 真数据 → 不许报
  ]
});
if (selfExt.length !== 2) {
  console.log(`✗ 自检失败：外部内容判据抓到 ${selfExt.length} 条（应为 2：类名错 + 界面词被藏）—— 判据失效`);
  for (const s of selfExt) console.log(`  · ${s}`);
  process.exit(2);
}

/* ── 字典对齐（复用 verify，不重复实现）──────────────────────────── */
try {
  const out = execFileSync('node', [path.join(SCRIPTS, 'i18n-verify.mjs')], { encoding: 'utf8', timeout: 60000 });
  console.log(out.trim().split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n'));
} catch (e) {
  problems.push(`i18n-verify 未通过：${`${e.stdout || ''}${e.stderr || ''}`.trim().split('\n').slice(0, 6).join(' / ')}`);
}

/* ── 汇总 ───────────────────────────────────────────────────────── */
const cnt = (o) => (o && o.text ? Object.keys(o.text).length + Object.keys(o.attr || {}).length : -1);
console.log(
  `基线 视图 ${cnt(got.vZh)} 条 / 弹窗 ${got.mZh ? Object.keys(got.mZh.text || {}).length : -1} 条（打开 ${got.mZh?.modals ?? 0} 次）`
);
console.log(
  `英文 视图 ${cnt(got.vEn)} 条 / 弹窗 ${got.mEn ? Object.keys(got.mEn.text || {}).length : -1} 条（打开 ${got.mEn?.modals ?? 0} 次）`
);

if (problems.length) {
  console.log(`\n✗ 英文模式零泄漏未达成，${problems.length} 类问题：`);
  for (const p of problems) console.log(`  · ${p}`);
  process.exit(1);
}
console.log('I18N LEAK OK（英文视图 0 条、英文弹窗 0 条，且基线非空、扫描覆盖达标）');
