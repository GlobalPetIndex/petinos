/* Column mapping: which spreadsheet column means what.
 *
 * Two passes, in this order, and the order is the point:
 *
 *   1. rules — a header dictionary plus value-shape inference (a column whose
 *      every cell is a URL is the website column whatever it is called).
 *      Deterministic, instant, works offline, and covers the large majority of
 *      real exports.
 *   2. model — only for headers the rules could not place, or placed with low
 *      confidence. Sending a 20-column sheet to an LLM when 18 columns are
 *      obviously 国家/公司名称 is slow, costs tokens, and adds a failure mode
 *      for no gain.
 *
 * The model proposes; this file decides. Every proposed index is bounds-checked
 * and every field name is checked against the allowlist, because a model that
 * returns {"mapping":{"name":99}} must not become a crash on row 1.
 */
'use strict';

export const FIELDS = [
  'name', 'name_en', 'name_local', 'country', 'province', 'city', 'address',
  'website', 'email', 'phone', 'contact_name', 'contact_title',
  'categories', 'business_type', 'description', 'description_en',
  'founded_year', 'founder', 'employee_count', 'annual_revenue', 'certifications',
  'brand', 'logo_url', 'customer_refs', 'export_countries', 'source_url', 'note'
];

export const FIELD_LABEL = {
  name: '公司名称', name_en: '英文名称', name_local: '本地名称/品牌名',
  country: '国家', province: '省/州', city: '城市', address: '详细地址',
  website: '网站', email: '邮箱', phone: '电话',
  contact_name: '联系人', contact_title: '联系人职位',
  categories: '品类/产品', business_type: '企业类型', description: '简介（中文）',
  description_en: '简介（英文）', founded_year: '成立年份', founder: '创始人',
  employee_count: '员工人数', annual_revenue: '营收',
  certifications: '认证', brand: '品牌', logo_url: 'Logo',
  customer_refs: '合作客户', export_countries: '出口国家',
  source_url: '数据来源', note: '备注'
};

/* Header dictionary. Keys are matched after lowercasing and stripping spaces,
 * punctuation and the common 「(必填)」-style suffixes real templates carry. */
const HEADER_SYNONYMS = {
  name: ['公司名称', '公司名', '企业名称', '企业名', '客户名称', '供应商名称', '单位名称', '厂商名称',
    'company', 'companyname', 'company_name', 'name', 'account', 'accountname', 'organization', 'org',
    '企业', '商家名称', '店铺名称', 'buyer', 'buyername',
    // 「Company / Brand」这类合并表头归一后是 companybrand
    'companybrand', 'company/brand', '公司品牌', '企业品牌名'],
  name_en: ['英文公司名称', '英文名称', '英文名', 'companynameen', 'englishname', 'nameen', 'company_en'],
  name_local: ['企业品牌', '品牌名', '本地名称', 'localname', 'brandname', 'tradename'],
  country: ['国家', '国别', '所在国家', 'country', 'nation', 'countryregion', '国家地区', '国家/地区'],
  province: ['省份', '省', '州', '所在省', 'province', 'state', 'region', '省份/州'],
  // 「省份城市」这类合并列归给 city。normalizeRow 会把「省, 市」拆开，因此不需要
  // 单独的合字段；把它放进 province 反而会丢掉城市。
  city: ['城市', '市', '所在城市', '省份城市', '省市', 'city', 'town', '所在地', 'provincecity'],
  address: ['详细地址', '地址', '公司地址', 'address', 'address1', 'street', 'fulladdress', '注册地址'],
  website: ['网站', '官网', '网址', '公司网站', 'website', 'web', 'url', 'site', 'homepage', '公司网址'],
  email: ['邮箱', '电子邮箱', '邮件', 'email', 'emailaddress', 'mail', 'e-mail'],
  phone: ['联系方式', '电话', '联系电话', '手机', 'phone', 'tel', 'telephone', 'mobile', 'contact', 'contactinfo'],
  contact_name: ['联系人', '姓名', '对接人', 'contactname', 'contactperson', 'person'],
  contact_title: ['职位', '职务', 'title', 'jobtitle', 'position'],
  categories: ['品类', '产品', '主营产品', '经营范围', 'category', 'categories', 'product', 'products',
    'mainproducts', 'industry', '主营品类/产品类别', '主营品类', '产品类别', '主营产品类别',
    '产品分类', '品类/产品'],
  business_type: ['企业类型', '公司类型', '类型', 'businessstype', 'businesstype', 'type', 'companytype'],
  description: ['企业简介', '公司简介', '简介', 'description', 'about', 'profile', 'companyprofile', 'introduction'],
  description_en: ['英文简介', 'descriptionen', 'englishdescription', 'abouten'],
  founded_year: ['创立年份', '成立年份', '成立时间', '成立日期', '注册年份', '注册日期', '创立时间',
    'founded', 'foundedyear', 'foundingdate', 'dateoffoundation', 'established', 'establisheddate',
    'yearfounded', 'inception', 'registrationdate'],
  founder: ['创始人', '创办人', 'founder', 'founders', 'owner'],
  employee_count: ['员工人数', '人数', '员工数', '规模', 'employees', 'employeecount', 'staff', 'headcount', 'companysize'],
  annual_revenue: ['营收', '年营收', '营业额', 'revenue', 'annualrevenue', 'turnover', 'sales'],
  certifications: ['认证', '资质', '证书', 'certification', 'certifications', 'certificates', 'quality'],
  brand: ['品牌', 'brand', 'brands', 'ownbrand'],
  logo_url: ['公司logo', 'logo', 'logourl', '公司标志'],
  customer_refs: ['合作客户', '客户', '主要客户', 'customers', 'clients', 'keycustomers'],
  export_countries: ['出口国家', '出口国', '出口市场', 'exportcountries', 'exports', 'markets'],
  source_url: ['数据来源', '来源', 'source', 'sourceurl', 'reference'],
  note: ['备注', '说明', 'note', 'notes', 'remark', 'remarks', 'comment']
};

function normHeader(h) {
  return String(h || '')
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')   // 「网站(必填)」
    .replace(/[\s_\-·•:：*]+/g, '')
    .trim();
}

const SYN_INDEX = (() => {
  const m = new Map();
  for (const [field, list] of Object.entries(HEADER_SYNONYMS)) {
    for (const s of list) {
      const k = normHeader(s);
      if (!m.has(k)) m.set(k, field);
    }
  }
  return m;
})();

/* Value-shape inference. This is what saves a sheet whose headers are in a
 * language or wording the dictionary missed: the content still gives it away. */
function sniffColumn(values) {
  const vals = values.filter(v => v != null && String(v).trim() !== '').slice(0, 40).map(String);
  if (vals.length < 3) return null;
  // Takes a predicate, not a RegExp: the call sites need `flat(v)` first, and
  // the first version of this helper mixed the two, which only crashed on
  // sheets where a column reached this path at all.
  const ratio = (pred) => vals.filter(pred).length / vals.length;
  const flat = (v) => v.replace(/[\u200b-\u200f\s]/g, '');

  if (ratio(v => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(flat(v))) > 0.6) return 'email';
  if (ratio(v => /^(https?:\/\/|www\.)\S+$/i.test(flat(v))) > 0.5) return 'website';
  if (ratio(v => /^[+(]?[\d\s()+\-.]{7,}$/.test(v) && v.replace(/\D/g, '').length >= 7) > 0.6) return 'phone';
  // Excel 日期序列号：41858 = 2014-08-15。真实样本里「成立日期」整列都是这个形态，
  // 而它长得像 5 位整数，第一版把它当成了员工人数。
  if (ratio(v => /^\d{5}$/.test(v) && Number(v) >= 20000 && Number(v) <= 60000) > 0.7) return 'founded_year';
  if (ratio(v => /^(1[89]\d{2}|20\d{2})(年|\/|$)/.test(v)) > 0.6) return 'founded_year';
  // 这里刻意不再按「纯数字」推断 employee_count：门店数、SKU 数、编号都会中招，
  // 而这类错配一旦写进档案，比留空难发现得多。宁可让用户手点一下。
  return null;
}

/* 这些表头即使内容像年份，也不能当成成立年份：它们是数量/编号/日期以外的度量。 */
const NOT_A_DATE_HEADER = /(count|数量|门店|库存|qty|amount|code|编号|邮编|zip|postcode|sku|员工|employees|revenue|营收)/i;

/** Rules-only pass. Returns per-field index plus how confident we are. */
export function ruleMap(headers, bodyRows) {
  const mapping = {};
  const confidence = {};
  const source = {};
  const taken = new Set();

  headers.forEach((h, i) => {
    const field = SYN_INDEX.get(normHeader(h));
    if (!field || mapping[field] != null) return;
    mapping[field] = i;
    confidence[field] = 0.9;
    source[field] = 'header';
    taken.add(i);
  });

  // Value shapes fill the gaps and can rescue a mis-named column.
  headers.forEach((h, i) => {
    if (taken.has(i)) return;
    const col = bodyRows.slice(0, 60).map(r => (r.cells ? r.cells[i] : r[i]));
    let field = sniffColumn(col);
    // 表头自己已经说明是数量/编号时，不要凭内容猜成日期或年份。
    if (field === 'founded_year' && NOT_A_DATE_HEADER.test(String(h || ''))) field = null;
    if (!field || mapping[field] != null) return;
    mapping[field] = i;
    confidence[field] = 0.6;
    source[field] = 'values';
    taken.add(i);
  });

  const unmappedHeaders = headers
    .map((h, i) => ({ index: i, header: h }))
    .filter(x => !taken.has(x.index) && String(x.header || '').trim() !== '');

  return { mapping, confidence, source, unmappedHeaders };
}

const AI_SYSTEM = `你是数据清洗助手。用户会上传一份企业名录表格的列名和几行样例值。
你的任务是判断每一列对应哪个标准字段。

可选标准字段（只能从中选，不能自创）：
${FIELDS.map(f => `- ${f}: ${FIELD_LABEL[f]}`).join('\n')}

规则：
1. 只输出 JSON，不要解释，不要 markdown 代码块。
2. 格式：{"columns":[{"header":"原始列名","field":"标准字段或 null","confidence":0到1}],"notes":"一句话说明"}
3. 无法判断的列 field 用 null，不要猜。
4. 一个标准字段最多分配给一列；若有多列相似，选最精确的那一列。
5. 列名是中文或英文都按语义判断，不要按字面。`;

function buildUserPrompt(headers, sampleRows) {
  const lines = headers.map((h, i) => {
    const samples = sampleRows
      .slice(0, 4)
      .map(r => (r.cells ? r.cells[i] : r[i]))
      .map(v => String(v ?? '').trim())
      .filter(v => v && v !== '未公开')
      .slice(0, 3)
      .map(v => (v.length > 60 ? v.slice(0, 60) + '…' : v));
    return `${i}. 「${h}」 样例: ${samples.map(s => JSON.stringify(s)).join(' / ') || '(空)'}`;
  });
  return `表格共 ${headers.length} 列：\n${lines.join('\n')}`;
}

function stripFence(s) {
  return String(s || '')
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

/** Ask the model to place the remaining columns.
 *  `llm` is the sidecar's llmChat(messages) -> {text}. It may throw; callers
 *  treat that as "no model available" and keep the rules result. */
export async function aiMap(headers, sampleRows, llm, { timeoutMs = 45000 } = {}) {
  const messages = [
    { role: 'system', content: AI_SYSTEM },
    { role: 'user', content: buildUserPrompt(headers, sampleRows) }
  ];
  const call = llm(messages, { temperature: 0.1, maxTokens: 900 });
  const res = await Promise.race([
    call,
    new Promise((_, rej) => setTimeout(() => rej(new Error('模型响应超时')), timeoutMs).unref?.())
  ]);
  const text = typeof res === 'string' ? res : res?.text;
  let parsed;
  try {
    parsed = JSON.parse(stripFence(text));
  } catch {
    throw new Error('模型返回的不是合法 JSON');
  }
  const cols = Array.isArray(parsed?.columns) ? parsed.columns : [];
  const out = { mapping: {}, confidence: {}, notes: parsed?.notes || null, rejected: [] };
  const used = new Set();
  for (const c of cols) {
    const header = String(c?.header ?? '').trim();
    const field = c?.field == null ? null : String(c.field).trim();
    if (!field || field === 'null') continue;
    if (!FIELDS.includes(field)) { out.rejected.push(`${header} -> ${field}（未知字段）`); continue; }
    if (used.has(field)) { out.rejected.push(`${header} -> ${field}（重复字段）`); continue; }
    // Match by header text, never by model-supplied index: models hallucinate
    // offsets, and an off-by-one here writes a description into the city column.
    const idx = headers.findIndex(h => String(h).trim() === header);
    if (idx < 0) { out.rejected.push(`${header}（列名对不上）`); continue; }
    out.mapping[field] = idx;
    out.confidence[field] = Math.max(0, Math.min(1, Number(c.confidence) || 0.5));
    used.add(field);
  }
  return out;
}

/** Full pass: rules first, model only for what is left.
 *  Returns a mapping whose `source` map says who decided each field, so the UI
 *  can show "由规则识别 / 由模型识别 / 手动指定" instead of a black box. */
export async function mapColumns({ headers, rows, llm, allowModel = true, modelTimeoutMs = 45000 }) {
  const rules = ruleMap(headers, rows);
  const result = {
    mapping: { ...rules.mapping },
    confidence: { ...rules.confidence },
    source: Object.fromEntries(Object.keys(rules.mapping).map(k => [k, rules.source[k]])),
    unmappedHeaders: rules.unmappedHeaders,
    modelUsed: false,
    modelNotes: null,
    modelError: null,
    rejected: []
  };

  const hasName = result.mapping.name != null;
  const worthAsking = allowModel && llm && (result.unmappedHeaders.length > 0 || !hasName);
  if (!worthAsking) return result;

  try {
    const ai = await aiMap(headers, rows, llm, { timeoutMs: modelTimeoutMs });
    result.modelUsed = true;
    result.modelNotes = ai.notes;
    result.rejected = ai.rejected;
    for (const [field, idx] of Object.entries(ai.mapping)) {
      // Model may only upgrade a field the rules left empty or assigned weakly.
      if (result.mapping[field] != null && (result.confidence[field] ?? 0) >= 0.65) continue;
      // …and it may never point a second field at a column that is already
      // taken. Without this, "E-posta -> note" (a plausible model mistake on a
      // translated header) silently made email and note the same column, so
      // every imported company got its email copied into the notes field.
      const owner = Object.entries(result.mapping).find(([f, j]) => j === idx && f !== field);
      if (owner) {
        result.rejected.push(`${headers[idx]}（该列已用于 ${owner[0]}）`);
        continue;
      }
      result.mapping[field] = idx;
      result.confidence[field] = ai.confidence[field];
      result.source[field] = 'model';
    }
    const usedIdx = new Set(Object.values(result.mapping));
    result.unmappedHeaders = headers
      .map((h, i) => ({ index: i, header: h }))
      .filter(x => !usedIdx.has(x.index) && String(x.header || '').trim() !== '');
  } catch (e) {
    result.modelError = e.message;
  }
  return result;
}
