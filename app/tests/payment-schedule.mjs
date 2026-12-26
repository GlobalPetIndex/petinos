/**
 * 付款计划（定金 / 尾款分期）与回款核销的验收。
 *
 * 要钉住的是四件事，都是"算错钱"这一类：
 *   1. 按比例拆出来的各期合计 = 订单金额（含四舍五入的零头处理）
 *   2. 登记回款会自动核销，状态从回款算出来，不许手工标"已付"
 *   3. 逾期按**期次**算，不是按整单算 —— 定金到了、尾款过期，要能催到点上
 *   4. 已核销的期次不能被删、不能被豁免，否则账上会凭空少一笔
 *
 * 夹具用一个"还没有任何回款"的真实订单：只在它上面加班期，跑完删干净。
 * 不新建订单 —— 订单要挂报价与客户，造一条假订单污染面比省这点事大得多。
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
  console.log(`SKIP payment-schedule（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (!ORDER) {
  console.log('SKIP payment-schedule（没有可用于夹具的订单：库里每张单都有回款或分期）');
  process.exit(77);
}
console.log(`夹具订单：${ORDER} · ${CURRENCY} ${AMOUNT}`);

const cleanup = () => {
  try { psql(`DELETE FROM petinos.receipts WHERE order_id='${ORDER}' AND reference LIKE 'PS-TEST-%'`); } catch {}
  try { psql(`DELETE FROM petinos.payment_schedule WHERE order_id='${ORDER}'`); } catch {}
};
cleanup();
process.on('exit', cleanup);

/* ── 1. 按模板生成 ─────────────────────────────────────────────────────── */
const created = await call('POST', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`, { template: '30-70' });
check('30-70 模板生成两期', () => {
  if (created.status !== 201) throw new Error(`HTTP ${created.status} ${JSON.stringify(created.body).slice(0, 120)}`);
  if (created.body.length !== 2) throw new Error(`实际 ${created.body.length} 期`);
  if (created.body[0].trigger !== 'pi_confirmed') throw new Error(`第一期条款是 ${created.body[0].trigger}`);
  if (created.body[1].trigger !== 'bl_copy') throw new Error(`第二期条款是 ${created.body[1].trigger}`);
});
check('各期合计等于订单金额（零头由末期吸收）', () => {
  const sum = created.body.reduce((s, x) => s + Number(x.amount), 0);
  if (Math.abs(sum - AMOUNT) > 0.005) throw new Error(`合计 ${sum} ≠ 订单 ${AMOUNT}`);
});
check('比例 30/70 落在 30 与 70', () => {
  if (Number(created.body[0].ratio) !== 30) throw new Error(`第一期比例 ${created.body[0].ratio}`);
  if (Number(created.body[1].ratio) !== 70) throw new Error(`第二期比例 ${created.body[1].ratio}`);
});
const S1 = created.body[0].id, S2 = created.body[1].id;

const dup = await call('POST', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`, { template: '50-50' });
check('重复生成被拦（改条款不能静默覆盖）', () => {
  if (dup.status !== 409) throw new Error(`HTTP ${dup.status}`);
  if (!/付款计划/.test(dup.body.error || '')) throw new Error(`话术不对：${dup.body.error}`);
});

const mismatch = await call('POST', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`,
  { replace: true, items: [{ label: 'x', amount: 1 }] });
check('各期合计与订单金额不符 → 400', () => {
  if (mismatch.status !== 400) throw new Error(`HTTP ${mismatch.status}`);
  if (!/不一致/.test(mismatch.body.error || '')) throw new Error(`话术不对：${mismatch.body.error}`);
});

/* ── 2. 逾期按期次算 ──────────────────────────────────────────────────── */
const duePatch = await call('PUT', `/api/payment-schedule/${encodeURIComponent(S2)}`, { due_date: '2026-01-15' });
check('第二期改成过去日期后立刻算逾期', () => {
  if (duePatch.status !== 200) throw new Error(`HTTP ${duePatch.status}`);
  if (!(duePatch.body.overdueDays > 0)) throw new Error(`overdueDays=${duePatch.body.overdueDays}`);
});

const before = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`);
check('总额未付时逾期金额 = 整期金额', () => {
  const s = before.body.summary;
  if (s.overdueCount !== 1) throw new Error(`overdueCount=${s.overdueCount}`);
  if (Math.abs(s.overdueAmount - Number(created.body[1].amount)) > 0.005) {
    throw new Error(`overdueAmount=${s.overdueAmount}，第二期是 ${created.body[1].amount}`);
  }
});

/* ── 3. 回款核销 ──────────────────────────────────────────────────────── */
const r1 = await call('POST', '/api/receipts', {
  order_id: ORDER, amount: Number(created.body[0].amount), method: 'tt',
  reference: 'PS-TEST-1', schedule_id: S1,
});
check('定金到账后第一期变「已收」', () => {
  const items = (r1.body.schedule || {}).items || [];
  const it = items.find(x => x.seq === 1);
  if (!it) throw new Error('返回里没有第一期');
  if (it.status !== 'paid') throw new Error(`第一期状态 ${it.status}`);
  if (Math.abs(Number(it.paid_amount) - Number(created.body[0].amount)) > 0.005) {
    throw new Error(`已收 ${it.paid_amount} ≠ 期金额 ${created.body[0].amount}`);
  }
});
check('第二期仍是待付', () => {
  const it = ((r1.body.schedule || {}).items || []).find(x => x.seq === 2);
  if (it.status !== 'pending') throw new Error(`第二期状态 ${it.status}`);
});

const partial = await call('POST', '/api/receipts', {
  order_id: ORDER, amount: 100, method: 'tt', reference: 'PS-TEST-2',
});
check('不指定期次的回款按顺序落到第二期（部分到账）', () => {
  const it = ((partial.body.schedule || {}).items || []).find(x => x.seq === 2);
  if (it.status !== 'partial') throw new Error(`第二期状态 ${it.status}`);
  if (Math.abs(Number(it.paid_amount) - 100) > 0.005) throw new Error(`已收 ${it.paid_amount}`);
});

/* ── 4. 不许手工造账 ──────────────────────────────────────────────────── */
const handPaid = await call('PUT', `/api/payment-schedule/${encodeURIComponent(S2)}`, { status: 'paid' });
check('手工标「已付」被拒', () => {
  if (handPaid.status !== 400) throw new Error(`HTTP ${handPaid.status}`);
  if (!/自动核销/.test(handPaid.body.error || '')) throw new Error(`话术不对：${handPaid.body.error}`);
});
const waivePaid = await call('PUT', `/api/payment-schedule/${encodeURIComponent(S1)}`, { status: 'waived' });
check('已核销的期次不能豁免', () => {
  if (waivePaid.status !== 409) throw new Error(`HTTP ${waivePaid.status}`);
});
const delPaid = await call('DELETE', `/api/payment-schedule/${encodeURIComponent(S1)}`);
check('已核销的期次不能删', () => {
  if (delPaid.status !== 409) throw new Error(`HTTP ${delPaid.status}`);
});
const wrongOrder = await call('POST', '/api/receipts', {
  order_id: ORDER, amount: 1, method: 'tt', reference: 'PS-TEST-X', schedule_id: 'pays-does-not-exist',
});
check('核销到不存在的期次被拒', () => {
  if (wrongOrder.status !== 400) throw new Error(`HTTP ${wrongOrder.status}`);
});

/* ── 5. 收满 ──────────────────────────────────────────────────────────── */
const rest = Number(created.body[1].amount) - 100;
const r3 = await call('POST', '/api/receipts', {
  order_id: ORDER, amount: rest, method: 'tt', reference: 'PS-TEST-3', schedule_id: S2,
});
check('补足尾款后全部收讫', () => {
  const s = (r3.body.schedule || {}).summary || {};
  if (Math.abs(Number(s.outstanding)) > 0.005) throw new Error(`未收 ${s.outstanding}`);
  if (s.paidCount !== 2) throw new Error(`已收期数 ${s.paidCount}`);
  if (s.overdueCount !== 0) throw new Error(`逾期期数 ${s.overdueCount}（收讫后应为 0）`);
});

/* ── 6. 删回款后自愈 ──────────────────────────────────────────────────── */
/* 两笔都删：只删 30% 那笔的话，剩下那 100 是"未指定期次"的钱，
   按 FIFO 会落到第一期上 —— 那是**正确**行为，用它断言"回退"会假红。
   要验的是"钱没了，期次跟着回到未付"，所以把这一单的钱清干净。 */
psql(`DELETE FROM petinos.receipts WHERE order_id='${ORDER}' AND reference IN ('PS-TEST-1','PS-TEST-2')`);
const after = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`);
check('删掉回款后，期次状态跟着回退（全量重算，不是增量加减）', () => {
  const it = (after.body.items || []).find(x => x.seq === 1);
  if (it.status !== 'pending') throw new Error(`第一期状态 ${it.status}，已收 ${it.paid_amount}`);
  if (Number(it.paid_amount) > 0.005) throw new Error(`第一期还挂着已收 ${it.paid_amount}`);
});

cleanup();
const empty = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}/payment-schedule`);
check('清理后该订单没有遗留分期', () => {
  if ((empty.body.items || []).length) throw new Error(`还剩 ${empty.body.items.length} 期`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
