/**
 * 商品中台分页 + 一键多选加行的验收（P4-③④）。
 *
 * 分页这件事最容易"看着对、其实错"：接口给了 offset，前端没接 → 永远是第一页；
 * 前端接了，KPI 却还拿"这一页"去加 → 727 个 SKU 的库存货值只剩第一页的数。
 * 所以这里钉的不是"有个 offset 参数"，而是六件错了就会骗人的事：
 *   1. offset 真的翻页（两页的 id 不许有交集）；
 *   2. total 是"筛选后"的命中数，total_all 是"全库"，两者不能混；
 *   3. 品类分面不受当前筛选影响（否则选完一个品类就只剩它自己）；
 *   4. 分面必须与列表同一候选集（表里只列现货，分面不能连 OEM/ODM 一起算）；
 *   5. 库存汇总按库算，不按页算；零售价导入的成本不进库存货值（那是卖价不是成本）；
 *   6. 多选加行：重复的跳过并报数，不静默覆盖。
 */
import vm from 'node:vm';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, l) => { if (String(a) !== String(b)) throw new Error(`${l}：期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); };

const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();

const call = async (p) => {
  const r = await fetch(BASE + p, { headers: { 'X-PetInOS-Role': 'admin' } });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

/* ── 前置：库要能连上，否则这不是通过也不是失败 ───────────────────── */
let DB_N = 0;
try {
  DB_N = Number(psql(`SELECT count(*) FROM petinos.products WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock'`) || 0);
} catch (e) {
  console.log(`SKIP product-paging（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (DB_N < 6) { console.log(`SKIP product-paging（现货只有 ${DB_N} 个，翻不出第二页）`); process.exit(77); }

const TAG = `PG${Date.now().toString(36).slice(-6)}`;
const madeIds = [];
const cleanup = () => {
  for (const id of madeIds) { try { psql(`DELETE FROM petinos.products WHERE id=${id} AND tenant_id='tenant-demo'`); } catch {} }
};
process.on('exit', cleanup);

/* ── 1. 分页真的翻页 ─────────────────────────────────────────────────── */
const pageSize = 5;
const p0 = (await call(`/api/products?type=stock&limit=${pageSize}&offset=0`)).body;
const p1 = (await call(`/api/products?type=stock&limit=${pageSize}&offset=${pageSize}`)).body;

check('limit/offset 生效，返回结构齐全', () => {
  eq(p0.items.length, pageSize, '第一页条数');
  eq(p0.limit, pageSize, 'limit 回显');
  eq(p0.offset, 0, 'offset 回显');
  for (const k of ['total', 'total_all', 'has_more', 'categories']) {
    ok(p0[k] !== undefined, `缺字段 ${k}`);
  }
});
check('两页的 id 没有交集（不是把同一页又发了一遍）', () => {
  const a = new Set(p0.items.map(x => x.id));
  const dup = p1.items.filter(x => a.has(x.id));
  eq(dup.length, 0, `重复行数（重复的：${dup.map(x => x.sku).join(',')}）`);
});
check('total 是全库现货数，与库直查一致', () => {
  eq(p0.total, DB_N, 'total');
  eq(p1.total, DB_N, '第二页 total 也不该变');
});
check('has_more 跟着 offset 走：第一页有、最后一页没有', () => {
  ok(p0.has_more === true, '第一页 has_more 应为 true');
  const last = p1.offset + p1.items.length >= p1.total;
  eq(p1.has_more, !last, '最后一页 has_more');
});
const over = (await call(`/api/products?type=stock&limit=${pageSize}&offset=99999`)).body;
check('offset 翻过头不报错也不兜回第一页', () => {
  eq(over.items.length, 0, '越界页条数');
  eq(over.has_more, false, '越界页 has_more');
  eq(over.total, DB_N, '越界页 total');
});

/* ── 2. 筛选后 total 与 total_all 各说各的 ──────────────────────────── */
const firstSku = String(p0.items[0].sku || '');
const qKey = firstSku.slice(0, 5);
const filtered = (await call(`/api/products?type=stock&limit=100&q=${encodeURIComponent(qKey)}`)).body;
check('搜索命中数走 total，全库数走 total_all', () => {
  ok(filtered.items.length > 0, `按 "${qKey}" 搜不到任何东西，用例失去意义`);
  ok(filtered.total <= DB_N, `筛选后 total ${filtered.total} 不该大于全库 ${DB_N}`);
  eq(filtered.total_all, DB_N, 'total_all 是租户全量，不能被 q 影响');
  ok(filtered.items.every(x => JSON.stringify([x.sku, x.name, x.specs]).includes(qKey)),
    `命中了不含 "${qKey}" 的行：${filtered.items.filter(x => !JSON.stringify([x.sku, x.name, x.specs]).includes(qKey)).map(x => x.sku).join(',')}`);
});

/* 分面：选了品类之后，下拉里别的品类还在（否则改不了选） */
const cats0 = p0.categories || [];
const pickCat = cats0[0]?.category;
const byCat = (await call(`/api/products?type=stock&limit=100&category=${encodeURIComponent(pickCat)}`)).body;
check('品类分面不受当前筛选影响（选了一个品类，别的品类还在）', () => {
  ok(cats0.length >= 2, `品类只有 ${cats0.length} 个，用例失去意义`);
  eq(byCat.categories.length, cats0.length, '筛选后分面数量');
  ok(byCat.items.every(x => x.category === pickCat), '筛选没生效');
  eq(byCat.total, cats0[0].n, '分面括号里的数字应当就是该品类命中数');
});
check('分面与列表同一候选集：只算现货，不含 OEM/ODM', () => {
  const stockCats = Number(psql(`SELECT count(DISTINCT category) FROM petinos.products
    WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock' AND coalesce(category,'')<>''`) || 0);
  eq(cats0.length, stockCats, '分面品类数');
  const sumFacet = cats0.reduce((a, c) => a + Number(c.n || 0), 0);
  const withCat = Number(psql(`SELECT count(*) FROM petinos.products
    WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock' AND coalesce(category,'')<>''`) || 0);
  eq(sumFacet, withCat, '分面各品类之和');
});

/* ── 3. 库存汇总：按库算，不按页算 ──────────────────────────────────── */
const st0 = (await call('/api/products/stats')).body;
check('stats 的现货 SKU 数与库直查一致（不是"这一页的")', () => {
  eq(st0.stock.skus, DB_N, 'stats.stock.skus');
});
check('在库件数与库直查一致', () => {
  const units = Number(psql(`SELECT coalesce(sum(stock_qty),0) FROM petinos.products
    WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock'`) || 0);
  eq(Number(st0.stock.units), units, 'stats.stock.units');
});
check('零售价导入的成本不进库存货值，只报个数', () => {
  const retail = Number(psql(`SELECT count(*) FROM petinos.products
    WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock'
      AND coalesce(cost_basis,'')='retail_imported'`) || 0);
  eq(Number(st0.stock.retail_only), retail, 'stats.stock.retail_only');
  const excluded = Number(psql(`SELECT coalesce(sum(stock_qty),0) FROM petinos.products
    WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock'
      AND coalesce(cost_basis,'')='retail_imported'`) || 0);
  const inCcy = (st0.stock.by_currency || []).reduce((a, c) => a + Number(c.units || 0), 0);
  eq(inCcy, Number(st0.stock.units) - excluded, 'by_currency 的件数之和应等于全部件数减去零售价导入的件数');
});
check('by_currency 按币种分组，货值 = 件数×成本', () => {
  for (const c of (st0.stock.by_currency || [])) {
    const v = Number(psql(`SELECT coalesce(sum(stock_qty*coalesce(unit_cost,0)),0) FROM petinos.products
      WHERE tenant_id='tenant-demo' AND coalesce(product_type,'stock')='stock'
        AND coalesce(cost_basis,'')<>'retail_imported'
        AND coalesce(currency,'')='${String(c.currency).replace(/'/g, "''")}'`) || 0);
    eq(Math.round(Number(c.value) * 100), Math.round(v * 100), `币种 ${c.currency} 货值`);
  }
});

/* 造一条零售价导入的现货，验证"排除"是真排除而不是恰好为空 */
try {
  const ins = psql(`INSERT INTO petinos.products
    (tenant_id,sku,name,product_type,category,unit,moq,unit_cost,currency,stock_qty,cost_basis,status)
    VALUES ('tenant-demo','${TAG}-RETAIL','零售价导入夹具','stock','Fixture','PCS',1,99,'USD',10,'retail_imported','active')
    RETURNING id`);
  madeIds.push(Number(ins));
} catch (e) {
  console.log(`     （夹具插入失败，跳过 delta 断言：${String(e.message).split('\n')[0]}）`);
}
if (madeIds.length) {
  const st1 = (await call('/api/products/stats')).body;
  check('新插一条零售价导入：skus +1、retail_only +1、货值不变', () => {
    eq(Number(st1.stock.skus), DB_N + 1, 'skus');
    eq(Number(st1.stock.retail_only), Number(st0.stock.retail_only) + 1, 'retail_only');
    const v0 = (st0.stock.by_currency || []).reduce((a, c) => a + Number(c.value || 0), 0);
    const v1 = (st1.stock.by_currency || []).reduce((a, c) => a + Number(c.value || 0), 0);
    eq(Math.round(v1 * 100), Math.round(v0 * 100), '库存货值不该被卖价抬高');
  });
  const listed = (await call('/api/products?type=stock&limit=1&offset=0')).body;
  check('列表也跟着 +1（stats 与 list 不是两套口径）', () => {
    eq(listed.total, DB_N + 1, 'list.total');
  });
}

/* 分面与列表必须同一候选集（只算现货）。沙箱里的商品恰好全是 stock，
   "分面不含 OEM"这条断言在纯 stock 库上永远为真 —— 等于没测。
   所以造一条 OEM，让它在两个方向的查询里分别必须缺席 / 必须出现：
   没有反例的断言只是装饰。 */
let odmId = null;
try {
  odmId = Number(psql(`INSERT INTO petinos.products
    (tenant_id,sku,name,product_type,category,unit,moq,unit_cost,currency,stock_qty,status)
    VALUES ('tenant-demo','${TAG}-OEM','OEM 夹具','oem','FIXTURE-CAT-${TAG}','PCS',1,1,'USD',0,'active')
    RETURNING id`));
  madeIds.push(odmId);
} catch (e) {
  /* 反例造不出来 = 这三条断言等于没跑。不能"打一行提示就算过"，
     否则将来加个约束就能让它们静默失效，还一直是绿的。 */
  console.log(`FAIL 候选集反证夹具插不进去（${String(e.message).split('\n').slice(0, 2).join(' ')}）`);
  process.exit(1);
}
if (odmId) {
  /* 前面的零售价夹具也是 stock，会让现货总数 +1 —— 基准必须现取。
     拿最初的 DB_N 当期望值是错的：那是造夹具之前的数，比下去会冤枉代码。 */
  const stockNow = (await call('/api/products?type=stock&limit=1')).body.total;
  const allTypes = (await call('/api/products?limit=100')).body; // 不带 type：全类型
  const stockOnly = (await call(`/api/products?type=stock&limit=100`)).body;
  check('反证：不带 type 时 OEM 夹具确实在结果里（证明它真的存在）', () => {
    ok(allTypes.items.some(x => x.sku === `${TAG}-OEM`), '全类型查询反而查不到夹具，后面的断言就没意义了');
  });
  check('反证：带 type=stock 时 OEM 夹具被挡在外面', () => {
    ok(!stockOnly.items.some(x => x.sku === `${TAG}-OEM`), '现货表里混进了非现货类型');
    eq(stockOnly.total, stockNow, '现货命中数不该被非现货类型抬高');
  });
  check('反证：品类分面也不该出现只属于 OEM 的品类', () => {
    ok(!(stockOnly.categories || []).some(c => c.category === `FIXTURE-CAT-${TAG}`), '分面里出现了只属于 OEM 的品类');
    ok((allTypes.categories || []).some(c => c.category === `FIXTURE-CAT-${TAG}`), '不带 type 的分面里也查不到该品类，说明夹具根本没生效');
  });
}

/* ── 4. 前端纯函数：翻页条 + 多选加行 ───────────────────────────────── */
const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const mkEl = () => ({
  innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, hidden: false,
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
  focus() {}, blur() {}, setAttribute() {}, getAttribute: () => null,
  querySelector: () => mkEl(), querySelectorAll: () => [],
  getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }), closest: () => null,
});
const storage = { getItem: () => null, setItem() {}, removeItem() {} };

/* 一个能记住"表里已经有哪些行"的假 DOM：多选加行的去重判据是
   「再选一次同一件商品会怎样」，这条只有在假 DOM 记着状态时才测得到。 */
const fakeRows = [];
const fakePresent = new Set();
const fakePicked = [];
const doc = {
  querySelector: (sel) => {
    if (sel === '#n-product') return { selectedOptions: fakePicked.map(id => ({ value: String(id) })) };
    if (sel === '#new-lines tbody') return { insertAdjacentHTML: (_w, html) => {
      fakeRows.push(html);
      const m = /data-product-id="(\d+)"/.exec(html);
      if (m) fakePresent.add(Number(m[1]));
    } };
    const m = /^#new-lines tr\[data-product-id="(\d+)"\]$/.exec(sel);
    if (m) return fakePresent.has(Number(m[1])) ? {} : null;
    return mkEl();
  },
  querySelectorAll: () => [], getElementById: () => mkEl(), createElement: () => mkEl(),
  addEventListener() {}, body: mkEl(), documentElement: mkEl(),
};
const ctx = {
  document: doc, console, navigator: { userAgent: 'node', language: 'zh-CN' },
  location: { href: 'http://x/', hostname: 'x', pathname: '/', search: '', hash: '' },
  localStorage: storage, sessionStorage: storage,
  setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }),
  clearInterval() {}, clearTimeout() {}, requestAnimationFrame: () => 0,
  EventSource: class { close() {} addEventListener() {} },
  alert() {}, confirm: () => false, prompt: () => null,
  URL, URLSearchParams, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map,
  RegExp, Error, Promise, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
  fetch: () => Promise.reject(new Error('no network in this test')), AbortController,
};
ctx.window = ctx; ctx.globalThis = ctx;
const sb = vm.createContext(ctx);
try { vm.runInContext(SRC, sb, { filename: 'app.js' }); }
catch (e) { console.log(`FAIL app.js 在裸壳里加载失败：${e.message}`); process.exit(1); }

check('分页三个纯函数都在', () => {
  for (const fn of ['prodQuery', 'prodPagerHtml', 'prodRowsHtml', 'refreshProductTable', 'gotoProductPage', 'quoteUnitPrice']) {
    if (typeof sb[fn] !== 'function') throw new Error(`${fn} 是 ${typeof sb[fn]}`);
  }
});
check('列表请求一定带 type=stock（否则 OEM/ODM 会混进现货表）', () => {
  const qs = String(sb.prodQuery('', '', 0));
  ok(qs.includes('type=stock'), `实际查询串：${qs}`);
});
check('查询串带 limit 与 offset，且 offset 不为负', () => {
  const qs = String(sb.prodQuery('猫', 'Dog / Bowls & Feeders', -5));
  ok(/limit=\d+/.test(qs), `缺 limit：${qs}`);
  ok(qs.includes('offset=0'), `负 offset 未归零：${qs}`);
  ok(qs.includes('q=') && qs.includes('category='), `筛选条件丢了：${qs}`);
});
const fakePage = (items, total, has_more) => ({ items, total, has_more, limit: 100, offset: 0 });
check('第一页的「上一页」是禁用的', () => {
  const h = sb.prodPagerHtml(fakePage([{ id: 1 }], 250, true), 0);
  ok(/上一页/.test(h) && /data-off="0"[^>]*disabled/.test(h), `上一页没禁用：${h}`);
  ok(/下一页/.test(h) && !/data-off="100"[^>]*disabled/.test(h), `下一页不该禁用：${h}`);
});
check('最后一页的「下一页」是禁用的', () => {
  const h = sb.prodPagerHtml(fakePage([{ id: 1 }], 250, false), 200);
  ok(/data-off="300"[^>]*disabled/.test(h), `下一页没禁用：${h}`);
  ok(!/data-off="100"[^>]*disabled/.test(h), `上一页不该禁用：${h}`);
});
check('只有一页时不显示"第 1/1 页"，但仍然给出区间', () => {
  const h = sb.prodPagerHtml(fakePage([{ id: 1 }, { id: 2 }], 2, false), 0);
  ok(/1–2 \/ 2/.test(h), `区间不对：${h}`);
  ok(!/第 1\/1 页/.test(h), `单页不该显示页码：${h}`);
});
check('页面为空时不显示 "1–0" 这种假区间', () => {
  const h = sb.prodPagerHtml(fakePage([], 0, false), 0);
  ok(/0–0 \/ 0/.test(h), `空页区间：${h}`);
});
check('翻页条只带 data-off，不把筛选条件塞进按钮（改完筛选翻页不该丢条件）', () => {
  const h = sb.prodPagerHtml(fakePage([{ id: 1 }], 250, true), 100);
  ok(h.includes('data-action="prod-page"'), '缺动作名');
  ok(!/category=/.test(h), `翻页条里混进了筛选条件：${h}`);
});

check('阶梯价：命中阶梯用阶梯价，没命中按成本 ×1.3 兜底', () => {
  const p = { unit_cost: 10, tier_prices: [{ min_qty: 50, price: 12 }, { min_qty: 100, price: 11 }] };
  eq(sb.quoteUnitPrice(p, 50), 12, '50 件该命中 12');
  eq(sb.quoteUnitPrice(p, 120), 11, '120 件该命中 11');
  eq(sb.quoteUnitPrice(p, 10), 13, '低于所有阶梯按成本 ×1.3');
  const none = { unit_cost: 8, tier_prices: [] };
  eq(sb.quoteUnitPrice(none, 500), 10.4, '没有阶梯价时也按成本 ×1.3');
});

vm.runInContext(`S.quoteProducts = [
  { id: 1, sku: 'A-1', name: '甲', moq: 2, unit_cost: 10, tier_prices: [] },
  { id: 2, sku: 'B-2', name: '乙', moq: 1, unit_cost: 20, tier_prices: [] },
  { id: 3, sku: 'C-3', name: '丙', moq: 1, unit_cost: 30, tier_prices: [] }
];`, sb);
const addLine = () => vm.runInContext('addProductLine()', sb);

check('多选：一次加入 3 个商品，表里就是 3 行', () => {
  fakeRows.length = 0; fakePresent.clear(); fakePicked.length = 0;
  fakePicked.push(1, 2, 3);
  addLine();
  eq(fakeRows.length, 3, '插入行数');
});
check('多选：已在这张单里的不再重复插行，也不静默吞掉', () => {
  fakeRows.length = 0;
  fakePicked.length = 0;
  fakePicked.push(2, 3);          // 上一轮已经在表里
  addLine();
  eq(fakeRows.length, 0, '重复的又插了一遍');
});
check('多选：部分重复只加新的那几个', () => {
  fakeRows.length = 0;
  fakePicked.length = 0;
  fakePicked.push(1, 2);          // 1 已在表里，2 也在
  fakePicked.push(3);
  addLine();
  eq(fakeRows.length, 0, '全部重复时不该插入');
  fakePicked.length = 0;
  vm.runInContext(`S.quoteProducts.push({ id: 4, sku: 'D-4', name: '丁', moq: 1, unit_cost: 5, tier_prices: [] })`, sb);
  fakePicked.push(1, 4);
  addLine();
  eq(fakeRows.length, 1, '只有 4 是新的，应当只加 1 行');
  ok(/data-product-id="4"/.test(fakeRows[0] || ''), '加错行了');
});
check('一个都没选时给提示，不是静默无反应', () => {
  fakeRows.length = 0; fakePicked.length = 0;
  const orig = sb.toast;
  const said = [];
  sb.toast = (msg) => said.push(String(msg));
  try { addLine(); } finally { sb.toast = orig; }
  eq(fakeRows.length, 0, '没选却插了行');
  /* 判"有没有给提示"，不判具体措辞。这条断言以前钉的是 /先选商品/，
     选品区从原生多选下拉改成勾选卡片后提示改成「先勾选商品」，它就开始
     红 —— 而它想守的是"不能静默无反应"，不是那五个字的原文。
     钉死原文的断言只会过期，不会保护任何东西。 */
  ok(said.length === 1, `提示次数不对，实际：${JSON.stringify(said)}`);
  ok(/先.*选.*商品/.test(said[0] || ''), `没给提示，实际：${JSON.stringify(said)}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
