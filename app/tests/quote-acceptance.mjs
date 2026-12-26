/**
 * 客户确认留痕（PO + 条款快照）与行级标记的验收（P4-①②⑤）。
 *
 * 这三件事都只有一个目的：**出争议时拿得出证据**。所以钉的不是"有个字段"，
 * 而是那些错了就会让证据失效的行为：
 *   1. 确认后必须留下"接受的是哪一版、当时什么条款、总价多少"；
 *      之后业务改版，这份快照一个字都不能变 —— 变了就不叫证据了。
 *   2. PO 号必须能看出是谁在什么时候填的：客户在门户填的，还是业务事后补的。
 *      两者混成一个字段，等于自己给自己出证据。
 *   3. 逐行标记要能收敛（改主意就覆盖）、能撤销（点错能退），且已确认后不能再改。
 *   4. 业务代客登记线下确认，必须写明依据；没有依据的"确认"和"没人确认"分不出来。
 */
import vm from 'node:vm';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
const H = { 'Content-Type': 'application/json', 'X-PetInOS-Role': 'admin' };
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

const call = async (m, p, payload, headers = H) => {
  const r = await fetch(BASE + p, { method: m, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

/* ── 夹具：两张没被别的用例占用、且各有多行的报价 ──────────────────── */
let ids = [];
try {
  /* 挑两张多行、且当前**没有活跃分享链接**的报价。
     不能再要求"从没被分享过"：沙箱里多行报价本来就没几张，被别的用例
     分享过一次之后就永久不可用了（实际就剩 1 张，整个套件直接 SKIP）。
     也不能像以前那样把 A/B 的分享行整行删掉 —— 那会连带删掉别的套件
     （portal.sh 的 demo-portal-2026）正在用的行，下一轮它们就 404。
     所以：允许选中已有的非活跃分享行，跑完按快照还原（见 cleanup）。 */
  ids = psql(`SELECT q.id FROM petin_core.quotes q
                JOIN petin_core.quote_lines l ON l.quote_id = q.id
               WHERE q.tenant_id='tenant-demo'
                 AND q.id NOT IN (SELECT quote_id FROM petinos.quote_shares WHERE status='active')
               GROUP BY q.id HAVING count(l.id) >= 2 ORDER BY q.id LIMIT 2`).split('\n').filter(Boolean);
} catch (e) {
  console.log(`SKIP quote-acceptance（沙箱库不可达：${String(e.message).split('\n')[0]}）`);
  process.exit(77);
}
if (ids.length < 2) { console.log('SKIP quote-acceptance（找不到两张各有多行、且没有活跃分享链接的报价）'); process.exit(77); }
const A = ids[0], B = ids[1];

/* 原状态留底：这个用例会把 status 推到 accepted，跑完必须放回去，
   否则后面的套件会看到"客户确认过的报价多了两张"，而它们并不认识这两张。 */
const before = {};
for (const id of ids) {
  before[id] = psql(`SELECT status || '|' || version FROM petin_core.quotes WHERE id='${id}'`).split('|');
}
/* 本套件自己造的单号（PO-ACC-*）上一轮如果没清干净，不能当成"原有值"：
   否则断言就建在脏数据上，一跑就红、且红得没有意义。先洗掉再留底。 */
for (const id of ids) {
  psql(`UPDATE petinos.quote_terms SET po_no='' WHERE quote_id='${id}' AND po_no LIKE 'PO-ACC-%'`);
  psql(`DELETE FROM petinos.quote_documents WHERE quote_id='${id}' AND doc_no LIKE 'PO-ACC-%'`);
}
const termsBefore = {};
for (const id of ids) {
  termsBefore[id] = psql(`SELECT coalesce(po_no,'') || '|' || coalesce(feedback,'') || '|' || coalesce(accepted_at::text,'') FROM petinos.quote_terms WHERE quote_id='${id}'`).split('|');
}
/* A/B 上如果已经躺着分享行（上一轮跑剩的、或别的套件留下的），
   记下当时的 id/token/status，跑完原样放回去 —— 不能整行删掉，
   那是别的套件的夹具（portal.sh 的 demo-portal-2026 就是这么被删没的）。 */
const shareBefore = {};
for (const id of ids) {
  shareBefore[id] = psql(`SELECT coalesce(json_agg(json_build_object(
      'id',id,'token',token,'status',status,
      'accepted_at',accepted_at,'expires_at',expires_at)),'[]'::json)
    FROM petinos.quote_shares WHERE quote_id='${id}'`);
}
/* 留底之后把这些行摆回干净状态：一条 status='accepted' 的旧分享行会被
   createQuoteShare 当成"还能用"直接返回（shareState 只看 revoked 和过期），
   于是客户一提交就 409 already used。夹具要先把它们复位。 */
for (const id of ids) {
  psql(`UPDATE petinos.quote_shares SET status='active', accepted_at=NULL,
           customer_name='', customer_note='', customer_email='', customer_po=''
         WHERE quote_id='${id}'`);
  psql(`UPDATE petin_core.quotes SET status='approved' WHERE id='${id}'`);
}
const cleanup = () => {
  for (const id of ids) {
    try {
      psql(`DELETE FROM petinos.quote_line_decisions WHERE quote_id='${id}'`);
      psql(`DELETE FROM petinos.quote_acceptances WHERE quote_id='${id}'`);
      psql(`DELETE FROM petinos.quote_documents WHERE quote_id='${id}' AND doc_no LIKE 'PO-ACC-%'`);
      psql(`DELETE FROM petinos.portal_messages WHERE share_id IN (SELECT id FROM petinos.quote_shares WHERE quote_id='${id}')`);
      /* 只删这一轮新建的行；原来就有的行按快照还原 */
      const pre = JSON.parse(shareBefore[id] || '[]');
      const keepIds = pre.map(s => Number(s.id)).join(',') || '0';
      psql(`DELETE FROM petinos.quote_shares WHERE quote_id='${id}' AND id NOT IN (${keepIds})`);
      for (const s of pre) {
        psql(`UPDATE petinos.quote_shares SET token='${s.token}', status='${s.status}',
                 accepted_at=${s.accepted_at ? `'${s.accepted_at}'` : 'NULL'},
                 expires_at='${s.expires_at}', viewed_at=NULL, last_seen_at=NULL
               WHERE id=${Number(s.id)}`);
      }
      psql(`DELETE FROM petinos.events WHERE aggregate_id='${id}' AND type IN
        ('quote.lines_marked','quote.customer_accept','quote.customer_request_change','quote.po_recorded','quote.customer_accept_recorded','quote.notification_skipped')`);
      const [st, ver] = before[id] || ['draft', '1'];
      psql(`UPDATE petin_core.quotes SET status='${st}', version=${Number(ver) || 1} WHERE id='${id}'`);
      const [po, fb, acc] = termsBefore[id] || ['', '', ''];
      psql(`UPDATE petinos.quote_terms SET po_no='${po}', feedback='${fb.replace(/'/g, "''")}',
             accepted_at=${acc ? `'${acc}'` : 'NULL'}, updated_at=now() WHERE quote_id='${id}'`);
    } catch {}
  }
};
process.on('exit', cleanup);

/* ── 1. 分享链接 ────────────────────────────────────────────────────── */
const shareA = await call('POST', `/api/quotes/${encodeURIComponent(A)}/share`, {});
const shareB = await call('POST', `/api/quotes/${encodeURIComponent(B)}/share`, {});
ok(shareA.status === 200 && shareA.body.token, `A 生成分享链接失败：${JSON.stringify(shareA.body)}`);
ok(shareB.status === 200 && shareB.body.token, `B 生成分享链接失败：${JSON.stringify(shareB.body)}`);
const TA = shareA.body.token, TB = shareB.body.token;

const pub0 = (await call('GET', `/api/public/quotes/${TA}`)).body;
const lines0 = pub0.lines || [];
check('客户页初始状态：没有任何标记，也没有确认记录', () => {
  eq((pub0.portal.decisions || []).length, 0, '初始标记数');
  eq(pub0.portal.acceptance, null, '初始确认记录');
  ok(lines0.length >= 2, `报价行数只有 ${lines0.length}`);
});
const s1 = lines0[0].sku, s2 = lines0[1].sku;

/* ── 2. 逐行标记 ────────────────────────────────────────────────────── */
const d1 = await call('POST', `/api/public/quotes/${TA}/decisions`, {
  customer_name: '测试买家',
  decisions: [{ sku: s1, decision: 'requote', note: '这个价再谈', qty: 300 }, { sku: s2, decision: 'cancel' }],
}, { 'Content-Type': 'application/json' });
check('客户提交两行标记：两行都落库', () => {
  eq(d1.status, 200, `HTTP ${d1.status} ${JSON.stringify(d1.body)}`);
  eq(d1.body.saved.length, 2, '保存行数');
  eq(d1.body.decisions.length, 2, '回读行数');
});
check('标记带回备注与客户填的数量（业务据此判断"要 300 件但价格再谈"）', () => {
  const r1 = d1.body.decisions.find(x => x.sku === s1);
  eq(r1.decision, 'requote', '第一行标记');
  eq(r1.note, '这个价再谈', '第一行备注');
  eq(r1.qty, 300, '第一行数量');
});

const pub1 = (await call('GET', `/api/public/quotes/${TA}`)).body;
check('客户刷新页面后标记还在（不回显等于没提交）', () => {
  eq(pub1.portal.decisions.length, 2, '刷新后标记数');
});

const said = (await call('GET', `/api/public/quotes/${TA}/messages`)).body.items || [];
check('门户聊天流里出现一行摘要，业务不用翻"历史提交"', () => {
  const hit = said.filter(m => /逐行反馈/.test(m.body || ''));
  ok(hit.length === 1, `摘要消息 ${hit.length} 条`);
  ok(hit[0].body.includes(s1) && hit[0].body.includes(s2), `摘要没带 SKU：${hit[0].body}`);
});

const d2 = await call('POST', `/api/public/quotes/${TA}/decisions`,
  { decisions: [{ sku: s1, decision: 'agree' }] }, { 'Content-Type': 'application/json' });
check('改主意就覆盖，不新增一条（同一行只留最新意见）', () => {
  const rows = d2.body.decisions.filter(x => x.sku === s1);
  eq(rows.length, 1, '同一 SKU 的记录数');
  eq(rows[0].decision, 'agree', '覆盖后的标记');
  eq(d2.body.decisions.length, 2, '总行数不该变多');
});

const d3 = await call('POST', `/api/public/quotes/${TA}/decisions`,
  { decisions: [{ sku: s2, decision: '' }] }, { 'Content-Type': 'application/json' });
check('点错了能撤销：发空标记就删掉这一行', () => {
  eq(d3.body.cleared.length, 1, '撤销行数');
  eq(d3.body.decisions.filter(x => x.sku === s2).length, 0, '撤销后仍能查到');
});

const d4 = await call('POST', `/api/public/quotes/${TA}/decisions`,
  { decisions: [{ sku: s1, decision: 'whatever' }] }, { 'Content-Type': 'application/json' });
check('没定义的标记直接拒掉，不落库', () => eq(d4.status, 400, `HTTP ${d4.status}`));

const d5 = await call('POST', `/api/public/quotes/${TA}/decisions`,
  { decisions: [{ sku: 'NO-SUCH-SKU-999', decision: 'agree' }] }, { 'Content-Type': 'application/json' });
check('不在本版报价里的 SKU：明确报错，不静默算成功', () => eq(d5.status, 400, `HTTP ${d5.status}`));

/* ── 3. 客户确认（带 PO）→ 条款快照 ────────────────────────────────── */
const acc1 = await call('POST', `/api/public/quotes/${TA}/feedback`,
  { action: 'accept', feedback: '同意，按此执行', customer_name: '测试买家', po_no: 'PO-ACC-001' },
  { 'Content-Type': 'application/json' });
check('客户确认后返回确认记录（版本 / 总价 / PO 来源）', () => {
  eq(acc1.status, 200, `HTTP ${acc1.status} ${JSON.stringify(acc1.body)}`);
  const a = acc1.body.acceptance;
  ok(a, '没有返回 acceptance');
  eq(a.po_no, 'PO-ACC-001', 'PO 号');
  eq(a.po_source, 'customer', 'PO 来源');
  ok(Number(a.version) >= 1, `版本号 ${a.version}`);
});
const accId = Number(acc1.body.acceptance?.id || 0);

check('快照里有逐行价格数量与当时的条款（不是只有一个总价）', () => {
  const snap = JSON.parse(psql(`SELECT snapshot::text FROM petinos.quote_acceptances WHERE id=${accId}`));
  ok(Array.isArray(snap.lines) && snap.lines.length >= 2, `快照行数 ${snap.lines?.length}`);
  ok(snap.terms && typeof snap.terms.payment_terms === 'string', '快照缺 terms');
  ok(/^\d{4}-\d{2}-\d{2}$/.test(String(snap.valid_until)), `valid_until 不是 YYYY-MM-DD：${snap.valid_until}`);
  const qTotal = Number(psql(`SELECT total FROM petin_core.quotes WHERE id='${A}'`));
  eq(Number(snap.total), qTotal, '快照总价与报价总价');
});

check('确认后报价与分享链接都变成 accepted', () => {
  eq(psql(`SELECT status FROM petin_core.quotes WHERE id='${A}'`), 'accepted', '报价状态');
  eq(psql(`SELECT status FROM petinos.quote_shares WHERE token='${TA}'`), 'accepted', '分享状态');
});

/* 改版：总价 +1000、版本 +1，快照必须一动不动 */
const oldTotal = psql(`SELECT total FROM petin_core.quotes WHERE id='${A}'`);
psql(`UPDATE petin_core.quotes SET total = total + 1000, version = version + 1 WHERE id='${A}'`);
const detA = (await call('GET', `/api/quotes/${encodeURIComponent(A)}`)).body;
check('业务改版后，客户确认的快照不被改写（改了就不叫证据）', () => {
  const a = detA.acceptance;
  ok(a, '详情里没有 acceptance');
  eq(Number(a.snapshot.total), Number(oldTotal), '快照总价被改版带跑了');
});
check('详情里能看出"客户确认的版本 < 当前版本"（前端据此提示重新确认）', () => {
  const a = detA.acceptance;
  ok(Number(a.version) < Number(detA.quote.version), `确认 v${a.version} vs 当前 v${detA.quote.version}`);
});
psql(`UPDATE petin_core.quotes SET total = ${Number(oldTotal)}, version = ${Number(before[A]?.[1] || 1)} WHERE id='${A}'`);

const d6 = await call('POST', `/api/public/quotes/${TA}/decisions`,
  { decisions: [{ sku: s1, decision: 'cancel' }] }, { 'Content-Type': 'application/json' });
check('已确认后提交标记返回 409', () => eq(d6.status, 409, `HTTP ${d6.status}`));

/* ── 4. PO 留痕：客户没给 / 业务补录 ───────────────────────────────── */
const acc2 = await call('POST', `/api/public/quotes/${TB}/feedback`,
  { action: 'accept', feedback: 'OK', customer_name: '另一家买家' }, { 'Content-Type': 'application/json' });
check('客户确认但没给 PO：记成 po_source=none，而不是悄悄没有', () => {
    eq(acc2.status, 200, `HTTP ${acc2.status} ${JSON.stringify(acc2.body)}`);
  eq(acc2.body.acceptance.po_no, '', 'PO 号应为空');
  eq(acc2.body.acceptance.po_source, 'none', 'PO 来源');
});

const po1 = await call('POST', `/api/quotes/${encodeURIComponent(B)}/acceptance`, { po_no: 'PO-ACC-B-001' });
check('业务补录 PO：来源标成 sales，并记下是谁补的', () => {
  eq(po1.status, 200, `HTTP ${po1.status} ${JSON.stringify(po1.body)}`);
  eq(po1.body.acceptance.po_no, 'PO-ACC-B-001', 'PO 号');
  eq(po1.body.acceptance.po_source, 'sales', 'PO 来源');
  ok(po1.body.acceptance.po_recorded_by, '没有记录补录人');
});
check('补录的 PO 也落到报价页能看到的字段上', () => {
  eq(psql(`SELECT po_no FROM petinos.quote_terms WHERE quote_id='${B}'`), 'PO-ACC-B-001', 'quote_terms.po_no');
});

/* 无确认记录的报价不能凭空补 PO。
   以前这里是 `WHERE status='draft'` 挑一张 —— 沙箱里的 draft 单被别的用例推走之后
   就一张都挑不到，整段（连同下面的"代客登记"）静默不执行，却照样打印 25 passed。
   静默跳过比失败更坏：它让"这功能没测过"看起来像"这功能没问题"。
   改成挑一张 A/B 之外的任意报价，原状态留底，用完还原。 */
const C = psql(`SELECT q.id FROM petin_core.quotes q WHERE q.tenant_id='tenant-demo'
                 AND q.id NOT IN ('${A}','${B}')
                 AND q.id NOT IN (SELECT quote_id FROM petinos.quote_shares)
               ORDER BY q.id LIMIT 1`)
        || psql(`SELECT q.id FROM petin_core.quotes q WHERE q.tenant_id='tenant-demo'
                 AND q.id NOT IN ('${A}','${B}') ORDER BY q.id LIMIT 1`);
const cBefore = C ? psql(`SELECT status FROM petin_core.quotes WHERE id='${C}'`) : '';
if (!C) {
  console.log('SKIP 代客登记 / 凭空补 PO 用例（沙箱里找不到第三张报价，等于这两组没测）');
} else {
  psql(`UPDATE petin_core.quotes SET status='draft' WHERE id='${C}'`);
}
if (C) {
  const po2 = await call('POST', `/api/quotes/${encodeURIComponent(C)}/acceptance`, { po_no: 'PO-ACC-X' });
  check('没有任何确认记录时补 PO 会被拒（不能凭空造一条"客户确认过"）', () => {
    eq(po2.status, 409, `HTTP ${po2.status}`);
    eq(psql(`SELECT count(*) FROM petinos.quote_acceptances WHERE quote_id='${C}'`), 0, '不该落库');
  });
}

/* ── 5. 业务代客登记（线下确认） ───────────────────────────────────── */
if (C) {
  const m0 = await call('POST', `/api/quotes/${encodeURIComponent(C)}/acceptance`, { manual: true });
  check('代客登记不写依据：拒掉', () => eq(m0.status, 400, `HTTP ${m0.status}`));

  const m1 = await call('POST', `/api/quotes/${encodeURIComponent(C)}/acceptance`,
    { manual: true, note: '客户 10/28 邮件确认按 v1 走，邮件在共享邮箱' });
  check('代客登记写了依据：落库并标明 source=sales', () => {
    eq(m1.status, 200, `HTTP ${m1.status} ${JSON.stringify(m1.body)}`);
    eq(m1.body.acceptance.source, 'sales', 'source');
    eq(m1.body.acceptance.accepted_by, 'Admin', 'accepted_by');
    ok(m1.body.acceptance.snapshot?.lines?.length >= 1, '快照没带行');
  });
  check('代客登记后报价状态变为 accepted（否则出单流程走不下去）', () => {
    eq(psql(`SELECT status FROM petin_core.quotes WHERE id='${C}'`), 'accepted', '报价状态');
  });
  psql(`DELETE FROM petinos.quote_acceptances WHERE quote_id='${C}'`);
  psql(`UPDATE petin_core.quotes SET status='${cBefore || 'draft'}' WHERE id='${C}'`);
}

/* ── 5b. 给"已经出过 PO"的老单补留痕：只许加记录，不许改动业务状态 ────
   历史线下确认补录的真实场景是"单子早就走到 po_confirmed 了，系统里却没留痕"。
   这种情况下如果按"客户刚接受"的逻辑顺手把状态写成 accepted，这张单会从
   「已出 PO」退回「等出 PO/PI」的今日队列，业务第二天就发现日程上多了一张单；
   客户手上那个还在用的链接也会立刻不能再改数量。补一条历史记录不该有这些副作用。 */
if (C) {
  /* 生成分享链接要求报价处于 approved/sent/feedback；先摆到 approved 建链接，
     再推到 po_confirmed 模拟"早就出过 PO、只是没留痕"的老单。 */
  psql(`UPDATE petin_core.quotes SET status='approved' WHERE id='${C}'`);
  /* C 上可能留着上一轮（旧版逻辑）写成 accepted 的分享行，而 rotate 会刻意保留
     accepted —— 不清掉的话，这条用例测的就不是"补留痕有没有冻结链接"，
     而是"上一轮有没有留下脏数据"。状态留底，用完还原。 */
  const cShareBefore = psql(`SELECT coalesce((SELECT status FROM petinos.quote_shares
                                                  WHERE quote_id='${C}' ORDER BY id DESC LIMIT 1),'-')`);
  psql(`UPDATE petinos.quote_shares SET status='active', accepted_at=NULL WHERE quote_id='${C}'`);
  const sh = await call('POST', `/api/quotes/${encodeURIComponent(C)}/share`, {});
  ok(sh.status === 200 && sh.body.token, `C 生成分享链接失败：${JSON.stringify(sh.body)}`);
  const tokC = sh.body.token;
  psql(`UPDATE petin_core.quotes SET status='po_confirmed' WHERE id='${C}'`);

  /* quote_terms.accepted_at 也要先清成 NULL 再断言，否则验的是"上一轮有没有留脏"
     而不是"这一次有没有写"。原值留底，用完还原。 */
  const cTermsBefore = psql(`SELECT coalesce((SELECT accepted_at::text FROM petinos.quote_terms
                                                 WHERE quote_id='${C}'),'-')`);
  psql(`UPDATE petinos.quote_terms SET accepted_at=NULL WHERE quote_id='${C}'`);
  const r = await call('POST', `/api/quotes/${encodeURIComponent(C)}/acceptance`,
    { manual: true, note: '历史线下确认补录：客户 10/29 电话确认，书面凭证待补' });
  check('po_confirmed 的老单补留痕：状态不许被拉回 accepted', () => {
    eq(r.status, 200, `HTTP ${r.status} ${JSON.stringify(r.body)}`);
    eq(r.body.acceptance?.source, 'sales', 'source');
    eq(r.body.status_advanced, false, 'status_advanced');
    eq(psql(`SELECT status FROM petin_core.quotes WHERE id='${C}'`), 'po_confirmed', '报价状态');
  });
  check('补留痕不许冻结客户还在用的分享链接', () => {
    eq(psql(`SELECT status FROM petinos.quote_shares WHERE token='${tokC}'`), 'active', '分享链接状态');
    eq(psql(`SELECT coalesce((SELECT accepted_at::text FROM petinos.quote_shares WHERE token='${tokC}'),'-')`), '-', 'share.accepted_at');
  });
  check('补留痕不许替客户伪造 quote_terms.accepted_at', () => {
    eq(psql(`SELECT coalesce((SELECT accepted_at::text FROM petinos.quote_terms WHERE quote_id='${C}'),'-')`), '-', 'quote_terms.accepted_at');
  });

  /* 反向自检：把状态退回 draft 再补一次，这时**应该**推进到 accepted ——
     证明上面那条不是因为"永远不推进"才对。 */
  psql(`DELETE FROM petinos.quote_acceptances WHERE quote_id='${C}'`);
  psql(`UPDATE petin_core.quotes SET status='draft' WHERE id='${C}'`);
  const r2 = await call('POST', `/api/quotes/${encodeURIComponent(C)}/acceptance`,
    { manual: true, note: '反向自检：draft 状态应当推进' });
  check('反向自检：draft 状态的单子补留痕仍然会推进到 accepted', () => {
    eq(r2.status, 200, `HTTP ${r2.status}`);
    eq(r2.body.status_advanced, true, 'status_advanced');
    eq(psql(`SELECT status FROM petin_core.quotes WHERE id='${C}'`), 'accepted', '报价状态');
  });

  psql(`DELETE FROM petinos.quote_acceptances WHERE quote_id='${C}'`);
  psql(`DELETE FROM petinos.events WHERE aggregate_id='${C}' AND type='quote.customer_accept_recorded'`);
  psql(`UPDATE petin_core.quotes SET status='${cBefore || 'draft'}' WHERE id='${C}'`);
  /* 把 C 的分享状态还原成开测前的样子（原来没有行就删掉这一行） */
  if (cShareBefore === '-') psql(`DELETE FROM petinos.quote_shares WHERE token='${tokC}'`);
  else psql(`UPDATE petinos.quote_shares SET status='${cShareBefore}',
               accepted_at=CASE WHEN '${cShareBefore}'='accepted' THEN now() ELSE NULL END
             WHERE token='${tokC}'`);
  if (cTermsBefore !== '-') psql(`UPDATE petinos.quote_terms SET accepted_at='${cTermsBefore}' WHERE quote_id='${C}'`);
}

/* ── 6. 业务页渲染（裸壳） ─────────────────────────────────────────── */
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
const ctx = {
  document: { querySelector: () => mkEl(), querySelectorAll: () => [], getElementById: () => mkEl(),
    createElement: () => mkEl(), addEventListener() {}, body: mkEl(), documentElement: mkEl() },
  console, navigator: { userAgent: 'node', language: 'zh-CN' },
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

const setState = (detail, portal, role = 'admin') =>
  vm.runInContext(`S.detail=${JSON.stringify(detail)};S.portal=${JSON.stringify(portal)};S.role=${JSON.stringify(role)};`, sb);

check('确认卡与逐行意见卡都在', () => {
  for (const fn of ['acceptanceCard', 'clientDecisionsCard', 'acceptancePoModal', 'acceptanceManualModal']) {
    if (typeof sb[fn] !== 'function') throw new Error(`${fn} 是 ${typeof sb[fn]}`);
  }
});

setState({ quote: { id: 'Q-T', version: 3, status: 'sent', incoterm: 'FOB Shanghai', currency: 'USD' } }, { decisions: [] });
let h = sb.acceptanceCard();
check('没确认时：说清"还没有确认记录"，并给代客登记入口', () => {
  ok(/还没有确认记录/.test(h), '缺提示');
  ok(/代客登记确认/.test(h), '缺代客登记按钮');
  ok(!/客户在门户确认/.test(h), '没有确认却显示了确认来源');
});

setState({
  quote: { id: 'Q-T', version: 5, status: 'accepted', incoterm: 'FOB Shanghai', currency: 'USD' },
  acceptance: {
    version: 3, total: 21675, currency: 'USD', accepted_at: '2026-10-29T02:00:00Z',
    po_no: 'PO-77', po_source: 'customer', po_recorded_by: '买家 A', po_recorded_at: '2026-10-29T02:00:00Z',
    accepted_by: '买家 A', source: 'portal', valid_until: '2026-11-15', note: '',
    snapshot: { incoterm: 'FOB Shanghai', terms: { payment_terms: '30% T/T', production_lead_time: 30 } },
  },
}, { decisions: [] });
h = sb.acceptanceCard();
check('确认版本落后于当前版本时，明说"改版后的条款客户没确认过"', () => {
  ok(/v3/.test(h) && /v5/.test(h), `没带出版本号：${h.slice(0, 200)}`);
  ok(/需要重新确认/.test(h), '缺重新确认的警告');
});
check('PO 号连同"谁填的、什么时候"一起显示', () => {
  ok(/PO-77/.test(h), '缺 PO 号');
  ok(/客户在门户填写/.test(h), '没标 PO 来源');
});

setState({
  quote: { id: 'Q-T', version: 1, status: 'feedback', currency: 'USD' },
  acceptance: {
    version: 1, total: 100, currency: 'USD', accepted_at: '2026-10-29T02:00:00Z',
    po_no: '', po_source: 'none', accepted_by: '买家 B', source: 'portal', snapshot: {},
  },
}, { decisions: [] });
h = sb.acceptanceCard();
check('客户没给 PO 时标"未提供"，并给补录入口', () => {
  ok(/未提供/.test(h), '没标未提供');
  ok(/补录 PO/.test(h), '缺补录按钮');
});

setState({ quote: { id: 'Q-T', version: 1, status: 'feedback', currency: 'USD' }, acceptance: null }, {
  decisions: [
    { sku: 'A-1', decision: 'agree', note: '', qty: null, at: '2026-10-29T02:00:00Z' },
    { sku: 'B-2', decision: 'requote', note: '价格再谈', qty: 300, at: '2026-10-29T02:00:00Z' },
    { sku: 'C-3', decision: 'cancel', note: '', qty: null, at: '2026-10-29T02:00:00Z' },
    { sku: 'D-4', decision: 'hold', note: '', qty: null, at: '2026-10-29T02:00:00Z' },
  ],
});
h = sb.clientDecisionsCard();
check('逐行意见卡把四种标记都翻成人话，并带上客户填的数量与备注', () => {
  for (const w of ['同意', '更新报价', '取消这行', '保留待定']) ok(h.includes(w), `缺「${w}」`);
  ok(/B-2/.test(h) && /价格再谈/.test(h), '缺备注');
  ok(/300/.test(h), '缺客户填的数量');
  ok(/不会自动改单/.test(h), '没有说明这只是意见');
});

check('没有逐行意见时不渲染空卡片（页面上不留空壳）', () => {
  setState({ quote: { id: 'Q-T', version: 1 }, acceptance: null }, { decisions: [] });
  eq(sb.clientDecisionsCard(), '', '空卡片');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
