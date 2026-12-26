/**
 * 第三批字典：邮件台 + 之前被漏扫的 8 个弹窗。
 *
 * 这一批的来历值得记一下：弹窗扫描器原来点完按钮**立刻**读 #modal-back，
 * 而邮件台这类弹窗是"先请求再渲染"的，等它打开时检查已经做完了 ——
 * 于是 8 个弹窗一直被当成"没弹出"跳过，报告上写着"20 个弹窗 0 条残留"。
 * 改成轮询等待之后，弹窗中文从 238 条涨到 413 条，英文残留从 0 涨到 148 条。
 * 那 148 条一直存在，只是没人看见。
 *
 * 覆盖判据：扫描结果里的每一条残留都必须能被"精确字典"或"模式表"翻成不含中文的
 * 英文，少一条就 exit 1。缺一条不报错的话，界面会继续夹中文而没人知道。
 */
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const DICT = path.join(HERE, '..', 'app', 'public', 'i18n-dict.js');

/* ── 精确字典 ─────────────────────────────────────────────────────── */
const EN = {
  /* 邮件台 · 视图 */
  '邮件台': 'Mail desk',
  '打开': 'Open',
  '已识别': 'Analyzed',
  '中风险': 'Medium risk',
  '低风险': 'Low risk',
  '高风险': 'High risk',
  '无风险': 'No risk',
  '询价': 'Inquiry',
  '报价回应': 'Quote reply',
  '投诉索赔': 'Complaint',
  '订单变更': 'Order change',
  '物流船务': 'Logistics',
  '付款': 'Payment',
  '垃圾邮件': 'Spam',
  '其他': 'Other',
  '客户来信在这里被识别成「询价 / 投诉 / 付款 / 船务」，高风险会说清原因；回信由模型起草，人工确认后才发出。':
    'Customer mail is classified here as inquiry / complaint / payment / logistics. High-risk items always come with reasons. Replies are drafted by the model and sent only after a human confirms.',
  '从邮箱收信': 'Fetch from mailbox',
  '收件箱': 'Inbox',
  '待确认': 'Awaiting approval',
  '待确认的回复': 'Replies awaiting approval',
  '草稿都停在这里。确认之后才会发出去 —— 已确认的先发，草稿状态的等你过目。':
    'All drafts wait here. Nothing goes out until you confirm: approved ones can be sent, drafts are still waiting for your review.',
  '草稿': 'Draft',
  '已确认': 'Approved',
  '待跟进': 'Follow-ups',
  '不用你去翻：报价发了几天没回、哪笔尾款逾期、哪个工厂交期过了、哪封高风险来信还躺着 —— 都在这儿，每条都带原因。':
    'No digging required: quotes with no reply, overdue balances, factory deadlines that have passed, high-risk mail still sitting there — all here, each with its reason.',
  '来件人': 'From',
  '主题': 'Subject',
  '收到': 'Received',
  '商机分': 'Opportunity',
  '分类': 'Category',
  '关联': 'Linked',
  '状态': 'Status',
  '紧急': 'Urgency',
  '类型': 'Type',
  '对象': 'Item',
  '为什么': 'Why',
  '建议动作': 'Suggested action',
  '来信': 'Mail',
  '报价': 'Quote',
  '收款': 'Payment',
  '生产': 'Production',
  '高': 'High',
  '中': 'Medium',
  '低': 'Low',
  '暂时没有要跟进的事': 'Nothing to follow up right now',
  '报价、收款、生产都按时，来信也都处理完了。': 'Quotes, payments and production are on schedule, and all mail has been handled.',
  '还没有来信': 'No mail yet',
  '点「从邮箱收信」拉一次；没配 IMAP 的话，先把客户邮件原文导进来也能跑完整条链路。':
    'Click "Fetch from mailbox" to pull once. Without IMAP configured, you can still import raw customer mail and run the whole chain.',
  '没有待确认的草稿': 'No drafts awaiting approval',
  '先去收件箱打开一封来信，点「生成回信草稿」。': 'Open a message in the inbox first, then click "Draft a reply".',
  '搜主题 / 发件人 / 摘要': 'Search subject / sender / snippet',
  '刷新': 'Refresh',
  '还没有草稿': 'No draft yet',
  '让模型按这封来信起草，或者你直接写。': 'Let the model draft from this message, or write it yourself.',
  '生成回信草稿': 'Draft a reply',
  '重新识别': 'Re-analyze',
  '忽略这封': 'Ignore this message',
  '来信原文': 'Original message',
  '回信': 'Reply',
  '为什么判为这个风险': 'Why this risk level',
  '保存修改': 'Save changes',
  '仅确认': 'Confirm only',
  '确认并发送': 'Confirm and send',
  '已确认，可直接发送': 'Approved — ready to send',
  '点「确认并发送」＝ 你已过目并同意发出': 'Clicking "Confirm and send" means you have reviewed and approved it',
  '附件': 'Attachments',

  /* 日历 */
  '提前提醒（分钟）': 'Remind ahead (minutes)',
  '客户会议 / 验货 / 报告到期': 'Customer meeting / inspection / report due',

  /* 商品目录 */
  '导入明细': 'Import details',
  '反光尼龙牵引绳 1.5m': 'Reflective nylon leash 1.5m',
  '1.5m / 4 色': '1.5m / 4 colors',
  '不锈钢双碗': 'Stainless steel double bowl',
  '折叠航空箱': 'Folding airline crate',
  '天然橡胶咬胶': 'Natural rubber chew',
  '可拆洗宠物窝': 'Washable pet bed',

  /* 合规 */
  '结果': 'Result',

  /* 商机 */
  '还没填 —— 报价前必须补上': 'Not filled yet — must be added before quoting',
  '停在天数': 'Days in stage',
  '要进「报价中」还差：询盘/需求': 'To enter Quoting, still missing: inquiry / requirements',
  '改派': 'Reassign',
  '标记丢单': 'Mark as lost',
  '推进（需补齐）→ 报价中': 'Advance (needs data) → Quoting',

  /* 样品 */
  '新建样品': 'New sample',
  '来源报价（可选，选了会自动带出客户与 SKU）': 'Source quote (optional — fills in customer and SKU)',
  '（不关联报价，手工填）': '(No quote — enter manually)',
  '报价里的哪一行': 'Which quote line',
  '样品种类': 'Sample type',
  '产前样': 'Pre-production',
  '生产样': 'Production',
  '船样': 'Shipment sample',
  '寄出后回到列表点「标记已寄出」，补上快递单号和日期 —— 没有这两样不能算寄出。':
    'After shipping, go back to the list and click "Mark as sent", then fill in the tracking number and date — without both it does not count as sent.',
  '0 = 免费打样': '0 = free sample',
  '颜色 / 尺寸 / 客户特别要求': 'Color / size / special requests',
  '打印样品单': 'Print sample sheet',
  '改一版': 'New version',
  '客户确认': 'Customer confirmed',
  '登记样品费': 'Record sample fee',
  '挂检测报告': 'Attach test report',
  '寄出': 'Ship',
  '未确认': 'Not confirmed',
  '版本链': 'Version chain',
  '收款（样品费）': 'Received (sample fee)',
  '还没有登记样品费收款。样品费不进订单应收，单独记在这一份样品上。':
    'No sample fee recorded yet. Sample fees are not part of order receivables; they are tracked on this sample only.',
  '检测报告': 'Test report',
  '没有挂报告。产前样送检后在这里挂一份，客户问「哪天送检的」可以直接翻。':
    'No report attached. Attach one here after the pre-production sample is tested, so you can answer "when was it tested" directly.',
  '从报价寄样': 'Send sample from quote',
  '还没寄出，客户不可能确认过': 'Not shipped yet, so the customer cannot have confirmed',

  /* 供应商 / 采购 */
  '联系': 'Contact',
  '已收到': 'Received',
  '定金': 'Deposit',
  '新建采购单': 'New purchase order',
  '登记付款': 'Record payment',

  /* 船务 */
  '船司 / 货代': 'Carrier / forwarder',
  '清关 / 签收': 'Customs / delivery',
  'ETD 距今': 'Days since ETD',
  '装柜': 'Load container',
  '保存明细': 'Save lines',
  '柜型未定': 'Container type not set',
  '目的港 / 合计': 'Destination / total',
  '提单': 'Bill of lading',
  '未放单': 'Not released',
  '放单要留痕：寄给谁、哪个快递单号、客户哪天签收。三个月后客户说没收到时，能拿出来作证的只有这几个字段。':
    'Releasing documents leaves a trail: who it went to, which tracking number, when the customer received it. Three months later, if the customer says it never arrived, these are the only fields that can prove otherwise.',
  '登记放单': 'Record release',

  /* 借用一个字母：技能图标只有 28px，放不下整词。和「看→B 订→O 报→Q 交→D」同一套。 */
  '邮': 'M'
};

/* ── 模式表（带数字的句子，靠捕获组拼） ───────────────────────────── */
const PAT = [
  [/^共 (\d+) 封$/, '$1 messages'],
  [/^已回复 · (\d+)$/, 'Replied · $1'],
  [/^已配置 · (.+)$/, 'Configured · $1'],
  [/^报价 ([A-Z][\w-]*)$/, 'Quote $1'],
  [/^概率 (\d+)%$/, 'Probability $1%'],
  [/^样品详情 · (.+)$/, 'Sample detail · $1'],
  [/^初样 V(\d+)$/, 'Prototype V$1'],
  [/^(.+?)　已付 (.+)$/, '$1 paid $2'],
  [/^欠款 (.+)$/, 'Outstanding $1'],
  [/^报价 (\d+) 张$/, '$1 quotes'],
  [/^采购单 (\d+) 张$/, '$1 purchase orders'],
  [/^(\d+) 行$/, '$1 lines'],
  [/^已过 (\d+) 天$/, '$1 days ago'],
  [/^(\d+) 箱 · ([\d.]+) m³ · ([\d.]+) kg$/, '$1 cartons · $2 m³ · $3 kg'],
  [/^(.+?) 标称 ([\d.]+) m³ · 利用率 ([\d.]+)% · 一个柜装得下（每柜 ([\d.]+) m³）$/,
    '$1 rated $2 m³ · utilisation $3% · one container is enough ($4 m³ per container)'],
  [/^这张单没有付款计划，只能看整单收了多少（(.+?) \/ (.+?)），判断不了尾款条款$/,
    'No payment schedule on this order — only the total received ($1 / $2) is visible, so the balance terms cannot be assessed']
];

/* ── 覆盖自检 ───────────────────────────────────────────────────────
 * 把扫描结果里每一条残留都过一遍"字典 → 模式"，必须翻成不含中文的英文。
 * 这一条不通过就不许写文件：写进去也只是把"没翻"换成"看着像翻了"。 */
const CJK = /[\u4e00-\u9fff]/;
const solve = (s) => {
  if (EN[s]) return EN[s];
  for (const [re, to] of PAT) if (re.test(s)) return s.replace(re, to);
  return null;
};

const residuals = [];
for (const f of ['i18n-dom-en.json', 'i18n-dom-modal-en.json']) {
  const p = path.join(HERE, f);
  if (!fs.existsSync(p)) { console.error(`✗ 缺少 ${f}（先跑扫描）`); process.exit(2); }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  for (const k of [...Object.keys(j.text || {}), ...Object.keys(j.attr || {})]) residuals.push(k);
}
const miss = [], bad = [];
for (const k of residuals) {
  const got = solve(k);
  if (got === null) miss.push(k);
  else if (CJK.test(got)) bad.push(`${k} → ${got}`);
}
if (miss.length) {
  console.error(`✗ 还有 ${miss.length} 条残留没有译文：`);
  for (const m of miss.slice(0, 20)) console.error(`    · ${JSON.stringify(m)}`);
  process.exit(1);
}
if (bad.length) {
  console.error(`✗ 有 ${bad.length} 条译文里仍含中文（等于没翻）：`);
  for (const b of bad.slice(0, 10)) console.error(`    · ${b}`);
  process.exit(1);
}

/* ── 写入 ─────────────────────────────────────────────────────────── */
const dictBlock = `\n/* ── 第三批：邮件台 + 被漏扫的 8 个弹窗（${Object.keys(EN).length} 条） ── */\n` +
  `Object.assign(window.PETINOS_I18N_EN, ${JSON.stringify(EN, null, 2)});\n`;

const patLines = PAT.map(([re, to]) => `  [${re.toString()}, ${JSON.stringify(to)}]`).join(',\n');
const patBlock = `\n/* 带数字的句子：靠捕获组拼，不写成几十条死字符串（数字一变就失配）。 */\n` +
  `window.PETINOS_I18N_PAT.push(\n${patLines}\n);\n`;

fs.appendFileSync(DICT, dictBlock + patBlock, 'utf8');
console.log(`写入字典 ${Object.keys(EN).length} 条、模式 ${PAT.length} 条；覆盖残留 ${residuals.length} 条`);
