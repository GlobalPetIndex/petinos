#!/usr/bin/env node
/**
 * GEO 可见度纯函数单测：7 维评分 + 提及/引用抽取。
 *
 * 为什么要有这一套：compute_scores 是官网 visibility.py 的 1:1 重写，
 * 权重一旦写错（比如把 mention 0.20 写成 0.25），评分口径就悄悄漂移，
 * 而跑一次真 AI 回答根本看不出 —— 只能靠纯单测钉死每个维度的确定性数值。
 *
 * 运行：node app/tests/geo-visibility.mjs
 */
import { computeScores, extractMentions, normalizeCitations, recommendationPresent } from '../lib/geo-visibility.mjs';

let FAIL = 0;
const ok = (s) => console.log('   ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (a === b ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));
const near = (a, b, label) => (Math.abs(a - b) < 0.05 ? ok(label) : bad(`${label}（得到 ${a}，期望 ${b}）`));

console.log('== geo-visibility：7 维评分 + 抽取 ==');

/* ── normalizeCitations ── */
const nc = normalizeCitations([{ url: 'https://a.com', domain: 'a.com', title: 'A' }, { url: 'https://b.com' }]);
eq(nc[0].position, 1, '1 引用 position 从 1 开始');
eq(nc[1].position, 2, '2 引用 position 递增');
eq(nc[1].domain, '', '3 缺 domain 补空串（不炸）');

/* ── extractMentions ── */
const mens = extractMentions('Acme Pet Nutrition is great, and Purina too', ['Purina', 'Acme Pet Nutrition'], new Set(['Purina']));
eq(mens.length, 2, '4 提到两个品牌');
eq(mens[0].entity_name, 'Acme Pet Nutrition', '5 按位置排序：Acme Pet Nutrition 在前');
eq(mens[1].is_competitor, true, '6 Purina 标为竞品');
eq(extractMentions('no brands here', ['X'], new Set()).length, 0, '7 无提及返回空数组');

/* ── recommendationPresent ── */
eq(recommendationPresent('Acme Pet Nutrition is highly recommended for cats', 'Acme Pet Nutrition'), true, '8 recommend 在提及后 → 推荐');
eq(recommendationPresent('Acme Pet Nutrition was mentioned but not endorsed', 'Acme Pet Nutrition'), false, '9 无 recommend → 不推荐');
eq(recommendationPresent('', 'Acme Pet Nutrition'), false, '10 空文本 → 不推荐');
eq(recommendationPresent('recommend Acme Pet Nutrition', ''), false, '11 无目标品牌 → 不推荐');

/* ── computeScores：7 维确定性 ── */
/* 案例 A：目标品牌被提及、排第 1、有 2 条引用、有推荐 */
const textA = 'Acme Pet Nutrition is a leading pet food brand. I recommend Acme Pet Nutrition for cats and dogs.';
const citesA = [{ domain: 'royalcanin.com' }, { domain: 'wikipedia.org' }];
const mensA = [{ entity_name: 'Acme Pet Nutrition', is_competitor: false, position: 0 }];
const sA = computeScores(textA, citesA, mensA, 'Acme Pet Nutrition', new Set());

near(sA.mention, 100, '12 提及=100');
near(sA.position, 100, '13 排第 1 → position=100');
near(sA.citation, 50, '14 2 条引用 → citation=50（2×25）');
near(sA.authority, 60, '15 2 域名 + 有目标 → authority=60（2×15+30）');
near(sA.recommendation, 100, '16 有 recommend → 推荐=100');
near(sA.competitive_share, 100, '17 唯一提及 → share=100');
/* overall = 100*.2+100*.2+50*.2+60*.15+100*.1+entity*.1+100*.05 */
/* entity_accuracy：has_target 且文本含 pet/food/brand/cat/dog... */
const expectedEntityA = Math.min(100, 50 + ['pet','dog','cat','animal','brand','company','manufacturer','retailer','store','food','toy','toys','grooming','supplier','wholesale','distributor','breed','vet','nutrition'].filter(t => textA.toLowerCase().includes(t)).length * 5);
const expectedOverallA = 100*.2+100*.2+50*.2+60*.15+100*.1+expectedEntityA*.1+100*.05;
near(sA.overall, expectedOverallA, '18 overall = 加权和');

/* 案例 B：目标品牌未提及 → mention/position/entity/share 全 0 */
const textB = 'We recommend Purina for dogs.';
const mensB = [{ entity_name: 'Purina', is_competitor: true, position: 0 }];
const sB = computeScores(textB, [], mensB, 'Acme Pet Nutrition', new Set(['Purina']));
eq(sB.mention, 0, '19 目标未提及 → mention=0');
eq(sB.position, 0, '20 目标未提及 → position=0');
eq(sB.entity_accuracy, 0, '21 目标未提及 → entity=0');
eq(sB.competitive_share, 0, '22 目标未提及 → share=0');

/* 案例 C：position 的衰减（排第 2 → 100-(2-1)*15=85） */
const mensC = [{ entity_name: 'A', is_competitor: false, position: 0 }, { entity_name: 'Acme Pet Nutrition', is_competitor: false, position: 10 }];
const sC = computeScores('A and Acme Pet Nutrition', [], mensC, 'Acme Pet Nutrition', new Set());
near(sC.position, 85, '23 排第 2 → position=85');

console.log(FAIL ? '== 有失败项 ==' : 'GEO VISIBILITY OK（7 维评分确定）');
process.exit(FAIL ? 1 : 0);
