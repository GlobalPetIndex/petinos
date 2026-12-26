#!/usr/bin/env node
/* RLS 跨租户串味测试（P0-3 的第三条腿）
 *
 * 为什么非要单独测这一条：
 *   rls.sh 第 5 项只证明「这个请求的连接上设了租户」。它证明不了
 *   「下一个请求不会继承上一个请求的租户」。
 *
 * 而应用侧用的是 `AsyncLocalStorage.enterWith()` —— 它的语义是「把 store 写到
 * 当前执行上下文，此后从这段代码派生的异步操作都看得见」。麻烦在于：
 *   1. node:http 在同一 socket 上跑 keep-alive，第二个请求的监听器是从
 *      socket 的 'data' 事件派生的；如果第一个请求的 enterWith 落到了
 *      socket 自己的执行上下文上，第二个请求一起手就已经带着第一个租户的
 *      client 了 —— 这时 `pool.query` 会走去上一个租户的连接。
 *   2. 症状是「查得到别人的数据」而不是报错。没有测试就会一路绿到线上。
 *
 * 所以这里用 maxSockets:1 的 keep-alive agent 把两个租户的请求**强行钉在
 * 同一条 TCP 连接上**交替发，逐条核对 /api/auth/me 的 tenant_ctx。
 *
 * 用法：
 *   BASE=http://127.0.0.1:7081 \
 *   A_EMAIL=acme@example.com A_PW='...' B_EMAIL=admin@example.com B_PW='...' \
 *   node app/tests/rls-keepalive.mjs
 */
import http from 'node:http';

const BASE = process.env.BASE || 'http://127.0.0.1:7081';
/* 两种给凭据的方式：口令（本地方便）或现成会话 cookie（生产用 —— 生产不该为了
   跑一个测试去改任何人的口令）。cookie 方式只读，不改任何账号状态。 */
const A = { email: process.env.A_EMAIL || '', pw: process.env.A_PW || '', cookie: process.env.A_COOKIE || '', tag: 'A' };
const B = { email: process.env.B_EMAIL || '', pw: process.env.B_PW || '', cookie: process.env.B_COOKIE || '', tag: 'B' };
const ROUNDS = Number(process.env.ROUNDS || 6);

for (const w of [A, B]) {
  if (w.cookie) continue;
  if (!w.email || !w.pw) {
    console.error(`需要 ${w.tag}_COOKIE，或者 ${w.tag}_EMAIL + ${w.tag}_PW`);
    process.exit(2);
  }
}

const u = new URL(BASE);
/* maxSockets:1 = 同一时刻只许用一条连接；keepAlive:true = 用完不关。
   两者合起来就能保证后续请求落在同一条 TCP 上（除非服务端主动关）。 */
const agent = new http.Agent({ keepAlive: true, maxSockets: 1, maxFreeSockets: 1 });

const sockIds = new WeakMap();
let sockSeq = 0;
const sockId = (s) => {
  if (!s) return 'none';
  if (!sockIds.has(s)) sockIds.set(s, `tcp#${++sockSeq}`);
  return sockIds.get(s);
};

function req(method, path, { cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(payload); }
    if (cookie) headers['Cookie'] = cookie;
    const r = http.request({ host: u.hostname, port: u.port, path, method, agent, headers }, (res) => {
      const chunks = [];
      const sid = sockId(res.socket);
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8'), sock: sid, headers: res.headers }));
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function login(who) {
  if (who.cookie) return who.cookie;
  const r = await req('POST', '/api/auth/login', { body: { email: who.email, password: who.pw } });
  if (r.status !== 200) throw new Error(`${who.tag} 登录失败 HTTP ${r.status}: ${r.text.slice(0, 160)}`);
  const sc = r.headers['set-cookie'] || [];
  const cookie = sc.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`${who.tag} 登录成功但没拿到 cookie`);
  return cookie;
}

let fail = 0;
const bad = (m) => { fail = 1; console.log(`   FAIL ${m}`); };

const ca = await login(A);
const cb = await login(B);
/* 登录本身已经用过连接，这里把 A/B 的期望租户从 /api/auth/me 读出来，
   不写死 tenant id —— 写死的话换个环境就要改测试。 */
const meA = JSON.parse((await req('GET', '/api/auth/me', { cookie: ca })).text);
const meB = JSON.parse((await req('GET', '/api/auth/me', { cookie: cb })).text);
const tA = meA.tenant?.id, tB = meB.tenant?.id;
if (!tA || !tB) { console.error('拿不到租户 id：', meA, meB); process.exit(2); }
if (tA === tB) { console.error(`两个账号同租户（${tA}），测不出串味`); process.exit(2); }

console.log(`   A=${A.email || 'cookie'} → ${tA}`);
console.log(`   B=${B.email || 'cookie'} → ${tB}`);

const seen = new Set();
const plan = [];
for (let i = 0; i < ROUNDS; i++) { plan.push(A); plan.push(B); }

for (let i = 0; i < plan.length; i++) {
  const who = plan[i];
  const cookie = who.tag === 'A' ? ca : cb;
  const expect = who.tag === 'A' ? tA : tB;
  const r = await req('GET', '/api/auth/me', { cookie });
  seen.add(r.sock);
  if (r.status !== 200) { bad(`第 ${i + 1} 次(${who.tag}) HTTP ${r.status}`); continue; }
  const d = JSON.parse(r.text);
  const got = d.tenant_ctx;
  const gotTenant = d.tenant?.id;
  const okCtx = got === expect;
  const okTenant = gotTenant === expect;
  console.log(`   #${String(i + 1).padStart(2)} ${who.tag} ${r.sock} tenant_ctx=${JSON.stringify(got)} tenant=${gotTenant} ${okCtx && okTenant ? 'ok' : 'MISMATCH'}`);
  if (!okTenant) bad(`第 ${i + 1} 次(${who.tag}) 连返回的 tenant 都不是自己的：${gotTenant} 应为 ${expect}`);
  if (!okCtx) bad(`第 ${i + 1} 次(${who.tag}) tenant_ctx=${JSON.stringify(got)} 应为 ${expect} —— 上下文串了`);
}

console.log(`   用到的 TCP 连接：${[...seen].join(', ')}（理想是 1 条）`);
if (seen.size > 1) {
  /* 多条连接说明没复用到，那这个测试就没测到串味场景，只能降级为"没有明显串味"。 */
  console.log('   WARN 没有复用同一条连接，串味场景未被覆盖（不算失败，但证据变弱）');
}

agent.destroy();
if (fail) { console.log('RLS-KEEPALIVE FAILED'); process.exit(1); }
console.log('RLS-KEEPALIVE OK');
