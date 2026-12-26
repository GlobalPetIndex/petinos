/* 报价明细的 HS 编码解析。
 *
 * 数据来源两处，优先级明确：
 *   1. petinos.products.hs_code  —— 单个 SKU 的确切归类（有则为准）
 *   2. petinos.hs_categories     —— 按品类给的默认归类
 *
 * 为什么不是「一概用品类」：同一品类里能混进不同归类的东西。实测库里
 * `Cat / Litter` 这一类既有 MDF 猫砂盆柜（木家具 9403.60），也有塑料猫砂盆
 * （3924.90）；只用品类映射，塑料盆会被打成木家具的码。
 *
 * 为什么 status 要参与判断：HS 码打错不是排版问题，是查验、补税、退单。
 * 所以只有 `confirmed`（有税则注释 / 海关归类指南 / 裁定 / 申报实例支撑）才允许
 * 印到客户单据上；`proposed` 只在系统里当建议显示，单证上留空。
 * 宁可空着让业务发现，也不打一个看着像真的的错码。
 *
 * 纯函数，不碰数据库 —— 判断规则要能单测（见 app/tests/quote-fields.mjs）。
 */

/** 品类键归一：trim + 小写 + 连续空白压成一个空格。 */
export function normCategory(c) {
  return String(c ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * @param {{hs_code?: string, category?: string}} prod 商品（可能为空对象）
 * @param {Map<string, {hs6?: string, hs_national?: string, status?: string}>} catMap 品类映射，key 已归一
 * @returns {{hs: string, from: 'sku'|'category'|'none', proposal?: string, status?: string}}
 *   hs 为空串表示「单证上不印」；proposal 是待确认的建议码，仅供界面显示。
 */
export function resolveHs(prod, catMap) {
  const own = String(prod?.hs_code ?? '').trim();
  if (own) return { hs: own, from: 'sku' };

  const key = normCategory(prod?.category);
  const row = key && catMap ? catMap.get(key) : null;
  if (!row) return { hs: '', from: 'none' };

  const code = String(row.hs_national || row.hs6 || '').trim();
  if (row.status === 'confirmed' && code) return { hs: code, from: 'category', status: 'confirmed' };
  /* rejected = 明确否掉的归类，不能再当建议推出去，否则界面上又会被人点一次确认 */
  if (row.status === 'rejected') return { hs: '', from: 'none', status: 'rejected' };
  return { hs: '', from: 'none', status: row.status || '', proposal: code };
}

/** 把 hs_categories 的查询结果建成 Map。 */
export function buildHsMap(rows) {
  const m = new Map();
  for (const r of rows || []) {
    const k = normCategory(r.category_key);
    if (k) m.set(k, r);
  }
  return m;
}
