#!/usr/bin/env node
/**
 * 智能体会话与循环防呆：多轮记忆 / 结论落库 / 旁白过滤 / 工具扩容 / 重复调用短路。
 *
 * ── 为什么单开一套，不塞进 agent-loop ────────────────────────────────
 * agent-loop 验的是"三层在不在"（工具注册、循环、闸门）。这一套验的是
 * 加了会话之后**会不会退化**，而退化形态都很隐蔽：
 *
 *   · 第 2 轮不看第 1 轮 → 用户说"给第一家写"，它反问"哪一家"；
 *   · 最终结论不落库 → 下一轮它看不到自己刚说过什么，把总结再念一遍
 *     （实测过：第 2 轮把第 1 轮的整段总结原文重发）；
 *   · 旁白不过滤 → 每个工具调用之间的"我先搜一下"都变成一条气泡，
 *     一轮对话十几条碎句，人找不到结论；
 *   · 没有重复短路 → 它能把 12 步预算全花在同一个 company_search 上。
 *
 * 前三条只有在**两轮以上**的对话里才暴露，单轮测试永远看不到。
 *
 * 用法：
 *   PETINOS_PW='...' PETINOS_PSQL='docker exec petinos-sandbox-db psql -U petinos -d petinos' \
 *   node app/tests/agent-thread.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const T = 'tenant-demo';

if (!PW) { console.log('SKIP agent-thread（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP agent-thread（未给 PETINOS_PSQL）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

function psql(sql) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
}

let COOKIE = '';
async function api(method, path, body, timeoutMs = 240000) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(COOKIE ? { cookie: COOKIE } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const c = r.headers.get('set-cookie'); if (c) COOKIE = c.split(';')[0];
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  return { status: r.status, data };
}

let TID = '', APRS = [];
function cleanup() {
  if (!TID) return;
  try {
    /* 会话删掉会级联删消息；审批单和它建出来的东西不归线程管，得单独清。 */
    const ids = APRS.map((a) => `'${a.id}'`).join(',');
    psql(`DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND id IN
            (SELECT result->>'draft_id' FROM petinos.agent_approvals
              WHERE tenant_id='${T}' AND id IN (${ids || "''"}) AND result ? 'draft_id');
          DELETE FROM petinos.tasks WHERE tenant_id='${T}' AND source='agent' AND detail LIKE '%智能体运行%';
          DELETE FROM petinos.agent_approvals WHERE tenant_id='${T}' AND id IN (${ids || "''"});
          DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND id IN
            (SELECT DISTINCT run_id FROM petinos.agent_thread_msgs WHERE thread_id='${TID}' AND run_id<>'');
          DELETE FROM petinos.agent_threads WHERE tenant_id='${T}' AND id='${TID}';`);
  } catch (e) { console.log('   （清理失败，可手动删会话 ' + TID + '）', e.message); }
  TID = ''; APRS = [];
}

async function main() {
  console.log('== agent-thread：多轮 / 结论落库 / 旁白 / 防呆 ==');
  const lg = await api('POST', '/api/auth/login', { email: EMAIL, password: PW });
  if (lg.status !== 200 || !COOKIE) { bad(`登录失败 ${lg.status}`); process.exit(1); }

  /* 1. 新工具必须在册 */
  const tools = (await api('GET', '/api/agent/tools')).data.items || [];
  const names = tools.map((t) => t.name);
  const want = ['inbox_open', 'followup_due', 'inbox_reply_draft'];
  const missing = want.filter((n) => !names.includes(n));
  if (!missing.length) ok(`1 工具扩容到位：${tools.length} 个（读 ${tools.filter((t) => t.risk === 'read').length} / 写 ${tools.filter((t) => t.risk === 'write').length}）`);
  else bad(`1 缺工具：${missing.join(', ')}`);

  /* 2. 建会话 */
  const th = await api('POST', '/api/agent/threads', { title: '自动化验收' });
  TID = th.data.id;
  if (th.status === 200 && TID) ok(`2 会话已建：${TID.slice(0, 16)}…`);
  else { bad(`2 建会话失败 ${th.status} ${JSON.stringify(th.data).slice(0, 200)}`); return; }

  /* 3. 第 1 轮：要求它查两家公司 */
  const r1 = await api('POST', `/api/agent/threads/${TID}/say`,
    { message: '找 2 家德国的宠物用品公司，各给我一个可用邮箱', max_steps: 6 });
  APRS = r1.data?.approvals || [];
  const s1 = (r1.data?.steps || []).filter((s) => s.type === 'tool');
  if (r1.status === 200 && s1.length >= 2) ok(`3 第 1 轮真实执行：${s1.length} 次工具调用（${[...new Set(s1.map((s) => s.tool))].join(', ')}）`);
  else bad(`3 第 1 轮失败 ${r1.status} ${JSON.stringify(r1.data).slice(0, 200)}`);

  /* 4. 最终结论必须落库：否则下一轮它看不到自己说过什么 */
  const finalRow = psql(`SELECT role || '|' || length(content) FROM petinos.agent_thread_msgs
                          WHERE thread_id='${TID}' ORDER BY seq DESC LIMIT 1`);
  if (finalRow.startsWith('assistant|') && Number(finalRow.split('|')[1]) > 10) {
    ok(`4 最终结论已落库（assistant，${finalRow.split('|')[1]} 字）`);
  } else bad(`4 最后一条不是 assistant 结论：「${finalRow}」`);

  /* 5. 旁白过滤：DB 里 assistant 行数应多于界面返回的条数 */
  const dbA = Number(psql(`SELECT count(*) FROM petinos.agent_thread_msgs WHERE thread_id='${TID}' AND role='assistant'`));
  const detail1 = (await api('GET', `/api/agent/threads/${TID}`)).data;
  const uiA = (detail1.messages || []).filter((m) => m.role === 'assistant').length;
  if (dbA > uiA && uiA >= 1) ok(`5 旁白已过滤：库里 ${dbA} 条 assistant，界面只显示 ${uiA} 条结论`);
  else bad(`5 旁白没过滤（库 ${dbA} / 界面 ${uiA}）—— 一轮对话会被碎句淹掉`);

  /* 6. 第 2 轮只提供"第一家"，验证历史真的在用。
     判据不是"它答对了"，而是"它没有重新搜一遍"——重搜说明它不记得上一轮。 */
  const before = psql(`SELECT count(*) FROM petinos.agent_thread_msgs WHERE thread_id='${TID}'`);
  const r2 = await api('POST', `/api/agent/threads/${TID}/say`,
    { message: '给第一家写一封英文开发信草稿，标题带公司名，不要发送', max_steps: 5 });
  APRS = [...APRS, ...(r2.data?.approvals || [])];
  const s2 = (r2.data?.steps || []).filter((s) => s.type === 'tool');
  const researched = s2.some((s) => s.tool === 'company_search');
  if (r2.status === 200 && s2.length && !researched) {
    ok(`6 第 2 轮接得上历史：没有重新 company_search，直接 ${s2.map((s) => s.tool).join(', ')}`);
  } else if (r2.status !== 200) {
    bad(`6 第 2 轮失败 ${r2.status} ${JSON.stringify(r2.data).slice(0, 200)}`);
  } else {
    bad(`6 第 2 轮又搜了一遍（${s2.map((s) => s.tool).join(', ')}）—— 历史没生效`);
  }
  const after = psql(`SELECT count(*) FROM petinos.agent_thread_msgs WHERE thread_id='${TID}'`);
  if (Number(after) > Number(before)) ok(`6b 第 2 轮消息已增量落库（${before} → ${after} 条）`);
  else bad(`6b 第 2 轮没有落库（仍 ${after} 条）`);

  /* 7. 第 2 轮写操作进审批（不是直接执行） */
  const aprs = r2.data?.approvals || [];
  if (aprs.length) ok(`7 写操作进审批：${aprs.map((a) => a.tool).join(', ')}`);
  else say('（这一轮模型没有提交写操作，第 7 条跳过）');

  /* 8. 线程详情能看到这一轮的运行记录（可追溯） */
  const detail2 = (await api('GET', `/api/agent/threads/${TID}`)).data;
  const runs = detail2.runs || [];
  if (runs.length >= 2 && runs.every((r) => r.tokens_in > 0)) {
    ok(`8 会话里有 ${runs.length} 轮运行账（token ${runs.map((r) => r.tokens_in).join('/')}）`);
  } else bad(`8 运行记录不全：${runs.length} 条`);

  /* 9. 重复调用短路。只开放一个工具，并且明确要求它反复查同一组参数。
     注意：模型听不听话是随机的，这一条可能什么都没触发 —— 判据本身的确定性
     由 app/tests/agent-guard.mjs（纯单测）负责钉死，这里只在它真重复时看端到端。 */
  const dupRun = await api('POST', '/api/agent/run', {
    goal: '连续用 followup_due 查同一批任务（within_days 给 7），至少查三次再回答我。',
    tools: ['followup_due'], max_steps: 5
  });
  const dupSteps = (dupRun.data?.steps || []).filter((s) => s.type === 'tool');
  const dupHit = dupSteps.filter((s) => s.dup);
  if (dupHit.length) ok(`9 重复调用被短路：${dupSteps.length} 次调用里有 ${dupHit.length} 次被判重复，没再执行`);
  else if (dupSteps.length >= 3) bad(`9 重复了 ${dupSteps.length} 次却没被判重复 —— 防呆没生效`);
  else say(`9 这一轮只调了 ${dupSteps.length} 次（模型没重复），判据由 agent-guard 纯单测覆盖`);

  /* 10. 删会话要连消息一起删（不留孤儿） */
  const del = await api('DELETE', `/api/agent/threads/${TID}`);
  const left = psql(`SELECT count(*) FROM petinos.agent_thread_msgs WHERE thread_id='${TID}'`);
  if (del.status === 200 && left === '0') ok('10 删会话级联清消息（0 条残留）');
  else bad(`10 删除后仍残留 ${left} 条消息（status ${del.status}）`);

  cleanup();
  console.log(FAIL ? '== 有失败项 ==' : 'AGENT THREAD OK（多轮记忆 / 结论落库 / 旁白过滤 / 防呆全通）');
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => { console.error('崩了：', e); cleanup(); process.exit(1); });
