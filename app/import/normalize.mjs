/* Field normalisation for imported tables.
 *
 * The rule for this file: never invent a value. A cell that says 未公开 is
 * absent data, not the string "未公开" — 470 rows of a real customer export
 * carried that placeholder in 8 of 20 columns, and writing it through would
 * poison every downstream filter (has_email=true on a company with no email,
 * country="未公开", founded_year=NaN).
 *
 * Everything here is deterministic and offline. The model's job (see
 * column-map.mjs) is only to decide *which column means what*; the cleaning
 * rules stay in code so the same input always produces the same output and a
 * support engineer can explain any value.
 */
'use strict';

/* ---------------------------------------------------------------- values --- */

/** Placeholders that mean "no value". Matched against the whole trimmed cell,
 *  case-insensitively — "无" is a placeholder, "无锡" is a city, and the
 *  difference has to survive. */
const PLACEHOLDER_RE = new RegExp(
  '^(?:' + [
    '未公开', '未提供', '未披露', '未填写', '未知', '不详', '待补充', '待确认', '暂无', '无', '没有',
    '保密', '不公开', '空', '略',
    'n/?a', 'na', 'n\\.a\\.?', 'none', 'null', 'nil', 'unknown', 'not\\s+disclosed',
    'not\\s+available', 'not\\s+applicable', 'tbd', 'tbc', 'to\\s+be\\s+confirmed',
    '-{1,3}', '—+', '–+', '/', '\\\\', '\\.{2,}', 'x{2,}'
  ].join('|') + ')$',
  'i'
);

export function isPlaceholder(v) {
  if (v == null) return true;
  const s = String(v).replace(/[\u200b-\u200f\ufeff]/g, '').trim();
  if (s === '') return true;
  return PLACEHOLDER_RE.test(s);
}

/** Trim, collapse runs of whitespace, drop zero-width junk and stray control
 *  characters. Does NOT translate full-width digits or punctuation: a company
 *  legally named 「（株）山田」 must keep its characters. */
export function cleanText(v) {
  if (isPlaceholder(v)) return null;
  let s = String(v)
    .replace(/[\u200b-\u200f\ufeff]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/^[,;:、，；：\s]+|[,;:、，；：\s]+$/g, '');
  return s === '' ? null : s;
}

/* --------------------------------------------------------------- country --- */

/* Codes whose label in this product must not be the bare region name. The
 * China-territory ones are a hard rule for how we write these regions, and the
 * rest are the spellings the 98k-record production table already uses, so new
 * imports stay consistent with existing rows instead of creating a second
 * spelling of Turkey. */
const LABEL_OVERRIDE = {
  CN: 'China', GB: 'United Kingdom', US: 'United States', RU: 'Russia',
  TR: 'Turkey', CZ: 'Czech Republic', KR: 'South Korea', VN: 'Vietnam',
  TW: '中国台湾', HK: '中国香港', MO: '中国澳门'
};

/* Colloquial / historical / Chinese spellings the ICU table will not have.
 * The English half matters more than it looks: ICU renamed several regions in
 * recent CLDR versions, so a perfectly ordinary export that says "Turkey" or
 * "Czechia" does not match ICU's "Türkiye" / "Czechia" pair one-to-one. The
 * first version of this file only had ICU names and mapped 391 of 470 real
 * rows — every Turkish company in the sample came back with no country. */
const ALIAS = {
  // renamed regions: every spelling you will actually meet in the wild
  'turkey': 'TR', 'türkiye': 'TR', 'turkiye': 'TR',
  'czech republic': 'CZ', 'czechia': 'CZ', 'czech': 'CZ',
  'swaziland': 'SZ', 'macedonia': 'MK', 'burma': 'MM', 'cape verde': 'CV',
  'ivory coast': 'CI', "cote d'ivoire": 'CI', 'east timor': 'TL', 'holland': 'NL',
  'the netherlands': 'NL', 'russia': 'RU', 'russian federation': 'RU',
  'south korea': 'KR', 'korea': 'KR', 'republic of korea': 'KR', 'north korea': 'KP',
  'viet nam': 'VN', 'laos': 'LA', 'syria': 'SY', 'moldova': 'MD', 'bolivia': 'BO',
  'vatican city': 'VA', 'brunei': 'BN', 'iran': 'IR', 'tanzania': 'TZ',
  // common short forms
  'usa': 'US', 'u.s.': 'US', 'u.s.a.': 'US', 'america': 'US',
  'united states of america': 'US', 'the united states': 'US',
  'uk': 'GB', 'u.k.': 'GB', 'great britain': 'GB', 'england': 'GB', 'scotland': 'GB',
  'wales': 'GB', 'northern ireland': 'GB', 'britain': 'GB',
  'uae': 'AE', 'emirates': 'AE', 'saudi': 'SA',
  // Chinese
  '中国': 'CN', '中华人民共和国': 'CN', '中国大陆': 'CN',
  '美国': 'US', '英国': 'GB', '德国': 'DE', '法国': 'FR', '意大利': 'IT', '西班牙': 'ES',
  '荷兰': 'NL', '日本': 'JP', '韩国': 'KR', '俄罗斯': 'RU', '土耳其': 'TR', '比利时': 'BE',
  '波兰': 'PL', '葡萄牙': 'PT', '希腊': 'GR', '印度': 'IN', '加拿大': 'CA', '巴西': 'BR',
  '墨西哥': 'MX', '澳大利亚': 'AU', '新西兰': 'NZ', '新加坡': 'SG', '马来西亚': 'MY',
  '泰国': 'TH', '越南': 'VN', '印尼': 'ID', '印度尼西亚': 'ID', '菲律宾': 'PH',
  '阿联酋': 'AE', '沙特阿拉伯': 'SA', '沙特': 'SA', '南非': 'ZA', '埃及': 'EG',
  '瑞士': 'CH', '奥地利': 'AT', '瑞典': 'SE', '挪威': 'NO', '丹麦': 'DK', '芬兰': 'FI',
  '爱尔兰': 'IE', '捷克': 'CZ', '匈牙利': 'HU', '罗马尼亚': 'RO', '乌克兰': 'UA',
  '以色列': 'IL', '阿根廷': 'AR', '智利': 'CL', '哥伦比亚': 'CO', '秘鲁': 'PE',
  '巴基斯坦': 'PK', '孟加拉国': 'BD', '中国香港': 'HK', '香港': 'HK',
  '中国台湾': 'TW', '台湾': 'TW', '中国澳门': 'MO', '澳门': 'MO'
};

/** ICU's canonical form for a two-letter region, or null.
 *  Intl.getCanonicalLocales('und-UK') -> 'und-GB', and 'und-AN' -> 'und-CW'.
 *  Non-canonical codes round-trip unchanged ('UK'->'GB' but 'ZZ'->'ZZ'), so
 *  comparing against the input is what actually validates membership. */
function canonicalRegion(code) {
  try {
    const out = Intl.getCanonicalLocales('und-' + code)[0];
    if (!out) return null;
    const c = out.slice(4);
    return /^[A-Z]{2}$/.test(c) ? c : null;
  } catch {
    return null;
  }
}

let REGION_INDEX = null;
function regionIndex() {
  if (REGION_INDEX) return REGION_INDEX;
  const idx = new Map();
  const en = new Intl.DisplayNames(['en'], { type: 'region' });
  const zh = new Intl.DisplayNames(['zh'], { type: 'region' });
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const raw = String.fromCharCode(a, b);
      const code = canonicalRegion(raw);
      if (code !== raw) continue; // deprecated alias such as UK/AN/SU/CS
      if (raw === 'ZZ') continue;
      for (const dn of [en, zh]) {
        let name = '';
        try { name = dn.of(code) || ''; } catch { name = ''; }
        if (!name || name === code) continue;
        const key = name.toLowerCase();
        if (!idx.has(key)) idx.set(key, code);
      }
    }
  }
  // The spellings this product already uses in its 98k-record table win over
  // ICU's current naming, so a new import does not create a second spelling of
  // the same country.
  for (const [code, label] of Object.entries(LABEL_OVERRIDE)) idx.set(label.toLowerCase(), code);
  for (const [k, v] of Object.entries(ALIAS)) idx.set(k.toLowerCase(), v);
  REGION_INDEX = idx;
  return idx;
}

const ISO_RE = /^[A-Za-z]{2}$/;

/** Resolve a country cell to { code, label, confidence }.
 *
 *  Real exports put junk here: "Turkey, İstanbul", "İstanbul / Turkey",
 *  "德国（Germany）", "Made in China". We try the whole cell, then each
 *  comma/slash/parenthesis segment, then give up with confidence 0 — an
 *  unresolved country is better than a wrong one. */
export function resolveCountry(v) {
  const s = cleanText(v);
  if (!s) return { code: null, label: null, confidence: 0 };
  const idx = regionIndex();

  if (ISO_RE.test(s)) {
    const canon = canonicalRegion(s.toUpperCase());
    if (canon && canon === s.toUpperCase()) {
      const label = labelFor(canon);
      if (label) return { code: canon, label, confidence: 0.95 };
    }
    // "UK" / "SU" are not canonical: fall through to the alias table below.
    const alias = idx.get(s.toLowerCase());
    if (alias) return { code: alias, label: labelFor(alias), confidence: 0.9 };
  }

  const tryKey = (t) => {
    const k = t.toLowerCase().replace(/\s+/g, ' ').trim();
    const code = idx.get(k);
    return code || null;
  };

  const whole = tryKey(s);
  if (whole) return { code: whole, label: labelFor(whole), confidence: 1 };

  const segments = s
    .split(/[,，/|;；()（）\[\]【】]+/)
    .map(x => x.trim())
    .filter(Boolean);
  for (const seg of segments) {
    const code = tryKey(seg);
    if (code) return { code, label: labelFor(code), confidence: 0.8 };
  }

  // "Made in Germany" / "德国制造" — last resort, longest alias contained.
  let best = null;
  const lower = s.toLowerCase();
  for (const [k, code] of idx) {
    if (k.length >= 4 && lower.includes(k) && (!best || k.length > best[0].length)) best = [k, code];
  }
  if (best) return { code: best[1], label: labelFor(best[1]), confidence: 0.5 };

  return { code: null, label: null, confidence: 0 };
}

function labelFor(code) {
  if (!code) return null;
  if (LABEL_OVERRIDE[code]) return LABEL_OVERRIDE[code];
  try {
    const n = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
    return n && n !== code ? n : null;
  } catch {
    return null;
  }
}

/* --------------------------------------------------------------- website --- */

const TLD_RE = /\.(?:[a-z]{2,63}|xn--[a-z0-9-]{2,})\b/i;

/** Normalise a website cell to { url, domain }.
 *
 *  domain is the dedupe key, so it is lowercased, without "www." and without
 *  scheme/path. url keeps https:// and the path, because
 *  https://x.com/en/products is a better landing page than x.com.
 *
 *  Rejects anything without a plausible TLD: social handles ("@brand"),
 *  marketplaces without a path ("alibaba.com" is a B2B portal, still kept —
 *  the caller decides), and pure text.
 */
export function normalizeWebsite(v) {
  const s = cleanText(v);
  if (!s) return { url: null, domain: null };
  // A cell may hold several URLs; take the first that parses.
  const candidates = s.split(/[\s,;，；|]+/).filter(Boolean);
  for (const cand of candidates) {
    let t = cand.replace(/^[<("']+|[>)"'.,;]+$/g, '');
    if (!/^(https?:\/\/)/i.test(t)) {
      if (!TLD_RE.test(t)) continue;
      t = 'https://' + t.replace(/^\/+/, '');
    }
    let u;
    try { u = new URL(t); } catch { continue; }
    if (!/^(https?:)$/.test(u.protocol)) continue;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!TLD_RE.test(host)) continue;
    const domain = host.replace(/^www\./, '');
    return { url: u.toString(), domain };
  }
  return { url: null, domain: null };
}

/* ---------------------------------------------------------------- people --- */

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/gi;

/** All distinct emails in a cell, lowercased, placeholder-safe.
 *  Guards against the classic ingest bug of accepting "name@domain" (no TLD)
 *  and against image filenames that happen to contain an @. */
export function extractEmails(v) {
  const s = cleanText(v);
  if (!s) return [];
  const out = new Set();
  for (const m of s.match(EMAIL_RE) || []) {
    const e = m.toLowerCase().replace(/\.$/, '');
    if (/\.(png|jpe?g|gif|webp|svg)$/i.test(e)) continue;
    out.add(e);
  }
  return [...out];
}

/** Phone numbers: keep digits, a leading +, and separators people actually
 *  type. Rejects anything with fewer than 7 digits (years, postcodes, SKUs). */
export function extractPhones(v) {
  const s = cleanText(v);
  if (!s) return [];
  const out = new Set();
  const chunks = s.split(/[,;，；/、|]+|(?:\bor\b)|(?:\band\b)/i);
  for (const chunk of chunks) {
    const t = chunk.trim();
    if (!t) continue;
    if (!/^[+(]?[\d\s()+\-.]{6,}$/.test(t)) continue;
    const digits = t.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 18) continue;
    out.add(t.replace(/[\s.]/g, ' ').replace(/\s+/g, ' ').trim());
  }
  return [...out];
}

/* ------------------------------------------------------------------ misc --- */

/** 4-digit year in a plausible range, or null. Handles "est. 1998",
 *  "1998年", "01/1998", 1998 (number from xlsx). */
export function parseYear(v) {
  const s = cleanText(v);
  if (!s) return null;
  // Excel 把日期存成「1899-12-30 起的天数」。整列 5 位数（41858 = 2014）
  // 如果直接 regex 抓年份会得到 4185 或扑空，必须先按日期解释。
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial >= 20000 && serial <= 60000) {
      const ms = Date.UTC(1899, 11, 30) + serial * 86400000;
      const d = new Date(ms);
      const yy = d.getUTCFullYear();
      if (yy >= 1900 && yy <= new Date().getUTCFullYear() + 1) return yy;
    }
  }
  // 日期型字符串（2014-08-15 / 2014/8/15）优先取最前面的 4 位数，它一定是年。
  const iso = /^\s*(1[89]\d{2}|20\d{2})[-/.年]/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    return y >= 1800 && y <= new Date().getFullYear() + 1 ? y : null;
  }
  const m = /(1[89]\d{2}|20\d{2})/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const now = new Date().getFullYear();
  if (y < 1800 || y > now + 1) return null;
  return y;
}

/** Split a multi-value cell ("宠物食品、用品 / 玩具") into a clean list. */
export function splitList(v, { max = 20 } = {}) {
  const s = cleanText(v);
  if (!s) return [];
  const parts = s
    .split(/[、,;，；/|]+|\s{2,}/)
    .map(x => x.trim())
    .filter(x => x && !isPlaceholder(x));
  return [...new Set(parts)].slice(0, max);
}

/* Business-type vocabulary shared by the importer, the supplier centre and the
 * opportunity scoring. Kept as codes so reports can group without string
 * matching on five spellings of "manufacturer". */
const TYPE_RULES = [
  ['manufacturer', /(制造|生产|工厂|厂家|工厂店|代工|oem|odm|manufactur|factory|producer|produce|maker|fabricat|mill\b)/i],
  ['trader', /(贸易|进出口|外贸|商贸|经销|trading|trader|import|export|commercial|sourcing)/i],
  ['distributor', /(批发|分销|代理|经销商|wholesal|distribut|reseller|dealer)/i],
  ['retailer', /(零售|连锁|门店|商超|宠物店|retail|store|shop|chain|supermarket)/i],
  ['brand', /(品牌|brand|label|house of)/i],
  ['ecommerce', /(电商|网店|跨境|amazon|shopify|ebay|etsy|alibaba|tmall|jd\.com)/i],
  ['service', /(服务|咨询|设计|物流|仓储|检测|认证|service|consult|logistic|agency|studio|lab\b)/i]
];

export function classifyBusinessType(...texts) {
  const hay = texts.filter(Boolean).map(String).join(' ');
  if (!hay.trim()) return null;
  for (const [code, re] of TYPE_RULES) if (re.test(hay)) return code;
  return null;
}

/* ------------------------------------------------------------------ rows --- */

/** Normalise one raw row given a column mapping, and report what had to be
 *  thrown away. `issues` are user-visible; nothing is silently dropped. */
export function normalizeRow(raw, mapping) {
  const issues = [];
  const get = (field) => {
    const idx = mapping[field];
    if (idx == null || idx < 0) return null;
    return raw[idx];
  };

  const name = cleanText(get('name'));
  const nameEn = cleanText(get('name_en'));
  if (!name && !nameEn) issues.push('缺少公司名称');

  const country = resolveCountry(get('country'));
  const site = normalizeWebsite(get('website'));

  const emails = [
    ...extractEmails(get('email')),
    ...extractEmails(get('phone')),
    ...extractEmails(get('description'))
  ];
  const phones = [
    ...extractPhones(get('phone')),
    ...extractPhones(get('address'))
  ];

  const founded = parseYear(get('founded_year'));

  const cityRaw = cleanText(get('city'));
  const address = cleanText(get('address'));
  // "Turkey, İstanbul" in a 省份城市 column is a country, not a city.
  let city = cityRaw;
  let province = null;
  if (cityRaw) {
    const segs = cityRaw.split(/[,，/]+/).map(s => s.trim()).filter(Boolean);
    const rest = segs.filter(seg => resolveCountry(seg).code == null);
    if (rest.length && rest.length < segs.length) {
      const last = rest[rest.length - 1];
      if (rest.length >= 2) province = rest[0];
      city = last;
    } else if (segs.length >= 2) {
      province = segs[0];
      city = segs[segs.length - 1];
    }
  }

  const rec = {
    name: name || nameEn,
    name_en: nameEn || null,
    name_local: cleanText(get('name_local')),
    country: country.label,
    country_code: country.code,
    province,
    city,
    address,
    website: site.url,
    domain: site.domain,
    business_type: classifyBusinessType(get('business_type'), get('categories'), get('description')),
    // 保持数组：accounts.categories 是 text[]。展示时再 join，
    // 否则提交环节会把字符串写进数组列。
    categories: splitList(get('categories')),
    description: cleanText(get('description')),
    founded_year: founded,
    employee_count: cleanText(get('employee_count')),
    annual_revenue: cleanText(get('annual_revenue')),
    emails,
    phones,
    contacts: [],
    issues
  };

  const contactName = cleanText(get('contact_name'));
  if (contactName || emails.length || phones.length) {
    rec.contacts.push({
      name: contactName,
      title: cleanText(get('contact_title')),
      email: emails[0] || null,
      phone: phones[0] || null
    });
  }

  if (!rec.country_code && cleanText(get('country'))) {
    issues.push(`国家无法识别：「${cleanText(get('country'))}」`);
  }
  if (rec.website && /alibaba|made-in-china|globalsources|1688|taobao|tmall/i.test(rec.domain || '')) {
    issues.push('网站是 B2B 平台页面，不是企业自有域名');
  }
  return rec;
}
