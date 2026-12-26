/* GEO 可见度：7 维评分 + 抽取引擎（官网 visibility.py + extraction.py 的 Node 重写）。
 *
 * 纯函数，无 DB、无网络、无全局状态 —— 可被单测逐个断言（app/tests/geo-visibility.mjs）。
 * 官网原型是「跑一遍 AI 回答 → 抽引用/提及 → 算 7 维分」，这里一比一还原语义，
 * 只把 Python 的字符串/集合操作换成 JS。
 *
 * 7 维权重（example.com 策略，勿改，改了会悄悄漂移评分口径）：
 *   Mention 20% | Position 20% | Citation 20% | Authority 15% |
 *   Recommendation 10% | Entity Accuracy 10% | Competitive Share 5%
 */

const _PET_TERMS = [
  'pet', 'dog', 'cat', 'animal', 'brand', 'company', 'manufacturer',
  'retailer', 'store', 'food', 'toy', 'toys', 'grooming', 'supplier',
  'wholesale', 'distributor', 'breed', 'vet', 'nutrition',
];

/* ── 抽取：citations 归一（官网 extraction.normalize_citations） ────────── */
export function normalizeCitations(citations) {
  const out = [];
  (citations || []).forEach((c, i) => {
    out.push({
      url: String(c?.url || ''),
      domain: String(c?.domain || ''),
      title: String(c?.title || ''),
      position: i + 1,
    });
  });
  return out;
}

/* ── 抽取：提及（官网 extraction.extract_mentions） ────────────────────────
 * 在回答文本里找被追踪品牌/竞品的名字，按出现位置排序返回。 */
export function extractMentions(text, trackedNames, competitorNames) {
  const comps = competitorNames || new Set();
  const lower = String(text || '').toLowerCase();
  const mentions = [];
  const seen = new Set();
  for (const name of trackedNames || []) {
    if (!name) continue;
    const key = String(name).toLowerCase();
    if (seen.has(key)) continue;
    const idx = lower.indexOf(key);
    if (idx >= 0) {
      seen.add(key);
      mentions.push({ entity_name: name, is_competitor: comps.has(name), position: idx });
    }
  }
  mentions.sort((a, b) => a.position - b.position);
  return mentions;
}

/* ── 抽取：推荐信号（官网 extraction.recommendation_present） ───────────────
 * 「recommend」出现在目标品牌提及后 ~160 字符窗口内，视为被明确推荐。 */
export function recommendationPresent(text, target) {
  if (!target) return false;
  const lower = String(text || '').toLowerCase();
  const t = String(target).toLowerCase();
  let start = 0;
  while (true) {
    const idx = lower.indexOf(t, start);
    if (idx < 0) break;
    const window = text.slice(idx, idx + 160).toLowerCase();
    if (window.includes('recommend')) return true;
    start = idx + t.length;
  }
  return false;
}

/* ── 7 维评分（官网 visibility.compute_scores） ───────────────────────────── */
export function computeScores(text, citations, mentions, targetBrand, competitorNames) {
  const comps = competitorNames || new Set();
  const target = String(targetBrand || '').trim();
  const lowerText = String(text || '').toLowerCase();

  const hasTarget = Boolean(target) && (mentions || []).some(
    m => String(m.entity_name).toLowerCase() === target.toLowerCase()
  );
  const totalMentions = (mentions || []).length;
  const nCit = (citations || []).length;

  // Mention
  const mention = hasTarget ? 100.0 : 0.0;

  // Position（target 在所有被提及品牌里的名次）
  let position;
  if (hasTarget) {
    const rank = (mentions.findIndex(m => String(m.entity_name).toLowerCase() === target.toLowerCase())) + 1;
    position = Math.min(100.0, Math.max(20.0, 100.0 - (rank - 1) * 15.0));
  } else {
    position = 0.0;
  }

  // Citation
  const citation = Math.min(100.0, nCit * 25.0);

  // Authority（去重引用域名数 + target 是否在场）
  const domains = new Set((citations || []).map(c => String(c?.domain || '')).filter(Boolean));
  const authority = Math.min(100.0, domains.size * 15.0 + (hasTarget ? 30.0 : 0.0));

  // Recommendation
  const recommendation = (target && recommendationPresent(text, target)) ? 100.0 : 0.0;

  // Entity Accuracy（轻量启发式：target 被提及且回答落在宠物行业语境）
  let entityAccuracy;
  if (hasTarget) {
    const hits = _PET_TERMS.reduce((n, t) => n + (lowerText.includes(t) ? 1 : 0), 0);
    entityAccuracy = Math.min(100.0, 50.0 + hits * 5.0);
  } else {
    entityAccuracy = 0.0;
  }

  // Competitive Share（target 占全部品牌提及的比例）
  const competitiveShare = (totalMentions > 0 && hasTarget) ? 100.0 / totalMentions : 0.0;

  const overall =
    mention * 0.20 + position * 0.20 + citation * 0.20 +
    authority * 0.15 + recommendation * 0.10 +
    entityAccuracy * 0.10 + competitiveShare * 0.05;

  return {
    mention: round1(mention),
    position: round1(position),
    citation: round1(citation),
    authority: round1(authority),
    recommendation: round1(recommendation),
    entity_accuracy: round1(entityAccuracy),
    competitive_share: round1(competitiveShare),
    overall: round1(overall),
  };
}

function round1(x) { return Math.round(x * 10) / 10; }
