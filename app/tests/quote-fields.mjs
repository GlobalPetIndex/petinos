/* 商品名清洗 + HS 解析：单测。
 *
 * 这两条都是「错了也不会报错」的类型，只能靠断言：
 *   · 渠道标记多剥一层，型号就没了（客户看不懂品名）；少剥一层，内部标记就印给客户了
 *   · HS 码打错不是排版问题，是查验、补税、退单
 *
 * 跑法：node app/tests/quote-fields.mjs
 */
import assert from 'node:assert/strict';
import { stripChannelTag } from '../lib/product-name.mjs';
import { resolveHs, buildHsMap, normCategory } from '../lib/hs-code.mjs';

let pass = 0, fail = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---------------------------------------------------------- 渠道标记 --- */
test('剥掉末尾渠道标记', () => {
  assert.equal(stripChannelTag('52" Cat Tree Tower, Light Gray | JFPS Dropship'), '52" Cat Tree Tower, Light Gray');
  assert.equal(stripChannelTag('Litter Box Enclosure Side Table | JFPS'), 'Litter Box Enclosure Side Table');
  assert.equal(stripChannelTag('Double Dog Crate Furniture 63" | JFPS Dropship'), 'Double Dog Crate Furniture 63"');
});

test('大小写 / 多余空格 / 全角竖线都能认', () => {
  assert.equal(stripChannelTag('Cat Tree | jfps dropship'), 'Cat Tree');
  assert.equal(stripChannelTag('Cat Tree  |   JFPS   Wholesale '), 'Cat Tree');
  assert.equal(stripChannelTag('猫爬架｜JFPS Dropship'), '猫爬架');
});

test('竖线后不是渠道标记就不许动（否则会把规格当渠道剥掉）', () => {
  assert.equal(stripChannelTag('Pet Bed | Large'), 'Pet Bed | Large');
  assert.equal(stripChannelTag('Crate | 63 inch | XXL'), 'Crate | 63 inch | XXL');
  assert.equal(stripChannelTag('Bed for JFPS | Large'), 'Bed for JFPS | Large');
  assert.equal(stripChannelTag('Tower | JFPS-like'), 'Tower | JFPS-like');
});

test('只剥最后一节，中间的同名片段保留', () => {
  assert.equal(stripChannelTag('A | B | JFPS Dropship'), 'A | B');
});

test('剥完为空时保留原文，不能返回空串', () => {
  assert.equal(stripChannelTag('| JFPS Dropship'), '| JFPS Dropship');
});

test('普通名称原样返回，空值归一成空串', () => {
  assert.equal(stripChannelTag('反光尼龙胸背'), '反光尼龙胸背');
  assert.equal(stripChannelTag('  spaced name  '), 'spaced name');
  assert.equal(stripChannelTag(''), '');
  assert.equal(stripChannelTag(null), '');
  assert.equal(stripChannelTag(undefined), '');
});

/* -------------------------------------------------------------- HS --- */
const MAP = buildHsMap([
  { category_key: 'harness', hs6: '420100', hs_national: '4201000090', status: 'confirmed' },
  { category_key: 'cat / litter', hs6: '940360', hs_national: null, status: 'confirmed' },
  { category_key: 'dog / crates & kennels', hs6: '940320', hs_national: null, status: 'proposed' },
  { category_key: 'old / rejected', hs6: '999999', hs_national: null, status: 'rejected' },
]);

test('SKU 上的码优先于品类', () => {
  const r = resolveHs({ hs_code: '3924900000', category: 'Cat / Litter' }, MAP);
  assert.equal(r.hs, '3924900000');
  assert.equal(r.from, 'sku');
});

test('品类已确认：有 10 位印 10 位，没有就印 6 位', () => {
  assert.equal(resolveHs({ category: 'Harness' }, MAP).hs, '4201000090');
  assert.equal(resolveHs({ category: 'Cat / Litter' }, MAP).hs, '940360');
});

test('品类只是 proposed：单证上必须留空，只给建议', () => {
  /* 这条是整套设计的核心：宁可空着，也不打一个没有出处的码 */
  const r = resolveHs({ category: 'Dog / Crates & Kennels' }, MAP);
  assert.equal(r.hs, '', 'proposed 不许印');
  assert.equal(r.proposal, '940320', '但要能在界面上看到建议');
});

test('rejected 连建议都不给', () => {
  const r = resolveHs({ category: 'Old / Rejected' }, MAP);
  assert.equal(r.hs, '');
  assert.equal(r.proposal, undefined);
});

test('品类大小写与空格不影响命中', () => {
  assert.equal(resolveHs({ category: '  CAT /  LITTER ' }, MAP).hs, '940360');
});

test('没映射过的品类留空，不瞎猜', () => {
  assert.equal(resolveHs({ category: 'travel' }, MAP).hs, '');
  assert.equal(resolveHs({ category: 'Dog / Training & Enrichment' }, MAP).hs, '');
  assert.equal(resolveHs({}, MAP).hs, '');
  assert.equal(resolveHs(null, MAP).hs, '');
});

test('hs_code 只有空白时回落品类', () => {
  assert.equal(resolveHs({ hs_code: '   ', category: 'harness' }, MAP).hs, '4201000090');
});

test('normCategory 归一', () => {
  assert.equal(normCategory('  Cat   /   Litter '), 'cat / litter');
  assert.equal(normCategory(null), '');
});

for (const [name, fn] of cases) {
  try { fn(); console.log('OK   %s', name); pass++; }
  catch (e) { console.log('FAIL %s\n     %s', name, e.message); fail++; }
}
console.log('\n%d passed, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
