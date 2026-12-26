/**
 * 订单时间线（P3）的验收。
 *
 * 这条时间线唯一的用处是让人**不用点五个页面就能回答"这单到哪了"**，所以钉的不是
 * "接口有个数组"，而是四件错了就骗人的事：
 *   1. 日期必须是 YYYY-MM-DD。pg 把 date/timestamptz 解析成 JS Date，
 *      直接 String(v).slice(0,10) 会得到 "Sat Oct 31" —— 第一版就这么错的，
 *      而它长得像日期，不细看根本发现不了。
 *   2. 没有时间戳的节点必须留空，不许拿 created_at 顶上去。假日期半年后会被当证据用。
 *   3. 有日期的按真实时间正序排，无日期的排在后面。
 *   4. 节点会随真实数据增删 —— 记一笔回款、加一条验货，马上要出现在线上。
 */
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

const call = async (m, p) => {
  const r = await fetch(BASE + p, { method: m, headers: { 'Content-Type': 'application/json', 'X-PetInOS-Role': 'admin' } });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

let ORDER = null;
try {
  ORDER = psql(`SELECT id FROM petin_core.orders WHERE tenant_id='tenant-demo' ORDER BY created_at DESC LIMIT 1`);
} catch (e) {
  console.log(`SKIP order-timeline（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (!ORDER) { console.log('SKIP order-timeline（没有订单）'); process.exit(77); }

const TAG = `TL${Date.now().toString(36).slice(-6)}`;
const made = { insp: [], receipt: [], ship: [] };
const cleanup = () => {
  for (const id of made.insp) { try { psql(`DELETE FROM petinos.events WHERE aggregate_id='${ORDER}' AND type LIKE 'inspection.%'`); } catch {} }
  for (const id of made.insp) { try { psql(`DELETE FROM petinos.inspections WHERE id='${id}'`); } catch {} }
  for (const id of made.receipt) { try { psql(`DELETE FROM petinos.receipts WHERE id='${id}'`); } catch {} }
  for (const id of made.ship) { try { psql(`DELETE FROM petinos.shipment_lines WHERE shipment_id='${id}'`); } catch {} }
  for (const id of made.ship) { try { psql(`DELETE FROM petinos.shipments WHERE id='${id}'`); } catch {} }
};
process.on('exit', cleanup);

const tl0 = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/timeline`);

check('时间线能取到，且节点非空', () => {
  eq(tl0.status, 200, 'HTTP');
  ok(Array.isArray(tl0.body.nodes), 'nodes 不是数组');
  ok(tl0.body.nodes.length > 0, '一个节点都没有');
});

check('每个节点字段齐全，seq 从 1 连续', () => {
  tl0.body.nodes.forEach((n, i) => {
    for (const k of ['key', 'group', 'label', 'status', 'seq']) {
      if (n[k] === undefined || n[k] === null || n[k] === '') throw new Error(`第 ${i + 1} 个节点缺 ${k}`);
    }
    eq(n.seq, i + 1, `第 ${i + 1} 个节点的 seq`);
  });
});

check('日期一律 YYYY-MM-DD 或留空（不许出现 "Sat Oct 31" 这种）', () => {
  for (const n of tl0.body.nodes) {
    if (n.at === null) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.at)) throw new Error(`节点「${n.label}」的日期不规范：${JSON.stringify(n.at)}`);
  }
});

check('有日期的排在前面且按时间正序，无日期的在后', () => {
  let seenUndated = false, prev = '';
  for (const n of tl0.body.nodes) {
    if (!n.at) { seenUndated = true; continue; }
    if (seenUndated) throw new Error(`无日期节点之后又出现了有日期的「${n.label}」`);
    if (prev && n.at < prev) throw new Error(`日期没按正序：${prev} 之后是 ${n.at}`);
    prev = n.at;
  }
});

check('订单落地节点存在，日期等于库里 created_at 的那天', () => {
  const created = psql(`SELECT created_at::date::text FROM petin_core.orders WHERE id='${ORDER}'`);
  const n = tl0.body.nodes.find(x => x.key === 'order.created');
  ok(n, '没有 order.created 节点');
  eq(n.at, created, 'order.created 日期');
});

check('没有时间戳的节点留空，不拿 created_at 冒充业务日期', () => {
  const qc = tl0.body.nodes.find(x => x.key === 'quote.confirmed');
  if (qc) eq(qc.at, null, '客户确认报价的日期');
});

/* 真实数据进来要立刻出现在线上：这是"时间线"与"写死的流程清单"的分界 */
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
try { psql(`INSERT INTO petinos.inspections (id, tenant_id, order_id, kind, result, inspector, inspected_at)
            VALUES ('insp-${TAG}', 'tenant-demo', '${ORDER}', 'final', 'fail', 'TL', DATE '${today}')`);
  made.insp.push(`insp-${TAG}`); } catch (e) { console.log(`     （造验货夹具失败：${String(e.message).split('\n')[0]}）`); }
try { psql(`INSERT INTO petinos.receipts (id, tenant_id, order_id, amount, currency, method, received_at, reference)
            VALUES ('rcpt-${TAG}', 'tenant-demo', '${ORDER}', 123.45, 'USD', 'tt', now(), 'TL-REF')
            ON CONFLICT DO NOTHING`);
  made.receipt.push(`rcpt-${TAG}`); } catch (e) { console.log(`     （造回款夹具失败：${String(e.message).split('\n')[0]}）`); }

const tl1 = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/timeline`);
check('新记一笔验货马上出现在时间线上', () => {
  ok(tl1.body.nodes.some(n => n.key === `insp.insp-${TAG}`), '时间线上找不到刚建的验货');
});
check('新记一笔回款马上出现在时间线上', () => {
  const n = tl1.body.nodes.find(x => x.key === `receipt.rcpt-${TAG}`);
  ok(n, '时间线上找不到刚记的回款');
  ok(String(n.label).includes('123.45'), `回款节点没带金额：${n.label}`);
});
check('判不通过且未让步的验货会被标成"卡住"，并进 next', () => {
  const n = tl1.body.nodes.find(x => x.key === `insp.insp-${TAG}`);
  eq(n.status, 'blocked', '状态');
  ok(tl1.body.next && tl1.body.next.key === `insp.insp-${TAG}`, `next 没指向卡住的那条：${JSON.stringify(tl1.body.next)}`);
});
check('节点数随数据增加', () => {
  ok(tl1.body.nodes.length >= tl0.body.nodes.length + 2,
    `建了 2 条记录，节点只从 ${tl0.body.nodes.length} 变成 ${tl1.body.nodes.length}`);
});

/* 清掉夹具后必须立刻消失，否则等于缓存了假事实 */
cleanup();
const tl2 = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/timeline`);
check('夹具删掉后节点随之消失（不是缓存）', () => {
  ok(!tl2.body.nodes.some(n => n.key === `insp.insp-${TAG}`), '验货节点还在');
  ok(!tl2.body.nodes.some(n => n.key === `receipt.rcpt-${TAG}`), '回款节点还在');
});
made.insp = []; made.receipt = [];

/* 船务节点必须按建单时间排，不能按 id：id 是随机串，按它排会让早订的船出现在晚订的后面。
   这里把 id 故意排成"晚订的更小"，只留 created_at 能分辨先后。 */
const SHIP_A = `shp-zz-${TAG}`, SHIP_B = `shp-aa-${TAG}`;
let shipOk = false;
try {
  psql(`INSERT INTO petinos.shipments (id, tenant_id, shipment_no, order_id, status, created_at)
        VALUES ('${SHIP_A}', 'tenant-demo', 'SHP-A-${TAG}', '${ORDER}', 'booked', now() - interval '3 day'),
               ('${SHIP_B}', 'tenant-demo', 'SHP-B-${TAG}', '${ORDER}', 'booked', now() - interval '1 day')
        ON CONFLICT DO NOTHING`);
  made.ship.push(SHIP_A, SHIP_B);
  shipOk = true;
} catch (e) { console.log(`     （造船务夹具失败：${String(e.message).split('\n')[0]}）`); }

if (shipOk) {
  const tl3 = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/timeline`);
  check('船务节点按建单时间排，不按随机 id 排', () => {
    const iA = tl3.body.nodes.findIndex(n => n.key === `ship.${SHIP_A}.booked`);
    const iB = tl3.body.nodes.findIndex(n => n.key === `ship.${SHIP_B}.booked`);
    ok(iA >= 0 && iB >= 0, `两条船务没都出现在时间线上：A=${iA} B=${iB}`);
    ok(iA < iB, `早订的船（${SHIP_A}）排到了晚订的（${SHIP_B}）后面：A=${iA} B=${iB}`);
  });
  cleanup();
  made.ship = [];
}

const missing = await call('GET', '/api/orders/order-does-not-exist/timeline');
check('不存在的订单返回 404', () => eq(missing.status, 404, 'HTTP'));

console.log(`\n${fail ? 'FAIL' : 'PASS'} order-timeline：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
