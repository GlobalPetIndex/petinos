/**
 * 公司抬头（letterhead）的验收。
 *
 * 这条链路的缺口很具体：出口商自己的地址、银行、SWIFT、签字人原本在库里
 * 没有列，于是三处代码把卖方名写死成 'PetInOS Demo Supplier'，
 * 每张 PI 的 BANK INFORMATION 块都是空的 —— FOB TT 30% 的客户拿到一张
 * 没有账号的 PI，等于被要求"先别打钱"。
 *
 * 这里验四件事：
 *   1. 抬头能写进库、能读回来、缺项能算出来
 *   2. SWIFT 与国家码有格式校验（写错的代价是把钱打到不存在的路径上）
 *   3. 导出的 PDF 里真的印出了抬头（银行四项 / 签字人 / 页脚条款）
 *   4. 单据自己给的值优先于抬头，空串不算"给了值"
 *
 * 会改租户设置，所以跑之前先快照、跑完还原 —— 这个测试不能把生产抬头改掉。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');
const TAG = `LH-${process.pid}`;

let pass = 0, fail = 0, skip = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};
const skipped = (name, why) => { console.log(`SKIP ${name}（${why}）`); skip++; };

const call = async (method, p, body) => {
  const r = await fetch(BASE + p, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null;
  try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
};

/* PDF 里的文字是最终事实：接口返回 200 不代表印出来有内容。
   没有 pdftotext 就明说跳过，不假装通过。 */
const hasPdftotext = (() => {
  try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; }
  catch { return false; }
})();

function pdfText(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-test-'));
  const pdf = path.join(dir, 'x.pdf');
  const txt = path.join(dir, 'x.txt');
  try {
    fs.writeFileSync(pdf, Buffer.from(body.pdf_base64, 'base64'));
    execFileSync('pdftotext', ['-layout', pdf, txt]);
    return fs.readFileSync(txt, 'utf8');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}

const SAMPLE = {
  pi_no: `PI-${TAG}`, date: '2026-11-01', buyer: 'PREVIEW BUYER LTD.',
  currency: 'USD', incoterm: 'FOB',
  lines: [{ description: 'letterhead test line', qty: 1, unit: 'PCS', unit_price: 1 }],
};

/* ── 快照 ─────────────────────────────────────────────────────────────── */
const before = (await call('GET', '/api/settings')).body;
if (!before.tenant) {
  console.log(`SKIP letterhead（拿不到 /api/settings：${JSON.stringify(before).slice(0, 120)}）`);
  process.exit(77);
}
const original = before.tenant.letterhead || {};

const restore = async () => {
  const payload = {};
  for (const [k, v] of Object.entries(original)) payload[k] = v ?? '';
  payload.name = before.tenant.name;
  try { await call('PATCH', '/api/settings', payload); } catch {}
};
process.on('exit', () => { try { restore(); } catch {} });

const FULL = {
  legal_name: `义乌抬头上限测试 ${TAG}`,
  tax_id: '91330782MA2TEST00A',
  customs_code: '3319960001',
  address: '北苑街道机场路 588 号 3 号楼',
  city: '义乌',
  province: '浙江省',
  postcode: '322000',
  country: '中国',
  country_code: 'cn',
  phone: '+86 579 8888 0000',
  email: `lh-${process.pid}@example.com`,
  website: 'https://letterhead.example',
  bank_account_name: 'YIWU LETTERHEAD TEST CO., LTD.',
  bank_name: 'Bank of China, Yiwu Branch',
  bank_address: 'No.1 Chouzhou Road, Yiwu',
  bank_account: '3880 1234 5678 901',
  bank_swift: 'BKCHCNBJ950',
  signatory: 'Guobing Testsigner',
  letterhead_note: '本文条款来自抬头，不来自单据。',
};

/* ── 1. 写 & 读 ───────────────────────────────────────────────────────── */
const w = await call('PATCH', '/api/settings', FULL);
check('抬头能写进库，接口回 200', () => {
  if (w.status !== 200) throw new Error(`HTTP ${w.status} ${JSON.stringify(w.body).slice(0, 160)}`);
});
const lh = (w.body.tenant || {}).letterhead || {};
check('抬头字段原样读回', () => {
  const bad = Object.keys(FULL).filter(k => {
    const want = k === 'country_code' ? 'CN' : FULL[k];
    return String(lh[k] ?? '') !== String(want);
  });
  if (bad.length) throw new Error(`这些字段没对上：${bad.map(k => `${k}(${JSON.stringify(lh[k])}≠${JSON.stringify(FULL[k])})`).join(', ')}`);
});
check('抬头齐了就不再报缺项', () => {
  const miss = (w.body.tenant || {}).letterheadReady || [];
  if (miss.length) throw new Error(`仍报缺：${miss.map(x => x.label).join('、')}`);
});

/* 缺项必须逐条报，因为缺地址和缺 SWIFT 后果完全不同 */
const q1 = await call('PATCH', '/api/settings', { bank_swift: '', bank_account: '' });
check('清掉 SWIFT 与账号后，缺项列表点名这两项', () => {
  const miss = (q1.body.tenant || {}).letterheadReady || [];
  const keys = miss.map(x => x.key);
  if (!keys.includes('bank_swift')) throw new Error(`缺项里没有 bank_swift：${JSON.stringify(keys)}`);
  if (!keys.includes('bank_account')) throw new Error(`缺项里没有 bank_account：${JSON.stringify(keys)}`);
});
check('清空某字段是真的写进库（空串生效，不是被忽略）', () => {
  const v = ((q1.body.tenant || {}).letterhead || {}).bank_swift;
  if (String(v || '') !== '') throw new Error(`bank_swift 应该是空的，实际「${v}」`);
});

/* ── 2. 校验 ─────────────────────────────────────────────────────────── */
const bad1 = await call('PATCH', '/api/settings', { bank_swift: 'BKCHCN' });      // 6 位，太短
check('SWIFT 位数不对 → 400', () => {
  if (bad1.status !== 400) throw new Error(`HTTP ${bad1.status}`);
  if (!/SWIFT/i.test(bad1.body.error || '')) throw new Error(`话术不对：${bad1.body.error}`);
});
const bad2 = await call('PATCH', '/api/settings', { bank_swift: 'BKCH-CNBJ' });   // 有连字符
check('SWIFT 含非法字符 → 400', () => {
  if (bad2.status !== 400) throw new Error(`HTTP ${bad2.status}`);
});
const ok8 = await call('PATCH', '/api/settings', { bank_swift: 'BKCHCNBJ' });      // 8 位合法
check('8 位 SWIFT 接受', () => {
  if (ok8.status !== 200) throw new Error(`HTTP ${ok8.status}`);
});
const bad3 = await call('PATCH', '/api/settings', { country_code: 'DD' });
check('废止的国家码 DD → 400', () => {
  if (bad3.status !== 400) throw new Error(`HTTP ${bad3.status}`);
});

/* ── 3. 印出来才算数 ─────────────────────────────────────────────────── */
await call('PATCH', '/api/settings', FULL);
const pi = await call('POST', '/api/documents/export', { type: 'pi', data: SAMPLE });
check('PI 导出成功且非空', () => {
  if (pi.status !== 200) throw new Error(`HTTP ${pi.status} ${JSON.stringify(pi.body).slice(0, 160)}`);
  if (!(pi.body.bytes > 10000)) throw new Error(`只有 ${pi.body.bytes} 字节`);
});

if (hasPdftotext) {
  const txt = pdfText(pi.body);
  const upper = txt.toUpperCase();
  check('PI 印出了出口商全称', () => {
    if (!txt.includes(FULL.legal_name)) throw new Error('PDF 里没有 legal_name');
  });
  check('PI 印出了地址行（含邮编与国家）', () => {
    for (const s of [FULL.address, FULL.city, FULL.postcode]) {
      if (!txt.includes(s)) throw new Error(`地址缺「${s}」`);
    }
  });
  check('PI 的 BANK INFORMATION 四项齐全', () => {
    for (const s of [FULL.bank_account_name, FULL.bank_name, FULL.bank_account, FULL.bank_swift]) {
      if (!upper.includes(s.toUpperCase())) throw new Error(`银行块缺「${s}」`);
    }
  });
  check('PI 印出了签字人姓名（不只是一行 Authorized Signatory）', () => {
    if (!txt.includes(FULL.signatory)) throw new Error('PDF 里没有签字人姓名');
  });
  check('PI 印出了抬头里的页脚条款', () => {
    if (!txt.includes(FULL.letterhead_note)) throw new Error('PDF 里没有页脚条款');
  });

  /* 单据自己给的值要盖过抬头 —— 换收款主体、走离岸公司都靠这条 */
  const ovr = await call('POST', '/api/documents/export', { type: 'pi', data: {
    ...SAMPLE, pi_no: `PI-OVR-${TAG}`, seller: 'OFFSHORE SELLER PTE LTD',
    account: '9999 0000 1111', swift: 'DBSSSGSG',
  } });
  const otxt = pdfText(ovr.body);
  check('单据显式给的卖方/账号/SWIFT 盖过抬头', () => {
    if (!otxt.includes('OFFSHORE SELLER PTE LTD')) throw new Error('卖方没被覆盖');
    if (!otxt.includes('9999 0000 1111')) throw new Error('账号没被覆盖');
    if (!otxt.includes('DBSSSGSG')) throw new Error('SWIFT 没被覆盖');
    if (otxt.includes(FULL.bank_account)) throw new Error('抬头的账号仍然印出来了');
  });
  check('没显式给的字段仍回落到抬头（收款人应当还在）', () => {
    if (!otxt.toUpperCase().includes(FULL.bank_account_name.toUpperCase())) throw new Error('收款人被覆盖成空了');
  });

  /* 空串不能算"给了值"。前端保存表单时会把没填的项一起带上，
     如果按 `in data` 判断，抬头会被一串空串盖掉。 */
  const empt = await call('POST', '/api/documents/export', { type: 'pi', data: {
    ...SAMPLE, pi_no: `PI-EMPTY-${TAG}`, seller: '', swift: '',
  } });
  const etxt = pdfText(empt.body);
  check('单据给了空串，抬头仍然生效', () => {
    if (!etxt.includes(FULL.legal_name)) throw new Error('空串把卖方盖没了');
    if (!etxt.includes(FULL.bank_swift)) throw new Error('空串把 SWIFT 盖没了');
  });
} else {
  skipped('PI 印出来的内容（4 项 + 覆盖 2 项）', '本机没有 pdftotext');
}

/* ── 还原 ─────────────────────────────────────────────────────────────── */
await restore();
const back = (await call('GET', '/api/settings')).body;
check('跑完把抬头还原成跑之前的样子', () => {
  const now = ((back.tenant || {}).letterhead) || {};
  const bad = Object.keys(original).filter(k => String(now[k] ?? '') !== String(original[k] ?? ''));
  if (bad.length) throw new Error(`没还原：${bad.join(', ')}`);
});

console.log(`\n${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ''}`);
process.exit(fail ? 1 : (pass ? 0 : 77));
