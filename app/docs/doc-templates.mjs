/**
 * PetInOS · 单证版面
 *
 * 两族版面，对应两套真实业务场景：
 *
 *   A 族（suite）—— 英文、留白多、彩色表头，用于对外报价与结汇单据：
 *      QUOTATION / PROFORMA INVOICE / COMMERCIAL INVOICE / PACKING LIST / SALES CONTRACT
 *   B 族（customs）—— 中英对照、细黑框、字段格密，用于报关资料：
 *      销售合同 / 商业发票 / 装箱单 / 出口货物报关单 / 代理报关委托书
 *
 * 为什么不是"一个模板套所有单据"：A 族的表头颜色和列是给人快速读价的，
 * B 族的格子是给海关按栏目核对的，两者对"对齐"的要求相反 —— A 族要留白，
 * B 族必须每个格子都有框且栏宽固定。硬合并的结果是两边都不好用。
 *
 * 一条硬规则：**所有数字都由传入的数据算出来，模板不做业务判断**。
 * 模板只负责排版，金额合计、件数合计、毛净重合计都在这里按行加总，
 * 但绝不"猜"缺失字段 —— 没有就留空，让单子上看得见缺什么。
 */

/* ------------------------------------------------------------------ 工具 --- */

const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const n = v => Number(v || 0);
/** 金额：千分位 + 两位小数。 */
const money = v => n(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* 单价带币种、最多四位小数。样表是 $90.00，但库里存的是 4 位精度（12.3456）。
   只印两位会出现 12.35 × 600 = 7,407.36 这种"单价乘数量对不上金额"的自相矛盾 ——
   报关和议付都会因此退单。所以保留有效小数：12.3456、8.5 → 8.50。 */
const priceSign = (v, cur) => curSign(cur) + n(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** 单价：四位小数（国际报价习惯 1.2500，两位会被当成精度不足）。 */
const price4 = v => n(v).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
/** 数量：千分位，最多两位小数（重量类会用上）。 */
const qty = v => n(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

const today = () => new Date().toISOString().slice(0, 10);
const dstr = v => {
  const s = String(v || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? s.slice(0, 10) : s;
};

const CUR_SIGN = { USD: '$', EUR: '€', CNY: '¥', GBP: '£', JPY: '¥', AUD: 'A$', CAD: 'C$' };
const curSign = c => CUR_SIGN[String(c || 'USD').toUpperCase()] || (c ? String(c) + ' ' : '$');

/** 交期：库里既可能存 "30"，也可能存成 "30 days" / "within 30 days"。已带单位就不再追加。 */
function leadTime(data) {
  const v = data.lead_time ?? data.lead_time_days;
  if (v === undefined || v === null || String(v).trim() === '') return '';
  const s = String(v).trim();
  return /[a-z\u4e00-\u9fa5]/i.test(s) ? s : `${s} days`;
}

/* 金额大写。报关与信用证都要求，缺了这张单子就不完整。
   只处理整数部分；有小数时补 "AND CENTS xx"。 */
const ONES = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN',
  'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

function under1000(x) {
  const out = [];
  if (x >= 100) { out.push(ONES[Math.floor(x / 100)], 'HUNDRED'); x %= 100; if (x) out.push('AND'); }
  if (x >= 20) { out.push(TENS[Math.floor(x / 10)] + (x % 10 ? '-' + ONES[x % 10] : '')); }
  else if (x > 0) out.push(ONES[x]);
  return out.join(' ');
}

export function amountInWords(amount, currency = 'USD') {
  const v = Math.round(n(amount) * 100) / 100;
  const whole = Math.floor(Math.abs(v));
  const cents = Math.round((Math.abs(v) - whole) * 100);
  const groups = [];
  let rest = whole;
  while (rest > 0) { groups.unshift(rest % 1000); rest = Math.floor(rest / 1000); }
  const SCALE = ['', 'THOUSAND', 'MILLION', 'BILLION'];
  const words = [];
  if (!whole) words.push('ZERO');
  groups.forEach((g, i) => {
    if (!g) return;
    words.push(under1000(g), SCALE[groups.length - 1 - i]);
  });
  let s = `${String(currency || 'USD').toUpperCase()} ${words.filter(Boolean).join(' ')}`.replace(/\s+/g, ' ').trim();
  if (cents) s += ` AND ${under1000(cents)} CENTS`;
  return `${s} ONLY`;
}

/* 合计。行里给了 amount 就用，否则 qty × unit_price —— 不让缺金额的行悄悄算成 0。 */
const lineAmount = l => (l.amount != null && l.amount !== '' ? n(l.amount) : n(l.qty) * n(l.unit_price));
const sumQty = ls => ls.reduce((a, l) => a + n(l.qty), 0);
const sumAmount = ls => ls.reduce((a, l) => a + lineAmount(l), 0);
const sumOf = (ls, k) => ls.reduce((a, l) => a + n(l[k]), 0);

/** 行数据归一：三种历史写法（description/name/product_name）都认。 */
function normLines(data) {
  const ls = Array.isArray(data.lines) && data.lines.length
    ? data.lines
    : [{ description: data.product || '', hs: data.hs || '', qty: data.quantity || 0, unit: data.unit || 'PCS',
         unit_price: data.unit_price || 0, photo: data.photo || data.image || data.image_url || '' }];
  return ls.map(l => ({
    ...l,
    description: l.description || l.name || l.product_name || '',
    model: l.model || l.spec || '',
    hs: l.hs || l.hs_code || '',
    unit: l.unit || 'PCS',
    marks: l.marks || l.shipping_mark || '',
    photo: l.photo || l.image || l.image_url || '',
  }));
}

/* 卖方抬头：没有 logo 图就用卖方名做文字标。
   不沿用样张里的 "your company®" —— 那是 SunVL 自己的样例标识，
   印到客户的报价单上，对面只会以为模板没填；® 更是虚假注册声明。 */
function brandBlock(data, accent) {
  const name = String(data.seller || data.seller_name || 'PetInOS').trim();
  if (data.logo_url) {
    return `<div class="brand"><img src="${h(data.logo_url)}" alt="" class="brand-img"><div class="brand-name">${h(name)}</div></div>`;
  }
  const words = name.split(/\s+/).filter(Boolean);
  const tail = words.length > 1 ? words[words.length - 1] : words[0] || 'PetInOS';
  const head = words.slice(0, -1).join(' ');
  const wm = head
    ? `<span class="wm-a">${h(head)}</span> <span class="wm-b" style="color:${accent}">${h(tail)}</span>`
    : `<span class="wm-b" style="color:${accent}">${h(tail)}</span>`;
  /* 文字标已经就是公司名，下面不再重复一遍 brand-name */
  return `<div class="brand"><div class="wordmark">${wm}</div></div>`;
}

function contactLine(data) {
  const bits = [
    data.seller_tel || data.tel ? 'Tel: ' + (data.seller_tel || data.tel) : '',
    data.seller_email || data.email,
    data.seller_web || data.website,
  ].filter(Boolean).map(h);
  return bits.length ? bits.join('&nbsp;|&nbsp;') : '';
}

/* ------------------------------------------------------- A 族：套件版面 --- */

const SUITE_ACCENT = {
  quote: '#1d6b57',
  pi: '#22399b',
  ci: '#22399b',
  pl: '#22399b',
  contract: '#22399b',
  po: '#1d6b57',
  booking: '#1d6b57',
  loading_list: '#1d6b57',
  outbound: '#6b4a1d',
  sample: '#4a3d7a',
  inspection: '#8a3b2e',
};

/* ── 中英对照的两种排法，别混用 ────────────────────────────────────────────
   A 族（报关 customs）：`中文 / English` 单行斜杠。那一族交的是中国海关，
   中文该在主位，是既有写法，不动。
   B 族（验货 inspection）：英文主位、中文用 .bi-zh 退一档（小一号、灰色、不加粗）。
   这种单子的收件人是外国买方，英文必须能一眼读完；中文是给工厂和仓管签收用的批注，
   字号和颜色都要退，否则买方会以为自己收到的是一份看不清主次的中文文件。 */
const zhNote = (zh) => `<span class="bi-zh">${h(zh)}</span>`;
const zhBlock = (zh) => `<span class="bi-zh b">${h(zh)}</span>`;
/* 标签类（三方通用）：传了中文才出，没传就是原来那句英文 —— 老调用方零改动。
   inline=true 时中文跟英文同一行，用于页眉字段和顶部信息条：
   那里每个标签各占一行会把整张单子顶到第二页，中文又不是主角，不值得为它多占一毫米。 */
const labelBi = (en, zh, inline = false) =>
  zh ? `${h(en)}${inline ? zhNote(zh) : zhBlock(zh)}` : h(en);

function suiteShell({ data, accent, title, titleZh = '', metaRows, partiesHtml, stripHtml, tableHtml, afterTable = '', termsHtml = '', extraBlocks = '', signLabels = ['Seller Signature: Authorized Signatory', 'Buyer Acceptance: Authorized Representative'], showNote = true }) {
  /* 签字人姓名印在签名线下方：只写 "Authorized Signatory" 等于一张没人签的单子，
     客户回签时连对面是谁都不知道，出了争议也没法核对签字权限。 */
  const signer = String(data.signatory || '').trim();
  const sellerSignName = signer ? `<div class="sign-name">${h(signer)}</div>` : '';
  /* 签名线标签：字符串是旧写法（纯英文），对象 {en, zh} 才出中英对照。 */
  const signLabel = v => (v && typeof v === 'object' ? labelBi(v.en || '', v.zh || '') : h(v || ''));
  return `
  <div class="doc">
    <div class="head">
      <div class="head-left">
        ${brandBlock(data, accent)}
        <div class="seller-addr">${h(data.seller_address || '')}</div>
        <div class="seller-contact">${contactLine(data)}</div>
      </div>
      <div class="head-right">
        <h1 style="color:${accent}">${h(title)}</h1>
        ${titleZh ? `<div class="h1-zh">${h(titleZh)}</div>` : ''}
        <table class="meta-inline">${metaRows.map(([k, v, kZh]) => `<tr><td>${labelBi(k, kZh, true)}</td><td>${h(v || '—')}</td></tr>`).join('')}</table>
      </div>
    </div>
    <div class="rule" style="background:${accent}"></div>

    ${partiesHtml || ''}
    ${stripHtml || ''}

    <table class="items" style="--accent:${accent}">${tableHtml}</table>
    ${afterTable}

    ${termsHtml ? `<div class="sec-title" style="color:${accent}">TERMS &amp; CONDITIONS</div><div class="terms">${termsHtml}</div>` : ''}
    ${extraBlocks}

    <div class="signs">
      <div class="sign"><div class="sign-line"></div>${sellerSignName}<div class="sign-label">${signLabel(signLabels[0])}</div></div>
      <div class="sign"><div class="sign-line"></div><div class="sign-label">${signLabel(signLabels[1])}</div></div>
    </div>
    ${showNote && data.letterhead_note ? `<div class="foot-note">${h(data.letterhead_note)}</div>` : ''}
  </div>`;
}

function suiteTableHead(cols) {
  return `<thead><tr>${cols.map(c => `<th class="${c.num ? 'n' : ''}"${c.w ? ` style="width:${c.w}"` : ''}>${c.label}</th>`).join('')}</tr></thead>`;
}

function toPanel(data, accent) {
  return `<div class="to">
    <div class="to-label" style="color:${accent}">TO</div>
    <div class="to-name">${h(data.buyer || data.consignee || '')}</div>
    <div class="to-addr">${h(data.buyer_address || '')}</div>
  </div>`;
}

function twoPartyPanel(left, right, accent) {
  return `<div class="parties2">
    <div class="p2"><div class="to-label" style="color:${accent}">${labelBi(left.label, left.labelZh)}</div>
      <div class="to-name">${h(left.name || '')}</div>
      <div class="to-addr">${h(left.addr || '')}${left.contact ? `<br>${h(left.contact)}` : ''}</div></div>
    <div class="p2 p2-r"><div class="to-label" style="color:${accent}">${labelBi(right.label, right.labelZh)}</div>
      <div class="to-name">${h(right.name || '')}</div>
      <div class="to-addr">${h(right.addr || '')}${right.contact ? `<br>${h(right.contact)}` : ''}</div></div>
  </div>`;
}

function strip(pairs) {
  const shown = pairs.filter(([, v]) => v !== undefined && v !== null && String(v) !== '');
  if (!shown.length) return '';
  /* 信息条整条只有一行，中文用同行写法：四个标签各占两行会把它撑成四行高。 */
  return `<div class="strip">${shown.map(([k, v, kZh]) =>
    `<span class="s-pair"><span class="s-k">${labelBi(k, kZh, true)}:</span> <span class="s-v">${h(v)}</span></span>`
  ).join('<span class="s-bar">|</span>')}</div>`;
}

/* 客户单号本身大多已经带 PO 前缀（PO-QTEST / PO#123 / PO 88），再套一层就印成
   "PO PO-QTEST"，跟客户手上的单子对不上字符。只在明确不带前缀时补。 */
function poLabel(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  return /^po[\s#:.\-]?/i.test(s) ? s : `PO ${s}`;
}

/* 报价单 */
function docQuote(data, lines, opts = {}) {
  const accent = SUITE_ACCENT.quote;
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  const cols = [
    { label: '#', w: '3.5%' }, { label: 'Photo', w: '7%' }, { label: 'Description' },
    /* 这一列现在放 SKU（JFP-CTR-04028-01 这种 15 字符），11% 会在连字符处折行 */
    { label: 'Spec / Model', w: '12.5%' }, { label: 'HS Code', w: '10%' },
    { label: 'Unit', w: '4.5%' }, { label: 'MOQ', w: '5.5%', num: true }, { label: 'Qty', w: '5.5%', num: true },
    { label: 'Unit Price<br>(' + h(cur) + ')', w: '10%', num: true },
    { label: 'Amount<br>(' + h(cur) + ')', w: '11.5%', num: true },
  ];
  const body = lines.map((l, i) => `<tr>
    <td>${i + 1}</td>
    <td class="phc">${l.photo ? `<img class="ph" src="${h(l.photo)}" alt="">` : '<span class="ph-empty"></span>'}</td>
    <td>${h(l.description)}</td>
    <td>${h(l.model)}</td>
    <td class="mono">${h(l.hs)}</td>
    <td>${h(l.unit)}</td>
    <td class="n">${l.moq ? h(qty(l.moq)) : ''}</td>
    <td class="n">${h(qty(l.qty))}</td>
    <td class="n">${h(priceSign(l.unit_price, cur))}</td>
    <td class="n">${h(priceSign(lineAmount(l), cur))}</td>
  </tr>`).join('');

  const terms = [
    data.terms_note_1 || 'All prices are subject to change without prior notice.',
    data.terms_note_2 || 'Goods remain the property of the seller until full payment is received.',
    data.terms_note_3 || 'Claims must be raised within 7 days of receipt of goods.',
    data.terms_note_4 || 'Force majeure events excuse any delay in performance.',
  ].map(t => `<div class="term-line">${h(t)}</div>`).join('');

  const meta = [
    ['No.', data.quote_no || data.doc_no || ''],
    ['Date', dstr(data.date) || today()],
    ['Valid Until', dstr(data.valid_until)],
  ];
  return suiteShell({
    data, accent, title: 'QUOTATION', metaRows: meta,
    partiesHtml: toPanel(data, accent),
    /* 交期两种存法都要认：既可能存 "30"，也可能已经存成 "30 days"。
       原写法 `a || b ? x : ''` 会被解析成 `(a||b) ? ...`，把 "30 days" 拼成 "30 days days"。 */
    stripHtml: strip([['Incoterms', data.incoterm || 'FOB'], ['Lead Time', leadTime(data)], ['Payment Terms', data.payment_terms || ''], ['Currency', cur]]),
    tableHtml: suiteTableHead(cols) + `<tbody>${body}</tbody>` +
      `<tfoot><tr class="tot"><td colspan="7"></td><td class="n">TOTAL&nbsp;&nbsp;${h(qty(sumQty(lines)))}</td><td colspan="2" class="n">${h(curSign(cur) + money(total))}</td></tr></tfoot>`,
    termsHtml: terms,
  });
}

/* 形式发票 / 商业发票共用（PI 多银行块与 GW/VOL 列） */
function docInvoice(data, lines, kind) {
  const isPi = kind === 'pi';
  const accent = SUITE_ACCENT[isPi ? 'pi' : 'ci'];
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  const cols = isPi
    ? [
        { label: '#', w: '3%' }, { label: 'Photo', w: '7%' }, { label: 'Description' },
        { label: 'Spec / Model', w: '11.5%' }, { label: 'HS Code', w: '9.5%' },
        { label: 'Unit', w: '4.5%' }, { label: 'Qty', w: '5.5%', num: true },
        { label: 'Unit Price<br>(' + h(cur) + ')', w: '10%', num: true },
        { label: 'Amount<br>(' + h(cur) + ')', w: '11%', num: true },
        { label: 'Total<br>GW', w: '6%', num: true }, { label: 'Total<br>VOL', w: '6%', num: true },
      ]
    : [
        { label: '#', w: '3.5%' }, { label: 'Photo', w: '7%' }, { label: 'Description' },
        { label: 'Spec / Model', w: '12.5%' }, { label: 'HS Code', w: '10%' },
        { label: 'Unit', w: '5%' }, { label: 'Qty', w: '6%', num: true },
        { label: 'Unit Price<br>(' + h(cur) + ')', w: '10.5%', num: true },
        { label: 'Amount<br>(' + h(cur) + ')', w: '12%', num: true },
      ];

  const body = lines.map((l, i) => `<tr>
    <td>${i + 1}</td>
    <td class="phc">${l.photo ? `<img class="ph" src="${h(l.photo)}" alt="">` : '<span class="ph-empty"></span>'}</td>
    <td>${h(l.description)}</td>
    <td>${h(l.model)}</td>
    <td class="mono">${h(l.hs)}</td>
    <td>${h(l.unit)}</td>
    <td class="n">${h(qty(l.qty))}</td>
    <td class="n">${h(priceSign(l.unit_price, cur))}</td>
    <td class="n">${h(priceSign(lineAmount(l), cur))}</td>
    ${isPi ? `<td class="n">${l.gw ? h(qty(l.gw)) : ''}</td><td class="n">${l.cbm ? h(qty(l.cbm)) : ''}</td>` : ''}
  </tr>`).join('');

  /* 合计行跨到 Qty 为止都是 7 列（#/Photo/Desc/Spec/HS/Unit/Qty），PI 与 CI 相同。
     之前按 cols.length-2 算，PI 会给出 colspan=9，再加单价空列/金额/GW/VOL 一共 13 个
     单元格去占 11 列 —— 表格右侧会多挤出一截。 */
  /* 单价列在合计行是空的，把它并进金额列（colspan=2）——
     否则 11 列时金额列只有 11%≈74px，装不下 $15,907.36，会压到右边的 GW 合计上。 */
  const footCells = `<td class="n">TOTAL&nbsp;&nbsp;${h(qty(sumQty(lines)))}</td><td colspan="2" class="n">${h(curSign(cur) + money(total))}</td>`
    + (isPi ? `<td class="n">${h(qty(sumOf(lines, 'gw')))}</td><td class="n">${h(qty(sumOf(lines, 'cbm')))}</td>` : '');

  const bank = isPi ? `<div class="sec-title" style="color:${accent}">BANK INFORMATION:</div>
    <div class="bank">
      <div>Account Name: ${h(data.bank_account_name || data.bank_account || '')}</div>
      <div>Bank: ${h(data.bank || '')}</div>
      <div>Account No.: ${h(data.account || '')}</div>
      <div>SWIFT: ${h(data.swift || '')}</div>
    </div>` : '';

  const meta = [
    ['No.', data.invoice_no || data.pi_no || data.doc_no || ''],
    ['Date', dstr(data.date) || today()],
    [isPi ? 'Valid Until' : 'Contract / PO', isPi ? dstr(data.valid_until) : (data.contract_no || data.po_no || '')],
  ];
  const terms = [
    data.terms_note_1 || 'All prices are subject to change without prior notice.',
    data.terms_note_2 || 'Goods remain the property of the seller until full payment is received.',
    data.terms_note_3 || 'Claims must be raised within 7 days of receipt of goods.',
    data.terms_note_4 || 'Force majeure events excuse any delay in performance.',
  ].map(t => `<div class="term-line">${h(t)}</div>`).join('');

  return suiteShell({
    data, accent, title: isPi ? 'PROFORMA INVOICE' : 'COMMERCIAL INVOICE', metaRows: meta,
    partiesHtml: toPanel(data, accent),
    stripHtml: strip([['Incoterms', data.incoterm || 'FOB'], ['Lead Time', leadTime(data)], ['Payment Terms', data.payment_terms || ''], ['Currency', cur]]),
    tableHtml: suiteTableHead(cols) + `<tbody>${body}</tbody>` +
      `<tfoot><tr class="tot"><td colspan="7"></td>${footCells}</tr></tfoot>`,
    termsHtml: terms,
    extraBlocks: bank,
  });
}

/* 装箱单 */
function docPackingList(data, lines) {
  const accent = SUITE_ACCENT.pl;
  const cols = [
    { label: '#', w: '4%' },
    { label: 'Description of Goods' },
    { label: 'Spec / Model', w: '13%' },
    { label: 'Packing', w: '8.5%' },
    { label: 'No. of<br>Pkgs', w: '8%', num: true },
    { label: 'Qty', w: '7%', num: true },
    { label: 'Unit', w: '6%' },
    { label: 'N.W.<br>(KG)', w: '8%', num: true },
    { label: 'G.W.<br>(KG)', w: '8%', num: true },
    { label: 'Vol.<br>(M³)', w: '7%', num: true },
    { label: 'Shipping<br>Mark', w: '11.5%' },
  ];
  const body = lines.map((l, i) => `<tr>
    <td>${i + 1}</td>
    <td>${h(l.description)}</td>
    <td>${h(l.model)}</td>
    <td>${h(l.packing || data.packing || 'Carton')}</td>
    <td class="n">${l.cartons ? h(qty(l.cartons)) + ' Ctns' : ''}</td>
    <td class="n">${h(qty(l.qty))}</td>
    <td>${h(l.unit)}</td>
    <td class="n">${l.nw ? h(qty(l.nw)) : ''}</td>
    <td class="n">${l.gw ? h(qty(l.gw)) : ''}</td>
    <td class="n">${l.cbm ? h(qty(l.cbm)) : ''}</td>
    <td class="mark">${h(l.marks || data.marks || '—')}</td>
  </tr>`).join('');

  const parties = twoPartyPanel(
    { label: 'SHIPPER / EXPORTER', name: data.seller, addr: data.seller_address, contact: [data.seller_tel || data.tel, data.seller_email || data.email, data.seller_web || data.website].filter(Boolean).join(' | ') },
    { label: 'CONSIGNEE', name: data.consignee || data.buyer, addr: data.consignee_address || data.buyer_address, contact: data.notify ? `Notify: ${data.notify}` : '' },
    accent);

  const meta = [
    ['No.', data.doc_no || data.pl_no || ''],
    ['Date', dstr(data.date) || today()],
    ['Ref. Q/N', data.quote_no || data.invoice_no || ''],
  ];
  return suiteShell({
    data, accent, title: 'PACKING LIST', metaRows: meta, partiesHtml: parties,
    stripHtml: strip([['Mode of Transport', data.transport || 'By Sea'], ['Port of Loading', data.pol || ''], ['Port of Discharge', data.pod || ''], ['ETD', dstr(data.etd)], ['Incoterms', data.incoterm || '']]),
    tableHtml: suiteTableHead(cols) + `<tbody>${body}</tbody><tfoot><tr class="tot">
      <td colspan="3" class="n">TOTAL</td>
      <td></td>
      <td class="n">${h(qty(sumOf(lines, 'cartons')))}</td>
      <td class="n">${h(qty(sumQty(lines)))}</td>
      <td></td>
      <td class="n">${h(qty(sumOf(lines, 'nw')))}</td>
      <td class="n">${h(qty(sumOf(lines, 'gw')))}</td>
      <td class="n">${h(qty(sumOf(lines, 'cbm')))}</td>
      <td></td></tr></tfoot>`,
    signLabels: ["Shipper's Signature & Stamp / Date", "Consignee's Signature / Date"],
  });
}

/* 样品单（第 12 种，058/069 的样品台账出纸面）
 *
 * 样品不是缩小的订单。订单要回答「多少钱、多少箱」；样品要回答的是
 * 「第几版、什么种类、寄给谁、快递单号是多少、样品费收没收」—— 所以列
 * 按样品重排，不套 PI 的单价/金额列。
 *
 * 版次必须印在纸面上：客户回的「第二版袖口松一点」只有对上具体版号才算证据，
 * 否则事后谁也说不清当初确认的是哪一版。kind 与 version 分开印也是这个道理：
 * 产前样是种类，不是流程里的下一档。
 */
const SAMPLE_KIND_EN = {
  initial: 'INITIAL SAMPLE',
  pab: 'PRE-PRODUCTION SAMPLE (PAB)',
  pp: 'PRODUCTION SAMPLE',
  shipment: 'SHIPPING SAMPLE',
};

function docSample(data, lines) {
  const accent = SUITE_ACCENT.sample;
  const cur = String(data.currency || data.fee_currency || 'USD').trim().toUpperCase() || 'USD';
  /* 样品费：应收在 samples.fee，实收在 receipts（挂 sample_id）。
     两个都取不到就不印金额块 —— 印一排 0.00 会让客户以为"免费打样"。 */
  const fee = data.sample_fee != null ? n(data.sample_fee) : (data.fee != null ? n(data.fee) : null);
  const paid = data.fee_paid_amount != null ? n(data.fee_paid_amount) : (data.paid_amount != null ? n(data.paid_amount) : null);
  const ver = n(data.version) || 1;
  /* 认不出的 kind 就留空，不回显原值：这张纸是给客户看的，
     印一个 "weird" 上去比什么都不印更糟。DB 侧有 check 约束兜住四种值。 */
  const kindEn = SAMPLE_KIND_EN[String(data.kind || 'initial')] || '';

  const cols = [
    { label: '#', w: '4%' },
    { label: 'Photo', w: '8%' },
    { label: 'Description of Sample' },
    { label: 'SKU', w: '14%' },
    { label: 'Spec / Model', w: '13%' },
    { label: 'Qty', w: '8%', num: true },
    { label: 'Unit', w: '6%' },
  ];
  const body = lines.map((l, i) => `<tr>
    <td>${i + 1}</td>
    <td class="phc">${l.photo ? `<img class="ph" src="${h(l.photo)}" alt="">` : '<span class="ph-empty"></span>'}</td>
    <td>${h(l.description)}</td>
    <td class="mono">${h(l.sku || '')}</td>
    <td>${h(l.model)}</td>
    <td class="n">${h(qty(l.qty))}</td>
    <td>${h(l.unit)}</td>
  </tr>`).join('');

  const parties = twoPartyPanel(
    { label: 'SAMPLE PROVIDER', name: data.seller, addr: data.seller_address,
      contact: [data.seller_tel || data.tel, data.seller_email || data.email].filter(Boolean).join(' | ') },
    { label: 'SAMPLE RECIPIENT', name: data.buyer || data.consignee,
      addr: data.buyer_address || data.consignee_address,
      contact: data.buyer_contact || data.attn ? `Attn: ${data.buyer_contact || data.attn}` : '' },
    accent);

  const meta = [
    ['No.', data.sample_no || data.doc_no || ''],
    ['Date', dstr(data.date) || today()],
    ['Ref. Quote', data.quote_no || ''],
  ];

  /* 样品费块：只印能确认的数字。余额为 0 就写 SETTLED，不写 0.00 让客户猜。
     币种写成 "USD 800.00" 而不是 "$800.00 USD" —— 符号加代码是重复，钱多的时候还容易被看成两笔。 */
  let feeBlock = '';
  if (fee != null) {
    const bal = paid != null ? Math.max(fee - paid, 0) : null;
    feeBlock = `<div class="sec-title" style="color:${accent}">SAMPLE CHARGE</div>
      <div class="bank">
        <div>Sample charge: ${h(cur + ' ' + money(fee))}</div>
        ${paid != null ? `<div>Received: ${h(cur + ' ' + money(paid))}</div>` : ''}
        ${bal != null ? `<div>Balance: ${bal <= 0.005 ? 'SETTLED' : h(cur + ' ' + money(bal))}</div>` : ''}
      </div>`;
  }

  const terms = [
    data.terms_note_1 || 'This sample is for evaluation only and must not be resold.',
    data.terms_note_2 || 'Mass production will not start until this sample, and the version number stated above, is confirmed in writing by the recipient.',
    data.terms_note_3 || 'Changes requested after confirmation may incur extra sample charges and additional lead time.',
    data.terms_note_4 || (data.report_nos
      ? `Test report(s) attached: ${data.report_nos}.`
      : 'Any test report for this sample is issued by a third-party laboratory and attached separately.'),
  ].map(t => `<div class="term-line">${h(t)}</div>`).join('');

  return suiteShell({
    data, accent, title: 'SAMPLE ORDER', metaRows: meta,
    partiesHtml: parties,
    stripHtml: strip([
      ['Sample Type', kindEn],
      ['Version', `V${ver}`],
      data.approved_at ? ['Customer Confirmed On', dstr(data.approved_at)] : ['Customer Confirmed On', ''],
      ['Sent On', dstr(data.sent_at)],
      /* 快递与单号合成一对：分成两对时整条信息条有 6 段，AWB 会顶出右边距。
         装箱单证明 5 段是这套版面的安全线，跟着它走。 */
      ['Courier / AWB', [data.courier, data.tracking_no].filter(Boolean).join(' · ')],
    ]),
    tableHtml: suiteTableHead(cols) + `<tbody>${body}</tbody>` +
      `<tfoot><tr class="tot"><td colspan="5" class="n">TOTAL</td>
        <td class="n">${h(qty(sumQty(lines)))}</td><td>${h(lines.length === 1 ? lines[0].unit : '')}</td>
      </tr></tfoot>`,
    termsHtml: terms,
    extraBlocks: feeBlock + (data.notes ? `<div class="sec-title" style="color:${accent}">REMARKS</div><div class="terms"><div class="term-line">${h(data.notes)}</div></div>` : ''),
    signLabels: ["Sample Provider: Signature & Stamp / Date", "Sample Recipient: Confirmed by / Date"],
  });
}

/* 验货报告（第 13 种，070 的验货记录出纸面）
 *
 * 第三方机构（SGS/BV）会出自己格式的报告，那是他们的纸；这里要解决的是
 * **自己验、客户验、或者客户要一份签字的现场记录** 的情况 —— 一张能盖章、
 * 能三方签字的 A4，比微信里九张照片管用。
 *
 * 三档缺陷必须分行列，因为判定标准不同：致命项判定值是 0（抽到一件就不能过），
 * 主要/次要按 AQL 收。合成一个"共 7 个缺陷"没人能据此判断该不该收货。
 *
 * 让步接收另起一块：它是"客户明知不合格仍决定收"的书面痕迹，出索赔时
 * 这一块就是责任分界线。
 */
const INSPECT_KIND_EN = {
  initial: 'INITIAL INSPECTION',
  mid: 'DURING PRODUCTION INSPECTION',
  final: 'PRE-SHIPMENT INSPECTION (FINAL)',
  loading: 'LOADING SUPERVISION',
};
const INSPECT_RESULT_EN = {
  pending: 'PENDING',
  pass: 'PASSED',
  conditional: 'CONDITIONALLY PASSED',
  fail: 'FAILED',
};
/* 中文这一侧要跟仓库、工厂、跟单说的是同一套词，别另造：
   特别是 fail —— 报告上写"不通过"，工厂才知道不能出货，写"不合格"他们会当成可以返工后照发。 */
const INSPECT_KIND_ZH = {
  initial: '初期验货',
  mid: '中期验货',
  final: '尾期验货（出货前）',
  loading: '监装',
};
const INSPECT_RESULT_ZH = {
  pending: '待判定',
  pass: '通过',
  conditional: '有条件通过',
  fail: '不通过',
};

function docInspection(data) {
  const accent = SUITE_ACCENT.inspection;
  const n0 = v => Number(v || 0);
  const crit = n0(data.critical_defects), major = n0(data.major_defects), minor = n0(data.minor_defects);
  const total = crit + major + minor;
  const size = data.sample_size == null || data.sample_size === '' ? null : n0(data.sample_size);
  const rate = size ? Math.round((total / size) * 1000) / 10 : null;
  const result = String(data.result || 'pending');
  const resultEn = INSPECT_RESULT_EN[result] || result.toUpperCase();
  const kindEn = INSPECT_KIND_EN[String(data.kind || 'final')] || '';

  /* lang：'bi'（默认，中英对照）| 'en'（纯英文）。
     不给工厂另出一版中文报告 —— 两份纸各说各话，出了争议谁也说不清算哪份。
     一份中英对照：买方读英文，工厂和仓管读中文，两边签的是同一张。 */
  const lang = String(data.lang || 'bi');
  const bi = lang !== 'en';
  const kindZh = INSPECT_KIND_ZH[String(data.kind || 'final')] || '';
  const resultZh = INSPECT_RESULT_ZH[result] || '';
  /* 中文那行不照译英文句式（"Sample size / Defects found / AQL" 三个字段名并排念下来
     在中文里很别扭），改写成人能一口气读完的一句。 */
  const detailZh = [
    size == null ? '未记录抽样数' : `抽样 ${qty(size)} 件`,
    `检出缺陷 ${qty(total)} 件${rate == null ? '' : `（${rate}%）`}`,
    data.aql ? `AQL ${data.aql}` : '',
  ].filter(Boolean).join('，');

  const cols = [
    { label: `Defect Category${bi ? zhBlock('缺陷类别') : ''}`, w: '26%' },
    { label: `Found${bi ? zhBlock('检出数') : ''}`, w: '12%', num: true },
    { label: `Acceptance Basis${bi ? zhBlock('验收基准') : ''}` },
  ];
  const rows = [
    ['CRITICAL (safety / regulatory)', '致命（安全 / 法规）', crit,
      'Zero tolerance — any critical defect fails the lot', '零容忍：出现致命缺陷即整批判为不通过'],
    ['MAJOR (function / appearance)', '主要（功能 / 外观）', major,
      `Major AQL limit applied${data.aql ? ' (AQL ' + data.aql + ')' : ''}`, '按主要缺陷 AQL 判定'],
    ['MINOR (cosmetic)', '次要（外观瑕疵）', minor, 'Minor AQL limit applied', '按次要缺陷 AQL 判定'],
  ].map(([label, labelZh, n, basis, basisZh]) => `<tr>
    <td>${h(label)}${bi ? zhBlock(labelZh) : ''}</td>
    <td class="n">${h(qty(n))}</td>
    <td>${h(basis)}${bi ? zhBlock(basisZh) : ''}</td>
  </tr>`).join('');

  const parties = twoPartyPanel(
    { label: 'APPLICANT', labelZh: bi ? '申请方' : '', name: data.buyer || data.seller, addr: data.buyer_address || data.seller_address,
      contact: poLabel(data.po_no) },
    { label: 'INSPECTED BY', labelZh: bi ? '验货方' : '', name: data.agency || data.inspector || '', addr: data.inspector && data.agency ? data.inspector : '',
      contact: data.inspected_at ? `Date: ${dstr(data.inspected_at)}` : '' },
    accent);

  const meta = [
    ['Report No.', data.report_no || data.doc_no || '', bi ? '报告编号' : ''],
    ['Date', dstr(data.inspected_at) || dstr(data.date) || today(), bi ? '日期' : ''],
    ['Order No.', data.order_no || '', bi ? '订单号' : ''],
  ];

  /* 结论块：一句话说清这批货能不能收。PASS 绿、FAIL 红、有条件通过用琥珀色，
     靠颜色也靠文字 —— 黑白打印出来同样读得懂。 */
  const resultBlock = `<div class="sec-title" style="color:${accent}">INSPECTION RESULT${bi ? zhNote('验货结论') : ''}</div>
    <div class="insp-result insp-${h(result)}">
      <div class="insp-verdict">${h(resultEn)}${bi && resultZh ? zhNote(resultZh) : ''}</div>
      <div class="insp-detail">
        Sample size: <b>${size == null ? '—' : h(qty(size))}</b> pcs
        ${rate == null ? '' : ` &nbsp;|&nbsp; Defects found: <b>${h(qty(total))}</b> pcs (${h(rate)}%)`}
        ${data.aql ? ` &nbsp;|&nbsp; AQL: <b>${h(data.aql)}</b>` : ''}
      </div>
      ${bi ? `<div class="insp-detail">${h(detailZh)}</div>` : ''}
      ${result === 'fail' && data.concession
        ? `<div class="insp-concession"><b>RELEASED FOR SHIPMENT — buyer's written concession.</b>
             ${bi ? zhBlock('凭买方书面让步接收，本批允许出货。') : ''}
             This lot is accepted notwithstanding the failed result.
             Agreed by: ${h(data.concession_by || '')}${data.concession_at ? ` on ${h(dstr(data.concession_at))}` : ''}
             ${bi ? zhBlock(`买方接受本批货物，尽管验货结论为不通过。同意人：${data.concession_by || ''}${data.concession_at ? '，日期 ' + dstr(data.concession_at) : ''}。`) : ''}</div>`
        : ''}
      ${result === 'fail' && !data.concession
        ? `<div class="insp-note">The lot must NOT be shipped until it is re-inspected and passed, or a written concession is obtained.${bi ? zhBlock('复验通过、或取得买方书面让步接收之前，本批货不得出运。') : ''}</div>`
        : ''}
    </div>`;

  return suiteShell({
    data, accent, title: 'INSPECTION REPORT', titleZh: bi ? '验货报告' : '', metaRows: meta,
    partiesHtml: parties,
    stripHtml: strip([
      /* 验货类型是给工厂看的（他们按这个判断该不该备货、该不该装柜），中英文都要出现；
         其余字段值本身是日期/人名/标准号，不必翻。
         分隔符用 " / " 而不是中文括号：英文值本身就带括号（FINAL），
         套上去会变成 "PRE-SHIPMENT INSPECTION (FINAL)（尾期验货（出货前））"，三层括号没法读。 */
      ['Inspection Type', bi && kindZh ? `${kindEn} / ${kindZh}` : kindEn, bi ? '验货类型' : ''],
      ['Inspection Date', dstr(data.inspected_at), bi ? '验货日期' : ''],
      ['Inspector', data.inspector, bi ? '验货员' : ''],
      /* 订单号页眉已经印了，这里不再重复；换成 AQL —— 抽样判定的验收标准，
         出错时第一个要核对的就是它，放顶部比埋在结论块里好找。 */
      ['AQL', data.aql, ''],
    ]),
    tableHtml: suiteTableHead(cols) + `<tbody>${rows}</tbody>` +
      `<tfoot><tr class="tot"><td class="n">TOTAL DEFECTS${bi ? zhBlock('缺陷合计') : ''}</td><td class="n">${h(qty(total))}</td>
        <td>${size == null ? 'Sample size not recorded' : `Out of ${h(qty(size))} pcs inspected`}${bi ? zhBlock(size == null ? '未记录抽样数' : `共抽检 ${qty(size)} 件`) : ''}</td></tr></tfoot>`,
    extraBlocks: resultBlock + (data.notes ? `<div class="sec-title" style="color:${accent}">REMARKS${bi ? zhNote('备注') : ''}</div><div class="terms"><div class="term-line">${h(data.notes)}</div></div>` : ''),
    /* 签名线左侧原本写 "Inspector" —— 验货员是 SGS 的人，签名栏却落在我们公司的
       授权签字人（抬头里那个人）名下，等于让第三方机构和卖方代表签同一栏。
       卖方签"授权签字"、工厂签"工厂代表"，才和实际谁签谁对得上。 */
    signLabels: bi
      ? [{ en: 'Seller: Authorised Signature / Date', zh: '卖方授权签字 / 日期' },
         { en: 'Factory Representative: Signature / Date', zh: '工厂代表签字 / 日期' }]
      /* 纯英文版退回字符串标签：zh 字段只要存在就会被印出来，不能只靠 bi 判断一次。 */
      : ['Seller: Authorised Signature / Date', 'Factory Representative: Signature / Date'],
    /* 抬头页脚那句是报价专用的汇率说明（"本报价以人民币结算…"），
       印在一张没有任何金额的验货报告上属于串行，这条不出。 */
    showNote: false,
  });
}

/* 销售合同（两页，十条） */
function docContract(data, lines) {
  const accent = SUITE_ACCENT.contract;
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  const cols = [
    { label: '#', w: '4%' }, { label: 'Description of Goods' },
    { label: 'Spec / Model', w: '18%' }, { label: 'Unit', w: '6%' },
    { label: 'Qty', w: '8%', num: true }, { label: 'Unit<br>Price', w: '10%', num: true },
    { label: 'Amount<br>(' + h(cur) + ')', w: '13%', num: true },
  ];
  const body = lines.map((l, i) => `<tr>
    <td>${i + 1}</td><td>${h(l.description)}</td><td>${h(l.model)}</td><td>${h(l.unit)}</td>
    <td class="n">${h(qty(l.qty))}</td><td class="n">${h(priceSign(l.unit_price, cur))}</td><td class="n">${h(priceSign(lineAmount(l), cur))}</td>
  </tr>`).join('');

  const art = (no, title, html) => `<div class="article"><div class="art-title" style="color:${accent}">ARTICLE ${no} — ${h(title)}</div><div class="art-body">${html}</div></div>`;

  const page1 = `
    <div class="doc">
      <div class="head">
        <div class="head-left">${brandBlock(data, accent)}
          <div class="seller-addr">${h(data.seller_address || '')}</div>
          <div class="seller-contact">${contactLine(data)}</div></div>
        <div class="head-right">
          <h1 style="color:${accent}">SALES CONTRACT</h1>
          <table class="meta-inline">
            <tr><td>Contract No.</td><td>${h(data.contract_no || data.doc_no || '')}</td></tr>
            <tr><td>Date</td><td>${h(dstr(data.date) || today())}</td></tr>
            <tr><td>Place</td><td>${h(data.place || 'China')}</td></tr>
          </table>
        </div>
      </div>
      <div class="rule" style="background:${accent}"></div>
      ${twoPartyPanel(
        { label: 'SELLER', name: data.seller, addr: data.seller_address, contact: [data.seller_tel || data.tel, data.seller_email || data.email, data.seller_web || data.website].filter(Boolean).join(' | ') },
        { label: 'BUYER', name: data.buyer, addr: data.buyer_address, contact: data.buyer_contact || '' }, accent)}
      <div class="preamble">This Sales Contract is entered into as of <b>${h(dstr(data.date) || today())}</b>, by and between the Seller and the Buyer named above.</div>

      ${art(1, 'COMMODITY, QUANTITY & PRICE', `<table class="items" style="--accent:${accent}">${suiteTableHead(cols)}<tbody>${body}</tbody>
        <tfoot><tr class="tot"><td colspan="4"></td><td class="n">TOTAL&nbsp;&nbsp;${h(qty(sumQty(lines)))}</td><td></td><td class="n">${h(curSign(cur) + money(total))}</td></tr></tfoot></table>
        <div class="words">Amount in words: <b>${h(amountInWords(total, cur))}</b></div>`)}
      ${art(2, 'QUALITY STANDARD', `<div class="p-line">The quality of the goods shall conform to: <b>${h(data.quality || "As per buyer's approved samples.")}</b></div>`)}
      ${art(3, 'PACKING', `<div class="p-line">The goods shall be packed as follows: <b>${h(data.packing || 'Standard export cartons suitable for long-distance ocean transportation.')}</b> All packing materials shall be suitable for international transport.</div>`)}
      ${art(4, 'SHIPMENT & DELIVERY', `
        <div class="p-line"><b>Incoterms:</b> ${h(data.incoterm || 'FOB')} (Incoterms 2020)</div>
        <div class="p-line"><b>Port of Destination:</b> ${h(data.pod || data.destination || 'As agreed')}</div>
        <div class="p-line"><b>Time of Shipment:</b> ${h(data.time_of_shipment || (data.lead_time ? `Within ${data.lead_time} days after receipt of deposit` : 'To be agreed'))}</div>
        <div class="p-line">Partial shipment and transshipment are <b>${data.partial === false ? 'not allowed' : 'allowed'}</b> unless otherwise agreed.</div>`)}
      ${art(5, 'PAYMENT', `
        <div class="p-line"><b>Payment Terms:</b> ${h(data.payment_terms || 'T/T')}</div>
        <div class="p-line">All bank charges outside the Seller's country shall be borne by the Buyer. Payment in <b>${h(cur)}</b>.</div>`)}
    </div>`;

  /* 第 1 页放商品表与运输/付款条款（这几条最常被改），第 2 页放保险、索赔、
     质保、不可抗力、争议解决与签署。按两页分摊，避免第 1 页挤到 7 条后溢出。 */
  const page2 = `
    <div class="doc page-break">
      ${art(6, 'INSURANCE', `<div class="p-line">Insurance shall be arranged by the <b>${h(data.insurance_by || (String(data.incoterm || '').toUpperCase().startsWith('CIF') ? 'Seller' : 'Buyer'))}</b>. Coverage: <b>${h(data.insurance_cover || 'All Risk, 110% of invoice value')}</b>.</div>`)}
      ${art(7, 'INSPECTION & CLAIMS', `<div class="p-line">The Buyer shall inspect the goods within <b>${h(data.inspection_days || 7)} days</b> upon arrival. Any claim shall be filed in writing within <b>${h(data.claim_days || 30)} days</b> supported by an independent inspection certificate.</div>`)}
      ${art(8, 'WARRANTY', `<div class="p-line">Seller warrants goods free from defects in material and workmanship for <b>${h(data.warranty_months || 12)} months</b> from shipment date.</div>`)}
      ${art(9, 'FORCE MAJEURE', `<div class="p-line">Neither party shall be held liable for failure or delay due to events beyond reasonable control including acts of God, war, riots, strikes, embargoes, governmental restrictions, epidemics.</div>`)}
      ${art(10, 'GOVERNING LAW & DISPUTE RESOLUTION', `<div class="p-line">This Contract shall be governed by <b>${h(data.governing_law || "the laws of the People's Republic of China")}</b>. Any dispute shall be submitted to <b>${h(data.arbitration || 'CIETAC')}</b> for arbitration. The award shall be final and binding.</div>`)}
      <div class="sec-title" style="color:${accent};margin-top:22px">SIGNATURES</div>
      <div class="signs" style="margin-top:24px">
        <div class="sign"><div class="sign-line"></div><div class="sign-label">Authorized Signature / Date</div></div>
        <div class="sign"><div class="sign-line"></div><div class="sign-label">Authorized Signature / Date</div></div>
      </div>
    </div>`;

  return page1 + page2;
}

/* --------------------------------------------------- B 族：报关资料版面 --- */

function customsHeader(title, en) {
  return `<div class="c-head"><div class="c-title">${h(title)}</div>${en ? `<div class="c-sub">${h(en)}</div>` : ''}</div><div class="c-rule"></div>`;
}

/* 双语销售合同（两页） */
function docCustomsContract(data, lines) {
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  const rows = lines.map((l, i) => `<tr>
    <td class="c">${i + 1}</td>
    <td><div>${h(l.description)}</div>${l.sku ? `<div class="c-dim">SKU: ${h(l.sku)}</div>` : ''}</td>
    <td class="c">${h(qty(l.qty))} ${h(l.unit)}</td>
    <td class="c">${h(price4(l.unit_price))}</td>
    <td class="c">${h(money(lineAmount(l)))}</td>
  </tr>`).join('');
  const p1 = `
  <div class="doc-c">
    ${customsHeader('销售合同', 'SALES CONTRACT')}
    <div class="c-row-between"><div>合同号 / Contract No.: <b>${h(data.contract_no || data.doc_no || '')}</b></div>
      <div>日期 / Date: <b>${h(dstr(data.date) || today())}</b></div></div>
    <div class="c-line">签约地 / Signed at: <b>${h(data.place || data.signed_at || '')}</b></div>

    <div class="c-party">
      <div><b>卖方 / SELLER:</b> ${h(data.seller || '')}</div>
      <div class="c-indent">地址 / Address: ${h(data.seller_address || '')}</div>
      ${(data.seller_tel || data.tel || data.seller_fax) ? `<div class="c-indent">电话 / Tel: ${h(data.seller_tel || data.tel || '')}${data.seller_fax ? `　传真 / Fax: ${h(data.seller_fax)}` : ''}</div>` : ''}
    </div>
    <div class="c-party">
      <div><b>买方 / BUYER:</b> ${h(data.buyer || '')}</div>
      <div class="c-indent">地址 / Address: ${h(data.buyer_address || '')}</div>
      ${(data.buyer_tel || data.buyer_fax) ? `<div class="c-indent">电话 / Tel: ${h(data.buyer_tel || '')}${data.buyer_fax ? `　传真 / Fax: ${h(data.buyer_fax)}` : ''}</div>` : ''}
    </div>

    <div class="c-para">经双方友好协商，依据下列条款由卖方出售、买方购入下述商品：<br>
      <i>This Contract is made by and between the Buyer and the Seller, whereby the Buyer agrees to buy and the Seller agrees to sell the under-mentioned goods on the terms and conditions stated below:</i></div>

    <table class="c-table">
      <thead><tr>
        <th style="width:6%">序号<br>NO.</th>
        <th>品名及规格<br>COMMODITY &amp; SPECIFICATION</th>
        <th style="width:14%">数量<br>QUANTITY</th>
        <th style="width:12%">单价<br>UNIT PRICE</th>
        <th style="width:14%">金额<br>AMOUNT</th>
      </tr></thead>
      <tbody>${rows}
        <tr class="c-total"><td colspan="2" class="r">总计 TOTAL ${h(data.incoterm || '')} ${h(data.pod || '')} (${h(cur)}):</td>
          <td class="c">${h(qty(sumQty(lines)))}</td><td></td><td class="c"><b>${h(cur)} ${h(money(total))}</b></td></tr>
      </tbody>
    </table>
    <table class="c-table c-words"><tr><td><b>金额大写 / Amount in Words:</b> ${h(amountInWords(total, cur))}</td></tr></table>

    <table class="c-terms">
      ${[
        ['1. 装运港 P.O.L:', data.pol || ''],
        ['2. 目的港 P.O.D:', data.pod || ''],
        ['3. 成交方式:', data.incoterm || ''],
        ['4. 包装 Packing:', data.packing || 'CARTONS, suitable for ocean transportation.'],
        ['5. 唛头 Marks:', data.marks || 'N/M'],
        ['6. 付款方式:', data.payment_terms || ''],
        ['7. 装运期 Shipment:', data.time_of_shipment || (data.lead_time ? `WITHIN ${data.lead_time} DAYS AFTER RECEIPT OF DEPOSIT.` : '')],
        ['8. 保险 Insurance:', data.insurance_cover || 'BY SELLER FOR 110% OF INVOICE VALUE.'],
      ].map(([k, v]) => `<tr><td class="c-k">${h(k)}</td><td class="c-v">${h(v)}</td></tr>`).join('')}
    </table>

    <div class="c-sec">一般条款 / GENERAL TERMS</div>
    <div class="c-general">
      <div>1. 质量异议：买方应于到货后 ${h(data.claim_days || 30)} 日内提出书面异议，并附第三方检验报告。<i>Any claim regarding quality shall be submitted within ${h(data.claim_days || 30)} days after arrival of goods with third-party survey report.</i></div>
      <div>2. 不可抗力：任何一方因不可抗力无法履约，应及时通知对方并提供主管机构证明。<i>Force majeure clause applies as per standard ICC rules.</i></div>
      <div>3. 仲裁：本合同争议提交中国国际经济贸易仲裁委员会按其规则仲裁，裁决为终局。<i>All disputes shall be submitted to ${h(data.arbitration || 'CIETAC')} for arbitration in accordance with its rules.</i></div>
      <div>4. 本合同自双方签字盖章之日起生效。<i>This contract shall enter into force upon signature by both parties.</i></div>
      <div>5. 本合同正本一式两份，双方各执一份。<i>This contract is made in duplicate, each party holds one original.</i></div>
    </div>
  </div>`;

  /* 签章区不单独起页，跟在一般条款后面自然分页：
     样张就是「一般条款第 5 条与签章一起落到第 2 页」，
     强制分页会让第 1 页挤爆、第 2 页只有两条线。 */
  const signBlock = `
    <div class="c-signs">
      <div class="c-sign"><div class="c-k">卖方 SELLER:</div><div class="c-sign-name">${h(data.seller || '')}</div>
        <div class="c-sign-line"></div><div class="c-sign-label">授权签字 Authorized Signature</div></div>
      <div class="c-sign"><div class="c-k">买方 BUYER:</div><div class="c-sign-name">${h(data.buyer || '')}</div>
        <div class="c-sign-line"></div><div class="c-sign-label">授权签字 Authorized Signature</div></div>
    </div>`;
  return p1.replace(/<\/div>\s*$/, signBlock + '</div>');
}

/* 双语商业发票 / 装箱单（报关资料用） */
function docCustomsInvoice(data, lines) {
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  return `<div class="doc-c">
    ${customsHeader('商业发票', 'COMMERCIAL INVOICE')}
    <div class="c-row-between"><div>发票号 / Invoice No.: <b>${h(data.invoice_no || data.doc_no || '')}</b></div>
      <div>日期 / Date: <b>${h(dstr(data.date) || today())}</b></div></div>
    <table class="c-terms" style="margin-top:8px">
      <tr><td class="c-k">卖方 / Seller</td><td class="c-v">${h(data.seller || '')}<br><span class="c-dim">${h(data.seller_address || '')}</span></td></tr>
      <tr><td class="c-k">买方 / Buyer</td><td class="c-v">${h(data.buyer || '')}<br><span class="c-dim">${h(data.buyer_address || '')}</span></td></tr>
      <tr><td class="c-k">合同号 / Contract No.</td><td class="c-v">${h(data.contract_no || '')}</td></tr>
      <tr><td class="c-k">成交方式 / Terms</td><td class="c-v">${h(data.incoterm || '')}</td></tr>
      <tr><td class="c-k">装运港 / P.O.L.</td><td class="c-v">${h(data.pol || '')}</td></tr>
      <tr><td class="c-k">目的港 / P.O.D.</td><td class="c-v">${h(data.pod || '')}</td></tr>
      <tr><td class="c-k">唛头 / Marks</td><td class="c-v">${h(data.marks || 'N/M')}</td></tr>
    </table>
    <table class="c-table">
      <thead><tr><th style="width:6%">序号<br>NO.</th><th>品名及规格<br>COMMODITY</th>
        <th style="width:14%">数量<br>QUANTITY</th><th style="width:12%">单价<br>UNIT PRICE</th><th style="width:14%">金额<br>AMOUNT</th></tr></thead>
      <tbody>${lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td>${h(l.description)}${l.model ? `<div class="c-dim">${h(l.model)}</div>` : ''}</td>
        <td class="c">${h(qty(l.qty))} ${h(l.unit)}</td><td class="c">${h(price4(l.unit_price))}</td><td class="c">${h(money(lineAmount(l)))}</td></tr>`).join('')}
        <tr class="c-total"><td colspan="2" class="r">合计 TOTAL (${h(cur)}):</td><td class="c">${h(qty(sumQty(lines)))}</td><td></td><td class="c"><b>${h(cur)} ${h(money(total))}</b></td></tr>
      </tbody>
    </table>
    <table class="c-table c-words"><tr><td><b>金额大写 / Amount in Words:</b> ${h(amountInWords(total, cur))}</td></tr></table>
    <div class="c-signs" style="margin-top:26px">
      <div class="c-sign"><div class="c-sign-line"></div><div class="c-sign-label">卖方签章 / Seller's Signature</div></div>
      <div class="c-sign"><div class="c-sign-line"></div><div class="c-sign-label">买方签章 / Buyer's Signature</div></div>
    </div>
  </div>`;
}

function docCustomsPackingList(data, lines) {
  return `<div class="doc-c">
    ${customsHeader('装箱单', 'PACKING LIST')}
    <div class="c-row-between"><div>装箱单号 / P/L No.: <b>${h(data.doc_no || data.pl_no || '')}</b></div>
      <div>日期 / Date: <b>${h(dstr(data.date) || today())}</b></div></div>
    <table class="c-terms" style="margin-top:8px">
      <tr><td class="c-k">卖方 / Seller</td><td class="c-v">${h(data.seller || '')}</td></tr>
      <tr><td class="c-k">买方 / Buyer</td><td class="c-v">${h(data.buyer || '')}</td></tr>
      <tr><td class="c-k">发票号 / Invoice No.</td><td class="c-v">${h(data.invoice_no || '')}</td></tr>
      <tr><td class="c-k">唛头 / Marks</td><td class="c-v">${h(data.marks || 'N/M')}</td></tr>
    </table>
    <table class="c-table">
      <thead><tr><th style="width:5%">序号<br>NO.</th><th>品名及规格<br>COMMODITY</th>
        <th style="width:8%">包装<br>PACKING</th><th style="width:8%">件数<br>PKGS</th>
        <th style="width:9%">数量<br>QTY</th><th style="width:8%">净重<br>N.W.(KG)</th>
        <th style="width:8%">毛重<br>G.W.(KG)</th><th style="width:8%">体积<br>VOL.(M³)</th></tr></thead>
      <tbody>${lines.map((l, i) => `<tr><td class="c">${i + 1}</td><td>${h(l.description)}</td>
        <td class="c">${h(l.packing || data.packing || 'Carton')}</td><td class="c">${l.cartons ? h(qty(l.cartons)) : ''}</td>
        <td class="c">${h(qty(l.qty))} ${h(l.unit)}</td><td class="c">${l.nw ? h(qty(l.nw)) : ''}</td>
        <td class="c">${l.gw ? h(qty(l.gw)) : ''}</td><td class="c">${l.cbm ? h(qty(l.cbm)) : ''}</td></tr>`).join('')}
        <tr class="c-total"><td colspan="3" class="r">合计 TOTAL:</td>
          <td class="c">${h(qty(sumOf(lines, 'cartons')))}</td><td class="c">${h(qty(sumQty(lines)))}</td>
          <td class="c">${h(qty(sumOf(lines, 'nw')))}</td><td class="c">${h(qty(sumOf(lines, 'gw')))}</td><td class="c">${h(qty(sumOf(lines, 'cbm')))}</td></tr>
      </tbody>
    </table>
    <div class="c-signs" style="margin-top:26px">
      <div class="c-sign"><div class="c-sign-line"></div><div class="c-sign-label">发货人签章 / Shipper's Signature</div></div>
      <div class="c-sign"><div class="c-sign-line"></div><div class="c-sign-label">收货人签章 / Consignee's Signature</div></div>
    </div>
  </div>`;
}

/* 出口货物报关单（横版） */
function docCustomsDeclaration(data, lines) {
  const cur = data.currency || 'USD';
  const total = sumAmount(lines);
  const cell = (label, value, span = 1, cls = '') => `<td class="d-cell ${cls}"${span > 1 ? ` colspan="${span}"` : ''}><div class="d-label">${h(label)}</div><div class="d-value">${h(value || '')}</div></td>`;
  const goods = lines.map((l, i) => `<tr>
    <td class="c">${i + 1}</td>
    <td class="mono c">${h(l.hs)}</td>
    <td>${h(l.description)}${l.model ? `<div class="d-label">${h(l.model)}</div>` : ''}</td>
    <td class="c">${h(qty(l.qty))}${h(l.unit)}${l.nw ? `<div class="d-label">${h(qty(l.nw))}千克</div>` : ''}</td>
    <td class="c">${h(price4(l.unit_price))}<div>${h(money(lineAmount(l)))}</div><div class="d-label">${h(cur)}</div></td>
    <td class="c">${h(data.origin || '中国')}</td>
    <td class="c">${h(data.dest_country || data.country || '')}</td>
    <td class="c">${h(l.origin_place || data.origin_place || '')}</td>
    <td class="c">${h(l.exemption || data.exemption || '照章征税')}</td>
  </tr>`).join('');

  /* 字段格用固定 9 列栅格。原始报关单是「合并单元格的固定表」，
     如果按各行的实际单元格数自动排版，每行会各自均分宽度 ——
     竖线在行与行之间对不上，看上去像几个不相干的表格叠在一起。
     所以这里写死 9 列，每行按 1..9 的跨列数凑满 9。 */
  const GRID = `<colgroup>${[2, 1, 1.4, 1.2, 1.4, 1, 1, 0.8, 0.8].map(w => `<col style="width:${(w / 10.6 * 100).toFixed(2)}%">`).join('')}</colgroup>`;
  return `<div class="doc-l">
    <div class="l-head"><div class="l-note">仅供核对用</div>
      <div class="l-title">中华人民共和国海关出口货物报关单</div>
      <div class="l-note">页码/页数: 1/1</div></div>
    <table class="d-table d-grid">${GRID}
      <tr>${cell('预录入编号:', data.pre_entry_no, 6)}${cell('海关编号:', data.customs_no, 3)}</tr>
      <tr>${cell('境内发货人 (91' + (data.seller_code || 'XXXXXXXXXXXXX') + ')', data.seller, 3)}${cell('出境关别', data.customs_office, 1)}${cell('出口日期', dstr(data.export_date || data.date), 2)}${cell('申报日期', dstr(data.declare_date || data.date), 2)}${cell('备案号', data.record_no, 1)}</tr>
      <tr>${cell('境外收货人', data.buyer, 3)}${cell('运输方式', data.transport || '水路运输', 1)}${cell('运输工具名称及航次号', data.vessel || '', 2)}${cell('提运单号', data.bl_no, 3)}</tr>
      <tr>${cell('生产销售单位 (91' + (data.producer_code || 'XXXXXXXXXXXXX') + ')', data.producer || data.seller, 3)}${cell('监管方式', data.supervision_mode || '(0110) 一般贸易', 2)}${cell('征免性质', data.levy_type, 2)}${cell('许可证号', data.license_no, 2)}</tr>
      <tr>${cell('合同协议号', data.contract_no, 2)}${cell('贸易国(地区)', data.trade_country || data.country, 2)}${cell('运抵国(地区)', data.dest_country || data.country, 2)}${cell('指运港', data.pod, 2)}${cell('离境口岸', data.exit_port, 1)}</tr>
      <tr>${cell('包装种类', data.packing || '纸制或纤维板制盒/箱', 2)}${cell('件数', data.cartons || sumOf(lines, 'cartons'), 1)}${cell('毛重(千克)', data.gw || sumOf(lines, 'gw'), 1)}${cell('净重(千克)', data.nw || sumOf(lines, 'nw'), 1)}${cell('成交方式', data.incoterm, 1)}${cell('运费', data.freight || `${cur}/0`, 1)}${cell('保费', data.insurance || `${cur}/0`, 1)}${cell('杂费', data.misc_fee, 1)}</tr>
      <tr>${cell('随附单证及编号', data.attached_docs || '随附单证2: 代理报关委托协议（电子）', 9)}</tr>
      <tr>${cell('标记唛码及备注', `备注: ${data.marks || 'N/M'}`, 9)}</tr>
    </table>

    <table class="d-table d-goods">
      <thead><tr>
        <th style="width:4%">项号</th><th style="width:11%">商品编号</th><th>商品名称及规格型号</th>
        <th style="width:12%">数量及单位</th><th style="width:12%">单价/总价/币制</th>
        <th style="width:9%">原产国(地区)</th><th style="width:9%">最终目的国(地区)</th>
        <th style="width:10%">境内货源地</th><th style="width:8%">征免</th>
      </tr></thead>
      <tbody>${goods}
        <tr class="d-total"><td colspan="4" class="r">合计 TOTAL</td><td class="c">${h(cur)} ${h(money(total))}</td><td colspan="4"></td></tr>
      </tbody>
    </table>

    <table class="d-table">
      <tr><td class="d-cell">特殊关系确认: ☐ 是 ☑ 否</td><td class="d-cell">价格影响确认: ☐ 是 ☑ 否</td>
        <td class="d-cell">支付特许权使用费确认: ☐ 是 ☑ 否</td><td class="d-cell">公式定价确认:</td>
        <td class="d-cell">暂定价格确认:</td><td class="d-cell">自报自缴: 否</td><td class="d-cell">水运中转:</td></tr>
      <tr><td class="d-cell" colspan="2">报关人员<div class="d-value">${h(data.declarant || '')}</div></td>
        <td class="d-cell">报关人员证号<div class="d-value">${h(data.declarant_no || '')}</div></td>
        <td class="d-cell">电话<div class="d-value">${h(data.declarant_tel || '')}</div></td>
        <td class="d-cell" colspan="2" style="vertical-align:bottom">兹申明对以上内容承担如实申报、依法纳税之法律责任<div class="d-value" style="text-align:right">申报单位（签章）</div></td>
        <td class="d-cell" style="vertical-align:top">海关批注及签章</td></tr>
    </table>
  </div>`;
}

/* 代理报关委托书（含委托报关协议） */
function docCustomsAuth(data, lines) {
  const hs = (data.hs_codes || lines.map(l => l.hs).filter(Boolean)).join('') || '';
  const hsBoxes = hs.slice(0, 10).padEnd(10, ' ').split('').map(ch => `<span class="hs-box">${h(ch.trim())}</span>`).join('');
  const names = data.goods_summary || [...new Set(lines.map(l => l.description).filter(Boolean))].join('、');
  const totalCartons = data.cartons || sumOf(lines, 'cartons');
  const totalGw = data.gw || sumOf(lines, 'gw');
  const totalNw = data.nw || sumOf(lines, 'nw');
  return `<div class="doc-c">
    ${customsHeader('代理报关委托书')}
    <div class="c-line">编 号: <b>${h(data.auth_no || data.contract_no || data.doc_no || '')}</b></div>
    <div class="c-para">我单位现 <b>A 逐票</b>（A 逐票、B 长期） 委托贵公司代理 <b>${h(data.auth_scope || 'A、D')}</b> 等通关事宜。〔A、填单申报　B、申请、联系和配合实施检验检疫　C、辅助查验　D、代缴税款　E、设立手册（账册）　F、核销手册（账册）　G、领取海关相关单证　H、其他〕详见《委托报关协议》。</div>
    <div class="c-para">我单位保证遵守海关有关法律、法规、规章，保证所提供的情况真实、完整、单货相符，无侵犯他人知识产权的行为。否则，愿承担相关法律责任。</div>
    <div class="c-para">本委托书有效期自签字之日起至 <b>${h(dstr(data.auth_until) || '')}</b> 止。</div>
    <div class="c-signs" style="margin-top:14px">
      <div class="c-sign" style="text-align:right">
        <div>委托方（盖章）: <b>${h(data.seller || '')}</b></div>
        <div>法定代表人或其他授权签署人（签字）: <b>${h(data.legal_rep || '')}</b></div>
        <div>${data.date ? h(dstr(data.date)) : '　　年　　月　　日'}</div>
      </div>
      <div class="c-sign"></div>
    </div>

    <div class="c-title2" style="margin-top:20px">委 托 报 关 协 议</div>
    <div class="c-para c-center">为明确委托报关具体事项和各自责任，双方经平等协商签定协议如下：</div>
    <table class="c-table d-auth">
      <colgroup><col style="width:20%"><col style="width:31%"><col style="width:21%"><col style="width:28%"></colgroup>
      <tr><th colspan="2">委 托 方</th><th colspan="2">被 委 托 方</th></tr>
      <tr><td class="c-k">主要货物名称</td><td class="c-v">${h(names)}</td><td class="c-k">*报关单编码 No.</td><td class="c-v">${h(data.customs_no || '')}</td></tr>
      <tr><td class="c-k">HS 编码</td><td class="c-v"><div class="hs-row">${hsBoxes}</div></td><td class="c-k">收到单证日期</td><td class="c-v">${h(dstr(data.received_date) || '')}</td></tr>
      <tr><td class="c-k">进/出口日期</td><td class="c-v">${h(dstr(data.date) || today())}</td><td class="c-k" rowspan="4" style="vertical-align:middle">收到单证情况</td><td class="c-v">合同 ☐　发票 ☐</td></tr>
      <tr><td class="c-k">提（运）单号</td><td class="c-v">${h(data.bl_no || '')}</td><td class="c-v">装箱清单 ☐　提（运）单 ☐</td></tr>
      <tr><td class="c-k">贸易方式</td><td class="c-v">${h(data.supervision_mode || '一般贸易')}</td><td class="c-v">加工贸易手册 ☐　许可证件 ☐</td></tr>
      <tr><td class="c-k">数（重）量</td><td class="c-v">${h(totalCartons)} 件 / 毛重 ${h(totalGw)}KG / 净重 ${h(totalNw)}KG</td><td class="c-v">其他 ☐</td></tr>
      <tr><td class="c-k">包装情况</td><td class="c-v">${h(data.packing || '')}　${h(totalCartons)} 件</td><td class="c-v" colspan="2" rowspan="3" style="vertical-align:top">　</td></tr>
      <tr><td class="c-k">原产地/货源地</td><td class="c-v">${h(data.origin || '中国')}</td></tr>
      <tr><td class="c-k">报关收费</td><td class="c-v">人民币：　　　　元</td></tr>
      <tr><td class="c-k">其他要求:</td><td class="c-v">${h(data.auth_requests || '')}</td><td class="c-k">承诺说明:</td><td class="c-v"></td></tr>
      <tr><td colspan="2" class="c-dim">背面所列通用条款是本协议不可分割的一部分，对本协议的签署构成了对背面通用条款的同意。</td>
        <td colspan="2" class="c-dim">背面所列通用条款是本协议不可分割的一部分，对本协议的签署构成了对背面通用条款的同意。</td></tr>
      <tr><td colspan="2" class="c-v" style="height:56px;vertical-align:top">委托方签章:<br>经办人签字:<br>联系电话: ${h(data.seller_tel || data.tel || '')}　　<span style="float:right">年　　月　　日</span></td>
        <td colspan="2" class="c-v" style="height:56px;vertical-align:top">被委托方签章:<br>报关人员签名:<br>联系电话: <span style="float:right">年　　月　　日</span></td></tr>
    </table>
    <div class="c-foot-note">中国报关协会监制</div>
  </div>`;
}

/* ------------------------------------------------------------ 其它类型 --- */
/* po / booking / loading_list / outbound 不在样表范围内，但仍要能用。
   统一套 A 族外壳，只换列与信息条，避免单证中心出现两种视觉语言。 */

function docGenericSuite(type, data, lines) {
  const accent = SUITE_ACCENT[type] || '#1d6b57';
  const cur = data.currency || 'USD';
  const isMoney = ['po'].includes(type);
  const cols = type === 'loading_list' || type === 'outbound'
    ? [
        { label: '#', w: '5%' }, { label: 'Description' }, { label: 'SKU', w: '14%' },
        { label: 'Qty', w: '9%', num: true }, { label: 'Cartons', w: '9%', num: true },
        { label: 'G.W. (KGS)', w: '11%', num: true }, { label: 'CBM', w: '9%', num: true },
      ]
    : [
        { label: '#', w: '5%' }, { label: 'Description' }, { label: 'SKU', w: '14%' },
        { label: 'Qty', w: '9%', num: true }, { label: 'Unit', w: '7%' },
        { label: 'Unit Price', w: '12%', num: true }, { label: 'Amount', w: '13%', num: true },
      ];
  const body = lines.map((l, i) => `<tr><td>${i + 1}</td><td>${h(l.description)}</td><td class="mono">${h(l.sku || '')}</td>
    <td class="n">${h(qty(l.qty))}</td>
    ${type === 'loading_list' || type === 'outbound'
      ? `<td class="n">${h(l.cartons || '')}</td><td class="n">${h(l.gw || '')}</td><td class="n">${h(l.cbm || '')}</td>`
      : `<td>${h(l.unit)}</td><td class="n">${h(money(l.unit_price))}</td><td class="n">${h(money(lineAmount(l)))}</td>`}
  </tr>`).join('');

  const foot = type === 'loading_list' || type === 'outbound'
    ? `<tfoot><tr class="tot"><td colspan="3" class="n">TOTAL</td><td class="n">${h(qty(sumQty(lines)))}</td>
       <td class="n">${h(qty(sumOf(lines, 'cartons')))}</td><td class="n">${h(qty(sumOf(lines, 'gw')))}</td><td class="n">${h(qty(sumOf(lines, 'cbm')))}</td></tr></tfoot>`
    : `<tfoot><tr class="tot"><td colspan="5" class="n">TOTAL</td><td></td><td class="n">${h(curSign(cur) + money(sumAmount(lines)))}</td></tr></tfoot>`;

  const meta = [
    ['No.', data.doc_no || data.po_no || data.pi_no || ''],
    ['Date', dstr(data.date) || today()],
    ['Incoterm', data.incoterm || 'FOB'],
  ];
  return suiteShell({
    data, accent,
    title: ({ po: 'PURCHASE ORDER', booking: 'BOOKING REQUEST', loading_list: 'CONTAINER LOADING LIST', outbound: 'WAREHOUSE OUTBOUND ORDER' })[type] || 'DOCUMENT',
    metaRows: meta,
    partiesHtml: twoPartyPanel(
      { label: 'SELLER', name: data.seller, addr: data.seller_address },
      { label: 'BUYER', name: data.buyer, addr: data.buyer_address }, accent),
    stripHtml: strip([['POL', data.pol], ['POD', data.pod], ['ETD', dstr(data.etd)], ['Payment', data.payment_terms], ['Currency', cur]]),
    tableHtml: suiteTableHead(cols) + `<tbody>${body}</tbody>` + foot,
    termsHtml: data.notes ? `<div class="term-line">${h(data.notes)}</div>` : '',
    extraBlocks: isMoney && data.bank ? `<div class="sec-title" style="color:${accent}">BANK INFORMATION:</div><div class="bank"><div>Bank: ${h(data.bank)}</div><div>Account: ${h(data.account || '')}</div><div>SWIFT: ${h(data.swift || '')}</div></div>` : '',
  });
}

/* ------------------------------------------------------------------ CSS --- */

const CSS_SUITE = `
/* 页边距交给 @page，而不是靠 .doc 的内边距撑出 297mm。
   原来 .doc{min-height:297mm} + @page margin:0 的做法，只要内容超出 1mm，
   Chrome 就会把溢出的那一点推到第 2 页 —— 报价单于是变成"第 2 页只有两条签名线"。
   交给 @page 后，续页同样有页边距，长单据（30 行）也能正常分页。 */
@page { size: A4; margin: 15mm 16mm 12mm; }
* { box-sizing: border-box; }
body { margin:0; font-family: -apple-system, "Helvetica Neue", Arial, "PingFang SC", sans-serif; color:#1b1f1d; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.doc { width:auto; min-height:0; padding:0; position:relative; }
.page-break { page-break-before: always; break-before: page; }

.head { display:flex; justify-content:space-between; align-items:flex-start; gap:12mm; }
.brand .wordmark { font-size:17px; font-weight:800; letter-spacing:-.01em; line-height:1.2; }
.brand .wordmark .wm-b { font-weight:800; }
.brand .wordmark sup { font-size:10px; vertical-align:super; }
.brand-img { max-height:19mm; max-width:52mm; }
.brand-name { font-size:14px; font-weight:700; margin-top:9px; }
.seller-addr { font-size:9.5px; color:#5d6661; margin-top:7px; }
.seller-contact { font-size:9px; color:#5d6661; margin-top:2px; }

.head-right { text-align:right; min-width:82mm; }
/* 标题不换行："COMMERCIAL INVOICE" 在 29px 时要 79mm，被挤成两行；
   26px + nowrap 才能像样张那样单行右对齐。 */
.head-right h1 { font-size:26px; letter-spacing:-.01em; margin:0 0 12px; font-weight:700; white-space:nowrap; }
.meta-inline { width:100%; border-collapse:collapse; }
.meta-inline td { font-size:10.5px; padding:1.6px 0; color:#4b5350; }
.meta-inline td:first-child { text-align:left; }
.meta-inline td:last-child { text-align:right; color:#1b1f1d; }

.rule { height:2.2px; margin:5.5mm 0 5mm; }

.to { background:#f6f7f5; padding:5mm 7mm; border-radius:2px; }
.to-label { font-size:9px; letter-spacing:.14em; font-weight:700; }
.to-name { font-size:11.5px; font-weight:700; margin-top:6px; }
.to-addr { font-size:10px; color:#4b5350; margin-top:2px; line-height:1.5; }

.parties2 { display:flex; background:#f6f7f5; }
.parties2 .p2 { flex:1; padding:4mm 7mm; }
.parties2 .p2-r { border-left:1px solid #dfe3df; }

.strip { background:#f6f7f5; margin-top:4mm; padding:3.4mm 6mm; font-size:9.5px; color:#3d4441; }
.strip .s-pair { white-space:nowrap; }   /* 断行只发生在 | 之间："Currency:" 与 "USD" 不能分家 */
.strip .s-k { color:#6b736f; }
.strip .s-v { font-weight:600; color:#1b1f1d; }
.strip .s-bar { color:#c6ccc8; margin:0 5mm; }

.items { width:100%; border-collapse:collapse; margin-top:5mm; table-layout:fixed; }
.items thead { display:table-header-group; }   /* 长单据翻页时列头跟着重复，否则续页是无头表格 */
.items thead th { background:var(--accent); color:#fff; font-size:8.4px; letter-spacing:.07em; text-transform:uppercase; font-weight:600; padding:3.4mm 1.4mm; text-align:left; vertical-align:bottom; line-height:1.35; }
.items thead th.n { text-align:right; }
/* 表头是深色底、白字。.bi-zh 默认是深灰，叠上去就是深灰压深红 —— 远看像两行字糊在一起，
   实际是中文几乎看不见。这里必须继承白色，只用透明度和一点字号差做层级。 */
.items thead th .bi-zh { color:inherit; opacity:.85; font-size:9.2px; letter-spacing:0; }
.items tbody td { font-size:9.8px; padding:3mm 1.4mm; border-bottom:1px solid #e6e9e5; vertical-align:middle; }
.items tbody tr:last-child td { border-bottom:1px solid #d8dcd7; }
.items .n { text-align:right; white-space:nowrap; }
.items .mono { font-variant-numeric:tabular-nums; letter-spacing:.02em; }
/* 唛头这类无空格长串（PFE/HAMBURG/1-460）默认不换行，会被固定列宽裁掉半截 */
.items .mark { overflow-wrap:anywhere; }
.items tfoot .tot td { border-top:2px solid var(--accent); border-bottom:none; font-weight:700; font-size:10.5px; padding:3mm 1.4mm; color:#1b1f1d; }
/* 图片必须被约束在单元格内：固定列宽下 img 写死 13mm 会溢出到 DESCRIPTION 上，
   而且 object-fit 不生效时宽图会被压成竖条。改成 max-width:100% + 单元格固定高。 */
.items td.phc { height:12mm; padding-left:1mm; padding-right:1mm; }
.ph { display:block; max-width:100%; max-height:9.5mm; object-fit:contain; object-position:left center; }
.ph-empty { display:block; width:100%; height:9.5mm; }

.sec-title { font-size:10.5px; font-weight:800; letter-spacing:.06em; margin:6mm 0 2.6mm; }
.terms { font-size:10px; color:#3d4441; }
.term-line { margin-bottom:1.6mm; line-height:1.5; }
.bank { border:1px solid #e2e6e1; border-radius:3px; padding:3.4mm 6mm; font-size:10px; color:#3d4441; line-height:1.7; }

/* 签名区不拆页：只剩两条签名线跑到下一页的单据，客户会当成缺页 */
.signs { display:flex; gap:14mm; margin-top:10mm; break-inside:avoid; page-break-inside:avoid; }
.terms, .bank { break-inside:avoid; page-break-inside:avoid; }
.sign { flex:1; }
.sign-line { border-top:1px solid #6b736f; margin-bottom:2.4mm; }
.sign-label { font-size:9.2px; color:#5d6661; }
.sign-name { font-size:10px; font-weight:600; color:#22282a; margin-top:3px; }
.foot-note { margin-top:10px; padding-top:6px; border-top:1px solid #e3e6e5; font-size:8.8px; color:#6b736f; }

/* 验货结论块：颜色只是辅助，文字必须自己说得清 —— 黑白打印出来同样要读得懂 */
.insp-result { border:1px solid #e2e6e1; border-left-width:4px; border-radius:3px; padding:4mm 6mm; }
.insp-result.insp-pass { border-left-color:#1d6b57; background:#f3f8f5; }
.insp-result.insp-conditional { border-left-color:#c98a2e; background:#fdf7e9; }
.insp-result.insp-fail { border-left-color:#b4453c; background:#fdf1ef; }
.insp-result.insp-pending { border-left-color:#6b736f; background:#f6f7f5; }
.insp-verdict { font-size:16px; font-weight:800; letter-spacing:.04em; color:#1b1f1d; }
.insp-detail { font-size:10px; color:#3d4441; margin-top:2mm; line-height:1.6; }
.insp-note { font-size:10px; color:#8a2f26; margin-top:2.5mm; font-weight:600; }
.insp-concession { font-size:10px; color:#3d4441; margin-top:2.5mm; padding-top:2mm; border-top:1px dashed #d8dcd7; line-height:1.6; }
/* 中英对照里的中文：只改颜色和字重做层级，**不改字号**。
   最初写成 .9em + #6f6a66，打印出来是 9px 浅灰，我自己在上一行注释里写的
   「10px 是底线」当场被自己破了 —— 工厂那侧要照着这张纸签字放行，
   字号小一号就够成"看不清"，那不是美观问题。 */
.bi-zh { font-size:1em; font-weight:400; color:#4a4f4c; margin-left:.4em; letter-spacing:0; }
.bi-zh.b { display:block; margin-left:0; margin-top:.6mm; }
.h1-zh { text-align:right; font-size:12px; font-weight:600; color:#5a5f5c; letter-spacing:.22em; margin-top:1mm; }

.article { margin-top:4mm; }
.art-title { font-size:10.5px; font-weight:800; letter-spacing:.05em; padding-bottom:1.4mm; border-bottom:1px solid #e6e9e5; }
.art-body { padding-top:2.4mm; font-size:10px; color:#3d4441; line-height:1.62; }
.p-line { margin-bottom:1.8mm; }
.words { font-size:9.6px; color:#3d4441; margin-top:3mm; }
.preamble { background:#fdf7e3; border:1px solid #f0e3b8; border-radius:2px; padding:3mm 5mm; font-size:10px; margin-top:3mm; color:#4a422a; }
`;

const CSS_CUSTOMS = `
/* 与 A 族同一原因：页边距交给 @page，不再用 min-height:297mm 把整页占满。
   否则内容一超就把末尾几行推到第 2 页，而第 2 页又没有页边距。 */
@page { size: A4; margin: 18mm 16mm 14mm; }
* { box-sizing: border-box; }
body { margin:0; font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, Arial, sans-serif; color:#111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.doc-c { width:auto; min-height:0; padding:0; }
.doc-l { width:auto; min-height:0; padding:0; }
.page-break { page-break-before: always; break-before: page; }

.c-head { text-align:center; }
.c-title { font-size:24px; font-weight:700; letter-spacing:.34em; }
.c-title2 { font-size:17px; font-weight:700; letter-spacing:.3em; text-align:center; }
.c-sub { font-size:9px; letter-spacing:.5em; color:#555; margin-top:2.4mm; text-transform:uppercase; }
.c-rule { border-top:2px solid #111; margin:4.4mm 0 5mm; }

.c-row-between { display:flex; justify-content:space-between; font-size:10.5px; }
.c-line { font-size:10.5px; margin-top:2.4mm; }
.c-party { font-size:10.5px; margin-top:3.2mm; line-height:1.7; }
.c-indent { padding-left:12mm; }
.c-para { font-size:10.5px; line-height:1.85; margin-top:3.4mm; }
.c-center { text-align:center; }
.c-dim { color:#666; font-size:8.6px; }

.c-table { width:100%; border-collapse:collapse; margin-top:3.6mm; }
.c-table th, .c-table td { border:1px solid #333; padding:2.2mm 2.4mm; font-size:9.6px; vertical-align:middle; }
.c-table thead th { background:#f0f0ee; font-weight:700; text-align:center; line-height:1.4; }
.c-table .c { text-align:center; }
.c-table .r { text-align:right; }
.c-total td { background:#f7f7f5; font-weight:700; }
.c-words td { background:#fafafa; }
.c-terms { width:100%; border-collapse:collapse; margin-top:3.6mm; }
.c-terms .c-k { width:38%; font-size:9.6px; padding:1.8mm 0; vertical-align:top; }
.c-terms .c-v { font-size:9.6px; padding:1.8mm 0; text-align:right; }
.c-sec { font-size:10px; font-weight:700; margin-top:6mm; padding-bottom:1.8mm; border-bottom:1px solid #333; }
.c-general { font-size:9.2px; line-height:1.8; margin-top:2.6mm; color:#222; }
.c-general > div { margin-bottom:1.6mm; }

.c-signs { display:flex; gap:18mm; margin-top:8mm; }
.c-sign { flex:1; font-size:10px; }
.c-sign-name { margin:3mm 0 12mm; font-size:10.5px; }
.c-sign-line { border-top:1px solid #333; margin-bottom:2mm; }
.c-sign-label { font-size:9px; color:#555; }
.c-foot-note { text-align:center; font-size:9px; color:#666; margin-top:6mm; }

.hs-row { display:flex; gap:1.2mm; }
.hs-box { width:5.6mm; height:6.4mm; border:1px solid #333; display:inline-flex; align-items:center; justify-content:center; font-size:10px; }

/* 报关单（横版） */
.l-head { display:flex; align-items:flex-end; justify-content:space-between; margin-bottom:3mm; }
.l-title { font-size:19px; font-weight:700; letter-spacing:.14em; }
.l-note { font-size:8px; color:#555; }
.d-table { width:100%; border-collapse:collapse; }
.d-table td, .d-table th { border:1px solid #333; font-size:8.6px; padding:1mm 1.6mm; vertical-align:top; }
.d-table thead th { background:#f0f0ee; font-weight:700; text-align:center; line-height:1.35; }
/* 字段格按样张约 7mm：横版一页高 194mm，8 行字段格若用 10mm 就要 80mm，会挤掉商品表 */
.d-table .d-cell { height:7mm; }
.d-table .d-label { font-size:7px; color:#444; line-height:1.3; }
.d-table .d-value { font-size:9px; margin-top:.6mm; }
.d-table .c { text-align:center; }
.d-table .r { text-align:right; }
.d-grid { table-layout:fixed; }
.d-auth { table-layout:fixed; }
.d-goods { margin-top:2.4mm; }
.d-goods tbody tr { height:15mm; }
.d-total td { background:#f7f7f5; font-weight:700; }
.mono { font-family: "SF Mono", Menlo, monospace; }
`;

/* ------------------------------------------------------------------ 出口 --- */

/* 出口货物报关单是横版（297×210）。同一份 CSS 只替换 @page 尺寸，
   其余字段格规则完全复用 —— 单独再写一套会和竖版慢慢跑偏。 */
const CSS_CUSTOMS_LAND = CSS_CUSTOMS.replace('@page { size: A4; margin: 18mm 16mm 14mm; }',
  '@page { size: A4 landscape; margin: 8mm 9mm; }');
/* 曾经为压回一页给验货报告单独留过一档更紧的页边距，实测不需要：
   把标签类中文改成同行之后，连 350 字的备注也还是 1 页。多一档 CSS 就多一处要维护的
   分支，所以没有保留。真正的结论是"中文标签必须同行"，不是"页边距该更紧"。 */

const TYPE_MAP = {
  quote: 'quote', quotation: 'quote',
  pi: 'pi', proforma: 'pi',
  ci: 'ci', commercial_invoice: 'ci',
  pl: 'pl', packing_list: 'pl',
  contract: 'contract', sales_contract: 'contract',
  customs_contract: 'customs_contract',
  customs_invoice: 'customs_invoice',
  customs_pl: 'customs_pl',
  customs: 'customs_decl', customs_decl: 'customs_decl', customs_declaration: 'customs_decl',
  customs_auth: 'customs_auth', customs_authz: 'customs_auth',
  po: 'po', booking: 'booking', loading_list: 'loading_list', outbound: 'outbound',
  sample: 'sample', sample_order: 'sample',
  inspection: 'inspection', inspection_report: 'inspection',
};

export const DOC_KINDS = Object.keys(TYPE_MAP);

/** 类型别名归一：customs→customs_decl、quotation→quote、sales_contract→contract … */
export function docKind(type) { return TYPE_MAP[String(type || '').toLowerCase()] || String(type || '').toLowerCase(); }

const TITLES = {
  quote: 'QUOTATION', pi: 'PROFORMA INVOICE', ci: 'COMMERCIAL INVOICE', pl: 'PACKING LIST',
  contract: 'SALES CONTRACT', po: 'PURCHASE ORDER', booking: 'BOOKING REQUEST',
  loading_list: 'CONTAINER LOADING LIST', outbound: 'WAREHOUSE OUTBOUND ORDER',
  sample: 'SAMPLE ORDER',
  inspection: 'INSPECTION REPORT',
  customs_contract: '销售合同 / SALES CONTRACT', customs_invoice: '商业发票 / COMMERCIAL INVOICE',
  customs_pl: '装箱单 / PACKING LIST', customs_decl: '出口货物报关单', customs_auth: '代理报关委托书',
};

export function docTitle(type) { return TITLES[TYPE_MAP[type] || type] || 'DOCUMENT'; }

/**
 * 渲染一份单证为完整 HTML。
 * @param {string} type  doc type（见 TYPE_MAP）
 * @param {object} data  业务数据（缺失字段一律留空，不猜）
 */
export function renderDoc(type, data = {}) {
  const kind = TYPE_MAP[String(type || '').toLowerCase()] || String(type || '').toLowerCase();
  const lines = normLines(data);
  let body, css;

  if (kind === 'customs_contract') { body = docCustomsContract(data, lines); css = CSS_CUSTOMS; }
  else if (kind === 'customs_invoice') { body = docCustomsInvoice(data, lines); css = CSS_CUSTOMS; }
  else if (kind === 'customs_pl') { body = docCustomsPackingList(data, lines); css = CSS_CUSTOMS; }
  else if (kind === 'customs_decl') { body = docCustomsDeclaration(data, lines); css = CSS_CUSTOMS_LAND; }
  else if (kind === 'customs_auth') { body = docCustomsAuth(data, lines); css = CSS_CUSTOMS; }
  else {
    css = CSS_SUITE;
    if (kind === 'quote') body = docQuote(data, lines);
    else if (kind === 'pi' || kind === 'ci') body = docInvoice(data, lines, kind);
    else if (kind === 'pl') body = docPackingList(data, lines);
    else if (kind === 'contract') body = docContract(data, lines);
    else if (kind === 'sample') body = docSample(data, lines);
    else if (kind === 'inspection') { body = docInspection(data); }
    else body = docGenericSuite(kind, data, lines);
  }

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(docTitle(kind))}</title>
<style>${css}</style></head><body>${body}</body></html>`;
}

export default { renderDoc, docTitle, amountInWords, DOC_KINDS };
