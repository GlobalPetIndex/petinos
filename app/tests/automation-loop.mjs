#!/usr/bin/env node
/**
 * 自动化开发信 + 邮件双语/润色/归档 + 任务关联的端到端验收。
 *
 * 这一套要回答的是一句人话：**「明天早上 9 点，我自己什么都不点，
 * 会不会有一批能直接确认发出的开发信躺在待确认里，且每家都说得清为什么挑它？」**
 *
 * 覆盖：
 *   1. 建任务 → 立即运行 → 挑中的企业数 = 参数 count，每家带原因与推荐 SKU
 *   2. 开发信是**草稿**（不是直接发出），且中英双语俱全
 *   3. 每封信自动带一条跟进任务（3 天后到期）+ 两条关联（草稿、目标企业）
 *   4. 同一天再跑 → skipped（一天一次，手动也一样）— 库级唯一索引兜底
 *   5. 企业库脏数据被拦：名字带汉字/域名与本名不符的不进名单（会硬退信）
 *   6. 同一家企业第二次运行不会再被挑中（(tenant, gpi_id) 唯一）
 *   7. 来信翻译：中文对照落库、原文一个字不变、第二次调用命中缓存
 *   8. AI 润色：返回新正文、**不落库**（等人工确认那一步才进 edits[]）
 *   9. 归档：状态 + 归档时间 + 客户主体三者同时成立；库层面拒绝"归档了却没时间"
 *  10. 任务关联：邮件挂到任务上，反查能查到；重复挂不会产生两条
 *
 * 用法：
 *   BASE=http://127.0.0.1:7081 PETINOS_PW=... \
 *   PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
 *   node app/tests/automation-loop.mjs
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const BASE = (process.env.PETINOS_API || process.env.PETINOS_API_BASE || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const T = 'tenant-demo';
const TAG = 'auto-probe-' + crypto.randomUUID().slice(0, 8);

if (!PW) { console.log('SKIP automation-loop（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP automation-loop（未给 PETINOS_PSQL，改不了库也清不了场）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

function psql(sql, { allowFail = false } = {}) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  try {
    return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    if (allowFail) return 'ERR:' + String(e.stderr || e.message);
    throw e;
  }
}

let cookie = '';
async function api(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  return { status: r.status, ok: r.ok, body: j };
}

/* ── 现场清理 ────────────────────────────────────────────────────── */
let jobId = '', runId = '', inboxId = '', draftId = '', taskId = '';
function cleanup() {
  /* task_links 对 tasks 是 ON DELETE CASCADE，删任务就带走关联，
     不必单独清 —— 单独清反而容易写错条件留下孤儿行。 */
  const steps = [
    taskId ? `DELETE FROM petinos.tasks WHERE tenant_id='${T}' AND id='${taskId}'` : null,
    jobId ? `DELETE FROM petinos.tasks WHERE tenant_id='${T}' AND job_id='${jobId}'` : null,
    draftId ? `DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND id='${draftId}'` : null,
    jobId ? `DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND id IN (SELECT draft_id FROM petinos.prospect_targets WHERE tenant_id='${T}' AND job_id='${jobId}' AND draft_id IS NOT NULL)` : null,
    jobId ? `DELETE FROM petinos.prospect_targets WHERE tenant_id='${T}' AND job_id='${jobId}'` : null,
    inboxId ? `DELETE FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inboxId}'` : null,
    jobId ? `DELETE FROM petinos.automation_runs WHERE tenant_id='${T}' AND job_id='${jobId}'` : null,
    jobId ? `DELETE FROM petinos.automation_jobs WHERE tenant_id='${T}' AND id='${jobId}'` : null,
    `DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND (context->>'job_id'='${jobId}' OR context->>'inbox_id'='${inboxId}' OR context->>'draft_id'='${draftId}')`
  ].filter(Boolean);
  for (const s of steps) { try { psql(s); } catch (e) { console.log('   清理失败：' + String(e.message).slice(0, 120)); break; } }
}
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

/* ══ 开跑 ══════════════════════════════════════════════════════════ */
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PW })
});
if (!login.ok) { console.log(`SKIP automation-loop（登录失败 ${login.status}）`); process.exit(77); }
cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
if (!cookie) { console.log('SKIP automation-loop（没拿到会话 cookie）'); process.exit(77); }

/* ── 1. 建任务 ───────────────────────────────────────────────────── */
const job = await api('POST', '/api/automation/jobs', {
  kind: 'daily_prospecting', name: `${TAG} 开发信验收`, run_at: '09:00',
  params: { count: 2, countries: ['DE', 'NL'], businessTypes: ['Retailer'], minTrust: 55 }
});
if (job.status === 201 && job.body.id) { jobId = job.body.id; ok(`建任务 ${jobId}`); }
else bad(`建任务失败 ${job.status} ${JSON.stringify(job.body)}`);

/* ── 2. 立即运行 ─────────────────────────────────────────────────── */
if (jobId) {
  const run = await api('POST', `/api/automation/jobs/${jobId}/run`, {});
  const s = run.body?.summary || {};
  runId = run.body?.run_id || '';
  if (s.picked === 2 && s.drafted === 2) ok(`挑中 2 家、成稿 2 封（扫描 ${s.scanned} 行，拦掉 ${JSON.stringify(s.blocked)}）`);
  else bad(`运行结果不对：picked=${s.picked} drafted=${s.drafted} ${JSON.stringify(s.blocked)}`);
  /* 闸门必须是**承重**的：如果一行都没被拦，说明判据没生效（或数据奇迹般干净），
     这条断言就是提醒"别把没测到当成没问题"。 */
  const blockedN = Object.values(s.blocked || {}).reduce((a, b) => a + b, 0);
  if (blockedN > 0) ok(`质量闸门拦掉 ${blockedN} 行脏数据（域名与本名不符 ${s.blocked['email-domain-mismatch'] || 0} / 名字含汉字 ${s.blocked['name-has-cjk'] || 0}）`);
  else bad('质量闸门一行都没拦 —— 判据可能没生效，或这批数据异常干净，需人工看一眼');

  const targets = psql(`SELECT gpi_id||'|'||email||'|'||score||'|'||jsonb_array_length(reasons)||'|'||jsonb_array_length(product_skus) FROM petinos.prospect_targets WHERE tenant_id='${T}' AND job_id='${jobId}' ORDER BY score DESC`);
  const trows = targets.split('\n').filter(Boolean);
  if (trows.length === 2) ok('落库 2 条开发目标');
  else bad(`开发目标落库 ${trows.length} 条（应为 2）`);
  const noReason = trows.filter((r) => r.split('|')[3] === '0');
  if (trows.length && !noReason.length) ok('每家都有挑选理由（无理由的分数会被用户忽略）');
  else bad(`有 ${noReason.length} 家没有理由`);
  const noSku = trows.filter((r) => r.split('|')[4] === '0');
  if (trows.length && !noSku.length) ok('每家都带推荐 SKU');
  else bad(`有 ${noSku.length} 家没带推荐 SKU`);

  /* 脏数据闸门：名单里不许出现"非中文国家名字带汉字"或"邮箱域名与本名无关" */
  const dirty = trows.filter((r) => /[\u4e00-\u9fff]/.test(psql(`SELECT name FROM petinos.gpi_index WHERE id='${r.split('|')[0]}'`)));
  if (!dirty.length) ok('名单里没有"看起来不是公司名"的行');
  else bad(`名单里有 ${dirty.length} 行名字异常`);

  /* ── 3. 草稿：必须是 draft，且中英俱全 ─────────────────────────── */
  const drafts = psql(`SELECT d.id||'\u0001'||d.status||'\u0001'||d.kind||'\u0001'||length(d.body_text)||'\u0001'||length(d.body_text_zh)||'\u0001'||length(d.subject_zh)
                          FROM petinos.email_drafts d JOIN petinos.prospect_targets p ON p.draft_id=d.id
                         WHERE d.tenant_id='${T}' AND p.job_id='${jobId}'`);
  const drows = drafts.split('\n').filter(Boolean).map((l) => l.split('\u0001'));
  if (drows.length === 2) ok('2 封开发信草稿已生成');
  else bad(`开发信草稿 ${drows.length} 封（应为 2）`);
  if (drows.every((d) => d[1] === 'draft' && d[2] === 'outreach')) ok('状态全是 draft / 类型 outreach（没有绕过人工确认直接发）');
  else bad(`草稿状态/类型不对：${JSON.stringify(drows.map((d) => [d[1], d[2]]))}`);
  if (drows.every((d) => Number(d[3]) > 100)) ok('英文正文非空');
  else bad('有草稿英文正文为空');
  if (drows.every((d) => Number(d[4]) > 50)) ok('中文对照非空（业务员看得懂才敢确认）');
  else bad(`有 ${drows.filter((d) => Number(d[4]) <= 50).length} 封没有中文对照`);
  if (drows.every((d) => Number(d[5]) > 5)) ok('中文主题非空');
  else bad(`有 ${drows.filter((d) => Number(d[5]) <= 5).length} 封没有中文主题`);

  /* ── 4. 跟进任务 + 关联 ────────────────────────────────────────── */
  const tk = psql(`SELECT count(*) FROM petinos.tasks WHERE tenant_id='${T}' AND job_id='${jobId}'`);
  if (Number(tk) === 2) ok('自动生成 2 条跟进任务');
  else bad(`跟进任务 ${tk} 条（应为 2）`);
  const links = psql(`SELECT count(*) FROM petinos.task_links l JOIN petinos.tasks t ON t.id=l.task_id
                       WHERE t.tenant_id='${T}' AND t.job_id='${jobId}'`);
  if (Number(links) === 4) ok('每条任务挂 2 个对象（草稿 + 目标企业），共 4 条关联');
  else bad(`任务关联 ${links} 条（应为 4）`);
  const due = psql(`SELECT min(due_date - current_date) FROM petinos.tasks WHERE tenant_id='${T}' AND job_id='${jobId}'`);
  if (Number(due) === 3) ok('跟进到期日 = 3 天后（不是"无期限待办"）');
  else bad(`跟进到期日 ${due} 天（应为 3）`);

  /* ── 5. 同一天再跑 → 必须被拒 ─────────────────────────────────── */
  const again = await api('POST', `/api/automation/jobs/${jobId}/run`, {});
  if (again.body?.skipped) ok('同一天再跑被拒（一天一次，手动也一样）');
  else bad(`同一天重复运行没被拒：${JSON.stringify(again.body).slice(0, 200)}`);

  /* ── 6. 已开发企业不再进池 ─────────────────────────────────────── */
  const reused = psql(`SELECT count(*) FROM petinos.prospect_targets WHERE tenant_id='${T}' AND gpi_id IN
                        (SELECT gpi_id FROM petinos.prospect_targets WHERE tenant_id='${T}' AND job_id='${jobId}')
                        AND job_id <> '${jobId}'`);
  if (Number(reused) === 0) ok('已开发企业不会被其它任务再挑中（(tenant,gpi_id) 唯一）');
  else bad(`有 ${reused} 家被重复挑中`);
}

/* ── 7. 来信：翻译（原文不动 + 命中缓存） ────────────────────────── */
const probeMsg = {
  account: 'probe-auto@petin.test', mailbox: 'INBOX', uid: 900001,
  message_id: `${TAG}-msg@petin.test`, from_addr: 'karen.wu@bluepawtrading.com', from_name: 'Karen Wu',
  to_addrs: 'notice@example.com', subject: 'URGENT: damaged goods in PI-2026-0117 / payment held',
  body_text: 'Hi team,\n\nWe received the container yesterday and 38 of 500 cat trees have cracked bases.\nWe are holding the balance payment until we agree on a credit note.\nWe need replacement parts within 3 weeks.\n\nKaren',
  sent_at: new Date().toISOString()
};
const ing = await api('POST', '/api/inbox/ingest', { messages: [probeMsg], account: probeMsg.account });
inboxId = ing.body?.ids?.[0] || '';
if (inboxId) ok(`灌入一封英文来信 ${inboxId}`);
else bad(`灌入来信失败 ${ing.status} ${JSON.stringify(ing.body)}`);

if (inboxId) {
  await api('POST', `/api/inbox/${inboxId}/analyze`, {});
  const before = psql(`SELECT body_text FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inboxId}'`);
  const tr = await api('POST', `/api/inbox/${inboxId}/translate`, {});
  const after = psql(`SELECT body_text FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inboxId}'`);
  const zh = psql(`SELECT body_text_zh FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inboxId}'`);
  if (tr.ok && /[\u4e00-\u9fff]/.test(zh)) ok('译文落库（中文对照可读）');
  else bad(`翻译失败 ${tr.status} ${JSON.stringify(tr.body).slice(0, 200)}`);
  if (before === after) ok('原文一个字没动（出争议以原文为准）');
  else bad('翻译把原文覆盖了');
  const tr2 = await api('POST', `/api/inbox/${inboxId}/translate`, {});
  if (tr2.body?.cached) ok('第二次翻译命中缓存（不重复烧 token）');
  else bad(`第二次翻译没有命中缓存：${JSON.stringify(tr2.body).slice(0, 160)}`);
}

/* ── 8. 回信草稿 + AI 润色（润色不落库） ─────────────────────────── */
if (inboxId) {
  const dr = await api('POST', `/api/inbox/${inboxId}/draft`, {});
  draftId = dr.body?.draft?.id || '';
  if (draftId) ok(`生成回信草稿 ${draftId}`);
  else bad(`回信草稿失败 ${dr.status} ${JSON.stringify(dr.body).slice(0, 200)}`);

  if (draftId) {
    const before = psql(`SELECT body_text FROM petinos.email_drafts WHERE tenant_id='${T}' AND id='${draftId}'`);
    const pol = await api('POST', `/api/inbox/drafts/${draftId}/polish`, { tone: 'warm', goal: '先答赔付方案，再谈补件时间' });
    const after = psql(`SELECT body_text FROM petinos.email_drafts WHERE tenant_id='${T}' AND id='${draftId}'`);
    if (pol.ok && String(pol.body?.body_text || '').trim().length > 20) ok(`润色返回新正文 ${pol.body.chars_out} 字符`);
    else bad(`润色失败 ${pol.status} ${JSON.stringify(pol.body).slice(0, 200)}`);
    if (before === after) ok('润色不落库（等人工确认那一步才进 edits[]）');
    else bad('润色直接把库里的稿改了 —— 用户没法比较前后版本');
    if (String(pol.body?.body_text || '').includes('[待确认]') || !String(before).includes('[待确认]')) ok('润色保留/不新增 [待确认] 占位');
    else bad('润色丢掉了 [待确认] 占位（等于让模型编数字）');
  }
}

/* ── 9. 归档到客户档案 ──────────────────────────────────────────── */
if (inboxId) {
  const ar = await api('POST', `/api/inbox/${inboxId}/archive`, { note: '验收：归档到客户' });
  const row = psql(`SELECT status||'|'||coalesce(archived_at::text,'') FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inboxId}'`);
  const [st, at] = row.split('|');
  if (ar.ok && st === 'archived' && at) ok(`归档成功（状态 ${st}，归档时间已写）`);
  else bad(`归档不对：${row}`);
  /* 库层面必须拒绝"归档了却没有时间" */
  const viol = psql(`UPDATE petinos.inbox_messages SET archived_at=NULL WHERE tenant_id='${T}' AND id='${inboxId}'`, { allowFail: true });
  if (String(viol).startsWith('ERR:') && /inbox_archived_chk/.test(viol)) ok('库层面拒绝「归档却没写时间」（约束 inbox_archived_chk 生效）');
  else bad(`归档时间约束没生效：${String(viol).slice(0, 160)}`);
}

/* ── 10. 任务关联（手工任务 + 邮件反查） ─────────────────────────── */
{
  const t = await api('POST', '/api/tasks', { title: `${TAG} 手工跟进任务`, detail: '验收用', priority: 'high', due_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10) });
  taskId = t.body?.id || '';
  if (taskId) ok(`手工建任务 ${taskId}`);
  else bad(`建任务失败 ${t.status} ${JSON.stringify(t.body)}`);

  if (taskId && inboxId) {
    const l1 = await api('POST', `/api/tasks/${taskId}/link`, { entity_type: 'inbox', entity_id: inboxId });
    const l2 = await api('POST', `/api/tasks/${taskId}/link`, { entity_type: 'inbox', entity_id: inboxId });
    if (l1.ok && l1.body.links.length === 1) ok('邮件挂到任务上');
    else bad(`挂任务失败 ${l1.status} ${JSON.stringify(l1.body).slice(0, 160)}`);
    if (l2.ok && l2.body.links.length === 1) ok('重复挂不会产生第二条关联');
    else bad(`重复挂产生了 ${l2.body?.links?.length} 条`);
    const back = await api('GET', `/api/tasks/for?entity_type=inbox&entity_id=${encodeURIComponent(inboxId)}`);
    if (back.ok && (back.body.items || []).some((x) => x.id === taskId)) ok('从邮件反查得到任务');
    else bad(`反查失败：${JSON.stringify(back.body).slice(0, 160)}`);
    const close = await api('PUT', `/api/tasks/${taskId}`, { status: 'done' });
    if (close.ok && close.body.closed_at) ok('关闭任务自动写 closed_at');
    else bad(`关闭任务没写关闭时间：${JSON.stringify(close.body).slice(0, 160)}`);
  }

  /* 任务关闭必须带时间：库层面再验一次（应用层对了不代表别人写库也对） */
  const v = psql(`UPDATE petinos.tasks SET closed_at=NULL WHERE tenant_id='${T}' AND id='${taskId}'`, { allowFail: true });
  if (String(v).startsWith('ERR:') && /tasks_closed_chk/.test(v)) ok('库层面拒绝「已完成却没关闭时间」（tasks_closed_chk）');
  else bad(`任务关闭时间约束没生效：${String(v).slice(0, 160)}`);
}

console.log('');
if (FAIL) { console.log('AUTOMATION LOOP FAILED'); process.exit(1); }
console.log('AUTOMATION LOOP OK（每日开发信 / 双语 / 润色 / 归档 / 任务关联）');
