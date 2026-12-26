/* Customer/supplier resource import: parse -> map -> normalise -> stage -> commit.
 *
 * The shape of this module is a consequence of one decision: **nothing reaches
 * petinos.accounts until a human has seen it.** The import is two-phase:
 *
 *   preview(file)  parses, maps columns, normalises every row, flags duplicates
 *                  against what is already in the database, and stores the
 *                  result in import_rows. Nothing user-visible changes.
 *   commit(batch)  copies the rows the user kept into accounts + contacts.
 *
 * A one-phase import would mean a typo in a column mapping silently writes 470
 * companies with names in the address field, and the only way back is a
 * restore. Two phases cost one extra screen and make that impossible.
 *
 * Every stage records what it decided (mapping.source per field, issues per
 * row) because "the import did something weird" is otherwise unanswerable.
 */
'use strict';

import crypto from 'node:crypto';
import { parseTable, detectHeader } from './table-parse.mjs';
import { mapColumns, FIELDS, FIELD_LABEL } from './column-map.mjs';
import { normalizeRow, cleanText, resolveCountry } from './normalize.mjs';

const MAX_ROWS = 20000;

/* Weighted completeness score, 0-100. This is the "企业背景质量" the reports
 * segment opportunities by: how much we actually know about the company, not
 * how attractive it is. Kept as a plain function so the same input always
 * yields the same number and the UI can explain the breakdown. */
const QUALITY_WEIGHTS = [
  ['name', 20],
  ['country_code', 15],
  ['domain', 15],
  ['city', 10],
  ['email', 10],
  ['categories', 8],
  ['phone', 8],
  ['description', 6],
  ['founded_year', 4],
  ['employee_count', 4]
];

export function qualityScore(rec) {
  let score = 0;
  const breakdown = {};
  for (const [field, w] of QUALITY_WEIGHTS) {
    const v = rec[field];
    const has = Array.isArray(v) ? v.length > 0 : v != null && v !== '';
    if (has) { score += w; breakdown[field] = w; }
  }
  return { score, breakdown };
}

function qualityFlags(rec) {
  const flags = [];
  if (!rec.website) flags.push('no_website');
  if (rec.website && /alibaba|made-in-china|globalsources|1688|taobao|tmall|amazon\./i.test(rec.website)) {
    flags.push('marketplace_url');
  }
  if (!rec.country_code) flags.push('no_country');
  if (!rec.email && !rec.phone) flags.push('no_contact');
  return flags;
}

/* 导出：供应商模块要用同一套归一规则（product_key 与档案去重都靠它）。
   两份实现迟早会漂移，所以只留这一份。 */
export function nameKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/\b(limited|ltd\.?|llc|gmbh|s\.?a\.?|s\.?r\.?l\.?|inc\.?|co\.?|company|corp\.?|a\.?ş\.?|şti\.?)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/* ------------------------------------------------------------------ preview --- */

export async function previewImport({ pool, buffer, filename, kind = 'customer', tenantId, userId, llm = null, useModel = true }) {
  const fileSha = sha256(buffer);
  const parsed = parseTable(buffer, { filename });
  const hi = detectHeader(parsed.rows);
  const headers = parsed.rows[hi].cells.map((h, i) => cleanText(h) || `列${i + 1}`);
  const bodyRows = parsed.rows.slice(hi + 1);
  if (!bodyRows.length) throw Object.assign(new Error('表头下面没有数据行'), { status: 400 });
  if (bodyRows.length > MAX_ROWS) {
    throw Object.assign(new Error(`单次最多导入 ${MAX_ROWS} 行，当前 ${bodyRows.length} 行，请拆分文件`), { status: 400 });
  }

  const map = await mapColumns({ headers, rows: bodyRows, llm, allowModel: useModel && !!llm });
  if (map.mapping.name == null) {
    // Without a name every row is useless; say so before writing a batch.
    throw Object.assign(new Error('无法识别「公司名称」列，请在下方手动指定列对应关系'), {
      status: 422,
      headers,
      mapping: map.mapping
    });
  }

  const batchId = 'imp-' + crypto.randomUUID();
  const seenDomain = new Map();
  const seenName = new Map();
  const staged = [];
  let ready = 0, duplicate = 0, invalid = 0;

  // Two round trips for all existing rows we could collide with: by domain,
  // and by name key. Both are needed — 90% of a real trade-directory export
  // has no website at all, so domain alone would let a re-import of the same
  // file create 285 duplicate companies.
  const probeDomains = [];
  const probeNames = [];
  const firstPass = bodyRows.map(r => normalizeRow(r.cells, map.mapping));
  for (const rec of firstPass) {
    if (rec.domain) probeDomains.push(rec.domain);
    if (rec.name) probeNames.push(nameKey(rec.name));
  }
  const existingByDomain = new Map();
  if (probeDomains.length) {
    const q = await pool.query(
      `SELECT id, name, domain FROM petinos.accounts
        WHERE tenant_id = $1 AND domain = ANY($2::text[])`,
      [tenantId, [...new Set(probeDomains)]]
    );
    for (const row of q.rows) existingByDomain.set(row.domain, row);
  }
  const existingByName = new Map();
  if (probeNames.length) {
    const q = await pool.query(
      `SELECT id, name, name_key, country_code FROM petinos.accounts
        WHERE tenant_id = $1 AND name_key = ANY($2::text[])`,
      [tenantId, [...new Set(probeNames.filter(Boolean))]]
    );
    for (const row of q.rows) existingByName.set(`${row.name_key}|${row.country_code || ''}`, row);
  }

  for (let i = 0; i < bodyRows.length; i++) {
    const r = bodyRows[i];
    const rec = firstPass[i];
    const issues = [...rec.issues];
    const { score } = qualityScore(rec);
    const flags = qualityFlags(rec);
    let status = 'ready';
    let matched = null;

    if (!rec.name) {
      status = 'invalid';
      issues.push('公司名称为空，将跳过');
    } else if (rec.domain && seenDomain.has(rec.domain)) {
      status = 'duplicate';
      matched = seenDomain.get(rec.domain);
      issues.push(`文件内重复：与第 ${matched} 行域名相同`);
    } else if (rec.domain && existingByDomain.has(rec.domain)) {
      status = 'duplicate';
      matched = existingByDomain.get(rec.domain).id;
      issues.push(`库里已存在同名域名的客户：${existingByDomain.get(rec.domain).name}`);
    } else {
      const nk = nameKey(rec.name) + '|' + (rec.country_code || '');
      const dbHit = existingByName.get(nk);
      if (nk !== '|' && dbHit) {
        status = 'duplicate';
        matched = dbHit.id;
        issues.push(`库里已存在同名同国家的客户：${dbHit.name}`);
      } else if (nk !== '|' && seenName.has(nk)) {
        status = 'duplicate';
        matched = seenName.get(nk);
        issues.push(`文件内重复：与第 ${matched} 行公司名相同`);
      }
    }

    if (status === 'ready') {
      if (rec.domain) seenDomain.set(rec.domain, r.line);
      const nk = nameKey(rec.name) + '|' + (rec.country_code || '');
      if (nk !== '|') seenName.set(nk, r.line);
      ready++;
    } else if (status === 'duplicate') duplicate++;
    else invalid++;

    const normalized = {
      ...rec,
      quality_score: score,
      quality_flags: flags,
      source_row_no: r.line
    };
    staged.push({ rowNo: r.line, raw: r.cells, normalized, status, issues, matched });
  }

  const client = await pool.connect();
  let batch;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO petinos.import_batches
         (id, tenant_id, filename, file_bytes, file_sha256, sheet, headers, mapping, mapping_source,
          model_provider, model_name, model_notes, kind, rows_total, rows_ready, rows_duplicate,
          rows_invalid, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'preview',$18)`,
      [batchId, tenantId, filename, buffer.length, fileSha, parsed.sheet || null,
       JSON.stringify(headers), JSON.stringify(map.mapping), JSON.stringify(map.source),
       map.modelUsed ? (llm?.provider || 'model') : null, map.modelUsed ? (llm?.model || null) : null,
       map.modelNotes || map.modelError || null, kind,
       bodyRows.length, ready, duplicate, invalid, userId || null]
    );

    // Bulk insert the staging rows: 470 single INSERTs is 470 round trips.
    const CHUNK = 200;
    for (let i = 0; i < staged.length; i += CHUNK) {
      const slice = staged.slice(i, i + CHUNK);
      const values = [];
      const params = [];
      slice.forEach((s, j) => {
        const b = j * 7;
        values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7})`);
        params.push(tenantId, batchId, s.rowNo, JSON.stringify(s.raw), JSON.stringify(s.normalized),
          s.status, s.issues.length ? s.issues : []);
      });
      await client.query(
        `INSERT INTO petinos.import_rows (tenant_id, batch_id, row_no, raw, normalized, status, issues)
         VALUES ${values.join(',')}`,
        params
      );
    }
    // matched_account_id 单独补，避免影响主批量写入的列顺序
    for (const s of staged) {
      if (s.status === 'duplicate' && s.matched && String(s.matched).startsWith('acc')) {
        await client.query(
          `UPDATE petinos.import_rows SET matched_account_id = $1 WHERE batch_id = $2 AND row_no = $3`,
          [s.matched, batchId, s.rowNo]
        );
      }
    }
    await client.query('COMMIT');
    batch = { id: batchId };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  return {
    batchId: batch.id,
    filename,
    fileBytes: buffer.length,
    sheet: parsed.sheet || null,
    sheets: parsed.sheets || [],
    headers,
    mapping: map.mapping,
    mappingSource: map.source,
    mappingConfidence: map.confidence,
    unmappedHeaders: map.unmappedHeaders.map(x => x.header),
    labels: FIELD_LABEL,
    fields: FIELDS,
    model: { used: map.modelUsed, notes: map.modelNotes, error: map.modelError, rejected: map.rejected },
    warnings: parsed.warnings || [],
    stats: { total: bodyRows.length, ready, duplicate, invalid },
    rows: staged.slice(0, 50).map(s => ({
      rowNo: s.rowNo, status: s.status, issues: s.issues,
      name: s.normalized.name, country: s.normalized.country, country_code: s.normalized.country_code,
      city: s.normalized.city, domain: s.normalized.domain,
      quality_score: s.normalized.quality_score, quality_flags: s.normalized.quality_flags
    }))
  };
}

/* -------------------------------------------------------------------- remap --- */

/** Re-run normalisation for an existing batch with a corrected mapping.
 *  The original file is not kept on disk — only raw cells in import_rows — so
 *  remapping replays from those, which is also why the mapping can be fixed
 *  without asking the user to upload again. */
export async function remapImport({ pool, batchId, mapping, tenantId }) {
  const b = (await pool.query(
    `SELECT * FROM petinos.import_batches WHERE id = $1 AND tenant_id = $2`, [batchId, tenantId]
  )).rows[0];
  if (!b) throw Object.assign(new Error('导入批次不存在'), { status: 404 });
  if (b.status !== 'preview') throw Object.assign(new Error('该批次已提交或已作废，不能修改映射'), { status: 409 });

  const clean = {};
  for (const [field, idx] of Object.entries(mapping || {})) {
    if (!FIELDS.includes(field)) continue;
    const n = Number(idx);
    if (!Number.isInteger(n) || n < 0) continue;
    clean[field] = n;
  }
  if (clean.name == null) throw Object.assign(new Error('必须指定「公司名称」列'), { status: 422 });

  const rows = (await pool.query(
    `SELECT row_no, raw FROM petinos.import_rows WHERE batch_id = $1 ORDER BY row_no`, [batchId]
  )).rows;

  const src = { ...(b.mapping_source || {}) };
  for (const f of Object.keys(clean)) src[f] = 'manual';

  let ready = 0, duplicate = 0, invalid = 0;
  const seenDomain = new Map();
  const seenName = new Map();

  const pass1 = rows.map(r => normalizeRow(r.raw, clean));
  const domains = pass1.map(r => r.domain).filter(Boolean);
  const names = pass1.map(r => (r.name ? nameKey(r.name) : '')).filter(Boolean);
  const existing = new Map();
  if (domains.length) {
    const q = await pool.query(
      `SELECT id, name, domain FROM petinos.accounts WHERE tenant_id = $1 AND domain = ANY($2::text[])`,
      [tenantId, [...new Set(domains)]]
    );
    for (const row of q.rows) existing.set(row.domain, row);
  }
  // 名称 + 国家兜底：域名缺失时的唯一去重依据，必须和 previewImport 一致。
  const existingName = new Map();
  if (names.length) {
    const q = await pool.query(
      `SELECT id, name, name_key, country_code FROM petinos.accounts
        WHERE tenant_id = $1 AND name_key = ANY($2::text[])`,
      [tenantId, [...new Set(names)]]
    );
    for (const row of q.rows) existingName.set(`${row.name_key}|${row.country_code || ''}`, row);
  }

  const updates = [];
  for (let ri = 0; ri < rows.length; ri++) {
    const r = rows[ri];
    const rec = pass1[ri];
    const issues = [...rec.issues];
    const { score } = qualityScore(rec);
    const flags = qualityFlags(rec);
    let status = 'ready';
    let matched = null;
    if (!rec.name) { status = 'invalid'; issues.push('公司名称为空，将跳过'); }
    else if (rec.domain && existing.has(rec.domain)) {
      status = 'duplicate'; matched = existing.get(rec.domain).id;
      issues.push(`库里已存在同名域名的客户：${existing.get(rec.domain).name}`);
    } else if (rec.domain && seenDomain.has(rec.domain)) {
      status = 'duplicate'; matched = seenDomain.get(rec.domain);
      issues.push(`文件内重复：与第 ${matched} 行域名相同`);
    } else {
      const nk = nameKey(rec.name) + '|' + (rec.country_code || '');
      if (nk !== '|' && seenName.has(nk)) {
        status = 'duplicate'; matched = seenName.get(nk);
        issues.push(`文件内重复：与第 ${matched} 行公司名相同`);
      }
    }
    if (status === 'ready') {
      if (rec.domain) seenDomain.set(rec.domain, r.row_no);
      const nk = nameKey(rec.name) + '|' + (rec.country_code || '');
      if (nk !== '|') seenName.set(nk, r.row_no);
      ready++;
    } else if (status === 'duplicate') duplicate++; else invalid++;

    updates.push({
      rowNo: r.row_no, status, issues, matched,
      normalized: { ...rec, quality_score: score, quality_flags: flags, source_row_no: r.row_no }
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const u of updates) {
      await client.query(
        `UPDATE petinos.import_rows
            SET normalized = $1, status = $2, issues = $3, matched_account_id = $4
          WHERE batch_id = $5 AND row_no = $6`,
        [JSON.stringify(u.normalized), u.status, u.issues.length ? u.issues : [], u.matched, batchId, u.rowNo]
      );
    }
    await client.query(
      `UPDATE petinos.import_batches
          SET mapping = $1, mapping_source = $2, rows_ready = $3, rows_duplicate = $4, rows_invalid = $5
        WHERE id = $6 AND tenant_id = $7`,
      [JSON.stringify(clean), JSON.stringify(src), ready, duplicate, invalid, batchId, tenantId]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  return {
    batchId, mapping: clean, mappingSource: src,
    stats: { total: rows.length, ready, duplicate, invalid },
    rows: updates.slice(0, 50).map(u => ({
      rowNo: u.rowNo, status: u.status, issues: u.issues,
      name: u.normalized.name, country: u.normalized.country, country_code: u.normalized.country_code,
      city: u.normalized.city, domain: u.normalized.domain,
      quality_score: u.normalized.quality_score, quality_flags: u.normalized.quality_flags
    }))
  };
}

/* ------------------------------------------------------------------- commit --- */

export async function commitImport({ pool, batchId, tenantId, userId, includeDuplicates = false }) {
  const b = (await pool.query(
    `SELECT * FROM petinos.import_batches WHERE id = $1 AND tenant_id = $2`, [batchId, tenantId]
  )).rows[0];
  if (!b) throw Object.assign(new Error('导入批次不存在'), { status: 404 });
  if (b.status === 'committed') throw Object.assign(new Error('该批次已经提交过'), { status: 409 });
  if (b.status === 'discarded') throw Object.assign(new Error('该批次已作废'), { status: 409 });

  const rows = (await pool.query(
    `SELECT id, row_no, normalized, status FROM petinos.import_rows
      WHERE batch_id = $1 AND status = ANY($2::text[]) ORDER BY row_no`,
    [batchId, includeDuplicates ? ['ready', 'duplicate'] : ['ready']]
  )).rows;

  let inserted = 0, skipped = 0, merged = 0;
  const errors = [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let rowIdx = 0;
    for (const r of rows) {
      const n = r.normalized || {};
      if (!n.name) { skipped++; continue; }
      // Per-row SAVEPOINT. Without it, one bad row aborts the whole
      // transaction and every later statement fails with
      // "current transaction is aborted" — which is exactly what happened
      // before this was here, and the row-level catch then hid the real
      // cause (a text[] column fed a JSON string).
      const sp = `sp_row_${rowIdx++}`;
      await client.query(`SAVEPOINT ${sp}`);
      const id = 'acc-' + crypto.randomUUID();
      try {
        const res = await client.query(
          `INSERT INTO petinos.accounts
             (id, tenant_id, kind, name, name_key, name_en, name_local, country, country_code, province, city, address,
              website, domain, email, phone, business_type, categories, description, description_en,
              founder, founded_year, employee_count, annual_revenue, certifications, brand, logo_url,
              customer_refs, export_countries, source, source_batch_id, source_row_no,
              quality_score, quality_flags, tags, owner_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,
                   $25,$26,$27,$28,$29,'excel_import',$30,$31,$32,$33,$34,$35)
           ON CONFLICT (tenant_id, domain) WHERE domain IS NOT NULL DO NOTHING
           RETURNING id`,
          // Array params (categories / quality_flags / tags) go in as JS
          // arrays. node-pg renders those as `{a,b}`; JSON.stringify would
          // produce `["a","b"]`, which PostgreSQL rejects as a malformed array
          // literal.
          [id, tenantId, b.kind, n.name, nameKey(n.name), n.name_en, n.name_local, n.country, n.country_code,
           n.province, n.city, n.address, n.website, n.domain, n.email, n.phone, n.business_type,
           Array.isArray(n.categories) ? n.categories : [],
           n.description, n.description_en, n.founder, n.founded_year, n.employee_count, n.annual_revenue,
           n.certifications, n.brand, n.logo_url, n.customer_refs, n.export_countries,
           batchId, r.row_no, n.quality_score ?? null,
           // 负责人留空（未指派）。以前这里写的是 `userId || null`，于是"谁导的批次
           // 谁就负责所有客户" —— 生产上 231 家客户 228 家全挂 admin，
           // 界面上"我负责 231 家"是假数字，也让真正的交接无从体现。
           // 名录还没分给人，就如实显示未指派，由业务自己认领/转移。
           Array.isArray(n.quality_flags) ? n.quality_flags : [], [], null]
        );
        if (!res.rowCount) {
          // Domain already taken — the unique index did its job.
          merged++;
          await client.query(
            `UPDATE petinos.import_rows SET status = 'skipped', issues = array_append(issues, '提交时发现域名已存在，跳过')
              WHERE id = $1`, [r.id]
          );
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          continue;
        }
        const accountId = res.rows[0].id;
        for (const c of n.contacts || []) {
          if (!c.name && !c.email && !c.phone) continue;
          await client.query(
            `INSERT INTO petinos.account_contacts (tenant_id, account_id, name, title, email, phone, is_primary, source_batch_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [tenantId, accountId, c.name || null, c.title || null, c.email || null, c.phone || null,
             (n.contacts || []).indexOf(c) === 0, batchId]
          );
        }
        await client.query(`UPDATE petinos.import_rows SET status = 'imported', account_id = $1 WHERE id = $2`,
          [accountId, r.id]);
        await client.query(`RELEASE SAVEPOINT ${sp}`);
        inserted++;
      } catch (e) {
        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
        skipped++;
        errors.push(`第 ${r.row_no} 行：${e.message}`);
      }
    }
    await client.query(
      `UPDATE petinos.import_batches
          SET status = 'committed', committed_at = now(), rows_committed = $1
        WHERE id = $2 AND tenant_id = $3`,
      [inserted, batchId, tenantId]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  return { batchId, inserted, skipped, merged, errors: errors.slice(0, 20), status: 'committed' };
}

export async function discardBatch({ pool, batchId, tenantId }) {
  const r = await pool.query(
    `UPDATE petinos.import_batches SET status = 'discarded'
      WHERE id = $1 AND tenant_id = $2 AND status = 'preview' RETURNING id`,
    [batchId, tenantId]
  );
  if (!r.rowCount) throw Object.assign(new Error('批次不存在或已提交'), { status: 409 });
  // Staging rows go away with the batch; accounts already written stay.
  await pool.query(`DELETE FROM petinos.import_rows WHERE batch_id = $1 AND status <> 'imported'`, [batchId]);
  return { batchId, status: 'discarded' };
}

export async function listBatches({ pool, tenantId, limit = 20 }) {
  const q = await pool.query(
    `SELECT id, filename, kind, rows_total, rows_ready, rows_duplicate, rows_invalid, rows_committed,
            status, model_provider, created_at, committed_at
       FROM petinos.import_batches WHERE tenant_id = $1
      ORDER BY created_at DESC LIMIT $2`,
    [tenantId, Math.min(100, Number(limit) || 20)]
  );
  return { items: q.rows };
}

export async function listAccounts({ pool, tenantId, q = '', kind = '', limit = 50, offset = 0 }) {
  const term = String(q || '').trim();
  const params = [tenantId];
  let where = 'tenant_id = $1';
  if (kind) { params.push(kind); where += ` AND kind = $${params.length}`; }
  if (term) {
    params.push('%' + term.replace(/[%_]/g, m => '\\' + m) + '%');
    where += ` AND (name ILIKE $${params.length} OR name_en ILIKE $${params.length} OR domain ILIKE $${params.length})`;
  }
  params.push(Math.min(500, Number(limit) || 50), Number(offset) || 0);
  const rows = await pool.query(
    `SELECT id, kind, name, name_en, country, country_code, city, domain, email, phone, business_type,
            categories, quality_score, quality_flags, source, created_at
       FROM petinos.accounts WHERE ${where}
      ORDER BY quality_score DESC NULLS LAST, name
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = await pool.query(`SELECT count(*)::int AS n FROM petinos.accounts WHERE ${where}`,
    params.slice(0, params.length - 2));
  return { items: rows.rows, total: total.rows[0].n };
}

export { FIELDS, FIELD_LABEL };
