#!/usr/bin/env node
/**
 * 邮件闭环端到端：**收件 → 识别 → 草拟 → 人工确认 → 真发出去**。
 *
 * 为什么必须有这一套：
 *   前面几套测的是零件 —— inbox-db 测表约束拦不拦"跳过确认直接发"，
 *   followup-scan 测巡检四类信号能不能触发，i18n 测界面有没有中文残留。
 *   但"整条链能不能跑完"没有任何一条用例回答过。零件全绿、链条断在中间，
 *   是这类系统最常见的失败形态：接口都在，没人从头到尾点过一遍。
 *
 * 这一套刻意不 mock 发信：起一个本地 SMTP 收信箱（fixtures/smtp_sink.py），
 * 让 send_email.py 真的走完 EHLO / MAIL / RCPT / DATA。断言读的是**收到的原文**，
 * 不是"函数返回了 200"。返回 200 而信没出去，只有读原文才看得见。
 *
 * 覆盖的 11 条：
 *   1. 用真实解析器（fetch_inbox.py --eml-dir）吃 4 封真实 .eml（含 RFC2047 编码标题、
 *      quoted-printable、multipart 附件、**没有 Message-ID 的那封**）
 *   2. 重复灌入同一批 → 全部计为 duplicate，库里不多一条（IMAP 重连的幂等性）
 *   3. 识别：投诉那封必须是 high 风险，且**必须说得出原因**（无原因的红灯会被忽略）
 *   4. 识别：询价那封给出商机分 > 0；报价接受那封不能被判成垃圾
 *   5. 草拟：回复地址 = 来信人，标题带 Re:
 *   6. **未确认就发送 → 409**（人在环的地基）
 *   7. 确认时人工改稿 → edits[] 里留痕（出了争议要有对账依据）
 *   8. 发送 → 收信箱真的收到 1 封，To 正确、In-Reply-To 挂回来信
 *   9. 库里状态：sent / approved_by / sent_at / out_message_id 都在，来件变 replied
 *  10. 重复发送 → 409（不能给客户发两封一样的）
 *  11. agent_runs 里三段都有账（识别/草拟/发送各一条）
 *
 * 用法：
 *   BASE=http://127.0.0.1:7081 PETINOS_PW=... \
 *   PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
 *   node app/tests/inbox-loop.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const APP_ROOT = path.join(HERE, '..');
const BASE = (process.env.PETINOS_API || process.env.PETINOS_API_BASE || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const T = 'tenant-demo';

if (!PW) { console.log('SKIP inbox-loop（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP inbox-loop（未给 PETINOS_PSQL，改不了 mail_settings / 清不了场）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

function psql(sql) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
}

/* ── 登录 ─────────────────────────────────────────────────────────── */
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

/* ── 本地 SMTP 收信箱 ─────────────────────────────────────────────── */
const OUTBOX = path.join(os.tmpdir(), `inbox-loop-${crypto.randomUUID().slice(0, 8)}.txt`);
let sink = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const up = await new Promise((resolve) => {
      const c = net.connect(port, '127.0.0.1');
      c.on('connect', () => { c.destroy(); resolve(true); });
      c.on('error', () => resolve(false));
      setTimeout(() => { c.destroy(); resolve(false); }, 300);
    });
    if (up) return true;
    await sleep(100);
  }
  return false;
}

async function startSink() {
  const port = await freePort();
  /* stderr 落到文件而不是终端：探测端口时会主动 connect 再断开，
     收信箱那边会抛一个 ConnectionResetError —— 那是**探测**，不是故障。
     真出问题时才把日志打出来，否则每次跑套件都飘一段 traceback，
     看久了就没人再看真正的报错。 */
  const errLog = fs.openSync(path.join(os.tmpdir(), `inbox-loop-sink-${port}.log`), 'w');
  sink = spawn('python3', [path.join(HERE, 'fixtures', 'smtp_sink.py'), String(port), OUTBOX], { stdio: ['ignore', 'ignore', errLog] });
  sink.errPath = path.join(os.tmpdir(), `inbox-loop-sink-${port}.log`);
  if (!(await waitPort(port))) throw new Error(`收信箱没起来（port ${port}）：${fs.readFileSync(sink.errPath, 'utf8').slice(0, 400)}`);
  return port;
}

/* ── 现场快照：测试要改 mail_settings，跑完必须原样还回去 ──────────── */
const settingsBackup = psql(`SELECT coalesce(row_to_json(t)::text,'') FROM petinos.mail_settings t WHERE tenant_id='${T}'`);
const inboxIds = [];
let draftIds = [];

function restoreSettings() {
  try {
    if (settingsBackup) {
      const s = JSON.parse(settingsBackup);
      /* 逐列写回，NULL 也要保留 —— 用 coalesce 会把"本来没有 IMAP"变成空串，
         两种状态在界面上的表现不同（未配置 vs 配了空值）。 */
      const cols = Object.keys(s).filter((c) => c !== 'tenant_id' && c !== 'updated_at');
      const sets = cols.map((c) => `${c} = ${s[c] === null ? 'NULL' : `'${String(s[c]).replace(/'/g, "''")}'`}`).join(', ');
      psql(`UPDATE petinos.mail_settings SET ${sets} WHERE tenant_id='${T}'`);
    } else {
      psql(`DELETE FROM petinos.mail_settings WHERE tenant_id='${T}'`);
    }
  } catch (e) {
    console.log('   FAIL 还原 mail_settings 失败（发信配置可能被测试改坏了）：' + String(e.message).slice(0, 160));
    FAIL = 1;
  }
}

function cleanup() {
  const arr = (ids) => (ids.length ? `ARRAY[${ids.map((i) => `'${i}'`).join(',')}]` : null);
  try {
    if (draftIds.length) psql(`DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND id IN (${draftIds.map((i) => `'${i}'`).join(',')})`);
    if (inboxIds.length) {
      psql(`DELETE FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id IN (${inboxIds.map((i) => `'${i}'`).join(',')})`);
    }
    /* ARRAY[] 在 PG 里是"未知类型"，直接报 `cannot determine type of empty array`。
       草稿没建起来时这里会是空数组 —— 清理器自己先崩掉，前面删的也不报，
       看上去像"清理成功"。所以空数组一律跳过。 */
    if (arr(inboxIds)) psql(`DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND context->>'inbox_id' = ANY(${arr(inboxIds)})`);
    if (arr(draftIds)) psql(`DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND context->>'draft_id' = ANY(${arr(draftIds)})`);
  } catch (e) {
    console.log('   清理失败（需手工删 inbox-loop 探针）：' + String(e.message).slice(0, 160));
  }
  restoreSettings();
  if (sink) { try { sink.kill('SIGKILL'); } catch {} }
  try { fs.unlinkSync(OUTBOX); } catch {}
}

process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130); });

/* ══ 开跑 ══════════════════════════════════════════════════════════ */
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PW })
});
if (!login.ok) { console.log(`SKIP inbox-loop（登录失败 ${login.status}）`); process.exit(77); }
cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
if (!cookie) { console.log('SKIP inbox-loop（登录没拿到会话 cookie）'); process.exit(77); }

const port = await startSink();
say(`收信箱 127.0.0.1:${port}`);

/* 1. 发信配置指向收信箱。走 API 而不是直接写库 —— 顺手验证这条路径本身。 */
const put = await api('PUT', '/api/mail/settings', {
  host: '127.0.0.1', port, from: 'probe@petin.test', username: '', notify: '', tls: false,
  imap: { host: '', port: 993, user: '', mailbox: 'INBOX', tls: true, autoPull: false }
});
if (put.ok) ok('mail_settings 已指向收信箱'); else bad(`配置发信失败 ${put.status} ${JSON.stringify(put.body)}`);

/* 2. 用**真实解析器**吃 .eml。不在这里重写一套解析：那样测的是测试脚本，
      而不是上线跑的代码。 */
const rows = JSON.parse(execFileSync('python3', [path.join(APP_ROOT, 'import', 'fetch_inbox.py'), '--eml-dir', path.join(HERE, 'fixtures', 'inbox')], { encoding: 'utf8' }));
if (rows.length === 4) ok('解析 4 封（含编码标题 / quoted-printable / multipart / 无 Message-ID）');
else bad(`解析出的封数不对：${rows.length}`);
const noMsgId = rows.find((r) => !r.message_id);
if (noMsgId) ok('无 Message-ID 的那封被保留（不能因为去重键缺失就丢信）');
else bad('夹具里那封没有 Message-ID 的信没被解析出来');

/* 3. 灌入 + 幂等
 *
 * 先清一次同批夹具的残留：这些 message_id 是测试自己造的合成数据，
 * 上一轮跑到一半被打断（或手工点过"从邮箱收信"）就会留在库里，
 * 于是这一轮的"首次灌入"会被算成 3 条重复 —— 断言就会以"幂等坏了"的样子
 * 报错，而真正坏的只是环境不干净。清掉并**打印清了几条**，不静默处理。 */
const msgIds = rows.map((r) => r.message_id).filter(Boolean);
if (msgIds.length) {
  const stale = psql(`WITH d AS (DELETE FROM petinos.inbox_messages
      WHERE tenant_id='${T}' AND message_id = ANY(ARRAY[${msgIds.map((m) => `'${m.replace(/'/g, "''")}'`).join(',')}]) RETURNING id)
    SELECT count(*) FROM d`);
  if (Number(stale) > 0) say(`（清掉上一轮残留的同批夹具 ${stale} 条）`);
  /* 没有 Message-ID 的那封走的是另一条幂等键 (账号, 信箱, uidvalidity, uid)，
     按 message_id 清不掉它 —— 上一轮就因为它，首次灌入又报了 1 条重复。
     只清 probe 账号下的无 id 行，不碰真实邮件。 */
  const staleNoId = psql(`WITH d AS (DELETE FROM petinos.inbox_messages
      WHERE tenant_id='${T}' AND message_id='' AND account='probe@petin.test' RETURNING id)
    SELECT count(*) FROM d`);
  if (Number(staleNoId) > 0) say(`（清掉上一轮残留的无 Message-ID 同位序行 ${staleNoId} 条）`);
}

const ing1 = await api('POST', '/api/inbox/ingest', { messages: rows, account: 'probe@petin.test' });
if (ing1.ok && ing1.body.inserted === 4) ok(`首次灌入 4 封（inserted=${ing1.body.inserted}）`);
else bad(`首次灌入异常：${ing1.status} ${JSON.stringify(ing1.body)}`);
inboxIds.push(...(ing1.body?.ids || []));

const ing2 = await api('POST', '/api/inbox/ingest', { messages: rows, account: 'probe@petin.test' });
if (ing2.ok && ing2.body.inserted === 0 && ing2.body.duplicates === 4) ok('重复灌入 0 新增（4 封全判重复，含无 Message-ID 那封）');
else bad(`幂等失效：inserted=${ing2.body?.inserted} duplicates=${ing2.body?.duplicates}`);

/* 4. 识别
 *
 * 按**主题**回查入库 id，不按返回值的下标：ingest 只回"这次新插入的" id，
 * 有重复时下标会整体错位 —— 上一版就是这么把「投诉」错认成「询价」，
 * 后面三条断言全跟着错，看上去却像风险识别坏了。 */
const found = psql(`SELECT id||'\t'||coalesce(subject,'') FROM petinos.inbox_messages
   WHERE tenant_id='${T}' AND id = ANY(ARRAY[${(ing1.body?.ids || []).map((i) => `'${i}'`).join(',')}])`);
const idBySubject = new Map(found.split('\n').filter(Boolean).map((l) => {
  const [id, ...rest] = l.split('\t');
  return [rest.join('\t'), id];
}));
const idFor = (frag) => {
  for (const [subj, id] of idBySubject) if (String(subj).includes(frag)) return id;
  return null;
};
async function analyze(id) {
  const r = await api('POST', `/api/inbox/${encodeURIComponent(id)}/analyze`);
  return r;
}
const complaintId = idFor('damaged goods');
const inquiryId = idFor('猫爬架');
const depositId = idFor('proforma PI-2026-0102');

for (const [name, id] of [['投诉', complaintId], ['询价', inquiryId], ['付款', depositId]]) {
  if (!id) { bad(`找不到「${name}」那封的入库 id`); continue; }
  const r = await analyze(id);
  if (!r.ok) { bad(`识别${name}失败 ${r.status} ${JSON.stringify(r.body)}`); continue; }
  const m = r.body.analysis || r.body;
  if (name === '投诉') {
    if (m.risk_level === 'high') ok('投诉被判 high 风险');
    else bad(`投诉风险判成 ${m.risk_level}（应为 high）`);
    if (Array.isArray(m.risk_reasons) && m.risk_reasons.length) ok(`high 风险带原因：${m.risk_reasons[0]}`);
    else bad('high 风险没有任何原因（无法解释的红灯）');
  }
  if (name === '询价') {
    if (m.classify === 'inquiry' || m.classify === 'quote_reply') ok(`询价判 ${m.classify}`);
    else bad(`询价判成 ${m.classify}`);
    if (Number(m.opportunity) > 0) ok(`商机分 ${m.opportunity}`);
    else bad('询价商机分为 0，排序用不了');
  }
  if (name === '付款') {
    if (m.classify === 'payment' || m.classify === 'order_update') ok(`定金来信判 ${m.classify}`);
    else bad(`定金来信判成 ${m.classify}`);
  }
}

/* 5. 草拟 */
const dr = await api('POST', `/api/inbox/${encodeURIComponent(inquiryId)}/draft`, {});
if (dr.status === 201 || dr.ok) {
  const d = dr.body.draft;
  draftIds.push(d.id);
  if (d.status === 'draft') ok('草稿落在 draft（未确认不可发）');
  else bad(`草稿初始状态是 ${d.status}`);
  if (String(d.to_addrs).includes('marcelluspet.com')) ok(`回复地址=来信人（${d.to_addrs}）`);
  else bad(`回复地址不对：${d.to_addrs}`);
  /* 回信标题必须是 **Re: + 客户原主题逐字**。
     之前这里只断言"带前缀"，放过了模型改写主题的版本 ——
     实测同一封信念两次，一次是"回复：…请报 FOB 宁波"，一次把「请报」两字吃掉了。
     主题是证据的一部分：被改写过，人工对账说不清客户原本问的是什么；
     而且不少客户端除 In-Reply-To 外还按主题归并，主题一变会话就分叉。 */
  const origSubj = String(rows.find((r) => String(r.message_id).includes('CAF1a2b3c4d5'))?.subject || '');
  if (String(d.subject) === `Re: ${origSubj}`) ok(`回信标题逐字保留原文：${d.subject}`);
  else bad(`回信标题被改写：${d.subject}（应为 Re: ${origSubj}）`);
  if (dr.body.used_model === false) say('（模型不可用，草稿是空稿 —— 这条链路不依赖模型也要能走完）');
} else {
  bad(`草拟失败 ${dr.status} ${JSON.stringify(dr.body)}`);
}

const d0 = draftIds[0];
if (!d0) { console.log('   草稿没建起来，后面的确认/发送无法验证'); }

/* 6. 未确认直接发 → 必须 409 */
if (d0) {
  const early = await api('POST', `/api/inbox/drafts/${encodeURIComponent(d0)}/send`);
  if (early.status === 409 && /确认/.test(JSON.stringify(early.body))) ok('未确认就发送被拒（409）');
  else bad(`未确认就发送没被拒：${early.status} ${JSON.stringify(early.body)}`);
}

/* 7. 人工确认（并改稿，验证留痕） */
const EDITED = 'Hi Marcellus,\n\nThanks for your enquiry. 500 pcs of the 60cm cat tree: FOB Ningbo [待确认].\nFSC and REACH documents can be provided.\n\nBest regards,\nPetIn.AI';
if (d0) {
  const ap = await api('POST', `/api/inbox/drafts/${encodeURIComponent(d0)}/approve`, { body_text: EDITED, subject: 'Re: Cat tree 500 pcs — FOB Ningbo' });
  if (ap.ok && ap.body.draft.status === 'approved') ok('人工确认后状态 approved');
  else bad(`确认失败 ${ap.status} ${JSON.stringify(ap.body)}`);
  const ed = ap.body?.draft?.edits || [];
  if (ed.length >= 1 && ed.some((x) => x.field === 'body_text')) ok(`人工改稿留痕 ${ed.length} 条（含 body_text）`);
  else bad(`改稿没留痕：${JSON.stringify(ed).slice(0, 200)}`);
  if (ap.body?.draft?.approved_by) ok(`确认人 ${ap.body.draft.approved_by}`);
  else bad('approved_by 为空');
}

/* 8. 推送：真的发出去 */
if (d0) {
  const sd = await api('POST', `/api/inbox/drafts/${encodeURIComponent(d0)}/send`);
  if (sd.ok && sd.body.out_message_id) ok(`发送成功 out_message_id=${sd.body.out_message_id}`);
  else bad(`发送失败 ${sd.status} ${JSON.stringify(sd.body)}`);

  await sleep(300);
  const raw = fs.existsSync(OUTBOX) ? fs.readFileSync(OUTBOX, 'utf8') : '';
  const mails = raw.split('=== ENVELOPE').filter((s) => s.trim());
  if (mails.length === 1) ok('收信箱收到 1 封');
  else bad(`收信箱收到 ${mails.length} 封（应为 1）`);
  if (/purchasing@marcelluspet\.com/.test(raw)) ok('收件人正确（purchasing@marcelluspet.com）');
  else bad('收信箱原文里找不到收件人');
  if (/In-Reply-To:\s*<CAF1a2b3c4d5@marcelluspet\.com>/i.test(raw)) ok('In-Reply-To 挂回了来信（客户能在同一串里看到上下文）');
  else bad('In-Reply-To 没挂回来信');
  if (/Subject:\s*Re: Cat tree 500 pcs/.test(raw)) ok('主题是人工改过的那版');
  else bad('收到的主题不是人工确认的版本');
}

/* 9. 库里状态 */
if (d0) {
  const st = psql(`SELECT status||'|'||coalesce(approved_by,'')||'|'||(sent_at IS NOT NULL)::text||'|'||coalesce(out_message_id,'') FROM petinos.email_drafts WHERE tenant_id='${T}' AND id='${d0}'`);
  const [status, by, hasSent, outMid] = st.split('|');
  if (status === 'sent' && by && hasSent === 'true' && outMid.startsWith('<')) ok('库：sent / approved_by / sent_at / out_message_id 齐全');
  else bad(`库状态不对：${st}`);
  const ms = psql(`SELECT coalesce(status,'') FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${inquiryId}'`);
  if (ms === 'replied') ok('来件状态变 replied');
  else bad(`来件状态是 ${ms}（应为 replied）`);

  const again = await api('POST', `/api/inbox/drafts/${encodeURIComponent(d0)}/send`);
  if (again.status === 409) ok('重复发送被拒（409，不会给客户发两封一样的）');
  else bad(`重复发送没被拒：${again.status}`);
}

/* 10. agent_runs 记账：识别 / 草拟 / 发送三段都要有账 */
if (inboxIds.length) {
  const ids = inboxIds.map((i) => `'${i}'`).join(',');
  const runs = psql(`SELECT coalesce(string_agg(DISTINCT tool_calls::text, ' ; '),'') FROM petinos.agent_runs WHERE tenant_id='${T}' AND context->>'inbox_id' = ANY(ARRAY[${ids}])`);
  const n = Number(psql(`SELECT count(*) FROM petinos.agent_runs WHERE tenant_id='${T}' AND context->>'inbox_id' = ANY(ARRAY[${ids}])`));
  if (n >= 3) ok(`agent_runs 记了 ${n} 条（识别/草拟/发送）`);
  else bad(`agent_runs 只有 ${n} 条，三段记账不全`);
  if (/mail\.send/.test(runs)) ok('发送那一段有 tool_calls=mail.send');
  else bad(`agent_runs 里没有 mail.send：${runs.slice(0, 160)}`);
}

console.log('');
if (FAIL) { console.log('INBOX LOOP FAILED'); process.exit(1); }
console.log('INBOX LOOP OK（收件→识别→草拟→未确认被拒→确认→真发出去→状态与记账齐全）');

/* 成功路径必须显式收尾 —— 这条以前是缺的，而且缺得很隐蔽。
 *
 * sink 是 spawn 出来的常驻子进程，它让 node 的事件循环一直有活句柄：
 * 打印完 OK 之后进程**不会自己退出**。于是 `process.on('exit', cleanup)`
 * 也永远不触发，cleanup 里那句 sink.kill() 从来没执行过；
 * mail_settings 也就没恢复，一直指向那个已经死掉的收信箱端口。
 *
 * 单独跑的时候最容易看错：屏幕上确实有 `INBOX LOOP OK`，看着像跑完了，
 * 实际进程挂在后台（我第一次判断"30 秒跑完"就是这么错的）。
 * 放进 run-all 的 `$(...)` 里后果更重 —— 父 shell 读不到管道 EOF，
 * 整套回归会一直停在这一步。失败分支有 process.exit(1)，所以只有成功时才卡。
 *
 * 教训：一条"只在失败时退出"的用例，成功时反而是卡死的。 */
cleanup();
process.exit(0);
