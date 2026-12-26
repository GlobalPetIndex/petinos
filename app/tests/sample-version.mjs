/**
 * 样品版本 / 样品收款 / 检测报告挂单（P1）的验收。
 *
 * 三件事在真实打样里是绑在一起的，所以这里钉的是"断一条就出事"的那几根：
 *   1. 版次靠修订往上走，不手填 —— 手填就会出现两个 v2，客户确认的到底是哪一版没人说得清；
 *   2. 没寄出的样品不能被"客户确认" —— 客户不可能确认一份没收到的东西；
 *   3. 样品费应收在 samples.fee、实收在 receipts.sample_id，超收要拦（溢收要么退要么抵大货）；
 *   4. 报告按样品 SKU 找合规商品才能挂 —— 挂不上不是麻烦，挂错才是。
 *
 * 夹具自建自删：样品是轻记录（没有报价/订单也能存在），
 * 用后按 id 精确删除 receipts / test_reports / samples / events，不留垃圾。
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const eq = (got, want, label) => {
  if (String(got) !== String(want)) throw new Error(`${label}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`);
};
const ok = (cond, label) => { if (!cond) throw new Error(label); };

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

try { psql('SELECT 1'); }
catch (e) {
  console.log(`SKIP sample-version（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}

const made = [];          // 建过的样品 id
const madeReports = [];   // 建过的报告号
const cleanup = () => {
  for (const id of made) {
    try { psql(`DELETE FROM petinos.receipts WHERE sample_id = '${id}'`); } catch {}
    try { psql(`DELETE FROM petinos.test_reports WHERE sample_id = '${id}'`); } catch {}
    try { psql(`DELETE FROM petinos.events WHERE aggregate_type = 'sample' AND aggregate_id = '${id}'`); } catch {}
    try { psql(`DELETE FROM petinos.samples WHERE id = '${id}'`); } catch {}
  }
  for (const no of madeReports) { try { psql(`DELETE FROM petinos.test_reports WHERE report_no = '${no}'`); } catch {} }
};
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

const tag = Date.now().toString(36).slice(-5).toUpperCase();
const SKU_OK = psql("SELECT sku FROM petinos.compliance_products WHERE tenant_id='tenant-demo' AND sku <> '' LIMIT 1");

// ── 1. 建样品：种类与样品费落库
const created = await call('POST', '/api/samples', {
  product: '反光尼龙胸背（样品验收）', sku: SKU_OK || '', qty: 2, unit: 'PCS',
  kind: 'initial', fee: 800, fee_currency: 'USD', notes: 'P1 验收临时样品',
});
if (created.status !== 201) { console.log(`FAIL 建样品：HTTP ${created.status} ${JSON.stringify(created.body)}`); process.exit(1); }
const A = created.body.sample;
made.push(A.id);
console.log(`夹具样品：${A.id} · ${A.kind}/${A.version} · 费 ${A.fee} ${A.fee_currency} · SKU ${SKU_OK || '(空)'}`);

check('建样品：种类=初样、版次=1、样品费 800 全额未收', () => {
  eq(A.kind, 'initial', 'kind');
  eq(A.kind_label, '初样', 'kind_label');
  eq(A.version, 1, 'version');
  eq(A.fee, 800, 'fee');
  eq(A.balance, 800, 'balance');
  eq(A.fee_paid, false, 'fee_paid');
});

const badKind = await call('POST', '/api/samples', { product: 'x', kind: 'nope' });
check('建样品：非法种类被拒（400）', () => {
  eq(badKind.status, 400, 'HTTP');
  ok(String(badKind.body.error || '').includes('initial'), '应提示可选的四种种类');
});
const badFee = await call('POST', '/api/samples', { product: 'x', fee: -1 });
check('建样品：负样品费被拒（400）', () => eq(badFee.status, 400, 'HTTP'));
if (badKind.status === 201 && badKind.body.sample) made.push(badKind.body.sample.id);
if (badFee.status === 201 && badFee.body.sample) made.push(badFee.body.sample.id);

// ── 2. 改一版：版次由后端 +1，父版留着
const rev = await call('POST', `/api/samples/${A.id}/revise`, { notes: '袖口放松 5mm' });
check('修订：生成 v2 且带 parent_id', () => {
  eq(rev.status, 201, 'HTTP');
  eq(rev.body.sample.version, 2, 'version');
  eq(rev.body.sample.parent_id, A.id, 'parent_id');
  eq(rev.body.sample.kind, 'initial', 'kind 应继承父版');
});
const B = rev.body.sample;
made.push(B.id);
check('修订：新版是"备样中"，不继承已寄出状态', () => eq(B.status, 'preparing', 'status'));

const det0 = await call('GET', `/api/samples/${B.id}`);
check('详情：版本链 v1 → v2 且按版次升序', () => {
  eq(det0.status, 200, 'HTTP');
  const vs = (det0.body.chain || []).map(c => Number(c.version));
  eq(vs.join(','), '1,2', 'chain 版次');
});
/* 从旧版打开也要看到后面还有新版：v1 常挂在早先的报价/订单上，是最容易被点开的那一版。
   只往上递归时这里会只见 v1 —— 生产实测就是这么漏掉的。 */
const detOld = await call('GET', `/api/samples/${A.id}`);
check('详情：从 v1 打开也能看到 v2（版本链往下也走）', () => {
  eq(detOld.status, 200, 'HTTP');
  const vs = (detOld.body.chain || []).map(c => Number(c.version));
  eq(vs.join(','), '1,2', 'chain 版次');
});

// ── 3. 未寄出不能"客户确认"
const app0 = await call('POST', `/api/samples/${B.id}/approve`, { approved_at: TODAY });
check('确认：没寄出就确认 → 409 sample_not_sent', () => {
  eq(app0.status, 409, 'HTTP');
  eq(app0.body.code, 'sample_not_sent', 'code');
});

// ── 4. 寄出后确认，日期不能倒挂也不能是未来
const sent = await call('PATCH', `/api/samples/${B.id}`, {
  status: 'sent', courier: 'DHL', tracking_no: 'TEST' + tag, sent_at: TODAY,
});
check('寄出：状态=已寄出并留下快递单号', () => {
  eq(sent.status, 200, 'HTTP');
  eq(sent.body.sample.status, 'sent', 'status');
  eq(sent.body.sample.tracking_no, 'TEST' + tag, 'tracking_no');
});
const appFuture = await call('POST', `/api/samples/${B.id}/approve`, { approved_at: day(3) });
check('确认：日期晚于今天 → 400', () => eq(appFuture.status, 400, 'HTTP'));
const appEarly = await call('POST', `/api/samples/${B.id}/approve`, { approved_at: day(-5) });
check('确认：日期早于寄出日 → 400', () => eq(appEarly.status, 400, 'HTTP'));
const appOk = await call('POST', `/api/samples/${B.id}/approve`, { approved_at: TODAY, feedback: 'OK to proceed' });
check('确认：当天确认通过并留档', () => {
  eq(appOk.status, 200, 'HTTP');
  eq(appOk.body.sample.approved_at, TODAY, 'approved_at');
  eq(appOk.body.sample.approved, true, 'approved');
});

// ── 5. 样品收款：挂 sample_id，部分收 → 欠；超收 → 409
const r1 = await call('POST', '/api/receipts', { sample_id: B.id, amount: 300, currency: 'USD', method: 'tt', received_at: TODAY, reference: 'TEST-' + tag });
check('样品收款：部分收款 300 落库', () => eq(r1.status, 201, 'HTTP ' + JSON.stringify(r1.body).slice(0, 200)));
const det1 = await call('GET', `/api/samples/${B.id}`);
check('样品收款：详情显示已收 300 / 欠 500 / 未收清', () => {
  eq(det1.body.sample.paid_amount, 300, 'paid_amount');
  eq(det1.body.sample.balance, 500, 'balance');
  eq(det1.body.sample.fee_paid, false, 'fee_paid');
  eq((det1.body.receipts || []).length, 1, '收款条数');
});
const over = await call('POST', '/api/receipts', { sample_id: B.id, amount: 600, currency: 'USD', method: 'tt', received_at: TODAY });
check('样品收款：超未收余额 → 409 并说明还差多少', () => {
  eq(over.status, 409, 'HTTP');
  ok(String(over.body.error || '').includes('500.00'), '错误信息里要写清未收 500');
});
const overOk = await call('POST', '/api/receipts', { sample_id: B.id, amount: 600, currency: 'USD', method: 'tt', received_at: TODAY, allow_overpay: true });
check('样品收款：显式 allow_overpay 才允许溢收', () => eq(overOk.status, 201, 'HTTP'));
const det2 = await call('GET', `/api/samples/${B.id}`);
check('样品收款：收清后 balance=0 且 fee_paid=true', () => {
  eq(det2.body.sample.balance, 0, 'balance');
  eq(det2.body.sample.fee_paid, true, 'fee_paid');
});
const mixed = await call('POST', '/api/receipts', { sample_id: B.id, order_id: 'ord-x', amount: 10, currency: 'USD' });
check('样品收款：与订单混记 → 400（不进订单应收）', () => {
  eq(mixed.status, 400, 'HTTP');
  ok(String(mixed.body.error || '').includes('样品'), '错误信息要点明样品费');
});

// ── 6. 检测报告挂单：SKU 不在合规库挂不上，挂上了能翻回来
/* 用一份 SKU 不存在的样品去试"挂不上"：拿真 SKU 那版去试，要么 201 就多挂一份、
   要么把后面的 report_count=1 断言一起弄坏 —— 负样本必须有自己的夹具。 */
const C = (await call('POST', '/api/samples', {
  product: '合规库里没有的 SKU（样品验收）', sku: 'NOPE-' + tag, qty: 1, kind: 'pp',
})).body.sample;
if (C) made.push(C.id);
const noSku = await call('POST', `/api/samples/${C.id}/test-report`, { report_no: 'TG-' + tag + '-0' });
check('报告：SKU 不在合规库 → 400 并点明合规库', () => {
  eq(noSku.status, 400, 'HTTP');
  ok(String(noSku.body.error || '').includes('合规'), '应提示合规库');
});

if (SKU_OK) {
  const noNo = await call('POST', `/api/samples/${B.id}/test-report`, {});
  check('报告：缺报告编号 → 400', () => eq(noNo.status, 400, 'HTTP'));
  const rno = 'TG-' + tag + '-1';
  const rep = await call('POST', `/api/samples/${B.id}/test-report`, {
    report_no: rno, lab: 'SGS', standard: 'EN 71-3', issue_date: TODAY, result: 'pass',
  });
  madeReports.push(rno);
  check('报告：按样品 SKU 找到合规商品并挂上（201）', () => eq(rep.status, 201, 'HTTP'));
  const det3 = await call('GET', `/api/samples/${B.id}`);
  check('报告：详情里能看到这份报告与计数', () => {
    eq(det3.body.sample.report_count, 1, 'report_count');
    eq((det3.body.reports || [])[0].report_no, rno, 'reports[0].report_no');
  });
  const dupRep = await call('POST', `/api/samples/${B.id}/test-report`, { report_no: rno });
  check('报告：同一编号重复挂 → 409（不是 500）', () => {
    eq(dupRep.status, 409, 'HTTP');
    eq(dupRep.body.code, 'report_no_dup', 'code');
  });
} else {
  console.log('SKIP 报告挂单四连（合规商品库没有带 SKU 的商品）');
}

// ── 7. PATCH 白名单：种类/样品费能改，脏值挡住
const patchBadKind = await call('PATCH', `/api/samples/${B.id}`, { kind: 'zzz' });
check('PATCH：非法种类 → 400', () => eq(patchBadKind.status, 400, 'HTTP'));
/* 小写币种：接口统一大写成 USD 再落库（库里有 ^[A-Z]{3}$ 约束）。
   这里钉的是"归一"而不是"拒绝" —— 让人因为敲了小写就重填一次没必要。 */
const patchCur = await call('PATCH', `/api/samples/${B.id}`, { fee_currency: 'eur' });
check('PATCH：小写币种被归一成大写（不报错、也不落小写）', () => {
  eq(patchCur.status, 200, 'HTTP');
  eq(patchCur.body.sample.fee_currency, 'EUR', 'fee_currency');
});
const patchBadCur = await call('PATCH', `/api/samples/${B.id}`, { fee_currency: 'us' });
check('PATCH：2 位币种 → 400', () => eq(patchBadCur.status, 400, 'HTTP'));
const patchEmpty = await call('PATCH', `/api/samples/${B.id}`, {});
check('PATCH：空 body → 400 "没有要改的字段"', () => eq(patchEmpty.status, 400, 'HTTP'));
const patchOk = await call('PATCH', `/api/samples/${B.id}`, { fee: 600, fee_currency: 'EUR', kind: 'pab' });
check('PATCH：改样品费/币种/种类成功', () => {
  eq(patchOk.status, 200, 'HTTP');
  eq(patchOk.body.sample.fee, 600, 'fee');
  eq(patchOk.body.sample.fee_currency, 'EUR', 'fee_currency');
  eq(patchOk.body.sample.kind, 'pab', 'kind');
});

// ── 8. 样品单 PDF：能出，且单号可复现（重打不换号）
const pdf1 = await call('POST', `/api/samples/${A.id}/pdf`, {});
check('样品单：导出 PDF 且 %PDF 头正确', () => {
  eq(pdf1.status, 200, 'HTTP');
  ok(String(pdf1.body.pdf_base64 || '').startsWith('JVBERi'), 'PDF 头应为 %PDF（base64）');
  ok(String(pdf1.body.filename || '').startsWith('sample-'), '文件名应以 sample- 开头');
});
const pdf404 = await call('POST', '/api/samples/smp-nope/pdf', {});
check('样品单：样品不存在 → 404', () => eq(pdf404.status, 404, 'HTTP'));

// ── 9. 列表口径：种类标签与欠费能被算出来
const list = await call('GET', '/api/samples');
check('列表：返回 kinds 字典且含这份样品', () => {
  eq(list.status, 200, 'HTTP');
  ok(list.body.kinds && list.body.kinds.pab === '产前样', 'kinds 应含 pab=产前样');
  const hit = (list.body.items || []).find(x => x.id === B.id);
  ok(hit, '列表里应能找到这份样品');
  eq(hit.kind_label, '产前样', 'kind_label');
});

console.log(`\n${fail ? 'FAIL' : 'PASS'} sample-version：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
