/**
 * 生成英文模式的最后一批字典：种子业务数据。
 *
 * 键一律从 scripts/i18n-dom-en.json 里读，绝不手抄 ——
 * 字典是逐字精确匹配，手抄错一个标点就等于没翻，而且不报错。
 * 译文表里缺哪条就直接失败，不许"生成一个少几条的字典"。
 */
import fs from 'node:fs';

const EN = JSON.parse(fs.readFileSync('scripts/i18n-dom-en.json', 'utf8'));
const residual = [...new Set([...Object.keys(EN.text), ...Object.keys(EN.attr)])];

/* 已经改源码消掉的，不该再进字典（否则验证器会报"键在屏幕上找不到"） */
const MOVED_TO_SOURCE = new Set(['中文', 'Language / 语言']);

const TR = {
  '简体中文': 'Simplified Chinese',

  /* ── 商品名 ── */
  '反光尼龙胸背': 'Reflective nylon harness',
  'LED 发光胸背': 'LED light-up harness',
  '可折叠旅行碗': 'Collapsible travel bowl',
  '多点训练胸背': 'Multi-point training harness',
  '反光尼龙牵引绳': 'Reflective nylon leash',
  '猫爬架 OEM 项目': 'Cat tree OEM project',
  '宠物用品目录 2026Q4': 'Pet supplies catalogue 2026Q4',
  '反光尼龙胸背 HARNESS-001': 'Reflective nylon harness HARNESS-001',

  /* ── 材质与规格 ── */
  '尼龙/PCBA/LED/锂电池': 'Nylon / PCBA / LED / lithium battery',
  'PP/硅胶': 'PP / silicone',
  '尼龙织带/金属扣/反光条': 'Nylon webbing / metal buckle / reflective strip',
  '客户要求 EN71/REACH，剑麻+板材': 'Customer requires EN71/REACH; sisal + board',
  '500ml，灰/绿': '500ml, grey / green',
  'S/M/L，黑/蓝/红': 'S/M/L, black / blue / red',
  'S/M/L，黑': 'S/M/L, black',

  /* ── 公司 / 展会 / 文件 ── */
  '合作工厂 A（匿名）': 'Partner factory A (anonymous)',
  '合作工厂 B（匿名）': 'Partner factory B (anonymous)',
  '温州宠爱宠物用品有限公司': "Wenzhou Chong'ai Pet Supplies Co., Ltd.",
  '义乌 XX 进出口有限公司': 'Yiwu XX Import & Export Co., Ltd.',
  '北苑街道机场路 588 号 3 号楼': 'Bldg 3, No. 588 Airport Road, Beiyuan Subdistrict',
  '第140届 广交会': '140th Canton Fair',
  '广州 · China · 广交会展馆（琶洲）': 'Guangzhou · China · Canton Fair Complex (Pazhou)',
  '第140届广交会_宠物用品展区_GPI全量名录_232家.xlsx':
    'CantonFair-140_pet-supplies_GPI-full-list_232.xlsx',

  /* ── 客户备注 / 日历事件 / 待办 ── */
  '客户反馈价格偏高，准备第二档阶梯价': 'Customer says the price is high; preparing a second volume tier',
  '确认 PI 与 30% 定金条款': 'Confirm the PI and the 30% deposit terms',
  '客户认可质量，要求下批改黑色': 'Customer approved the quality and wants black for the next batch',
  '异常：甩柜：原船爆舱，顺延一周，客户已口头同意':
    'Exception: rolled — the original vessel was overbooked, pushed back a week, customer agreed verbally',
  'Acme Pet Nutrition 视频会议': 'Acme Pet Nutrition video call',
  'Acme Pet Nutrition 项目笔记': 'Acme Pet Nutrition project notes',
  'SO-2025-0110 验货': 'SO-2025-0110 inspection',
  'T4 排查便签': 'T4 triage note',
  '15:00 Acme Pet Nutrition 视频会议': '15:00 Acme Pet Nutrition video call',
  '10:00 SO-2025-0110 验货': '10:00 SO-2025-0110 inspection',
  '09:00 BSCI 报告到期': '09:00 BSCI report due',
  'Acme Pet Nutrition 视频会议 · 会议 · 11/02 15:00': 'Acme Pet Nutrition video call · meeting · 11/02 15:00',

  /* ── 单据 / 报告摘要 ── */
  '合作工厂 B（匿名） · 验厂报告 · 客户审核':
    'Partner factory B (anonymous) · audit report · customer review',
  'LED 发光胸背 · 检测报告 · BV': 'LED light-up harness · test report · BV',
  'DYE-02 染料批次延期 2 天，ETD 可能从 11/18 推迟到 11/20':
    'DYE-02 dye lot delayed 2 days; ETD may slip from 11/18 to 11/20',
  'LEASH-014 缺 REACH 报告，PL 无法签发':
    'LEASH-014 is missing the REACH report; the packing list cannot be issued',
  '毛利 22.4%，低于目标 24%（底线 20%）': 'Margin 22.4%, below the 24% target (20% floor)',

  /* ── 项目笔记：原文里的 \n 是**字面的两个字符**（服务端数据多转义了一层），
        屏幕上真的会显示 \n\n。译文照原样保留这两个字符，先不在这里改显示逻辑。 ── */
  '客户对猫爬架系列感兴趣，优先确认 EN71/REACH 与包装刀版。\\n\\n下一步：\\n- 寄 3 个参考款\\n- 确认目标价与 MOQ\\n- 约下周视频会议':
    'Customer is interested in the cat tree range; confirm EN71/REACH and the packaging die-line first.\\n\\nNext:\\n- Send 3 reference models\\n- Confirm target price and MOQ\\n- Book a video call next week'
};

/* 审计日志行 `单号 · 角色 · {…json…}` 交给模式表处理：
   整条写进字典会在数据一变就失效，而 JSON 的结构是稳定的。 */
const PATTERN_HANDLED = /^[A-Z]{1,3}-[\w-]+ · \w+ · \{/;

const todo = residual.filter((k) => !MOVED_TO_SOURCE.has(k) && !PATTERN_HANDLED.test(k));
const missing = todo.filter((k) => !(k in TR));
if (missing.length) {
  console.error(`✗ 还有 ${missing.length} 条没有译文，不能生成半份字典：`);
  for (const m of missing) console.error('    ' + JSON.stringify(m));
  process.exit(1);
}
const unused = Object.keys(TR).filter((k) => !todo.includes(k));
if (unused.length) {
  console.error(`✗ 有 ${unused.length} 条译文对不上扫描结果（原文已变或拼错）：`);
  for (const u of unused) console.error('    ' + JSON.stringify(u));
  process.exit(1);
}

const obj = {};
for (const k of todo) obj[k] = TR[k];

const block = `

/* ══════════════════════════════════════════════════════════════════════
 * 批次 5：种子业务数据。
 *
 * 这一批不是"界面文案"，是演示租户里的记录：商品名、公司名、客户备注、
 * 日历事件标题、单据摘要。放进字典是因为用户要求英文界面不许出现中文 ——
 * 露一行中文商品名，整页就白翻了。
 *
 * 真正的客户数据不走这里：用户自己录的商品/客户用什么语言由用户决定，
 * 机器不该替他翻译、更不该改他的记录。
 *
 * 键由 scripts/i18n-dom-en.json 直接生成（不手抄），故用双引号：
 * 手写单引号稍不注意就会把原文里的反斜杠转义掉，而字典是逐字匹配。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, ${JSON.stringify(obj, null, 2)});
`;

const P = 'app/public/i18n-dict.js';
fs.appendFileSync(P, block, 'utf8');
console.log(`✓ 追加 ${todo.length} 条种子数据译文`);
