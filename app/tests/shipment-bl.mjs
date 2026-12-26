/**
 * 提单放单留痕（P0-2）的验收。
 *
 * 这条链路防的是一件真会吵架的事：尾款收齐、业务把正本提单寄出，
 * 三个月后客户说没收到，系统里查不到任何一次放单动作。
 * 所以要钉住的是"证据"和"闸门"，不是"字段存在"：
 *
 *   1. 未离港不能放单 —— 提单是已装船提单，没有 ATD 就没有提单可放
 *   2. 放单前该到账的款未收清要显式确认，强放必须把未收金额写进事件
 *   3. 正本必须留快递公司与单号（电放不强制，它不出纸面）
 *   4. 日期不许倒挂：放单不晚于今天、不早于 ATD；签收不早于放单
 *   5. bl_* 六列不能从 PATCH /api/shipments 顺手写进去 —— 那样闸门等于没有
 *
 * 夹具用接口造两条真船务（一条留 planning 验闸门，一条推进到 departed 验放单），
 * 订单用"还没有任何回款与分期"的真实单，跑完删干净。
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, {
    method, headers: { 'Content-Type': 'application/json', 'X-PetInOS-Role': 'admin' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

const dayOffset = n => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const TODAY = dayOffset(0);
const ATD = dayOffset(-12);
const FUTURE = dayOffset(1);

let ORDER = null, AMOUNT = 0, CURRENCY = 'USD';
try {
  const row = psql(`SELECT o.id || '|' || o.amount || '|' || trim(o.currency)
                      FROM petin_core.orders o
                     WHERE o.tenant_id = 'tenant-demo'
                       AND NOT EXISTS (SELECT 1 FROM petinos.receipts r WHERE r.order_id = o.id)
                       AND NOT EXISTS (SELECT 1 FROM petinos.payment_schedule s WHERE s.order_id = o.id)
                     ORDER BY o.created_at DESC LIMIT 1`);
  [ORDER, AMOUNT, CURRENCY] = row.split('|');
  AMOUNT = Number(AMOUNT);
} catch (e) {
  console.log(`SKIP shipment-bl（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (!ORDER) {
  console.log('SKIP shipment-bl（没有可用于夹具的订单：库里每张单都有回款或分期）');
  process.exit(77);
}
console.log(`夹具订单：${ORDER} · ${CURRENCY} ${AMOUNT}`);

const SIDS = [];
const cleanup = () => {
  for (const id of SIDS) {
    try { psql(`DELETE FROM petinos.events WHERE aggregate_type='shipment' AND aggregate_id='${id}'`); } catch {}
    try { psql(`DELETE FROM petinos.shipments WHERE id='${id}'`); } catch {}
  }
  try { psql(`DELETE FROM petinos.receipts WHERE order_id='${ORDER}' AND reference LIKE 'BL-TEST-%'`); } catch {}
  try { psql(`DELETE FROM petinos.payment_schedule WHERE order_id='${ORDER}'`); } catch {}
};
cleanup();
process.on('exit', cleanup);

/* 两条船务：A 用来验"未离港不能放单"，然后推进；B 用来验"款收清了不拦 + 电放免快递"。 */
const mkShip = async (booking) => {
  const r = await call('POST', '/api/shipments', {
    order_id: ORDER, mode: 'sea', container_type: '40HQ', booking_no: booking,
    carrier: 'BL-TEST-LINE', pol: 'Ningbo', pod: 'Hamburg', etd: ATD,
  });
  if (r.status !== 201) throw new Error(`建船务失败：HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  SIDS.push(r.body.shipment.id);
  return r.body.shipment.id;
};
const A = await mkShip('BL-TEST-BKG-A');
const B = await mkShip('BL-TEST-BKG-B');

/* ── 1. 闸门：未离港 / 未放单 ─────────────────────────────────────────── */
const early = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX001', bl_courier: 'DHL', bl_tracking: '123' });
check('未离港不能放单（提单是已装船提单）', () => {
  if (early.status !== 409) throw new Error(`HTTP ${early.status} ${JSON.stringify(early.body).slice(0, 140)}`);
  if (early.body.code !== 'bl_not_departed') throw new Error(`code=${early.body.code}`);
  if (!/ATD/.test(early.body.error || '')) throw new Error(`话术没提 ATD：${early.body.error}`);
});

const patchEarly = await call('PATCH', `/api/shipments/${A}/bl`, { bl_no: 'BLX001' });
check('未放单不能用更正接口补记放单（否则闸门可绕）', () => {
  if (patchEarly.status !== 409) throw new Error(`HTTP ${patchEarly.status}`);
});

/* 推进到已离港。账单里同时给 ATD —— move 的合并逻辑会带上它。 */
const moved = await call('POST', `/api/shipments/${A}/move`, { status: 'departed', atd: ATD });
check('船务推进到「已离港」', () => {
  if (moved.status !== 200) throw new Error(`HTTP ${moved.status} ${JSON.stringify(moved.body).slice(0, 160)}`);
  if (moved.body.shipment.status !== 'departed') throw new Error(`状态 ${moved.body.shipment.status}`);
});
await call('POST', `/api/shipments/${B}/move`, { status: 'departed', atd: ATD });

/* ── 2. 字段校验 ──────────────────────────────────────────────────────── */
const noNo = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_courier: 'DHL', bl_tracking: 'T1' });
check('不给提单号 → 400', () => {
  if (noNo.status !== 400) throw new Error(`HTTP ${noNo.status}`);
  if (!/提单号/.test(noNo.body.error || '')) throw new Error(`话术：${noNo.body.error}`);
});

const badType = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'fax', bl_no: 'BLX001' });
check('提单类型只认正本/电放/海运单', () => {
  if (badType.status !== 400) throw new Error(`HTTP ${badType.status}`);
  if (!/正本/.test(badType.body.error || '')) throw new Error(`话术：${badType.body.error}`);
});

const noCourier = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX001' });
check('正本不记快递公司与单号 → 400', () => {
  if (noCourier.status !== 400) throw new Error(`HTTP ${noCourier.status}`);
  if (!/快递/.test(noCourier.body.error || '')) throw new Error(`话术：${noCourier.body.error}`);
});

const future = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX001', bl_courier: 'DHL', bl_tracking: 'T1', bl_released_at: FUTURE });
check('放单日期晚于今天 → 400', () => {
  if (future.status !== 400) throw new Error(`HTTP ${future.status}`);
  if (!/晚于今天/.test(future.body.error || '')) throw new Error(`话术：${future.body.error}`);
});

const beforeAtd = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX001', bl_courier: 'DHL', bl_tracking: 'T1', bl_released_at: dayOffset(-20) });
check('放单日期早于实际离港日 → 400', () => {
  if (beforeAtd.status !== 400) throw new Error(`HTTP ${beforeAtd.status}`);
  if (!/离港/.test(beforeAtd.body.error || '')) throw new Error(`话术：${beforeAtd.body.error}`);
});

/* ── 3. 款单对流 ──────────────────────────────────────────────────────── */
const plan = await call('POST', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`, { template: '30-70' });
check('夹具：30% 定金 + 70% 见提单副本', () => {
  if (plan.status !== 201) throw new Error(`HTTP ${plan.status} ${JSON.stringify(plan.body).slice(0, 140)}`);
  if (plan.body[1].trigger !== 'bl_copy') throw new Error(`第二期触发条件 ${plan.body[1].trigger}`);
  if (Number(plan.body[1].ratio) !== 70) throw new Error(`第二期比例 ${plan.body[1].ratio}`);
});

const blocked = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX001', bl_courier: 'DHL', bl_tracking: 'T1', bl_released_at: TODAY });
check('款未收清时放单被拦，且点名每期差多少', () => {
  if (blocked.status !== 409) throw new Error(`HTTP ${blocked.status} ${JSON.stringify(blocked.body).slice(0, 160)}`);
  if (blocked.body.code !== 'bl_unpaid') throw new Error(`code=${blocked.body.code}`);
  /* 定金也一分没收，所以拦下的是**整单**未收，不只是尾款。
     这里故意断言整单：如果只算尾款，会出现"定金没付也能放单"的荒唐结果。 */
  if (Math.abs(Number((blocked.body.pay || {}).unpaid) - AMOUNT) > 0.005) {
    throw new Error(`未收 ${(blocked.body.pay || {}).unpaid} ≠ 整单 ${AMOUNT}`);
  }
  const names = ((blocked.body.pay || {}).items || []).map(x => x.seq).sort();
  if (names.length !== 2) throw new Error(`点名了 ${names.length} 期，应为定金 + 尾款 2 期`);
  if (!/第 1 期/.test(blocked.body.error || '') || !/第 2 期/.test(blocked.body.error || '')) {
    throw new Error(`话术没点到具体期次：${blocked.body.error}`);
  }
});

const forced = await call('POST', `/api/shipments/${A}/bl-release`, {
  bl_type: 'original', bl_no: 'BLX001', bl_courier: 'DHL', bl_tracking: 'T1', bl_released_at: TODAY,
  confirm_unpaid: true,
});
check('显式确认后可以强放（OA 客户/老板点头是真实存在的）', () => {
  if (forced.status !== 200) throw new Error(`HTTP ${forced.status} ${JSON.stringify(forced.body).slice(0, 160)}`);
  const bl = forced.body.shipment.bl;
  if (bl.state !== 'released') throw new Error(`state=${bl.state}`);
  if (bl.no !== 'BLX001') throw new Error(`提单号 ${bl.no}`);
  if (bl.released_at !== TODAY) throw new Error(`放单日 ${bl.released_at}`);
});
check('强放把未收金额写进了事件（事后翻得出来）', () => {
  const raw = psql(`SELECT payload::text FROM petinos.events
                     WHERE aggregate_type='shipment' AND aggregate_id='${A}' AND type='shipment.bl_released'
                     ORDER BY created_at DESC LIMIT 1`);
  if (!raw) throw new Error('没有 bl_released 事件');
  const p = JSON.parse(raw);
  if (p.unlocked_by_confirm !== true) throw new Error(`unlocked_by_confirm=${p.unlocked_by_confirm}`);
  if (Math.abs(Number(p.unpaid) - AMOUNT) > 0.005) throw new Error(`事件里的未收 ${p.unpaid} ≠ 整单 ${AMOUNT}`);
});

const again = await call('POST', `/api/shipments/${A}/bl-release`, { bl_type: 'original', bl_no: 'BLX002', bl_courier: 'DHL', bl_tracking: 'T2' });
check('重复放单被拦（会出现两条互相矛盾的提单记录）', () => {
  if (again.status !== 409) throw new Error(`HTTP ${again.status}`);
  if (!/已经放过单/.test(again.body.error || '')) throw new Error(`话术：${again.body.error}`);
});

/* ── 4. 签收 ──────────────────────────────────────────────────────────── */
const recvEarly = await call('POST', `/api/shipments/${B}/bl-receive`, { bl_received_at: TODAY });
check('没放单不能记签收', () => {
  if (recvEarly.status !== 409) throw new Error(`HTTP ${recvEarly.status}`);
  if (recvEarly.body.code !== 'bl_not_released') throw new Error(`code=${recvEarly.body.code}`);
});

const recvBefore = await call('POST', `/api/shipments/${A}/bl-receive`, { bl_received_at: dayOffset(-13) });
check('签收日早于放单日 → 400', () => {
  if (recvBefore.status !== 400) throw new Error(`HTTP ${recvBefore.status}`);
  if (!/早于放单/.test(recvBefore.body.error || '')) throw new Error(`话术：${recvBefore.body.error}`);
});

const recv = await call('POST', `/api/shipments/${A}/bl-receive`, { bl_received_at: TODAY });
check('记签收后状态变「客户已签收」', () => {
  if (recv.status !== 200) throw new Error(`HTTP ${recv.status}`);
  const bl = recv.body.shipment.bl;
  if (bl.state !== 'received') throw new Error(`state=${bl.state}`);
  if (bl.received_at !== TODAY) throw new Error(`签收日 ${bl.received_at}`);
});

/* ── 5. 不可绕过 ──────────────────────────────────────────────────────── */
const sneak = await call('PATCH', `/api/shipments/${B}`, { bl_no: 'HACKED', bl_released_at: TODAY, bl_type: 'original' });
check('PATCH /api/shipments 写不进 bl_* 六列（白名单外）', () => {
  if (sneak.status !== 200) throw new Error(`HTTP ${sneak.status}`);
  const val = psql(`SELECT COALESCE(bl_no,'∅') || '|' || COALESCE(bl_released_at::text,'∅') FROM petinos.shipments WHERE id='${B}'`);
  if (val !== '|∅' && val !== '∅|∅') throw new Error(`库里被写进去了：${val}`);
  if (sneak.body.shipment.bl.state !== 'none') throw new Error(`返回的 bl.state=${sneak.body.shipment.bl.state}`);
});

/* ── 6. 款收清了就不拦 + 电放不强制快递 ───────────────────────────────── */
const r = await call('POST', '/api/receipts', { order_id: ORDER, amount: AMOUNT, method: 'tt', reference: 'BL-TEST-PAID' });
check('夹具：尾款收清', () => {
  if (r.status !== 201 && r.status !== 200) throw new Error(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 140)}`);
  const s = (r.body.schedule || {}).summary || {};
  if (Math.abs(Number(s.outstanding)) > 0.005) throw new Error(`还差 ${s.outstanding}`);
});

const telex = await call('POST', `/api/shipments/${B}/bl-release`, { bl_type: 'telex', bl_no: 'BLX003', bl_released_at: TODAY });
check('款收清后放单不再拦；电放不强制快递单号', () => {
  if (telex.status !== 200) throw new Error(`HTTP ${telex.status} ${JSON.stringify(telex.body).slice(0, 160)}`);
  const bl = telex.body.shipment.bl;
  if (bl.state !== 'released') throw new Error(`state=${bl.state}`);
  if (bl.type !== 'telex') throw new Error(`type=${bl.type}`);
  if (bl.courier || bl.tracking) throw new Error('电放不该被塞快递信息');
});

/* ── 7. 更正与撤回 ────────────────────────────────────────────────────── */
const fix = await call('PATCH', `/api/shipments/${B}/bl`, { bl_tracking: 'DHL-FIX-9' });
check('放单后可以更正快递单号（录错要能改，否则人会去手改库）', () => {
  if (fix.status !== 200) throw new Error(`HTTP ${fix.status}`);
  if (fix.body.shipment.bl.tracking !== 'DHL-FIX-9') throw new Error(`tracking=${fix.body.shipment.bl.tracking}`);
});

const revoke = await call('PATCH', `/api/shipments/${A}/bl`, { revoke: true, reason: '验收脚本撤回' });
check('撤回后提单信息清空，但事件留痕', () => {
  if (revoke.status !== 200) throw new Error(`HTTP ${revoke.status}`);
  const bl = revoke.body.shipment.bl;
  if (bl.state !== 'none' || bl.no) throw new Error(`撤回后仍为 ${bl.state} / ${bl.no}`);
  const n = psql(`SELECT count(*) FROM petinos.events WHERE aggregate_type='shipment' AND aggregate_id='${A}' AND type='shipment.bl_revoked'`);
  if (Number(n) < 1) throw new Error('没有 bl_revoked 事件');
});

/* ── 8. 清理 ──────────────────────────────────────────────────────────── */
cleanup();
check('清理后没有遗留船务与分期', () => {
  const left = psql(`SELECT (SELECT count(*) FROM petinos.shipments WHERE id IN ('${A}','${B}'))
                          + (SELECT count(*) FROM petinos.payment_schedule WHERE order_id='${ORDER}')`);
  if (Number(left) !== 0) throw new Error(`还残留 ${left} 条`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
