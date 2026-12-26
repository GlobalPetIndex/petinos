/* 多货币与汇率：单测。
 *
 * 这里每一条断言都对应一次「错了也不报错」的真实风险：
 *   · 缺汇率静默按 1:1 → CNY 金额当 USD 印给客户
 *   · 倒数覆盖显式价 → 银行给的 CNY->EUR 被 1/0.92 顶掉
 *   · 单据不冻结汇率 → 同一张 PI 隔周打印金额变了，对账对不上
 *   · 库存货值多币种直接相加 → 数字毫无意义
 *
 * 跑法：node app/tests/fx.mjs
 */
import assert from 'node:assert/strict';
import {
  buildRates, convert, rateOf, freezeFx, fmtMoney, curSign,
  ageDays, isStale, parseFxPayload, normCcy, BASE_CCY,
} from '../lib/fx.mjs';

let pass = 0, fail = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* 模拟一次真实抓取：ECB 以 USD 为基准给 CNY / EUR */
const ROWS = [
  { base: 'USD', quote_ccy: 'CNY', rate: 7.1 },
  { base: 'USD', quote_ccy: 'EUR', rate: 0.92 },
];
const R = buildRates(ROWS);

/* ------------------------------------------------------------ 建表 --- */
test('显式报价原样进表', () => {
  assert.equal(R.get('USD->CNY'), 7.1);
  assert.equal(R.get('USD->EUR'), 0.92);
});

test('倒数自动补齐（CNY->USD = 1/7.1）', () => {
  assert.equal(R.get('CNY->USD'), Math.round((1 / 7.1) * 1e6) / 1e6);
  assert.equal(R.get('EUR->USD'), Math.round((1 / 0.92) * 1e6) / 1e6);
});

test('显式反向价不被倒数盖掉', () => {
  const r = buildRates([
    { base: 'USD', quote_ccy: 'CNY', rate: 7.1 },
    { base: 'CNY', quote_ccy: 'USD', rate: 0.14 },   // 银行直接给的反向价
  ]);
  assert.equal(r.get('CNY->USD'), 0.14, '倒数不得覆盖显式值');
});

test('缺的边经 USD 交叉补出来（CNY->EUR）', () => {
  const v = R.get('CNY->EUR');
  assert.ok(v > 0);
  /* 1 CNY = 1/7.1 USD = 0.92/7.1 EUR ≈ 0.12958 */
  assert.ok(Math.abs(v - 0.92 / 7.1) < 1e-5, `交叉汇率不对：${v}`);
});

test('坏数据直接不进口径（rate<=0 / 同币种）', () => {
  const r = buildRates([
    { base: 'USD', quote_ccy: 'CNY', rate: 0 },
    { base: 'USD', quote_ccy: 'USD', rate: 1 },
    { base: '', quote_ccy: 'EUR', rate: 0.92 },
  ]);
  assert.equal(r.size, 0);
});

/* ------------------------------------------------------------ 换算 --- */
test('同币种换算不取汇率', () => {
  assert.equal(convert(100, 'CNY', 'CNY', R), 100);
});

test('USD → CNY 换算并保留两位', () => {
  assert.equal(convert(10, 'USD', 'CNY', R), 71);
  assert.equal(convert(3.33, 'USD', 'CNY', R), 23.64);   // 23.643
});

test('【关键】缺汇率必须抛错，不许静默按 1:1', () => {
  const empty = buildRates([]);
  assert.throws(() => convert(100, 'USD', 'CNY', empty), /缺少汇率 USD->CNY/);
  /* 万一有人把空表传进来，最坏的结果必须是报错，不是返回 100 */
});

test('金额不是数字也要抛，不许变 NaN 印出去', () => {
  assert.throws(() => convert('abc', 'USD', 'CNY', R), /金额不是数字/);
});

test('rateOf 拿不到返回 null（不是 0，也不是 1）', () => {
  assert.equal(rateOf('USD', 'CNY', buildRates([])), null);
  assert.equal(rateOf('USD', 'USD', R), 1);
});

/* ------------------------------------------------------- 开单冻结 --- */
test('开单时把汇率与汇率日一起钉死', () => {
  const f = freezeFx('USD', R, { as_of: '2026-10-31', source: 'frankfurter' });
  assert.equal(f.fx_base, BASE_CCY);
  assert.equal(f.fx_rate, 7.1);
  assert.equal(f.fx_as_of, '2026-10-31');
  assert.equal(f.fx_source, 'frankfurter');
});

test('本位币开单汇率为 1，不报错', () => {
  const f = freezeFx('CNY', R, { as_of: '2026-10-31' });
  assert.equal(f.fx_rate, 1);
});

test('开单时没有汇率 → 拒绝开单，而不是写 0', () => {
  assert.throws(() => freezeFx('USD', buildRates([])), /无法开单/);
});

/* --------------------------------------------------------- 陈旧度 --- */
test('汇率日与今天的天数差', () => {
  const d = new Date('2026-11-01T08:00:00Z');
  assert.equal(ageDays('2026-10-31', d), 1);
  assert.equal(ageDays('2026-11-01', d), 0);
  assert.equal(ageDays(null, d), null);
});

test('周末不算陈旧（周一看周五的汇率是正常的）', () => {
  const monday = new Date('2026-11-02T09:00:00Z');   // 周一
  assert.equal(isStale('2026-10-30', monday), false, '周五的汇率周一不该报警');
  assert.equal(isStale('2026-10-20', monday), true, '十天前的必须报警');
});

/* --------------------------------------------------------- 展示层 --- */
test('金额符号按币种走，不写死 $', () => {
  assert.equal(fmtMoney(1234.5, 'CNY'), '¥1,234.50');
  assert.equal(fmtMoney(1234.5, 'USD'), '$1,234.50');
  assert.equal(fmtMoney(1234.5, 'EUR'), '€1,234.50');
  assert.equal(fmtMoney(-20, 'USD'), '-$20.00');
});

test('不认识的币种退回「代码 + 空格」，不瞎猜符号', () => {
  assert.equal(curSign('SEK'), 'SEK ');
  assert.equal(fmtMoney(10, 'SEK'), 'SEK 10.00');
});

test('币种归一：大小写 / 空白 / 脏值', () => {
  assert.equal(normCcy(' usd '), 'USD');
  assert.equal(normCcy(''), 'USD');
  assert.equal(normCcy('US'), 'USD');       // 不足三位回落
  assert.equal(normCcy('CNY', 'EUR'), 'CNY');
});

/* ------------------------------------------------------ 抓取结果解析 --- */
test('frankfurter 响应能解出 USD 基准报价', () => {
  /* 062 之后 GBP / JPY 也进 CURRENCIES，所以这条断言从「JPY 被丢掉」改成
     「JPY 被保留」。同时仍然要证明**真的会过滤**：比特币这种源里冒出来的
     非支持币种必须被挡住，不然上面的白名单就是没在起作用。 */
  const p = parseFxPayload({ base: 'USD', date: '2026-10-31', rates: { CNY: 7.11, EUR: 0.92, JPY: 150, BTC: 0.00001 } });
  assert.equal(p.source, 'frankfurter');
  assert.equal(p.as_of, '2026-10-31');
  assert.equal(p.rows.length, 3, 'CNY/EUR/JPY 都收，BTC 丢掉');
  assert.deepEqual(p.rows.find(r => r.quote_ccy === 'CNY'), { base: 'USD', quote_ccy: 'CNY', rate: 7.11 });
  assert.ok(p.rows.find(r => r.quote_ccy === 'JPY'), 'JPY 在 062 之后是支持币种，不能被过滤掉');
  assert.equal(p.rows.find(r => r.quote_ccy === 'BTC'), undefined, '不支持的币种必须被过滤');
});

test('er-api 响应也能解（备用源）', () => {
  const p = parseFxPayload({ result: 'success', base_code: 'USD', time_last_update_utc: 'Sat, 01 Nov 2026 00:00:01 +0000', rates: { CNY: 7.08, EUR: 0.91 } });
  assert.equal(p.source, 'er-api');
  assert.equal(p.as_of, '2026-11-01');
  assert.equal(p.rows.length, 2);
});

test('两种格式都不像就返回空，不许瞎猜', () => {
  assert.deepEqual(parseFxPayload({ error: 'nope' }).rows, []);
  assert.deepEqual(parseFxPayload(null).rows, []);
});

/* ------------------------------------------------------------ 跑 --- */
for (const [name, fn] of cases) {
  try { fn(); console.log('OK   %s', name); pass++; }
  catch (e) { console.log('FAIL %s\n     %s', name, e.message); fail++; }
}
console.log('\n%d passed, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
