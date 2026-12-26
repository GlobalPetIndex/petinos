/**
 * 供应商中心 · 服务层
 *
 * 五块：档案 / 报价 / 采购订单 / 结款 / 欠款，外加一个比价。
 *
 * 三条口径写死在这里，因为它们是「数字对不对」的分界线：
 *
 * 1. **应付 = 采购单金额，已付 = 挂在该单上的付款流水，欠款 = 差额**。
 *    kind='sample' 的付款**不抵扣**应付 —— 样品费不是货款，算进去会让欠款虚低，
 *    供应商来催款时对不上账。不挂订单（order_id 为空）的付款单独归「未核销」。
 *
 * 2. **比价只在同一币种内做**。没有汇率表就不换算，否则一个"折合美元"的
 *    近似值会被当成真实成本去砍价。跨币种时分别给出结果并显式标注。
 *    同理，incoterm 不一致时只提示、不调整（没有运费就没有到岸价）。
 *
 * 3. **比价数字由 SQL/JS 算，模型只做解读**。模型拿到的是已经算好的表格，
 *    它不被允许编造供应商或价格；输出里用 S1..Sn 指代，可以逐条校验。
 */

import crypto from 'node:crypto';

/* 与导入模块共用同一个归一函数：同一家供应商不该因为「Co., Ltd.」和「Co Ltd」
   在两个模块里变成两条记录。所以只从那边 import，再原样转出去给 server.mjs 用。 */
import { nameKey } from '../import/import-service.mjs';
export { nameKey };

/** 比价分组键：默认就用品名归一化的结果，用户可以在建报价时覆盖。 */
export function productKey(name) {
  return nameKey(name);
}

const round = (n, d = 2) => Number(Number(n || 0).toFixed(d));
const todayStr = () => new Date().toISOString().slice(0, 10);

/* ------------------------------------------------------------------ 概览 --- */

export async function supplierOverview(pool, tenantId) {
  const apps = (await pool.query(
    `SELECT count(*)::int AS n,
            count(*) FILTER (WHERE kind = 'both')::int AS both_n
       FROM petinos.accounts WHERE tenant_id = $1 AND kind IN ('supplier','both')`, [tenantId])).rows[0];

  const quotes = (await pool.query(
    `SELECT count(*)::int AS n,
            count(*) FILTER (WHERE valid_until IS NULL OR valid_until >= CURRENT_DATE)::int AS active,
            count(*) FILTER (WHERE valid_until IS NOT NULL AND valid_until < CURRENT_DATE)::int AS expired,
            count(DISTINCT supplier_id)::int AS suppliers
       FROM petinos.supplier_quotes WHERE tenant_id = $1 AND status <> 'rejected'`, [tenantId])).rows[0];

  /* 可比的品类：同一个 product_key 至少有两家不同供应商报过价，比价才有意义。
     只有一家的品类也算出来，但单独计「单源」。 */
  const comparable = (await pool.query(
    `SELECT count(*)::int AS groups,
            count(*) FILTER (WHERE suppliers >= 2)::int AS multi,
            count(*) FILTER (WHERE suppliers = 1)::int AS single
       FROM (SELECT l.product_key, count(DISTINCT q.supplier_id)::int AS suppliers
               FROM petinos.supplier_quote_lines l
               JOIN petinos.supplier_quotes q ON q.id = l.quote_id
              WHERE l.tenant_id = $1 AND q.status <> 'rejected'
                AND (q.valid_until IS NULL OR q.valid_until >= CURRENT_DATE)
              GROUP BY 1) s`, [tenantId])).rows[0];

  const orderAgg = (await pool.query(
    `SELECT status, count(*)::int AS n, COALESCE(SUM(amount),0) AS amount
       FROM petinos.supplier_orders WHERE tenant_id = $1 AND status <> 'cancelled'
      GROUP BY status`, [tenantId])).rows;

  const ap = await apDetail(pool, tenantId, { onlyOutstanding: false });
  const termsDays = (await pool.query(
    `SELECT COALESCE(ap_terms_days, 30)::int AS d FROM petinos.tenants WHERE id = $1`, [tenantId])).rows[0]?.d ?? 30;

  return {
    suppliers: { total: apps.n, both: apps.both_n },
    quotes: quotes,
    comparable,
    orders: {
      byStatus: orderAgg.map(r => ({ status: r.status, count: r.n, amount: round(r.amount) })),
      total: orderAgg.reduce((s, r) => s + r.n, 0),
      active: orderAgg.filter(r => !['received'].includes(r.status)).reduce((s, r) => s + r.n, 0),
    },
    ap: ap.summary,
    termsDays,
    lastAnalysis: (await pool.query(
      `SELECT id, product_key, product_name, model, created_at
         FROM petinos.supplier_quote_analyses WHERE tenant_id = $1
        ORDER BY created_at DESC LIMIT 1`, [tenantId])).rows[0] || null,
  };
}

/* ------------------------------------------------------------------ 档案 --- */
/* 档案就是 accounts(kind in supplier/both)。这里只做「加上采购侧的聚合」，
   不复制一份供应商表 —— 见 051 顶部第 1 条。 */

export async function listSuppliers(pool, tenantId, { q = '', limit = 200 } = {}) {
  const like = `%${String(q || '').trim()}%`;
  return (await pool.query(
    `SELECT a.id, a.name, a.name_en, a.country, a.country_code, a.city, a.website, a.email, a.phone,
            a.business_type, a.categories, a.quality_score, a.certifications, a.employee_count, a.founded_year,
            a.kind, a.updated_at,
            (SELECT count(*)::int FROM petinos.supplier_quotes q
              WHERE q.tenant_id = a.tenant_id AND q.supplier_id = a.id) AS quote_count,
            (SELECT count(*)::int FROM petinos.supplier_orders o
              WHERE o.tenant_id = a.tenant_id AND o.supplier_id = a.id AND o.status <> 'cancelled') AS order_count,
            (SELECT COALESCE(SUM(o.amount),0) FROM petinos.supplier_orders o
              WHERE o.tenant_id = a.tenant_id AND o.supplier_id = a.id AND o.status <> 'cancelled') AS order_amount,
            (SELECT COALESCE(SUM(p.amount),0) FROM petinos.supplier_payments p
              WHERE p.tenant_id = a.tenant_id AND p.supplier_id = a.id AND p.order_id IS NOT NULL
                AND p.kind <> 'sample') AS paid_amount
       FROM petinos.accounts a
      WHERE a.tenant_id = $1 AND a.kind IN ('supplier','both')
        AND ($2 = '%%' OR a.name ILIKE $2 OR COALESCE(a.name_en,'') ILIKE $2 OR COALESCE(a.city,'') ILIKE $2)
      ORDER BY a.name
      LIMIT $3`, [tenantId, like, Math.min(Number(limit) || 200, 500)])).rows
    .map(r => ({
      id: r.id, name: r.name, nameEn: r.name_en, kind: r.kind,
      country: r.country, countryCode: r.country_code, city: r.city,
      website: r.website, email: r.email, phone: r.phone,
      businessType: r.business_type, categories: r.categories || [],
      qualityScore: r.quality_score, certifications: r.certifications,
      employees: r.employee_count, foundedYear: r.founded_year,
      quoteCount: r.quote_count, orderCount: r.order_count,
      orderAmount: round(r.order_amount),
      /* 欠款 = 采购额 - 已付（该供应商名下所有单合计）。这里只是档案行的概览，
         真正逐单的账在 apDetail 里。 */
      outstanding: Math.max(round(Number(r.order_amount) - Number(r.paid_amount)), 0),
      updatedAt: r.updated_at,
    }));
}

export async function createSupplier(pool, tenantId, input, actor = '') {
  const name = String(input.name || '').trim();
  if (!name) throw Object.assign(new Error('供应商名称不能为空'), { status: 400 });
  const id = 'acct-' + crypto.randomBytes(4).toString('hex');
  const kind = ['supplier', 'both'].includes(input.kind) ? input.kind : 'supplier';
  const row = (await pool.query(
    `INSERT INTO petinos.accounts
       (id, tenant_id, kind, name, name_key, name_en, country, country_code, city, address,
        website, domain, email, phone, business_type, categories, certifications, employee_count, founded_year,
        quality_score, source_url, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,0,$20,$21)
     RETURNING id, name, kind`,
    [id, tenantId, kind, name, nameKey(name),
     String(input.name_en || '').trim() || null,
     String(input.country || '').trim() || null,
     (String(input.country_code || '').toUpperCase().slice(0, 2) || null),
     String(input.city || '').trim() || null,
     String(input.address || '').trim() || null,
     String(input.website || '').trim() || null,
     domainOf(input.website),
     String(input.email || '').trim() || null,
     String(input.phone || '').trim() || null,
     String(input.business_type || 'manufacturer').trim(),
     Array.isArray(input.categories) ? input.categories : [],
     String(input.certifications || '').trim() || null,
     String(input.employee_count || '').trim() || null,
     Number(input.founded_year) || null,
     String(input.source_url || '').trim() || null,
     actor])).rows[0];
  return { id: row.id, name: row.name, kind: row.kind };
}

function domainOf(url) {
  const s = String(url || '').trim().toLowerCase();
  if (!s) return null;
  const m = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  return m || null;
}

/* ------------------------------------------------------------------ 报价 --- */

export async function listQuotes(pool, tenantId, { supplierId = '', productKey: pk = '', withLines = false, limit = 100 } = {}) {
  const quotes = (await pool.query(
    `SELECT q.*, a.name AS supplier, a.country_code,
            (SELECT count(*)::int FROM petinos.supplier_quote_lines l WHERE l.quote_id = q.id) AS line_count,
            (SELECT COALESCE(SUM(l.unit_price * GREATEST(l.qty, l.moq)),0)
               FROM petinos.supplier_quote_lines l WHERE l.quote_id = q.id) AS ref_amount
       FROM petinos.supplier_quotes q
       JOIN petinos.accounts a ON a.id = q.supplier_id
      WHERE q.tenant_id = $1
        AND ($2 = '' OR q.supplier_id = $2)
        AND ($3 = '' OR EXISTS (SELECT 1 FROM petinos.supplier_quote_lines l
                                 WHERE l.quote_id = q.id AND l.product_key = $3))
      ORDER BY q.quote_date DESC, q.created_at DESC
      LIMIT $4`,
    [tenantId, supplierId || '', pk || '', Math.min(Number(limit) || 100, 300)])).rows;

  let lines = [];
  if (withLines && quotes.length) {
    lines = (await pool.query(
      `SELECT * FROM petinos.supplier_quote_lines
        WHERE tenant_id = $1 AND quote_id = ANY($2::text[])
        ORDER BY quote_id, id`, [tenantId, quotes.map(q => q.id)])).rows;
  }
  const byQuote = new Map();
  for (const l of lines) {
    if (!byQuote.has(l.quote_id)) byQuote.set(l.quote_id, []);
    byQuote.get(l.quote_id).push(lineOut(l));
  }
  return quotes.map(q => ({
    id: q.id, supplier: q.supplier, supplierId: q.supplier_id, quoteNo: q.quote_no,
    quoteDate: q.quote_date, validUntil: q.valid_until,
    currency: (q.currency || '').trim(), incoterm: q.incoterm,
    paymentTerms: q.payment_terms, leadTimeDays: q.lead_time_days,
    status: q.status, source: q.source, notes: q.notes,
    lineCount: q.line_count, refAmount: round(q.ref_amount),
    expired: Boolean(q.valid_until && String(q.valid_until) < todayStr()),
    lines: byQuote.get(q.id) || undefined,
  }));
}

function lineOut(l) {
  return {
    id: l.id, sku: l.sku, productName: l.product_name, productKey: l.product_key,
    spec: l.spec, hsCode: l.hs_code, unit: l.unit, moq: l.moq, qty: l.qty,
    unitPrice: Number(l.unit_price), cartonQty: l.carton_qty,
    gwPerCarton: l.gw_per_carton == null ? null : Number(l.gw_per_carton),
    cbmPerCarton: l.cbm_per_carton == null ? null : Number(l.cbm_per_carton),
    remark: l.remark,
  };
}

export async function createQuote(pool, tenantId, input, actor = '') {
  const supplierId = String(input.supplier_id || '').trim();
  if (!supplierId) throw Object.assign(new Error('必须选择供应商'), { status: 400 });
  const sup = (await pool.query(
    `SELECT id, kind FROM petinos.accounts WHERE id = $1 AND tenant_id = $2`, [supplierId, tenantId])).rows[0];
  if (!sup) throw Object.assign(new Error('供应商档案不存在'), { status: 404 });
  if (!['supplier', 'both'].includes(sup.kind)) {
    throw Object.assign(new Error(`该档案 kind=${sup.kind}，不是供应商；请先在档案里改成供应商/两者`), { status: 409 });
  }
  const currency = String(input.currency || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw Object.assign(new Error('币种必须是 3 位大写代码'), { status: 400 });

  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length) throw Object.assign(new Error('报价至少要有一行明细'), { status: 400 });
  const cleanLines = lines.map((l, i) => {
    const name = String(l.product_name || '').trim();
    if (!name) throw Object.assign(new Error(`第 ${i + 1} 行缺品名`), { status: 400 });
    const price = Number(l.unit_price);
    if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error(`第 ${i + 1} 行单价必须 ≥ 0`), { status: 400 });
    const moq = Number(l.moq) > 0 ? Math.floor(Number(l.moq)) : 1;
    return {
      sku: String(l.sku || '').trim(),
      product_name: name,
      // 默认用归一化品名做比价分组；允许显式覆盖（同一系列不同尺寸可以并成一组）
      product_key: String(l.product_key || '').trim() || productKey(name),
      spec: String(l.spec || '').trim(),
      hs_code: String(l.hs_code || '').trim(),
      unit: String(l.unit || 'PCS').trim() || 'PCS',
      moq,
      qty: Number(l.qty) > 0 ? Math.floor(Number(l.qty)) : 0,
      unit_price: price,
      carton_qty: Number(l.carton_qty) > 0 ? Math.floor(Number(l.carton_qty)) : null,
      gw_per_carton: l.gw_per_carton == null || l.gw_per_carton === '' ? null : Number(l.gw_per_carton),
      cbm_per_carton: l.cbm_per_carton == null || l.cbm_per_carton === '' ? null : Number(l.cbm_per_carton),
      remark: String(l.remark || '').slice(0, 300),
    };
  });

  const id = 'sq-' + crypto.randomBytes(4).toString('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO petinos.supplier_quotes
         (id, tenant_id, supplier_id, quote_no, quote_date, valid_until, currency, incoterm,
          payment_terms, lead_time_days, moq_total, status, source, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [id, tenantId, supplierId,
       String(input.quote_no || '').slice(0, 60) || id,
       dateOr(input.quote_date, todayStr()),
       input.valid_until ? dateOr(input.valid_until, null) : null,
       currency,
       String(input.incoterm || 'FOB').slice(0, 40),
       String(input.payment_terms || '').slice(0, 200),
       input.lead_time_days === '' || input.lead_time_days == null ? null : Math.max(0, Math.floor(Number(input.lead_time_days))),
       cleanLines.reduce((m, l) => Math.max(m, l.moq), 0),
       ['draft', 'received', 'confirmed'].includes(input.status) ? input.status : 'received',
       ['manual', 'email', 'excel', 'ai_parse'].includes(input.source) ? input.source : 'manual',
       String(input.notes || '').slice(0, 1000), actor]);
    for (const l of cleanLines) {
      await client.query(
        `INSERT INTO petinos.supplier_quote_lines
           (tenant_id, quote_id, sku, product_name, product_key, spec, hs_code, unit, moq, qty,
            unit_price, carton_qty, gw_per_carton, cbm_per_carton, remark)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [tenantId, id, l.sku, l.product_name, l.product_key, l.spec, l.hs_code, l.unit,
         l.moq, l.qty, l.unit_price, l.carton_qty, l.gw_per_carton, l.cbm_per_carton, l.remark]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return { id, lines: cleanLines.length };
}

function dateOr(v, fallback) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return fallback;
  const d = new Date(s + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? fallback : s;
}

/* -------------------------------------------------------------- 采购订单 --- */

export async function listOrders(pool, tenantId, { supplierId = '', status = '', limit = 100 } = {}) {
  return (await pool.query(
    `SELECT o.*, a.name AS supplier,
            COALESCE(p.paid, 0) AS paid, COALESCE(p.paid_count, 0)::int AS paid_count,
            (o.order_date + COALESCE(o.terms_days, t.ap_terms_days)) AS due_date
       FROM petinos.supplier_orders o
       JOIN petinos.tenants t ON t.id = o.tenant_id
       JOIN petinos.accounts a ON a.id = o.supplier_id
       LEFT JOIN LATERAL (
            SELECT SUM(x.amount) AS paid, count(*) AS paid_count
              FROM petinos.supplier_payments x
             WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id AND x.kind <> 'sample') p ON true
      WHERE o.tenant_id = $1
        AND ($2 = '' OR o.supplier_id = $2)
        AND ($3 = '' OR o.status = $3)
      ORDER BY o.order_date DESC, o.created_at DESC
      LIMIT $4`,
    [tenantId, supplierId || '', status || '', Math.min(Number(limit) || 100, 300)])).rows
    .map(r => {
      const amount = Number(r.amount);
      const paid = Number(r.paid);
      const due = r.due_date instanceof Date ? r.due_date : new Date(String(r.due_date) + 'T00:00:00');
      return {
        id: r.id, supplier: r.supplier, supplierId: r.supplier_id, poNo: r.po_no,
        orderDate: r.order_date, expectedDate: r.expected_date, dueDate: r.due_date,
        currency: (r.currency || '').trim(), incoterm: r.incoterm,
        paymentTerms: r.payment_terms, termsDays: r.terms_days,
        depositPct: Number(r.deposit_pct), amount: round(amount), paid: round(paid),
        outstanding: Math.max(round(amount - paid), 0),
        overdueDays: Math.round((new Date().setHours(0, 0, 0, 0) - due) / 86400000),
        status: r.status, notes: r.notes, quoteId: r.source_quote_id,
      };
    });
}

export async function createOrder(pool, tenantId, input, actor = '') {
  const supplierId = String(input.supplier_id || '').trim();
  if (!supplierId) throw Object.assign(new Error('必须选择供应商'), { status: 400 });
  const currency = String(input.currency || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw Object.assign(new Error('币种必须是 3 位大写代码'), { status: 400 });
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length) throw Object.assign(new Error('采购单至少要有一行明细'), { status: 400 });
  const cleanLines = lines.map((l, i) => {
    const name = String(l.product_name || '').trim();
    const qty = Math.floor(Number(l.qty));
    const price = Number(l.unit_price);
    if (!name) throw Object.assign(new Error(`第 ${i + 1} 行缺品名`), { status: 400 });
    if (!(qty > 0)) throw Object.assign(new Error(`第 ${i + 1} 行数量必须 > 0`), { status: 400 });
    if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error(`第 ${i + 1} 行单价必须 ≥ 0`), { status: 400 });
    return {
      sku: String(l.sku || '').trim(), product_name: name,
      product_key: String(l.product_key || '').trim() || productKey(name),
      spec: String(l.spec || '').trim(), unit: String(l.unit || 'PCS').trim() || 'PCS',
      qty, unit_price: price, remark: String(l.remark || '').slice(0, 300),
    };
  });
  const amount = round(cleanLines.reduce((s, l) => s + l.qty * l.unit_price, 0));
  const id = 'spo-' + crypto.randomBytes(4).toString('hex');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO petinos.supplier_orders
         (id, tenant_id, supplier_id, po_no, order_date, expected_date, currency, incoterm,
          payment_terms, terms_days, deposit_pct, amount, status, source_quote_id, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [id, tenantId, supplierId,
       String(input.po_no || '').slice(0, 60) || id,
       dateOr(input.order_date, todayStr()),
       input.expected_date ? dateOr(input.expected_date, null) : null,
       currency, String(input.incoterm || 'FOB').slice(0, 40),
       String(input.payment_terms || '').slice(0, 200),
       input.terms_days === '' || input.terms_days == null ? null : Math.max(0, Math.floor(Number(input.terms_days))),
       Math.min(100, Math.max(0, Number(input.deposit_pct) || 0)),
       amount,
       ['draft', 'placed', 'confirmed', 'in_production', 'shipped', 'received'].includes(input.status) ? input.status : 'placed',
       input.source_quote_id || null,
       String(input.notes || '').slice(0, 1000), actor]);
    for (const l of cleanLines) {
      await client.query(
        `INSERT INTO petinos.supplier_order_lines
           (tenant_id, order_id, sku, product_name, product_key, spec, unit, qty, unit_price, remark)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [tenantId, id, l.sku, l.product_name, l.product_key, l.spec, l.unit, l.qty, l.unit_price, l.remark]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return { id, amount, lines: cleanLines.length };
}

/* ------------------------------------------------------------------ 结款 --- */

export async function listPayments(pool, tenantId, { orderId = '', supplierId = '', limit = 100 } = {}) {
  return (await pool.query(
    `SELECT p.*, o.po_no, a.name AS supplier
       FROM petinos.supplier_payments p
       LEFT JOIN petinos.supplier_orders o ON o.id = p.order_id
       JOIN petinos.accounts a ON a.id = p.supplier_id
      WHERE p.tenant_id = $1
        AND ($2 = '' OR p.order_id = $2)
        AND ($3 = '' OR p.supplier_id = $3)
      ORDER BY p.paid_at DESC, p.created_at DESC
      LIMIT $4`,
    [tenantId, orderId || '', supplierId || '', Math.min(Number(limit) || 100, 300)])).rows
    .map(r => ({
      id: r.id, supplier: r.supplier, supplierId: r.supplier_id, orderId: r.order_id, poNo: r.po_no,
      kind: r.kind, amount: round(r.amount), currency: (r.currency || '').trim(),
      method: r.method, paidAt: r.paid_at, reference: r.reference, note: r.note,
      createdBy: r.created_by,
      /* 未核销：这笔钱没有落到任何一张采购单上，抵扣不了应付 */
      unapplied: !r.order_id,
    }));
}

export async function createPayment(pool, tenantId, input, actor = '') {
  const supplierId = String(input.supplier_id || '').trim();
  const orderId = String(input.order_id || '').trim() || null;
  if (!supplierId) throw Object.assign(new Error('必须指定供应商'), { status: 400 });
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('付款金额必须大于 0'), { status: 400 });
  const kind = String(input.kind || 'balance');
  if (!['deposit', 'balance', 'freight', 'sample', 'refund', 'other'].includes(kind)) {
    throw Object.assign(new Error('付款类型不合法'), { status: 400 });
  }
  const method = String(input.method || 'tt').toLowerCase();
  if (!['tt', 'lc', 'dp', 'da', 'alipay', 'wechat', 'paypal', 'card', 'cash', 'offset', 'other'].includes(method)) {
    throw Object.assign(new Error('付款方式不合法'), { status: 400 });
  }
  const paidAt = input.paid_at ? dateOr(input.paid_at, null) : todayStr();
  if (!paidAt) throw Object.assign(new Error('付款日格式必须是 YYYY-MM-DD'), { status: 400 });
  if (paidAt > todayStr()) throw Object.assign(new Error('付款日不能晚于今天（付款只记已发生的支出）'), { status: 400 });

  let currency = String(input.currency || '').trim().toUpperCase();
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    if (orderId) {
      const o = (await client.query(
        `SELECT id, amount, currency, supplier_id, status FROM petinos.supplier_orders
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [orderId, tenantId])).rows[0];
      if (!o) throw Object.assign(new Error('采购单不存在或不属于当前租户'), { status: 404 });
      if (o.supplier_id !== supplierId) throw Object.assign(new Error('采购单不属于该供应商'), { status: 409 });
      if (o.status === 'cancelled') throw Object.assign(new Error('采购单已取消，不能再登记付款'), { status: 409 });
      currency = currency || String(o.currency || '').trim();
      const paid = Number((await client.query(
        `SELECT COALESCE(SUM(amount),0) AS s FROM petinos.supplier_payments
          WHERE tenant_id = $1 AND order_id = $2 AND kind <> 'sample'`, [tenantId, orderId])).rows[0].s);
      const due = Number(o.amount) - paid;
      /* 样品费不抵扣应付，所以不参与超付判断 */
      if (kind !== 'sample' && input.allow_overpay !== true && amount > due + 0.005) {
        throw Object.assign(new Error(
          `本次 ${amount.toFixed(2)} 超过该采购单未付余额 ${Math.max(due, 0).toFixed(2)}` +
          `（采购额 ${Number(o.amount).toFixed(2)}，已付 ${paid.toFixed(2)}）。` +
          '确认是预付款，请带 allow_overpay=true 重试'), { status: 409 });
      }
    }
    if (!currency) currency = 'USD';
    const id = 'spay-' + crypto.randomBytes(4).toString('hex');
    await client.query(
      `INSERT INTO petinos.supplier_payments
         (id, tenant_id, supplier_id, order_id, kind, amount, currency, method, paid_at, reference, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, tenantId, supplierId, orderId, kind, amount, currency, method, paidAt,
       String(input.reference || '').slice(0, 120), String(input.note || '').slice(0, 500), actor]);
    await client.query('COMMIT');
    return { id, amount, currency, applied: Boolean(orderId) };
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    if (client) client.release();
  }
}

/* ------------------------------------------------------------ 应付（欠款） --- */

const AGING = [
  ['not_due', d => d <= 0],
  ['d1_30', d => d > 0 && d <= 30],
  ['d31_60', d => d > 30 && d <= 60],
  ['d61_90', d => d > 60 && d <= 90],
  ['d90plus', d => d > 90],
];

export async function apDetail(pool, tenantId, { onlyOutstanding = true } = {}) {
  const rows = (await pool.query(
    `SELECT o.id AS order_id, o.po_no, o.status, o.amount, o.currency,
            o.order_date, o.expected_date, o.terms_days,
            a.id AS supplier_id, a.name AS supplier,
            COALESCE(p.paid, 0) AS paid,
            (o.order_date + COALESCE(o.terms_days, t.ap_terms_days)) AS due_date
       FROM petinos.supplier_orders o
       JOIN petinos.tenants t ON t.id = o.tenant_id
       JOIN petinos.accounts a ON a.id = o.supplier_id
       LEFT JOIN LATERAL (
            SELECT SUM(x.amount) AS paid FROM petinos.supplier_payments x
             WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id AND x.kind <> 'sample') p ON true
      WHERE o.tenant_id = $1 AND o.status <> 'cancelled'
      ORDER BY o.order_date DESC
      LIMIT 5001`, [tenantId])).rows;
  const truncated = rows.length > 5000;
  if (truncated) rows.length = 5000;

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const items = rows.map(r => {
    const payable = Number(r.amount);
    const paid = Number(r.paid);
    const due = r.due_date instanceof Date ? r.due_date : new Date(String(r.due_date) + 'T00:00:00');
    return {
      orderId: r.order_id, poNo: r.po_no, supplierId: r.supplier_id, supplier: r.supplier,
      status: r.status, currency: (r.currency || '').trim(),
      payable, paid, outstanding: Math.max(round(payable - paid), 0),
      orderDate: r.order_date, expectedDate: r.expected_date, dueDate: r.due_date,
      overdueDays: Math.round((today - due) / 86400000),
    };
  });

  const live = onlyOutstanding ? items.filter(x => x.outstanding > 0) : items;
  const currencies = [...new Set(live.map(x => x.currency).filter(Boolean))].sort();
  const byCurrency = currencies.map(cur => {
    const rs = live.filter(x => x.currency === cur);
    const payable = round(rs.reduce((s, r) => s + r.payable, 0));
    const paid = round(rs.reduce((s, r) => s + r.paid, 0));
    const outstanding = round(rs.reduce((s, r) => s + r.outstanding, 0));
    const overdue = rs.filter(r => r.outstanding > 0 && r.overdueDays > 0);
    return {
      currency: cur, orders: rs.length, payable, paid, outstanding,
      payRatePct: payable ? Math.round((paid / payable) * 100) : null,
      overdueOrders: overdue.length,
      overdueAmount: round(overdue.reduce((s, r) => s + r.outstanding, 0)),
      maxOverdueDays: overdue.reduce((m, r) => Math.max(m, r.overdueDays), 0),
      aging: AGING.map(([bucket, pred]) => {
        const b = rs.filter(r => r.outstanding > 0 && pred(r.overdueDays));
        return { bucket, count: b.length, amount: round(b.reduce((s, r) => s + r.outstanding, 0)) };
      }),
    };
  });

  /* 未核销付款：钱付出去了但没挂到任何单上，抵扣不了应付 —— 必须单独列，
     否则用户看到"欠款 3200"却发现自己其实已经付了 200 的样品费，会怀疑账错了。 */
  const unapplied = (await pool.query(
    `SELECT p.id, p.amount, p.currency, p.kind, p.paid_at, p.reference, a.name AS supplier
       FROM petinos.supplier_payments p
       JOIN petinos.accounts a ON a.id = p.supplier_id
      WHERE p.tenant_id = $1 AND p.order_id IS NULL AND p.kind <> 'sample'
      ORDER BY p.paid_at DESC LIMIT 50`, [tenantId])).rows
    .map(r => ({ id: r.id, supplier: r.supplier, amount: round(r.amount),
                 currency: (r.currency || '').trim(), kind: r.kind, paidAt: r.paid_at, reference: r.reference }));
  const samplePaid = (await pool.query(
    `SELECT COALESCE(SUM(amount),0) AS s, currency FROM petinos.supplier_payments
      WHERE tenant_id = $1 AND kind = 'sample' GROUP BY currency`, [tenantId])).rows
    .map(r => ({ currency: (r.currency || '').trim(), amount: round(r.s) }));

  const topCreditors = items.filter(x => x.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding).slice(0, 8);

  return {
    items: live,
    truncated,
    onlyOutstanding,
    summary: { byCurrency, topCreditors, unapplied, samplePaid },
  };
}

/* ------------------------------------------------------------------ 比价 --- */
/* 只有一家的品类也叫"比价"没意义，但列表里要能看到它是单源（这是风险信号）。 */

export async function comparableProducts(pool, tenantId, { q = '', limit = 100 } = {}) {
  const like = `%${String(q || '').trim()}%`;
  return (await pool.query(
    `SELECT l.product_key,
            min(l.product_name) AS sample_name,
            count(DISTINCT q.supplier_id)::int AS suppliers,
            count(*)::int AS lines,
            min(l.unit_price) AS min_price,
            max(l.unit_price) AS max_price,
            min(q.currency) AS currency,
            max(q.quote_date) AS last_quote
       FROM petinos.supplier_quote_lines l
       JOIN petinos.supplier_quotes q ON q.id = l.quote_id
      WHERE l.tenant_id = $1 AND q.status <> 'rejected'
        AND (q.valid_until IS NULL OR q.valid_until >= CURRENT_DATE)
        AND ($2 = '%%' OR l.product_key ILIKE $2 OR l.product_name ILIKE $2)
      GROUP BY l.product_key
      ORDER BY count(DISTINCT q.supplier_id) DESC, max(q.quote_date) DESC
      LIMIT $3`, [tenantId, like, Math.min(Number(limit) || 100, 300)])).rows
    .map(r => ({
      productKey: r.product_key,
      productName: r.sample_name,
      suppliers: r.suppliers,
      lines: r.lines,
      minPrice: Number(r.min_price),
      maxPrice: Number(r.max_price),
      currency: (r.currency || '').trim(),
      spreadPct: Number(r.min_price) > 0
        ? Math.round(((Number(r.max_price) - Number(r.min_price)) / Number(r.min_price)) * 100) : null,
      lastQuote: r.last_quote,
      singleSource: r.suppliers < 2,
    }));
}

/**
 * 规格特征值：抽出「数字+单位」与纯数字，排序后拼成签名。
 * 120cm / 2L / 3 levels → "120cm|3"；纯描述文字不影响签名。
 * 抽不出任何数字时返回空串，调用方据此跳过判定（不清楚就别下结论）。
 */
export function sizeSignature(spec) {
  const s = String(spec || '').toLowerCase();
  if (!s) return '';
  const tokens = [...s.matchAll(/(\d+(?:\.\d+)?)\s*(cm|mm|m|l|ml|kg|g|w|v|pcs|inch|in|ft|oz|lb)?\b/g)]
    .map(m => (m[2] ? m[1] + m[2] : m[1]));
  return [...new Set(tokens)].sort().join('|');
}

/** 在「同一数量档」上比较：取 qty ≤ target 的最大档，没有就取最小档（通常＝MOQ）。 */
function pickTier(lines, targetQty) {
  const sorted = [...lines].sort((a, b) => (a.qty || a.moq) - (b.qty || b.moq));
  const eligible = targetQty > 0
    ? sorted.filter(l => (l.qty || l.moq) <= targetQty)
    : [];
  return eligible.length ? eligible[eligible.length - 1] : sorted[0];
}

export async function compare(pool, tenantId, { productKey: pk, targetQty = 0, currency = '' } = {}) {
  const key = String(pk || '').trim();
  if (!key) throw Object.assign(new Error('必须指定 product_key'), { status: 400 });
  const qty = Math.max(0, Math.floor(Number(targetQty) || 0));

  const rows = (await pool.query(
    `SELECT l.*, q.id AS quote_id, q.quote_no, q.quote_date, q.valid_until, q.currency,
            q.incoterm, q.lead_time_days, q.payment_terms, q.status AS quote_status,
            a.id AS supplier_id, a.name AS supplier, a.country_code, a.business_type,
            a.quality_score, a.certifications
       FROM petinos.supplier_quote_lines l
       JOIN petinos.supplier_quotes q ON q.id = l.quote_id
       JOIN petinos.accounts a ON a.id = q.supplier_id
      WHERE l.tenant_id = $1 AND l.product_key = $2 AND q.status <> 'rejected'
      ORDER BY q.quote_date DESC`, [tenantId, key])).rows;

  const today = todayStr();
  const fresh = rows.filter(r => !r.valid_until || String(r.valid_until) >= today);
  const expired = rows.filter(r => r.valid_until && String(r.valid_until) < today);

  /* 同一家可能有多张报价（不同时间）。取**最新一张**作为该供应商的现行报价：
     用历史最好价去比价，会让人以为现在还能拿到那个价。 */
  const bySupplier = new Map();
  for (const r of fresh) {
    if (!bySupplier.has(r.supplier_id)) bySupplier.set(r.supplier_id, []);
    bySupplier.get(r.supplier_id).push(r);
  }
  const picks = [];
  for (const [sid, list] of bySupplier) {
    const latestDate = list.reduce((m, r) => (String(r.quote_date) > String(m) ? String(r.quote_date) : m), '');
    const latest = list.filter(r => String(r.quote_date) === latestDate);
    const tier = pickTier(latest, qty);
    picks.push({
      supplierId: sid,
      supplier: latest[0].supplier,
      countryCode: latest[0].country_code,
      businessType: latest[0].business_type,
      qualityScore: latest[0].quality_score == null ? null : Number(latest[0].quality_score),
      certifications: latest[0].certifications || '',
      sku: tier.sku, productName: tier.product_name, spec: tier.spec, unit: tier.unit,
      currency: (tier.currency || '').trim(),
      incoterm: tier.incoterm, leadTimeDays: tier.lead_time_days,
      paymentTerms: tier.payment_terms, quoteId: tier.quote_id, quoteNo: tier.quote_no,
      quoteDate: tier.quote_date, validUntil: tier.valid_until,
      moq: tier.moq,
      /* 这一档报价对应的数量。比价必须落到具体档位，否则 200 件的价会被
         当成 500 件的价用。 */
      tierQty: tier.qty || tier.moq,
      unitPrice: Number(tier.unit_price),
      lineId: tier.id,
      /* 目标数量低于起订量：单价在这个量上其实拿不到，必须标出来 */
      moqShort: qty > 0 && qty < tier.moq,
      moqTotal: round(tier.moq * Number(tier.unit_price)),
    });
  }

  const currencies = [...new Set(picks.map(p => p.currency).filter(Boolean))].sort();
  const useCur = String(currency || '').trim().toUpperCase()
    || (currencies.length === 1 ? currencies[0]
      : currencies.map(c => ({ c, n: picks.filter(p => p.currency === c).length }))
        .sort((a, b) => b.n - a.n)[0]?.c || '');

  const inCur = picks.filter(p => p.currency === useCur).sort((a, b) => a.unitPrice - b.unitPrice);
  /* 同一 product_key 下规格不一致＝不是同一件东西，价差没有意义。
     但直接比 spec 字符串会天天误报：「120cm, sisal posts, 3 levels」和
     「120cm, 3 levels」是同一款，只是描述详尽程度不同。所以只比**尺寸/容量特征值**
     （数字+单位，或纯数字档位），描述性文字不参与判定。 */
  const sigs = inCur.map(p => sizeSignature(p.spec)).filter(Boolean);
  const specs = [...new Set(inCur.map(p => String(p.spec || '').trim()).filter(Boolean))];
  const sigDiffer = sigs.length >= 2 && new Set(sigs).size > 1;
  const prices = inCur.map(p => p.unitPrice);
  const min = prices.length ? Math.min(...prices) : null;
  const max = prices.length ? Math.max(...prices) : null;
  const median = prices.length
    ? (prices.length % 2 ? prices[(prices.length - 1) / 2]
      : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2)
    : null;
  const incoterms = [...new Set(inCur.map(p => p.incoterm).filter(Boolean))];

  return {
    productKey: key,
    productName: inCur[0]?.productName || expired[0]?.product_name || pk,
    targetQty: qty,
    currency: useCur,
    currencies,
    /* 跨币种只提示不换算：没有汇率就不造到岸价 */
    mixedCurrency: currencies.length > 1,
    incoterms,
    /* 贸易术语不一致时单价不可直接比（FOB 不含运费，CIF 含）。这里不调整，只提示。 */
    incotermMismatch: incoterms.length > 1,
    /* 规格不一致：同 key 但 spec 不同（比如 120cm 和 160cm 共用一个分组）。
       价差在这种情况下是假象，页面要挡住"直接按最低价下单"的冲动。 */
    specDiffer: sigDiffer,
    specs,
    stats: {
      suppliers: inCur.length,
      min, max, median,
      spreadPct: min ? Math.round(((max - min) / min) * 100) : null,
      /* 「最低价」和「能买到的价格」经常不是一回事：最低价那家可能要求 1000 件起订。
         两个数都给，页面才不会拿一个拿不到的价格去砍另一家。 */
      feasible: inCur.filter(p => qty === 0 || qty >= p.moq).length,
      minFeasible: (() => {
        const f = inCur.filter(p => qty === 0 || qty >= p.moq);
        return f.length ? Math.min(...f.map(p => p.unitPrice)) : null;
      })(),
      avgQuality: inCur.filter(p => p.qualityScore != null).length
        ? Math.round(inCur.reduce((s, p) => s + (p.qualityScore || 0), 0)
          / inCur.filter(p => p.qualityScore != null).length)
        : null,
    },
    rows: inCur.map((p, i) => ({
      rank: i + 1,
      label: 'S' + (i + 1),
      supplierId: p.supplierId,
      ...p,
      gapToBestPct: min ? Math.round(((p.unitPrice - min) / min) * 1000) / 10 : null,
      /* 这一档报价是否覆盖到目标数量。不覆盖时估算值是「用该档单价外推」，
         未必能真拿到，页面上要标出来。 */
      tierCovers: qty > 0 ? qty <= p.tierQty : true,
      /* 起订量高于目标量 ⇒ 这个价格在本次采购量下根本下不了单 */
      feasibleAtTarget: qty === 0 ? true : qty >= p.moq,
      /* 估算货款：没给目标量就按起订量算；给了就按目标量算，但档位不覆盖时
         估值只是外推，不是承诺价。 */
      estAmount: round((p.moqShort ? p.moq : (qty || p.tierQty)) * p.unitPrice),
    })),
    excluded: expired.map(r => ({
      supplier: r.supplier, quoteNo: r.quote_no, validUntil: r.valid_until,
      unitPrice: Number(r.unit_price), currency: (r.currency || '').trim(),
      reason: 'expired',
    })),
  };
}

/** AI 解读：只喂算好的表，要求用 S1..Sn 指代，输出后校验编号不越界。 */
export async function analyzeCompare(pool, tenantId, { productKey: pk, targetQty = 0, currency = '', llm, actor = '' }) {
  if (typeof llm !== 'function') throw Object.assign(new Error('模型未配置'), { status: 503 });
  const c = await compare(pool, tenantId, { productKey: pk, targetQty, currency });
  if (!c.rows.length) {
    throw Object.assign(new Error('该品类没有有效报价，无法比价'), { status: 409 });
  }

  const table = c.rows.map(r => ({
    label: r.label,
    供应商: r.supplier,
    国家: r.countryCode || '',
    类型: r.businessType || '',
    单价: r.unitPrice,
    币种: r.currency,
    贸易术语: r.incoterm || '',
    起订量: r.moq,
    报价档位数量: r.tierQty,
    档位是否覆盖目标量: r.tierCovers,
    起订量是否可行: r.feasibleAtTarget,
    规格: r.spec || '',
    交期天: r.leadTimeDays,
    账期条款: r.paymentTerms || '',
    背景分: r.qualityScore,
    认证: r.certifications || '',
    与最低价差: r.gapToBestPct,
  }));

  const prompt = `你是采购分析师。下面是同一品类 ${c.productName}（${c.productKey}）在 ${c.rows.length} 家供应商处的**已经算好**的报价数据。

${JSON.stringify(table, null, 2)}

统计：最低 ${c.stats.min}，中位 ${c.stats.median}，最高 ${c.stats.max}，价差 ${c.stats.spreadPct}%，币种 ${c.currency}${c.targetQty ? `，目标采购量 ${c.targetQty}` : ''}。
${c.specDiffer ? '注意：这些报价的规格并不一致（' + c.specs.join(' / ') + '），价差可能是不同产品造成的，必须先说明这一点。' : ''}
${c.incotermMismatch ? '注意：贸易术语不一致（' + c.incoterms.join(' / ') + '），单价不可直接比较，必须先说明这一点。' : ''}
${c.rows.some(r => !r.tierCovers) ? '注意：部分报价档位没有覆盖目标数量，超出的部分是外推价，不能当作承诺价。' : ''}
${c.rows.some(r => !r.feasibleAtTarget) ? `注意：有供应商起订量高于目标量（${c.rows.filter(r => !r.feasibleAtTarget).map(r => r.label).join('、')}），本次采购量下无法按该价下单；最低价 ${c.stats.min} 与「买得到的最低价」${c.stats.minFeasible ?? '无'} 可能不同。` : ''}

硬性要求：
1. 只能用上面出现过的数字与事实，不得编造供应商、价格、交期或认证。
2. 用 S1、S2… 指代供应商（它们已按单价从低到高排序），不要自己起名。
3. 如果数据不足以支撑某个结论（例如没有交期），直接说数据缺失，不要推测。
4. 不要输出 Markdown 表格，用短段落与短列表。

请输出四段：
【结论】推荐哪一家，一句话理由。
【价差】价差有多大，是否值得为此更换供应商；注意起订量与交期是否抵消了价格优势。
【风险】单源、交期过长、背景分偏低、贸易术语不一致等，只讲数据支持的。
【议价】给一个目标价区间（用上面出现过的数字推导），并说明依据。`;

  const started = Date.now();
  const out = await llm([
    { role: 'system', content: '你只基于给定数据做采购分析，绝不编造事实。' },
    { role: 'user', content: prompt },
  ], { temperature: 0.2, maxTokens: 900 });
  const text = String(out?.text || '').trim();
  if (!text) throw Object.assign(new Error('模型没有返回内容'), { status: 502 });

  /* 后校验：narrative 里出现的 S<数字> 必须落在 S1..Sn 范围内。
     越界说明模型在凭空造供应商，那这段解读不能当作事实展示。 */
  const labels = new Set(c.rows.map(r => r.label));
  const mentioned = [...text.matchAll(/\bS(\d{1,2})\b/g)].map(m => 'S' + m[1]);
  const bogus = [...new Set(mentioned.filter(m => !labels.has(m)))];
  const guard = bogus.length ? 'failed' : (mentioned.length ? 'ok' : 'no-labels');

  const id = 'sqa-' + crypto.randomBytes(4).toString('hex');
  await pool.query(
    `INSERT INTO petinos.supplier_quote_analyses
       (id, tenant_id, product_key, product_name, currency, target_qty, stats, narrative,
        model, provider, latency_ms, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, tenantId, c.productKey, c.productName, c.currency || null, c.targetQty || null,
     JSON.stringify({ stats: c.stats, rows: c.rows.map(r => ({
       label: r.label, supplier: r.supplier, unitPrice: r.unitPrice, currency: r.currency,
       moq: r.moq, leadTimeDays: r.leadTimeDays, qualityScore: r.qualityScore,
       gapToBestPct: r.gapToBestPct, incoterm: r.incoterm })), flags: {
       mixedCurrency: c.mixedCurrency, incotermMismatch: c.incotermMismatch,
     } }),
     text, out?.model || '', out?.provider || '', Date.now() - started, actor]);

  return {
    id, comparison: c,
    narrative: text,
    guard,
    bogusLabels: bogus,
    model: out?.model || '',
    provider: out?.provider || '',
    latencyMs: Date.now() - started,
    /* 越界时不当成事实：页面会把这段标红并提示重新生成 */
    trustworthy: guard !== 'failed',
  };
}
