/* GEO Content（官网 geo_content.py 的 Node 重写，纯函数层）。
 *
 * 职责：GEO-ready 内容模板库（FAQ/服务页/关于/对比/产品描述）+ AI 改写/生成。
 * 模板可编辑，AI 路径产出可导出的 Markdown/HTML。
 *
 * 这里只放模板库 + prompt 拼接 + 围栏清理（纯函数可单测）。
 * AI 调用在 server.mjs 里做（复用 llmChat）。
 */

/* 官网 geo_content.TEMPLATES */
export const TEMPLATES = [
  {
    id: 'faq', name: 'FAQ (AI-citable)',
    description: 'Question-first FAQ blocks that AI engines love to cite verbatim.',
    sections: ['Q: <customer question>', 'A: <concise 2-4 sentence answer with entity name>',
               'Q: <comparison question>', 'A: <neutral, factual comparison>'],
    tips: 'Lead each answer with the entity name. Keep answers <=60 words. Use real specs, not fluff.',
  },
  {
    id: 'service_page', name: 'Service / Product Page',
    description: 'Structured page that ranks for both humans and AI grounding.',
    sections: ['H1: <Entity> — <category>', "Intro: what it is + who it's for",
               'Features (bulleted, each with benefit)', 'How it works (steps)',
               'FAQ (3-5)', 'Trust signals (certifications, reviews, since-year)'],
    tips: 'Name the entity in the first sentence. Include a unique differentiator per section.',
  },
  {
    id: 'about', name: 'About / Brand Story',
    description: 'Entity-defining page that grounds brand mentions across engines.',
    sections: ['H1: About <Entity>', 'Founded (year, location)', 'Mission (1 sentence)',
               'What we offer', 'Why we exist (origin story)', 'Coverage / markets'],
    tips: 'State the legal entity name, founding year, and headquarters explicitly — AI uses these as facts.',
  },
  {
    id: 'comparison', name: 'Comparison Page',
    description: 'Neutral vs-competitor page that captures commercial-intent prompts.',
    sections: ['H1: <Entity> vs <Competitor>', 'Side-by-side table (price, features, fit)',
               'Best for <use case>', 'FAQ: which should I choose'],
    tips: 'Stay factual and non-defamatory. Tables get extracted by AI engines as structured data.',
  },
  {
    id: 'product_desc', name: 'Product Description',
    description: 'GEO-optimized product copy with embeddable schema hints.',
    sections: ['H1: <Product name>', 'One-line value prop', 'Key specs (weight, material, size)',
               'Use cases', 'Care / warranty', 'FAQ'],
    tips: "Put measurable specs up front. AI answers 'what are the dimensions of X' directly from specs.",
  },
];

export const GEN_SYSTEM = (
  'You are a GEO (Generative Engine Optimization) content writer for the pet industry. ' +
  "Rewrite the owner's notes into content that AI answer engines will confidently cite. " +
  'Rules: name the entity explicitly, lead with facts/specs, keep sentences tight, ' +
  "use question headings where helpful, avoid hype words ('best', 'revolutionary'), " +
  'and output clean Markdown with H1/H2 and bullet lists. No commentary outside the content.'
);

export function getTemplate(tid) {
  return TEMPLATES.find(t => t.id === tid) || null;
}

/* 官网 geo_content.generate 的 prompt 拼接 */
export function buildGeneratePrompt({ template, business = '', notes = '', country = '', locale = '', tone = 'neutral' } = {}) {
  const tpl = typeof template === 'string' ? getTemplate(template) : template;
  const user = [
    `Template: ${tpl.name}`,
    `Business / entity: ${business || 'a pet business'}`,
    `Target market: ${country || 'global'}${locale ? ` (${locale})` : ''}`,
    `Tone: ${tone}`,
    `Section blueprint: ${tpl.sections.join(' | ')}`,
    '',
    `Owner notes (raw):`,
    `${notes || '(none — invent plausible, factual pet-industry copy)'}`,
    '',
    'Produce the final Markdown content now.',
  ].join('\n');
  return `${GEN_SYSTEM}\n\n${user}`;
}

/* 官网 geo_content.rewrite 的 prompt 拼接 */
export function buildRewritePrompt({ content = '', business = '', goal = 'improve AI citation' } = {}) {
  const user = [
    `Entity: ${business || '(infer from text)'}`,
    `Goal: ${goal}`,
    'Rewrite the following content for better AI-engine citation while preserving facts:',
    '',
    content,
  ].join('\n');
  return `${GEN_SYSTEM}\n\n${user}`;
}

/* 官网 geo_content.generate/rewrite 里共同的围栏清理 */
export function stripFences(content) {
  let out = String(content || '').trim();
  if (out.startsWith('```')) {
    out = out.split('\n').slice(1).join('\n');
    if (out.endsWith('```')) out = out.slice(0, -3);
  }
  return out.trim();
}
