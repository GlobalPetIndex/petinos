/**
 * 多货币与汇率：纯函数，不碰网络也不碰 DB。
 *
 * 三条不可退让的规则，都是踩过坑才写的：
 *  ① 缺汇率必须抛错，绝不能静默按 1:1 换算 —— 把 CNY 当 USD 印到客户单上，
 *     比单证打不出来严重得多。
 *  ② 单据上的汇率必须「开单时冻结」，不能每次打印重算。否则同一张 PI
 *     今天和下周打印出的折合金额不一样，对账时无法解释。
 *  ③ 倒数与交叉汇率只在没有显式报价时才补 —— 先收集全部显式值，第二遍再补，
 *     否则「先到先占」会让显式值被倒数覆盖。
 */

/* 允许出现在单据上的币种。
   每加一个都必须确认 fx_rates 里拿得到它的显式边（062 的迁移末尾自检就是干这个的），
   否则 freezeFx() 会在开单时抛「缺少汇率」，把业务挡在半路。
   GBP / JPY 是 062 补进来的：前端下拉早就摆着 GBP，后端只认三种，选了就 500。 */
export const CURRENCIES = ['CNY', 'USD', 'EUR', 'GBP', 'JPY'];

/** 本位币。折算与库存货值都归到它，避免多币种直接相加。 */
export const BASE_CCY = 'CNY';

const CUR_SIGN = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥' };

export function normCcy(v, fallback = 'USD') {
  const s = String(v ?? '').trim().toUpperCase();
  if (!s) return fallback;
  return /^[A-Z]{3}$/.test(s) ? s : fallback;
}

export function curSign(c) {
  const k = normCcy(c, '');
  return CUR_SIGN[k] || (k ? k + ' ' : '$');
}

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round6 = n => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;

const k = (a, b) => `${a}->${b}`;

/**
 * 建全向汇率表。
 * @param {Array<{base:string, quote_ccy:string, rate:number}>} rows 只含「显式」报价
 * @returns {Map<string, number>} 键 `USD->CNY`，值 = 1 USD 换多少 CNY
 */
export function buildRates(rows = []) {
  const explicit = new Map();
  for (const r of rows) {
    const a = normCcy(r?.base, ''), b = normCcy(r?.quote_ccy, '');
    const v = Number(r?.rate);
    if (!a || !b || a === b || !(v > 0)) continue;
    explicit.set(k(a, b), v);
  }

  const out = new Map(explicit);

  /* 第二遍：倒数。显式反向价优先，绝不被 1/v 盖掉。 */
  for (const [pair, v] of explicit) {
    const [a, b] = pair.split('->');
    const rev = k(b, a);
    if (!out.has(rev)) out.set(rev, round6(1 / v));
  }

  /* 第三遍：经 USD 交叉。只补还缺的边，不覆盖已有值。 */
  const ccy = new Set();
  for (const pair of explicit.keys()) { const [a, b] = pair.split('->'); ccy.add(a); ccy.add(b); }
  for (const a of ccy) {
    for (const b of ccy) {
      if (a === b || out.has(k(a, b))) continue;
      const toUsd = a === 'USD' ? 1 : out.get(k(a, 'USD'));
      const fromUsd = b === 'USD' ? 1 : out.get(k('USD', b));
      if (toUsd > 0 && fromUsd > 0) out.set(k(a, b), round6(toUsd * fromUsd));
    }
  }
  return out;
}

/**
 * 换算。缺哪条边就抛哪条边，绝不回落原值。
 */
export function convert(amount, from, to, rates) {
  const a = normCcy(from), b = normCcy(to);
  const n = Number(amount);
  if (!Number.isFinite(n)) throw new Error(`金额不是数字：${amount}`);
  if (a === b) return round2(n);
  const r = rates instanceof Map ? rates.get(k(a, b)) : null;
  if (!(r > 0)) throw new Error(`缺少汇率 ${a}->${b}，请先刷新汇率或手工设定`);
  return round2(n * r);
}

/** 1 单位 from 换多少 to。用于把汇率本身印到单据上。 */
export function rateOf(from, to, rates) {
  const a = normCcy(from), b = normCcy(to);
  if (a === b) return 1;
  const r = rates instanceof Map ? rates.get(k(a, b)) : null;
  return r > 0 ? r : null;
}

/** 今天与汇率日的天数差（汇率日可能在未来，返回负数）。 */
export function ageDays(asOf, today = new Date()) {
  if (!asOf) return null;
  const d = new Date(String(asOf).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  const t = new Date(today.toISOString().slice(0, 10) + 'T00:00:00Z');
  return Math.round((t - d) / 86400000);
}

/** 超过 maxDays 未更新即视为陈旧。周末不报警：周一的汇率日本来就是上周五。 */
export function isStale(asOf, today = new Date(), maxDays = 5) {
  const n = ageDays(asOf, today);
  return n == null ? true : n > maxDays;
}

/**
 * 开单冻结：把「单据币种 → 本位币」的汇率与汇率日一起钉下来。
 * 已冻结的单据再次打印必须原样返回，不重新取价。
 */
export function freezeFx(docCcy, rates, meta = {}) {
  const ccy = normCcy(docCcy);
  const rate = rateOf(ccy, BASE_CCY, rates);
  if (!(rate > 0)) throw new Error(`缺少汇率 ${ccy}->${BASE_CCY}，无法开单；请先刷新汇率`);
  return {
    fx_base: BASE_CCY,
    fx_rate: round6(rate),
    fx_as_of: meta.as_of || null,
    fx_source: meta.source || 'system',
  };
}

export function fmtMoney(amount, ccy, opts = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  const digits = opts.digits != null ? opts.digits : 2;
  const s = Math.abs(n).toLocaleString(opts.locale || 'en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
  return `${n < 0 ? '-' : ''}${curSign(ccy)}${s}`;
}

/** 把三家免费源归一到「以 USD 为基准的显式报价」。取不到就返回空数组。 */
export function parseFxPayload(json) {
  if (!json || typeof json !== 'object') return { rows: [], as_of: null, source: '' };
  const out = [];
  let asOf = null, source = '';

  // frankfurter.dev / frankfurter.app：{ base:'USD', date:'2026-11-01', rates:{CNY:7.1} }
  if (json.rates && (json.base || json.amount != null)) {
    const base = normCcy(json.base || 'USD');
    asOf = json.date || null;
    source = 'frankfurter';
    for (const [c, v] of Object.entries(json.rates)) {
      if (CURRENCIES.includes(normCcy(c, ''))) out.push({ base, quote_ccy: normCcy(c), rate: Number(v) });
    }
    return { rows: out, as_of: asOf, source };
  }

  // open.er-api.com：{ result:'success', time_last_update_unix, rates:{CNY:7.1} }
  if (json.result === 'success' && json.rates) {
    const base = normCcy(json.base_code || 'USD');
    asOf = json.time_last_update_utc ? new Date(json.time_last_update_utc).toISOString().slice(0, 10) : null;
    source = 'er-api';
    for (const [c, v] of Object.entries(json.rates)) {
      if (CURRENCIES.includes(normCcy(c, ''))) out.push({ base, quote_ccy: normCcy(c), rate: Number(v) });
    }
    return { rows: out, as_of: asOf, source };
  }

  return { rows: [], as_of: null, source: '' };
}
