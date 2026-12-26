/**
 * 生产单发工厂（P0-3）的验收。
 *
 * 这条链路要回答的是"这单交给谁、哪天发的、工厂承诺哪天交"，
 * 所以钉住的是三件事：
 *   1. 没定工厂不发单，定金没到账默认也不发 —— 发单等于让工厂备料；
 *   2. 发单只能发一次，发了就不能原地换工厂（换工厂=换供应商）；
 *   3. 回签必须给承诺交期，跟订单 ETD 一比就得出"晚几天"，这才是整件事的目的。
 *
 * 夹具直接改一条真实生产单的六个字段，跑完按快照还原（含订单 ETD）。
 * 不新建生产单：造一张要挂报价+订单+金额，污染面远大于这点便利。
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

const day = n => {
  const d = new Date(); d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const TODAY = day(0);

let PO = null;
try {
  PO = psql(`SELECT p.id || '|' || COALESCE(p.order_id,'') || '|' || COALESCE(p.supplier_id,'') || '|'
                  || COALESCE(p.issued_at::text,'') || '|' || COALESCE(p.issued_via,'') || '|'
                  || COALESCE(p.factory_ack_at::text,'') || '|' || COALESCE(p.commit_date::text,'') || '|'
                  || p.payment_status
               FROM petinos.production_orders p ORDER BY p.id LIMIT 1`);
} catch (e) {
  console.log(`SKIP production-issue（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (!PO) {
  console.log('SKIP production-issue（没有生产单可做夹具）');
  process.exit(77);
}
const [PID, ORDER_ID, SUP0, ISSUED0, VIA0, ACK0, COMMIT0, PAY0] = PO.split('|');
const ETD0 = ORDER_ID ? psql(`SELECT COALESCE(etd::text,'') FROM petin_core.orders WHERE id='${ORDER_ID}'`) : '';
console.log(`夹具生产单：${PID} · 订单 ${ORDER_ID || '(无)'} · 收款状态 ${PAY0} · ETD ${ETD0 || '(无)'}`);

const SUP = psql(`SELECT id FROM petinos.accounts WHERE tenant_id='tenant-demo' AND kind IN ('supplier','both') ORDER BY id LIMIT 1`);
const SUP2 = psql(`SELECT id FROM petinos.accounts WHERE tenant_id='tenant-demo' AND kind IN ('supplier','both') ORDER BY id OFFSET 1 LIMIT 1`);
if (!SUP) { console.log('SKIP production-issue（没有供应商可指派）'); process.exit(77); }

const cleanup = () => {
  const q = v => (v === '' || v === undefined ? 'NULL' : `'${v}'`);
  try {
    psql(`UPDATE petinos.production_orders SET
             supplier_id='${SUP0}', issued_at=${ISSUED0 ? `'${ISSUED0}'` : 'NULL'}, issued_via='${VIA0}',
             factory_ack_at=${ACK0 ? `'${ACK0}'` : 'NULL'}, commit_date=${COMMIT0 ? `'${COMMIT0}'` : 'NULL'},
             payment_status='${PAY0}'
           WHERE id=${PID}`);
  } catch {}
  if (ORDER_ID) {
    try { psql(`UPDATE petin_core.orders SET etd=${ETD0 ? `'${ETD0}'` : 'NULL'} WHERE id='${ORDER_ID}'`); } catch {}
  }
  try { psql(`DELETE FROM petinos.events WHERE aggregate_type='production' AND aggregate_id='${PID}'`); } catch {}
  void q;
};
/* 起点清空发单痕迹，否则"未发单"的负样本会假红 */
try {
  psql(`UPDATE petinos.production_orders SET supplier_id='', issued_at=NULL, issued_via='',
           factory_ack_at=NULL, commit_date=NULL WHERE id=${PID}`);
} catch (e) {
  console.log(`SKIP production-issue（清不干净夹具：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
process.on('exit', cleanup);

/* ── 1. 指派 ──────────────────────────────────────────────────────────── */
const noSupplier = await call('POST', `/api/production-orders/${PID}/issue`, { issued_via: 'email' });
check('没定工厂不能发单', () => {
  if (noSupplier.status !== 409) throw new Error(`HTTP ${noSupplier.status} ${JSON.stringify(noSupplier.body).slice(0, 140)}`);
  if (noSupplier.body.code !== 'po_no_supplier') throw new Error(`code=${noSupplier.body.code}`);
  if (!/工厂/.test(noSupplier.body.error || '')) throw new Error(`话术：${noSupplier.body.error}`);
});

const ghost = await call('POST', `/api/production-orders/${PID}/supplier`, { supplier_id: 'acct-does-not-exist' });
check('指派不存在的工厂 → 400', () => {
  if (ghost.status !== 400) throw new Error(`HTTP ${ghost.status}`);
  if (!/档案/.test(ghost.body.error || '')) throw new Error(`话术：${ghost.body.error}`);
});

const assigned = await call('POST', `/api/production-orders/${PID}/supplier`, { supplier_id: SUP });
check('指派真工厂后带回工厂名', () => {
  if (assigned.status !== 200) throw new Error(`HTTP ${assigned.status} ${JSON.stringify(assigned.body).slice(0, 140)}`);
  if (assigned.body.supplier_id !== SUP) throw new Error(`supplier_id=${assigned.body.supplier_id}`);
  if (!assigned.body.supplier_name) throw new Error('没带回工厂名');
  if (assigned.body.issue_state !== 'draft') throw new Error(`issue_state=${assigned.body.issue_state}`);
});

const ackEarly = await call('POST', `/api/production-orders/${PID}/ack`, { commit_date: day(10) });
check('没发单不能回签', () => {
  if (ackEarly.status !== 409) throw new Error(`HTTP ${ackEarly.status}`);
  if (ackEarly.body.code !== 'po_not_issued') throw new Error(`code=${ackEarly.body.code}`);
});

const badVia = await call('POST', `/api/production-orders/${PID}/issue`, { issued_via: 'fax' });
check('发送方式只认五种', () => {
  if (badVia.status !== 400) throw new Error(`HTTP ${badVia.status}`);
  if (!Array.isArray(badVia.body.allowed) || badVia.body.allowed.length !== 5) throw new Error(`allowed=${JSON.stringify(badVia.body.allowed)}`);
});

/* ── 2. 定金闸门 ──────────────────────────────────────────────────────── */
psql(`UPDATE petinos.production_orders SET payment_status='pending' WHERE id=${PID}`);
const unpaid = await call('POST', `/api/production-orders/${PID}/issue`, { issued_via: 'email', issued_at: TODAY });
check('定金未到账时发工厂被拦', () => {
  if (unpaid.status !== 409) throw new Error(`HTTP ${unpaid.status} ${JSON.stringify(unpaid.body).slice(0, 140)}`);
  if (unpaid.body.code !== 'po_unpaid') throw new Error(`code=${unpaid.body.code}`);
  if (!/定金/.test(unpaid.body.error || '')) throw new Error(`话术：${unpaid.body.error}`);
});

const issued = await call('POST', `/api/production-orders/${PID}/issue`, { issued_via: 'email', issued_at: TODAY, confirm_unpaid: true });
check('显式确认后可以发单，发单日与方式落库', () => {
  if (issued.status !== 200) throw new Error(`HTTP ${issued.status} ${JSON.stringify(issued.body).slice(0, 160)}`);
  if (issued.body.issued_at !== TODAY) throw new Error(`issued_at=${issued.body.issued_at}`);
  if (issued.body.issued_via !== 'email') throw new Error(`issued_via=${issued.body.issued_via}`);
  if (issued.body.issue_state !== 'issued') throw new Error(`issue_state=${issued.body.issue_state}`);
  if (issued.body.issued_via_label !== '邮件') throw new Error(`中文名=${issued.body.issued_via_label}`);
});
check('强发把"定金未到账"写进事件', () => {
  const raw = psql(`SELECT payload::text FROM petinos.events
                     WHERE aggregate_type='production' AND aggregate_id='${PID}' AND type='production.issued'
                     ORDER BY created_at DESC LIMIT 1`);
  if (!raw) throw new Error('没有 production.issued 事件');
  const p = JSON.parse(raw);
  if (p.unlocked_by_confirm !== true) throw new Error(`unlocked_by_confirm=${p.unlocked_by_confirm}`);
  if (p.issued_via !== 'email') throw new Error(`issued_via=${p.issued_via}`);
});

const dup = await call('POST', `/api/production-orders/${PID}/issue`, { issued_via: 'im', confirm_unpaid: true });
check('重复发单被拦', () => {
  if (dup.status !== 409) throw new Error(`HTTP ${dup.status}`);
  if (dup.body.code !== 'po_already_issued') throw new Error(`code=${dup.body.code}`);
});

if (SUP2) {
  const swap = await call('POST', `/api/production-orders/${PID}/supplier`, { supplier_id: SUP2 });
  check('已发单不能原地换工厂（换工厂=换供应商）', () => {
    if (swap.status !== 409) throw new Error(`HTTP ${swap.status}`);
    if (swap.body.code !== 'po_issued') throw new Error(`code=${swap.body.code}`);
  });
}

/* ── 3. 回签与承诺交期 ─────────────────────────────────────────────────── */
const noCommit = await call('POST', `/api/production-orders/${PID}/ack`, { factory_ack_at: TODAY });
check('回签必须给承诺交期', () => {
  if (noCommit.status !== 400) throw new Error(`HTTP ${noCommit.status}`);
  if (!/承诺交期/.test(noCommit.body.error || '')) throw new Error(`话术：${noCommit.body.error}`);
});

const ackBefore = await call('POST', `/api/production-orders/${PID}/ack`, { factory_ack_at: day(-5), commit_date: day(20) });
check('回签日早于发单日 → 400', () => {
  if (ackBefore.status !== 400) throw new Error(`HTTP ${ackBefore.status}`);
  if (!/早于发单/.test(ackBefore.body.error || '')) throw new Error(`话术：${ackBefore.body.error}`);
});

const commitEarly = await call('POST', `/api/production-orders/${PID}/ack`, { factory_ack_at: TODAY, commit_date: day(-1) });
check('承诺交期早于回签日 → 400', () => {
  if (commitEarly.status !== 400) throw new Error(`HTTP ${commitEarly.status}`);
  if (!/早于回签日/.test(commitEarly.body.error || '')) throw new Error(`话术：${commitEarly.body.error}`);
});

if (ORDER_ID) {
  /* 日期一律相对今天生成：写死 2026-11 的夹具只要过了一个月就会
     撞上"承诺交期早于回签日"的正常校验，把日期风险用例全判红。 */
  const ETD = day(15);
  const LATE = day(25);
  const EARLY = day(10);
  psql(`UPDATE petin_core.orders SET etd='${ETD}' WHERE id='${ORDER_ID}'`);
  const late = await call('POST', `/api/production-orders/${PID}/ack`, { factory_ack_at: TODAY, commit_date: LATE });
  check('承诺晚于订单 ETD → 算出晚 10 天并标风险', () => {
    if (late.status !== 200) throw new Error(`HTTP ${late.status} ${JSON.stringify(late.body).slice(0, 160)}`);
    if (Number(late.body.late_days) !== 10) throw new Error(`late_days=${late.body.late_days}`);
    if (late.body.late_risk !== true) throw new Error(`late_risk=${late.body.late_risk}`);
    const p = late.body.production || {};
    if (p.commit_date !== LATE) throw new Error(`commit_date=${p.commit_date}`);
    if (p.etd !== ETD) throw new Error(`etd=${p.etd}`);
    if (p.issue_state !== 'acked') throw new Error(`issue_state=${p.issue_state}`);
  });

  const onTime = await call('POST', `/api/production-orders/${PID}/ack`, { factory_ack_at: TODAY, commit_date: EARLY });
  check('承诺早于 ETD → 不算风险', () => {
    if (onTime.status !== 200) throw new Error(`HTTP ${onTime.status}`);
    if (onTime.body.late_risk !== false) throw new Error(`late_risk=${onTime.body.late_risk}`);
    if (Number(onTime.body.late_days) !== -5) throw new Error(`late_days=${onTime.body.late_days}`);
  });
}

/* ── 4. 清理还原 ──────────────────────────────────────────────────────── */
cleanup();
check('夹具已按快照还原（不留痕）', () => {
  const now = psql(`SELECT COALESCE(supplier_id,'') || '|' || COALESCE(issued_at::text,'') || '|' || COALESCE(issued_via,'') || '|' ||
                           COALESCE(factory_ack_at::text,'') || '|' || COALESCE(commit_date::text,'') || '|' || payment_status
                      FROM petinos.production_orders WHERE id=${PID}`);
  const want = [SUP0, ISSUED0, VIA0, ACK0, COMMIT0, PAY0].join('|');
  if (now !== want) throw new Error(`现状 ${now} ≠ 快照 ${want}`);
  if (ORDER_ID) {
    const etd = psql(`SELECT COALESCE(etd::text,'') FROM petin_core.orders WHERE id='${ORDER_ID}'`);
    if (etd !== ETD0) throw new Error(`ETD 未还原：${etd} ≠ ${ETD0}`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
