#!/usr/bin/env node
/* 给 rls-keepalive 造"第二个租户"的夹具。
 *
 * 为什么要它：跨租户串味这条用例一直 SKIP，因为它要求两个**不同租户**的账号，
 * 而沙箱里默认只有 tenant-demo。长期 SKIP 等于隔离体系里最安静的那条路径
 * 没有覆盖 —— 它出问题的表现不是报错，是"查得到别人的数据"。
 *
 * 幂等：租户与用户已存在就只更新口令，不新建。可以反复跑。
 * 只写沙箱库：连的是 sandbox/.env 里的 POSTGRES_*，口令固定为测试口令，
 * **绝不要在生产库上跑**（生产已有真实第二租户 tenant-acme，用 cookie 方式测）。
 *
 * 用法：
 *   node app/tests/fixtures/rls-second-tenant.mjs           # 造好并打印凭据
 *   eval "$(node app/tests/fixtures/rls-second-tenant.mjs)" # 直接导出给套件用
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV = path.resolve(HERE, '..', '..', '..', 'sandbox', '.env');

/* 与 server.mjs 的 hashPassword 同格式：scrypt$<salt>$<hex64>。
   不 import 服务端函数是为了让夹具能在服务没起的时候独立跑。 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
}

function loadEnv() {
  if (!fs.existsSync(ENV)) throw new Error(`找不到 ${ENV}`);
  for (const line of fs.readFileSync(ENV, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const TENANT = 'tenant-rls-probe';
const EMAIL = 'rls-probe@example.com';
const PW = 'RlsProbe2026!';

async function main() {
  loadEnv();
  if (!process.env.POSTGRES_PASSWORD) throw new Error('缺少 POSTGRES_PASSWORD');

  const pool = new pg.Pool({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 55432),
    database: process.env.POSTGRES_DB || 'petinos',
    user: process.env.POSTGRES_USER || 'petinos',
    password: process.env.POSTGRES_PASSWORD,
    max: 2,
  });

  try {
    await pool.query(
      `INSERT INTO petinos.tenants (id, name, plan) VALUES ($1,$2,'pro')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [TENANT, 'RLS 串味探针租户']
    );
    await pool.query(
      `INSERT INTO petinos.users (id, tenant_id, email, name, role, password_hash, status)
       VALUES ($1,$2,$3,$4,'admin',$5,'active')
       ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'active'`,
      [`u-${TENANT}`, TENANT, EMAIL, 'RLS 探针', hashPassword(PW)]
    );

    /* 自检：造完必须真的读得回来，且**必须**与 tenant-demo 不同租户。
       否则后面那条用例会以"两个账号同租户"直接退出，看起来像环境问题。 */
    const t = (await pool.query('SELECT id FROM petinos.tenants WHERE id = $1', [TENANT])).rows[0];
    const u = (await pool.query('SELECT tenant_id FROM petinos.users WHERE email = $1', [EMAIL])).rows[0];
    if (!t || !u || u.tenant_id !== TENANT) throw new Error('夹具自检失败：租户或用户没落库');
    if (TENANT === 'tenant-demo') throw new Error('夹具自检失败：不能与默认租户同名');

    console.log(`export RLS_A_EMAIL='${EMAIL}'`);
    console.log(`export RLS_A_PW='${PW}'`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error('ABORT:', e.message);
  process.exit(1);
});
