#!/usr/bin/env node
/**
 * 智能体定时任务：到点自己跑一轮，但只产出"待审批"。
 *
 * ── 这条链最怕什么 ──────────────────────────────────────────────────
 * "自动"两个字最容易出的事故是：它在你没看见的时候把事做了。所以这套测试
 * 盯的不是"跑没跑通"，而是三件约束有没有被守住：
 *
 *   1. **没有 goal 不许建**。定时任务最坏的形态是"到点跑了，但没说做什么"——
 *      每天烧一次 token，产出零，而且没人会去看它；
 *   2. **产物必须是 pending**。跑完就有草稿/任务被真正创建出来，等于绕过了闸门；
 *   3. **同一天只跑一次**。调度器每 60 秒扫一遍，没有去重就是每 60 秒烧一次。
 *
 * 用法：
 *   PETINOS_PW='...' PETINOS_PSQL='docker exec petinos-sandbox-db psql -U petinos -d petinos' \
 *   node app/tests/agent-scheduled.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const T = 'tenant-demo';

if (!PW) { console.log('SKIP agent-scheduled（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP agent-scheduled（未给 PETINOS_PSQL）'); process.exit(77); }

let FAIL = 0;
const ok = (s) => console.log('   ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const say = (s) => console.log('   ' + s);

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

let JOB = '', THREAD = '';
function cleanup() {
  if (!JOB && !THREAD) return;
  try {
    psql(`DELETE FROM petinos.agent_approvals WHERE tenant_id='${T}' AND run_id IN
            (SELECT run_id FROM petinos.agent_thread_msgs WHERE thread_id='${THREAD}' AND run_id<>'');
          DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND id IN
            (SELECT run_id FROM petinos.agent_thread_msgs WHERE thread_id='${THREAD}' AND run_id<>'');
          DELETE FROM petinos.agent_threads WHERE tenant_id='${T}' AND id='${THREAD}';
          DELETE FROM petinos.automation_runs WHERE tenant_id='${T}' AND job_id='${JOB}';
          DELETE FROM petinos.automation_jobs WHERE tenant_id='${T}' AND id='${JOB}';`);
  } catch (e) { console.log('   （清理失败：job=' + JOB + ' thread=' + THREAD + '）', e.message); }
}

async function main() {
  console.log('== agent-scheduled：定时智能体 ==');
  const lg = await api('POST', '/api/auth/login', { email: EMAIL, password: PW });
  if (lg.status !== 200 || !COOKIE) { bad(`登录失败 ${lg.status}`); process.exit(1); }

  /* 1. 没有 goal 必须拒绝 —— 否则会变成一个每天空跑的定时器 */
  const noGoal = await api('POST', '/api/automation/jobs', {
    kind: 'agent_goal', name: '空目标探针', run_at: '09:00', params: {}
  });
  if (noGoal.status === 400) ok('1 没有 goal 建不出任务（400）');
  else bad(`1 没有 goal 竟然建成了 ${noGoal.status} ${JSON.stringify(noGoal.data).slice(0, 120)}`);

  /* 2. 正常创建：参数只留白名单三键 */
  const goal = '查一下今天有几条逾期未完成的跟进任务，把最紧急的一条告诉我。不要建任何东西。';
  const created = await api('POST', '/api/automation/jobs', {
    kind: 'agent_goal', name: '验收：定时智能体', run_at: '09:00',
    params: { goal, max_steps: 4, token_budget: 30000, 试图夹带: 'should-be-dropped' }
  });
  JOB = created.data?.id || '';
  const p = created.data?.params || {};
  if (created.status === 201 && JOB) ok(`2 任务已建：${JOB.slice(0, 14)}…`);
  else { bad(`2 建任务失败 ${created.status} ${JSON.stringify(created.data).slice(0, 200)}`); return; }
  const keys = Object.keys(p).sort().join(',');
  if (keys === 'goal,max_steps,token_budget') ok(`2b 参数白名单生效（只留 ${keys}）`);
  else bad(`2b 参数没被白名单过滤：${keys}`);

  /* 3. 手动跑一轮 */
  const run = await api('POST', `/api/automation/jobs/${JOB}/run`, {});
  const s = run.data?.summary || {};
  THREAD = s.thread_id || '';
  if (s.steps > 0 && s.tokens > 0) ok(`3 真的跑了一轮：${s.steps} 步 / token ${s.tokens} / 停止原因 ${s.stop_reason}`);
  else bad(`3 运行产出不对：${JSON.stringify(s).slice(0, 200)}`);

  /* 4. 过程留在会话里（能回看、能接着追问） */
  const th = THREAD ? psql(`SELECT title || '|' || turns FROM petinos.agent_threads WHERE tenant_id='${T}' AND id='${THREAD}'`) : '';
  if (th.startsWith('定时 ')) ok(`4 运行记录挂在会话里：${th.slice(0, 40)}`);
  else bad(`4 没建会话或标题不对：「${th}」`);

  /* 5. 产物只能是待审批，不能有东西被真的创建出来 */
  const pending = psql(`SELECT count(*) FROM petinos.agent_approvals
                         WHERE tenant_id='${T}' AND run_id IN
                           (SELECT run_id FROM petinos.agent_thread_msgs WHERE thread_id='${THREAD}' AND run_id<>'')
                           AND status <> 'pending'`);
  if (pending === '0') ok('5 跑完没有自动执行任何写操作（全是 pending 或没有）');
  else bad(`5 有 ${pending} 条写操作被自动执行了 —— 闸门被绕过`);

  /* 6. 同一天再跑一次必须跳过（调度器每 60 秒扫一遍，没去重就是每 60 秒烧一次 token） */
  const again = await api('POST', `/api/automation/jobs/${JOB}/run`, {});
  if (again.data?.skipped) ok(`6 同一天第二次运行被跳过：${String(again.data.reason || '').slice(0, 30)}`);
  else bad(`6 同一天又跑了一次（未去重）：${JSON.stringify(again.data).slice(0, 160)}`);

  /* 7. 运行记录里能看到产出（summary 是 jsonb，不能直接 LIKE） */
  const rec = psql(`SELECT status || '|' || coalesce(summary->>'steps','-') || '|' || coalesce(summary->>'thread_id','-')
                      FROM petinos.automation_runs
                     WHERE tenant_id='${T}' AND job_id='${JOB}' ORDER BY started_at DESC LIMIT 1`);
  if (rec.startsWith('done|') && !rec.includes('|-|-')) ok(`7 automation_runs 记了产出：${rec.slice(0, 46)}`);
  else bad(`7 automation_runs 记录不对：「${rec}」`);

  cleanup();
  say('（已清理任务、会话、审批与运行记录）');
  console.log(FAIL ? '== 有失败项 ==' : 'AGENT SCHEDULED OK（定时跑 + 只进审批 + 一天一次）');
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => { console.error('崩了：', e); cleanup(); process.exit(1); });
