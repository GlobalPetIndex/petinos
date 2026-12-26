/**
 * 情报信源录入（T3）的验收。
 *
 * 之前情报站只能读、只能启停预置源，想加一个源得进库写 SQL。补上录入之后，
 * 真正容易出错的不是"能不能插入"，而是这几个：
 *   · 去重：`petfoodindustry.com/rss/` 和 `https://www.petfoodindustry.com/rss/`
 *     是同一个源，库里的 url UNIQUE 拦不住（两条字符串确实不相等）；
 *   · 首页 vs 订阅地址：填 `https://site.com` 采回来只有一条官网标题，
 *     实测库里 1,988 个源就是这么来的，情报流里全是各国公司标语；
 *   · 删除会连带删掉情报（外键 CASCADE），已采到东西的源不能一点就删；
 *   · 试抓失败要给出原因（HTTP 403 / 不是 RSS），不能静默成功。
 */
const BASE = process.env.PETINOS_API || 'http://127.0.0.1:7081';
const EMAIL = process.env.PETINOS_EMAIL || 'admin@example.com';
const PW = process.env.PETINOS_PW || '';
const TAG = `intel-src-${Date.now()}`;

let COOKIE = '';
async function login() {
  if (!PW) return false;
  const r = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PW }),
  });
  const jar = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  COOKIE = jar.map(c => c.split(';')[0]).join('; ');
  return r.status === 200;
}
async function call(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (COOKIE) headers.Cookie = COOKIE;
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null;
  try { j = await r.json(); } catch {}
  return { status: r.status, body: j || {} };
}

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

if (!(await login())) {
  console.log('SKIP intel-sources（需要 PETINOS_PW：信源录入只对 admin 开放）');
  process.exit(77);
}

const made = [];
process.on('exit', async () => { /* 同步清理见底部 */ });

/* 1) 正常录入：裸域名要补成 https、国家码要大写 */
const uniqueUrl = `https://example.org/${TAG}/feed`;
const created = await call('POST', '/api/intel/sources', {
  name: `${TAG}-源`, url: `example.org/${TAG}/feed`, source_type: 'news', tier: 2, country: 'us', language: 'en',
});
check('录入信源：201 且裸域名补成 https、国家码大写', () => {
  if (created.status !== 201) throw new Error(`HTTP ${created.status} ${JSON.stringify(created.body).slice(0, 140)}`);
  if (created.body.url !== uniqueUrl) throw new Error(`url=${created.body.url}`);
  if (created.body.country !== 'US') throw new Error(`country=${created.body.country}`);
  if (created.body.active !== true) throw new Error('新建默认应为启用');
});
const ID = created.body.id;
if (ID) made.push(ID);

/* 2) 去重：www / 尾斜杠 / 协议差异都算同一个源 */
const dupSame = await call('POST', '/api/intel/sources', { name: `${TAG}-重复`, url: uniqueUrl });
check('同一地址再录一次 → 409', () => {
  if (dupSame.status !== 409) throw new Error(`HTTP ${dupSame.status}，期望 409`);
});
const dupNoSlash = await call('POST', '/api/intel/sources', {
  name: `${TAG}-重复2`, url: uniqueUrl.replace(/\/feed$/, '/feed/'),
});
check('尾斜杠差异也算重复 → 409', () => {
  if (dupNoSlash.status !== 409) throw new Error(`HTTP ${dupNoSlash.status}，期望 409`);
});

/* 3) 字段校验 */
const badType = await call('POST', '/api/intel/sources', { name: `${TAG}-坏类型`, url: `https://example.org/${TAG}/x`, source_type: 'blog' });
check('类型不在白名单 → 400（不能自己发明类型，采集器认不出）', () => {
  if (badType.status !== 400) throw new Error(`HTTP ${badType.status}，期望 400`);
});
const badUrl = await call('POST', '/api/intel/sources', { name: `${TAG}-坏URL`, url: 'not-a-domain' });
check('没有点的主机名 → 400', () => {
  if (badUrl.status !== 400) throw new Error(`HTTP ${badUrl.status}，期望 400`);
});
const noName = await call('POST', '/api/intel/sources', { url: `https://example.org/${TAG}/y` });
check('缺名称 → 400', () => {
  if (noName.status !== 400) throw new Error(`HTTP ${noName.status}，期望 400`);
});
const badTier = await call('POST', '/api/intel/sources', { name: `${TAG}-坏等级`, url: `https://example.org/${TAG}/z`, tier: 9 });
check('等级越界 → 400', () => {
  if (badTier.status !== 400) throw new Error(`HTTP ${badTier.status}，期望 400`);
});

/* 4) 编辑：改名字/间隔/启停 */
const patched = await call('PATCH', `/api/intel/sources/${ID}`, { name: `${TAG}-改名`, fetch_interval_minutes: 1440, active: false });
check('编辑信源生效（名字/间隔/启停）', () => {
  if (patched.status !== 200) throw new Error(`HTTP ${patched.status}`);
  if (patched.body.name !== `${TAG}-改名`) throw new Error(`name=${patched.body.name}`);
  if (patched.body.fetch_interval_minutes !== 1440) throw new Error(`interval=${patched.body.fetch_interval_minutes}`);
  if (patched.body.active !== false) throw new Error('停用没生效');
});
const badPatch = await call('PATCH', `/api/intel/sources/${ID}`, { fetch_interval_minutes: 5 });
check('采集间隔低于 15 分钟 → 400（别把源站打挂）', () => {
  if (badPatch.status !== 400) throw new Error(`HTTP ${badPatch.status}，期望 400`);
});

/* 5) 试抓：坏地址要给出原因，而不是静默成功 */
const probe = await call('POST', `/api/intel/sources/${ID}/collect`, {});
check('试抓坏地址：返回 error 状态并带原因', () => {
  if (probe.status !== 200) throw new Error(`HTTP ${probe.status}`);
  if (probe.body.status !== 'error') throw new Error(`status=${probe.body.status}，期望 error`);
  if (!probe.body.error) throw new Error('失败时没给原因，运维无从下手');
  if (probe.body.added !== 0) throw new Error(`失败却写入了 ${probe.body.added} 条`);
});

/* 6) 首页守卫：填站点首页必须被拒（这是"情报流全是公司标语"的根因） */
const home = await call('POST', '/api/intel/sources', { name: `${TAG}-首页`, url: 'https://example.org/' });
const HID = home.status === 201 ? home.body.id : null;
if (HID) made.push(HID);
const homeProbe = HID ? await call('POST', `/api/intel/sources/${HID}/collect`, {}) : { body: { error: 'no id' } };
check('填站点首页 → 抓取被拒并说明「首页不是订阅地址」', () => {
  if (!HID) throw new Error(`建首页源失败：${JSON.stringify(home.body).slice(0, 120)}`);
  if (homeProbe.body.status !== 'error') throw new Error(`status=${homeProbe.body.status}，首页应该判失败`);
  if (!String(homeProbe.body.error || '').includes('首页')) throw new Error(`文案不对：${homeProbe.body.error}`);
});

/* 7) 删除保护：已有情报的源不许一点就删（CASCADE 会带走情报） */
const list = await call('GET', '/api/intel/sources?limit=100&q=' + encodeURIComponent(TAG));
check('来源列表能按名称搜到，并带回条目数', () => {
  const items = list.body.items || [];
  const me = items.find(x => String(x.id) === String(ID));
  if (!me) throw new Error(`搜不到自己建的源（${items.length} 条）`);
  if (typeof me.items !== 'number') throw new Error('列表没带 items 计数，界面无法提示"删除会带走情报"');
});
const withItems = (await call('GET', '/api/intel/sources?limit=100')).body.items
  .find(x => Number(x.items) > 0 && x.active);
if (withItems) {
  const delGuard = await call('DELETE', `/api/intel/sources/${withItems.id}`);
  check('删除「已有情报」的源 → 409 且提示改用停用', () => {
    if (delGuard.status !== 409) throw new Error(`HTTP ${delGuard.status}，期望 409`);
    if (!String(delGuard.body.error || '').includes('停用')) throw new Error(`文案没指路：${delGuard.body.error}`);
  });
} else {
  console.log('SKIP 删除保护（库里没有带情报的活跃源）');
}

/* 8) 清理：自己建的源要删得掉 */
const d1 = ID ? await call('DELETE', `/api/intel/sources/${ID}`) : { status: 0, body: {} };
const d2 = HID ? await call('DELETE', `/api/intel/sources/${HID}`) : { status: 0, body: {} };
check('无情报的源可以删除（200）', () => {
  if (d1.status !== 200) throw new Error(`HTTP ${d1.status} ${JSON.stringify(d1.body).slice(0, 120)}`);
  if (d2.status !== 200) throw new Error(`首页源删除 HTTP ${d2.status}`);
});
const after = await call('GET', '/api/intel/sources?limit=100&q=' + encodeURIComponent(TAG));
check('删完搜不到（清理干净，不留垃圾源）', () => {
  if ((after.body.items || []).length) throw new Error(`还剩 ${after.body.items.length} 条`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
