/**
 * 弹窗文案的英文字典。
 *
 * 为什么要单独一批：视图扫描只覆盖 28 个导航页，**弹窗是盲区**。
 * 用户点「新建报价」看到的第一屏就是弹窗，那里有 173 条中文没翻，
 * "英文就英文"就不成立。scripts/i18n-modal-scan.mjs 把 20 个弹窗
 * 逐个打开扫出来的，这批就是它的结果。
 *
 * 键从扫描结果读，不手抄；译文表缺一条就失败，不生成半份字典。
 */
import fs from 'node:fs';

const SCAN = 'scripts/i18n-dom-modal-en.json';
const scan = JSON.parse(fs.readFileSync(SCAN, 'utf8'));
const keys = Object.keys(scan.text);

const TR = {
  /* ── 通用表单词 ── */
  '取消': 'Cancel',
  '币种': 'Currency',
  '标题': 'Title',
  '规格': 'Spec',
  '材质': 'Material',
  '单位': 'Unit',
  '交期（天）': 'Lead time (days)',
  '项目名': 'Project name',
  '域名': 'Domain',
  '品牌': 'Brand',
  '缩略图 URL': 'Thumbnail URL',
  '来源 URL': 'Source URL',
  '占用': 'Reserved',
  'MOQ（数量）': 'MOQ (quantity)',
  'MOA（最小订单金额）': 'MOA (minimum order amount)',
  '阶梯价（数量:单价，逗号分隔）': 'Tier pricing (qty:price, comma separated)',
  '未定': 'TBD',
  '签发日': 'Issue date',
  '等级': 'Grade',
  '负责人': 'Owner',
  '英文名': 'English name',
  '业务类型': 'Business type',
  '单据类型': 'Document type',
  '生成': 'Generate',
  '正在取号…': 'Allocating a number…',
  '+ 加一行': '+ Add a line',

  /* ── GEO 项目 ── */
  '别名（逗号）': 'Aliases (comma separated)',
  '关键词（逗号）': 'Keywords (comma separated)',
  '竞品（逗号）': 'Competitors (comma separated)',
  '定时运行': 'Run on a schedule',
  '间隔（小时）': 'Interval (hours)',

  /* ── 笔记 ── */
  '正文': 'Body',
  '标签（逗号分隔）': 'Tags (comma separated)',
  '关联企业 ID': 'Linked company ID',
  '关联报价': 'Linked quote',
  '关联订单': 'Linked order',
  '置顶': 'Pin',
  '客户/项目/会议笔记': 'Customer / project / meeting notes',
  'Markdown / 纯文本': 'Markdown / plain text',
  '客户, 报价, SOP': 'Customer, quote, SOP',
  '编辑笔记': 'Edit note',

  /* ── OEM ── */
  '新增 OEM（客户品牌 · 我方生产）': 'New OEM (customer brand · we manufacture)',
  '客户企业 ID': 'Customer company ID',
  '模具费承担': 'Tooling cost borne by',
  '客户承担': 'By the customer',
  '我方承担（摊入单价）': 'By us (amortised into unit price)',
  '分摊': 'Split',
  'OEM：客户提供设计、图纸、品牌，我方按图生产。模具与图纸归客户，需在合同里写明。':
    'OEM: the customer provides the design, drawings and brand; we manufacture to drawing. Tooling and drawings belong to the customer — state this in the contract.',
  '创建 OEM': 'Create OEM',
  '猫爬架 OEM': 'Cat tree OEM',
  '客户提供图纸与品牌 logo': 'Customer provides drawings and brand logo',

  /* ── 商品 ── */
  '编辑现货': 'Edit stock item',
  '产品名': 'Product name',
  '公司 ID（可选）': 'Company ID (optional)',
  '市场（逗号分隔）': 'Markets (comma separated)',
  '含电子/电池': 'Contains electronics / battery',
  '尼龙/金属扣/反光条': 'Nylon / metal buckle / reflective strip',

  /* ── 测试要求 / 验厂 ── */
  '新增测试要求': 'New test requirement',
  '测试项目': 'Test item',
  '样品数量': 'Sample quantity',
  '客户名/渠道': 'Customer name / channel',
  '覆盖型号': 'Covers models',
  '覆盖颜色': 'Covers colours',
  '工厂名': 'Factory name',
  '审核机构': 'Auditing body',
  'CAP/备注': 'CAP / notes',
  '合作工厂 A': 'Partner factory A',
  'BSCI / Sedex / 质量 / 反恐': 'BSCI / Sedex / quality / C-TPAT',

  /* ── 信源 ──
     这三段被 <code> 从中间切断，各自是一个独立的文本节点。
     英文语序跟中文不同，但节点之间隔着标签挪不动，
     所以按"拼起来能读通"来写，而不是逐段直译。 */
  '地址要填能给出一串条目的地方：RSS/Atom 最好（':
    'Use an address that returns a list of entries — RSS/Atom is best (',
  '），也可以填栏目的列表页。填成':
    '); a section listing page works too. An address like',
  '这种首页，采回来只会是一条官网标题。':
    'returns nothing but the homepage title.',
  '来源名称 *': 'Source name *',
  '网址 *': 'URL *',
  '新闻媒体': 'News media',
  '协会/机构': 'Association / institution',
  '市场/研究': 'Market / research',
  '企业站点': 'Company site',
  '展会活动': 'Trade show / event',
  'Tier 1（权威）': 'Tier 1 (authoritative)',
  'Tier 3（补充）': 'Tier 3 (supplementary)',
  '采集间隔（分钟）': 'Fetch interval (minutes)',
  '试抓': 'Test fetch',
  '先保存再试抓': 'Save first, then test fetch',

  /* ── 展会 ── */
  '新建展会': 'New trade show',
  '展会名称 *': 'Show name *',
  '届次': 'Edition',
  '展区 / 品类': 'Hall / category',
  '开始': 'Start',
  '结束': 'End',
  '场馆': 'Venue',
  '广交会 / Global Pet Expo': 'Canton Fair / Global Pet Expo',
  '第140届': '140th',
  '广州': 'Guangzhou',
  '广交会展馆 A 区': 'Canton Fair Complex, Hall A',

  /* ── 商机 ── */
  '新建商机': 'New opportunity',
  '客户名是唯一必填项。商机不依赖企业库——没进企业库的客户也能先建商机。':
    'Only the customer name is required. An opportunity does not depend on the company library — you can open one for a customer that is not in it yet.',
  '客户名称 *': 'Customer name *',
  '我自己': 'Myself',
  '询盘 / 需求': 'Inquiry / requirement',
  '下一步': 'Next step',
  '创建商机': 'Create opportunity',
  '产品、数量、目标价、Incoterm、认证。空着就进不了「报价中」。':
    'Product, quantity, target price, Incoterm, certifications. Leave it empty and the deal cannot move to Quoting.',
  '发澄清邮件问清 SKU / 数量': 'Send a clarification email to confirm SKU / quantity',

  /* ── 客户 ── */
  '新建客户': 'New customer',
  '客户名称': 'Customer name',
  '当地语言名': 'Local-language name',
  '国家名': 'Country name',
  '地址': 'Address',
  '品类（逗号分隔）': 'Categories (comma separated)',
  '上海宠幸宠物用品有限公司': 'Shanghai Chongxing Pet Supplies Co., Ltd.',
  '上海市松江区九亭镇涞坊路1000号': 'No. 1000 Laifang Road, Jiuting Town, Songjiang District, Shanghai',
  '品牌商 / 进口商 / 批发商': 'Brand owner / importer / wholesaler',

  /* ── 单证 ── */
  '单据类型': 'Document type',
  '手工指定单号（客户给了 PO 号才勾）':
    'Set the number manually (only when the customer gave you a PO number)',
  '单号由系统按「前缀-日期-当天流水」自动发放，同一天连开几张也不会撞号。\n    金额与币种取报价单，开单后可在报价详情里下载或预览 PDF。':
    'The number is issued automatically as PREFIX-DATE-daily sequence, so several documents on the same day never collide.\n    Amount and currency come from the quote; once created you can preview or download the PDF from the quote detail.',
  '生成合同': 'Create contract',
  'SALES CONTRACT 销售合同': 'SALES CONTRACT',
  'PO 采购订单（客户下的单）': 'PO — purchase order (placed by the customer)',
  '生成发票': 'Create invoice',
  'PI 形式发票（收定金）': 'PI — proforma invoice (for the deposit)',
  'CI 商业发票（清关 / 尾款）': 'CI — commercial invoice (customs / balance)',

  /* ── 供应商 ── */
  '新建供应商档案': 'New supplier profile',
  '供应商名称 *': 'Supplier name *',
  '档案类型': 'Profile type',
  '贸易商': 'Trader',
  '工贸一体': 'Manufacturer-trader',
  '成立年份': 'Founded',
  '网站': 'Website',
  '保存档案': 'Save profile',
  '例：宁波某某宠物用品有限公司': 'e.g. Ningbo XX Pet Supplies Co., Ltd.',
  '宁波': 'Ningbo',

  /* ── 供应商报价 ── */
  '新建供应商报价': 'New supplier quote',
  '供应商 *': 'Supplier *',
  '报价单号': 'Quote no.',
  '报价日': 'Quote date',
  '有效期至': 'Valid until',
  '账期条款': 'Payment terms',
  '明细行（单价 4 位小数；起订量必填，档位数量可留空）':
    'Line items (unit price to 4 decimals; MOQ required, tier quantities optional)',
  '品名': 'Item name',
  '起订量': 'MOQ',
  '档位数量': 'Tier quantity',
  '单价': 'Unit price',
  '保存报价': 'Save quote',
  '30% 定金 + 70% 见提单副本': '30% deposit + 70% against B/L copy',
  '品名 *': 'Item name *',
  '档位': 'Tier',

  /* ── 船务 ── */
  '新建船务': 'New shipment',
  '海运': 'Sea',
  '空运': 'Air',
  '铁路': 'Rail',
  '陆运': 'Road',
  '柜型': 'Container type',
  '订舱号 / SO': 'Booking no. / SO',
  '船司': 'Carrier',
  '货代': 'Forwarder',
  '起运港': 'Port of loading',
  '目的港': 'Port of discharge',
  '海运费': 'Ocean freight',
  '附加费': 'Surcharges',
  '保险': 'Insurance',
  '目的港费用': 'Destination charges',
  '装箱明细': 'Packing details',
  '箱规来自工厂装箱单；数量 ÷ 每箱数量 = 箱数':
    'Carton specs come from the factory packing list; quantity ÷ units per carton = cartons',
  '每箱数量': 'Units per carton',
  'm³ / 箱': 'm³ / carton',
  'kg / 箱': 'kg / carton',
  '重新计算': 'Recalculate',
  '选柜型后自动算箱数、体积与利用率':
    'Carton count, volume and utilisation are calculated once a container type is chosen',
  '创建船务': 'Create shipment',
  '每箱': 'per carton',
  'm³/箱': 'm³/carton',
  'kg/箱': 'kg/carton',

  /* ── GEO ── */
  '新建 GEO 项目': 'New GEO project',
  '编辑 GEO 项目': 'Edit GEO project'
};

const missing = keys.filter((k) => !(k in TR));
const unused = Object.keys(TR).filter((k) => !keys.includes(k));
if (missing.length) {
  console.error(`✗ ${missing.length} 条弹窗文案没有译文：`);
  for (const m of missing) console.error('    ' + JSON.stringify(m));
  process.exit(1);
}
if (unused.length) {
  console.error(`✗ ${unused.length} 条译文对不上扫描结果：`);
  for (const u of unused) console.error('    ' + JSON.stringify(u));
  process.exit(1);
}

const obj = {};
for (const k of keys) obj[k] = TR[k];

const block = `

/* ══════════════════════════════════════════════════════════════════════
 * 批次 6：弹窗表单文案。
 *
 * 视图扫描扫不到弹窗 —— 用户点「新建报价」看到的第一屏就是弹窗，
 * 那里原来有 173 条中文，等于没翻完。这批由 scripts/i18n-modal-scan.mjs
 * 把 20 个弹窗逐个打开扫出来，键不手抄。
 *
 * 里面有 3 条是被 <code> 从中间切断的碎片（信源地址那段说明）。
 * 节点之间隔着标签挪不动，所以按"拼起来能读通"写，不是逐段直译。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, ${JSON.stringify(obj, null, 2)});
`;

fs.appendFileSync('app/public/i18n-dict.js', block, 'utf8');
console.log(`✓ 追加 ${keys.length} 条弹窗文案译文`);
