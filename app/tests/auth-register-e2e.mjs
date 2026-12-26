#!/usr/bin/env node
/**
 * 自助注册 + 本地免登录端到端验收。
 *
 * 覆盖：
 *   1. /api/auth/register 建独立租户 + 首管理员 + 会话
 *   2. 注册后 /me 的 RLS 上下文确实绑到新租户（不是 tenant-demo）
 *   3. 重复邮箱 409 / 弱口令 400
 *   4. 新账号走正常登录仍回到自己的租户
 *   5. /api/auth/local-bootstrap 只在本机放行，伪造 X-Real-IP 必须 403
 *
 * 前置：API 以 AUTH_ENFORCE=1 + PETINOS_LOCAL_MODE=1 启动，091/092 迁移已应用。
 * 用法：PETINOS_API=http://127.0.0.1:7081 PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
 *         node app/tests/auth-register-e2e.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const PSQL = process.env.PETINOS_PSQL || '';
let FAIL = 0;
const ok = (s) => console.log('   ok   ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, l) => (a === b ? ok(l) : bad(`${l}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

const psql = (sql) => {
  if (!PSQL) return '';
  /* 命令行里可能带 VAR=VALUE 前缀（如 PGPASSWORD=xxx）。execFileSync 不认
     这种 shell 语法，得剥出来当子进程环境变量传，否则 ENOENT。 */
  const parts = PSQL.split(/\s+/);
  const env = { ...process.env };
  let k = 0;
  while (k < parts.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(parts[k])) {
    const i = parts[k].indexOf('=');
    env[parts[k].slice(0, i)] = parts[k].slice(i + 1);
    k++;
  }
  try {
    return execFileSync(parts[k] || 'psql',
      [...parts.slice(k + 1), '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql],
      { encoding: 'utf8', env }).trim();
  } catch (e) { bad('psql 清理失败：' + e.message); return ''; }
};

async function call(method, path, body, cookie) {
  const r = await fetch(BASE + path, {
    method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({ raw: '' })), cookie: r.headers.get('set-cookie')?.split(';')[0] || '' };
}

const suffix = Date.now();
const email = `reg-${suffix}@petin-test.local`;
const weak = `weak-${suffix}@petin-test.local`;
let tid = '';

try {
  let r = await call('POST', '/api/auth/register', { email, name: '注册测试', company: 'Test Co', password: 'RegTest2026!' });
  eq(r.status, 201, '注册返回 201');
  eq(r.data.user.role, 'admin', '首用户为 admin');
  eq(r.data.tenant.name, 'Test Co', '租户名来自公司字段');
  tid = r.data.tenant.id || '';
  ok('新租户 ' + tid);
  if (!r.cookie.startsWith('petinos_session=')) bad('注册未签发会话 cookie');

  r = await call('GET', '/api/auth/me', undefined, r.cookie);
  eq(r.status, 200, '注册后 /me 可用');
  eq(r.data.tenant.id, tid, '/me 租户一致');
  eq(r.data.tenant_ctx, tid, 'RLS 上下文已绑定');

  r = await call('POST', '/api/auth/register', { email, name: '重复', password: 'RegTest2026!' });
  eq(r.status, 409, '重复邮箱 409');

  r = await call('POST', '/api/auth/register', { email: weak, password: '123' });
  eq(r.status, 400, '弱口令 400');

  r = await call('POST', '/api/auth/login', { email, password: 'RegTest2026!' });
  eq(r.status, 200, '新账号可登录');
  eq(r.data.tenant.id, tid, '登录回到同一租户');

  r = await call('POST', '/api/auth/local-bootstrap', {});
  eq(r.status, 200, '本机 bootstrap 200');
  if (r.cookie.startsWith('petinos_session=')) ok('bootstrap 签发 cookie'); else bad('bootstrap 未签发 cookie');

  const r2 = await fetch(BASE + '/api/auth/local-bootstrap', { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '8.8.8.8' }, body: '{}' });
  eq(r2.status, 403, '伪造来源 IP 被 403');
} finally {
  /* 幂等清理：按邮箱删租户，级联掉 users/sessions/events。
     不按 ID 硬删——上次跑挂在中途留下半截租户时，ID 只清理到一个。 */
  if (PSQL) {
    psql(`DELETE FROM petinos.tenants WHERE id IN (SELECT tenant_id FROM petinos.users WHERE email LIKE 'reg-%@petin-test.local' OR email LIKE 'weak-%@petin-test.local')`);
    ok('测试租户已清理');
  }
}
process.exit(FAIL);
