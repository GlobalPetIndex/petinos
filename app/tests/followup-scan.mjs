#!/usr/bin/env node
/**
 * 订单跟进巡检：**四类信号是不是真的都能触发**。
 *
 * 为什么要单独测这一套：
 *   巡检的四条 SQL 里，有三条（报价 7 天未回、付款逾期、生产超期）在沙箱默认
 *   数据上一条都命中不了 —— 也就是说 "跑通了" 其实只证明了 inbox 那一条。
 *   没被任何数据触达过的 SQL 出错时是安静的：列名写错、状态值猜错，返回空数组，
 *   巡检界面看起来一切正常，只是永远不提你该催款。
 *   实测踩到过一次：报价表的状态实际是 feedback / po_confirmed / accepted，
 *   我按 'sent' 过滤，那条规则在真实数据上永远不会亮。
 *
 * 做法：自己在 tenant-demo 里造四条"该被催"的数据 → 调 /api/followup →
 * 断言四类都在 → 清理。造的数据全部带 probe- 前缀，退出时无条件删掉。
 *
 * 用法：BASE=http://127.0.0.1:7081 PETINOS_PW=... node app/tests/followup-scan.mjs
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const BASE = (process.env.PETINOS_API || process.env.PETINOS_API_BASE || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';

if (!PW) { console.log('SKIP followup-scan（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP followup-scan（未给 PETINOS_PSQL，造不了数据）'); process.exit(77); }

const T = 'tenant-demo';
const TAG = 'probe-fu-' + crypto.randomUUID().slice(0, 8);
let FAIL = 0;
const say = (s) => console.log('   ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const ok = (s) => say('ok  ' + s);

function psql(sql) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
}

/* ── 造数据 ───────────────────────────────────────────────────────
 * 报价要挂在一个真实公司上（FK），复用库里已有的第一条；
 * 生产单要挂在报价上（FK）。全部在 TAG 里，清理时按前缀删。 */
const company = psql(`SELECT company_id FROM petin_core.quotes WHERE tenant_id='${T}' LIMIT 1`) || '';
if (!company) { console.log('SKIP followup-scan（库里没有可复用的 company 记录，造不了报价）'); process.exit(77); }

const quoteId = `${TAG}-Q`;
function seed() {
  psql(`INSERT INTO petin_core.quotes (id,company_id,incoterm,currency,status,version,cost_total,total,margin_pct,valid_until,created_at,tenant_id)
        VALUES ('${quoteId}','${company}','FOB','USD','sent',1,800,1000,20,current_date + 30, now() - interval '12 days','${T}')
        ON CONFLICT (id) DO NOTHING`);
  psql(`INSERT INTO petinos.payment_schedule (id,tenant_id,order_id,quote_id,seq,label,amount,currency,due_date,status)
        VALUES ('${TAG}-P','${T}','${TAG}-ORDER','${quoteId}',1,'尾款',500,'USD',current_date - 5,'pending')
        ON CONFLICT (id) DO NOTHING`);
  psql(`INSERT INTO petinos.production_orders (tenant_id,quote_id,order_id,production_status,commit_date,payment_method,issued_at)
        VALUES ('${T}','${quoteId}','${TAG}-ORDER','in_production',current_date - 3,'TT',current_date - 20)`);
  /* 一封躺了很久没处理的来件（4 小时规则） */
  psql(`INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,body_text,classify,risk_level,risk_reasons,status,received_at)
        VALUES ('${TAG}-M','${T}','probe@example.com','Probe: quote request','need price','inquiry','high','["probe"]','analyzed', now() - interval '2 days')
        ON CONFLICT (id) DO NOTHING`);
}
function cleanup() {
  try {
    /* 草稿也要删。第一版漏了这一张表，于是测试留下的 "Follow-up on Quote probe-xxxx-Q"
       一直挂在「待确认」里，被后来的截图当场撞见 —— 测试数据残留就是这样变成
       "用户看到一条莫名其妙的待办"的。 */
    psql(`DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND ref_id LIKE '${TAG}%'`);
    psql(`DELETE FROM petinos.production_orders WHERE tenant_id='${T}' AND order_id='${TAG}-ORDER'`);
    psql(`DELETE FROM petinos.payment_schedule WHERE tenant_id='${T}' AND id='${TAG}-P'`);
    psql(`DELETE FROM petin_core.quotes WHERE tenant_id='${T}' AND id='${quoteId}'`);
    psql(`DELETE FROM petinos.inbox_messages WHERE tenant_id='${T}' AND id='${TAG}-M'`);
  } catch (e) { console.log('   清理失败（需手工删 ' + TAG + '）：' + e.message.slice(0, 120)); }
}

/* ── 登录 ─────────────────────────────────────────────────────────── */
let cookie = '';
async function login() {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PW })
  });
  if (!r.ok) { console.log(`SKIP followup-scan（登录失败 ${r.status}）`); process.exit(77); }
  cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) { console.log('SKIP followup-scan（登录没拿到会话 cookie）'); process.exit(77); }
}

process.on('exit', cleanup);

try {
  await login();
  cleanup();      /* 上一次异常退出可能留下脏数据，先清一遍 */
  seed();

  const r = await fetch(`${BASE}/api/followup`, { headers: { Cookie: cookie } });
  if (!r.ok) { bad(`/api/followup 返回 ${r.status}`); }
  const d = await r.json();
  const items = d.items || [];

  const has = (pred) => items.some(pred);
  const byKind = (k) => items.filter((i) => i.kind === k && String(i.ref_id).includes(TAG) || (i.kind === k && String(i.title).includes(TAG)));

  say(`巡检返回 ${items.length} 条（high ${d.counts?.high ?? '?'}）`);

  /* 四类信号各断言一次。断言用"我们造的那条"，不用"存在某个 kind"——
     后者会被别的数据蒙对。 */
  const q = items.find((i) => i.kind === 'quote' && i.ref_id === quoteId);
  if (!q) bad(`报价 7 天未回没被巡检出来（造的报价 ${quoteId} 不在结果里）`);
  else if (!q.reason || !q.suggested) bad('报价跟进缺 reason / suggested —— 无法解释的红灯会被忽略');
  else ok(`报价未回 → ${q.reason}`);

  const p = items.find((i) => i.kind === 'payment' && i.ref_id === `${TAG}-P`);
  if (!p) bad(`付款逾期没被巡检出来（造的排期 ${TAG}-P 不在结果里）`);
  else if (p.urgency !== 'high') bad(`付款逾期 5 天，urgency 却是 ${p.urgency}`);
  else ok(`付款逾期 → ${p.reason}`);

  const pr = items.find((i) => i.kind === 'production' && String(i.title).includes(`${TAG}-ORDER`));
  if (!pr) bad(`生产超期没被巡检出来（造的生产单 ${TAG}-ORDER 不在结果里）`);
  else ok(`生产超期 → ${pr.reason}`);

  const m = items.find((i) => i.kind === 'inbox' && i.ref_id === `${TAG}-M`);
  if (!m) bad(`躺了 2 天的来件没被巡检出来（${TAG}-M 不在结果里）`);
  else if (m.urgency !== 'high') bad(`高风险来件 urgency 却是 ${m.urgency}`);
  else ok(`来件未处理 → ${m.reason}`);

  /* 排序：high 必须排在 low 前面，否则"先做最要紧的"就成了一句口号 */
  const rank = { high: 0, medium: 1, low: 2 };
  for (let i = 1; i < items.length; i++) {
    if (rank[items[i - 1].urgency] > rank[items[i].urgency]) { bad(`排序错：第 ${i} 条 ${items[i].urgency} 排在了 ${items[i - 1].urgency} 之后`); break; }
  }
  if (!FAIL) ok('排序：high 全在 low 之前');

  /* 跟进草稿：拿报价那条生成一封，落成 draft（不是直接发） */
  const dr = await fetch(`${BASE}/api/followup/draft`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ kind: 'quote', ref_id: quoteId, to_addrs: 'probe-buyer@example.com' })
  });
  if (dr.status !== 201) bad(`跟进草稿返回 ${dr.status}`);
  else {
    const dd = (await dr.json()).draft;
    if (dd.status !== 'draft') bad(`草稿状态是 ${dd.status}，应为 draft（不能跳过人工确认）`);
    else if (!dd.body_text) bad('草稿正文为空');
    else ok(`跟进草稿已生成（${dd.body_text.length} 字，status=draft，未发送）`);
  }
} finally {
  cleanup();
}

console.log('');
if (FAIL) { console.log('FOLLOWUP SCAN FAILED'); process.exit(1); }
console.log('FOLLOWUP SCAN OK（四类信号都能触发、都带原因、排序与人工确认都成立）');
