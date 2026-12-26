/**
 * 按地址/地名判国家。纯函数，不联网、不碰 DB。
 *
 * 为什么需要它：客户名录的 country / country_code 常年是空的（228 家全部为空，
 * 因为源文件根本没有国家列）。而下游一切都要按国家分组 —— 报价币种、运费、
 * 认证要求、账龄口径。靠人一条条补不现实，靠"看公司名像国内的"又不可审计。
 *
 * 三条硬规则，都是踩过坑才定下的：
 *
 *  ① **没证据就是不知道，不许兜底。** 返回 code=null + verdict='unknown'，
 *     绝不按"大部分是中国,那就中国"去填。写错的国家比空着危险：
 *     空着只是缺数据，写错会让运费和认证要求整套对不上，而且没人会发现。
 *
 *  ② **每条结论必须带得出依据。** 结果里的 evidence 逐条记「命中什么、在哪一层、
 *     权重多少、原文是哪一段」，人能一眼核对。不可核对的推断等于猜。
 *
 *  ③ **单一弱判据不许定论。** 邮编风格（5 位数字）几乎全世界都用，门牌号还会
 *     伪装成邮编；"中国 6 位邮编"俄罗斯也用。所以弱判据只累积分数，
 *     分数不够就落到 ambiguous 并列出候选，由人来点。
 *
 * 判据分层（权重见 WEIGHT）：
 *   显式 ISO 代码 > 显式国家名 > 中国省级 > 中国地级市 > 电话区号 > 邮编风格
 */

import { CN_PROVINCES, CN_CITIES, CN_SAR } from './geo-cn-divisions.mjs';

export const WEIGHT = {
  fieldCode: 1.0,      // country_code 字段直接给了 ISO-2
  fieldCountry: 0.95,  // country 字段写的就是国家名
  nameLatin: 0.92,     // 正文里出现英文/拉丁国家名（有词边界，可靠）
  nameCJK: 0.88,       // 正文里出现中文国家名（无词边界，略降）
  cnProvince: 0.95,    // 「山东省」只可能是中国
  cnCity: 0.86,        // 「潍坊市」在 333 个地级市名录里
  cnSar: 0.93,         // 香港/澳门/台湾
  phone: 0.62,         // 电话区号
  postcodeStrong: 0.55, // 英国邮编这种强格式
  postcodeWeak: 0.22,  // 6 位数字这类弱格式
};

/* 定论门槛。分数够才敢写，不够就交给人和候选列表。 */
/* certain 从 0.9 提到 1.0。
   0.9 的时候，"地址文本里出现了一个国家名"（0.88/0.92）单独就能判 certain ——
   实测 `address:'Guinea'`、`address:'Congo'` 都拿到了 certain，而这两个词
   恰恰是最不该硬认的。certain 的门槛必须要求**两条独立证据**（分数累到 1.0），
   或者有一条结构化字段证据（见 guessCountry 里的 hasExplicitField）。 */
const THRESHOLD = { certain: 1.0, likely: 0.6, decide: 0.5, margin: 0.3 };

/* ── 国家名字典 ────────────────────────────────────────────────────────────
 * 从 ICU（Intl.DisplayNames）现取，不手抄 280 个国家的多语言名。
 * 手抄必错、必漏，而且没人知道抄的是哪一年的版本；ICU 跟着 Node 升级走。
 * 多语言覆盖的是"对方国内怎么称呼自己"，德国 Deutschland / 俄罗斯 Россия 这类
 * 写法在真实名录里很常见，只收英文名会大面积漏判。
 */
const LOCALES = ['en', 'zh', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'ru', 'ja', 'ko', 'tr', 'sv', 'da', 'vi', 'th', 'id'];
/* 要排除的地区代码，两类：
 *
 * ① 不是国家：EU/EZ（欧元区）、UN、QO（大洋洲边远岛屿）等；
 * ② **ISO 3166-3 已废止的历史代码**。这一类是真实的坑：ICU 把它们映射成
 *    "继承国"的名字 —— `of('DD')` 返回 "Germany"、`of('SU')` 返回 "Russia"、
 *    `of('YU')` 返回 "Serbia"。于是「Germany」这个名字同时指 DE 和 DD，
 *    我的多义判定把它降级成"候选"，结果**德国直接判不出来**。
 *    这个 bug 只有拿到真实样本才会暴露，靠读代码看不出来。
 *    另外 UK 不是 ISO 代码（官方是 GB），ICU 却也给了 "United Kingdom"，
 *    和 GB 撞成多义；所以排除 UK，改用 ALIAS 里的 'uk' 补上。
 */
const DEPRECATED_ISO = ['AN', 'BU', 'CS', 'DD', 'DY', 'FQ', 'FX', 'HV', 'NH', 'NQ', 'NT',
  'PC', 'PZ', 'RH', 'SU', 'TP', 'VD', 'WK', 'YD', 'YU', 'ZR', 'UK'];
const EXCLUDED_REGIONS = new Set(['EU', 'EZ', 'UN', 'QO', 'ZZ', 'XA', 'XB', 'XK', ...DEPRECATED_ISO]);

/* 建表自检：这几个国家的英文名必须能唯一解析。
   写成断言而不是"希望如此" —— ICU 跟着 Node 升级，哪天名字变了，
   要在启动时就炸，而不是等三个月后有人发现德国客户全被判成"分不清"。 */
const MUST_RESOLVE = {
  germany: 'DE', france: 'FR', italy: 'IT', spain: 'ES', netherlands: 'NL', poland: 'PL',
  china: 'CN', japan: 'JP', 'south korea': 'KR', russia: 'RU', turkey: 'TR',
  'united kingdom': 'GB', 'united states': 'US', canada: 'CA', brazil: 'BR', mexico: 'MX',
  australia: 'AU', india: 'IN', vietnam: 'VN', thailand: 'TH', indonesia: 'ID',
  malaysia: 'MY', singapore: 'SG', philippines: 'PH', 'south africa': 'ZA', egypt: 'EG',
};

const isCJK = s => /[\u3400-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(s);

/* ── 必须当「分不清」处理的地理词 ──────────────────────────────────────────
 * 见 buildDict() 里那段注释：跨语言合并会把这些词误判成"唯一对到一个国家"。
 * 值必须是真的候选国；只用 ISO 代码，别写名字。
 *
 * 判据是「这个词单独出现时，说话人可能指哪几个主权国家」。所以：
 *   congo   → CG / CD   两个刚果，任何语言里裸写都分不清
 *   guinea  → GN / GW   几内亚、几内亚比绍（"Papua New Guinea" 与
 *                       "Equatorial Guinea" 因为有更长的键，会先被长名匹配走，
 *                       这里挡的只是裸写的 Guinea）
 * 反例（**不要**加进来）：niger —— 它是尼日尔的正式国名，Nigeria 是另一个词，
 * 加进来会让"尼日尔"永远判不出来。
 */
const HARD_AMBIGUOUS = {
  congo: ['CG', 'CD'], kongo: ['CG', 'CD'], 'конго': ['CG', 'CD'],
  '刚果': ['CG', 'CD'], '剛果': ['CG', 'CD'],
  guinea: ['GN', 'GW'], 'guinée': ['GN', 'GW'], 'guinee': ['GN', 'GW'], '几内亚': ['GN', 'GW'],
};

/* ── 手工别名表 ────────────────────────────────────────────────────────────
 * ICU 给的是"官方名"，而真实名录写的是俗名与缩写：UK / USA / P.R.China /
 * 中国大陆 / 台灣。这些收不进来就会漏判。
 *
 * 为什么省级拼音在这里，地级市拼音不在：31 个省的拼音我有把握逐个核对，
 * 333 个市没有 —— 手写 333 个必然有错，而错字是静默漏判，看不出来。
 * 所以市级拼音是**已知缺口**，宁可 unknown 也不乱填。
 */
const ALIAS = {
  CN: ['中国', '中國', '中国大陆', '中国大陆地区', '中华人民共和国', 'prc', 'p r china', 'pr china', 'p.r. china', 'china mainland', 'mainland china',
    'beijing', 'tianjin', 'hebei', 'shanxi', 'inner mongolia', 'neimenggu', 'liaoning', 'jilin', 'heilongjiang',
    'shanghai', 'jiangsu', 'zhejiang', 'anhui', 'fujian', 'jiangxi', 'shandong', 'henan', 'hubei', 'hunan',
    'guangdong', 'guangxi', 'hainan', 'chongqing', 'sichuan', 'guizhou', 'yunnan', 'tibet', 'xizang',
    'shaanxi', 'gansu', 'qinghai', 'ningxia', 'xinjiang'],
  /* 注意别把 'us' 收进来：英文里「contact us」会立刻把公司判成美国。
     这类两字母简称一律不做别名，只认 usa / u.s. 这种带点的写法。 */
  US: ['usa', 'u s a', 'u.s.a.', 'u.s.', 'united states of america', 'america', '美利坚', '美國'],
  GB: ['uk', 'u.k.', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland', '英國'],
  DE: ['deutschland', '德國', 'west germany'],
  FR: ['法國', '法兰西'],
  JP: ['日本国', 'japan'],
  KR: ['韩国', '韓國', '大韩民国', 'republic of korea', 'south korea'],
  HK: ['hongkong', 'hong kong', '香港特别行政区', '香港特別行政區'],
  MO: ['macao', 'macau', '澳门特别行政区', '澳門特別行政區'],
  TW: ['taiwan', '台灣', '臺灣', '台湾地区', 'taiwan china', 'taiwan, china', '中華民國', '中华民国'],
  RU: ['russia', 'russian federation', '俄羅斯'],
  NL: ['holland', 'the netherlands', '荷蘭'],
  AE: ['uae', 'u.a.e.', 'emirates', '阿联酋'],
  VN: ['viet nam', '越南'],
  IN: ['india', '印度'],
  BR: ['brasil', '巴西'],
  MX: ['méxico', '墨西哥'],
  AU: ['australia', '澳洲', '澳大利亚'],
  CA: ['canada', '加拿大'],
  IT: ['italy', '意大利'],
  ES: ['spain', '西班牙'],
  PL: ['poland', '波兰'],
  TR: ['turkey', 'türkiye', '土耳其'],
  TH: ['thailand', '泰国'],
  ID: ['indonesia', '印尼', '印度尼西亚'],
  MY: ['malaysia', '马来西亚'],
  SG: ['singapore', '新加坡'],
  PH: ['philippines', '菲律宾'],
};

/* 「中国香港」这种复合写法里，中国是国家、香港是地区。国家名和地区名同时命中时
   分数咬得太近会判成 ambiguous，但那不是"分不清"，是"已经说清了"。
   这类泛称在命中 SAR 时让位。 */
const GENERIC_CN_NAMES = new Set(['中国', '中國', 'china', 'prc', 'pr china', 'p r china', 'p.r. china', 'china mainland', 'mainland china', '中国大陆', '中国大陆地区', '中华人民共和国']);

let DICT = null;

function buildDict() {
  if (DICT) return DICT;
  const byName = new Map();   // 归一化名字 → Set(code)
  const codes = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a) + String.fromCharCode(b);
      let name = null;
      try { name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code); } catch { /* 非法代码 */ }
      if (!name || name === code) continue;          // ICU 对未分配代码会回原样
      if (EXCLUDED_REGIONS.has(code)) continue;
      codes.push(code);
    }
  }
  for (const code of codes) {
    for (const loc of LOCALES) {
      let name = null;
      try { name = new Intl.DisplayNames([loc], { type: 'region' }).of(code); } catch { continue; }
      if (!name || name === code) continue;
      const key = normText(name);
      /* 长度门槛：拉丁名 <3 字符 / 中日韩名 <2 字符的一律不要。
         两三个字母的"名字"（Chad 之外还有各种缩写）在长文本里必然误命中。 */
      if (isCJK(key) ? key.length < 2 : key.length < 3) continue;
      if (!byName.has(key)) byName.set(key, new Set());
      byName.get(key).add(code);
    }
  }
  /* 手工别名并进唯一表。别名与 ICU 名冲突时（比如别名把某国的俗名指到另一个码），
     以 ICU 为准，别名只在那个键还没被占用时补进去 —— 别让手写的东西覆盖 ICU。 */
  for (const [code, names] of Object.entries(ALIAS)) {
    for (const n of names) {
      const key = normText(n);
      if (!key) continue;
      if (byName.has(key)) {
        const set = byName.get(key);
        if (!set.has(code)) set.add(code);   // 变成多义，下面会降级成候选
        continue;
      }
      byName.set(key, new Set([code]));
    }
  }

  /* 同一个名字对到多个国家（Congo / Congo, The Democratic Republic / 刚果…）：
     名字本身分不清，就只能当候选，不能当依据。降级成 AMBIGUOUS_NAMES。 */
  const unique = new Map(), ambiguous = new Map();
  for (const [key, set] of byName) {
    if (set.size === 1) unique.set(key, [...set][0]);
    else ambiguous.set(key, [...set]);
  }

  /* ── 跨语言造出来的「假唯一」────────────────────────────────────────────
     这是把 18 个语言的 ICU 名并成一张表才有的坑：某个国家在**某一个语言**里
     叫得特别短，其他语言都带限定词，于是这个短名在表里"只对到一个国家"，
     被当成确定依据 —— 而它实际上指的是两个国家。
     实测：es 把 CG 就叫 "Congo"，pl 叫 "Kongo"，ru 叫 "Конго"；
     而 CD 在每种语言里都是 "Congo-Kinshasa" / "República Democrática del Congo"
     / "ДР Конго"。结果裸写 "Congo" 会被判成刚果（布），且是 certain。
     这类词没法用规则推（"niger" 也前缀于 "nigeria"，但它俩真是两个国家，
     且 Niger 是该国正式国名，不该降级），只能显式列出来。 */
  for (const [key, codes] of Object.entries(HARD_AMBIGUOUS)) {
    const k = normText(key);
    if (!k) continue;
    unique.delete(k);
    ambiguous.set(k, codes);
  }
  /* 长名优先：'Niger' 必须在 'Nigeria' 之后试，否则 Nigeria 会被判成尼日尔。
     拉丁名靠词边界其实也能挡住，但中文名没有词边界，只能靠最长优先。 */
  const keys = [...unique.keys()].sort((a, b) => b.length - a.length);

  const broken = [];
  for (const [name, code] of Object.entries(MUST_RESOLVE)) {
    const got = unique.get(name);
    if (got !== code) broken.push(`${name}: 期望 ${code}，实际 ${got || (ambiguous.has(name) ? '多义 ' + ambiguous.get(name).join('/') : '缺失')}`);
  }
  if (broken.length) {
    throw new Error(`国家名表自检失败（ICU 版本变化？）：${broken.join('；')}`);
  }

  DICT = { unique, ambiguous, keys, codes };
  return DICT;
}

/* ── 归一化 ────────────────────────────────────────────────────────────────
 * NFKC 很重要：全角「Ｃｈｉｎａ」、带圈字母、异体逗号，名录从 Excel 导出来
 * 什么形状都有。不做 NFKC，一个全角冒号就能让所有判据失效。
 */
export function normText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[\u3000\s]+/g, ' ')
    .trim()
    .toLowerCase();
}

/* ── 电话区号 ────────────────────────────────────────────────────────────
 * 只收带 + 号的写法：纯数字串（如 8613712345678）在名录里经常是流水号，
 * 当成电话会制造假阳性。+1 与 +7 本身跨多国，只给候选不给结论。 */
const PHONE = [
  ['86', ['CN']], ['44', ['GB']], ['49', ['DE']], ['33', ['FR']], ['81', ['JP']],
  ['82', ['KR']], ['91', ['IN']], ['61', ['AU']], ['55', ['BR']], ['52', ['MX']],
  ['39', ['IT']], ['34', ['ES']], ['31', ['NL']], ['48', ['PL']], ['90', ['TR']],
  ['84', ['VN']], ['66', ['TH']], ['65', ['SG']], ['60', ['MY']], ['62', ['ID']],
  ['63', ['PH']], ['27', ['ZA']], ['20', ['EG']], ['971', ['AE']], ['966', ['SA']],
  ['1', ['US', 'CA']], ['7', ['RU', 'KZ']],
];

/* ── 邮编风格 ────────────────────────────────────────────────────────────
 * 只收"格式本身就很有辨识度"的两种，其余一律不进。
 * 中国 6 位数字和俄罗斯撞（都是 6 位），所以只给很低的权重，够不上定论。 */
const POSTCODE = [
  { re: /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i, codes: ['GB'], weight: WEIGHT.postcodeStrong, note: '英国邮编格式' },
  { re: /\b\d{4}\s?[A-Z]{2}\b/, codes: ['NL'], weight: WEIGHT.postcodeStrong, note: '荷兰邮编格式（4 位数字+2 字母）' },
  { re: /\b\d{6}\b/, codes: ['CN'], weight: WEIGHT.postcodeWeak, note: '6 位数字（中国/俄罗斯都用，单独不足以定论）' },
];

/* ── 中国省市 ────────────────────────────────────────────────────────────
 * 中文没有词边界，只能做子串包含。为了减少"名字里带地名"的误命中，
 * 长名优先，且命中后把匹配到的片段记进 evidence，人一眼能看出是误命中。 */
let CN_INDEX = null;
function cnIndex() {
  if (CN_INDEX) return CN_INDEX;
  const list = [];
  for (const p of CN_PROVINCES) {
    list.push({ kind: 'cnProvince', name: p.name, short: p.short, code: 'CN', weight: WEIGHT.cnProvince });
  }
  for (const s of CN_SAR) {
    list.push({ kind: 'cnSar', name: s.name, short: s.short, code: s.iso, weight: WEIGHT.cnSar });
  }
  for (const c of CN_CITIES) {
    list.push({ kind: 'cnCity', name: c.name, short: c.short, code: 'CN', weight: WEIGHT.cnCity });
  }
  /* 长名优先：「连云港」要先于「连云」类短名试；同名短名（如「吉林」既是省也是市）
     都保留，两条证据同码，不会互相打架。 */
  list.sort((a, b) => b.name.length - a.name.length);
  CN_INDEX = list;
  return list;
}

/* 拉丁名必须按"整词"命中：'chad' 不能命中 'Chadstone'，'niger' 不能命中 'Nigeria'。
   中文没有词边界，只能子串。这条差异是两类语言的根本区别，不是可以统一的地方。 */
const RE_CACHE = new Map();
function hitIndex(hay, key) {
  if (isCJK(key)) return hay.indexOf(key);
  let re = RE_CACHE.get(key);
  if (!re) {
    re = new RegExp(`(?<![a-z])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`);
    RE_CACHE.set(key, re);
  }
  const m = re.exec(hay);
  return m ? m.index : -1;
}

const FIELDS = ['country_code', 'country', 'province', 'city', 'address', 'phone', 'name'];

function collect(input) {
  const ev = [];
  const push = (e) => {
    // 同一个 (code, source, field) 只留权重最高的一条，避免同一段文字被重复计分
    const key = `${e.code}|${e.source}|${e.field}`;
    const hit = ev.find(x => `${x.code}|${x.source}|${x.field}` === key);
    if (hit) { if (e.weight > hit.weight) Object.assign(hit, e); return; }
    ev.push(e);
  };

  const fields = {};
  for (const f of FIELDS) {
    const v = typeof input === 'string' && f === 'address' ? input : input?.[f];
    if (v != null && String(v).trim()) fields[f] = String(v);
  }

  /* L1：country_code 直接给了 ISO-2。这是最强的证据 —— 有人在录入时已经判过了。 */
  if (fields.country_code) {
    const m = fields.country_code.trim().toUpperCase().match(/^([A-Z]{2})$/);
    if (m && buildDict().codes.includes(m[1])) {
      push({ source: 'field:code', field: 'country_code', code: m[1], weight: WEIGHT.fieldCode, match: m[1], note: 'country_code 字段就是 ISO 两位代码' });
    }
  }

  /* L2 / L3：国家名。分字段做，evidence 里能看出是"地址里写的"还是"国家字段写的" */
  const dict = buildDict();
  for (const [field, raw] of Object.entries(fields)) {
    if (field === 'country_code') continue;
    const hay = normText(raw);
    if (!hay) continue;
    const fieldBoost = field === 'country' ? WEIGHT.fieldCountry : 0;
    const taken = [];   // 已匹配的区间，避免「中国香港」里「中国」再算一次
    for (const key of dict.keys) {
      const idx = hitIndex(hay, key);
      if (idx < 0) continue;
      if (taken.some(([s, e]) => idx >= s && idx < e)) continue;
      const code = dict.unique.get(key);
      taken.push([idx, idx + key.length]);
      push({
        source: field === 'country' ? 'field:country' : 'text:name',
        field,
        code,
        weight: Math.max(fieldBoost, isCJK(key) ? WEIGHT.nameCJK : WEIGHT.nameLatin),
        match: key,
        note: `国家名「${key}」出现在${FIELD_CN[field]}`,
      });
    }
    /* 分不清的国家名（刚果、几内亚一类）只进候选，不进结论 */
    for (const [key, codes] of dict.ambiguous) {
      if (!hay.includes(key)) continue;
      for (const code of codes) {
        push({ source: 'text:ambiguous-name', field, code, weight: 0.3, match: key, note: `「${key}」对应多个国家，只能当候选` });
      }
    }
  }

  /* L4：中国省市。中文地名在地址里是子串，命中即"这个地址在中国" */
  for (const [field, raw] of Object.entries(fields)) {
    if (field === 'country_code') continue;
    const hay = normText(raw);
    if (!hay) continue;
    for (const item of cnIndex()) {
      const form = hay.includes(normText(item.name)) ? item.name
        : (item.short && hay.includes(normText(item.short)) ? item.short : null);
      if (!form) continue;
      push({
        source: 'text:cn-division',
        field,
        code: item.code,
        weight: item.weight,
        match: form,
        note: `${kindCN[item.kind]}「${form}」在名录内`,
      });
      break;   // 一个字段命中一个地名就够，不叠加
    }
  }

  /* L5：电话区号。只认 +号写法 */
  for (const [field, raw] of Object.entries(fields)) {
    const t = String(raw).replace(/\s|-|\(|\)/g, '');
    const m = t.match(/\+\d{1,4}/);
    if (!m) continue;
    const digits = m[0].slice(1);
    /* 长号优先：+86 不能被 +8 之类前缀抢走 */
    const hit = PHONE.slice().sort((a, b) => b[0].length - a[0].length).find(([cc]) => digits.startsWith(cc));
    if (!hit) continue;
    const [cc, codes] = hit;
    for (const code of codes) {
      push({
        source: 'text:phone',
        field,
        code,
        weight: codes.length > 1 ? 0.3 : WEIGHT.phone,
        match: `+${cc}`,
        note: codes.length > 1 ? `区号 +${cc} 对应 ${codes.join('/')}，分不清` : `电话区号 +${cc}`,
      });
    }
  }

  /* L6：邮编风格。弱证据，只累分不定论 */
  for (const [field, raw] of Object.entries(fields)) {
    if (!['address', 'province', 'city'].includes(field)) continue;
    const s = String(raw).normalize('NFKC');
    for (const p of POSTCODE) {
      const m = s.match(p.re);
      if (!m) continue;
      for (const code of p.codes) {
        push({ source: 'text:postcode', field, code, weight: p.weight, match: m[0], note: p.note });
      }
    }
  }

  return { evidence: ev, fields };
}

const FIELD_CN = { country_code: '国家代码字段', country: '国家字段', province: '省份字段', city: '城市字段', address: '地址', phone: '电话', name: '公司名' };
const kindCN = { cnProvince: '省级行政区', cnCity: '地级行政区', cnSar: '特别行政区/台湾' };

function labelOf(code, locale = 'zh') {
  try {
    const n = new Intl.DisplayNames([locale], { type: 'region' }).of(code);
    return n && n !== code ? n : code;
  } catch { return code; }
}

/**
 * 这个两位代码是不是「可以写进库」的现行国家代码。
 *
 * 不能用 countryLabel() 来判断 —— Intl.DisplayNames 对已废止代码照样能出名字
 * （DD → Germany、SU → Russia、YU → Serbia、AN → Curaçao…），
 * 拿"能出名字"当"合法"，就会把东德、苏联这些过时值写进 country_code。
 */
export function isIsoCountry(code) {
  const c = String(code || '').toUpperCase();
  return /^[A-Z]{2}$/.test(c) && buildDict().codes.includes(c);
}

/** 展示用国家名。港澳台按「中国香港/中国澳门/中国台湾」显示，但代码仍是 ISO。 */
export function countryLabel(code) {
  const c = String(code || '').toUpperCase();
  if (!c) return '';
  if (c === 'HK') return '中国香港';
  if (c === 'MO') return '中国澳门';
  if (c === 'TW') return '中国台湾';
  return labelOf(c);
}

/**
 * 主入口。
 * @param {string|{address?:string,city?:string,province?:string,country?:string,country_code?:string,phone?:string,name?:string}} input
 * @returns {{code:string|null,label:string,score:number,verdict:string,evidence:Array,candidates:Array}}
 */
export function guessCountry(input) {
  const { evidence } = collect(input);

  /* 「中国香港」这类复合写法：既有"中国"又有"香港"。
     分数算下来两者咬得很近，会被判成 ambiguous —— 但那不是分不清，是已经说清了。
     规则：只要命中了港澳台地区名，就丢掉"泛称中国"那条证据，别再让它来搅局。
     （只丢泛称，不丢「山东省」这种具体的省级证据 —— 那种情况下两者同码，本来就不冲突。） */
  const hasSar = evidence.some(e => e.source === 'text:cn-division' && ['HK', 'MO', 'TW'].includes(e.code));
  const kept = hasSar
    ? evidence.filter(e => !(e.code === 'CN' && e.source === 'text:name' && GENERIC_CN_NAMES.has(String(e.match))))
    : evidence;

  /* 按国家累分。同一来源在同一国家上不重复累加（上面 push 已按 code|source|field 去重），
     但不同来源可以叠加 —— 「省名 + 电话区号 + 邮编」三条同指 CN 才叫真的可信。 */
  const score = new Map();
  for (const e of kept) score.set(e.code, (score.get(e.code) || 0) + e.weight);

  const ranked = [...score.entries()]
    .map(([code, s]) => ({ code, score: Math.round(s * 1000) / 1000 }))
    .sort((a, b) => b.score - a.score);

  const empty = { code: null, label: '', score: 0, verdict: 'unknown', candidates: [], evidence: kept };

  if (!ranked.length) {
    return { ...empty, reason: '地址与字段里没有任何能指向国家的线索' };
  }

  const top = ranked[0];
  const second = ranked[1] || null;
  const volatile = { code: top.code, label: countryLabel(top.code), score: top.score, candidates: ranked.slice(0, 4), evidence: kept };

  /* ambiguous 一律把 code 置空。理由：调用方写库时只看 code 是很常见的写法，
     留着"分数最高的那个"迟早会被人当成结论写进 country_code。
     候选留在 candidates 里，人要看得到，但机器不能直接拿去写。 */
  if (second && top.score - second.score < THRESHOLD.margin) {
    return {
      ...volatile, code: null, label: '', verdict: 'ambiguous',
      reason: `${countryLabel(top.code)} 与 ${countryLabel(second.code)} 的证据分不开（${top.score} vs ${second.score}）`,
    };
  }
  /* 只有弱证据（邮编风格之类），够不上定论。 */
  if (top.score < THRESHOLD.decide) {
    return {
      ...volatile, code: null, label: '', verdict: 'ambiguous',
      reason: `最强证据仅 ${top.score} 分，属于弱判据，不足以定国家`,
    };
  }
  /* 「有明确的结构性证据」有两种情况，二者不等价：
     ① 分数累到 1.0 —— 至少两条独立证据同指一国（省名 + 电话 / 国名 + 区号）；
     ② 有一条**结构化字段**证据 —— country 或 country_code 字段写明了国家。
        这是人主动录入的，不是从一段地址文本里猜出来的，即使只有一条也该算确定。
     反过来，"地址里出现了某个国家名"只是文本命中，一条就判 certain 会硬认。 */
  const hasExplicitField = kept.some(e => e.source === 'field:code' || e.source === 'field:country');
  if (top.score >= THRESHOLD.certain || hasExplicitField) {
    return { ...volatile, verdict: 'certain', reason: hasExplicitField ? '国家字段里写明了国家' : '有多条独立证据同指一国' };
  }
  return { ...volatile, verdict: 'likely', reason: '证据指向明确，但强度不足以称为确定' };
}

/** 把结果压成一行中文，给界面直接用。 */
export function describeGuess(r) {
  if (!r) return '';
  /* 分不清的时候要说清「是哪几个分不清」。只说"无法判断"，
     用户看到一条写着 Congo 的客户被判不出来，只会以为引擎是坏的。
     另外要按 note 去重：同一个「congo」在 address 和 name 各命中一次、
     每个候选国各记一条，不去重就会看到同一句话重复三遍。 */
  if (r.verdict === 'ambiguous' || !r.code) {
    const cands = [...new Set((r.candidates || []).map(c => countryLabel(c.code)).filter(Boolean))];
    if (cands.length > 1) return `分不清（${cands.join(' / ')}）`;
    return cands.length === 1 ? `${cands[0]}（证据太弱，不敢定）` : '无法判断';
  }
  const head = `${r.label}（${r.code}）`;
  /* 一句话说明里只讲"为什么是这个国家"，所以两步收口：
     ① 只留结论国自己的证据 —— 分不清时已提前返回，这里出现别国证据只会误导；
     ② 同类判据（同一 source）只留权重最高的一条，并把命中的字段列全。
        否则「上海」在公司名、城市、地址各命中一次，界面上就是三句一模一样的话。 */
  const groups = new Map();
  for (const e of r.evidence) {
    if (!e.note || e.code !== r.code) continue;
    const g = groups.get(e.source) || { note: e.note, weight: -1, fields: [] };
    if (e.weight > g.weight) { g.note = e.note; g.weight = e.weight; }
    const f = FIELD_CN[e.field] || e.field;
    if (f && !g.fields.includes(f)) g.fields.push(f);
    groups.set(e.source, g);
  }
  const notes = [...groups.values()]
    .sort((a, b) => b.weight - a.weight)
    .map(g => (g.fields.length > 1 ? `${g.note}（${g.fields.join('、')}）` : g.note));
  return notes.length ? `${head} —— ${notes.slice(0, 3).join('；')}` : head;
}
