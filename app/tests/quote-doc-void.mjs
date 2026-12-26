/**
 * 单据作废（072）的验收。
 *
 * 这件事只有一个目的：**开错的纸撤得掉，且撤得掉之后谁都查得到**。
 * 2026-11-01 生产上出过一次真实的坑 —— 发错的 PI 只能进库 DELETE 一行，
 * 而"发过这张单"的事件留在 events 里不会被连带删除，时间线上于是留下一条
 * 假记录。所以这里钉的不是"有个 void 状态"，而是那些错了就会让证据链断掉的行为：
 *
 *   1. 作废必须有原因。没有原因的 void 和"从来没开过这张单"分不出来。
 *   2. 作废要留痕：时间、人、原因三样都在库里，且库层自己就卡住（CHECK）。
 *   3. 作废 ≠ 删除：行还在，事件另记一条 quote.document_voided，原"新增"事件不动。
 *   4. 不能跨单作废：拿 B 的单据 id 打到 A 的报价上，必须 404。
 *   5. 不能重复作废：第二次必须是 409，且第一次的原因不被覆盖。
 *   6. 作废后这张纸不能再当"证据"用：
 *      · 客户门户不显示（那是我们自己撤掉的纸，别让客户来问"还算不算数"）；
 *      · 单证台账不计入（金额合计不能靠作废件撑着），但给作废计数；
 *      · 流程视图不再判 done（作废一张 PI 之后还写"PI 已开"就是骗自己）。
 *   7. 条款上挂着的号被作废时要说出来，但不能静默清掉条款里的号。
 *   8. 权限：作废是写操作，finance 不能做。
 *
 * 另有一条独立自检：回滚脚本必须真能执行，且重上 072 幂等。
 * 回滚写坏了的迁移等于没有回滚。
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
const H = { 'Content-Type': 'application/json', 'X-PetInOS-Role': 'admin' };
let pass = 0, fail = 0;
const ok = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, l) => { if (String(a) !== String(b)) throw new Error(`${l}：期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); };

const psql = sql => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql],
  { encoding: 'utf8' }).trim();
const runSqlFile = file => execFileSync('docker',
  ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-v', 'ON_ERROR_STOP=1'],
  { encoding: 'utf8', input: fs.readFileSync(file, 'utf8') }).trim();

const call = async (m, p, payload, headers = H) => {
  const r = await fetch(BASE + p, { method: m, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};
/* 每条用例必须是"能红"的：fn 里抛错才算失败。别写空壳 check 凑数。 */
const check = async (name, fn) => {
  try { await fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const hasVoidCols = () => psql(`SELECT count(*) FROM information_schema.columns
                                 WHERE table_schema='petinos' AND table_name='quote_documents'
                                   AND column_name IN ('voided_at','voided_by','void_reason')`);
const hasVoidCk = () => psql(`SELECT count(*) FROM pg_constraint WHERE conname='quote_documents_void_ck'`);

/* ── 前提：沙箱库可达 + 072 已上 ─────────────────────────────────── */
try { psql('SELECT 1'); }
catch (e) {
  console.log(`SKIP quote-doc-void（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (hasVoidCols() !== '3') {
  console.log('SKIP quote-doc-void（072 未执行：quote_documents 上没有 voided_at/voided_by/void_reason）');
  process.exit(77);
}

/* 本套件自己的残留先清掉。上一轮异常中断可能留下 status='void' 但 voided_at
   为空的行（回滚会丢掉 voided_at），那样重上 072 的 CHECK 会加不上，
   整条回滚自检就变成一条无意义的红。 */
psql(`DELETE FROM petinos.quote_documents WHERE doc_no LIKE 'VOID-T-%'`);
/* 上一轮中断还会留下事件孤儿（单据行没了、"发过这张单"的事件还在）。
   不清掉的话"新增事件只有一条"的断言会建在脏数据上，红得没有意义。 */
psql(`DELETE FROM petinos.events WHERE payload->>'doc_no' LIKE 'VOID-T-%'`);

/* ── 夹具 ────────────────────────────────────────────────────────── */
const Q = psql(`SELECT q.id FROM petin_core.quotes q
                  JOIN petin_core.quote_lines l ON l.quote_id = q.id
                 WHERE q.tenant_id='tenant-demo'
                 GROUP BY q.id ORDER BY q.id LIMIT 1`);
if (!Q) { console.log('SKIP quote-doc-void（沙箱里没有带产品行的报价）'); process.exit(77); }
/* 第二张报价只用来验"跨单作废必须 404" */
const Q2 = psql(`SELECT id FROM petin_core.quotes WHERE tenant_id='tenant-demo' AND id <> '${Q}' ORDER BY id LIMIT 1`);
if (!Q2) { console.log('SKIP quote-doc-void（沙箱里只有一张报价，跨单作废无法验证）'); process.exit(77); }

/* 原状态留底：addQuoteDocument 会把 quotes.status 推到 po_confirmed、
   把 quote_terms.po_no/pi_no 改成本单号 —— 跑完必须一字不差地放回去，
   否则后面的套件会看到"这张报价莫名变成 po_confirmed 了"。 */
const qBefore = psql(`SELECT status FROM petin_core.quotes WHERE id='${Q}'`);
const hasTermsRow = psql(`SELECT count(*) FROM petinos.quote_terms WHERE quote_id='${Q}'`) === '1';
const [poBefore, piBefore] = (hasTermsRow
  ? psql(`SELECT coalesce(po_no,'') || '|' || coalesce(pi_no,'') FROM petinos.quote_terms WHERE quote_id='${Q}'`)
  : '|').split('|');
/* 上一轮残留的本套件号先洗掉，否则 pi_no 断言建在脏数据上 */
if (hasTermsRow) psql(`UPDATE petinos.quote_terms SET pi_no='' WHERE quote_id='${Q}' AND pi_no LIKE 'VOID-T-%'`);

const TOKEN = 'void-t-' + Date.now();
psql(`INSERT INTO petinos.quote_shares (tenant_id, quote_id, token, expires_at, created_by, status)
      VALUES ('tenant-demo','${Q}','${TOKEN}', now() + interval '3 days','test','active')`);

/* 这张报价上原本就有几张有效 PI？有的话"作废后流程不再判 done"就没法单独验
   （作废一张、还剩一张，流程照样 done）。这种时候要老实说没测到，不能假装绿。 */
const piOthers = Number(psql(`SELECT count(*) FROM petinos.quote_documents
                               WHERE quote_id='${Q}' AND doc_type='PI' AND status <> 'void'
                                 AND doc_no NOT LIKE 'VOID-T-%'`));

const sq = s => String(s).replace(/'/g, "''");
const cleanup = () => {
  try {
    /* 本套件的单号一律 VOID-T- 前缀，跨两张报价建过（Q 的 PI、Q2 的托书），
       所以按单号删而不是按 quote_id 删 —— 否则邻居那张会留在库里。 */
    psql(`DELETE FROM petinos.quote_documents WHERE doc_no LIKE 'VOID-T-%'`);
    psql(`DELETE FROM petinos.quote_shares WHERE token='${TOKEN}'`);
    /* 两类事件都按单号清：document_added 与 document_voided 都是本套件造的 */
    psql(`DELETE FROM petinos.events WHERE payload->>'doc_no' LIKE 'VOID-T-%'`);
    if (hasTermsRow) psql(`UPDATE petinos.quote_terms SET pi_no='${sq(piBefore)}', po_no='${sq(poBefore)}' WHERE quote_id='${Q}'`);
    psql(`UPDATE petin_core.quotes SET status='${sq(qBefore)}' WHERE id='${Q}'`);
  } catch (e) { console.log(`     (清理时出错：${String(e.message).split('\n')[0]})`); }
};

const main = async () => {
  /* ── 0. 回滚 / 重上 ───────────────────────────────────────────── */
  await check('回滚脚本可执行，三列与约束都撤掉', () => {
    runSqlFile('sandbox/sql/rollback/072_down.sql');
    eq(hasVoidCols(), '0', '回滚后三列应已删除');
    eq(hasVoidCk(), '0', '回滚后 CHECK 约束应已删除');
  });
  await check('重上 072 幂等，列与约束都回来', () => {
    runSqlFile('sandbox/sql/072_quote_document_void.sql');
    eq(hasVoidCols(), '3', '072 后三列应存在');
    eq(hasVoidCk(), '1', '072 后 CHECK 约束应存在');
  });
  await check('库层挡住"作废但没有原因"（绕过接口也写不进去）', () => {
    /* 造一行临时的去撞 CHECK：接口层校验谁都会写，库层不加约束的话，
       以后新增的入口（运维脚本、迁移、别的接口）照样能产出"作废了但不知道为什么"的行。 */
    psql(`INSERT INTO petinos.quote_documents (tenant_id,quote_id,doc_type,doc_no,status)
          VALUES ('tenant-demo','${Q}','PI','VOID-T-CK','draft')`);
    let threw = '';
    try { psql(`UPDATE petinos.quote_documents SET status='void' WHERE doc_no='VOID-T-CK'`); }
    catch (e) { threw = String(e.stderr || e.message || ''); }
    psql(`DELETE FROM petinos.quote_documents WHERE doc_no='VOID-T-CK'`);
    ok(/quote_documents_void_ck/.test(threw), `无原因的 void 竟然写进去了（错误串：${threw.slice(0, 200)}）`);
  });

  /* ── 1. 建一张 PI（顺手把条款 pi_no 写成本号） ──────────────────── */
  const add = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents`,
    { doc_type: 'PI', doc_no: 'VOID-T-PI-1' });
  eq(add.status, 201, `建 PI 应 201（body: ${JSON.stringify(add.body).slice(0, 200)}）`);
  const DOC = add.body.id;
  ok(DOC, '建 PI 应返回 id');

  /* ── 2. 拒绝：无原因 / 纯空格 / 不存在 / 跨单 / 越权 ──────────────── */
  await check('不带原因作废 → 400，且库里状态没变', async () => {
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${DOC}/void`, {});
    eq(r.status, 400, '无 reason 应 400');
    eq(psql(`SELECT status FROM petinos.quote_documents WHERE id=${DOC}`), 'draft', '被拒的作废不该改状态');
  });
  await check('原因只有空格 → 400', async () => {
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${DOC}/void`, { reason: '   ' });
    eq(r.status, 400, '纯空格 reason 应 400');
  });
  await check('不存在的 docId → 404', async () => {
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/99999999/void`, { reason: '测试' });
    eq(r.status, 404, '不存在的 docId 应 404');
  });
  await check('跨报价的 docId → 404，且对方单据不受影响', async () => {
    /* 邻居单据自己造一张，不去赌沙箱里别人留下了什么。
       用 BOOKING 而不是 PO/PI：后者会顺手改 quotes.status 和 quote_terms，
       为了验一条"必须 404"，不该先污染第三张报价的状态。 */
    const mk = await call('POST', `/api/quotes/${encodeURIComponent(Q2)}/documents`,
      { doc_type: 'BOOKING', doc_no: 'VOID-T-FOREIGN' });
    eq(mk.status, 201, `给邻居报价建托书应 201（body: ${JSON.stringify(mk.body).slice(0, 200)}）`);
    const foreign = mk.body.id;
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${foreign}/void`, { reason: '测试跨单' });
    eq(r.status, 404, '跨单 docId 应 404');
    eq(psql(`SELECT status FROM petinos.quote_documents WHERE id=${foreign}`), 'draft', '跨单作废改动了对方的单据');
  });
  await check('finance 角色作废 → 403（作废是写操作）', async () => {
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${DOC}/void`, { reason: '越权测试' },
      { 'Content-Type': 'application/json', 'X-PetInOS-Role': 'finance' });
    eq(r.status, 403, 'finance 作废应 403');
    eq(psql(`SELECT status FROM petinos.quote_documents WHERE id=${DOC}`), 'draft', '越权被拒后状态不该变');
  });

  /* ── 3. 正常作废 ────────────────────────────────────────────────── */
  const r1 = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${DOC}/void`, { reason: '发错号了' });
  await check('正常作废 → 200，返回带 status/时间/人/原因', () => {
    eq(r1.status, 200, `作废应 200（body: ${JSON.stringify(r1.body).slice(0, 300)}）`);
    eq(r1.body.document?.status, 'void', '返回里 status');
    eq(r1.body.document?.void_reason, '发错号了', '返回里作废原因');
    ok(r1.body.document?.voided_at, '返回里作废时间');
    ok(r1.body.document?.voided_by, '返回里作废人');
  });
  await check('作废时间/人/原因三列都落库', () => {
    const [st, hasAt, by, reason] = psql(`SELECT status || '|' || (voided_at IS NOT NULL) || '|' || voided_by || '|' || void_reason
                                           FROM petinos.quote_documents WHERE id=${DOC}`).split('|');
    eq(st, 'void', '库里 status');
    eq(hasAt, 'true', '库里 voided_at');
    ok(by && by.length > 0, '库里 voided_by 不该为空');
    eq(reason, '发错号了', '库里 void_reason');
  });
  await check('事件另记一条 quote.document_voided，且原"新增"事件没被抹掉', () => {
    const [evNo, evType, evReason] = psql(`SELECT coalesce(payload->>'doc_no','') || '|' || coalesce(payload->>'doc_type','')
                                                   || '|' || coalesce(payload->>'reason','')
                                              FROM petinos.events
                                             WHERE aggregate_id='${Q}' AND type='quote.document_voided'
                                             ORDER BY id DESC LIMIT 1`).split('|');
    eq(evNo, 'VOID-T-PI-1', '事件里单号');
    eq(evType, 'PI', '事件里类型');
    eq(evReason, '发错号了', '事件里原因');
    eq(psql(`SELECT count(*) FROM petinos.events WHERE aggregate_id='${Q}'
              AND type='quote.document_added' AND payload->>'doc_no'='VOID-T-PI-1'`), '1',
      '作废把"新增单据"的事件抹掉了 —— 作废必须是追加，不能删历史');
  });
  await check('重复作废 → 409，且首次原因不被覆盖', async () => {
    const r = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${DOC}/void`, { reason: '再作废一次' });
    eq(r.status, 409, '重复作废应 409');
    eq(psql(`SELECT void_reason FROM petinos.quote_documents WHERE id=${DOC}`), '发错号了', '重复作废覆盖了首次原因');
  });
  await check('作废不静默清掉 quote_terms.pi_no', () => {
    eq(psql(`SELECT pi_no FROM petinos.quote_terms WHERE quote_id='${Q}'`), 'VOID-T-PI-1',
      '条款里的号被悄悄清空了 —— 业务得自己决定改不改');
  });

  /* ── 4. 作废件不再当证据 ─────────────────────────────────────────── */
  await check('客户门户不显示作废件', async () => {
    const p = await call('GET', `/api/public/quotes/${TOKEN}`);
    eq(p.status, 200, `门户应 200（body: ${JSON.stringify(p.body).slice(0, 200)}）`);
    const shown = (p.body.documents || []).map(d => d.doc_no);
    ok(!shown.includes('VOID-T-PI-1'), `客户门户仍在显示作废件：${JSON.stringify(shown)}`);
  });
  await check('单证台账不含有作废件，但给出作废计数', async () => {
    const r = await call('GET', '/api/biz-documents?type=invoice');
    eq(r.status, 200, '台账应 200');
    ok(!(r.body.items || []).some(x => x.doc_no === 'VOID-T-PI-1'), '台账里出现了作废件');
    ok(Number(r.body.voided || 0) >= 1, `台账没给作废计数（voided=${r.body.voided}）`);
  });
  await check('流程视图 warnings 点名本单有作废件', async () => {
    const f = await call('GET', `/api/flow/${encodeURIComponent(Q)}`);
    eq(f.status, 200, '流程接口应 200');
    ok((f.body.warnings || []).some(w => /已作废/.test(String(w))),
      `warnings 里没说这张单有作废件：${JSON.stringify(f.body.warnings)}`);
  });
  if (piOthers === 0) {
    await check('流程视图：作废的 PI 不再判 done', async () => {
      const f = await call('GET', `/api/flow/${encodeURIComponent(Q)}`);
      eq(f.status, 200, '流程接口应 200');
      const step = (f.body.steps || []).find(s => s.key === 'pi');
      ok(step, '流程里应有 pi 这一步');
      ok(step.state !== 'done', `作废 PI 之后流程仍判 pi=done（${JSON.stringify(step)}）`);
    });
  } else {
    console.log(`SKIP 流程视图「作废的 PI 不再判 done」（本单原有 ${piOthers} 张有效 PI，作废其中一张照样是 done，无法隔离 —— 这条没测到）`);
  }

  /* ── 5. 作废条款上挂着的号：点出来，但不代业务改条款 ──────────────── */
  await check('作废条款上的号 → 返回 was_recorded_as 与非空 hint', async () => {
    const a2 = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents`, { doc_type: 'PI', doc_no: 'VOID-T-PI-2' });
    eq(a2.status, 201, '建第二张 PI 应 201');
    const r2 = await call('POST', `/api/quotes/${encodeURIComponent(Q)}/documents/${a2.body.id}/void`, { reason: '客户取消' });
    eq(r2.status, 200, '第二张作废应 200');
    ok(Array.isArray(r2.body.was_recorded_as) && r2.body.was_recorded_as.includes('pi_no'),
      `没点出条款上挂着这个号：${JSON.stringify(r2.body.was_recorded_as)}`);
    ok(String(r2.body.hint || '').includes('pi_no'), '没给出"条款里的号不会自动清"的提示');
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  cleanup();
  process.exit(fail ? 1 : 0);
};

main().catch(e => {
  console.log(`FAIL 未捕获异常：${e.message}`);
  cleanup();
  console.log(`\n${pass} passed, ${fail + 1} failed`);
  process.exit(1);
});
