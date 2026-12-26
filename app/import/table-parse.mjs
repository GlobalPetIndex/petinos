/* Dependency-free table reader for the import pipeline.
 *
 * Why not `xlsx` / `exceljs`:
 *   - the sidecar ships with exactly one runtime dependency (`pg`), and every
 *     extra module is copied into the .app (Resources/sidecar/node_modules).
 *     exceljs alone is ~5 MB and drags in a tree of streams helpers.
 *   - SheetJS on npm is pinned at 0.18.5 (2022); the maintained builds are
 *     CDN-only. A spreadsheet parser handling customer contact data is not
 *     where I want an unpatched parser.
 *   - the desktop app must work offline on macOS *and* Windows; fewer moving
 *     parts is the whole argument.
 *
 * So: a plain RFC 4180 CSV reader plus a minimal XLSX reader (zip central
 * directory + inflateRaw + sharedStrings + sheet XML). It handles what real
 * business exports contain — BOM, CRLF, quoted fields with commas/newlines,
 * inline strings, shared formulas' cached values, multiple sheets — and
 * refuses anything it cannot read rather than guessing.
 */
'use strict';

import zlib from 'node:zlib';

/* ------------------------------------------------------------------ csv --- */

/** Split one CSV buffer into a matrix. Quoted fields may contain the
 *  delimiter, CR/LF and doubled quotes. A stray unclosed quote escalates to a
 *  warning instead of silently truncating the file. */
export function parseCsvMatrix(text, { delimiter } = {}) {
  const warnings = [];
  let s = text;
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1); // BOM
  const delim = delimiter || sniffDelimiter(s);
  const rows = [];
  let row = [];
  let field = '';
  let i = 0;
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  while (i < s.length) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      if (ch === '\n') line++;
      field += ch; i++; continue;
    }
    if (ch === '"' && field === '') { inQuotes = true; i++; continue; }
    if (ch === delim) { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') {
      // CRLF or lone CR both end the record; eat the LF if present.
      row.push(field); field = '';
      rows.push({ cells: row, line: rowStartLine });
      row = [];
      i += s[i + 1] === '\n' ? 2 : 1;
      line++; rowStartLine = line;
      continue;
    }
    if (ch === '\n') {
      row.push(field); field = '';
      rows.push({ cells: row, line: rowStartLine });
      row = [];
      i++; line++; rowStartLine = line;
      continue;
    }
    field += ch; i++;
  }
  if (inQuotes) warnings.push(`引号未闭合（从第 ${rowStartLine} 行开始），文件可能被截断`);
  if (field !== '' || row.length) { row.push(field); rows.push({ cells: row, line: rowStartLine }); }

  // Drop fully-empty trailing/interspersed rows but keep their line numbers.
  const kept = rows.filter(r => r.cells.some(c => String(c).trim() !== ''));
  return { rows: kept, delimiter: delim, warnings };
}

function sniffDelimiter(text) {
  const head = text.slice(0, 8192).split(/\r?\n/).slice(0, 5).join('\n');
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  for (const ch of head) if (ch in counts) counts[ch]++;
  let best = ',';
  for (const k of Object.keys(counts)) if (counts[k] > counts[best]) best = k;
  return best;
}

/* ----------------------------------------------------------------- xlsx --- */

/** Minimal ZIP reader: returns Map<name, Buffer> for stored/deflated entries.
 *  Uses the central directory (not local headers) because local headers of
 *  streamed zips may carry size 0 and a data descriptor. */
export function unzip(buffer) {
  const files = new Map();
  const EOCD_SIG = 0x06054b50;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66000); i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 xlsx/zip：找不到中央目录');
  const count = buffer.readUInt16LE(eocd + 10);
  let off = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(off) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(off + 10);
    const compSize = buffer.readUInt32LE(off + 20);
    const nameLen = buffer.readUInt16LE(off + 28);
    const extraLen = buffer.readUInt16LE(off + 30);
    const commentLen = buffer.readUInt16LE(off + 32);
    const localOff = buffer.readUInt32LE(off + 42);
    const name = buffer.toString('utf8', off + 46, off + 46 + nameLen);
    // Local header: 30 fixed bytes + name + extra, then the payload.
    const lNameLen = buffer.readUInt16LE(localOff + 26);
    const lExtraLen = buffer.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    try {
      files.set(name, method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw));
    } catch (e) {
      throw new Error(`无法解压 ${name}: ${e.message}`);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function colToIndex(ref) {
  const m = /^([A-Z]+)/.exec(ref || '');
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Read the first sheet (or a named one) into a matrix of strings.
 *  Numeric cells keep their raw text (a "2024" year must not become 2024.0). */
export function readXlsxMatrix(buffer, { sheetName } = {}) {
  const files = unzip(buffer);
  const warnings = [];

  const shared = [];
  const ssBuf = files.get('xl/sharedStrings.xml');
  if (ssBuf) {
    const xml = ssBuf.toString('utf8');
    // Each <si> may contain several <t> runs; concatenating them is correct.
    for (const si of xml.match(/<si\b[\s\S]*?<\/si>/g) || []) {
      const parts = [...si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => decodeXml(m[1]));
      shared.push(parts.join(''));
    }
  }

  // Sheet list, in workbook order.
  const wbBuf = files.get('xl/workbook.xml');
  const relBuf = files.get('xl/_rels/workbook.xml.rels');
  let sheets = [];
  if (wbBuf && relBuf) {
    const relMap = new Map();
    for (const m of relBuf.toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /Id="([^"]+)"/.exec(m[0]);
      const tgt = /Target="([^"]+)"/.exec(m[0]);
      if (id && tgt) relMap.set(id[1], tgt[1].replace(/^\/?xl\//, '').replace(/^\//, ''));
    }
    for (const m of wbBuf.toString('utf8').matchAll(/<sheet\b[^>]*>/g)) {
      const name = /name="([^"]*)"/.exec(m[0]);
      const rid = /r:id="([^"]+)"/.exec(m[0]);
      if (rid) sheets.push({ name: name ? decodeXml(name[1]) : '', path: 'xl/' + relMap.get(rid[1]) });
    }
  }
  if (!sheets.length) {
    sheets = [...files.keys()]
      .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .sort()
      .map(k => ({ name: k, path: k }));
  }
  const target = sheetName ? sheets.find(s => s.name === sheetName) : sheets[0];
  if (!target) throw new Error('xlsx 里找不到工作表');
  const sheetBuf = files.get(target.path);
  if (!sheetBuf) throw new Error('xlsx 工作表缺失: ' + target.path);

  const xml = sheetBuf.toString('utf8');
  const matrix = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rm;
  let maxCol = 0;
  while ((rm = rowRe.exec(xml))) {
    const rNum = /r="(\d+)"/.exec(rm[1]);
    const rowIndex = rNum ? Number(rNum[1]) - 1 : matrix.length;
    const cells = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      const refM = /r="([A-Z]+\d+)"/.exec(attrs);
      const idx = refM ? colToIndex(refM[1]) : cells.length;
      const type = (/t="([^"]+)"/.exec(attrs) || [])[1] || '';
      let value = '';
      if (type === 'inlineStr') {
        value = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => decodeXml(m[1])).join('');
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vm ? decodeXml(vm[1]) : '';
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else value = raw;
      }
      if (value !== '') cells[idx] = value;
    }
    if (cells.length > maxCol) maxCol = cells.length;
    matrix[rowIndex] = cells;
  }
  for (let i = 0; i < matrix.length; i++) {
    const r = matrix[i] || [];
    matrix[i] = Array.from({ length: maxCol }, (_v, j) => (r[j] == null ? '' : String(r[j])));
  }
  const rows = matrix
    .map((cells, i) => ({ cells, line: i + 1 }))
    .filter(r => r.cells.some(c => String(c).trim() !== ''));
  return { rows, sheets: sheets.map(s => s.name), sheet: target.name, warnings };
}

/* --------------------------------------------------------------- facade --- */

/** Detect format by magic bytes, not by filename: users rename .xlsx to .csv
 *  and mail clients rewrite extensions. */
export function parseTable(buffer, { filename = '', sheetName } = {}) {
  if (!buffer || !buffer.length) throw new Error('文件为空');
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  let out;
  if (isZip) {
    out = readXlsxMatrix(buffer, { sheetName });
  } else {
    // txt/csv. Treat UTF-16 BOMs as unsupported rather than mojibake.
    if (buffer.length > 2 && (buffer[0] === 0xff && buffer[1] === 0xfe)) throw new Error('不支持 UTF-16 编码的 CSV，请另存为 UTF-8');
    let text = buffer.toString('utf8');
    if (text.includes('\uFFFD') && text.split('\uFFFD').length > text.length / 200) {
      throw new Error('文件不是 UTF-8 编码，请另存为「CSV UTF-8」后重试');
    }
    const m = parseCsvMatrix(text);
    out = { rows: m.rows, warnings: m.warnings, sheets: [], sheet: null, delimiter: m.delimiter };
  }
  if (!out.rows.length) throw new Error('文件里没有可读的数据行');
  return { ...out, filename };
}

/** Split the matrix into header + body.
 *
 * Header detection is deliberately simple but not naive: the header is the
 * first row that (a) has at least two non-empty cells and (b) is not itself
 * almost entirely numeric. Real exports sometimes carry a title row
 * ("土耳其宠物用品企业名录") above the actual header. */
export function detectHeader(rows, { maxScan = 8 } = {}) {
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const cells = rows[i].cells;
    const nonEmpty = cells.filter(c => String(c).trim() !== '');
    if (nonEmpty.length < 2) continue;
    const numericish = nonEmpty.filter(c => /^[\d.,%\-+\s]+$/.test(String(c))).length;
    if (numericish / nonEmpty.length > 0.5) continue;
    return i;
  }
  return 0;
}
