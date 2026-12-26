#!/usr/bin/env node
/**
 * 退信闭环：识别 → 抽地址 → 抑制名单 → 拦住发送。
 *
 * ── 为什么要有这一套 ────────────────────────────────────────────────
 * 2026-11-02 首次接上真实 IMAP（marketing@example.com），最近 20 封里
 * 15 封是 mailer-daemon 退信，全部被判成 other 躺在收件箱。两个后果：
 *
 *   1. 退信正文**引用着我们自己的开发信原文**（quotation / MOQ / FOB /
 *      price list 一个不少）。规则引擎按正文打分，这封信完全可能判成
 *      inquiry，然后被收件巡航自动拟稿 —— 回信对象是 mailer-daemon@。
 *      「分类不准」是小事，「把信发给错误对象」是事故。
 *   2. 退信里写着哪个地址不存在（550 5.1.1），这是外发名单最可信的清洗
 *      信号，之前一个人也没看见。名单不洗，开发信就会一直往死地址上发。
 *
 * 所以这一套测的不是"能不能分类"，而是三件事必须同时成立：
 *   退信不写回复 / 失败地址真的进了名单 / 名单真的能拦住发送。
 *
 * ── 覆盖的 16 条 ────────────────────────────────────────────────────
 *   1. 正文抄着我方开发信的退信 → bounce，不许是 inquiry
 *   2. 退信落 ignored（不是待办事），商机分 0
 *   3. 5.1.1 → 地址不存在 / permanent
 *   4. 5.7.1 → 被拦截 / permanent
 *   5. 421  → 临时失败 / **不 permanent**（对方服务器今天忙 ≠ 以后都别发）
 *   5b. 无诊断码、只有 "Host or domain name not found" → 永久（DNS 死域名）
 *   5c. 只有裸 550 + "unable to find the recipient domain" → 永久
 *   6. 退信不关联报价单（正文里有我们的单号也不许挂）
 *   7. 退信不拟稿 → 409
 *   8. 自己域内自投失败（appreview@ 本域）不进名单
 *   9. 验证码邮件 → spam，不再占着待处理
 *  10. 抑制名单闸门：approve 409、send 409
 *  11. 人工从名单移除后可以 approve（能自救，不是永久失信）
 *  12. 回归：正常询价信仍判 inquiry 且能出稿（别把规则改坏了）
 *  13. Gmail 形态退信（无尖括号、无冒号）也能抽出地址 —— 用户自带 Gmail 时的主场景
 *  14. 永久失败回写租户客户表（email_status=bounced / bounce_count）
 *  15. 临时失败**不**回写（421 不能把客户联系方式标成坏）
 *  16. 永久失败回写共享企业库，并记来源租户
 *
 * 用法：
 *   PETINOS_PW='...' \ 
 *   PETINOS_PSQL='docker exec petinos-sandbox-db psql -U petinos -d petinos' \
 *   node app/tests/inbox-bounce.mjs
 */
import { execFileSync } from 'node:child_process';

const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/+$/, '');
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const PSQL = process.env.PETINOS_PSQL || '';
const ACCOUNT = 'bounce-test@example.com';
const MARK = 'test-bounce';

if (!PW) { console.log('SKIP inbox-bounce（未给 PETINOS_PW）'); process.exit(77); }
if (!PSQL) { console.log('SKIP inbox-bounce（未给 PETINOS_PSQL，清不了场）'); process.exit(77); }

let FAIL = 0;
const say = (s) => console.log('   ' + s);
const ok = (s) => say('ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };

function psql(sql) {
  const [cmd, ...args] = PSQL.split(/\s+/);
  return execFileSync(cmd, [...args, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
}

let COOKIE = '';
async function api(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(COOKIE ? { cookie: COOKIE } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  /* 会话是 HttpOnly cookie，不是 bearer token —— 起先按 token 取导致
     "登录成功但拿不到凭据"，后面的断言全在 401 上打转。 */
  const sc = r.headers.get('set-cookie');
  if (sc) COOKIE = sc.split(';')[0];
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  return { status: r.status, data };
}

/* ── 样本：全部取自 2026-11-02 生产邮箱里的真实形态 ───────────────────
 * 第 1 封是关键样本：正文下半部分是**我们自己的开发信原文**，
 * 含 quotation / MOQ / FOB / price list / sample 五个 inquiry 高权重词。
 * 旧代码按正文打分，这封信拿 5 分，必判 inquiry。 */
const QUOTED_SALES = `--- Below this line is a copy of the message.

From: marketing@example.com
To: buyer@prospect-example.com
Subject: Quotation for cat tree - MOQ 200 pcs, FOB Ningbo

Dear buyer,

Please find our quotation and price list attached. MOQ 200 pcs, FOB Ningbo,
sample available on request. Looking forward to your reply.`;

const SAMPLES = [
  {
    key: 'hard-5.1.1',
    from_addr: 'mailer-daemon@mx.example.net',
    from_name: 'Mail Delivery System',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:10:00Z',
    body_text: `This is the mail system at host mx.example.net.

I'm sorry to have to inform you that your message could not
be delivered to one or more recipients. It's attached below.

<buyer@prospect-example.com>: host mx.prospect-example.com[192.0.2.10] said:
    550 5.1.1 <buyer@prospect-example.com>: Recipient address rejected:
    User doesn't exist (in reply to RCPT TO command)

${QUOTED_SALES}`,
    message_id: 'bounce-test-511@petin.test'
  },
  {
    key: 'blocked-5.7.1',
    from_addr: 'mailer-daemon@mailchannels.net',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:12:00Z',
    body_text: `This is the mail system at host relay.mailchannels.net.

<boss@blocked-example.com>: host mx.blocked-example.com said:
    550 5.7.1 Message rejected due to spam policy (in reply to RCPT TO command)`,
    message_id: 'bounce-test-571@petin.test'
  },
  {
    key: 'temp-421',
    from_addr: 'mailer-daemon@mailchannels.net',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:14:00Z',
    body_text: `This is the mail system at host relay.mailchannels.net.

<temp@tempfail-example.com>: host tempfail-example.com[198.51.100.7] refused
    to talk to me: 421 Downstream server error`,
    message_id: 'bounce-test-421@petin.test'
  },
  {
    key: 'self-domain',
    from_addr: 'mailer-daemon@mx.example.net',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:16:00Z',
    body_text: `This is the mail system at host mx.example.net.

<appreview@example.com>: host mx1.example.com said:
    550 5.1.1 <appreview@example.com>: Recipient address rejected:
    undeliverable address: User doesn't exist`,
    message_id: 'bounce-test-self@petin.test'
  },
  {
    key: 'dns',
    from_addr: 'mailer-daemon@mailchannels.net',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:15:00Z',
    /* 生产里真实存在：整封没有一个 SMTP 诊断码，只有 DNS 措辞。
       按"无码=临时失败"处理，这个死域名就会一直被发。 */
    body_text: `This is the mail system at host relay.mailchannels.net.

<dead@gone-example.com>: Host or domain name not found. Name service error
    for name=gone-example.com type=A: Host not found`,
    message_id: 'bounce-test-dns@petin.test'
  },
  {
    key: 'bare-550',
    from_addr: 'mailer-daemon@mx320.antispamcloud.com',
    subject: 'Mail delivery failed: returning message to sender',
    sent_at: '2026-11-02T06:15:30Z',
    /* 码只到 550，没有细化码，但措辞表明域名找不到 —— 属于永久失败。
       只按"有没有 5.x.x"判断，这条会被当临时放过。 */
    body_text: `This is the mail system at host mx320.antispamcloud.com.

<mbarbosa@gone2-example.com>: host mx.stackmail.com[185.151.28.67] said: 550 We
    were unable to find the recipient domain. (in reply to RCPT TO command)`,
    message_id: 'bounce-test-550@petin.test'
  },
  {
    key: 'gmail',
    from_addr: 'mailer-daemon@googlemail.com',
    subject: 'Delivery Status Notification (Failure)',
    sent_at: '2026-11-02T06:19:00Z',
    /* Gmail 的退信**没有尖括号也没有地址后的冒号**，只认 `<addr>:` 的解析器
       在这里一个地址都抽不出来。用户自带 Gmail 时这是主场景。 */
    body_text: `Delivery to the following recipient failed permanently:

     gmailtarget@prospect2-example.com

Technical details of permanent failure:
Google tried to deliver your message, but it was rejected by the recipient domain.
The error that the other server returned was:
550-5.1.1 The email account that you tried to reach does not exist.`,
    message_id: 'bounce-test-gmail@petin.test'
  },
  {
    key: 'otp',
    from_addr: 'noreply@support.whatsapp.com',
    subject: 'WhatsApp Verification Code: 800-008',
    sent_at: '2026-11-02T06:18:00Z',
    body_text: 'Your WhatsApp verification code is 800-008. Do not share this code with anyone.',
    message_id: 'bounce-test-otp@petin.test'
  },
  {
    key: 'real-inquiry',
    from_addr: 'buyer@good-example.com',
    from_name: 'Anna Buyer',
    subject: 'Inquiry: 500 pcs cat tree, FOB Ningbo',
    sent_at: '2026-11-02T06:20:00Z',
    body_text: 'Hi, please send your quotation for 500 pcs cat tree, FOB Ningbo. What is your MOQ and lead time?',
    message_id: 'bounce-test-inq@petin.test'
  }
];

let gpiProbe = '';
const PERM_TARGET = 'bounce-perm@curtest-example.com';
const TEMP_TARGET = 'bounce-temp@curtest-example.com';

function cleanup() {
  const ids = SAMPLES.map((s) => `'${s.message_id}'`).join(',');
  psql(`SET session_replication_role = DEFAULT;
        DELETE FROM petinos.email_drafts WHERE tenant_id='tenant-demo' AND inbox_id IN
          (SELECT id FROM petinos.inbox_messages WHERE tenant_id='tenant-demo' AND message_id IN (${ids}));
        DELETE FROM petinos.inbox_messages WHERE tenant_id='tenant-demo' AND message_id IN (${ids});
        DELETE FROM petinos.email_suppressions WHERE tenant_id='tenant-demo'
          AND (domain LIKE '%-example.com' OR email LIKE '%@example.com');
        DELETE FROM petinos.account_contacts WHERE tenant_id='tenant-demo' AND lower(email) IN
          ('${PERM_TARGET}','${TEMP_TARGET}');${gpiProbe ? `
        UPDATE petinos.gpi_contacts SET email_status='ok', bounced_at=NULL, bounce_reason='', bounce_tenant=NULL
          WHERE lower(email)=lower('${gpiProbe}');` : ''}`);
}

async function main() {
  console.log('== inbox-bounce：退信识别与抑制名单 ==');

  const lg = await api('POST', '/api/auth/login', { email: EMAIL, password: PW });
  if (lg.status !== 200) { bad(`登录失败 ${lg.status}`); process.exit(1); }
  if (!COOKIE) { bad('登录成功但没拿到会话 cookie'); process.exit(1); }
  ok('登录成功（会话已建立）');

  cleanup();

  /* ── 准备回写样本 ───────────────────────────────────────────────
   * 租户客户表造两条：一条喂永久失败（应被打标），一条喂 421（不该被打标）。
   * 共享企业库拿一条真实存在的联系人地址，验证"永久失败才回写 + 记来源租户"。
   * 用完在 cleanup 里全部还原，不污染沙箱数据。 */
  /* account_contacts 有指向 accounts 的外键，随便编一个 account_id 插不进去。
     取一条真实客户挂上去；沙箱里一条都没有时跳过这两条断言（而不是让整套崩掉）。 */
  const accId = psql(`SELECT id FROM petinos.accounts WHERE tenant_id='tenant-demo' ORDER BY id LIMIT 1`).split('\n')[0].trim();
  if (accId) {
    psql(`INSERT INTO petinos.account_contacts (tenant_id, account_id, name, email)
          VALUES ('tenant-demo','${accId}','Perm', '${PERM_TARGET}'),
                 ('tenant-demo','${accId}','Temp', '${TEMP_TARGET}');`);
  } else {
    say('（沙箱没有客户主数据，跳过客户表回写断言）');
  }
  gpiProbe = psql(`SELECT email FROM petinos.gpi_contacts
                    WHERE coalesce(email_status,'ok')='ok' AND email LIKE '%@%.com'
                      AND length(email) < 40 AND email NOT LIKE '%@example.com'
                    ORDER BY id LIMIT 1`).split('\n')[0].trim();
  const gpiLine = gpiProbe ? `<${gpiProbe}>: host mx.probe[203.0.113.9] said: 550 5.1.1 <${gpiProbe}>: User unknown\n` : '';

  SAMPLES.push({
    key: 'writeback',
    from_addr: 'mailer-daemon@relay.example.net',
    subject: 'Undelivered Mail Returned to Sender',
    sent_at: '2026-11-02T06:21:00Z',
    body_text: `This is the mail system at host relay.example.net.

<${PERM_TARGET}>: host mx.a[203.0.113.1] said: 550 5.1.1 <${PERM_TARGET}>: User unknown
<${TEMP_TARGET}>: host mx.b[203.0.113.2] refused to talk to me: 421 Downstream server error
${gpiLine}`,
    message_id: 'bounce-test-wb@petin.test'
  });

  /* ── 灌入 ─────────────────────────────────────────────────────── */
  const ing = await api('POST', '/api/inbox/ingest', {
    account: ACCOUNT, source: MARK,
    messages: SAMPLES.map((s) => ({ ...s, to_addrs: ACCOUNT, mailbox: 'INBOX' }))
  });
  if (ing.status !== 201) { bad(`灌入失败 ${ing.status} ${JSON.stringify(ing.data).slice(0, 200)}`); process.exit(1); }
  ok(`灌入 ${ing.data.inserted} 封（重复 ${ing.data.duplicates}）`);
  if (ing.data.inserted !== SAMPLES.length) bad(`应灌入 ${SAMPLES.length} 封，实际 ${ing.data.inserted}`);

  const ids = psql(`SELECT id || '|' || message_id FROM petinos.inbox_messages
                     WHERE tenant_id='tenant-demo' AND message_id LIKE 'bounce-test-%'`).split('\n').filter(Boolean);
  const byMsgId = new Map(ids.map((l) => { const [id, mid] = l.split('|'); return [mid, id]; }));
  const idOf = (k) => byMsgId.get(SAMPLES.find((s) => s.key === k).message_id);

  /* ── 逐封识别 ─────────────────────────────────────────────────── */
  const res = {};
  for (const s of SAMPLES) {
    const id = idOf(s.key);
    if (!id) { bad(`找不到 ${s.key} 的入库记录`); continue; }
    const a = await api('POST', `/api/inbox/${id}/analyze`, {});
    if (a.status !== 200) { bad(`${s.key} 识别失败 ${a.status}`); continue; }
    res[s.key] = { id, body: a.data };
  }

  const cls = (k) => res[k]?.body?.message?.classify;
  const st = (k) => res[k]?.body?.message?.status;
  /* 回写那条样本的抽取结果打出来：命中数、回写了几个客户、几个共享库联系人。
     这几个数不对的时候，光看断言只会知道"失败"，看不出是抽取没抽到还是没写进去。 */
  if (res['writeback']?.body?.bounce) {
    const b = res['writeback'].body.bounce;
    say(`writeback 抽取 ${b.suppressed} 个地址 / 客户表 ${b.contacts} / 企业库 ${b.gpi}` +
        (b.error ? ` / 错误 ${b.error}` : ''));
  }

  /* 1 & 2：正文抄着开发信的退信必须仍是 bounce，且落 ignored */
  if (cls('hard-5.1.1') === 'bounce') ok('1 抄着开发信原文的退信 → bounce（没被 quotation/MOQ 抢走）');
  else bad(`1 退货信被判成 ${cls('hard-5.1.1')}，应为 bounce —— 这封信正是会自动拟稿并回给 mailer-daemon 的形态`);
  if (st('hard-5.1.1') === 'ignored') ok('2 退信落 ignored（不再占待处理）');
  else bad(`2 退信状态是 ${st('hard-5.1.1')}，应为 ignored`);
  const opp = res['hard-5.1.1']?.body?.message?.opportunity;
  if (Number(opp) === 0) ok('2b 退信商机分 = 0');
  else bad(`2b 退信商机分 = ${opp}，应为 0`);

  /* 3-5：诊断码 → 归类与永久性 */
  const sup = (email) => psql(`SELECT reason || '|' || smtp_code || '|' || permanent FROM petinos.email_suppressions
                                WHERE tenant_id='tenant-demo' AND email='${email}'`).trim();
  const s511 = sup('buyer@prospect-example.com');
  if (s511.startsWith('地址不存在|5.1.1|true')) ok('3 5.1.1 → 地址不存在 / permanent');
  else bad(`3 buyer@prospect-example.com 名单记录是「${s511 || '空'}」`);

  const s571 = sup('boss@blocked-example.com');
  if (s571.startsWith('被拦截/反垃圾|5.7.1|true')) ok('4 5.7.1 → 被拦截 / permanent');
  else bad(`4 boss@blocked-example.com 名单记录是「${s571 || '空'}」`);

  const s421 = sup('temp@tempfail-example.com');
  if (s421.startsWith('临时失败|421|false')) ok('5 421 → 临时失败 / 不 permanent（还能再发）');
  else bad(`5 temp@tempfail-example.com 名单记录是「${s421 || '空'}」，临时失败不该永久封`);

  /* 5b：无诊断码的 DNS 退信 —— 生产里真有两封这种，按"无码=临时"会漏封 */
  const sDns = sup('dead@gone-example.com');
  if (sDns.startsWith('域名不存在（DNS）||true')) ok('5b 无码 DNS 失败 → 永久（不按临时放过）');
  else bad(`5b dead@gone-example.com 名单记录是「${sDns || '空'}」，应判域名不存在/永久`);

  /* 5c：只有裸 550、没有 5.x.x，但措辞是"域名找不到" */
  const sBare = sup('mbarbosa@gone2-example.com');
  if (sBare.startsWith('域名不存在（DNS）|550|true') || sBare.startsWith('域名不存在（DNS）||true')) {
    ok('5c 裸 550 + "recipient domain" 措辞 → 永久域名不存在');
  } else bad(`5c mbarbosa@gone2-example.com 名单记录是「${sBare || '空'}」`);

  /* 6：退信不许挂报价单 */
  const link = psql(`SELECT coalesce(quote_id,'') || '|' || coalesce(order_id,'') FROM petinos.inbox_messages
                      WHERE tenant_id='tenant-demo' AND message_id='${SAMPLES[0].message_id}'`).trim();
  if (link === '|') ok('6 退信未关联报价单/订单');
  else bad(`6 退信被关联成 quote/order = ${link}`);

  /* 7：退信不拟稿 */
  const dr = await api('POST', `/api/inbox/${idOf('hard-5.1.1')}/draft`, {});
  if (dr.status === 409) ok('7 退信拟稿 → 409');
  else bad(`7 退信拟稿返回 ${dr.status}，应 409`);

  /* 8：本域自投失败不进名单 */
  const selfSup = psql(`SELECT count(*) FROM petinos.email_suppressions
                         WHERE tenant_id='tenant-demo' AND email='appreview@example.com'`);
  if (selfSup === '0') ok('8 本域自投失败未进名单');
  else bad('8 本域地址 appreview@example.com 进了名单（会把内部邮箱问题当成客户地址无效）');

  /* 9：验证码 → spam */
  if (cls('otp') === 'spam') ok('9 验证码邮件 → spam');
  else bad(`9 验证码邮件被判成 ${cls('otp')}，应为 spam`);

  /* 12（先跑，因为要用它的草稿测闸门）：正常询价仍可识别出稿 */
  if (cls('real-inquiry') === 'inquiry') ok('12a 正常询价仍判 inquiry（规则没改坏）');
  else bad(`12a 正常询价被判成 ${cls('real-inquiry')}`);
  const d = await api('POST', `/api/inbox/${idOf('real-inquiry')}/draft`, {});
  if (d.status === 201 && d.data?.draft?.id) ok('12b 正常询价能出稿');
  else bad(`12b 正常询价出稿返回 ${d.status} ${JSON.stringify(d.data).slice(0, 160)}`);
  const draftId = d.data?.draft?.id;

  /* 10：抑制名单闸门 */
  if (draftId) {
    psql(`INSERT INTO petinos.email_suppressions (tenant_id, email, reason, smtp_code, permanent, domain, hits)
          VALUES ('tenant-demo','buyer@good-example.com','地址不存在','5.1.1',true,'good-example.com',1)
          ON CONFLICT (tenant_id, email) DO NOTHING;`);
    const ap = await api('POST', `/api/inbox/drafts/${draftId}/approve`, {});
    if (ap.status === 409) ok('10a 收件人在抑制名单 → approve 409');
    else bad(`10a approve 返回 ${ap.status}，应被名单拦住`);

    const sd = await api('POST', `/api/inbox/drafts/${draftId}/send`, {});
    if (sd.status === 409) ok('10b send 也被拦（409）');
    else bad(`10b send 返回 ${sd.status}，应 409`);

    /* 11：移除后能放行 */
    const rm = await api('DELETE', `/api/inbox/suppressions/${encodeURIComponent('buyer@good-example.com')}`, {});
    if (rm.status === 200) ok('11a 名单可人工移除');
    else bad(`11a 移除返回 ${rm.status} ${JSON.stringify(rm.data).slice(0, 120)}`);
    const ap2 = await api('POST', `/api/inbox/drafts/${draftId}/approve`, {});
    if (ap2.status === 200) ok('11b 移除后 approve 通过（地址修好能再发）');
    else bad(`11b 移除后 approve 仍是 ${ap2.status}`);
  }

  /* 名单接口可查 */
  const list = await api('GET', '/api/inbox/suppressions?limit=50');
  if (list.status === 200 && Array.isArray(list.data.items) && list.data.items.length >= 2) {
    ok(`名单接口可用：${list.data.items.length} 条，域名汇总 ${list.data.by_domain?.length ?? 0} 组`);
  } else bad(`名单接口返回 ${list.status} ${JSON.stringify(list.data).slice(0, 160)}`);

  /* 13：Gmail 形态（无尖括号、无冒号）*/
  const sGmail = sup('gmailtarget@prospect2-example.com');
  if (cls('gmail') === 'bounce' && sGmail.startsWith('地址不存在|5.1.1|true')) {
    ok('13 Gmail 形态退信抽出地址并判 5.1.1 永久');
  } else {
    bad(`13 Gmail 退信：classify=${cls('gmail')} 名单=${sGmail || '空'}`);
  }

  /* 14/15：回写租户客户表 —— 永久打标，临时不打 */
  const contactRow = (e) => psql(`SELECT email_status || '|' || bounce_count FROM petinos.account_contacts
                                   WHERE tenant_id='tenant-demo' AND lower(email)=lower('${e}')`).trim();
  const cPerm = contactRow(PERM_TARGET);
  if (!accId) say('14/15 跳过（无客户主数据）');
  else if (cPerm === 'bounced|1') ok('14 永久失败 → 租户客户表 email_status=bounced, count=1');
  else bad(`14 ${PERM_TARGET} 客户记录是「${cPerm || '空'}」，应为 bounced|1`);

  const cTemp = contactRow(TEMP_TARGET);
  if (!accId) { /* 已在上一条说明 */ }
  else if (cTemp === 'ok|0') ok('15 421 临时失败 → 客户表保持 ok（不把客户联系方式标坏）');
  else bad(`15 ${TEMP_TARGET} 客户记录是「${cTemp || '空'}」，应为 ok|0`);

  /* 16：回写共享企业库 + 记来源租户 */
  if (gpiProbe) {
    const g = psql(`SELECT email_status || '|' || coalesce(bounce_tenant,'') FROM petinos.gpi_contacts
                     WHERE lower(email)=lower('${gpiProbe}')`).trim();
    if (g === 'bounced|tenant-demo') ok(`16 永久失败回写共享企业库并记来源租户（${gpiProbe}）`);
    else bad(`16 共享库 ${gpiProbe} 状态是「${g || '空'}」，应为 bounced|tenant-demo`);
  } else {
    bad('16 沙箱里找不到可用的企业库联系人做回写验证');
  }

  cleanup();
  console.log(FAIL ? '== 有失败项 ==' : 'INBOX BOUNCE OK');
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => { console.error('崩了：', e); process.exit(1); });
