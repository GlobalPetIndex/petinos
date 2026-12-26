#!/usr/bin/env node
/**
 * 平台公开商品：公开池不泄成本 / 越权翻转被拒 / 取消公开即消失 / 未公开不进池。
 *
 * ── 为什么这套判据要落在「数据库 + API」两层 ────────────────────────
 * 公开商品是第一个"跨租户、任何人可读"的读口子，也是最容易越权的口子：
 *   1. unit_cost 是供应商采购成本，公开池里多带一列 = 把底价递给所有买家；
 *   2. 翻转公开状态是写操作，供应商只能翻**自己租户**的商品；
 *   3. 取消公开必须立刻从池子里消失（不能靠缓存/定时刷新兜）。
 * 所以判据一半打数据库函数（SECURITY DEFINER 的口子），一半打 HTTP 端点
 * （端到端，验匿名能读、越权被 404、翻转生效）。
 *
 * 用法：
 *   PETINOS_PW='...' PETINOS_API='http://127.0.0.1:7081' \
 *   PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
 *   node app/tests/public-catalog.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';

if (!PW) { console.log('SKIP public-catalog（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP public-catalog（未给 PETINOS_PSQL）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

const psql = (sql) => {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
};

let COOKIE = '';
async function api(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(COOKIE ? { cookie: COOKIE } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const c = r.headers.get('set-cookie'); if (c) COOKIE = c.split(';')[0];
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  return { status: r.status, data };
}

/* 测试用的两个租户 + 两个商品，测完删掉，不污染种子数据。 */
const T1 = 'tenant-demo';
const T2 = 'pubcat-other-' + Date.now();
const SKU_PUB = 'PUBCAT-PUB-' + Date.now();
const SKU_PRIV = 'PUBCAT-PRIV-' + Date.now();
const SKU_OTHER = 'PUBCAT-OTHER-' + Date.now();

function seed() {
  /* 建一个"别的租户"，证明越权翻转会被拒。 */
  psql(`INSERT INTO petinos.tenants (id, name, plan) VALUES ('${T2}', 'public-catalog 探针', 'local')
        ON CONFLICT (id) DO NOTHING`);
  /* 租户 1：一个公开商品（带成本），一个未公开商品。 */
  psql(`INSERT INTO petinos.products (tenant_id, sku, name, unit_cost, currency, public_visible, published_at, source_tenant, status)
        VALUES ('${T1}', '${SKU_PUB}', '公开测试商品', 3.50, 'USD', true, now(), '${T1}', 'active')
        ON CONFLICT (tenant_id, sku) DO NOTHING`);
  psql(`INSERT INTO petinos.products (tenant_id, sku, name, unit_cost, currency, public_visible, source_tenant, status)
        VALUES ('${T1}', '${SKU_PRIV}', '未公开测试商品', 9.99, 'USD', false, '${T1}', 'active')
        ON CONFLICT (tenant_id, sku) DO NOTHING`);
  /* 租户 2：一个商品，用来证明"翻别人的商品会被拒"。 */
  psql(`INSERT INTO petinos.products (tenant_id, sku, name, unit_cost, currency, public_visible, source_tenant, status)
        VALUES ('${T2}', '${SKU_OTHER}', '别人的商品', 5.00, 'USD', false, '${T2}', 'active')
        ON CONFLICT (tenant_id, sku) DO NOTHING`);
}

function cleanup() {
  try {
    psql(`DELETE FROM petinos.products WHERE tenant_id IN ('${T1}','${T2}') AND sku IN ('${SKU_PUB}','${SKU_PRIV}','${SKU_OTHER}');
          DELETE FROM petinos.tenants WHERE id='${T2}';`);
  } catch (e) { console.log('   （清理失败）', e.message); }
}

async function main() {
  console.log('== public-catalog：公开商品池的安全边界 ==');
  seed();

  /* 0. 数据库层：公开函数的 OUT 列（RETURNS TABLE）里没有 unit_cost。
      RETURNS TABLE 不落成命名复合类型，列名在 proargnames、模式在 proargmodes（t=table 出参）。 */
  const fnCols = psql(`SELECT string_agg(p.proargnames[i], ',' ORDER BY i)
                       FROM pg_proc p
                       JOIN pg_namespace n ON n.oid = p.pronamespace
                       CROSS JOIN LATERAL generate_subscripts(p.proargmodes, 1) AS i
                       WHERE n.nspname = 'petinos' AND p.proname = 'public_products'
                         AND p.proargmodes[i] IN ('t','o')`);
  if (/unit_cost/.test(fnCols)) bad(`0 公开函数返回列含 unit_cost（${fnCols}）—— 成本价会泄出去`);
  else if (fnCols) ok(`0 公开函数返回列无 unit_cost（${fnCols.split(',').length} 列）`);
  else bad('0 读不到公开函数返回列，判据不成立');

  /* 1. 匿名（未登录）能读公开池，且能看到公开商品、看不到未公开商品。 */
  const anon = await api('GET', '/api/public/products');
  const anonSkus = (anon.data.items || []).map((x) => x.sku);
  if (anon.status === 200 && anonSkus.includes(SKU_PUB)) {
    ok('1 匿名能读公开池，公开商品在列');
  } else bad(`1 匿名读公开池失败或公开商品不在（status ${anon.status}，${anonSkus.length} 条）`);
  if (!anonSkus.includes(SKU_PRIV)) ok('1b 未公开商品不在匿名公开池里');
  else bad('1b 未公开商品泄进了公开池');

  /* 2. 公开池返回的每条都不带 unit_cost 字段（白名单返回，不是抹空）。 */
  const pubItem = (anon.data.items || []).find((x) => x.sku === SKU_PUB);
  if (pubItem && !('unit_cost' in pubItem)) ok('2 公开条目不含 unit_cost 字段');
  else if (pubItem) bad(`2 公开条目仍带 unit_cost（=${pubItem.unit_cost}）`);
  else bad('2 拿不到公开商品条目，无法验成本列');

  /* 3. 供应商名正确带出（你已定「显示，由 XX 供应商提供」）。 */
  if (pubItem && pubItem.supplier_name) ok(`3 供应商名带出：${pubItem.supplier_name}`);
  else bad('3 公开条目没有 supplier_name（供应商名该显示）');

  /* 4. 登录后，翻转自己租户的商品公开状态能成功。 */
  const lg = await api('POST', '/api/auth/login', { email: EMAIL, password: PW });
  if (lg.status !== 200 || !COOKIE) { bad(`4 登录失败 ${lg.status}`); cleanup(); process.exit(1); }
  /* 先把未公开商品翻公开，验证 publish 端点。 */
  const privId = psql(`SELECT id FROM petinos.products WHERE tenant_id='${T1}' AND sku='${SKU_PRIV}'`);
  const pub1 = await api('PUT', `/api/products/${privId}/publish`, { visible: true });
  if (pub1.status === 200 && pub1.data.public_visible === true) ok('4 翻转自己租户商品公开 → 成功');
  else bad(`4 翻转公开失败（status ${pub1.status}）`);
  /* 现在它应该进公开池了。 */
  const anon2 = await api('GET', '/api/public/products?q=' + SKU_PRIV);
  if ((anon2.data.items || []).some((x) => x.sku === SKU_PRIV)) ok('4b 翻转后商品进入公开池');
  else bad('4b 翻转公开后商品仍不在公开池');

  /* 5. 越权：翻别人租户（T2）的商品，必须被拒（404）。 */
  const otherId = psql(`SELECT id FROM petinos.products WHERE tenant_id='${T2}' AND sku='${SKU_OTHER}'`);
  const pubOther = await api('PUT', `/api/products/${otherId}/publish`, { visible: true });
  if (pubOther.status === 404) ok('5 越权翻转他租户商品被拒（404）');
  else bad(`5 越权翻转没被拒（status ${pubOther.status}，数据=${JSON.stringify(pubOther.data)}）`);

  /* 6. 取消公开立即从池子里消失。 */
  const pub2 = await api('PUT', `/api/products/${privId}/publish`, { visible: false });
  const anon3 = await api('GET', '/api/public/products?q=' + SKU_PRIV);
  const stillThere = (anon3.data.items || []).some((x) => x.sku === SKU_PRIV);
  if (pub2.status === 200 && !stillThere) ok('6 取消公开后立即从池子消失');
  else bad(`6 取消公开后仍在池（status ${pub2.status}）`);

  /* 7. published_at 在取消时清空、公开时记录。 */
  const pubAt = psql(`SELECT published_at IS NOT NULL AS has FROM petinos.products WHERE id=${privId}`);
  const pubAtOther = psql(`SELECT published_at IS NOT NULL AS has FROM petinos.products WHERE id=${pubItem.id}`);
  if (pubAt === 'f' && pubAtOther === 't') ok('7 published_at 随公开状态翻转（公开记时/取消清空）');
  else bad(`7 published_at 状态不对（取消后=${pubAt}，公开中=${pubAtOther}）`);

  cleanup();
  console.log(FAIL ? '== 有失败项 ==' : 'PUBLIC CATALOG OK（不泄成本 / 越权被拒 / 取消即消失）');
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => { console.error('崩了：', e); cleanup(); process.exit(1); });
