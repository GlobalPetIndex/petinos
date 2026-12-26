/**
 * 地址判国家的单测。跑法：node app/tests/geo-country.mjs
 *
 * 这个测试的重点不是"能认出中国"，而是**认不出来的时候会不会硬认**。
 * 所以负向样本（必须 unknown / 必须 ambiguous）比正向样本更重要：
 * 判错国家会让运费、认证、币种整套对不上，而且没人会发现；判不出来只是缺数据。
 */

import assert from 'node:assert/strict';
import { guessCountry, describeGuess, countryLabel, isIsoCountry, normText, WEIGHT } from '../lib/geo-country.mjs';
import { CN_PROVINCES, CN_CITIES, CN_SAR, SOURCE } from '../lib/geo-cn-divisions.mjs';

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const g = input => guessCountry(input);

/* ── 1. 名录本身 ──────────────────────────────────────────────────────── */
test('行政区划名录条数与官方口径一致', () => {
  assert.equal(CN_PROVINCES.length, 31, `省级应为 31，实际 ${CN_PROVINCES.length}`);
  assert.equal(CN_CITIES.length, 333, `地级应为 333（预置统计口径），实际 ${CN_CITIES.length}`);
  assert.equal(CN_SAR.length, 3);
});

test('名录里不许残留「市辖区」这类占位条目', () => {
  const bad = CN_CITIES.filter(c => /市辖区|^县$|直辖县级/.test(c.name));
  assert.equal(bad.length, 0, `仍有占位：${bad.map(b => b.name).join(',')}`);
});

test('短名不许是单字（单字会在任何地址里误命中）', () => {
  const bad = [...CN_PROVINCES, ...CN_CITIES, ...CN_SAR].filter(x => !x.short || x.short.length < 2);
  assert.equal(bad.length, 0, `单字短名：${bad.map(b => b.name + '→' + b.short).join(',')}`);
});

test('名录带来源与抓取日（可审计）', () => {
  assert.ok(SOURCE.url.includes('Administrative-divisions'));
  assert.match(SOURCE.fetched_at, /^\d{4}-\d{2}-\d{2}$/);
});

test('自治州短名剥掉了族名，且不剥成单字', () => {
  const yb = CN_CITIES.find(c => c.name === '延边朝鲜族自治州');
  assert.equal(yb.short, '延边');
  const nm = CN_PROVINCES.find(p => p.name === '内蒙古自治区');
  assert.equal(nm.short, '内蒙古', '内蒙古不能剥成「内」');
});

/* ── 2. 真实的中文地址（228 家名录的形状）────────────────────────────── */
const CN_CASES = [
  ['山东省潍坊市奎文区民生东街1070号恒易宝莲金融中心', '潍坊', '潍坊'],
  ['安徽省合肥市蜀山区仰桥路87号10栋', '合肥', '合肥'],
  ['山东省青岛市城阳区上马街道', '青岛', '青岛'],
  ['辽宁省大连高新技术产业园区广贤路137号', '大连', '大连'],
  ['重庆市渝北区宝环路61号', '重庆', '重庆'],
  ['江苏省徐州市贾汪区工业园区中经五路西侧', '徐州', '徐州'],
];

for (const [address, city, label] of CN_CASES) {
  test(`中文地址判中国：${label}`, () => {
    const r = g({ address, city });
    assert.equal(r.code, 'CN', `应判 CN，实际 ${r.code}（${r.reason}）`);
    assert.ok(['certain', 'likely'].includes(r.verdict), `verdict 应为确定级，实际 ${r.verdict}`);
    assert.ok(r.evidence.length > 0, '必须留下依据');
    assert.ok(r.evidence.some(e => e.source === 'text:cn-division'), '依据应来自行政区划名录');
    // 依据里必须能看出命中的是哪几个字
    assert.ok(r.evidence.every(e => typeof e.match === 'string' && e.match.length > 0), '每条依据都要有命中的原文片段');
  });
}

test('只有城市字段也能判（无省市全称）', () => {
  const r = g({ city: '连云港' });
  assert.equal(r.code, 'CN');
  assert.equal(r.verdict, 'likely', '只有一个地级市命中，属于 likely 不属于 certain');
});

test('中文省级 + 电话区号 + 邮编三条同指 CN 时分数叠加', () => {
  const one = g({ province: '山东省' });
  const many = g({ province: '山东省', phone: '+86 13712345678', address: '山东省潍坊市 261041' });
  assert.ok(many.score > one.score, `多条证据应累加：${one.score} → ${many.score}`);
});

/* ── 3. 港澳台：代码按 ISO，展示按"中国香港" ────────────────────────── */
test('「中国香港」判 HK 而不是 CN（复合写法不能被泛称中国搅乱）', () => {
  const r = g({ address: '中国香港九龙观塘道1号' });
  assert.equal(r.code, 'HK', `实际 ${r.code}（${r.reason}）`);
  assert.equal(countryLabel('HK'), '中国香港');
});

test('「中国台湾」判 TW，展示为「中国台湾」', () => {
  const r = g({ address: '中国台湾台北市信义区' });
  assert.equal(r.code, 'TW');
  assert.equal(countryLabel('TW'), '中国台湾');
});

test('澳门', () => {
  assert.equal(g({ address: '澳门新口岸填海区' }).code, 'MO');
});

/* ── 4. 外国地址 ──────────────────────────────────────────────────────── */
const FOREIGN = [
  ['123 Main St, Austin, TX 78701, USA', 'US'],
  ['89520 Heidenheim, Germany', 'DE'],
  ['12 Rue de Rivoli, 75001 Paris, France', 'FR'],
  ['Via Roma 1, 20121 Milano, Italy', 'IT'],
  ['Calle Mayor 5, 28013 Madrid, Spain', 'ES'],
  ['Keizersgracht 1, 1015 Amsterdam, Netherlands', 'NL'],
  ['1-1 Chiyoda, Tokyo, Japan', 'JP'],
  ['Flat 3, 12 Baker Street, London W1U 3BW, UK', 'GB'],
  ['Unit 5, 100 King St W, Toronto, Canada', 'CA'],
  ['Av. Paulista 1000, São Paulo, Brazil', 'BR'],
];

for (const [address, want] of FOREIGN) {
  test(`外国地址判 ${want}：${address.slice(0, 40)}`, () => {
    const r = g({ address });
    assert.equal(r.code, want, `应判 ${want}，实际 ${r.code}（${r.reason || ''}）`);
  });
}

test('德国不能因为 ICU 的东德代码 DD 变成「分不清」', () => {
  const r = g({ country: 'Germany' });
  assert.equal(r.code, 'DE');
  assert.equal(r.verdict, 'certain');
});

/* ── 5. 陷阱：必须判不出来 ────────────────────────────────────────────── */
test('门牌号不能被当成邮编（Ekkersrijt 1501 → 不是 6 位，不该有任何国家线索）', () => {
  const r = g({ address: 'Ekkersrijt 1501, Son' });
  assert.equal(r.code, null, `不该判出国家，实际 ${r.code}`);
  assert.equal(r.verdict, 'unknown');
});

test('俄罗斯 6 位邮编不能被当成中国的确定证据', () => {
  const r = g({ address: 'Москва, ул. Ленина 5, 101000' });
  assert.equal(r.code, null, `6 位邮编是弱判据，不该定论，实际 ${r.code}`);
  assert.equal(r.verdict, 'ambiguous');
  assert.ok(r.candidates.length > 0, '要给候选让人判断');
});

test('空输入 → unknown，不许给默认国家', () => {
  for (const inp of [{}, { address: '' }, { address: '   ' }, null, undefined, '', '  ']) {
    const r = g(inp);
    assert.equal(r.code, null);
    assert.equal(r.verdict, 'unknown');
    assert.equal(r.score, 0);
  }
});

test('只有公司名「Contact us」不能判成美国（"us" 已从别名表移除）', () => {
  const r = g({ name: 'Contact us for details', address: '123 Main Street, Springfield' });
  assert.equal(r.code, null, `不该判出国家，实际 ${r.code}`);
});

test('拉丁国家名必须整词命中：Chadstone 不是 Chad', () => {
  const r = g({ address: '88 Chadstone Road, Melbourne' });
  assert.notEqual(r.code, 'TD', 'Chadstone 不能被当成乍得');
});

test('Niger 不能被 Nigeria 抢走（长名优先）', () => {
  assert.equal(g({ address: '12 Marina Rd, Lagos, Nigeria' }).code, 'NG');
  assert.equal(g({ address: 'Niamey, Niger' }).code, 'NE');
});

test('拼音省名认得出（Guangdong），但拼音城市名是已知缺口，宁可 unknown', () => {
  assert.equal(g({ address: 'Unit 3, Futian, Guangdong' }).code, 'CN');
  // 只写拼音城市：目前判不出来，这是刻意的取舍（手写 333 个市拼音必然有错字）
  assert.equal(g({ address: 'Baoan District, Shenzhen' }).code, null);
});

/* ── 6. 机制本身 ──────────────────────────────────────────────────────── */
test('country_code 字段是最高优先级证据', () => {
  const r = g({ country_code: 'de', address: '山东省潍坊市' });
  // 显式代码 1.0 vs 省名 0.95 —— 分数差 0.05 小于 margin，会落到 ambiguous，
  // 这正是"两条强证据互相矛盾时不许自己选一个"的设计意图。
  assert.equal(r.code, null, '证据冲突时不许硬选');
  assert.equal(r.verdict, 'ambiguous');
});

test('ambiguous 时绝不返回 code（防止调用方直接写库）', () => {
  const r = g({ address: 'Москва, 101000' });
  assert.equal(r.code, null);
  assert.ok(r.verdict === 'ambiguous' || r.verdict === 'unknown');
});

test('每条证据都带 source/field/match/note 四个字段', () => {
  const r = g({ address: '山东省潍坊市奎文区', phone: '+86 13712345678' });
  for (const e of r.evidence) {
    assert.ok(e.source && e.field && e.match && e.note, `证据缺字段：${JSON.stringify(e)}`);
    assert.ok(typeof e.weight === 'number' && e.weight > 0 && e.weight <= 1, `权重异常：${e.weight}`);
  }
});

test('归一化：全角字符与多余空白不影响判定', () => {
  assert.equal(g({ address: 'Ｃｈｉｎａ　Ｓｈａｎｄｏｎｇ' }).code, 'CN');
  assert.equal(normText('  Ｃｈｉｎａ   '), 'china');
});

test('权重梯队：显式代码 > 省级 > 城市 > 邮编弱判据', () => {
  assert.ok(WEIGHT.fieldCode > WEIGHT.cnProvince);
  assert.ok(WEIGHT.cnProvince > WEIGHT.cnCity);
  assert.ok(WEIGHT.cnCity > WEIGHT.postcodeWeak);
});

/* ── isIsoCountry：写库前的最后一道门 ───────────────────────────────────
   这是 apply 接口的守卫。它必须挡住已废止代码，否则一条"采纳"就能把
   东德 DD、苏联 SU 写进 country_code，而 Intl 还会为它们给出名字，
   界面上看起来完全正常。 */
test('isIsoCountry 认现行代码', () => {
  for (const c of ['CN', 'US', 'DE', 'GB', 'JP', 'NL', 'HK', 'MO', 'TW', 'BR']) {
    assert.equal(isIsoCountry(c), true, `${c} 应被认作合法`);
  }
  assert.equal(isIsoCountry('cn'), true, '小写也要认（接口里统一大写化）');
});

test('isIsoCountry 挡住已废止 / 不存在 / 非国家的代码', () => {
  /* DD=东德、SU=苏联、YU=南斯拉夫、AN=荷属安的列斯、ZR=扎伊尔、UK=非 ISO 写法 */
  for (const c of ['DD', 'SU', 'YU', 'AN', 'ZR', 'UK', 'EU', 'ZZ', 'XX', 'A1', '', 'CHN']) {
    assert.equal(isIsoCountry(c), false, `${c} 不该被当成合法国家代码`);
  }
});

test('已废止代码仍能出名字 —— 所以不能拿「能出名字」当合法性判据', () => {
  /* 这条是在钉住"为什么必须用 isIsoCountry 而不是 countryLabel"：
     labelOf('DD') 在 ICU 里返回 Germany，被测函数如果写成"有名字就算合法"，
     就会放行 DD。断言两者结论相反，防止以后有人把守卫改回去。 */
  assert.equal(countryLabel('DD'), '德国');
  assert.equal(isIsoCountry('DD'), false);
});

/* ── 跨语言造出来的「假唯一」────────────────────────────────────────────
   这两条是实测踩出来的，不是想出来的：
   把 18 个语言的 ICU 名并成一张表后，es 把 CG 就叫 "Congo"、pl 叫 "Kongo"、
   ru 叫 "Конго"，而 CD 在所有语言里都带限定词（Congo-Kinshasa / ДР Конго）。
   于是裸写 Congo 在表里"只对到 CG"，被判成 certain —— 这是最坏的一种错：
   界面显示"刚果（布）·确定"，写进去就是错的，而且看不出可疑。 */
test('裸写 Congo / Kongo / 刚果 必须分不清（CG 与 CD）', () => {
  for (const a of ['Congo', 'Kongo', '刚果']) {
    const r = g({ address: a });
    assert.equal(r.verdict, 'ambiguous', `${a} 应为 ambiguous，实际 ${r.verdict}(${r.code})`);
    assert.equal(r.code, null, `${a} 不该给出 code`);
    assert.deepEqual(r.candidates.map(c => c.code).sort(), ['CD', 'CG']);
  }
});

test('裸写 Guinea 也必须分不清（GN 与 GW）', () => {
  const r = g({ address: 'Guinea' });
  assert.equal(r.verdict, 'ambiguous');
  assert.equal(r.code, null);
  assert.deepEqual(r.candidates.map(c => c.code).sort(), ['GN', 'GW']);
});

test('带限定词的全名照样能判对，不受歧义表影响', () => {
  assert.equal(g({ address: 'Congo - Kinshasa' }).code, 'CD');
  assert.equal(g({ address: 'Congo - Brazzaville' }).code, 'CG');
  assert.equal(g({ address: 'Guinea-Bissau' }).code, 'GW');
  assert.equal(g({ address: 'Papua New Guinea' }).code, 'PG');
});

test('Niger 不能被歧义表误伤（它是正式国名，不是 Nigeria 的缩写）', () => {
  const r = g({ address: 'Niger' });
  assert.equal(r.code, 'NE');
});

/* describeGuess 是界面上唯一会被人读到的一句话。它错在"含糊"上：
   只说"无法判断"，用户会以为引擎坏了；把候选说出来，才知道是数据本身不够。 */
test('分不清时要把候选国说出来，不能只说「无法判断」', () => {
  const r = g({ address: 'Congo' });
  const s = describeGuess(r);
  assert.match(s, /分不清/);
  assert.match(s, /刚果（布）/);
  assert.match(s, /刚果（金）/);
});

test('描述文本里不许出现重复的同一句依据', () => {
  /* 「congo」在 address 和 name 各命中一次、每个候选国各记一条证据，
     不去重的话界面上会看到同一句话连排三遍。 */
  const s = describeGuess(g({ address: 'Congo Trading', name: 'Congo Trading' }));
  const parts = s.replace(/^.*?——/, '').split('；').filter(Boolean);
  assert.equal(new Set(parts).size, parts.length, `有重复依据：${s}`);
});

test('能判出来时，描述里必须同时有国家名和代码', () => {
  const s = describeGuess(g({ country: 'Germany' }));
  assert.match(s, /德国/);
  assert.match(s, /DE/);
});

test('同类判据在说明里合成一条，并列出命中字段', () => {
  /* 真实数据：上海朝华工具有限公司 / city=上海 / address=上海市青浦区…
     「上海」在公司名、城市、地址各命中一次，不合并就会看到三句几乎一样的话。 */
  const s = describeGuess(g({ name: '上海朝华工具有限公司', city: '上海', address: '上海市青浦区崧华路989号' }));
  const hits = (s.match(/在名录内/g) || []).length;
  assert.equal(hits, 1, `同类依据被拆成了 ${hits} 条：${s}`);
  assert.match(s, /公司名/);
  assert.match(s, /地址/);
});

test('说明里只讲结论国自己的证据', () => {
  /* 黑山那条：CN 1.81 / ME 1.76，判成 ambiguous。若强行给它一个结论，
     说明里也不该同时出现「黑山」这个别国证据。这里用「国名 + 省名」造一个
     已定论的场景，断言说明里不掺别国。 */
  const s = describeGuess(g({ country: 'China', address: '辽宁省锦州市' }));
  assert.match(s, /中国/);
  assert.doesNotMatch(s, /黑山/);
});

/* ── certain 的门槛 ────────────────────────────────────────────────────
   certain 原本是 ≥0.9，而"地址文本里出现一个国家名"正好是 0.92 ——
   一条文本命中就够 certain，等于把最弱的一类证据标成了最强。 */
test('单条文本国名不能判 certain（只有结构化字段或两条独立证据才行）', () => {
  const text = g({ address: 'Germany' });
  assert.equal(text.code, 'DE');
  assert.equal(text.verdict, 'likely', '地址文本里出现国名只是 likely');

  const field = g({ country: 'Germany' });
  assert.equal(field.verdict, 'certain', '国家字段写明了就该 certain');

  const two = g({ address: '山东省潍坊市', phone: '+86 13712345678' });
  assert.equal(two.verdict, 'certain', '省名+区号两条独立证据应 certain');
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
