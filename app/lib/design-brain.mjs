/* 设计大脑：产品设计 Agent 的知识库 —— 品牌视觉 token、定位、语调、卖点、标题模式。
 * 首次从现有资产吸收（brain.json），之后由 design Agent 通过 design_brain_save 沉淀进化（走审批）。
 * 这是「知识层进化」的载体：只增长知识，不改角色职责/红线/闸门（那些在 roster.json，人工维护）。 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRAIN_PATH = path.join(__dirname, '..', '..', 'knowledge', 'design', 'brain.json');

let BRAIN = null;
function loadBrain() {
  if (BRAIN) return BRAIN;
  try { BRAIN = JSON.parse(readFileSync(BRAIN_PATH, 'utf8')); }
  catch (e) { BRAIN = { version: 1, brands: {}, design_tokens: {}, title_rules: [], selling_point_rules: [] }; }
  return BRAIN;
}

/** 检索设计大脑。brand 空 = 全部品牌；keyword 在卖点/标题模式/语调/定位里做包含匹配。 */
export function queryBrain({ brand = '', keyword = '' } = {}) {
  const b = loadBrain();
  const brandKey = String(brand || '').trim().toLowerCase();
  const kw = String(keyword || '').trim().toLowerCase();

  let brands = b.brands || {};
  if (brandKey && brands[brandKey]) {
    brands = { [brandKey]: brands[brandKey] };
  } else if (brandKey) {
    brands = {};
  }

  if (kw) {
    const filtered = {};
    for (const [k, v] of Object.entries(brands)) {
      const toneHit = String(v.tone || '').toLowerCase().includes(kw);
      const posHit = String(v.positioning || '').toLowerCase().includes(kw);
      const sp = (v.selling_points || []).filter((s) => String(s).toLowerCase().includes(kw));
      const tp = (v.title_patterns || []).filter((s) => String(s).toLowerCase().includes(kw));
      if (sp.length || tp.length || toneHit || posHit) {
        filtered[k] = { ...v, selling_points: sp, title_patterns: tp };
      }
    }
    brands = filtered;
  }

  return {
    version: b.version, updated: b.updated,
    brand: brandKey || 'all', keyword: kw || '',
    design_tokens: b.design_tokens || {},
    title_rules: b.title_rules || [],
    selling_point_rules: b.selling_point_rules || [],
    brands,
    counts: {
      brands: Object.keys(brands).length,
      selling_points: Object.values(brands).reduce((n, v) => n + (v.selling_points || []).length, 0)
    }
  };
}

/** 沉淀一条进化条目（走审批后由 agentDecide 执行）。kind: selling_point|title_pattern|tone|positioning。 */
export function saveBrainEntry(entry = {}) {
  const b = loadBrain();
  const brand = String(entry.brand || '').trim().toLowerCase();
  const kind = String(entry.kind || 'selling_point').trim();
  const text = String(entry.text || '').trim();
  if (!brand || !text) throw Object.assign(new Error('brand 和 text 必填'), { status: 400 });

  if (!b.brands[brand]) b.brands[brand] = { positioning: '', tone: '', selling_points: [], title_patterns: [] };
  const target = b.brands[brand];

  if (kind === 'selling_point') {
    if (!target.selling_points.includes(text)) target.selling_points.push(text);
  } else if (kind === 'title_pattern') {
    if (!target.title_patterns.includes(text)) target.title_patterns.push(text);
  } else if (kind === 'tone') {
    target.tone = text;
  } else if (kind === 'positioning') {
    target.positioning = text;
  } else {
    if (!target.selling_points.includes(text)) target.selling_points.push(text);
  }

  b.updated = new Date().toISOString().slice(0, 10);
  writeFileSync(BRAIN_PATH, JSON.stringify(b, null, 2) + '\n');
  return { saved: { brand, kind: kind || 'selling_point', text: text.slice(0, 200) }, updated: b.updated };
}
