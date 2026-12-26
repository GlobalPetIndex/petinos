/* 法务政策知识库：knowledge/legal/policies.json 的检索。RAG 的「R」—— 关键词/市场/品类匹配，
 * 结论带 source（来源），法务 Agent 引用时据此标注「以法规/实验室为准」。 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = path.join(__dirname, '..', '..', 'knowledge', 'legal', 'policies.json');

let POLICIES = null;
function loadPolicies() {
  if (POLICIES) return POLICIES;
  try { POLICIES = JSON.parse(readFileSync(POLICY_PATH, 'utf8')); }
  catch (e) { POLICIES = { version: 1, policies: [] }; }
  return POLICIES;
}

export function searchPolicies({ market = '', category = '', keyword = '' } = {}) {
  const p = loadPolicies();
  const kw = String(keyword || '').trim().toLowerCase();
  const mk = String(market || '').trim().toLowerCase();
  const ck = String(category || '').trim().toLowerCase();
  let items = (p.policies || []).slice();
  if (mk) items = items.filter((x) => String(x.market || '').toLowerCase().includes(mk));
  if (ck) items = items.filter((x) => String(x.category || '').toLowerCase().includes(ck));
  if (kw) {
    items = items.filter((x) => {
      const blob = [x.title, x.standard, x.summary, (x.tags || []).join(' '), x.category, x.market].join(' ').toLowerCase();
      return blob.includes(kw);
    });
  }
  return { version: p.version, updated: p.updated, market: mk || 'all', category: ck || 'all', keyword: kw || '', count: items.length, items };
}
