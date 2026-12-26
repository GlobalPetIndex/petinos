#!/usr/bin/env node
/**
 * GEO 能力提升端到端：citations/mentions/competitor 数据 + geo-discovery/content 端点。
 *
 * 覆盖：
 *   - /api/gc/citations（引用列表）
 *   - /api/gc/competitors（CRUD，mentions 走 /api/gc/prompts/:id/runs 聚合，前端逻辑）
 *   - /api/gc/templates（模板库）
 *   - /api/gc/discover（AI 挖掘，真调 DeepSeek，只验 200 + 结构）
 *   - /api/gc/content/generate + rewrite（真调 DeepSeek，只验 200 + 结构）
 *   - /api/gc/discover/track（把挖掘结果落库为提示词，验证 added）
 *
 * 用法：PETINOS_PW='...' PETINOS_API='http://127.0.0.1:7081' node app/tests/geo-gc2-e2e.mjs
 */
const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const PW = process.env.PETINOS_PW || '';
if (!PW) { console.log('SKIP geo-gc2-e2e（未给 PETINOS_PW）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (a === b ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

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

console.log('== geo-gc2-e2e：GEO 能力提升端点 ==');

await api('POST', '/api/auth/login', { email: 'admin@example.com', password: PW });

/* 1. citations */
const cites = await api('GET', '/api/gc/citations?limit=20');
eq(cites.status, 200, '1 citations 200');
eq(Array.isArray(cites.data), true, '2 citations 是数组');

/* 2. templates */
const tpl = await api('GET', '/api/gc/templates');
eq(tpl.status, 200, '3 templates 200');
eq(tpl.data.status, 'ok', '4 templates status ok');
eq(Array.isArray(tpl.data.templates), true, '5 templates 是数组');
eq(tpl.data.templates.length, 5, '6 5 个模板');

/* 3. content generate（真调 AI） */
const gen = await api('POST', '/api/gc/content/generate', { template_id: 'faq', business: 'Acme Pet Nutrition', notes: 'premium pet food' });
eq(gen.status, 200, '7 generate 200');
eq(gen.data.status === 'ok' || gen.data.status === 'error', true, '8 generate 返回 ok/error');
if (gen.data.status === 'ok') eq(typeof gen.data.content, 'string', '9 generate 有 content');

/* 4. content rewrite（真调 AI） */
const rew = await api('POST', '/api/gc/content/rewrite', { content: 'Acme Pet Nutrition makes premium pet food for dogs and cats.', business: 'Acme Pet Nutrition' });
eq(rew.status, 200, '10 rewrite 200');
eq(rew.data.status === 'ok' || rew.data.status === 'error', true, '11 rewrite 返回 ok/error');

/* 5. content generate 未知模板 → 400 */
const badTpl = await api('POST', '/api/gc/content/generate', { template_id: 'nope' });
eq(badTpl.status, 400, '12 未知模板 400');

/* 6. rewrite 空内容 → 400 */
const empty = await api('POST', '/api/gc/content/rewrite', { content: '' });
eq(empty.status, 400, '13 rewrite 空内容 400');

/* 7. discover（真调 AI，验结构） */
const disc = await api('POST', '/api/gc/discover', { business: 'pet toy manufacturer', country: 'China' });
eq(disc.status, 200, '14 discover 200');
eq(Array.isArray(disc.data.questions), true, '15 questions 是数组');
eq(Array.isArray(disc.data.keywords), true, '16 keywords 是数组');

/* 8. discover/track：把挖掘结果落库 */
const track = await api('POST', '/api/gc/discover/track', { prompts: ['Test discovery prompt ' + Date.now()], group: 'geo-discovery-test', cadence: 'manual' });
eq(track.status, 200, '17 track 200');
eq(track.data.status, 'ok', '18 track status ok');
eq(track.data.count, 1, '19 track count 1');
const addedId = track.data.added?.[0]?.id;

/* 9. 清理：删掉 track 建的 prompt */
if (addedId) {
  const del = await api('DELETE', `/api/gc/prompts/${addedId}`);
  eq(del.status, 200, '20 清理 track prompt 200');
}

/* 10. competitors CRUD（mentions 前端复用 runs，后端已验） */
const comp = await api('POST', '/api/gc/competitors', { name: 'Comp' + Date.now() });
eq(comp.status, 200, '21 加竞品 200');
const compList = await api('GET', '/api/gc/competitors');
eq(Array.isArray(compList.data.items), true, '22 竞品列表 items 数组');
const compDel = await api('DELETE', `/api/gc/competitors/${comp.data.id}`);
eq(compDel.status, 200, '23 删竞品 200');

console.log(FAIL ? '== 有失败项 ==' : 'GEO GC2 E2E OK（能力提升端点验收通过）');
process.exit(FAIL ? 1 : 0);
