/**
 * 校验字典与"屏幕上真实出现的中文"是否对齐。
 *
 * 为什么必须校验：运行时是**精确匹配**。字典里写成「报价」而屏幕上是
 * 「报价 」，或者全角/半角差一个字，结果都是"没翻"，而且没有任何报错 ——
 * 用户只会看到一句中文夹在英文里，回来说"你没做完"。
 *
 * 三条判据：
 *   1. 字典的键必须**逐字**出现在扫描结果里（否则是拼错或已过期）
 *   2. 扫描到的可翻叶子必须有字典条目（否则是漏翻）
 *   3. 同一原文出现两条不同译文（Object.assign 会静默覆盖，必须报出来）
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const SCAN = path.join(HERE, 'i18n-dom-zh.json');
const DICT = path.join(HERE, '..', 'app', 'public', 'i18n-dict.js');

for (const f of [SCAN, DICT]) {
  if (!fs.existsSync(f)) {
    console.error(`✗ 缺少 ${f}`);
    process.exit(2);
  }
}

/* 在沙箱里跑字典文件：它只做 window.PETINOS_I18N_EN = {...}。 */
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(DICT, 'utf8'), sandbox, { filename: 'i18n-dict.js' });
const dict = sandbox.window.PETINOS_I18N_EN || {};
const keys = Object.keys(dict);

const scan = JSON.parse(fs.readFileSync(SCAN, 'utf8'));

/* 「屏幕上出现过」必须包含**弹窗**。
 *
 * 视图扫描只走 28 个导航页，弹窗是盲区。可是字典里有 173 条键的原文
 * 只存在于弹窗里（「客户名称」「交期」「免熏蒸」…）。只拿视图扫描做判据 1，
 * 这 173 条会被整批报成"过期、扫描结果里找不到"，于是唯一的出路是删掉它们 ——
 * 删完判据绿了，界面上的弹窗退回中文，而且没有任何一条测试会响。
 * 所以把弹窗中文基线也并进来：它不是"额外网开一面"，它就是屏幕上真实出现的内容。 */
const MODAL_ZH = path.join(HERE, 'i18n-dom-modal-zh.json');
const modalZh = fs.existsSync(MODAL_ZH) ? JSON.parse(fs.readFileSync(MODAL_ZH, 'utf8')) : { text: {}, attr: {} };
if (!fs.existsSync(MODAL_ZH)) {
  console.log('弹窗基线缺失（i18n-dom-modal-zh.json）—— 判据 1 只按视图扫描判，弹窗键会被误报');
}
const onScreen = new Set([
  ...Object.keys(scan.text || {}),
  ...Object.keys(scan.attr || {}),
  ...Object.keys(modalZh.text || {}),
  ...Object.keys(modalZh.attr || {})
]);

/* 明确「不翻」的三类。写在这里而不是悄悄漏掉：
   漏掉的后果是英文模式下露出中文，而没人知道那是故意的还是没做。 */
/* 这里必须是空的。
 *
 * 用户的要求是"英文就英文，不能泄漏中文" —— 白名单只要开一个口子，
 * 那个口子就会慢慢变宽（上一版有 47 条种子数据 + 3 条语言名），
 * 最后没人说得清"这行中文是故意的还是没做完"。
 * 要开例外，得在这里写清楚理由，而不是在别处悄悄放过。 */
const NOT_TRANSLATED = {
  seed: [],
  ui: []
};
const NOT_TRANSLATED_ALL = new Set([...NOT_TRANSLATED.seed, ...NOT_TRANSLATED.ui]);

/* 空白归一：长段落里有 \n\n，扫描时被折成空格，字典照抄一行会被判"拼错"。 */
const nw = (s) => s.replace(/\s+/g, ' ').trim();

const problems = [];

/* 判据 1：字典的键必须真的在屏幕上出现过。
 *
 * "出现过"有两种形态，第二种是这个判据差点误杀的地方：
 *   a) 独立成一个文本节点（导航、表头、按钮）—— 直接比对；
 *   b) **只作为更长句子里的一段**（`已装柜 0`、`加权 $14,400 · 45%`）。
 *      这些词被模式表的通用规则当查表用（`EN[label]`），单独节点根本不存在。
 *      按 a) 判会把它们全报成"过期"，于是被迫去删 —— 删了通用规则就失灵，
 *      而且界面不会立刻报错，只是那几条悄悄退回中文。
 * 所以 b) 用"是某个屏幕串的子串"来认。单字键不参与 b)（太容易蒙对）。 */
const onScreenN = new Set([...onScreen].map(nw));
const onScreenAll = [...onScreenN].join('\n');
const appearsInline = (k) => nw(k).length >= 2 && onScreenAll.includes(nw(k));

/* 第三种"出现过"：**还写在前端源码里，只是当前条件下没渲染**。
 *
 * 判据 1 原来只认"这一刻在屏幕上"，于是数据相关的文案会周期性变红：
 * 比如「未配置（报价邮件与通知不会发出）」在 SMTP 配好之后就不出现了，
 * 按原判据唯一出路是删掉条目 —— 删完判据绿了，等哪天 SMTP 掉线，
 * 那句话就退回中文，而且没有任何测试会响。
 * 嵌套弹窗（供应商报价、采购单）同理：扫描器点不到那么深，但文案是真在的。
 *
 * 所以补一条：字典键如果逐字出现在 app.js / index.html / server.mjs 的
 * 非注释源码里，也算"有效条目"，只是标成「条件渲染」单独统计出来。
 * 这条**不会**放过拼错的键 —— 写错一个字的键在源码里同样找不到。
 *
 * 为什么必须带上 server.mjs：界面上有一整类文案根本不是前端拼的，
 * 是服务端算好再随接口发下来的 —— 待办队列的「临近开船」「去订单」、
 * 侧栏环境标签「生产库/预发布库/远端库」、报价技能的「毛利 21.44% 低于目标 24%」。
 * 这些字符串在前端源码里一个都搜不到，本地库又没有订单，屏幕上也不出现，
 * 于是每条都被判成"拼错或过期"，唯一出路是删掉 —— 删完判据绿了，
 * 线上英文界面就退回中文，而且没有任何一条测试会响。
 * 判据要回答的是"这个键是不是真的文案"，不是"它此刻是不是恰好渲染了"。
 */
const FEDIR = path.join(HERE, '..', 'app', 'public');
const APPDIR = path.join(HERE, '..', 'app');
const FE_SRC = [path.join(FEDIR, 'app.js'), path.join(FEDIR, 'index.html'), path.join(APPDIR, 'server.mjs')]
  .map((p) => {
    if (!fs.existsSync(p)) return '';
    return fs.readFileSync(p, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');
  })
  .join('\n');
/* 插值换成哨兵，用来认「模板拼接出来的句子」。
 * 反例：GEO 项目弹窗标题写的是 `${p.id?'编辑':'新建'} GEO 项目` ——
 * 屏幕上会出现「编辑 GEO 项目」，源码里却永远搜不到这整串。
 * 不做这一步，这条键每次都被判成"拼错或过期"，唯一出路是删掉它，
 * 而删掉之后英文模式下这个弹窗标题就退回中文。 */
const SENT = '\u0000';
const WILD = (() => {
  let out = '';
  let i = 0;
  while (i < FE_SRC.length) {
    if (FE_SRC[i] === '$' && FE_SRC[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < FE_SRC.length && depth) {
        if (FE_SRC[i] === '{') depth++;
        else if (FE_SRC[i] === '}') depth--;
        i++;
      }
      out += SENT;
    } else {
      out += FE_SRC[i++];
    }
  }
  return out;
})();

/* 单字键（高/中/低）：只在"两侧不是汉字"时才算数。
   否则「高」会靠源码里的「高风险」蒙对，判据就虚了。 */
const CJK = /[\u4e00-\u9fff]/;
const inSourceBounded = (k) => {
  for (let i = FE_SRC.indexOf(k); i >= 0; i = FE_SRC.indexOf(k, i + 1)) {
    const before = FE_SRC[i - 1] || '';
    const after = FE_SRC[i + k.length] || '';
    if (!CJK.test(before) && !CJK.test(after)) return true;
  }
  return false;
};

/* 「字面段 + 任意插值」能拼出这个键吗。
 *
 * 必须**整串都能拼出来**，并且这条路径上至少有一段 ≥4 字的连续字面。
 * 两个条件缺一个，判据就形同虚设：
 *   · 只要求"能拼出整串" → 几千个哨兵可以把任意键凑出来（某处的编 + 某处的辑 + …）。
 *   · 只要求"某处有 4 字字面" → 半截匹配也算数。
 * 实测：注入 `编辑 GEO 项X`（故意错一个字）最初判活；两个条件一起上才判死。
 * 真在用的 `编辑 GEO 项目` 走 `'编辑'` + 哨兵 + `' GEO 项目'`，run=7，判活。
 * 三字以内的键不参与（太容易蒙对），交给"整串/边界"两条判据。
 */
const MIN_RUN = 4;
const matchComposed = (key) => {
  if (key.length <= MIN_RUN) return false;
  const memo = new Map();
  /* 成功＝键被完整吃下，返回这条路径上最长的连续字面数；失败返回 -1。
     wi 严格递增，无环，可安全记忆化。 */
  const walk = (wi, ki, run, best) => {
    if (ki === key.length) return best;
    if (wi >= WILD.length) return -1;
    const sig = `${wi},${ki},${Math.min(run, MIN_RUN)},${Math.min(best, MIN_RUN)}`;
    if (memo.has(sig)) return memo.get(sig);
    let out = -1;
    if (WILD[wi] === SENT) {
      for (let skip = ki; skip <= key.length; skip++) out = Math.max(out, walk(wi + 1, skip, 0, best));
    } else if (WILD[wi] === key[ki]) {
      const r2 = run + 1;
      out = walk(wi + 1, ki + 1, r2, Math.max(best, r2));
    }
    memo.set(sig, out);
    return out;
  };
  for (let i = 0; i < WILD.length; i++) {
    if (WILD[i] !== SENT && WILD[i] !== key[0]) continue;
    if (walk(i, 0, 0, 0) >= MIN_RUN) return true;
  }
  return false;
};

const inSource = (k) => (k.length >= 2 ? FE_SRC.includes(k) : inSourceBounded(k));

const alive = (k) => onScreen.has(k) || onScreenN.has(nw(k)) || appearsInline(k) || inSource(k) || matchComposed(k);
const ghost = keys.filter((k) => !alive(k));
const lazyKeys = keys.filter((k) => !onScreen.has(k) && !onScreenN.has(nw(k)) && !appearsInline(k) && !inSource(k) && matchComposed(k));
if (ghost.length) {
  problems.push(`字典里有 ${ghost.length} 条键既不在屏幕上、也不在前端源码里（拼错或已过期）：`);
  for (const g of ghost.slice(0, 20)) problems.push(`    · ${JSON.stringify(g)}`);
  if (ghost.length > 20) problems.push(`    … 另 ${ghost.length - 20} 条`);
}

/* 判据 2：英文模式下屏幕上还剩多少中文。
 *
 * 这一条以前是"拿一份人工维护的清单去比对字典"，清单本身会过期
 * （它来自还包含登录页的旧扫描），过期之后开始误报，而真问题被淹掉。
 * 现在改成量**结果**：直接读英文模式下的扫描结果，逐条要求
 * "要么已被翻译成英文，要么在 NOT_TRANSLATED 里交代过"。
 * 量结果没法作弊 —— 加一条永远匹配不上的字典条目不会让它变绿。 */
const EN_SCAN = path.join(HERE, 'i18n-dom-en.json');
if (!fs.existsSync(EN_SCAN)) {
  console.error('✗ 缺少 i18n-dom-en.json（先跑 scripts/i18n-scan.mjs --lang=en）');
  process.exit(2);
}
const enScan = JSON.parse(fs.readFileSync(EN_SCAN, 'utf8'));
const leftover = [...Object.keys(enScan.text), ...Object.keys(enScan.attr)];
const residual = leftover.filter((k) => !NOT_TRANSLATED_ALL.has(k));
if (residual.length) {
  problems.push(`英文模式下仍有 ${residual.length} 条中文（既没翻，也没登记为不翻）：`);
  for (const m of residual.slice(0, 20)) problems.push(`    · ${JSON.stringify(m)}`);
  if (residual.length > 20) problems.push(`    … 另 ${residual.length - 20} 条`);
}

/* 判据 2b：弹窗里的中文。
 *
 * 视图扫描覆盖 28 个导航页，**弹窗是盲区** —— 而用户点「新建报价」看到的
 * 第一屏就是弹窗。那边原来有 173 条中文没翻，视图扫描一条都报不出来。
 * 由 scripts/i18n-modal-scan.mjs 把 20 个弹窗逐个打开扫，这里读它的结果。 */
const MODAL_SCAN = path.join(HERE, 'i18n-dom-modal-en.json');
if (fs.existsSync(MODAL_SCAN)) {
  const ms = JSON.parse(fs.readFileSync(MODAL_SCAN, 'utf8'));
  const left = Object.keys(ms.text || {});
  const bad = left.filter((k) => !NOT_TRANSLATED_ALL.has(k));
  if (bad.length) {
    problems.push(`弹窗里仍有 ${bad.length} 条中文：`);
    for (const b of bad.slice(0, 20)) problems.push(`    · ${JSON.stringify(b)}`);
  }
  console.log(`弹窗扫描：${ms.modals} 次打开 · 残留 ${left.length} 条`);
} else {
  console.log('弹窗扫描：未运行（node scripts/i18n-modal-scan.mjs）');
}

/* 判据 3：重复键检测（同一原文只能有一条译文） */
const dupes = [];
try {
  const src = fs.readFileSync(DICT, 'utf8');
  /* 逐行找 `'原文':` 的重复出现。比 Object.assign 事后检查更直接：
     后者已经被覆盖，看不出重复。 */
  const seen = new Map();
  for (const m of src.matchAll(/^\s*'((?:[^'\\]|\\.)*)'\s*:/gm)) {
    const k = m[1];
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  for (const [k, n] of seen) if (n > 1) dupes.push(`${k}（${n} 次）`);
} catch {
  /* 读不到就跳过这一条，不影响前两条 */
}
if (dupes.length) problems.push(`同一原文出现多条译文（后者会静默覆盖前者）：${dupes.slice(0, 10).join('、')}`);

/* 判据 4：空译文 / 译文等于原文（除了本来就该保留的） */
const KEEP_AS_IS = new Set();
const empty = keys.filter((k) => !String(dict[k]).trim() && !KEEP_AS_IS.has(k));
const same = keys.filter((k) => dict[k] === k && !KEEP_AS_IS.has(k));
if (empty.length) problems.push(`有 ${empty.length} 条译文为空：${empty.slice(0, 5).join('、')}`);
if (same.length) problems.push(`有 ${same.length} 条译文与原文相同（等于没翻）：${same.slice(0, 5).join('、')}`);

console.log(`字典 ${keys.length} 条 · 扫描全集 ${onScreen.size} 条 · 英文模式残留 ${leftover.length} 条`);
console.log(`登记不翻 ${NOT_TRANSLATED_ALL.size} 条（必须为 0）`);

/* 扫描结果有多旧。判据全绿只证明「这份 JSON 里的中文清干净了」，
   不证明「现在的界面清干净了」。改了 i18n-dict.js 却没重扫，这里会拿旧
   JSON 报绿 —— 所以两件事都要查：产物年龄、以及前端文件是不是比产物还新。 */
const enMtime = fs.statSync(EN_SCAN).mtimeMs;
const ageH = (Date.now() - enMtime) / 3600000;
console.log(`英文扫描产物 ${ageH.toFixed(1)} 小时前生成`);
if (ageH > 24) {
  problems.push(`英文模式扫描结果已过期（${ageH.toFixed(1)} 小时）—— 重跑 scripts/i18n-scan.mjs --lang=en 再判`);
}
/* 前端文件比扫描产物新 ⇒ 这份产物没看过当前的界面。mtime 比"年龄阈值"精确：
   改了字典立刻重跑就能过，没改也不会误报。 */
const newer = [];
for (const f of ['i18n-dict.js', 'i18n.js', 'app.js', 'app.css', 'index.html']) {
  const p = path.join(FEDIR, f);
  if (fs.existsSync(p) && fs.statSync(p).mtimeMs > enMtime + 1000) newer.push(f);
}
if (newer.length) {
  problems.push(`这些前端文件比扫描产物新（${newer.join('、')}）—— 扫描没覆盖当前代码，结论不成立`);
}

if (problems.length) {
  console.log(`\n✗ ${problems.length} 类问题：`);
  for (const p of problems) console.log(p);
  process.exit(1);
}
console.log('I18N DICT OK（键逐字对齐、无漏翻、无重复、无空译文）');
