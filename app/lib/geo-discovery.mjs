/* GEO Discovery（官网 geo_discovery.py 的 Node 重写，纯函数层）。
 *
 * 职责：AI 挖掘一个宠物业务在 AI 答案引擎（ChatGPT/Gemini/Perplexity 等）
 * 最可能被问到的问题/关键词/聚类。输出结构化，供下游跟踪（喂给 GEO 评分引擎当提示词）。
 *
 * 这里只放纯函数：系统提示、用户提示拼接、JSON 提取、去重扁平化。
 * AI 调用本身在 server.mjs 里做（复用 llmChat），不在这里 —— 这样
 * 「JSON 提取是否健壮」能被单测断言，而不依赖真模型输出。
 */

export const DISCOVERY_SYSTEM = (
  'You are a Generative Engine Optimization (GEO) researcher for the pet industry. ' +
  'Your job is to mine the exact natural-language questions and keyword prompts that ' +
  "a pet business's potential customers ask AI answer engines (ChatGPT, Gemini, " +
  'Perplexity, Claude, Bing Copilot). These prompts are what AI engines ground their ' +
  'answers on, so they must sound like real human queries, not SEO keywords.\n\n' +
  'Return STRICT JSON only, no markdown, no commentary. Schema:\n' +
  '{\n' +
  '  "questions": [ { "prompt": str, "intent": str, "surface": str, "priority": "high|medium|low" } ],\n' +
  '  "keywords": [ str ],\n' +
  '  "clusters": [ { "theme": str, "prompts": [str] } ]\n' +
  '}\n\n' +
  'Intent values: informational, commercial, transactional, navigational, comparison. ' +
  'Surface values: chatgpt, gemini, perplexity, bing, generic. ' +
  'Generate 12-20 questions, 10-15 keywords, 3-5 clusters.'
);

/* 官网 geo_discovery._build_prompt */
export function buildDiscoveryPrompt({ industry = '', business = '', competitors = [], seeds = [], country = '', locale = '' } = {}) {
  const parts = [
    `Industry: ${industry || 'pet industry'}`,
    business ? `Business description: ${business}` : 'Business description: (not provided)',
    `Target market: ${country || 'global'}${locale ? ` (${locale})` : ''}`,
  ];
  if (competitors && competitors.length) parts.push('Known competitors: ' + competitors.join(', '));
  if (seeds && seeds.length) parts.push('Seed terms the owner already cares about: ' + seeds.join(', '));
  parts.push(
    '\nMine the prompts a real pet owner / buyer would ask an AI engine about this ' +
    'business, its products, comparisons vs competitors, and the category in general. ' +
    "Prefer question form ('What is the best...', 'Is X better than Y for...')."
  );
  return parts.join('\n');
}

/* 官网 geo_discovery._extract_json：从可能带 markdown 围栏的 LLM 回复里尽量提取 JSON。 */
export function extractJson(text) {
  if (!text) return {};
  let t = String(text).trim();
  // 去 ```json ... ``` 围栏
  const m = t.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (m) t = m[1];
  else {
    // 回退：第一个 { 到最后一个 }
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s !== -1 && e !== -1 && e > s) t = t.slice(s, e + 1);
  }
  try { return JSON.parse(t); } catch { return {}; }
}

/* 官网 geo_discovery.to_tracking_prompts：把 discovery 输出扁平成提示词列表（保序去重）。 */
export function toTrackingPrompts(discovery) {
  const out = [];
  for (const q of (discovery?.questions || [])) {
    const p = q?.prompt;
    if (p && typeof p === 'string') out.push(p.trim());
  }
  const seen = new Set(), uniq = [];
  for (const p of out) {
    const k = p.toLowerCase();
    if (!seen.has(k)) { seen.add(k); uniq.push(p); }
  }
  return uniq;
}
