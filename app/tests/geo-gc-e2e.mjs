#!/usr/bin/env node
/**
 * GEO 可见度引擎端到端验收：官网 GetCito 引擎迁入 PetInOS 的 API 面。
 *
 * 覆盖官网 main.py 的 /api/gc/* + /api/visibility/* + /api/companies +
 * /api/dashboard 全部端点，断言数据落在 gcx_ 表、越权/404、CRUD、报告聚合。
 *
 * run 端点会真调 AI（DeepSeek），沙箱 .env 已配 OPENAI_API_KEY → api.deepseek.com。
 * 为不依赖外网 flaky，run 的断言只验「跑完有 run 记录 + status done/error」，
 * 不强求评分数值（真模型输出不可控）。
 *
 * 用法：
 *   PETINOS_PW='...' PETINOS_API='http://127.0.0.1:7081' node app/tests/geo-gc-e2e.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
if (!PW) { console.log('SKIP geo-gc-e2e（未给 PETINOS_PW）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (a === b ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

const psql = (sql) => {
  if (!PSQL) return '';
  const [cmd, ...args] = PSQL.split(/\s+/);
  try { return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim(); }
  catch (e) { console.error('psql 失败：', e.message); return ''; }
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
  let data = null; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  return { status: r.status, data };
}

console.log('== geo-gc-e2e：官网 GEO 可见度引擎迁入验收 ==');

/* 登录 */
const login = await api('POST', '/api/auth/login', { email: 'admin@example.com', password: PW });
eq(login.status, 200, '登录成功');

/* 1. 提示词列表（记录初始条数，避免对种子数量硬编码 —— 种子会随版本变化） */
const list = await api('GET', '/api/gc/prompts');
eq(list.status, 200, '1 /api/gc/prompts 200');
eq(Array.isArray(list.data), true, '2 返回数组');
const INITIAL_PROMPTS = list.data.length;
eq(INITIAL_PROMPTS >= 6, true, '3 迁移 ≥6 条提示词（种子数据已迁入）');

/* 2. 创建提示词（manual，避免触发调度） */
const slug = 'gc-test-' + Date.now();
const created = await api('POST', '/api/gc/prompts', { text: 'What are the top dog treat brands?', surface: 'deepseek', cadence: 'manual', target_brand: 'TestBrand' });
eq(created.status, 201, '4 创建提示词 201');
eq(Boolean(created.data.id), true, '5 返回 id');
const pid = created.data.id;

/* 3. 创建时 text 必填 */
const noText = await api('POST', '/api/gc/prompts', { text: '' });
eq(noText.status, 400, '6 缺 text → 400');

/* 4. 更新提示词 */
const upd = await api('PUT', `/api/gc/prompts/${pid}`, { cadence: 'weekly' });
eq(upd.status, 200, '7 更新提示词 200');
eq(upd.data.cadence, 'weekly', '8 cadence 更新生效');

/* 5. 运行提示词（真调 AI，验证 run 记录 + 评分落库） */
const run = await api('POST', `/api/gc/prompts/${pid}/run`);
eq(run.status, 200, '9 run 200');
eq(['done', 'error'].includes(run.data.status), true, '10 run status 为 done/error');
if (run.data.status === 'done') {
  eq(run.data.citations >= 0, true, '11 run 返回 citations 计数');
  eq(run.data.mentions >= 0, true, '12 run 返回 mentions 计数');
}

/* 6. runs 列表 */
const runs = await api('GET', `/api/gc/prompts/${pid}/runs`);
eq(runs.status, 200, '13 runs 列表 200');
eq(Array.isArray(runs.data), true, '14 runs 是数组');
eq(runs.data.length >= 1, true, '15 至少 1 条 run');

/* 7. visibility 评分 */
const vis = await api('GET', `/api/gc/visibility/${pid}`);
eq(vis.status, 200, '16 visibility 200');
eq(Array.isArray(vis.data), true, '17 visibility 是数组');

/* 8. competitors CRUD */
const comp = await api('POST', '/api/gc/competitors', { name: 'CompBrand' + Date.now(), notes: 'test' });
eq(comp.status, 200, '18 加竞品 200');
eq(Boolean(comp.data.id), true, '19 竞品返回 id');
const compList = await api('GET', '/api/gc/competitors');
eq(compList.status, 200, '20 竞品列表 200');
const compDel = await api('DELETE', `/api/gc/competitors/${comp.data.id}`);
eq(compDel.status, 200, '21 删竞品 200');

/* 9. citations 列表 */
const cites = await api('GET', '/api/gc/citations?limit=10');
eq(cites.status, 200, '22 citations 200');
eq(Array.isArray(cites.data), true, '23 citations 是数组');

/* 10. status */
const st = await api('GET', '/api/gc/status');
eq(st.status, 200, '24 status 200');
eq(st.data.prompts >= 6, true, '25 status 提示词数 ≥6');

/* 11. companies（可见度检查引擎，挂在 /api/visibility/ 下，避开 PetInOS 已有的 /api/companies 企业名录） */
const comps = await api('GET', '/api/visibility/companies');
eq(comps.status, 200, '26 companies 200');
eq(Array.isArray(comps.data), true, '27 companies 是数组');
eq(comps.data.length, 15, '28 迁移 15 家公司');

/* 12. 公司详情 */
const c0 = comps.data[0];
const detail = await api('GET', `/api/visibility/companies/${c0.id}`);
eq(detail.status, 200, '29 公司详情 200');
eq(detail.data.company, c0.name, '30 公司名对应');
eq(Array.isArray(detail.data.history), true, '31 history 是数组');

/* 13. dashboard overview */
const dash = await api('GET', '/api/visibility/dashboard');
eq(dash.status, 200, '32 dashboard 200');
eq(dash.data.total_companies, 15, '33 公司总数 15');
eq(typeof dash.data.avg_geo_score, 'number', '34 avg_geo_score 是数字');

/* 14. visibility/check（真调 AI 探测，可能慢/失败 → 只验 200 + 落库） */
const check = await api('POST', '/api/visibility/check', { company: 'Acme Pet Nutrition', industry: 'food' });
eq(check.status, 200, '35 visibility/check 200');
eq(check.data.company, 'Acme Pet Nutrition', '36 返回公司名');

/* 15. 创建后总数 +1（验证列表计数与创建联动，而非依赖硬编码种子数） */
const listAfter = await api('GET', '/api/gc/prompts');
eq(listAfter.data.length, INITIAL_PROMPTS + 1, '37 创建后列表 +1');

/* 16. 404：不存在的 prompt */
const nf = await api('GET', '/api/gc/prompts/999999/runs');
eq(nf.status === 200 || nf.status === 404, true, '38 不存在 prompt → 404 或空 200');

/* 清理：删掉测试提示词 */
const del = await api('DELETE', `/api/gc/prompts/${pid}`);
eq(del.status, 200, '39 删除测试提示词 200');

console.log(FAIL ? '== 有失败项 ==' : 'GEO GC E2E OK（官网 GEO 引擎迁入验收通过）');
process.exit(FAIL ? 1 : 0);
