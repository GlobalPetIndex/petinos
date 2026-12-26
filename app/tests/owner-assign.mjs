/**
 * 客户归属转移（T1）与商机改派（T2）的验收。
 *
 * 这两件事是同一个业务动作落在两种对象上：把一条线交给另一个人。
 * 分开验，因为它们的失败方式不一样 ——
 *   客户：后端字段一直存在但没人读，转了等于没转；
 *   商机：后端本来就能改，但只写一条笼统的 "updated"，事后看不出从谁到谁。
 *
 * 判据里刻意包含"负向"：
 *   · 转给不存在/别租户的人必须 400（不能静默留空，否则界面上像转成功了）；
 *   · 空操作（给同一个负责人）不得产生任何事件（否则时间线全是噪音）；
 *   · 笼统 updated 事件里不得再出现 owner_id（信息量为零，且会让人以为改过别的）。
 */
import { execFileSync } from 'node:child_process';

const BASE = process.env.PETINOS_API || 'http://127.0.0.1:7081';
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const TAG = `own-assign-${Date.now()}`;

let COOKIE = '';
async function login() {
  if (!PW) return false;
  const r = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PW }),
  });
  const jar = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  COOKIE = jar.map(c => c.split(';')[0]).join('; ');
  return r.status === 200;
}
async function call(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (COOKIE) headers.Cookie = COOKIE;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null;
  try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
}

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

if (!(await login())) {
  console.log('SKIP owner-assign（需要 PETINOS_PW 登录才能测归属转移）');
  process.exit(77);
}

/* 成员名单从企业详情里拿（后端已经给了 members），不写死 id —— 写死会在
   换租户/换环境时变成假绿。 */
const MEMBERS = (await call('GET', '/api/accounts?limit=1')).body.members || [];
const byRole = (role) => MEMBERS.find(m => m.role === role);
const A = byRole('sales') || MEMBERS[0];
const B = MEMBERS.find(m => m.id !== A?.id);
if (!A || !B) {
  console.log(`SKIP owner-assign（成员不足 2 人，实际 ${MEMBERS.length}）`);
  process.exit(77);
}

const created = [];
/* 客户/商机都没有 DELETE 端点（业务上不该硬删），所以清理只能直连库。
   沙箱库不可达时不硬报错，把 id 打出来 —— 留下垃圾数据但要让人看得见。 */
function cleanup() {
  if (!created.length) return;
  const ids = created.map(x => `'${x}'`).join(',');
  const sql = `DELETE FROM petinos.events WHERE aggregate_id IN (${ids}); `
    + `DELETE FROM petinos.opportunities WHERE id IN (${ids}); `
    + `DELETE FROM petinos.accounts WHERE id IN (${ids}); `;
  try {
    execFileSync('docker', ['exec', '-i', 'petinos-sandbox-db', 'psql', '-U', 'petinos', '-d', 'petinos', '-qtAX', '-c', sql], { encoding: 'utf8' });
  } catch (e) {
    console.log(`     清理失败，请手工删除：${created.join(', ')}`);
  }
}
process.on('exit', cleanup);

/* ───────────────────────── T1：客户归属 ───────────────────────── */
console.log('— T1 客户归属 —');
const acc = await call('POST', '/api/accounts', { name: `${TAG}-客户`, kind: 'customer', owner_user_id: A.id });
check('新建客户可带负责人（201）', () => {
  if (acc.status !== 201) throw new Error(`HTTP ${acc.status} ${JSON.stringify(acc.body).slice(0, 120)}`);
  if (acc.body.owner_user_id !== A.id) throw new Error(`owner_user_id=${acc.body.owner_user_id}`);
});
const ACC = acc.body.id;
if (ACC) created.push(ACC);

const bad = await call('POST', '/api/accounts', { name: `${TAG}-坏负责人`, kind: 'customer', owner_user_id: 'user-nope-xyz' });
check('负责人不在本租户 → 400（不能静默留空）', () => {
  if (bad.status !== 400) throw new Error(`HTTP ${bad.status}，期望 400`);
  if (!String(bad.body.error || '').includes('负责人')) throw new Error(`错误文案不对：${bad.body.error}`);
});

const asg = await call('PUT', `/api/accounts/${encodeURIComponent(ACC)}`, { owner_user_id: B.id });
check(`转移给 ${B.name} 成功且落库`, () => {
  if (asg.status !== 200) throw new Error(`HTTP ${asg.status} ${JSON.stringify(asg.body).slice(0, 120)}`);
  if (asg.body.owner_user_id !== B.id) throw new Error(`owner_user_id=${asg.body.owner_user_id}`);
});

const detail = await call('GET', `/api/accounts/${encodeURIComponent(ACC)}`);
check('客户详情带回 owner 对象与成员名单', () => {
  const d = detail.body;
  if (!d.owner || d.owner.id !== B.id) throw new Error(`owner=${JSON.stringify(d.owner)}`);
  if (!Array.isArray(d.members) || d.members.length < 2) throw new Error('members 缺失');
});

check('转移留下 account.owner_changed 事件（带 from/to 名字）', () => {
  const ev = (detail.body.events || []).find(e => e.type === 'account.owner_changed');
  if (!ev) throw new Error(`时间线没有转移事件：${(detail.body.events || []).map(e => e.type).join(',')}`);
  const p = ev.payload || {};
  if (p.from_user_id !== A.id || p.to_user_id !== B.id) throw new Error(`payload 不对：${JSON.stringify(p)}`);
  if (!p.from_name || !p.to_name) throw new Error(`缺名字，事后看不出从谁到谁：${JSON.stringify(p)}`);
});

const cleared = await call('PUT', `/api/accounts/${encodeURIComponent(ACC)}`, { owner_user_id: '' });
check('可以收回为未指派（空字符串 → null）', () => {
  if (cleared.status !== 200) throw new Error(`HTTP ${cleared.status}`);
  if (cleared.body.owner_user_id !== null) throw new Error(`owner_user_id=${JSON.stringify(cleared.body.owner_user_id)}`);
});

const filtered = await call('GET', '/api/accounts?limit=50&owner=__none__');
check('按「未指派」筛选能把刚收回的客户筛出来', () => {
  const items = filtered.body.items || [];
  if (!items.some(x => x.id === ACC)) throw new Error(`未指派筛选里没有它（共 ${items.length} 条）`);
  if (items.some(x => x.owner_user_id)) throw new Error('未指派筛选里混进了有负责人的客户');
});

/* ───────────────────────── T2：商机改派 ───────────────────────── */
console.log('— T2 商机改派 —');
const opp = await call('POST', '/api/pipeline', {
  account_name: `${TAG}-商机`, country: 'United States', country_code: 'US',
  amount: 1000, currency: 'USD', stage: 'discovery', owner_id: A.id, force: true,
});
const OPP = opp.body.opportunity?.id;
check('新建商机可带负责人', () => {
  if (opp.status !== 201) throw new Error(`HTTP ${opp.status} ${JSON.stringify(opp.body).slice(0, 120)}`);
  if (opp.body.opportunity.owner_id !== A.id) throw new Error(`owner_id=${opp.body.opportunity.owner_id}`);
  if (!Array.isArray(opp.body.members) || !opp.body.members.length) throw new Error('详情没带成员名单，界面没法做改派下拉');
});
if (OPP) created.push(OPP);

/* 先改一次金额，确认"没动负责人时笼统事件照常写" —— 否则下一步的"空操作无事件"
   可能只是因为这个接口根本不写事件。 */
const upd = await call('PATCH', `/api/pipeline/${encodeURIComponent(OPP)}`, { amount: 1234 });
check('改金额仍然写 opportunity.updated', () => {
  if (upd.status !== 200) throw new Error(`HTTP ${upd.status}`);
  const ev = (upd.body.events || []).find(e => e.type === 'opportunity.updated');
  if (!ev) throw new Error(`没有 updated 事件：${(upd.body.events || []).map(e => e.type).join(',')}`);
  if (!(ev.payload.fields || []).includes('amount')) throw new Error(`payload.fields=${JSON.stringify(ev.payload)}`);
});

const noop = await call('PATCH', `/api/pipeline/${encodeURIComponent(OPP)}`, { owner_id: A.id });
check('空操作改派（负责人没变）不产生任何事件', () => {
  if (noop.status !== 200) throw new Error(`HTTP ${noop.status}`);
  const evs = (noop.body.events || []).map(e => e.type);
  if (evs.filter(t => t === 'opportunity.owner_changed').length) throw new Error(`凭空多了 owner_changed：${evs.join(',')}`);
  const updEv = (noop.body.events || []).find(e => e.type === 'opportunity.updated');
  if (updEv && (updEv.payload.fields || []).includes('owner_id')) {
    throw new Error('笼统 updated 事件里出现了 owner_id（信息量为零）');
  }
});

const moved = await call('PATCH', `/api/pipeline/${encodeURIComponent(OPP)}`, { owner_id: B.id });
check('改派后负责人变了，并单独记 owner_changed', () => {
  if (moved.status !== 200) throw new Error(`HTTP ${moved.status}`);
  if (moved.body.opportunity.owner_id !== B.id) throw new Error(`owner_id=${moved.body.opportunity.owner_id}`);
  const ev = (moved.body.events || []).find(e => e.type === 'opportunity.owner_changed');
  if (!ev) throw new Error(`没有 owner_changed：${(moved.body.events || []).map(e => e.type).join(',')}`);
  const p = ev.payload || {};
  if (p.from_user_id !== A.id || p.to_user_id !== B.id) throw new Error(`payload 不对：${JSON.stringify(p)}`);
  if (!p.from_name || !p.to_name) throw new Error(`缺名字：${JSON.stringify(p)}`);
});

const badOwner = await call('PATCH', `/api/pipeline/${encodeURIComponent(OPP)}`, { owner_id: 'user-nope-xyz' });
check('改派给不存在的人 → 400（不能静默丢成未指派）', () => {
  if (badOwner.status !== 400) throw new Error(`HTTP ${badOwner.status}，期望 400`);
});

const revoke = await call('PATCH', `/api/pipeline/${encodeURIComponent(OPP)}`, { owner_id: '' });
check('可以收回为未指派，且同样留痕', () => {
  if (revoke.status !== 200) throw new Error(`HTTP ${revoke.status}`);
  if (revoke.body.opportunity.owner_id !== null) throw new Error(`owner_id=${JSON.stringify(revoke.body.opportunity.owner_id)}`);
  const ev = (revoke.body.events || []).filter(e => e.type === 'opportunity.owner_changed')[0];
  if (!ev || ev.payload.to_user_id !== null) throw new Error(`收回事件不对：${JSON.stringify(ev?.payload)}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
