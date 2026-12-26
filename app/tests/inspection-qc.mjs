/**
 * 验货 / 出货 QC 挂单 + 报价→样品→订单串联（P2）的验收。
 *
 * 验货真正值钱的不是"记了一笔"，而是它拦得住一件事：**判了不通过还发走**。
 * 所以这套用例钉的是闸门与出路，不是字段存在：
 *   1. 判 fail 且没让步接收 → 这单离不了港（409 inspection_failed）；
 *   2. fail 之后只有两条正路：复验通过，或客户书面让步接收（要写清谁、哪天）；
 *   3. 让步接收能撤回 —— "曾经让步过又收回"本身是要能追溯的事实；
 *   4. 致命缺陷（critical）不为 0 时不允许判 pass —— AQL 对致命项判定值是 0；
 *   5. 缺陷数不能超过抽样数、验货日不能是未来、约定日不能晚于实际日；
 *   6. 报价→订单落地的那一刻，同报价的样品要自动挂到这张订单上（这条边以前没人写）。
 *
 * 夹具全部自建自删：船务用接口造（directed to departed 只需 atd），
 * 订单用一张 approved 且没有生产单的真实报价走 confirmProduction，跑完把
 * 报价状态、样品、订单、生产单、验货、事件一起还原。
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
const ok = (c, m) => { if (!c) throw new Error(m); };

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

let ORDER = null, QUOTE = null;
try {
  ORDER = psql(`SELECT id FROM petin_core.orders WHERE tenant_id='tenant-demo' ORDER BY created_at DESC LIMIT 1`);
  /* 顺带挑一张"已批准、还没有生产单"的真实报价，用来验样品回填 */
  QUOTE = psql(`SELECT q.id FROM petin_core.quotes q
                 WHERE q.tenant_id='tenant-demo' AND q.status IN ('approved','sent')
                   AND NOT EXISTS (SELECT 1 FROM petinos.production_orders p
                                    WHERE p.quote_id=q.id AND p.production_status <> 'cancelled')
                 ORDER BY q.id LIMIT 1`);
} catch (e) {
  console.log(`SKIP inspection-qc（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (!ORDER) { console.log('SKIP inspection-qc（没有订单可挂验货）'); process.exit(77); }

const madeInsp = [];
const madeShip = [];
let newOrder = null, newPo = null, newSample = null, quoteStatus0 = null;
const cleanup = () => {
  for (const id of madeInsp) { try { psql(`DELETE FROM petinos.inspections WHERE id='${id}'`); } catch {} }
  for (const id of madeShip) { try { psql(`DELETE FROM petinos.shipment_lines WHERE shipment_id='${id}'`); } catch {} }
  for (const id of madeShip) { try { psql(`DELETE FROM petinos.shipments WHERE id='${id}'`); } catch {} }
  try { psql(`DELETE FROM petinos.events WHERE aggregate_id='${ORDER}' AND type LIKE 'inspection.%'`); } catch {}
  if (newSample) { try { psql(`DELETE FROM petinos.samples WHERE id='${newSample}'`); } catch {} }
  if (newPo) { try { psql(`DELETE FROM petinos.production_orders WHERE id=${newPo}`); } catch {} }
  if (newOrder) {
    try { psql(`DELETE FROM petinos.events WHERE aggregate_id='${newOrder}'`); } catch {}
    try { psql(`DELETE FROM petin_core.orders WHERE id='${newOrder}'`); } catch {}
  }
  if (QUOTE && quoteStatus0) { try { psql(`UPDATE petin_core.quotes SET status='${quoteStatus0}' WHERE id='${QUOTE}'`); } catch {} }
};
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

const tag = Date.now().toString(36).slice(-5).toUpperCase();
console.log(`夹具订单：${ORDER}${QUOTE ? ` · 回填用报价 ${QUOTE}` : ''}`);

/* 造一条属于该订单的船务，用于验离港闸 */
const ship = await call('POST', '/api/shipments', {
  order_id: ORDER, mode: 'sea', container_type: '40HQ', booking_no: 'QC-' + tag,
  carrier: 'QC-TEST-LINE', pol: 'Ningbo', pod: 'Hamburg', etd: day(-3),
});
check('造一条船务（planning）', () => eq(ship.status, 201, 'HTTP'));
const SHIP = ship.body.shipment ? ship.body.shipment.id : null;
if (SHIP) madeShip.push(SHIP);

/* ── 1. 建单校验 ───────────────────────────────────────────────────────── */
const noOrder = await call('POST', '/api/inspections', { kind: 'final', result: 'fail' });
check('验货不挂订单 → 400（离开了订单，验货记录没有意义）', () => eq(noOrder.status, 400, 'HTTP'));
const badOrder = await call('POST', '/api/inspections', { order_id: 'order-nope', kind: 'final' });
check('挂不存在的订单 → 404', () => eq(badOrder.status, 404, 'HTTP'));
const badKind = await call('POST', '/api/inspections', { order_id: ORDER, kind: 'random' });
check('未知验货类型 → 400 并列出四档', () => {
  eq(badKind.status, 400, 'HTTP');
  ok(String(badKind.body.error || '').includes('initial'), '没列出可选类型');
});
const badResult = await call('POST', '/api/inspections', { order_id: ORDER, result: 'ok' });
check('未知结论 → 400', () => eq(badResult.status, 400, 'HTTP'));

const failCrit = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'pass', inspected_at: TODAY, critical_defects: 1, sample_size: 80,
});
check('抽到致命缺陷却判 pass → 400（AQL 致命项判定值是 0）', () => {
  eq(failCrit.status, 400, 'HTTP');
  ok(String(failCrit.body.error || '').includes('致命'), '没点明致命缺陷');
});
const overSample = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'fail', inspected_at: TODAY,
  sample_size: 10, major_defects: 8, minor_defects: 4,
});
check('缺陷数超过抽样数 → 400', () => {
  eq(overSample.status, 400, 'HTTP');
  ok(String(overSample.body.error || '').includes('抽样'), '没点明抽样数');
});
const futureDay = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'pending', inspected_at: day(2),
});
check('实际验货日是未来 → 400', () => eq(futureDay.status, 400, 'HTTP'));
const backDated = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'pending', scheduled_at: TODAY, inspected_at: day(-3),
});
check('实际验货日早于约定日 → 400', () => eq(backDated.status, 400, 'HTTP'));

/* ── 2. 判 fail → 闸门关上 ─────────────────────────────────────────────── */
const rno = 'QC-' + tag;
/* 建完立刻登记 id 再断言：断言失败也不能把行留在库里。
   上一版是先断言后登记，接口一改返回结构，行就漏了。 */
const inspId = b => (b && b.inspection && b.inspection.id) || (b && b.id) || null;
const failed = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'fail', inspected_at: TODAY,
  inspector: '客户 QC', agency: 'SGS', aql: '2.5', sample_size: 80,
  critical_defects: 0, major_defects: 4, minor_defects: 3, report_no: rno,
  notes: '拉链头毛刺，需返工',
});
const INSP = inspId(failed.body);
if (INSP) madeInsp.push(INSP);
check('登记一条尾期验货：不通过（主要 4 / 次要 3 / 抽 80）', () => {
  eq(failed.status, 201, 'HTTP');
  eq(failed.body.inspection.result, 'fail', 'result');
  eq(failed.body.inspection.defects_total, 7, 'defects_total');
  eq(failed.body.inspection.defect_rate, 8.8, 'defect_rate');
  eq(failed.body.inspection.blocking, true, 'blocking');
});

const dupNo = await call('POST', '/api/inspections', { order_id: ORDER, kind: 'final', result: 'pass', report_no: rno });
check('报告号重复 → 409（不是 500）', () => {
  eq(dupNo.status, 409, 'HTTP');
  eq(dupNo.body.code, 'inspection_report_dup', 'code');
});

const list = await call('GET', `/api/inspections?order_id=${encodeURIComponent(ORDER)}`);
check('按订单查验货：带 kinds/results/qc，且 qc 拦住离港', () => {
  eq(list.status, 200, 'HTTP');
  ok((list.body.items || []).length >= 1, '列表为空');
  ok(list.body.qc && list.body.qc.blocking === true, 'qc 没判 blocking');
  ok((list.body.kinds || []).length === 4, 'kinds 不是四档');
});
const noFilter = await call('GET', '/api/inspections');
check('不带 order_id 查验货 → 400（不提供全量导出）', () => eq(noFilter.status, 400, 'HTTP'));

/* ── 3. 闸门：判了不通过不能离港 ───────────────────────────────────────── */
const blocked = await call('POST', `/api/shipments/${SHIP}/move`, { status: 'departed', atd: TODAY });
check('验货不通过 → 离港被 409 inspection_failed 挡住', () => {
  eq(blocked.status, 409, 'HTTP');
  eq(blocked.body.code, 'inspection_failed', 'code');
  ok(blocked.body.pay && blocked.body.pay.inspection, '没把那条验货记录带回来');
});
const stillPlanning = psql(`SELECT status FROM petinos.shipments WHERE id='${SHIP}'`);
check('被挡住后船务状态没变（不是先改了再报错）', () => eq(stillPlanning, 'planning', 'status'));

/* ── 4. 让步接收：谁同意的必须写清 ─────────────────────────────────────── */
const noBy = await call('POST', `/api/inspections/${INSP}/concession`, { note: '客户说先发' });
check('让步接收没写谁同意 → 400', () => {
  eq(noBy.status, 400, 'HTTP');
  ok(String(noBy.body.error || '').includes('谁同意'), '没要求写同意人');
});
const conceded = await call('POST', `/api/inspections/${INSP}/concession`, {
  by: 'Acme Pet GmbH / Jens（邮件 2026-11-01）', at: TODAY, note: '赶船期，接受 4 件主要缺陷，下批整改',
});
check('让步接收落库：谁、哪天、为什么', () => {
  eq(conceded.status, 200, 'HTTP');
  eq(conceded.body.inspection.concession, true, 'concession');
  eq(conceded.body.inspection.concession_at, TODAY, 'concession_at');
  /* 这段备注会原样印在验货报告上发给买方 —— 报告正文全英文，
     前缀必须是可读的英文且带日期，否则客户收到的就是「[让步接收 2026-11-01]」。 */
  ok(String(conceded.body.inspection.notes || '').includes(`[Concession ${TODAY}]`),
    `备注里没留让步痕迹（应为 [Concession ${TODAY}] 前缀）：${conceded.body.inspection.notes}`);
  eq(conceded.body.inspection.blocking, false, 'blocking');
});
const passAfter = await call('POST', `/api/shipments/${SHIP}/move`, { status: 'departed', atd: TODAY });
check('让步接收后可以离港', () => eq(passAfter.status, 200, 'HTTP'));

/* ── 5. 撤回让步：闸门重新关上 ─────────────────────────────────────────── */
const revoked = await call('PATCH', `/api/inspections/${INSP}`, { concession: false });
check('撤回让步接收（记录不删，只清标记）', () => {
  eq(revoked.status, 200, 'HTTP');
  eq(revoked.body.inspection.concession, false, 'concession');
  eq(revoked.body.inspection.blocking, true, 'blocking');
});
const list2 = await call('GET', `/api/inspections?order_id=${encodeURIComponent(ORDER)}`);
check('撤回后 qc 重新拦住离港', () => eq(list2.body.qc.blocking, true, 'blocking'));
/* 复原：再让步一次，避免留下一条"已离港但验收未过"的脏状态给后面的用例 */
await call('POST', `/api/inspections/${INSP}/concession`, { by: 'Acme Pet GmbH（复原）', at: TODAY });

/* ── 6. 复验通过：最新一次结论覆盖上一次 ───────────────────────────────── */
const recheck = await call('POST', '/api/inspections', {
  order_id: ORDER, kind: 'final', result: 'pass', inspected_at: TODAY,
  inspector: 'SGS', agency: 'SGS', aql: '2.5', sample_size: 80, report_no: rno + '-R',
});
if (inspId(recheck.body)) madeInsp.push(inspId(recheck.body));
check('复验通过（同一单第二次验货）', () => eq(recheck.status, 201, 'HTTP'));
const list3 = await call('GET', `/api/inspections?order_id=${encodeURIComponent(ORDER)}`);
check('qc 取最新一次结论：复验通过后不再拦', () => {
  eq(list3.body.qc.blocking, false, 'blocking');
  eq(list3.body.qc.latest.result, 'pass', 'latest.result');
  eq(list3.body.qc.latest.kind_label, '尾期验货（出货前）', 'kind_label');
});

/* ── 7. 单据串联：订单详情一次给全 ─────────────────────────────────────── */
const od = await call('GET', `/api/orders/${encodeURIComponent(ORDER)}`);
check('订单详情返回样品/船务/验货/QC（串联）', () => {
  eq(od.status, 200, 'HTTP');
  ok(Array.isArray(od.body.samples), 'samples 不是数组');
  ok(Array.isArray(od.body.shipments), 'shipments 不是数组');
  ok(Array.isArray(od.body.inspections), 'inspections 不是数组');
  ok(od.body.qc && typeof od.body.qc.blocking === 'boolean', 'qc 结构不对');
  ok(od.body.shipments.some(s => s.id === SHIP), '刚造的船务不在链路里');
});

/* ── 8. 报价 → 订单：样品自动挂上去 ────────────────────────────────────── */
if (QUOTE) {
  quoteStatus0 = psql(`SELECT status FROM petin_core.quotes WHERE id='${QUOTE}'`);
  const smp = await call('POST', '/api/samples', {
    product: '串联测试样品', sku: 'LINK-' + tag, qty: 1, kind: 'pab',
    quote_id: QUOTE, fee: 0,
  });
  if (smp.status === 201) {
    newSample = smp.body.sample.id;
    check('样品先挂在报价上（order_id 为空）', () => eq(smp.body.sample.order_id, null, 'order_id'));

    const conv = await call('POST', `/api/quotes/${encodeURIComponent(QUOTE)}/production`, {
      payment_method: 'tt', po_no: 'PO-QC-' + tag,
    });
    check('报价转订单成功，并报告回填了几条样品', () => {
      eq(conv.status, 201, 'HTTP');
      ok(conv.body.samples_linked >= 1, `samples_linked=${conv.body.samples_linked}`);
    });
    if (conv.status === 201) {
      newOrder = conv.body.order_id;
      newPo = conv.body.production.id;
      const linkedOrder = psql(`SELECT COALESCE(order_id,'') FROM petinos.samples WHERE id='${newSample}'`);
      check('样品→订单的边接上了（samples.order_id = 新订单）', () => eq(linkedOrder, newOrder, 'order_id'));
      const od2 = await call('GET', `/api/orders/${encodeURIComponent(newOrder)}`);
      check('新订单的链路里能看到这份样品', () => {
        eq(od2.status, 200, 'HTTP');
        ok((od2.body.samples || []).some(s => s.id === newSample), '链路里没有这份样品');
      });
    }
  } else {
    console.log(`SKIP 串联用例（造样品失败：HTTP ${smp.status}）`);
  }
} else {
  console.log('SKIP 串联用例（没有已批准且无生产单的报价可做夹具）');
}

/* ── 9. 同一天两次验货：后记的那条才算数 ───────────────────────────────── */
/* 这条是被一次真实翻车逼出来的：listInspections / inspectionQc 原来只按
   「验货日 DESC, id DESC」排，而 id 是随机串。上午判不过、下午整改复验通过
   这种最常见的节奏里，两条验货日相同，于是闸门有一半概率抓到上午那条 fail ——
   货被一条已经作废的结论挡在港里，而且刷新几次结果还会变。
   这里把 id 故意排成"fail 更大"，只留 created_at 能分辨谁更晚。 */
{
  const idFail = `insp-zz-TIE-${tag}`, idPass = `insp-aa-TIE-${tag}`;
  try {
    psql(`DELETE FROM petinos.inspections WHERE id IN ('${idFail}','${idPass}')`);
    psql(`INSERT INTO petinos.inspections (id, tenant_id, order_id, kind, result, inspector, inspected_at, created_at)
          VALUES
            ('${idFail}', 'tenant-demo', '${ORDER}', 'final', 'fail', 'tie-fail', DATE '${TODAY}', now() - interval '2 hour'),
            ('${idPass}', 'tenant-demo', '${ORDER}', 'final', 'pass', 'tie-pass', DATE '${TODAY}', now() - interval '1 hour')`);
    madeInsp.push(idFail, idPass);
    const tie = await call('GET', `/api/inspections?order_id=${encodeURIComponent(ORDER)}`);
    check('同一天两次验货：qc 取"后记下来"的那条，不靠 id 随机决胜', () => {
      eq(tie.body.qc.latest.result, 'pass', 'qc.latest.result');
      eq(tie.body.qc.blocking, false, 'blocking');
      /* 列表也要把后记的排在最前，否则界面上"最新一次"和闸门看的是两条不同的记录 */
      eq(tie.body.items[0].result, 'pass', '列表第一条');
    });
  } catch (e) {
    check('同一天两次验货：qc 取"后记下来"的那条，不靠 id 随机决胜', () => { throw e; });
  }
}

/* ── 10. 报告出纸：中英对照 / 纯英文，两版都必须压在一页 ───────────────── */
/* 这一条是被真实翻车逼出来的：加中英对照后版面涨了约八行，中英对照版变成 2 页，
   而第 2 页上只有两条签名线 —— HTML 级用例全绿，因为它们在字节层面看不出分页。
   装柜当天人手一份，多一页就是多一张纸，而且那种版面比多印几个字更不像正式单据。 */
{
  /* 备注写长一点：每多一行中文就多一分溢页的风险，用现实里最长的内容压测 */
  await call('PATCH', `/api/inspections/${INSP}`, {
    notes: 'Major defects: stitch slippage on 5 of 12 cartons; 3 cartons show loose thread ends on the handle joint.',
  });
  const bi = await call('POST', `/api/inspections/${INSP}/pdf`, {});
  const en = await call('POST', `/api/inspections/${INSP}/pdf`, { lang: 'en' });
  /* 用 PDF 字节里的 /Type /Page 数页：这套用例在没有 pdfinfo 的机器上也要能跑。
     注意排除 /Type /Pages（页面树），否则永远多算一页。 */
  const pagesOf = b64 => ((Buffer.from(b64 || '', 'base64').toString('latin1')
    .match(/\/Type\s*\/Page(?![s])/g) || []).length);

  check('中英对照报告出纸，内容没把版面顶到第二页', () => {
    eq(bi.status, 200, 'HTTP');
    ok(String(bi.body.pdf_base64 || '').startsWith('JVBERi'), '返回的不是 PDF');
    eq(pagesOf(bi.body.pdf_base64), 1, '页数');
  });
  check('纯英文报告出纸，同样一页', () => {
    eq(en.status, 200, 'HTTP');
    eq(pagesOf(en.body.pdf_base64), 1, '页数');
  });
  check('中英对照与纯英文的文件名分得开（归档后才认得出给谁）', () => {
    ok(!String(bi.body.filename || '').includes('-en-'), `中英对照文件名不该带 -en-：${bi.body.filename}`);
    ok(String(en.body.filename || '').includes('-en-'), `纯英文文件名该带 -en-：${en.body.filename}`);
  });
}

console.log(`\n${fail ? 'FAIL' : 'PASS'} inspection-qc：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
