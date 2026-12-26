#!/usr/bin/env node
/**
 * 智能体三层端到端：工具注册 → 多步循环 → 写操作闸门。
 *
 * ── 为什么必须有这一套 ──────────────────────────────────────────────
 * 在加这三层之前，"智能体"实际只是**一次**模型调用：能写草稿，不能查库，
 * 也不能根据查到的结果决定下一步 —— 所有判断都在调用它之前由代码写死了。
 * 三层里任何一层单看都能通过单元测试，但合起来的失败形态很具体：
 *
 *   · 只注册工具不循环 → 模型说"我需要查一下企业库"，然后就没有然后了；
 *   · 循环了但不回填 tool_calls → 模型以为没调过，把同一件事再做一遍，
 *     一次运行里建出 3 封一模一样的草稿；
 *   · 有写工具但没有闸门 → 它会在你没看见的时候把草稿全建完、任务全建完。
 *
 * 所以这一套测的是"整条链真的跑起来"，而不是工具函数能不能返回数据。
 *
 * ── 覆盖的 9 条 ─────────────────────────────────────────────────────
 *  1. 工具注册表可查，读/写两类都在，参数 schema 是 JSON Schema
 *  2. 多步循环真的跑了 ≥2 步（单步＝没循环）
 *  3. 读工具被真的执行，结果回填给了模型（不是空转）
 *  4. 写工具**没有**直接执行：草稿表里此刻没有它建的记录
 *  5. 写工具落进了审批表，状态 pending，带人话摘要
 *  6. 审批通过后草稿才真正建出，状态 draft（不是 approved/sent）
 *  7. 批准人/时间落库，可追溯
 *  7b. **任务类写工具**批准后真的建出任务：source=agent、run_id 为空、detail 带运行痕迹
 *      （这条是补洞加的：原来只批草稿，任务的执行路径一次都没跑过，
 *       生产上点批准直接撞 tasks.run_id 外键 → 25P02 → 状态被回滚）
 *  8. 拒绝的申请不会执行（独立跑一轮，不拿已批准那条凑数）
 *  9. agent_runs 有这一次运行的账：步数、工具、token
 *
 * 用法：
 *   PETINOS_PW='...' PETINOS_PSQL='docker exec petinos-sandbox-db psql -U petinos -d petinos' \
 *   node app/tests/agent-loop.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const T = 'tenant-demo';

if (!PW) { console.log('SKIP agent-loop（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP agent-loop（未给 PETINOS_PSQL）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

function psql(sql) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
}

let COOKIE = '';
async function api(method, path, body, timeoutMs = 180000) {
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

async function main() {
  console.log('== agent-loop：工具 / 循环 / 闸门 ==');
  const lg = await api('POST', '/api/auth/login', { email: EMAIL, password: PW });
  if (lg.status !== 200 || !COOKIE) { bad(`登录失败 ${lg.status}`); process.exit(1); }
  ok('登录成功');

  /* 1. 工具注册表 */
  const tl = await api('GET', '/api/agent/tools');
  const tools = tl.data.items || [];
  const reads = tools.filter((t) => t.risk === 'read');
  const writes = tools.filter((t) => t.risk === 'write');
  if (tl.status === 200 && reads.length >= 4 && writes.length >= 2) {
    ok(`1 工具注册表：${tools.length} 个（读 ${reads.length} / 写 ${writes.length}）`);
  } else bad(`1 工具注册表不对：${tl.status} ${JSON.stringify(tl.data).slice(0, 200)}`);
  const hasSchema = tools.every((t) => t.parameters && t.parameters.type === 'object' && t.parameters.properties);
  if (hasSchema) ok('1b 每个工具都带 JSON Schema 参数');
  else bad('1b 有工具缺 parameters/properties');

  /* 跑一次真实的多步循环 */
  const goal = '在企业库里找 3 家德国的宠物用品相关公司，挑出有可用联系人邮箱的，' +
               '然后给第一家公司的第一个联系人起草一封英文开发信草稿（不要发送）。' +
               '另外帮我建一条任务，标题是「跟进德国新客户」，3 天后到期。';
  /* 前后对比，而不是"最近 5 分钟有没有"——后者会把上一轮崩溃残留的草稿
     算到这一轮头上（第一次写这条断言时就是这么误报的）。 */
  const draftsBefore = psql(`SELECT count(*) FROM petinos.email_drafts WHERE tenant_id='${T}' AND model='agent'`);
  say(`跑：${goal.slice(0, 40)}…`);
  const r = await api('POST', '/api/agent/run', { goal, max_steps: 7 });
  if (r.status !== 200) { bad(`运行失败 ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); process.exit(1); }
  const run = r.data;
  RUN_APRS = run.approvals || []; RUN_ID = run.run_id;   // 断言中途崩了也能清干净
  RUN_IDS = [run.run_id];
  const toolSteps = (run.steps || []).filter((s) => s.type === 'tool');
  say(`结论：${String(run.final || '').replace(/\s+/g, ' ').slice(0, 120)}`);
  say(`用掉 ${run.usage?.steps ?? 0} 步 / token ${run.usage?.tokens_in ?? 0}+${run.usage?.tokens_out ?? 0} / 待批 ${run.approvals?.length ?? 0}`);

  /* 2. 多步 */
  if (toolSteps.length >= 2) ok(`2 多步循环：${toolSteps.length} 次工具调用`);
  else bad(`2 只调用了 ${toolSteps.length} 次工具 —— 这说明模型没在循环里干活`);

  /* 3. 读工具真的执行了 */
  const readExecuted = toolSteps.filter((s) => s.risk === 'read' && s.ok);
  if (readExecuted.length >= 1) ok(`3 读工具真的执行：${readExecuted.map((s) => s.tool).join(', ')}`);
  else bad('3 没有任何一次读工具成功执行（模型可能在瞎猜）');

  const searchStep = toolSteps.find((s) => s.tool === 'company_search' && s.ok);
  if (searchStep) ok('3b company_search 命中并回填给模型');
  else bad('3b 没有 company_search 的成功记录');

  /* 4/5. 写工具没有直接执行，而是落进审批 */
  const aprs = run.approvals || [];
  const draftApr = aprs.find((a) => a.tool === 'outreach_draft');
  const taskApr = aprs.find((a) => a.tool === 'task_create');
  if (aprs.length >= 1) ok(`5 写操作进了审批：${aprs.map((a) => a.tool).join(', ')}`);
  else bad('5 写操作没有进审批表 —— 闸门失效');

  if (draftApr) {
    const draftsAfter = psql(`SELECT count(*) FROM petinos.email_drafts WHERE tenant_id='${T}' AND model='agent'`);
    if (draftsAfter === draftsBefore) ok(`4 审批通过前草稿数没变（${draftsBefore} → ${draftsAfter}）：没有先斩后奏`);
    else bad(`4 审批前草稿数从 ${draftsBefore} 变成 ${draftsAfter} —— 写操作被直接执行了`);

    const row = psql(`SELECT status || '|' || coalesce(summary,'') FROM petinos.agent_approvals
                       WHERE tenant_id='${T}' AND id='${draftApr.id}'`);
    if (row.startsWith('pending|') && row.length > 9) ok(`5b 审批单 pending 且带人话摘要：${row.slice(9, 50)}`);
    else bad(`5b 审批单状态/摘要不对：「${row}」`);
  } else {
    bad('5c 这一轮没有产出 outreach_draft 审批（目标里明确要求起草开发信）');
  }

  /* 6/7. 批准后执行 —— **每个写工具都要真的批一次**。
     这里原来只批了 outreach_draft，task_create 只走了"拒绝"分支，于是
     "批了之后真的建出任务"这条路径一次都没跑过：生产上点批准直接
     25P02（工具插库撞外键 → 事务 aborted → 记账那句被吃掉 → 状态回滚），
     而测试全绿。拒绝分支永远会过，因为它什么都不做。 */
  if (draftApr) {
    const ap = await api('POST', `/api/agent/approvals/${draftApr.id}/approve`, {});
    if (ap.status === 200 && ap.data.status === 'executed') ok('6 批准后执行成功（草稿）');
    else bad(`6 批准执行失败 ${ap.status} ${JSON.stringify(ap.data).slice(0, 200)}`);

    const draftId = ap.data?.result?.draft_id;
    if (draftId) {
      const d = psql(`SELECT status || '|' || to_addrs FROM petinos.email_drafts
                       WHERE tenant_id='${T}' AND id='${draftId}'`);
      if (d.startsWith('draft|') && d.includes('@')) ok(`6b 草稿已建、状态 draft（未发送）：${d.slice(6, 50)}`);
      else bad(`6b 草稿状态不对：「${d}」`);
    } else bad('6b 批准结果里没有 draft_id');

    const dec = psql(`SELECT status || '|' || decided_by || '|' || (decided_at IS NOT NULL)::text
                       FROM petinos.agent_approvals WHERE tenant_id='${T}' AND id='${draftApr.id}'`);
    if (dec.startsWith('executed|') && dec.includes(EMAIL.split('@')[0])) ok(`7 批准人可追溯：${dec}`);
    else bad(`7 批准人/时间没落库：「${dec}」`);
  }

  if (taskApr) {
    const ap = await api('POST', `/api/agent/approvals/${taskApr.id}/approve`, {});
    if (ap.status === 200 && ap.data.status === 'executed') ok('7b 任务审批执行成功');
    else bad(`7b 任务审批执行失败 ${ap.status} ${JSON.stringify(ap.data).slice(0, 300)}`);

    const taskId = ap.data?.result?.task_id;
    if (taskId) {
      /* run_id 必须是空：tasks.run_id 的外键指向 automation_runs，填 agent run id
         会直接撞 FK（这正是 7b 之前失败的根因）。可追溯性写在 detail 里。 */
      const t = psql(`SELECT source || '|' || coalesce(run_id,'(null)') || '|' ||
                             (detail LIKE '%智能体运行%')::text || '|' || title
                        FROM petinos.tasks WHERE tenant_id='${T}' AND id='${taskId}'`);
      if (t.startsWith('agent|(null)|true|')) ok(`7c 任务真的建出来了（source=agent / run_id 为空 / 带运行痕迹）：${t.slice(18, 70)}`);
      else bad(`7c 任务行不对：「${t}」`);
    } else bad('7c 批准结果里没有 task_id');

    const st = psql(`SELECT status FROM petinos.agent_approvals WHERE tenant_id='${T}' AND id='${taskApr.id}'`);
    if (st === 'executed') ok('7d 任务审批状态 executed（不是 failed）');
    else bad(`7d 任务审批状态是「${st}」`);
  } else {
    bad('7e 这一轮没有产出 task_create 审批（目标里明确要求建任务）');
  }

  /* 8. 拒绝不执行：单独跑一轮，只要一条任务审批，然后驳回。
     不能拿 7b 已批准的那条来测 —— 那条已经是 executed 了。 */
  const rjRun = await api('POST', '/api/agent/run',
    { goal: '帮我建一条任务，标题是「测试：驳回路径」，别的都不用做。', max_steps: 4 });
  const rjApr = (rjRun.data?.approvals || []).find((a) => a.tool === 'task_create');
  RUN_IDS.push(rjRun.data?.run_id);
  if (rjApr) {
    RUN_APRS = [...RUN_APRS, rjApr];   // 断言中途崩了也要能清掉
    const before = psql(`SELECT count(*) FROM petinos.tasks WHERE tenant_id='${T}' AND source='agent'`);
    const rj = await api('POST', `/api/agent/approvals/${rjApr.id}/reject`, {});
    const after = psql(`SELECT count(*) FROM petinos.tasks WHERE tenant_id='${T}' AND source='agent'`);
    if (rj.status === 200 && rj.data.status === 'rejected' && before === after) {
      ok(`8 拒绝后不执行（agent 任务数保持 ${after}）`);
    } else bad(`8 拒绝流程不对：${rj.status} 任务数 ${before}→${after}`);
    /* 重复处理要 409：同一张审批单不能被批两次 */
    const again = await api('POST', `/api/agent/approvals/${rjApr.id}/approve`, {});
    if (again.status === 409) ok('8b 已处理的审批单不能再处理（409）');
    else bad(`8b 重复处理返回 ${again.status}，应 409`);
  } else {
    bad('8c 第二轮没有产出 task_create 审批，拒绝路径无法验证');
  }

  /* 9. 记账 */
  const runs = psql(`SELECT count(*) FROM petinos.agent_runs
                      WHERE tenant_id='${T}' AND id='${run.run_id}'`);
  if (runs === '1') {
    /* output 是 text 列（存的 JSON 字符串），不能用 ->>；用正则抠 stop_reason。 */
    const detail = psql(`SELECT (tokens_in+tokens_out) || '|' || jsonb_array_length(to_jsonb(tool_calls)) || '|' ||
                                coalesce(substring(output from '"stop_reason":"([a-z_]+)"'), '')
                          FROM petinos.agent_runs WHERE tenant_id='${T}' AND id='${run.run_id}'`);
    ok(`9 agent_runs 有账：token|工具数|停止原因 = ${detail}`);
  } else bad('9 agent_runs 没记这一次运行');

  /* 清理：删掉这次跑出来的东西，别让沙箱堆垃圾 */
  RUN_APRS = aprs; RUN_ID = run.run_id;
  cleanupRun();

  console.log(FAIL ? '== 有失败项 ==' : 'AGENT LOOP OK（工具→循环→闸门→审批执行全通）');
  process.exit(FAIL ? 1 : 0);
}

/* 清理写成独立函数而不是接在最后一行：断言中途抛错（比如 psql 列类型不对）
 * 会直接跳出 main，接在末尾的清理就不会执行 —— 第一次跑就漏了一封草稿在库里，
 * 下一轮又把它算成"审批前就建好了"，变成假失败。 */
let RUN_APRS = [], RUN_ID = '', RUN_IDS = [];
function cleanupRun() {
  if (!RUN_ID && !RUN_APRS.length) return;
  const ids = RUN_APRS.map((a) => `'${a.id}'`).join(',');
  const runIds = RUN_IDS.filter(Boolean).map((r) => `'${r}'`).join(',');
  /* 任务不能按 run_id 删 —— 智能体建的任务 run_id 就是 NULL（外键指向
     automation_runs）。按审批结果里的 task_id 反查，再兜一层 detail 里的运行痕迹。 */
  try {
    psql(`DELETE FROM petinos.email_drafts WHERE tenant_id='${T}' AND id IN
            (SELECT result->>'draft_id' FROM petinos.agent_approvals
              WHERE tenant_id='${T}' AND id IN (${ids || "''"}) AND result ? 'draft_id');
          DELETE FROM petinos.tasks WHERE tenant_id='${T}' AND source='agent' AND (
              id IN (SELECT result->>'task_id' FROM petinos.agent_approvals
                      WHERE tenant_id='${T}' AND id IN (${ids || "''"}) AND result ? 'task_id')
              ${runIds ? `OR detail LIKE '%智能体运行%' AND (${runIds.split(',').map((r) => `detail LIKE '%'||${r}||'%'`).join(' OR ')})` : ''}
          );
          DELETE FROM petinos.agent_approvals WHERE tenant_id='${T}' AND id IN (${ids || "''"});
          DELETE FROM petinos.agent_runs WHERE tenant_id='${T}' AND id IN (${runIds || `'${RUN_ID}'`});`);
  } catch (e) { console.log('   （清理失败，可手动删 run_id=' + RUN_ID + '）', e.message); }
  RUN_APRS = []; RUN_ID = ''; RUN_IDS = [];
}

main().catch((e) => { console.error('崩了：', e); cleanupRun(); process.exit(1); });
