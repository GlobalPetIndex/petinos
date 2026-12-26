/* 商品名的展示清洗。
 *
 * 背景：库里同时存着渠道标记，例如
 *   `52" Cat Tree Tower, Light Gray | JFPS Dropship`
 * 这串东西是内部用来区分渠道的，不该出现在客户看到的报价单 / PI / 合同 DESC 列上。
 *
 * 为什么只在末尾、且只认白名单词汇才剥：
 *   商品名里 `|` 也用来分隔规格，`Pet Bed | Large` 是正当写法。
 *   一律按 `|` 截断会把型号截掉，这比留着渠道标记更糟 —— 客户拿到看不懂的品名。
 *   所以只剥「竖线后恰好是渠道标记」的情况，其余原样返回。
 */

/** 竖线后允许被剥掉的渠道标记（大小写不敏感，允许中间多空格）。 */
const CHANNEL_TAIL = /^(jfps?|jfp)(\s+(dropship|wholesale|retail|b2b|b2c|catalog|us|eu|uk))?$/i;

/**
 * 去掉商品名末尾的渠道标记。
 * @param {string} name
 * @returns {string} 清洗后的名称；不是渠道标记就原样返回（只做 trim）
 */
export function stripChannelTag(name) {
  const raw = String(name ?? '').replace(/｜/g, '|').trim();
  if (!raw) return '';
  const i = raw.lastIndexOf('|');
  if (i < 0) return raw;
  const tail = raw.slice(i + 1).trim();
  if (!CHANNEL_TAIL.test(tail)) return raw;
  const head = raw.slice(0, i).trim();
  /* 剥完不能为空：万一商品名就是 "| JFPS Dropship" 这种脏数据，
     宁可留下原文让业务看见，也不要返回空串让单证上出现空白品名。 */
  return head || raw;
}
