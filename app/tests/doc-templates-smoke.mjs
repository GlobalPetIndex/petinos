/**
 * 单据模板冒烟：每一种类型都要能渲染出一份完整的 HTML。
 *
 * 这条用例是被一次真实事故逼出来的：给 docContract 插入新模板时误删了
 * `const accent = SUITE_ACCENT.contract;`，而当时没有任何用例渲染过合同，
 * 于是"打印合同"会在运行时抛 ReferenceError —— 只有客户点导出才会发现。
 *
 * 所以这里做的事很朴素：把 TYPE_MAP 里的每个键都 renderDoc 一遍，并检查
 *   1. 不抛错、长度像一份真单据（不是空壳）；
 *   2. 不出现 undefined / NaN / [object Object] 这类占位垃圾；
 *   3. 标题与已知种类对得上（防止新类型落进默认 'DOCUMENT'）。
 */
import { renderDoc, docTitle, DOC_KINDS } from '../docs/doc-templates.mjs';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const LINES = [
  { description: 'Dog harness M', sku: 'JFP-HAR-M', model: 'JFP-HAR-M', hs: '4201.00', qty: 100, unit: 'PCS', unit_price: 4.2, cartons: 10, gw: 120, cbm: 1.2, nw: 110 },
  { description: 'Cat tree 120cm', sku: 'JFP-TREE-120', model: 'JFP-TREE-120', hs: '9403.20', qty: 20, unit: 'PCS', unit_price: 32, cartons: 20, gw: 260, cbm: 3.4 },
];
const FULL = {
  doc_no: 'DOC-20261101-001', date: '2026-11-01', seller: 'PetIn Global Trading Co., Ltd.',
  seller_address: 'Yiwu, Zhejiang, China', seller_email: 'sales@example.com', seller_tel: '+86 579 0000 0000',
  buyer: 'Acme Pet GmbH', buyer_address: 'Hamburg, Germany', currency: 'USD', incoterm: 'FOB',
  quote_no: 'Q-2026-0001', contract_no: 'CT-2026-0001', invoice_no: 'CI-2026-0001', pl_no: 'PL-2026-0001',
  pi_no: 'PI-2026-0001', po_no: 'PO-2026-0001', booking_no: 'BK-1', customs_no: 'CUS-1', auth_no: 'AUTH-1',
  pol: 'Ningbo', pod: 'Hamburg', etd: '2026-11-20', transport: 'By Sea', payment_terms: '30% T/T in advance',
  lines: LINES,
  /* 样品单 / 验货报告用的字段，一并给全，避免"某个类型只有空数据才崩" */
  sample_no: 'SMP-20261101-0001', kind: 'pab', version: 2, sample_fee: 800, fee_paid_amount: 300,
  fee_currency: 'USD', courier: 'DHL', tracking_no: '1234567890', sent_at: '2026-10-28',
  report_no: 'SGS-2026-0912', inspected_at: '2026-11-01', order_no: 'SO-2025-0110',
  result: 'fail', critical_defects: 0, major_defects: 4, minor_defects: 3, sample_size: 80, aql: '2.5',
  inspector: '客户 QC', agency: 'SGS', concession: true, concession_by: 'Acme / Jens', concession_at: '2026-11-01',
  /* 抬头页脚。它是报价语域的汇率说明，验货报告上不该出现 —— 见下面的对撞断言。 */
  letterhead_note: '本报价以人民币结算，汇率按付款日中间价',
  /* 有备注才走 REMARKS 那段；中英对照的「备注」标题靠它才会被渲染出来 */
  notes: 'Major defects: stitch slippage on 5 of 12 cartons.',
};

const distinct = new Set(DOC_KINDS.map(t => docTitle(t)));

check(`TYPE_MAP 里 ${DOC_KINDS.length} 个键全部能渲染`, () => {
  const bad = [];
  for (const t of DOC_KINDS) {
    try {
      const html = renderDoc(t, FULL);
      if (!html || html.length < 800) bad.push(`${t}(太短 ${html ? html.length : 0})`);
      if (/undefined|NaN|\[object Object\]/.test(html)) bad.push(`${t}(有占位垃圾)`);
    } catch (e) { bad.push(`${t}(${e.message})`); }
  }
  if (bad.length) throw new Error(bad.join(' | '));
});

check('空数据也不崩（导出时字段缺失是常态）', () => {
  const bad = [];
  for (const t of DOC_KINDS) {
    try { renderDoc(t, {}); } catch (e) { bad.push(`${t}(${e.message})`); }
  }
  if (bad.length) throw new Error(bad.join(' | '));
});

/* 18 个键（含别名）归一到 16 种版式：报价/PI/CI/PL/合同 + 报关五件 + PO/托书/装柜/出仓
   + 样品单 + 验货报告。用 JSON 打印，标题里本身带 " / "，拼分隔符会看不出重复。 */
check('18 个键归一到 16 种版式，且各有自己的标题', () => {
  if (distinct.size !== 16) throw new Error(`只有 ${distinct.size} 个不同标题：${JSON.stringify([...distinct])}`);
  if (distinct.has('DOCUMENT')) throw new Error('有类型没登记标题，落进了默认 DOCUMENT');
});

check('样品单标题与关键字段', () => {
  const h = renderDoc('sample', FULL);
  if (!h.includes('SAMPLE ORDER')) throw new Error('标题不对');
  if (!h.includes('V2')) throw new Error('没印版次');
  if (!h.includes('PRE-PRODUCTION SAMPLE (PAB)')) throw new Error('没印样品种类');
});

check('验货报告：三档缺陷分列 + 结论英文 + 让步接收痕迹', () => {
  const h = renderDoc('inspection', FULL);
  if (!h.includes('INSPECTION REPORT')) throw new Error('标题不对');
  for (const k of ['CRITICAL', 'MAJOR', 'MINOR']) if (!h.includes(k)) throw new Error(`没印 ${k} 档`);
  if (!h.includes('FAILED')) throw new Error('没印英文结论');
  /* 结论大字仍是 FAILED（不美化结果），但下一句必须回答"这柜货到底能不能发"。
     只写"让步接收"是商业事实，没写"可发货"的话仓库还得再问一遍人。 */
  if (!h.includes('RELEASED FOR SHIPMENT')) throw new Error('让步后没说清可以发货');
  if (!h.includes("buyer's written concession")) throw new Error('没说让步必须是书面的');
  if (!h.includes('Acme / Jens')) throw new Error('没印让步接收人');
});
check('验货报告：fail 且未让步时明确写"不许出货"', () => {
  const h = renderDoc('inspection', { ...FULL, concession: false, concession_by: '', concession_at: '' });
  if (!h.includes('must NOT be shipped')) throw new Error('没有禁止出货的提示');
  if (h.includes('RELEASED FOR SHIPMENT')) throw new Error('没让步却说了可以发货');
});

check('验货报告：单号不叠前缀、签名栏不冒充验货员、页脚不串报价说明', () => {
  const h = renderDoc('inspection', FULL);
  /* 客户单号本身就带 PO，再套一层会印成 "PO PO-2026-0001"，对单时按字符比就错了 */
  if (h.includes('PO PO-')) throw new Error('PO 前缀叠了两层');
  if (!h.includes('PO-2026-0001')) throw new Error('客户 PO 号没印出来');
  /* 验货员是第三方机构的人，签名栏却挂在卖方授权签字人名下 —— 标签必须写清是谁签 */
  if (h.includes('Inspector: Signature')) throw new Error('签名栏还写着 Inspector');
  if (!h.includes('Authorised Signature')) throw new Error('卖方签名栏标签丢了');
  /* "本报价以人民币结算" 印在没有金额的验货报告上属于串行 */
  if (h.includes('本报价以人民币结算')) throw new Error('验货报告串进了报价页脚');
  /* 对撞：同一条页脚在报价单上必须还在，否则等于把抬头备注整个关掉了 */
  if (!renderDoc('quote', { ...FULL, lines: LINES }).includes('本报价以人民币结算')) {
    throw new Error('报价单的页脚也被一并关掉了');
  }
});

/* 断言"正文里有没有某段文字"必须先剥掉 <style>：CSS 注释里写着「验货结论块：颜色只是辅助…」
   这类说明，直接对整份 HTML 做 includes 会把注释当成正文，纯英文版就会被误判成混了中文。
   这个假阳性当场抓到过一次，所以固定成 helper 而不是各写各的。 */
const bodyOf = html => html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');

check('验货报告：默认中英对照——买方读英文，工厂读中文，签的是同一张', () => {
  const h = bodyOf(renderDoc('inspection', FULL));
  for (const zh of ['验货报告', '缺陷类别', '验收基准', '不通过', '验货结论', '备注', '卖方授权签字', '工厂代表签字'])
    if (!h.includes(zh)) throw new Error(`中英对照缺了中文：${zh}`);
  /* 中文不能挤掉英文主位 —— 这份单子的收件人是买方 */
  for (const en of ['INSPECTION REPORT', 'Defect Category', 'FAILED', 'RELEASED FOR SHIPMENT'])
    if (!h.includes(en)) throw new Error(`中英对照丢了英文：${en}`);
});
check('验货报告：lang=en 出纯英文，一句中文都不留', () => {
  const raw = renderDoc('inspection', { ...FULL, lang: 'en' });
  const h = bodyOf(raw);
  for (const zh of ['验货报告', '缺陷类别', '验收基准', '不通过', '验货结论', '卖方授权签字', '工厂代表签字'])
    if (h.includes(zh)) throw new Error(`纯英文版仍混进中文：${zh}`);
  if (raw.includes('<span class="bi-zh"')) throw new Error('纯英文版仍在中英对照结构里');
  if (!h.includes('FAILED')) throw new Error('纯英文版丢了结论');
});
check('验货报告："不得出运"必须有中文——这是仓库真正照着做的那一行', () => {
  const h = bodyOf(renderDoc('inspection', { ...FULL, concession: false, concession_by: '', concession_at: '' }));
  if (!h.includes('不得出运')) throw new Error('中文没写"不得出运"，仓管看不懂英文就会照发');
  if (!h.includes('must NOT be shipped')) throw new Error('英文那句被中文挤掉了');
  const en = bodyOf(renderDoc('inspection', { ...FULL, concession: false, lang: 'en' }));
  if (en.includes('不得出运')) throw new Error('纯英文版不该出现中文');
});
check('中英对照只作用于验货报告，别的单据没被串上', () => {
  for (const t of ['quote', 'pi', 'contract', 'customs_invoice', 'sample']) {
    if (renderDoc(t, { ...FULL, lines: LINES }).includes('<span class="bi-zh"')) {
      throw new Error(`${t} 被串成了中英对照`);
    }
  }
});

console.log(`\n${fail ? 'FAIL' : 'PASS'} doc-templates：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
