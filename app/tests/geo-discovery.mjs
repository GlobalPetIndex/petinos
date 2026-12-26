#!/usr/bin/env node
/**
 * GEO Discovery / Content 纯函数单测。
 *
 * 覆盖官网 geo_discovery.py + geo_content.py 的纯函数层：
 *   - extractJson 从带 markdown 围栏/杂文本的 LLM 回复里提 JSON（最易碎的环节）
 *   - toTrackingPrompts 扁平化 + 保序去重
 *   - buildDiscoveryPrompt 拼接
 *   - 模板库 + stripFences 围栏清理
 *
 * 运行：node app/tests/geo-discovery.mjs
 */
import { DISCOVERY_SYSTEM, buildDiscoveryPrompt, extractJson, toTrackingPrompts } from '../lib/geo-discovery.mjs';
import { TEMPLATES, getTemplate, buildGeneratePrompt, buildRewritePrompt, stripFences } from '../lib/geo-content.mjs';

let FAIL = 0;
const ok = (s) => console.log('   ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (JSON.stringify(a) === JSON.stringify(b) ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

console.log('== geo-discovery / geo-content 纯函数 ==');

/* ── extractJson ── */
eq(extractJson('```json\n{"a":1}\n```'), { a: 1 }, '1 去 json 围栏');
eq(extractJson('```\n{"b":2}\n```'), { b: 2 }, '2 去裸围栏');
eq(extractJson('前缀 {"c":3} 后缀'), { c: 3 }, '3 首尾花括号提取');
eq(extractJson('no json at all'), {}, '4 无 JSON → 空对象');
eq(extractJson(''), {}, '5 空串 → 空对象');
eq(extractJson('{"broken":'), {}, '6 非法 JSON → 空对象');

/* ── toTrackingPrompts ── */
const disc = { questions: [{ prompt: 'What is best?' }, { prompt: 'What is best?' }, { prompt: 'Is X better?' }, { prompt: '' }] };
eq(toTrackingPrompts(disc), ['What is best?', 'Is X better?'], '7 扁平化 + 保序去重 + 去空');

/* ── buildDiscoveryPrompt ── */
const p = buildDiscoveryPrompt({ business: 'pet store', competitors: ['A', 'B'], country: 'US' });
eq(p.includes('Business description: pet store'), true, '8 含业务描述');
eq(p.includes('Known competitors: A, B'), true, '9 含竞品');
eq(p.includes('Target market: US'), true, '10 含目标市场');

/* ── 模板库 ── */
eq(TEMPLATES.length, 5, '11 5 个模板');
eq(getTemplate('faq').name, 'FAQ (AI-citable)', '12 按 id 取模板');
eq(getTemplate('nope'), null, '13 未知 id → null');

/* ── stripFences ── */
eq(stripFences('```markdown\n# Title\n```'), '# Title', '14 去 markdown 围栏');
eq(stripFences('# No fence'), '# No fence', '15 无围栏原样');
eq(stripFences(''), '', '16 空串');

/* ── buildGeneratePrompt / buildRewritePrompt 含系统提示 ── */
const gp = buildGeneratePrompt({ template: 'faq', business: 'Acme Pet Nutrition', notes: 'notes' });
eq(gp.includes('GEO (Generative Engine Optimization)'), true, '17 generate 含系统提示');
eq(gp.includes('Acme Pet Nutrition'), true, '18 generate 含业务');
const rp = buildRewritePrompt({ content: 'hello', business: 'X' });
eq(rp.includes('hello'), true, '19 rewrite 含原文');

console.log(FAIL ? '== 有失败项 ==' : 'GEO DISCOVERY/CONTENT OK（纯函数确定）');
process.exit(FAIL ? 1 : 0);
