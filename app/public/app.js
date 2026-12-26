const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* 多货币：moneyIn(v, cur) 是带币种的版本；money(n) 保留 USD 旧行为。
   凡是「已知单据币种」的视图，都在函数内写 `const money = n => moneyIn(n, ccy)`
   影子覆盖它 —— 用影子变量而不是全局可变状态，免得某个视图忘了设就整页串币种。 */
const CUR_SIGN = { USD: '$', EUR: '€', CNY: '¥', GBP: '£', JPY: '¥' };
/* 币种下拉的唯一来源。加币种只改这一处（要和后端 app/lib/fx.mjs 的 CURRENCIES 同步）。
   062 之前就是这里和 lib/fx.mjs 各写一份：前端摆着 GBP、后端只认三种，选中提交直接 500。 */
const CCY_LIST = ['USD', 'EUR', 'CNY', 'GBP', 'JPY'];
const ccyOptions = (sel = 'USD') => CCY_LIST.map(c => `<option${c === sel ? ' selected' : ''}>${c}</option>`).join('');
const moneyIn = (v, cur) => `${CUR_SIGN[String(cur || 'USD').toUpperCase()] || (cur ? cur + ' ' : '$')}${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money = n => moneyIn(n, 'USD');
const pct = n => `${Number(n || 0).toFixed(1)}%`;
const fmtTime = t => t ? new Date(t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const dateOnly = t => { if (!t) return '—'; const d = new Date(t); return Number.isNaN(d.getTime()) ? String(t) : d.toISOString().slice(0, 10); };

const STATUS = {
  draft: ['草稿', ''],
  revising: ['修订中', 'amber'],
  pending_approval: ['待审批', 'amber'],
  approved: ['已批准', 'green'],
  sent: ['已发送', 'green'],
  feedback: ['客户反馈', 'amber'],
  po_confirmed: ['PO/PI 已确认', 'green'],
  accepted: ['客户已确认', 'green'],
  rejected: ['已拒绝', 'red']
};
const statusPill = s => `<span class="pill ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || esc(s)}</span>`;
const APPROVAL = { pending: ['待审批', 'amber'], approved: ['已通过', 'green'], rejected: ['已拒绝', 'red'], cancelled: ['已取消', ''] };
const approvalPill = s => `<span class="pill ${APPROVAL[s]?.[1] || ''}">${APPROVAL[s]?.[0] || esc(s)}</span>`;

const ROLE_META = {
  sales: { name: 'Admin User', label: '销售' },
  manager: { name: 'Linda Zhou', label: '销售总监' },
  finance: { name: 'Grace Lin', label: '财务' },
  admin: { name: 'Admin', label: '管理员' }
};
const roleName = r => ROLE_META[r]?.label || r;

const S = {
  role: localStorage.getItem('petinos.role') || 'sales',
  user: null, tenant: null,
  view: 'quotes',
  quotes: [],
  risks: [],
  skills: [],
  approvals: [],
  approvalFilter: 'mine',
  /* 邮件台的当前页签与搜索词放状态里：切到别的页面再回来，
     不该把用户刚筛过的条件清掉。 */
  inboxTab: 'inbox', inboxQ: '', supQ: '', inboxItems: [], inboxCounts: null,
  /* agentThread 记住当前会话 id：切页面回来还停在同一个对话上，
     而不是每次都跳回最近一个（那会让人误以为对话被清空了）。 */
  agentGoal: '', agentResult: null, agentThread: '', agentRole: '',
  events: [],
  entQ: '', entCountry: '', entType: '', entOffset: 0, entTotal: 0, entItems: [],
  /* 缺国家的家数 + 上一次判定的扫描结果。扫描结果留在内存里，
     切页面回来不用重算（判定是纯计算，但要跑几百行，别每点一次都算）。 */
  entMissing: 0, geoScan: null, geoScanBusy: false,
  intelCategory: '', intelStats: null, intelItems: [], intelSources: [], intelSourceQ: '',
  playbookItems: [], playbookCats: [], playbookQ: '', playbookCat: '', playbookDetail: null,
  compliance: null, extract: null,
  notesItems: [], noteQ: '', calMonth: new Date(), calEvents: [],
  products: [], oem: [], catalogs: [], catalogImport: null,
  /* 商品中台的筛选是**本地过滤**，不回服务端重查：外部 全量拉下来约 700 行，
     一次取完在内存里筛，敲一个字就出结果；每敲一次发一个请求，
     在 700 行的量级上只会让人等网络。品类下拉用服务端给的全量分面。 */
  productCats: [], productTotal: 0,
  geoProjects: [], geoDetail: null, org: null,
  selected: null,
  detail: null,
  companies: null,
  skillOutput: null,
  pipeline: null, pipeQ: '', pipeOwner: '', pipeCountry: '', pipeMine: false, pipeMode: 'board', pipeDetail: null,
  shipments: null, shipQ: '', shipStatus: '', shipCalc: null,
  reports: null, reportRange: 30, settings: null,
  /* 订单中心四视图。样品／合同／发票各存各自的列表，付款存收款 + 应收两段，
     互不复用字段名 —— 这四件事口径不同，混用一个 S.items 迟早会串。 */
  samples: [], bizDocs: null, bizDocKind: 'contract',
  payments: null, payShowAll: false,
  /* PDF 预览：modal 里 iframe 用的是 blob URL，关闭时必须 revoke，
     否则每看一张单证就漏一份几百 KB 的内存。 */
  pdfUrl: '', pdfName: '',
  /* 供应商中心：与客户中心分开存，字段名也不复用（供应商没有"商机"） */
  supTab: 'profiles', supQ: '', supOverview: null,
  suppliers: [], supQuotes: [], supOrders: [], supPayments: [], supAp: null, supApAll: false,
  supProducts: [], supPick: '', supQty: 0, supCompare: null, supAi: null
};

function toast(msg, err = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('err', err);
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2800);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'X-PetInOS-Role': S.role,
      'X-PetInOS-User': S.user?.name || ROLE_META[S.role]?.name || 'Admin User',
      ...(opts.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    /* 把 status 和整个响应体挂在错误上：阶段闸门返回的 409 里带着
       missing 明细，只留一句 message 的话前端只能弹"不能移动"。 */
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* --------------------------------------------------------------- 侧栏折叠 ---
 * 十个分组铺开之后，侧栏比工作区还长，找一条菜单要滚半天。规则只有两条：
 *   点「当前已选中的那条」→ 收起/展开它自己的子项（这就是用户点的"收起"）
 *   点「别的组」         → 展开那一组，同时收起其他组（手风琴）
 * 折叠状态存 localStorage，刷新后保持原样；子项靠 data-group 认亲，
 * 不写死分组名，以后加组不用改这段。
 */
const NAV_COLLAPSE_KEY = 'petinos.navCollapsed';
S.navCollapsed = (() => {
  try { const v = JSON.parse(localStorage.getItem(NAV_COLLAPSE_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch { return []; }
})();

function navGroups() {
  const items = [...document.querySelectorAll('nav > .nav')];
  const groups = new Map();
  items.forEach(el => {
    const g = el.dataset.group || '工具';
    if (!groups.has(g)) groups.set(g, { primary: null, subs: [] });
    const rec = groups.get(g);
    if (el.classList.contains('sub')) rec.subs.push(el);
    else if (!rec.primary) rec.primary = el;
  });
  return groups;
}

function paintNav() {
  navGroups().forEach((rec, g) => {
    const collapsed = S.navCollapsed.includes(g);
    if (rec.primary) {
      rec.primary.classList.toggle('has-sub', rec.subs.length > 0);
      rec.primary.classList.toggle('open', !collapsed);
    }
    rec.subs.forEach(el => el.classList.toggle('collapsed', collapsed));
  });
  /* 标题箭头跟着分组状态走。折叠可能从两个地方触发（点一级项、点标题），
     状态只有一个（S.navCollapsed），所以统一在这里同步，不在点击处各改一次 ——
     两处各写一遍，迟早有一处忘了改，箭头和内容是反的。 */
  document.querySelectorAll('nav .nav-label.can-fold').forEach(l => {
    l.classList.toggle('folded', S.navCollapsed.includes(l.dataset.foldGroup));
  });
}

function saveNavCollapse() {
  try { localStorage.setItem(NAV_COLLAPSE_KEY, JSON.stringify(S.navCollapsed)); } catch {}
}

/* ── 窄屏侧栏抽屉 ─────────────────────────────────────────────────────
   800px 以下侧栏脱离网格变成抽屉（见 app.css），必须有个按钮能开它。
   开的时候插一层遮罩，点遮罩或选中任意菜单项就关 —— 不然窄屏上会卡在抽屉里。 */
function navDrawer(open) {
  const sb = document.querySelector('.sidebar');
  const btn = document.getElementById('nav-toggle');
  if (!sb) return;
  const on = open === undefined ? !sb.classList.contains('open') : !!open;
  sb.classList.toggle('open', on);
  if (btn) btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  let scrim = document.querySelector('.nav-scrim');
  if (on && !scrim) {
    scrim = document.createElement('button');
    scrim.className = 'nav-scrim';
    scrim.setAttribute('aria-label', '关闭菜单');
    scrim.addEventListener('click', () => navDrawer(false));
    document.body.appendChild(scrim);
  } else if (!on && scrim) {
    scrim.remove();
  }
}

/* soloExpand=true 表示"切换到这一组"：展开本组、其余全收起。
   soloExpand=false 表示"再点一次当前组"：只翻转本组自己的开合。 */
/* ── 分组标题也能折叠 ──────────────────────────────────────────────────
   侧栏结构是「.nav-label 文字 + 一级 .nav + 若干 .nav.sub」。折叠只认
   data-group，而 .nav-label 只是一段装饰文字，点它没有任何反应 ——
   用户看到 14 个分组标题排下来，第一反应是"很挤"，第二反应是"点不动"。
   这里把标题接上：找到它后面、下一个标题之前的第一个 .nav，取它的
   data-group，有子项才允许点（没有子项的组收起也没意义）。
   标题本身不参与折叠状态，只作为开关，所以视觉上跟着 .folded 转箭头。 */
function bindNavLabels() {
  const nav = document.querySelector('nav');
  if (!nav || nav.dataset.labelsBound) return;
  nav.dataset.labelsBound = '1';
  const hasSub = new Set();
  navGroups().forEach((rec, g) => { if (rec.subs.length) hasSub.add(g); });
  [...nav.querySelectorAll('.nav-label')].forEach(label => {
    /* 往后找第一个 .nav，遇到下一个 .nav-label 就停 —— 标题和条目的先后顺序
       是手写的，不能靠 nth-child 猜。 */
    let el = label.nextElementSibling, group = '';
    while (el && !el.classList.contains('nav-label')) {
      if (el.classList.contains('nav') && el.dataset.group) { group = el.dataset.group; break; }
      el = el.nextElementSibling;
    }
    if (!group || !hasSub.has(group)) return;
    label.classList.add('can-fold');
    label.dataset.foldGroup = group;
    if (!label.querySelector('.fold')) label.insertAdjacentHTML('beforeend', '<i class="fold">▾</i>');
    label.addEventListener('click', () => toggleNavGroup(group, false));
  });
}

function toggleNavGroup(g, soloExpand) {
  const groups = navGroups();
  const rec = groups.get(g);
  if (!rec || !rec.subs.length) return;   // 没有子项的组不参与折叠
  if (soloExpand) {
    S.navCollapsed = [...groups.keys()].filter(x => x !== g);
  } else {
    const has = S.navCollapsed.includes(g);
    S.navCollapsed = has ? S.navCollapsed.filter(x => x !== g) : [...S.navCollapsed.filter(x => x !== g), g];
  }
  saveNavCollapse();
  paintNav();
}

/* root 可选：像「订单流程」这种不挂在侧栏的视图，面包屑根级得由调用方给，
   否则会退成「工作台」—— 一条从报价点进来的页面显示在"工作台"下面，很别扭。 */
function setView(view, title, root) {
  S.view = view;
  /* 面包屑的根级取自分组，不再维护一张容易过期的白名单：
     侧栏新增/挪动分组时，面包屑自动跟着变。 */
  let group = '';
  $$('.nav').forEach(b => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    if (on && b.dataset.group) group = b.dataset.group;
  });
  $('#crumb-title').textContent = title;
  $('#crumb-root').textContent = group || root || '工作台';
  /* 深链（/?view=quotes）落到的子项如果正好在收起的分组里，用户会看到
     "高亮不见了"。这里只在「目标子项自己处于 collapsed」时展开它所在组 ——
     点一级项主动收起时，active 的是一级项、不是隐藏的子项，不会被这段翻回来。 */
  const hit = [...document.querySelectorAll('nav > .nav.sub.collapsed')]
    .find(x => x.dataset.view === view);
  if (hit) {
    const g2 = hit.dataset.group || '工具';
    S.navCollapsed = S.navCollapsed.filter(x => x !== g2);
    saveNavCollapse();
  }
  paintNav();
}

function navCounts() {
  $('#nav-quotes').textContent = S.quotes.length;
  $('#nav-approvals').textContent = S.approvals.filter(a => a.status === 'pending').length;
  $('#nav-risks').textContent = S.risks.filter(r => r.status === 'open').length;
  $('#nav-skills').textContent = S.skills.filter(s => s.status === 'enabled').length;
  /* 邮件台的数字是「还没处理完的来信」，不是「总来信」——
     徽章的意义是"有多少事等着你"，写总数只会变成一个永远不减的数。 */
  const ibEl = $('#nav-inbox');
  if (ibEl) ibEl.textContent = S.inboxCounts?.pending ?? 0;
}

/* 邮件台徽章单独取一次数。
 *
 * 为什么不并进 loadBase：登录后的首屏路径根本不走 loadBase（它只在打开报价等
 * 页面时才被调），于是徽章永远停在 0 —— 一个永远是 0 的徽章比没有徽章更糟，
 * 用户会以为是"没有新邮件"。所以首屏自己发一个 limit=1 的轻请求。 */
async function paintInboxBadge() {
  try {
    const d = await api('/api/inbox?limit=1');
    if (d?.counts) { S.inboxCounts = d.counts; navCounts(); }
  } catch { /* 拿不到就保持原值，不把首屏拖垮 */ }
}

async function loadBase() {
  const [q, r, sk, a, fx, ib] = await Promise.all([
    api('/api/quotes'), api('/api/risks'), api('/api/skills'), api('/api/approvals?status=all'),
    /* 汇率拿不到不能挡住基础数据加载，否则整个工作台白屏 */
    api('/api/fx').catch(() => null),
    /* 邮件台徽章：拿不到就当 0，不能让它把整个首屏拖垮 */
    api('/api/inbox?limit=1').catch(() => null),
  ]);
  S.quotes = q.items;
  S.risks = r.items;
  S.skills = sk.items;
  S.approvals = a.items;
  S.fx = fx;
  if (ib?.counts) S.inboxCounts = ib.counts;
  navCounts();
}

/* 多币种换算。缺汇率返回 null —— 调用方必须显式处理，
   绝不允许「查不到就当 1」把两个币种直接相加。 */
function fxRate(from, to) {
  const f = String(from || 'USD').toUpperCase(), t = String(to || 'CNY').toUpperCase();
  if (f === t) return 1;
  const pair = (S.fx?.pairs || []).find(p => p.pair === `${f}->${t}`);
  return pair && Number(pair.rate) > 0 ? Number(pair.rate) : null;
}

/* ------------------------------------------------------------------ 今天 ---
 * 规格 5.1 的落地。数据全部来自 GET /api/today（只读、不读 本地客户库）。
 *
 * 前端不做任何排序判断：队列顺序在服务端按
 * 0.35*urgency + 0.25*amount_norm + 0.20*risk + 0.20*win_prob 算好，
 * 这里只把 `why` 摊开给用户看 —— "这张卡凭什么排第一"必须当场答得出来，
 * 否则用户第三天就不看队列了，只会去点左边的菜单。
 */
const TODAY_KIND = {
  approval: { label: '审批', tone: 'amber' },
  accepted: { label: '客户已接受', tone: 'green' },
  feedback: { label: '客户反馈', tone: 'amber' },
  start_production: { label: '可开工', tone: 'green' },
  chase_payment: { label: '催款', tone: 'red' },
  compliance: { label: '合规到期', tone: 'red' },
  event: { label: '日程', tone: 'blue' },
  order: { label: '订单', tone: 'blue' },
  shipment: { label: '船务', tone: 'red' },
  /* 商机这一类在服务端叫 stale（久未推进）—— 标签必须对上，否则来源那行会直接
     把英文 key 吐给用户。 */
  stale: { label: '商机', tone: 'amber' },
};
/* money() 默认按 USD 出（定义在文件顶部）；已知币种时用 amt / moneyIn。 */
const amt = (v, cur) => (Number(v)
  ? `${CUR_SIGN[cur] || (cur ? cur + ' ' : '$')}${Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  : '');

/* 首页头部用的三个小函数。日期/问候都按**本机时区**算，不用 UTC ——
   否则义乌早上 8 点会显示"昨天"，用户第一眼就觉得这系统不对劲。 */
const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function todayLine(d = new Date()) {
  const cn = d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
  return `${cn} ${WEEKDAY_CN[d.getDay()]}`;
}

function greetingOf(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/* 汇率胶囊。取的是服务端已经抓好的 USD->CNY，不在浏览器里直接打汇率 API ——
   那会把出口 IP 暴露给第三方，而且三处缓存口径会不一致。 */
function fxChip() {
  const p = (S.fx?.pairs || []).find(x => x.pair === 'USD->CNY');
  if (!p) return '<span class="fx-chip off" title="汇率还没加载到，点刷新重试">USD/CNY —</span>';
  const rate = Number(p.rate);
  const staleNote = S.fx?.stale
    ? `<i title="汇率日 ${esc(p.as_of || '')}，已 ${S.fx.age_days} 天未更新">· ${S.fx.age_days} 天前</i>`
    : '';
  return `<span class="fx-chip" title="1 美元 = ${rate.toFixed(4)} 人民币 · 汇率日 ${esc(p.as_of || '')} · 来源 ${esc(p.source || '')}">1 USD = <b>${rate.toFixed(4)}</b> CNY${staleNote}</span>`;
}

/* ── 顶部资讯条 ──────────────────────────────────────────────────────
   一行看完三件跟"现在"有关的事：汇率、今天几号星期几、四个时区的当口。
   做外贸的人同时在跟纽约、巴黎、莫斯科、北京的客户打交道，本地时间不够用；
   但这些时间必须是**各自时区算出来的**，不能拿本地时间加减小时 ——
   夏令时一换就全错。这里用 Intl 的 timeZone，交给 ICU 处理。 */
const TZ_LIST = [
  { label: '纽约', tz: 'America/New_York' },
  { label: '巴黎', tz: 'Europe/Paris' },
  { label: '莫斯科', tz: 'Europe/Moscow' },
  { label: '北京', tz: 'Asia/Shanghai' },
];

function clockIn(d, tz) {
  try {
    return new Intl.DateTimeFormat('zh-CN',
      { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  } catch { return '—'; }
}

function paintInfoBar() {
  const now = new Date();
  const fxEl = $('#ib-fx');
  if (fxEl) {
    /* 一屏看全「报价单上真的在用」的币种。
       原来只挂 USD/CNY，可 EUR / GBP / JPY 的 PI 一直在开，
       用户会以为这些币种没汇率可用，也不敢选。
       统一按「1 单位外币 = 多少 CNY」显示：都折到本位币，四个数字才能横向比大小。
       缺哪条边就显示破折号，不做 1:1 兜底——汇率换算错比显示空更危险。 */
    const base = 'CNY';
    const pairs = S.fx?.pairs || [];
    const cells = CCY_LIST.filter(c => c !== base).map(c => {
      const p = pairs.find(x => x.pair === `${c}->${base}`);
      const r = Number(p?.rate);
      const ok = r > 0;
      const txt = ok ? r.toFixed(4) : '—';
      const tip = ok
        ? `1 ${c} = ${txt} ${base} · 汇率日 ${p.as_of || '—'} · 来源 ${p.source || '—'}`
        : `${c}->${base} 还没有汇率，刷新汇率或手工锁汇后才能开这个币种的单`;
      return `<span class="ib-fx-p" title="${esc(tip)}"><span>${c}</span><b>${txt}</b></span>`;
    }).join('');
    fxEl.innerHTML = `<i>汇率</i>${cells}`;
    const stale = S.fx?.stale;
    fxEl.title = `1 单位外币折合 ${base}（本位币）· 汇率日 ${S.fx?.as_of || '—'} · 来源 ${S.fx?.source || '—'}`
      + (stale ? ' · 已超过 5 天未更新' : '');
    fxEl.classList.toggle('stale', !!stale);
  }
  const dateEl = $('#ib-date');
  if (dateEl) dateEl.innerHTML = `<b>${esc(todayLine(now))}</b>`;
  const clocks = $('#ib-clocks');
  if (clocks) {
    clocks.innerHTML = TZ_LIST
      .map(t => `<span class="ib-clock"><span>${t.label}</span><b>${esc(clockIn(now, t.tz))}</b></span>`)
      .join('');
  }
}

/* ------------------------------------------------------------------ 工作台总览 ---
 * 登录后的引导页（第 1 项）。为什么不是直接掉进「今天」：25 个导航项散在侧栏，
 * 新用户进来第一眼不知道该从哪开始。这一页只回答三个问题，按递进排：
 *   1. 你在哪（一句话 + 关键数字）
 *   2. 先做哪件事（按外贸流程递进的板块入口，有主次）
 *   3. 今天要处理什么（待办精简版，点进去看完整）
 * 老用户不想看引导，点右上角「今天」或侧栏任意菜单即可，不拦路。 */
const HOME_SECTIONS = [
  { view: 'enterprises', icon: '🔍', title: '找客户', desc: '本地 企业库 · 按国家/品类搜买家', tone: 'blue' },
  { view: 'intel', icon: '📡', title: '看情报', desc: '情报流 · 市场与公司动态', tone: 'blue' },
  { view: 'quotes', icon: '💰', title: '报价', desc: '报价单 · 从询价到成交', tone: 'green' },
  { view: 'orders', icon: '📦', title: '跟单', desc: '订单中心 · 样品/合同/发票/收款', tone: 'amber' },
  { view: 'compliance', icon: '🛡️', title: '合规', desc: '合规台账 · 检测报告与验厂', tone: 'amber' },
  { view: 'products', icon: '🏷️', title: '商品', desc: '商品中台 · 现货与店铺同步', tone: 'green' },
  { view: 'reports', icon: '📊', title: '看全局', desc: '经营报表 · 毛利与回款', tone: 'blue' },
];
async function showHome() {
  setView('home', '工作台');
  const t = await api('/api/today').catch(() => ({ kpi: {}, queue: [] }));
  const kpi = t.kpi || {};
  const queue = t.queue || [];
  const whoName = S.user?.name || S.user?.email || '你';

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1>${esc(greetingOf())}，${esc(whoName)}</h1>
        <p class="page-claim"><b>The Operating System for the Global Pet Trade</b><span>· Agentic by Design. Built for Business.</span></p>
        <p>从一个目标开始：找客户 → 报价 → 跟单 → 合规，每一步都有对应的板块。下面按这个顺序排好了，点进去就行。</p>
      </div>
      <div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn" data-action="go-today">今日待办</button></div>
    </div>

    <div class="kpis">
      <div class="kpi"><span>待跟进</span><b>${kpi.followup ?? 0}</b><small>已发出、未定案</small></div>
      <div class="kpi"><span>报价中</span><b>${kpi.quoting ?? 0}</b><small>草稿 / 改版 / 待审</small></div>
      <div class="kpi"><span>生产中</span><b>${kpi.producing ?? 0}</b><small>已开工未完成</small></div>
      <div class="kpi"><span>今日待办</span><b>${queue.length}</b><small>${queue.length ? '点右上角看详情' : '今天没有要动手的事'}</small></div>
    </div>

    <div class="home-grid">
      ${HOME_SECTIONS.map(s => `<button class="home-card" data-action="go-view" data-view="${esc(s.view)}">
        <span class="home-ico">${s.icon}</span>
        <div><b>${esc(s.title)}</b><p>${esc(s.desc)}</p></div>
      </button>`).join('')}
    </div>

    <div class="card" style="margin-top:14px">
      <div class="card-head"><h2>今天要处理什么</h2><span class="hint">${queue.length} 条 · 完整列表与排序理由在「今日待办」</span></div>
      ${queue.length ? queue.slice(0, 5).map(x => `<div class="risk-row">
        <i class="dot ${x.priority >= 0.6 ? 'high' : x.priority >= 0.35 ? 'medium' : 'low'}"></i>
        <div><b>${esc(x.title)}</b><p>${x.subject ? `<span class="data-name" data-i18n-skip="external">${esc(x.subject)}</span>` : ''}${x.sub ? `<span> · </span><span>${esc(x.sub)}</span>` : ''}</p></div>
        ${x.amount ? `<span class="act-amt">${amt(x.amount, x.currency)}</span>` : ''}
      </div>`).join('') : '<div class="empty" style="padding:18px"><b>今天没有需要你动手的事</b>没有待审批的报价、没有卡在收款上的生产单、30 天内没有到期的合规文件。</div>'}
    </div>
  </div>`;
}

async function showToday() {
  setView('today', '今天');
  /* 首页进入路径是 bootAuth → showToday，并不经过 loadBase，所以汇率得在这里自己取一次，
     否则胶囊永远停在「—」。取汇率失败不能拖垮整页待办，故单独 catch。 */
  const [t, fx] = await Promise.all([api('/api/today'), api('/api/fx').catch(() => null)]);
  S.today = t;
  if (fx) S.fx = fx;
  /* 汇率到手后立刻刷资讯条，否则它要等到下一个 30 秒才显示。 */
  if (fx) paintInfoBar();

  const queue = t.queue || [];
  const radar = t.radar || [];
  const kpi = t.kpi || {};
  const monthPaid = (kpi.monthPaid || []).map(m => amt(m.amount, m.currency)).filter(Boolean);
  const counts = t.counts || {};
  const navEl = $('#nav-today'); if (navEl) navEl.textContent = String(queue.length);

  /* subject 是**实体名**（客户、单号、合规项名），属于数据；sub 是界面词 + 数字。
     混在一个节点里时，只要 subject 还剩一个汉字整句就翻不动（"LED 发光胸背 ·
     检测报告 · BV" 就是这种）。拆成两个节点：实体名标 external，界面词照常翻。 */
  const row = (x) => {
    const kind = TODAY_KIND[x.kind] || { label: x.kind, tone: 'blue' };
    const sev = x.priority >= 0.6 ? 'high' : x.priority >= 0.35 ? 'medium' : 'low';
    /* reason 里「该做：xxx」「下一步：xxx」是「固定前缀 + 用户录的数据」拼成的
       一句。前缀是界面词（要翻），数据（next_action）是商机记录里的原话（要留）。
       拆成两个节点：前缀走字典，数据标 external —— 和 subject 的处理同一条原则。 */
    const reason = String(x.reason || '');
    const reasonParts = (() => {
      const m = reason.match(/^(该做|下一步)：/);
      if (!m) return null;
      return { label: m[1] + '：', data: reason.slice(m[0].length) };
    })();
    return `<div class="act">
      <i class="dot ${sev}"></i>
      <div class="act-body">
        <div class="act-top"><b>${esc(x.title)}</b><span class="pill ${kind.tone}">${esc(kind.label)}</span></div>
        <p class="act-sub">${x.subject ? `<span class="data-name" data-i18n-skip="external">${esc(x.subject)}</span>` : ''}${x.sub ? `<span> · </span><span>${esc(x.sub)}</span>` : ''}</p>
        <p class="act-why">${reasonParts ? `<span>${esc(reasonParts.label)}</span><span>${esc(reasonParts.data)}</span>` : esc(reason)}</p>
      </div>
      <div class="act-right">
        ${x.amount ? `<b class="act-amt">${amt(x.amount, x.currency)}</b>` : ''}
        <button class="btn small" data-action="open-view" data-view="${esc(x.action?.view || '')}">${esc(x.action?.label || '打开')}</button>
      </div>
    </div>`;
  };

  /* 空队列要分两种：真没事，还是候选都被合并/配比挤掉了。混在一起说
     "今天没事"，用户会以为系统在骗他。 */
  const empty = counts.candidates === 0
    ? `<div class="empty"><b>今天没有需要你动手的事</b>没有待审批的报价、没有卡在收款上的生产单、30 天内没有到期的合规文件、今天和明天都没有日程。这不是加载失败。</div>`
    : `<div class="empty"><b>候选都在下面被处理掉了</b>本次 ${counts.candidates} 条候选：${counts.merged} 条指向同一对象已合并，${counts.capped} 条因同类配比上限被移出队列。</div>`;

  const whoName = S.user?.name || S.user?.email || '你';
  /* 来源分布：让用户一眼看出今天的活儿是"催单多"还是"商机没跟"，
     而不是只看到一个总数。日程 / 订单 / 商机 是用户点名要的三个来源。 */
  const byKind = {};
  for (const x of queue) byKind[x.kind] = (byKind[x.kind] || 0) + 1;
  const srcLine = Object.entries(byKind)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${(TODAY_KIND[k] || { label: k }).label} ${v}`)
    .join(' · ');

  /* 品牌主张那一行**故意写成纯英文**：它是一句品牌定位，不是界面提示，
     中文界面里也只以英文出现（与官网/物料同一句），所以不进 i18n 字典 ——
     运行时只翻含中文的文本节点，这一行天然被跳过。
     下面那行才是功能说明，且**必须逐字保持与字典 key 一致**
     （i18n-dict.js 的 `只列今天值得动手的事，来源：…`），
     否则英文界面下整句匹配失败会回落成中文。 */
  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div>
        <h1>${esc(greetingOf())}，${esc(whoName)}</h1>
        <p class="page-claim"><b>The Operating System for the Global Pet Trade</b><span>· Agentic by Design. Built for Business.</span></p>
        <p>${esc(todayLine())} · 只列今天值得动手的事，来源：日程 · 订单 · 商机 · 审批 · 合规 · 船务。顺序 = 紧迫度 35% + 金额 25% + 风险 20% + 成单概率 20%，每张卡都写明理由。</p>
      </div>
      <div class="actions">${fxChip()}<button class="btn" data-action="refresh">刷新</button></div>
    </div>

    <div class="kpis">
      <div class="kpi"><span>待跟进</span><b>${kpi.followup ?? 0}</b><small>已发出、未定案</small></div>
      <div class="kpi"><span>报价中</span><b>${kpi.quoting ?? 0}</b><small>草稿 / 改版 / 待审</small></div>
      <div class="kpi"><span>生产中</span><b>${kpi.producing ?? 0}</b><small>已开工未完成</small></div>
      <div class="kpi"><span>本月回款</span><b style="font-size:20px">${monthPaid.length ? monthPaid.join(' + ') : '0'}</b><small>${monthPaid.length > 1 ? '按币种分列，未折算' : (monthPaid.length ? '已确认到账' : '本月还没有登记到账')}</small></div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="card-head"><h2>今日待办</h2><span class="hint">${queue.length} 条${srcLine ? ` · ${srcLine}` : ''}${counts.merged ? ` · 合并 ${counts.merged} 条重复` : ''}${counts.capped ? ` · 配比移出 ${counts.capped} 条` : ''}</span></div>
        ${queue.length ? queue.map(row).join('') : empty}
      </div>

      <div class="col">
        <div class="card">
          <div class="card-head"><h2>风险雷达</h2><span class="hint">未关闭 · 按影响金额</span></div>
          ${radar.length ? radar.map(r => `<div class="risk-row">
            <i class="dot ${esc(r.severity)}"></i>
            <div><b>${esc(r.reason)}</b><p>${esc(r.company_name || r.entity_id)} · ${esc(r.code)}</p></div>
            ${r.total ? `<span class="act-amt">${amt(r.total, r.currency)}</span>` : '<span class="hint">—</span>'}
          </div>`).join('') : '<div class="empty" style="padding:18px"><b>没有未关闭的风险</b>低毛利报价、单证阻塞、延期都会进这里。</div>'}
        </div>

        <div class="card">
          <div class="card-head"><h2>最近动态</h2><span class="hint">本租户</span></div>
          ${(t.activity || []).length ? `<div class="feed">${t.activity.map(a => `
            <div class="feed-row"><i class="dot low"></i><div><b>${esc(a.type)}</b><p>${esc(a.aggregate_type)} · ${esc(a.aggregate_id)} · ${esc(a.actor || '')}</p></div><span class="hint">${fmtTime(a.created_at)}</span></div>`).join('')}</div>`
            : '<div class="empty" style="padding:18px"><b>还没有事件</b>报价、审批、收款动作都会写进事件流。</div>'}
        </div>
      </div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ 商机 ---
 * 规格 5.4。五列看板 + 列表视图。
 *
 * 前端不做任何闸门判断：拖过去先打服务端，409 回来把 missing 摊成表单让用户
 * 当场补齐。这样"能不能推进"只有一份实现（服务端 pipeGate），不会出现前端
 * 放行、后端拒绝的两套真相——那两套一开始只是差一个字段，半年后就差一个口径。
 */
const PIPE_LABEL = { discovery: '发现', quoting: '报价中', sampling: '打样', negotiating: '谈判', won: '已成交', lost: '丢单' };
const PIPE_TONE = { discovery: '', quoting: 'amber', sampling: 'blue', negotiating: 'amber', won: 'green', lost: 'red' };
const REASON_OPTS = [['price', '价格'], ['delivery', '交期'], ['certification', '认证'], ['payment', '付款'], ['relationship', '关系'], ['other', '其他']];
const reasonLabel = k => (REASON_OPTS.find(r => r[0] === k) || ['', k])[1];
const moneyByCur = list => (list || []).map(x => amt(x.amount, x.currency)).filter(Boolean).join(' + ') || '—';

async function showPipeline() {
  setView('pipeline', '商机');
  const qs = new URLSearchParams();
  if (S.pipeQ) qs.set('q', S.pipeQ);
  if (S.pipeOwner) qs.set('owner', S.pipeOwner);
  if (S.pipeCountry) qs.set('country', S.pipeCountry);
  if (S.pipeMine) qs.set('mine', '1');
  const d = await api('/api/pipeline' + (qs.toString() ? '?' + qs.toString() : ''));
  S.pipeline = d;
  const sm = d.summary || {};
  const navEl = $('#nav-pipeline'); if (navEl) navEl.textContent = String(sm.staleCount || 0);

  const card = (x) => {
    const staleTag = x.stale_level ? `<i class="pipe-stale ${x.stale_level}">${x.stale_days} 天没动</i>` : '';
    return `<div class="pipe-card${x.stale_level ? ' is-stale' : ''}" draggable="true" data-id="${esc(x.id)}" data-action="pipe-open">
      <div class="pipe-card-top"><b>${esc(x.account_name)}</b>${x.score !== null ? `<span class="pipe-score" title="${esc(x.score_reason || '')}">${x.score}</span>` : ''}</div>
      <p class="pipe-card-meta">${esc((x.country_code || '').trim() || '—')} · ${esc(x.country || '未填国家')}${staleTag}</p>
      <div class="pipe-card-amt">${amt(x.amount, x.currency) || '—'}<small>加权 ${amt(x.weighted_amount, x.currency) || '0'} · ${x.probability}%</small></div>
      <p class="pipe-card-next" title="${esc(x.next_action || '')}">${x.next_action ? esc(x.next_action) : '<span class="faint">还没写下一步</span>'}</p>
      <div class="pipe-card-foot"><span>${esc(x.owner_name || '未指派')}</span><span class="mono">${esc(x.quote_id || '')}</span></div>
    </div>`;
  };

  const board = S.pipeMode === 'list' ? pipeList(d) : `<div class="pipe-board">${(d.stages || []).map(col => `
    <div class="pipe-col" data-stage="${esc(col.key)}">
      <div class="pipe-col-head">
        <div><b>${esc(col.label)}</b><span class="hint">${col.prob}%</span></div>
        <div class="pipe-col-sum">${col.count} 条 · ${moneyByCur(col.weighted)}</div>
      </div>
      <div class="pipe-col-body" data-stage="${esc(col.key)}">
        ${(d.items || []).filter(x => x.stage === col.key).map(card).join('') || `<div class="pipe-empty">拖到这里就是「${esc(col.label)}」</div>`}
      </div>
    </div>`).join('')}</div>`;

  const lost = (d.lost || []);
  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>商机</h1><p>五列看板。阶段不是标签，是闸门：没询盘进不了报价，没报价进不了打样，没 PO 进不了成交。金额按 <code>金额 × 阶段概率</code> 加权。</p></div>
      <div class="actions">
        <button class="btn" data-action="pipe-mode" data-mode="${S.pipeMode === 'list' ? 'board' : 'list'}">${S.pipeMode === 'list' ? '看板视图' : '列表视图'}</button>
        <button class="btn primary" data-action="pipe-new">+ 新建商机</button>
      </div>
    </div>

    <div class="kpis kpis-5">
      <div class="kpi"><span>在手商机</span><b>${sm.open ?? 0}</b><small>不含已成交与丢单</small></div>
      <div class="kpi"><span>在手金额</span><b style="font-size:19px">${moneyByCur(sm.openAmount)}</b><small>按币种分列，不折算</small></div>
      <div class="kpi"><span>加权金额</span><b style="font-size:19px">${moneyByCur(sm.weighted)}</b><small>金额 × 阶段概率</small></div>
      <div class="kpi"><span>赢单率</span><b>${sm.winRate === null || sm.winRate === undefined ? '—' : sm.winRate + '%'}</b><small>${sm.wonCount || 0} 赢 / ${sm.lostCount || 0} 丢</small></div>
      <div class="kpi"><span>停滞 ≥14 天</span><b${sm.stale14 ? ' style="color:var(--amber)"' : ''}>${sm.stale14 || 0}</b><small>7 天以上共 ${sm.staleCount || 0} 条 · 30 天以上 ${sm.staleHigh || 0} 条</small></div>
    </div>

    <div class="pipe-filters">
      <input id="pipe-q" placeholder="搜客户 / 需求 / 下一步" value="${esc(S.pipeQ || '')}">
      <select id="pipe-owner" data-action="pipe-filter">
        <option value="">全部负责人</option>
        ${(d.filters?.owners || []).map(o => `<option value="${esc(o.id)}" ${S.pipeOwner === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}
      </select>
      <select id="pipe-country" data-action="pipe-filter">
        <option value="">全部国家</option>
        ${(d.filters?.countries || []).map(c => `<option value="${esc(c)}" ${S.pipeCountry === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      <button class="btn small" data-action="pipe-search">查询</button>
      <button class="btn small${S.pipeMine ? ' primary' : ''}" data-action="pipe-mine">只看我的</button>
      ${(S.pipeQ || S.pipeOwner || S.pipeCountry || S.pipeMine) ? '<button class="btn small" data-action="pipe-reset">清空筛选</button>' : ''}
    </div>

    ${board}

    ${lost.length ? `<details class="pipe-lost">
      <summary>丢单池 ${lost.length} 条 · ${moneyByCur(lost.map(x => ({ amount: x.amount, currency: x.currency })))}<span class="hint">点开看原因分布</span></summary>
      <div class="pipe-lost-body">
        ${(sm.lostReasons || []).map(r => `<span class="pill red">${esc(r.label)} ${r.count}</span>`).join('')}
        ${lost.map(x => `<div class="pipe-lost-row"><b>${esc(x.account_name)}</b><span>${esc(x.country || '')}</span><span>${amt(x.amount, x.currency)}</span><span class="pill red">${esc(reasonLabel(x.lost_reason))}</span></div>`).join('')}
      </div>
    </details>` : ''}
  </div>`;

  wirePipeBoard();
}

/* 看板拖着走：先把 id 交给列，再统一走 move。 */
function wirePipeBoard() {
  $$('.pipe-card').forEach(el => {
    el.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', el.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
  });
  /* 筛选器用 change 直接重渲染（选择即生效），搜索框回车即查——
     和列表页"点查询"两种习惯都照顾到，不然销售会以为筛选坏了。 */
  ['#pipe-owner', '#pipe-country'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('change', () => {
      S.pipeOwner = $('#pipe-owner')?.value || '';
      S.pipeCountry = $('#pipe-country')?.value || '';
      showPipeline().catch(err => toast(err.message, true));
    });
  });
  const q = $('#pipe-q');
  if (q) q.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    S.pipeQ = q.value.trim();
    S.pipeOwner = $('#pipe-owner')?.value || '';
    S.pipeCountry = $('#pipe-country')?.value || '';
    showPipeline().catch(err => toast(err.message, true));
  });

  $$('.pipe-col').forEach(col => {
    col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', e => {
      e.preventDefault(); col.classList.remove('over');
      const id = e.dataTransfer.getData('text/plain');
      const stage = col.dataset.stage;
      if (id && stage) movePipe(id, stage);
    });
  });
}

function pipeList(d) {
  const rows = (d.items || []);
  return `<div class="card" style="padding:0;overflow:auto">
    <table class="table">
      <thead><tr><th>客户</th><th>国家</th><th>阶段</th><th class="num">金额</th><th class="num">加权</th><th class="num">评分</th><th>下一步</th><th class="num">停滞</th><th>负责人</th></tr></thead>
      <tbody>${rows.map(x => `<tr data-action="pipe-open" data-id="${esc(x.id)}" style="cursor:pointer">
        <td><b>${esc(x.account_name)}</b></td>
        <td>${esc((x.country_code || '').trim() || '—')} ${esc(x.country || '')}</td>
        <td><span class="pill ${PIPE_TONE[x.stage] || ''}">${esc(PIPE_LABEL[x.stage] || x.stage)}</span></td>
        <td class="num">${amt(x.amount, x.currency) || '—'}</td>
        <td class="num">${amt(x.weighted_amount, x.currency) || '—'}</td>
        <td class="num">${x.score ?? '—'}</td>
        <td>${esc(x.next_action || '—')}</td>
        <td class="num">${x.stale_level ? `<span style="color:var(--${x.stale_level === 'high' ? 'red' : 'amber'})">${x.stale_days}d</span>` : '—'}</td>
        <td>${esc(x.owner_name || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="9"><div class="empty">还没有商机</div></td></tr>'}</tbody>
    </table>
  </div>`;
}

async function movePipe(id, stage, extra = null) {
  const item = (S.pipeline?.items || []).find(x => x.id === id);
  if (!item) return;
  if (item.stage === stage && !extra) return;
  try {
    await api(`/api/pipeline/${encodeURIComponent(id)}/move`, { method: 'POST', body: JSON.stringify({ stage, ...(extra || {}) }) });
    closeModal();
    toast(`已进入「${PIPE_LABEL[stage] || stage}」`);
    await showPipeline();
  } catch (e) {
    if (e.status === 409 && e.data?.missing?.length) return pipeGateModal(item, stage, e.data.missing);
    toast(e.message, true);
  }
}

/* 闸门补齐表单：字段类型由 missing 里的 field 决定，服务端说什么就填什么。 */
function pipeGateModal(item, stage, missing) {
  const field = (m) => {
    if (m.field === 'requirements') return `<div class="field full"><label>询盘 / 需求</label><textarea id="pg-requirements" rows="3" placeholder="产品、数量、目标价、Incoterm、目的国、认证、交期">${esc(item.requirements || '')}</textarea></div>`;
    if (m.field === 'quote_amount') return `<div class="field"><label>报价金额（${esc(item.currency)}）</label><input id="pg-quote_amount" type="number" min="0" step="0.01" value="${item.quote_amount ?? ''}"></div>`;
    if (m.field === 'sample_status') return `<div class="field"><label>样品状态</label><input id="pg-sample_status" placeholder="已申请 / 在产 / 已寄出 / 客户已签收" value="${esc(item.sample_status || '')}"></div>`;
    if (m.field === 'po_no') return `<div class="field"><label>PO / PI 号</label><input id="pg-po_no" placeholder="PO-2026-…" value="${esc(item.po_no || '')}"></div>`;
    if (m.field === 'won_reason' || m.field === 'lost_reason') {
      return `<div class="field"><label>${esc(m.label)}</label><select id="pg-${m.field}">${REASON_OPTS.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>`;
    }
    return `<div class="field"><label>${esc(m.label)}</label><input id="pg-${esc(m.field)}"></div>`;
  };
  showModal(`<div class="modal-head"><h2>补齐才能进入「${esc(PIPE_LABEL[stage] || stage)}」</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">${esc(item.account_name)} · 服务端拦下了这次移动，还差 ${missing.length} 项：</p>
      <div class="form-row">${missing.map(field).join('')}</div>
      <ul class="pipe-gate-why">${missing.map(m => `<li><b>${esc(m.label)}</b> — ${esc(m.hint || '')}</li>`).join('')}</ul>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="pipe-gate-save" data-id="${esc(item.id)}" data-stage="${esc(stage)}">保存并推进</button></div>`);
}

function savePipeGate(id, stage) {
  const v = (sel) => { const el = $(sel); return el ? el.value : undefined; };
  const extra = {};
  for (const f of ['requirements', 'quote_amount', 'sample_status', 'po_no', 'won_reason', 'lost_reason']) {
    const val = v('#pg-' + f);
    if (val !== undefined) extra[f] = f === 'quote_amount' ? Number(val) : val;
  }
  return movePipe(id, stage, extra);
}

async function openPipe(id) {
  const d = await api('/api/pipeline/' + encodeURIComponent(id));
  S.pipeDetail = d;
  const x = d.opportunity;
  const g = x.gate_next;
  const evLabel = (e) => {
    if (e.type === 'opportunity.owner_changed') {
      const p = e.payload || {};
      return `负责人 ${p.from_name || '未指派'} → ${p.to_name || '未指派'}`;
    }
    if (e.type === 'opportunity.updated') {
      const p = e.payload || {};
      return `更新字段 ${(p.fields || []).join('、') || '—'}`;
    }
    return e.type;
  };
  showModal(`<div class="modal-head"><h2>${esc(x.account_name)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>阶段</label><div><span class="pill ${PIPE_TONE[x.stage] || ''}">${esc(x.stage_label)}</span> <span class="hint">概率 ${x.probability}%</span></div></div>
        <div class="field"><label>金额</label><div><b>${amt(x.amount, x.currency) || '—'}</b> <span class="hint">加权 ${amt(x.weighted_amount, x.currency) || '0'}</span></div></div>
        <div class="field"><label>国家</label><div>${esc((x.country_code || '').trim() || '—')} ${esc(x.country || '')}</div></div>
        <div class="field"><label>负责人</label><div>${x.owner_name ? esc(x.owner_name) : '<span class="faint">未指派</span>'}</div></div>
      </div>
      <div class="form-row">
        <div class="field full"><label>询盘 / 需求</label><div class="pipe-quote">${x.requirements ? esc(x.requirements) : '<span class="faint">还没填 —— 报价前必须补上</span>'}</div></div>
        <div class="field full"><label>下一步</label><div>${esc(x.next_action || '—')}${x.next_action_at ? ` · ${dateOnly(x.next_action_at)}` : ''}</div></div>
      </div>
      <div class="form-row">
        <div class="field"><label>报价</label><div class="mono">${esc(x.quote_id || '—')} ${x.quote_amount ? '· ' + amt(x.quote_amount, x.currency) : ''}</div></div>
        <div class="field"><label>PO / PI</label><div class="mono">${esc(x.po_no || '—')}</div></div>
        <div class="field"><label>停在天数</label><div>${x.stale_level ? `<span style="color:var(--${x.stale_level === 'high' ? 'red' : 'amber'})">${x.stale_days} 天</span>` : '正常'}</div></div>
      </div>
      ${g ? `<div class="pipe-gate-note ${g.missing.length ? 'blocked' : 'ready'}">
        ${g.missing.length
      ? `要进「${esc(g.label)}」还差：${g.missing.map(m => esc(m.label)).join('、')}`
      : `满足进入「${esc(g.label)}」的全部条件`}
      </div>` : ''}
      ${(d.events || []).length ? `<div class="pipe-timeline">${d.events.map(e => `<div><span>${fmtTime(e.created_at)}</span><b>${esc(evLabel(e))}</b><span class="hint">${esc(e.actor || '')}</span></div>`).join('')}</div>` : ''}
    </div>
    <div class="modal-foot">
      <button class="btn" data-action="close-modal">关闭</button>
      <button class="btn" data-action="pipe-assign" data-id="${esc(x.id)}">${x.owner_id ? '改派' : '指派负责人'}</button>
      ${['won', 'lost'].includes(x.stage) ? `<button class="btn" data-action="pipe-gate-save" data-id="${esc(x.id)}" data-stage="discovery">重新打开</button>` : ''}
      ${x.stage !== 'lost' ? `<button class="btn" data-action="pipe-lose" data-id="${esc(x.id)}">标记丢单</button>` : ''}
      ${g ? `<button class="btn primary" data-action="pipe-next" data-id="${esc(x.id)}" data-stage="${esc(g.stage)}">${g.missing.length ? '推进（需补齐）→ ' : '推进到 '}${esc(g.label)}</button>` : ''}
    </div>`);
}

/* 商机改派：只改负责人。和客户转移同一套口径（PATCH owner_id + 一条 owner_changed 事件），
   不塞进「编辑商机」—— 老板随口一句"这条给 Grace 跟"，不该走一遍完整表单。 */
function pipeAssign(id) {
  const d = (S.pipeDetail && S.pipeDetail.opportunity?.id === id) ? S.pipeDetail : null;
  if (!d) return toast('先打开商机再改派', true);
  const x = d.opportunity;
  const members = d.members || [];
  if (!members.length) return toast('这个租户没有可改派的成员', true);
  const cur = x.owner_id || '';
  showModal(`<div class="modal-head"><h2>改派商机</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="sync-note">把 <b>${esc(x.account_name)}</b>（${esc(x.stage_label)}）交给另一个人跟；选「未指派」等于收回。</div>
      <label>负责人<select id="pipe-assign-owner"><option value="" ${cur ? '' : 'selected'}>未指派（收回）</option>${members.map(m => `<option value="${esc(m.id)}" ${cur === m.id ? 'selected' : ''}>${esc(m.name || m.email || m.id)} · ${esc(m.role || '')}</option>`).join('')}</select></label>
      <p class="hint">改派会留一条 opportunity.owner_changed 事件，商机时间线上能查到谁在什么时候转给谁。</p>
      <input type="hidden" id="pipe-assign-id" value="${esc(id)}">
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="pipe-assign-save">确认改派</button></div>`);
}

async function pipeAssignSave() {
  const id = $('#pipe-assign-id').value;
  const owner = $('#pipe-assign-owner').value;
  try {
    await api('/api/pipeline/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ owner_id: owner }) });
    toast(owner ? '已改派' : '已收回为未指派');
    await showPipeline();
    await openPipe(id);
  } catch (e) { toast(e.message, true); }
}

function pipeNewModal(stage = 'discovery') {
  const owners = (S.pipeline?.filters?.owners || []);
  showModal(`<div class="modal-head"><h2>新建商机</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">客户名是唯一必填项。商机不依赖企业库——没进企业库的客户也能先建商机。</p>
      <div class="form-row">
        <div class="field"><label>客户名称 *</label><input id="pn-account" placeholder="Leashes and Paws, LLC."></div>
        <div class="field"><label>国家</label><input id="pn-country" placeholder="United States"></div>
        <div class="field"><label>国家代码</label><input id="pn-cc" maxlength="2" placeholder="US"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>金额</label><input id="pn-amount" type="number" min="0" step="0.01" value="0"></div>
        <div class="field"><label>币种</label><select id="pn-currency">${ccyOptions('USD')}</select></div>
        <div class="field"><label>阶段</label><select id="pn-stage">${Object.entries(PIPE_LABEL).filter(([k]) => k !== 'lost').map(([k, v]) => `<option value="${k}" ${k === stage ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>负责人</label><select id="pn-owner"><option value="">我自己</option>${owners.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></div>
      </div>
      <div class="form-row">
        <div class="field full"><label>询盘 / 需求</label><textarea id="pn-req" rows="2" placeholder="产品、数量、目标价、Incoterm、认证。空着就进不了「报价中」。"></textarea></div>
        <div class="field full"><label>下一步</label><input id="pn-next" placeholder="发澄清邮件问清 SKU / 数量"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="pipe-create">创建商机</button></div>`);
}

async function savePipeNew(force = false) {
  const val = s => ($(s)?.value || '').trim();
  const payload = {
    account_name: val('#pn-account'),
    country: val('#pn-country'),
    country_code: val('#pn-cc') || null,
    amount: Number(val('#pn-amount') || 0),
    currency: val('#pn-currency') || 'USD',
    stage: val('#pn-stage') || 'discovery',
    owner_id: val('#pn-owner') || null,
    requirements: val('#pn-req'),
    next_action: val('#pn-next'),
  };
  if (!payload.account_name) return toast('客户名称必填', true);
  if (force) payload.force = true;
  try {
    await api('/api/pipeline', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    toast('商机已创建');
    await showPipeline();
  } catch (e) {
    if (e.status === 409 && e.data?.duplicate) {
      return toast(`已有进行中的商机（${e.data.existing?.stage_label || e.data.existing?.stage}），要另开一条请再点一次「创建商机」`, true);
    }
    toast(e.message, true);
  }
}

/* --------------------------------------------------------- 订单中心四视图 ---
 * 报价 / 样品 / 合同 / 发票 / 付款。这四件事各自是独立视图，不塞进报价列表
 * 当 tab —— 责任人、发生时间点、能做的动作都不一样：
 *   报价 = 卖多少钱（销售）        样品 = 客户看过实物没有（销售）
 *   合同 = 承诺了什么（销售+财务）  发票 = 该收多少（财务）
 *   付款 = 真收到多少（财务）
 * 共同点：都能顺着 quote_id 回到同一张报价单，不重复录一遍数据。
 *
 * 三条口径不在前端另算，直接吃接口的结论：
 *   样品状态只走服务端白名单四档；合同/发票只按 doc_type 从 quote_documents 取；
 *   应收余额只认 /api/reports/ar 算出来的 balance。
 */
const PAY_METHOD_CN = { tt: 'T/T 电汇', lc: 'L/C 信用证', dp: 'D/P', da: 'D/A', alipay: '支付宝', wechat: '微信', paypal: 'PayPal', card: '信用卡', cash: '现金', offset: '抵扣', other: '其他' };

/* ── 1. 样品 ─────────────────────────────────────────────────────────────── */
const SAMPLE_LABEL = { preparing: '准备中', sent: '已寄出', feedback: '已反馈', closed: '已关闭' };
const SAMPLE_TONE = { preparing: '', sent: 'blue', feedback: 'amber', closed: 'green' };
/* 下一步动作：[目标状态, 按钮文案]。closed 没有下一步，表格里显示"已完成"。 */
const SAMPLE_NEXT = { preparing: ['sent', '标记已寄出'], sent: ['feedback', '记录反馈'], feedback: ['closed', '关闭'] };

/* P1：样品除了"寄没寄"，还要回答"第几版、什么种类、样品费收了没、报告挂在哪一版"。
   种类与状态是两件事 —— 产前样不是一个流程档位，它是"什么样"；混进状态下拉，
   产前样就永远卡在"已寄出"里看不出区别。所以两列分开。 */
const SAMPLE_KIND_CN = { initial: '初样', pab: '产前样', pp: '生产样', shipment: '船样' };
const SAMPLE_KIND_TONE = { initial: '', pab: 'amber', pp: 'blue', shipment: 'green' };
const SAMPLE_KIND_KEYS = ['initial', 'pab', 'pp', 'shipment'];

/* 版次跟种类同一格："产前样 V2" 一列就读完了。改自哪一版标在下面，
   因为"这版是不是上次那版改的"是打样沟通里最常问的一句。 */
function sampleKindCell(x) {
  const k = SAMPLE_KIND_CN[x.kind] || x.kind || '初样';
  const v = Number(x.version || 1);
  const from = x.parent_id ? '改自上一版' : '';
  return `<span class="pill ${SAMPLE_KIND_TONE[x.kind] || ''}">${esc(k)}</span>
    <div class="hint mono">V${v}${from ? ' · ' + from : ''}</div>`;
}

/* 样品费一格三个数：应收 / 已收 / 还欠。
   免费打样写"免费"而不是 0.00 —— 印一个 0 出来，下次看表的人会以为"没收钱就寄了"。 */
function sampleFeeCell(x) {
  const fee = Number(x.fee || 0);
  const cur = String(x.fee_currency || 'USD').trim() || 'USD';
  if (!fee) return '<span class="hint">免费</span>';
  const paid = Number(x.paid_amount || 0);
  const bal = Math.max(fee - paid, 0);
  return `<span class="mono">${esc(moneyIn(fee, cur))}</span>
    <div class="hint">${x.fee_paid ? '已收清' : `已收 ${esc(moneyIn(paid, cur))} · 欠 ${esc(moneyIn(bal, cur))}`}</div>`;
}

/* 版本链：按版次升序，当前版高亮。递归查询在后端做，这里只负责摆先后 ——
   前端再排序一次是因为"当前版 v3 的父链"本身是有序的，但 READ 接口也可能返回乱序，
   排序是廉价的保险。 */
function sampleChainHtml(chain, currentId) {
  const cs = (chain || []).slice().sort((a, b) => Number(a.version || 1) - Number(b.version || 1));
  if (!cs.length) return '<p class="hint">没有版本记录。</p>';
  return `<div class="smp-chain">${cs.map(c => {
    const nm = SAMPLE_KIND_CN[c.kind] ? ` · ${esc(SAMPLE_KIND_CN[c.kind])}` : '';
    return `<span class="smp-node${c.id === currentId ? ' on' : ''}">V${Number(c.version || 1)}${nm}${c.approved_at ? '<b>已确认</b>' : ''}</span>`;
  }).join('<span class="smp-arrow">→</span>')}</div>`;
}

async function showSamples() {
  setView('samples', '样品');
  const d = await api('/api/samples');
  const items = S.samples = d.items || [];
  const cnt = k => items.filter(x => x.status === k).length;
  const month = new Date().toISOString().slice(0, 7);
  const sentMonth = items.filter(x => String(x.sent_at || '').slice(0, 7) === month).length;
  /* 欠收样品费：只要登记了应收却没收到，就值得在首页看见 —— 样品费金额小，
     最容易变成"忘了收"，一年下来是一笔真钱。 */
  const feeDue = items.filter(x => Number(x.fee || 0) > 0 && !x.fee_paid);
  const navEl = $('#nav-samples');
  if (navEl) navEl.textContent = String(cnt('preparing') + cnt('sent'));

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>样品</h1><p>样品是「一次寄送行为」，不是文件：谁寄的、寄到哪、快递单号、客户看完说什么。状态四档 准备中 → 已寄出 → 已反馈 → 已关闭；种类（初样/产前样/生产样/船样）与版次另算，因为「第二版袖口松一点」只有对上版号才算证据。</p></div>
      <div class="actions"><button class="btn" data-action="sample-refresh">刷新</button><button class="btn primary" data-action="sample-new">+ 新建样品</button></div>
    </div>
    <div class="kpis kpis-5">
      <div class="kpi"><span>待寄出</span><b>${cnt('preparing')}</b><small>还没有快递单号</small></div>
      <div class="kpi"><span>已寄出待反馈</span><b>${cnt('sent')}</b><small>寄出后 7 天内问一句</small></div>
      <div class="kpi"><span>本月寄出</span><b>${sentMonth}</b><small>${esc(month)}</small></div>
      <div class="kpi"><span>样品费欠收</span><b>${feeDue.length}</b><small>${feeDue.length ? '有应收没收到' : '全部收清'}</small></div>
      <div class="kpi"><span>已关闭</span><b>${cnt('closed')}</b><small>反馈已归档</small></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>样品台账</h2><span class="hint">${items.length} 条 · 按创建时间倒序</span></div>
      ${items.length ? `<table class="table"><thead><tr><th>样品 / 版次</th><th>品名 / SKU</th><th>客户 / 报价</th><th class="num">数量</th><th class="num">样品费</th><th>状态</th><th>寄出日期</th><th>快递</th><th>客户反馈</th><th></th></tr></thead><tbody>
        ${items.map(x => {
          const nx = SAMPLE_NEXT[x.status] || [];
          return `<tr>
            <td>${sampleKindCell(x)}<div class="hint mono">${esc(x.id)}</div>${x.report_count ? `<div class="hint">报告 ${x.report_count} 份</div>` : ''}</td>
            <td><b class="data-name" data-i18n-skip="external">${esc(x.product)}</b>${x.sku ? `<div class="hint mono">${esc(x.sku)}</div>` : ''}</td>
            <td>${esc(x.company_name || '—')}${x.quote_id ? `<div class="hint mono">${esc(x.quote_id)}</div>` : ''}</td>
            <td class="num">${Number(x.qty || 0).toLocaleString('en-US')} ${esc(x.unit || 'PCS')}</td>
            <td class="num">${sampleFeeCell(x)}</td>
            <td><span class="pill ${SAMPLE_TONE[x.status] || ''}">${esc(SAMPLE_LABEL[x.status] || x.status)}</span>
              ${x.approved ? `<div class="hint">客户已确认 ${esc(dateOnly(x.approved_at))}</div>` : ''}</td>
            <td>${x.sent_at ? esc(dateOnly(x.sent_at)) : '<span class="hint">未寄出</span>'}</td>
            <td>${x.tracking_no ? `${esc(x.courier || '')}<div class="hint mono">${esc(x.tracking_no)}</div>` : '<span class="hint">—</span>'}</td>
            <td>${x.feedback ? esc(String(x.feedback).slice(0, 48)) : '<span class="hint">—</span>'}</td>
            <td style="white-space:nowrap">
              <button class="btn small" data-action="sample-detail" data-id="${esc(x.id)}">详情</button>
              ${nx.length ? `<button class="btn small" data-action="sample-advance" data-id="${esc(x.id)}" data-next="${nx[0]}">${nx[1]}</button>` : '<span class="hint">已完成</span>'}
            </td>
          </tr>`;
        }).join('')}
      </tbody></table>`
      : `<div class="empty"><b>还没有样品记录</b>客户说「先寄个样看看」的时候在这里记一笔：填品名、数量、客户；寄出后补快递单号和日期。</div>`}
    </div>
  </div>`;
}

/* 样品新建弹窗。
   原来只能手填品名，而寄样 99% 是「这张报价里的某个 SKU 先寄一个过去」——
   于是同一份信息要填两遍，填错了样品就和报价对不上，后面复盘「报价→寄样→成交」
   这条链就断了。现在可以先选来源报价，客户与 SKU 自动带出，样品行落库时带 quote_id。
   prefill：从报价详情点「寄样」进来时带 {quote_id, line_no}。 */
async function sampleNewModal(prefill = null) {
  /* 客户下拉不阻塞建样品：客户库拉不到时仍要能记一条本地样品。 */
  if (!S.companies) S.companies = (await api('/api/companies?limit=100').catch(() => ({ items: [] }))).items;
  const cs = S.companies || [];
  if (!S.quotes?.length) await loadBase().catch(() => {});
  /* 草稿/待审批的报价也能寄样 —— 打样本来常常发生在报价定稿之前。
     所以这里不按状态过滤，只把状态标出来。 */
  const qs = S.quotes || [];
  showModal(`<div class="modal-head"><h2>新建样品</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label class="full">来源报价（可选，选了会自动带出客户与 SKU）
        <select id="sp-quote"><option value="">（不关联报价，手工填）</option>
          ${qs.map(q => `<option value="${esc(q.id)}"${prefill?.quote_id === q.id ? ' selected' : ''}>${esc(q.id)} · ${esc(q.company_name || '')} · ${STATUS[q.status]?.[0] || q.status}</option>`).join('')}
        </select></label>
      <label class="full" id="sp-line-wrap" hidden>报价里的哪一行<select id="sp-line"></select></label>
      <label class="full">品名 *<input id="sp-product" placeholder="品名，如：反光尼龙胸背"></label>
      <label>SKU<input id="sp-sku" placeholder="HARNESS-001"></label>
      <label>数量<input id="sp-qty" type="number" value="1" min="0" step="1"></label>
      <label>单位<input id="sp-unit" value="PCS"></label>
      <label>客户<select id="sp-company" data-i18n-skip="external" class="data-name"><option value="">（不关联客户）</option>${cs.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.country_code ? ' · ' + esc(c.country_code) : ''}</option>`).join('')}</select></label>
      <label>样品种类<select id="sp-kind">${SAMPLE_KIND_KEYS.map(k => `<option value="${k}">${SAMPLE_KIND_CN[k]}</option>`).join('')}</select></label>
      <label>样品费<input id="sp-fee" type="number" min="0" step="0.01" value="0" placeholder="0 = 免费打样"></label>
      <label>币种<input id="sp-cur" value="USD" maxlength="3"></label>
      <label class="full">备注<input id="sp-notes" placeholder="颜色 / 尺寸 / 客户特别要求"></label>
    </div>
    <p class="hint" style="margin:8px 0 0">寄出后回到列表点「标记已寄出」，补上快递单号和日期 —— 没有这两样不能算寄出。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-save">创建</button></div>`);
  const qEl = $('#sp-quote');
  if (qEl) qEl.addEventListener('change', () => sampleFillFromQuote(qEl.value, prefill?.line_no));
  if (prefill?.quote_id) await sampleFillFromQuote(prefill.quote_id, prefill.line_no);
}

/* 选了报价之后：拉明细行，铺一个「哪一行」下拉，然后把客户 + 品名 + SKU 填进去。
   客户用报价上的 company_id（就是 petin_core.companies.id，和样品表的 company_id 同源），
   不去猜名字匹配。 */
async function sampleFillFromQuote(quoteId, lineNo = null) {
  const wrap = $('#sp-line-wrap'), lineEl = $('#sp-line');
  if (!quoteId) { if (wrap) wrap.hidden = true; return; }
  let q = null;
  try { q = await api(`/api/quotes/${encodeURIComponent(quoteId)}`); }
  catch (e) { toast(`取报价明细失败：${e.message}`, true); return; }
  const quote = q?.quote || q || {};
  const lines = q?.lines || [];
  if (wrap && lineEl) {
    if (lines.length) {
      wrap.hidden = false;
      lineEl.innerHTML = lines.map((l, i) => `<option class="data-name" data-i18n-skip="external" value="${i}">${esc(l.sku || '')} · ${esc(l.product || '')} · ${Number(l.qty || 0).toLocaleString('en-US')}</option>`).join('');
      const pick = Number.isInteger(lineNo) && lineNo >= 0 && lineNo < lines.length ? lineNo : 0;
      lineEl.value = String(pick);
      lineEl.onchange = () => sampleFillLine(lines[Number(lineEl.value) || 0]);
      sampleFillLine(lines[pick]);
    } else {
      wrap.hidden = true;
    }
  }
  /* 客户：优先按 id 命中下拉里的选项；命中不了（客户不在前 100 条里）就保留手选。 */
  const cEl = $('#sp-company');
  if (cEl && quote.company_id) {
    const hit = [...cEl.options].some(o => o.value === quote.company_id);
    if (hit) cEl.value = quote.company_id;
    else {
      const o = document.createElement('option');
      o.value = quote.company_id; o.textContent = `${quote.company_name || quote.company_id}（来自报价）`;
      cEl.appendChild(o); cEl.value = quote.company_id;
    }
  }
}

/* 把某一行的 SKU / 品名 / 数量填进表单。数量给 1 而不是行数量：
   寄样是"给客户看"，不是发货，默认整单数量会闹笑话。 */
function sampleFillLine(line) {
  if (!line) return;
  const p = $('#sp-product'), s = $('#sp-sku'), u = $('#sp-unit');
  /* 品名直接覆盖，不判断「用户是不是手改过」——这里是选行触发的主动动作，
     要看到的是这一行的真名；填错了再改回去就是。 */
  if (p) p.value = String(line.product || '');
  if (s) s.value = String(line.sku || '');
  if (u && line.unit) u.value = String(line.unit);
}

async function saveSampleNew() {
  const product = ($('#sp-product')?.value || '').trim();
  if (!product) return toast('品名必填', true);
  try {
    await api('/api/samples', {
      method: 'POST',
      body: JSON.stringify({
        product,
        sku: ($('#sp-sku')?.value || '').trim(),
        qty: Number($('#sp-qty')?.value || 0),
        unit: ($('#sp-unit')?.value || 'PCS').trim(),
        company_id: $('#sp-company')?.value || null,
        quote_id: $('#sp-quote')?.value || null,
        notes: ($('#sp-notes')?.value || '').trim(),
        kind: $('#sp-kind')?.value || 'initial',
        fee: Number($('#sp-fee')?.value || 0),
        fee_currency: ($('#sp-cur')?.value || 'USD').trim().toUpperCase(),
      }),
    });
    closeModal();
    toast('样品已创建');
    await showSamples();
  } catch (e) { toast(e.message, true); }
}

/* 状态推进分三种弹窗而不是一个"改状态"下拉：每一步要填的东西不一样，
   把寄出日期和反馈混在一个表单里，用户会以为都是可选项。 */
function sampleAdvance(id, next) {
  const x = (S.samples || []).find(s => s.id === id) || {};
  if (next === 'sent') {
    showModal(`<div class="modal-head"><h2>标记已寄出 · ${esc(x.product || '')}</h2><button class="close" data-action="close-modal">×</button></div>
      <div class="modal-body"><div class="form-grid">
        <label>快递 / 货代 *<input id="sp-courier" placeholder="DHL / FedEx / 顺丰" value="${esc(x.courier || '')}"></label>
        <label>运单号 *<input id="sp-tracking" placeholder="1234567890" value="${esc(x.tracking_no || '')}"></label>
        <label>寄出日期 *<input id="sp-sent" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>
      </div></div>
      <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-advance-save" data-id="${esc(id)}" data-next="sent">确认已寄出</button></div>`);
    return;
  }
  if (next === 'feedback') {
    showModal(`<div class="modal-head"><h2>记录客户反馈 · ${esc(x.product || '')}</h2><button class="close" data-action="close-modal">×</button></div>
      <div class="modal-body"><div class="form-grid">
        <label class="full">客户怎么说 *<textarea id="sp-feedback" rows="4" placeholder="质量认可 / 要求改颜色 / 嫌贵 / 要报价">${esc(x.feedback || '')}</textarea></label>
        <label class="full">运单号（可补）<input id="sp-tracking" value="${esc(x.tracking_no || '')}"></label>
      </div></div>
      <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-advance-save" data-id="${esc(id)}" data-next="feedback">保存反馈</button></div>`);
    return;
  }
  if (next === 'closed') samplePatch(id, { status: 'closed' }, '样品已关闭');
}

async function saveSampleAdvance(id, next) {
  if (next === 'sent') {
    const courier = ($('#sp-courier')?.value || '').trim();
    const tracking = ($('#sp-tracking')?.value || '').trim();
    const sentAt = $('#sp-sent')?.value || '';
    /* 「已寄出」三个要素缺一个就不是事实，前端先挡一道，别让库里出现半条记录 */
    if (!courier) return toast('快递公司必填', true);
    if (!tracking) return toast('运单号必填', true);
    if (!sentAt) return toast('寄出日期必填', true);
    return samplePatch(id, { status: 'sent', courier, tracking_no: tracking, sent_at: sentAt }, '已标记寄出');
  }
  if (next === 'feedback') {
    const feedback = ($('#sp-feedback')?.value || '').trim();
    if (!feedback) return toast('反馈内容必填', true);
    const tracking = ($('#sp-tracking')?.value || '').trim();
    return samplePatch(id, { status: 'feedback', feedback, ...(tracking ? { tracking_no: tracking } : {}) }, '反馈已记录');
  }
}

async function samplePatch(id, payload, okMsg) {
  try {
    await api(`/api/samples/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    closeModal();
    toast(okMsg);
    await showSamples();
  } catch (e) { toast(e.message, true); }
}

/* ── 样品详情 ────────────────────────────────────────────────────────────
 * 列表只放得下结论（哪一版、寄了没、钱齐没）。翻版本链、登记样品费、挂检测报告
 * 都收到这一个弹窗里，否则列表会被追着越加越宽。
 */
async function openSampleDetail(id) {
  const d = await api(`/api/samples/${encodeURIComponent(id)}`);
  const x = d.sample || {};
  const cur = String(x.fee_currency || 'USD').trim() || 'USD';
  const recs = d.receipts || [];
  const reports = d.reports || [];
  const paid = Number(x.paid_amount || 0);
  const fee = Number(x.fee || 0);
  const bal = Math.max(fee - paid, 0);
  showModal(`<div class="modal-head"><h2>样品详情 · ${esc(x.product || '')} <span class="pill ${SAMPLE_KIND_TONE[x.kind] || ''}">${esc(SAMPLE_KIND_CN[x.kind] || x.kind || '初样')} V${Number(x.version || 1)}</span></h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="smp-actions">
        <button class="btn small" data-action="sample-pdf" data-id="${esc(x.id)}">打印样品单</button>
        <button class="btn small" data-action="sample-revise" data-id="${esc(x.id)}">改一版</button>
        <button class="btn small" data-action="sample-approve" data-id="${esc(x.id)}"${x.sent_at ? '' : ' title="还没寄出，客户不可能确认过"'}>客户确认</button>
        <button class="btn small" data-action="sample-fee" data-id="${esc(x.id)}">登记样品费</button>
        <button class="btn small" data-action="sample-test" data-id="${esc(x.id)}">挂检测报告</button>
      </div>

      <div class="form-grid" style="margin-top:10px">
        <label>状态<b>${esc(SAMPLE_LABEL[x.status] || x.status)}</b></label>
        <label>客户<b>${esc(x.company_name || '—')}</b></label>
        <label>寄出<b>${x.sent_at ? esc(dateOnly(x.sent_at)) : '未寄出'}</b></label>
        <label>快递<b>${x.tracking_no ? `${esc(x.courier || '')} ${esc(x.tracking_no)}` : '—'}</b></label>
        <label>客户确认<b>${x.approved_at ? esc(dateOnly(x.approved_at)) : '未确认'}</b></label>
        <label>样品费<b>${fee ? `${esc(moneyIn(fee, cur))} · 已收 ${esc(moneyIn(paid, cur))} · 欠 ${esc(moneyIn(bal, cur))}` : '免费'}</b></label>
      </div>

      <div class="sec-title">版本链</div>
      ${sampleChainHtml(d.chain, x.id)}

      <div class="sec-title">收款（样品费）</div>
      ${recs.length ? `<table class="table"><thead><tr><th>到账日</th><th>方式</th><th class="num">金额</th><th>参考号</th></tr></thead><tbody>
        ${recs.map(r => `<tr><td>${esc(dateOnly(r.received_at))}</td><td>${esc(r.method || '')}</td>
          <td class="num mono">${esc(moneyIn(r.amount, r.currency || cur))}</td><td class="mono">${esc(r.reference || '—')}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">还没有登记样品费收款。样品费不进订单应收，单独记在这一份样品上。</p>'}

      <div class="sec-title">检测报告</div>
      ${reports.length ? `<table class="table"><thead><tr><th>报告号</th><th>实验室</th><th>标准</th><th>签发</th><th>结果</th></tr></thead><tbody>
        ${reports.map(r => `<tr><td class="mono">${esc(r.report_no)}</td><td>${esc(r.lab || '—')}</td><td>${esc(r.standard || '—')}</td>
          <td>${r.issue_date ? esc(dateOnly(r.issue_date)) : '—'}</td>
          <td><span class="pill ${r.result === 'pass' ? 'green' : r.result === 'fail' ? 'red' : ''}">${esc(r.result || '')}</span></td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">没有挂报告。产前样送检后在这里挂一份，客户问「哪天送检的」可以直接翻。</p>'}

      ${x.notes ? `<div class="sec-title">备注</div><p class="hint">${esc(x.notes)}</p>` : ''}
    </div>
    <div class="modal-foot"><button class="btn primary" data-action="close-modal">关闭</button></div>`);
}

/* 改一版：版次由后端 +1，人不填。前端只问"这一版改了什么、多少钱"，
   因为"两个 v2"这种事故只要允许手填版次就会发生。 */
function sampleReviseModal(id) {
  const x = (S.samples || []).find(s => s.id === id) || {};
  const cur = String(x.fee_currency || 'USD').trim() || 'USD';
  showModal(`<div class="modal-head"><h2>改一版 · 现在是 V${Number(x.version || 1)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label class="full">这一版改了什么 *<input id="sr-notes" placeholder="袖口放松 5mm / 换 900D 面料 / 颜色改炭灰"></label>
      <label class="full">品名<input id="sr-product" value="${esc(x.product || '')}"></label>
      <label>数量<input id="sr-qty" type="number" min="0" step="1" value="${Number(x.qty || 1)}"></label>
      <label>样品费<input id="sr-fee" type="number" min="0" step="0.01" value="${Number(x.fee || 0)}"></label>
      <label>币种<input id="sr-cur" value="${esc(cur)}" maxlength="3"></label>
    </div>
    <p class="hint" style="margin:8px 0 0">新一版是新建一条记录，旧版留着 —— 客户当初看的是哪一版，得能翻回去。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-revise-save" data-id="${esc(id)}">生成新一版</button></div>`);
}

async function saveSampleRevise(id) {
  const notes = ($('#sr-notes')?.value || '').trim();
  if (!notes) return toast('写一句这一版改了什么', true);
  try {
    await api(`/api/samples/${encodeURIComponent(id)}/revise`, {
      method: 'POST',
      body: JSON.stringify({
        notes,
        product: ($('#sr-product')?.value || '').trim() || undefined,
        qty: Number($('#sr-qty')?.value || 0) || undefined,
        fee: Number($('#sr-fee')?.value || 0),
      }),
    });
    toast('已生成新一版');
    await openSampleDetail(id).catch(() => {});
    await showSamples();
  } catch (e) { toast(e.message, true); }
}

/* 客户确认。为什么不给"直接点确认"：确认日期是证据（客户的邮件哪天到的），
   所以日期可以回填，但不允许晚于今天 —— 后端也会挡，这里只是先挡一道少一次往返。 */
function sampleApproveModal(id) {
  const x = (S.samples || []).find(s => s.id === id) || {};
  const today = new Date().toISOString().slice(0, 10);
  showModal(`<div class="modal-head"><h2>客户确认这一版 · V${Number(x.version || 1)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label>确认日期 *<input id="sa-at" type="date" value="${x.sent_at ? esc(dateOnly(x.sent_at)) : today}" max="${today}"></label>
      <label class="full">客户原话（可留空）<textarea id="sa-fb" rows="3" placeholder="OK to proceed / 颜色再深一点"></textarea></label>
    </div>
    <p class="hint" style="margin:8px 0 0">没有寄出记录就确认不了 —— 客户不可能确认一份没收到的东西。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-approve-save" data-id="${esc(id)}">记录确认</button></div>`);
}

async function saveSampleApprove(id) {
  const at = $('#sa-at')?.value || '';
  if (!at) return toast('确认日期必填', true);
  try {
    await api(`/api/samples/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ approved_at: at, feedback: ($('#sa-fb')?.value || '').trim() }),
    });
    toast('已记录客户确认');
    await showSamples();
    await openSampleDetail(id).catch(() => {});
  } catch (e) { toast(e.message, true); }
}

/* 样品费收款。挂 sample_id，与订单/报价互斥 —— 混记会让两边应收都对不上。
   默认填"还欠多少"，因为绝大多数情况就是收齐那一笔。 */
function sampleFeeModal(id) {
  const x = (S.samples || []).find(s => s.id === id) || {};
  const cur = String(x.fee_currency || 'USD').trim() || 'USD';
  const bal = Math.max(Number(x.fee || 0) - Number(x.paid_amount || 0), 0);
  const today = new Date().toISOString().slice(0, 10);
  if (!Number(x.fee || 0)) {
    return toast('这份样品没登记样品费（免费打样），先改样品费再登记收款', true);
  }
  showModal(`<div class="modal-head"><h2>登记样品费 · ${esc(x.product || '')}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label>金额 *<input id="sf-amount" type="number" min="0" step="0.01" value="${bal ? bal : ''}" placeholder="${bal}"></label>
      <label>币种<input id="sf-cur" value="${esc(cur)}" maxlength="3"></label>
      <label>到账方式<select id="sf-method">
        <option value="tt">电汇 T/T</option><option value="paypal">PayPal</option>
        <option value="alipay">支付宝</option><option value="wechat">微信</option><option value="cash">现金</option><option value="other">其他</option>
      </select></label>
      <label>到账日<input id="sf-at" type="date" value="${today}" max="${today}"></label>
      <label class="full">参考号<input id="sf-ref" placeholder="银行水单号 / PayPal 交易号"></label>
    </div>
    <p class="hint" style="margin:8px 0 0">应收 ${esc(moneyIn(Number(x.fee || 0), cur))}，已收 ${esc(moneyIn(Number(x.paid_amount || 0), cur))}。多收会被拦下 —— 溢收要么退款要么抵大货，不能算成"这份样品收了这么多"。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-fee-save" data-id="${esc(id)}">登记</button></div>`);
}

async function saveSampleFee(id) {
  const amount = Number($('#sf-amount')?.value || 0);
  if (!(amount > 0)) return toast('金额必须大于 0', true);
  const cur = ($('#sf-cur')?.value || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) return toast('币种必须是 3 位大写代码', true);
  try {
    await api('/api/receipts', {
      method: 'POST',
      body: JSON.stringify({
        sample_id: id, amount, currency: cur,
        method: ($('#sf-method')?.value || 'tt'),
        received_at: $('#sf-at')?.value || '',
        reference: ($('#sf-ref')?.value || '').trim(),
      }),
    });
    toast('样品费已登记');
    await showSamples();
    await openSampleDetail(id).catch(() => {});
  } catch (e) { toast(e.message, true); }
}

/* 挂检测报告。报告必须挂到合规商品库里的 SKU 上 —— 后端按样品 SKU 去
   compliance_products 找 product_id，找不到就不让挂（报告不能凭空造）。 */
function sampleTestModal(id) {
  const x = (S.samples || []).find(s => s.id === id) || {};
  showModal(`<div class="modal-head"><h2>挂检测报告 · ${esc(x.sku || '—')}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label>报告编号 *<input id="st-no" placeholder="SH-2026-0912"></label>
      <label>实验室<input id="st-lab" placeholder="SGS / Intertek / BV"></label>
      <label class="full">标准<input id="st-std" placeholder="EN 71-3 / ASTM F963"></label>
      <label>签发日<input id="st-issue" type="date"></label>
      <label>有效期至<input id="st-exp" type="date"></label>
      <label>结果<select id="st-result"><option value="pass">合格 pass</option><option value="fail">不合格 fail</option><option value="pending">检测中 pending</option></select></label>
    </div>
    <p class="hint" style="margin:8px 0 0">挂在 SKU「${esc(x.sku || '空')}」上。这个 SKU 必须已经在合规商品库里，否则报告没有可挂的商品。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="sample-test-save" data-id="${esc(id)}">挂上</button></div>`);
}

async function saveSampleTest(id) {
  const no = ($('#st-no')?.value || '').trim();
  if (!no) return toast('报告编号必填', true);
  try {
    await api(`/api/samples/${encodeURIComponent(id)}/test-report`, {
      method: 'POST',
      body: JSON.stringify({
        report_no: no,
        lab: ($('#st-lab')?.value || '').trim(),
        standard: ($('#st-std')?.value || '').trim(),
        issue_date: $('#st-issue')?.value || null,
        expiry_date: $('#st-exp')?.value || null,
        result: $('#st-result')?.value || 'pass',
      }),
    });
    toast('报告已挂到这份样品');
    await showSamples();
    await openSampleDetail(id).catch(() => {});
  } catch (e) { toast(e.message, true); }
}

/* 打印样品单：纸面是给客户的凭据，金额与报告号一律后端回库取，前端只传 id。 */
async function previewSamplePdf(id) {
  try {
    const r = await api(`/api/samples/${encodeURIComponent(id)}/pdf`, { method: 'POST', body: '{}' });
    showPdfModal('样品单', r.filename, r.pdf_base64);
  } catch (e) { toast(e.message, true); }
}

/* ── 2. 合同 / 3. 发票 ────────────────────────────────────────────────────
 * 这两类不建新表：单据本来就落在 quote_documents（doc_type 区分）。视图只做
 * 「按类型捞出来 + 配上客户名与金额 + 能预览」，因为问的是两个问题：
 * 合同签了没、发票开没开。
 */
const DOC_LABEL = {
  CONTRACT: '合同', PO: '采购单 PO', PI: '形式发票 PI', CI: '商业发票 CI',
  PL: '装箱单', LOADING_LIST: '装柜单', OUTBOUND: '出仓单', BOOKING: '托书', CUSTOMS: '报关单',
};
const DOC_TONE = { draft: '', sent: 'blue', signed: 'green', confirmed: 'green', approved: 'green', cancelled: 'red', void: 'red' };
/* 状态是英文枚举，直接吐给用户就成了 "draft" —— 界面上必须是中文。
   表里没登记的状态原样显示，不吞掉（未来新增状态要能看见）。 */
const DOC_STATUS_CN = {
  draft: '草稿', sent: '已发送', signed: '已签署', confirmed: '已确认',
  approved: '已批准', cancelled: '已作废', void: '已作废', closed: '已关闭',
};
const docStatusCn = s => DOC_STATUS_CN[String(s || 'draft').toLowerCase()] || String(s || 'draft');

const showContracts = () => showBizDocs('contract');
const showInvoices = () => showBizDocs('invoice');

async function showBizDocs(kind) {
  const isContract = kind === 'contract';
  S.bizDocKind = kind;
  setView(isContract ? 'contracts' : 'invoices', isContract ? '合同' : '发票');
  const d = await api('/api/biz-documents?type=' + encodeURIComponent(kind));
  const items = S.bizDocs = d.items || [];

  /* 金额按币种分列，绝不折算求和 —— 一张 USD 一张 EUR 加在一起是假数。 */
  const byCur = {};
  items.forEach(x => {
    const c = String(x.currency || 'USD').trim() || 'USD';
    byCur[c] = (byCur[c] || 0) + Number(x.total || 0);
  });
  const sumHtml = Object.entries(byCur).map(([c, v]) => moneyIn(v, c)).join(' + ') || '0';
  const draft = items.filter(x => !x.status || x.status === 'draft').length;
  const settled = items.filter(x => ['signed', 'confirmed', 'approved'].includes(x.status)).length;
  /* 空台账时告诉人「能开单的报价有几张」—— 空列表最气人的地方是不知道该干什么。
     两个坑都在这段里踩过：
      ① S.quotes 只在 loadBase 之后才有值，而首屏进的是「今天」，没走 loadBase；
      ② S.quotes 初始化就是 []，用 `if (!S.quotes)` 判"没加载"永远为假（空数组是
         truthy），于是补拉根本不执行，界面上稳稳地写出一句假的"没有可开单的报价"。
     所以判的是长度，不是真值。取不到就标 null，让人知道这是"不知道"不是"没有"。 */
  let usableQuotes = null;
  if (!items.length) {
    if (!S.quotes?.length) {
      const fresh = await api('/api/quotes').then(r => r.items || []).catch(() => null);
      if (fresh) S.quotes = fresh;
    }
    if (S.quotes?.length) {
      usableQuotes = S.quotes
        .filter(q => ['approved', 'sent', 'feedback', 'po_confirmed', 'accepted'].includes(q.status)).length;
    }
  }

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>${isContract ? '合同' : '发票'}</h1>
        <p>${isContract
          ? '合同 = 对客户承诺了什么（数量、单价、交期、赔付）。这里的每一份都从一张报价单派生，单号、金额、客户直接取报价，不重复录。'
          : '发票 = 该收多少钱。PI 形式发票用于收定金，CI 商业发票用于清关与收尾款；金额取报价单，币种跟着报价单走。'}</p></div>
      <div class="actions"><button class="btn" data-action="bizdoc-refresh" data-kind="${kind}">刷新</button><button class="btn primary" data-action="bizdoc-new" data-kind="${kind}">+ 从报价生成</button></div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>${isContract ? '合同 / PO' : '发票'}份数</span><b>${items.length}</b><small>含 ${esc((d.types || []).map(t => DOC_LABEL[t] || t).join(' / ')) || '—'}</small></div>
      <div class="kpi"><span>草稿</span><b>${draft}</b><small>还没发出去</small></div>
      <div class="kpi"><span>已生效</span><b>${settled}</b><small>已签 / 已确认</small></div>
      <div class="kpi"><span>金额合计</span><b style="font-size:19px">${sumHtml}</b><small>按币种分列，不折算</small></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>${isContract ? '合同台账' : '发票台账'}</h2><span class="hint">${items.length} 份 · 按创建时间倒序${Number(d.voided || 0) ? ` · 另有 <b>${Number(d.voided)}</b> 份已作废未计入（在各自报价详情里能查到原因）` : ''}</span></div>
      ${items.length ? `<table class="table"><thead><tr><th>单号</th><th>类型</th><th>客户</th><th class="num">金额</th><th>状态</th><th>创建</th><th>来源报价</th><th></th></tr></thead><tbody>
        ${items.map(x => `<tr>
          <td class="mono">${esc(x.doc_no)}</td>
          <td><span class="pill">${esc(DOC_LABEL[String(x.doc_type).toUpperCase()] || x.doc_type)}</span></td>
          <td>${esc(x.company_name || '—')}</td>
          <td class="num">${x.total ? moneyIn(x.total, String(x.currency || 'USD').trim()) : '<span class="hint">—</span>'}</td>
          <td><span class="pill ${DOC_TONE[String(x.status || 'draft').toLowerCase()] || ''}">${esc(docStatusCn(x.status))}</span></td>
          <td class="hint">${esc(dateOnly(x.created_at))}</td>
          <td class="mono hint">${esc(x.quote_id || '—')}</td>
          <td><button class="btn small" data-action="bizdoc-pdf" data-id="${esc(x.id)}" data-title="${esc(DOC_LABEL[String(x.doc_type).toUpperCase()] || x.doc_type)} ${esc(x.doc_no)}">预览</button>
              <button class="btn small" data-action="bizdoc-pdf" data-id="${esc(x.id)}" data-download="1" data-title="${esc(x.doc_no)}">下载</button></td>
        </tr>`).join('')}
      </tbody></table>`
      : `<div class="empty"><b>还没有${isContract ? '合同' : '发票'}</b>
          <div style="margin:6px 0 10px">这不是读取失败 —— 台账里确实一份都没有。
          ${isContract
            ? '从一张已批准的报价点「从报价生成」→ 选 SALES CONTRACT，客户、金额、币种自动带入，单号由系统发。'
            : '从一张已批准的报价点「从报价生成」→ 选 PI（收定金）或 CI（清关/尾款）。'}</div>
          <div class="hint" style="margin-bottom:10px">${usableQuotes === null
            ? '能开单的报价数量这会儿取不到（报价接口没响应），不影响你在报价中心直接开单。'
            : usableQuotes
              ? `现在有 ${usableQuotes} 张报价可以直接开单。`
              : '现在没有可开单的报价 —— 先把一张报价审批通过，或者把状态推到「已发送」。'}</div>
          <div class="hint">只想先看版面？去报价中心打开任意一张报价，点「预览 / 下载 PDF」——
            那里用的就是同一套版式，不会往台账里写任何东西。</div>
        </div>`}
    </div>
  </div>`;
}

/* 单号预览：打开弹窗就显示「这次会拿到什么号」。
   号的分配在服务端事务里做（063），这里只是预览，不占号 ——
   两个人同时开弹窗会看到同一个预览值，最终以保存返回的为准。
   要填客户指定的 PO 号时勾「手工指定」，输入框才可编辑。 */
async function paintDocNoPreview(docType, manual) {
  const el = $('#bd-no');
  if (!el) return;
  if (manual) {
    el.removeAttribute('readonly');
    el.value = '';
    el.placeholder = '客户指定的号，如 PO-88321';
    el.focus();
    return;
  }
  el.setAttribute('readonly', 'readonly');
  el.placeholder = '正在取号…';
  try {
    const r = await api(`/api/doc-no/next?doc_type=${encodeURIComponent(docType)}`);
    if ($('#bd-no') === el) el.value = r.next;
  } catch {
    if ($('#bd-no') === el) { el.value = ''; el.placeholder = '取号失败，保存时由系统分配'; }
  }
}

async function bizDocNewModal(kind) {
  const isContract = kind === 'contract';
  if (!S.quotes?.length) await loadBase();
  /* 只列能开单的报价：草稿和待审批的还没定价格，开出去就是错数。 */
  const usable = (S.quotes || []).filter(q => ['approved', 'sent', 'feedback', 'po_confirmed', 'accepted'].includes(q.status));
  if (!usable.length) return toast('没有已批准的报价可开单，先去报价中心审批一张', true);
  const types = isContract ? [['CONTRACT', 'SALES CONTRACT 销售合同'], ['PO', 'PO 采购订单（客户下的单）']]
                           : [['PI', 'PI 形式发票（收定金）'], ['CI', 'CI 商业发票（清关 / 尾款）']];
  showModal(`<div class="modal-head"><h2>生成${isContract ? '合同' : '发票'}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label class="full">来源报价<select id="bd-quote">${usable.map(q => `<option value="${esc(q.id)}">${esc(q.id)} · ${esc(q.company_name)} · ${moneyIn(q.total, q.currency)}</option>`).join('')}</select></label>
      <label>单据类型<select id="bd-type">${types.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>单号<input id="bd-no" readonly value="" placeholder="正在取号…"></label>
      <label class="full" style="flex-direction:row;align-items:center;gap:8px">
        <input type="checkbox" id="bd-no-manual" style="width:auto"><span>手工指定单号（客户给了 PO 号才勾）</span>
      </label>
    </div>
    <p class="hint" style="margin:8px 0 0">单号由系统按「前缀-日期-当天流水」自动发放，同一天连开几张也不会撞号。
    金额与币种取报价单，开单后可在报价详情里下载或预览 PDF。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="bizdoc-new-save">生成</button></div>`);
  const typeEl = $('#bd-type'), manualEl = $('#bd-no-manual');
  if (typeEl) typeEl.addEventListener('change', () => paintDocNoPreview(typeEl.value, manualEl?.checked));
  if (manualEl) manualEl.addEventListener('change', () => paintDocNoPreview(typeEl?.value || 'PI', manualEl.checked));
  await paintDocNoPreview(typeEl?.value || 'PI', false);
}

async function saveBizDocNew() {
  const quoteId = $('#bd-quote')?.value || '';
  if (!quoteId) return toast('先选一张报价', true);
  const docType = $('#bd-type')?.value || 'PI';
  const manual = !!$('#bd-no-manual')?.checked;
  const docNo = manual ? ($('#bd-no')?.value || '').trim() : '';
  if (manual && !docNo) return toast('勾了手工指定却没填单号', true);
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(quoteId)}/documents`, {
      method: 'POST',
      body: JSON.stringify({ doc_type: docType, doc_no: docNo || undefined, data: {} }),
    });
    closeModal();
    toast(`已生成 ${r.doc_no || docNo || docType}`);
    await loadBase();
    await showBizDocs(S.bizDocKind);
  } catch (e) { toast(e.message, true); }
}

/* ── 4. 付款 ───────────────────────────────────────────────────────────────
 * 收款流水（已发生）+ 应收未收（还没发生）。两个表分开列，因为它们回答的
 * 是两个问题：「钱到哪了」和「还差多少」。合在一张表里会让人把计划当成事实。
 */
async function showPayments() {
  setView('payments', '付款');
  const [rc, ar] = await Promise.all([
    api('/api/receipts'),
    api('/api/reports/ar?all=1').catch(() => ({ items: [] })),
  ]);
  const receipts = rc.items || [];
  const outstanding = (ar.items || []).filter(x => x.balance > 0);
  S.payments = { receipts, outstanding };

  const month = new Date().toISOString().slice(0, 7);
  /* 空集返回 '0' 而不是 '—'：
     「—」读起来像"算不出来/坏了"，而 0 笔流水加起来确实是 0，这是事实。
     但不带币种符号 —— 没有流水就没有币种可归，硬套一个 $ 会让 0 也变成假数。 */
  const sumOf = (rows, key) => {
    if (!rows.length) return '0';
    const m = {};
    rows.forEach(x => {
      const c = String(x.currency || 'USD').trim() || 'USD';
      m[c] = (m[c] || 0) + Number(x[key] || 0);
    });
    return Object.entries(m).map(([c, v]) => moneyIn(v, c)).join(' + ') || '0';
  };
  const monthReceipts = receipts.filter(x => String(x.receivedAt || '').slice(0, 7) === month);
  const overdue = outstanding.filter(x => x.overdueDays > 0);

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>付款</h1><p>左边只记真实到账，右边只列还没收到的。金额按币种分列不折算 —— 一笔 USD 与一笔 EUR 相加出来的是假数。</p></div>
      <div class="actions"><button class="btn" data-action="pay-refresh">刷新</button><button class="btn${S.payShowAll ? '' : ' primary'}" data-action="pay-toggle">${S.payShowAll ? '只看未收' : '显示已清订单'}</button></div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>累计已收</span><b style="font-size:19px">${sumOf(receipts, 'amount')}</b><small>${receipts.length ? `${receipts.length} 笔流水` : '还没有登记过回款'}</small></div>
      <div class="kpi"><span>本月到账</span><b style="font-size:19px">${sumOf(monthReceipts, 'amount')}</b><small>${esc(month)} · ${monthReceipts.length} 笔</small></div>
      <div class="kpi"><span>未收余额</span><b style="font-size:19px">${sumOf(outstanding, 'balance')}</b><small>${outstanding.length} 张未清</small></div>
      <div class="kpi"><span>逾期</span><b${overdue.length ? ' style="color:var(--red)"' : ''}>${overdue.length}</b><small>超过账期的订单</small></div>
    </div>
    ${!receipts.length && outstanding.length ? `<div class="warnbar">⚠ 有 ${outstanding.length} 张订单还挂着未收余额，但回款流水一笔都没有。
      两种情况都长得一样：钱到了没登记，或者钱还没到。看到这条先查银行流水，不要在系统里猜。
      确认到账后在下面「收款流水」里补记，累计已收与账龄才会跟着动。</div>` : ''}

    <div class="card">
      <div class="card-head"><h2>收款流水</h2><span class="hint">按到账日倒序 · 只能记已发生的到账，到账日不能晚于今天</span></div>
      ${receipts.length ? `<table class="table"><thead><tr><th>到账日</th><th>订单</th><th class="num">金额</th><th>方式</th><th>水单号</th><th>登记人</th><th>备注</th></tr></thead><tbody>
        ${receipts.map(r => `<tr>
          <td>${esc(dateOnly(r.receivedAt))}</td>
          <td class="mono">${esc(r.poNo || r.orderId || '—')}</td>
          <td class="num"><b>${moneyIn(r.amount, String(r.currency || 'USD').trim())}</b></td>
          <td>${esc(PAY_METHOD_CN[r.method] || r.method || '—')}</td>
          <td class="mono hint">${esc(r.reference || '—')}</td>
          <td class="hint">${esc(r.createdBy || '—')}</td>
          <td class="hint">${esc(r.note || '')}</td>
        </tr>`).join('')}
      </tbody></table>` : `<div class="empty"><b>还没有收款记录</b>这不是读取失败 —— 库里确实一笔回款都没登记过。收到钱后在这里记一笔：选订单、填金额与到账日；累计已收、未收余额、账龄都会跟着变。</div>`}
      <div style="padding:12px 14px;border-top:1px solid var(--line)">
        <div class="form-grid">
          <label class="full">订单<select id="rc-order">
            <option value="">选择有未收余额的订单</option>
            ${outstanding.map(x => `<option value="${esc(x.orderId)}">${esc(x.poNo || x.orderId)} · ${esc(x.party)} · 未收 ${amt(x.balance, x.currency)}</option>`).join('')}
          </select></label>
          <label>金额<input id="rc-amount" type="number" step="0.01" min="0" placeholder="0.00"></label>
          <label>到账方式<select id="rc-method">
            ${Object.entries(PAY_METHOD_CN).map(([k, v]) => `<option value="${k}"${k === 'tt' ? ' selected' : ''}>${v}</option>`).join('')}
          </select></label>
          <label>到账日<input id="rc-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>
          <label>水单号<input id="rc-ref" placeholder="TT-2610-xxxxx"></label>
        </div>
        <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="receipt-save">登记这笔回款</button></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>应收未收</h2><span class="hint">${outstanding.length} 张${overdue.length ? ` · 其中逾期 ${overdue.length} 张` : ''}</span></div>
      ${outstanding.length ? `<table class="table"><thead><tr><th>订单</th><th>客户</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th>到期日</th><th>逾期</th><th></th></tr></thead><tbody>
        ${outstanding.map(x => `<tr>
          <td class="mono">${esc(x.poNo || x.orderId)}</td>
          <td>${esc(x.party)}${x.country ? ` <span class="hint">${esc(x.country)}</span>` : ''}</td>
          <td class="num">${amt(x.receivable, x.currency)}</td>
          <td class="num">${x.paid ? amt(x.paid, x.currency) : '—'}</td>
          <td class="num"><b>${amt(x.balance, x.currency)}</b></td>
          <td>${esc(dateOnly(x.dueDate))}</td>
          <td>${x.overdueDays > 0 ? `<span class="pill red">${x.overdueDays} 天</span>` : `<span class="hint">${-x.overdueDays} 天后</span>`}</td>
          <td><button class="btn small" data-action="receipt-prefill" data-order="${esc(x.orderId)}" data-balance="${x.balance}">记回款</button></td>
        </tr>`).join('')}
      </tbody></table>` : `<div class="empty"><b>全部收讫</b>没有未清订单。</div>`}
    </div>
  </div>`;
}

/* ------------------------------------------------------------- PDF 预览 ---
 * 「各种表单都不能预览」是这轮的核心投诉：点了按钮就下载，下完打开才知道对
 * 不对，来回三次就没人愿意导了。
 *
 * 预览用的就是下载用的同一份二进制（base64 同一个来源），所以「预览看到的」
 * 与「下载到的」一定一致，不存在预览一套、导出另一套的问题。
 */
function showPdfModal(title, filename, base64) {
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    pdfRevoke();
    S.pdfUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    S.pdfName = filename || 'document.pdf';
    $('#modal').classList.add('wide');
    showModal(`<div class="modal-head"><h2>${esc(title || filename || '表单预览')}</h2><button class="close" data-action="pdf-close">×</button></div>
      <div class="modal-body" style="padding:0;background:var(--line)">
        <iframe class="pdf-frame" src="${S.pdfUrl}#view=FitH&toolbar=1" title="${esc(title || '表单预览')}"></iframe>
      </div>
      <div class="modal-foot"><span class="hint" style="margin-right:auto">${esc(S.pdfName)} · ${(bytes.length / 1024).toFixed(0)} KB</span>
        <button class="btn" data-action="pdf-close">关闭</button>
        <button class="btn primary" data-action="pdf-download">下载 PDF</button></div>`);
  } catch (e) { toast('预览失败：' + e.message, true); }
}

function pdfRevoke() {
  if (S.pdfUrl) { try { URL.revokeObjectURL(S.pdfUrl); } catch {} }
  S.pdfUrl = ''; S.pdfName = '';
}

function pdfDownload() {
  if (!S.pdfUrl) return toast('没有可下载的文件', true);
  const a = document.createElement('a');
  a.href = S.pdfUrl; a.download = S.pdfName || 'document.pdf';
  a.click();
  toast('已下载 ' + (S.pdfName || ''));
}

/* 报价单 PDF：预览为主，下载是次要动作。 */
async function previewQuotePdf() {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/pdf`, { method: 'POST', body: '{}' });
    showPdfModal(`报价单 ${S.selected}`, r.filename, r.pdf_base64);
  } catch (e) { toast(e.message, true); }
}

/* 单证 PDF（PI / CI / 合同 / 装箱单 …）。下载开关由按钮上的 data-download 决定：
   同一个接口，两种用法 —— 不想看就直连下载，不想下就先看。 */
async function previewBizDocPdf(docId, title, download) {
  try {
    const r = await api(`/api/quote-documents/${docId}/pdf`, { method: 'POST', body: '{}' });
    if (download) {
      const bin = atob(r.pdf_base64); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return toast('已下载 ' + r.filename);
    }
    showPdfModal(title, r.filename, r.pdf_base64);
  } catch (e) { toast(e.message, true); }
}

/* ------------------------------------------------------------------ 船务 ---
 * 规格 5.10。列表 + 七步状态条 + 装柜计算器 + 成本。
 *
 * 两条不在前端做：柜型容量与利用率由服务端算（/api/shipments/calc），
 * 状态闸门也在服务端（没订舱号不能算已订舱）。前端只负责把缺的东西问出来。
 */
const SHIP_LABEL = { planning: '计划', booked: '已订舱', stuffed: '已装柜', departed: '已离港', arrived: '已到港', cleared: '已清关', delivered: '已派送', cancelled: '已取消' };
const SHIP_TONE = { planning: '', booked: 'blue', stuffed: 'blue', departed: 'amber', arrived: 'amber', cleared: 'green', delivered: 'green', cancelled: 'red' };
const SHIP_FIELDS = [
  ['booking_no', '订舱号 / SO', 'text'],
  ['container_type', '柜型', 'select'],
  ['etd', 'ETD', 'date'],
  ['atd', '实际离港 ATD', 'date'],
  ['ata', '实际到港 ATA', 'date'],
  ['cleared_at', '清关完成', 'date'],
  ['delivered_at', '签收日', 'date'],
];

async function showShipments() {
  setView('shipments', '船务');
  const qs = new URLSearchParams();
  if (S.shipQ) qs.set('q', S.shipQ);
  if (S.shipStatus) qs.set('status', S.shipStatus);
  const d = await api('/api/shipments' + (qs.toString() ? '?' + qs.toString() : ''));
  S.shipments = d;
  const sm = d.summary || {};
  const navEl = $('#nav-shipments'); if (navEl) navEl.textContent = String(sm.alerts || 0);

  const row = (x) => `<tr class="clickable" data-action="ship-open" data-id="${esc(x.id)}">
    <td class="mono">${esc(x.shipment_no)}</td>
    <td>${esc(x.mode)}${x.container_type ? ' · ' + esc(x.container_type) : ''}</td>
    <td>${esc(x.pol || '—')} → ${esc(x.pod || '—')}</td>
    <td>${esc(x.etd || '—')}</td>
    <td>${esc(x.eta || '—')}</td>
    <td><span class="pill ${SHIP_TONE[x.status] || ''}">${esc(SHIP_LABEL[x.status] || x.status)}</span></td>
    <td class="num">${x.packages || 0} 箱 · ${x.cbm || 0} m³</td>
    <td class="num">${amt(x.cost_total, x.currency) || '—'}</td>
    <td>${x.alert_label ? `<span class="pill ${x.alert_level === 'high' ? 'red' : 'amber'}">${esc(x.alert_label)}</span>` : '<span class="hint">—</span>'}</td>
  </tr>`;

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>船务</h1><p>订舱 → 装柜 → 离港 → 到港 → 清关 → 派送。装柜容量按柜型标称值算，超过就当场告诉你需要几个柜；状态推进要有真实单据和日期。</p></div>
      <div class="actions"><button class="btn primary" data-action="ship-new">+ 新建船务</button></div>
    </div>

    <div class="kpis">
      <div class="kpi"><span>进行中</span><b>${sm.active ?? 0}</b><small>未派送未取消</small></div>
      <div class="kpi"><span>在途</span><b>${sm.inTransit ?? 0}</b><small>已离港未到港</small></div>
      <div class="kpi"><span>风险</span><b${sm.alertsHigh ? ' style="color:var(--red)"' : ''}>${sm.alerts ?? 0}</b><small>其中高 ${sm.alertsHigh ?? 0} 条</small></div>
      <div class="kpi"><span>运费合计</span><b style="font-size:19px">${moneyByCur(sm.cost)}</b><small>进行中，按币种</small></div>
      <div class="kpi"><span>体积</span><b>${sm.cbm ?? 0}<small style="display:inline"> m³</small></b><small>进行中合计</small></div>
    </div>

    <div class="pipe-filters">
      <input id="ship-q" placeholder="搜船务号 / 订舱号 / 船司 / 港口" value="${esc(S.shipQ || '')}">
      <button class="btn small" data-action="ship-search">查询</button>
      <button class="btn small${S.shipStatus ? ' primary' : ''}" data-action="ship-status" data-status="">全部</button>
      ${(d.stages || []).map(st => `<button class="btn small${S.shipStatus === st.key ? ' primary' : ''}" data-action="ship-status" data-status="${esc(st.key)}">${esc(st.label)} ${st.count}</button>`).join('')}
    </div>

    <div class="card">
      <div class="card-head"><h2>船务单</h2><span class="hint">${(d.items || []).length} 条 · 按 ETD 排序</span></div>
      ${(d.items || []).length ? `<table class="table">
        <thead><tr><th>船务号</th><th>方式 / 柜型</th><th>航线</th><th>ETD</th><th>ETA</th><th>状态</th><th class="num">箱数 / 体积</th><th class="num">成本</th><th>风险</th></tr></thead>
        <tbody>${d.items.map(row).join('')}</tbody></table>`
      : `<div class="empty"><b>还没有船务单</b>从一张已确认的订单开一条船务：填柜型、订舱号、ETD，再录装箱明细。</div>`}
    </div>
  </div>`;

  const q = $('#ship-q');
  if (q) q.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    S.shipQ = q.value.trim();
    showShipments().catch(err => toast(err.message, true));
  });
}

/* 装柜计算器：改数量的同时算，避免"填完才发现要两个柜"。 */
function shipLineRowHtml(l = {}, i = 0) {
  return `<tr data-line="${i}">
    <td><input class="ship-in sku" value="${esc(l.sku || '')}" placeholder="SKU"></td>
    <td><input class="ship-in num" type="number" min="0" value="${l.qty ?? ''}" placeholder="数量"></td>
    <td><input class="ship-in num" type="number" min="0" value="${l.qty_per_carton ?? ''}" placeholder="每箱"></td>
    <td><input class="ship-in num" type="number" min="0" step="0.0001" value="${l.cbm_per_carton ?? ''}" placeholder="m³/箱"></td>
    <td><input class="ship-in num" type="number" min="0" step="0.001" value="${l.gross_kg_per_carton ?? ''}" placeholder="kg/箱"></td>
    <td><button class="btn small danger" data-action="ship-line-del">删除</button></td>
  </tr>`;
}

function shipLinesHtml(lines = []) {
  const rows = (lines.length ? lines : [{}]).map((l, i) => shipLineRowHtml(l, i)).join('');
  return `<table class="table ship-lines"><thead><tr><th>SKU</th><th class="num">数量</th><th class="num">每箱数量</th><th class="num">m³ / 箱</th><th class="num">kg / 箱</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

function readShipLines(scope = document) {
  return [...scope.querySelectorAll('tr[data-line]')].map(tr => ({
    sku: tr.querySelector('.sku')?.value || '',
    qty: Number(tr.querySelectorAll('.ship-in.num')[0]?.value || 0),
    qty_per_carton: Number(tr.querySelectorAll('.ship-in.num')[1]?.value || 0),
    cbm_per_carton: Number(tr.querySelectorAll('.ship-in.num')[2]?.value || 0),
    gross_kg_per_carton: Number(tr.querySelectorAll('.ship-in.num')[3]?.value || 0),
  }));
}

function shipCalcBox(c) {
  if (!c || !c.container_type) return '<div class="ship-calc hint">选柜型后自动算箱数、体积与利用率</div>';
  if (!c.capacity_cbm) return `<div class="ship-calc"><b>${c.cartons} 箱 · ${c.cbm} m³ · ${c.gross_weight} kg</b><small>${esc(c.container_type)} 按方数计费，无固定容量</small></div>`;
  const warn = c.over_one_container ? '需 <b>' + c.containers + '</b> 个柜' : '一个柜装得下';
  return `<div class="ship-calc${c.over_one_container ? ' warn' : ''}">
    <b>${c.cartons} 箱 · ${c.cbm} m³ · ${c.gross_weight} kg</b>
    <small>${esc(c.container_type)} 标称 ${c.capacity_cbm} m³ · 利用率 ${c.utilization_pct}% · ${warn}（每柜 ${c.cbm_per_container} m³）</small>
    ${c.payload_ok === false ? '<small style="color:var(--red)">超重：超过柜型载重上限</small>' : ''}
  </div>`;
}

async function shipRecalc() {
  const box = $('#ship-calc-out');
  if (!box) return;
  const container_type = $('#sh-container')?.value || $('#sd-container')?.value || '';
  try {
    const c = await api('/api/shipments/calc', { method: 'POST', body: JSON.stringify({ container_type, lines: readShipLines($('#ship-lines-wrap') || document) }) });
    box.innerHTML = shipCalcBox(c);
    S.shipCalc = c;
  } catch (e) { box.innerHTML = `<div class="ship-calc hint">${esc(e.message)}</div>`; }
}

function shipNewModal() {
  showModal(`<div class="modal-head"><h2>新建船务</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>方式</label><select id="sh-mode"><option value="sea">海运</option><option value="air">空运</option><option value="rail">铁路</option><option value="express">快递</option><option value="land">陆运</option></select></div>
        <div class="field"><label>柜型</label><select id="sh-container"><option value="">未定</option><option>20GP</option><option>40GP</option><option>40HQ</option><option>45HQ</option><option>LCL</option><option>AIR</option></select></div>
        <div class="field"><label>订舱号 / SO</label><input id="sh-booking" placeholder="SO-..."></div>
      </div>
      <div class="form-row">
        <div class="field"><label>船司</label><input id="sh-carrier" placeholder="Maersk / COSCO"></div>
        <div class="field"><label>货代</label><input id="sh-forwarder"></div>
        <div class="field"><label>币种</label><select id="sh-currency">${ccyOptions('USD')}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>起运港</label><input id="sh-pol" placeholder="Ningbo"></div>
        <div class="field"><label>目的港</label><input id="sh-pod" placeholder="Hamburg"></div>
        <div class="field"><label>ETD</label><input id="sh-etd" type="date"></div>
        <div class="field"><label>ETA</label><input id="sh-eta" type="date"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>海运费</label><input id="sh-freight" type="number" min="0" step="0.01" value="0"></div>
        <div class="field"><label>附加费</label><input id="sh-surcharges" type="number" min="0" step="0.01" value="0"></div>
        <div class="field"><label>保险</label><input id="sh-insurance" type="number" min="0" step="0.01" value="0"></div>
        <div class="field"><label>目的港费用</label><input id="sh-dest" type="number" min="0" step="0.01" value="0"></div>
      </div>
      <div class="card" style="box-shadow:none;margin-top:6px">
        <div class="card-head"><h2>装箱明细</h2><span class="hint">箱规来自工厂装箱单；数量 ÷ 每箱数量 = 箱数</span></div>
        <div id="ship-lines-wrap">${shipLinesHtml([])}</div>
        <div class="actions" style="padding:8px 12px"><button class="btn small" data-action="ship-line-add">+ 加一行</button><button class="btn small" data-action="ship-calc-run">重新计算</button></div>
        <div id="ship-calc-out" style="padding:0 12px 12px">${shipCalcBox(null)}</div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="ship-create">创建船务</button></div>`);
  const sel = $('#sh-container');
  if (sel) sel.addEventListener('change', () => shipRecalc());
}

async function saveShipNew() {
  const v = id => ($(id)?.value || '').trim();
  const payload = {
    mode: v('#sh-mode') || 'sea',
    container_type: v('#sh-container'),
    booking_no: v('#sh-booking'),
    carrier: v('#sh-carrier'),
    forwarder: v('#sh-forwarder'),
    pol: v('#sh-pol'),
    pod: v('#sh-pod'),
    etd: v('#sh-etd') || null,
    eta: v('#sh-eta') || null,
    currency: v('#sh-currency') || 'USD',
    freight: Number(v('#sh-freight') || 0),
    surcharges: Number(v('#sh-surcharges') || 0),
    insurance: Number(v('#sh-insurance') || 0),
    dest_charges: Number(v('#sh-dest') || 0),
    lines: readShipLines($('#ship-lines-wrap') || document),
  };
  try {
    await api('/api/shipments', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    toast('船务单已创建');
    await showShipments();
  } catch (e) { toast(e.message, true); }
}

async function openShipment(id) {
  const d = await api('/api/shipments/' + encodeURIComponent(id));
  const x = d.shipment;
  const idx = ['planning', 'booked', 'stuffed', 'departed', 'arrived', 'cleared', 'delivered'].indexOf(x.status);
  const steps = ['planning', 'booked', 'stuffed', 'departed', 'arrived', 'cleared', 'delivered'].map((k, i) => `
    <div class="ship-step${i <= idx ? ' done' : ''}${i === idx ? ' now' : ''}"><i></i><span>${SHIP_LABEL[k]}</span></div>`).join('');
  const g = x.next_stage;
  showModal(`<div class="modal-head"><h2>${esc(x.shipment_no)} <span class="pill ${SHIP_TONE[x.status] || ''}">${esc(SHIP_LABEL[x.status] || x.status)}</span></h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      ${x.alert_label ? `<div class="pipe-gate-note blocked">${esc(x.alert_label)}${x.exception ? ' · ' + esc(x.exception) : ''}</div>` : ''}
      <div class="ship-steps">${steps}</div>
      <div class="form-row">
        <div class="field"><label>航线</label><div>${esc(x.pol || '—')} → ${esc(x.pod || '—')}</div></div>
        <div class="field"><label>船司 / 货代</label><div>${esc(x.carrier || '—')} ${x.forwarder ? '· ' + esc(x.forwarder) : ''}</div></div>
        <div class="field"><label>订舱号 / SO</label><div class="mono">${esc(x.booking_no || '—')} ${x.so_no ? '· ' + esc(x.so_no) : ''}</div></div>
        <div class="field"><label>柜型</label><div>${esc(x.container_type || '未定')}</div></div>
      </div>
      <div class="form-row">
        <div class="field"><label>ETD / ETA</label><div>${esc(x.etd || '—')} / ${esc(x.eta || '—')}</div></div>
        <div class="field"><label>ATD / ATA</label><div>${esc(x.atd || '—')} / ${esc(x.ata || '—')}</div></div>
        <div class="field"><label>清关 / 签收</label><div>${esc(x.cleared_at || '—')} / ${esc(x.delivered_at || '—')}</div></div>
        <div class="field"><label>ETD 距今</label><div>${x.days_to_etd === null ? '—' : x.days_to_etd >= 0 ? `还有 ${x.days_to_etd} 天` : `已过 ${Math.abs(x.days_to_etd)} 天`}</div></div>
      </div>

      <div class="card" style="box-shadow:none">
        <div class="card-head"><h2>装柜</h2><span class="hint">${x.packages} 箱 · ${x.cbm} m³ · ${x.gross_weight} kg</span></div>
        <div id="ship-lines-wrap">${shipLinesHtml(d.lines)}</div>
        <div class="actions" style="padding:8px 12px">
          <button class="btn small" data-action="ship-line-add">+ 加一行</button>
          <button class="btn small" data-action="ship-calc-run">重新计算</button>
          <button class="btn small primary" data-action="ship-lines-save" data-id="${esc(x.id)}">保存明细</button>
          <select id="sd-container" style="padding:5px 8px;border:1px solid var(--line);border-radius:7px;font-size:10px">
            <option value="">柜型未定</option>
            ${['20GP', '40GP', '40HQ', '45HQ', 'LCL', 'AIR'].map(k => `<option ${x.container_type === k ? 'selected' : ''}>${k}</option>`).join('')}
          </select>
        </div>
        <div id="ship-calc-out" style="padding:0 12px 12px">${shipCalcBox(d.calc)}</div>
      </div>

      <div class="form-row" style="margin-top:8px">
        <div class="field"><label>海运费</label><div>${amt(x.freight, x.currency)}</div></div>
        <div class="field"><label>附加费</label><div>${amt(x.surcharges, x.currency)}</div></div>
        <div class="field"><label>保险</label><div>${amt(x.insurance, x.currency)}</div></div>
        <div class="field"><label>目的港 / 合计</label><div>${amt(x.dest_charges, x.currency)} · <b>${amt(x.cost_total, x.currency)}</b>${x.cost_per_cbm ? ` <span class="hint">${x.cost_per_cbm}/${x.currency}/m³</span>` : ''}</div></div>
      </div>

      ${blCard(x, d.bl_pay)}

      ${(d.events || []).length ? `<div class="pipe-timeline">${d.events.map(e => `<div><span>${fmtTime(e.created_at)}</span><b>${esc(e.type)}</b><span class="hint">${esc(e.actor || '')}</span></div>`).join('')}</div>` : ''}
    </div>
    <div class="modal-foot">
      <button class="btn" data-action="close-modal">关闭</button>
      ${x.status !== 'cancelled' && x.status !== 'delivered' ? `<button class="btn" data-action="ship-exception" data-id="${esc(x.id)}">标记异常</button>` : ''}
      ${g ? `<button class="btn primary" data-action="ship-next" data-id="${esc(x.id)}" data-stage="${esc(g.stage)}">${g.missing.length ? '推进（需补齐）→ ' : '推进到 '}${esc(g.label)}</button>` : ''}
    </div>`);
  const sel = $('#sd-container');
  if (sel) sel.addEventListener('change', () => shipRecalc());
}

function shipGateModal(x, stage, missing) {
  const field = (m) => {
    if (m.field === 'container_type') return `<div class="field"><label>柜型</label><select id="pg-container_type">${['20GP', '40GP', '40HQ', '45HQ', 'LCL', 'AIR'].map(k => `<option ${x.container_type === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>`;
    if (['etd', 'atd', 'ata', 'cleared_at', 'delivered_at'].includes(m.field)) return `<div class="field"><label>${esc(m.label)}</label><input id="pg-${m.field}" type="date"></div>`;
    if (m.field === 'cbm') return `<div class="field"><label>箱数</label><input id="pg-packages" type="number" min="0" placeholder="例如 320"><small class="hint">也可以先在上面录装箱明细，箱数会自己算出来</small></div>`;
    return `<div class="field"><label>${esc(m.label)}</label><input id="pg-${m.field}" placeholder="${esc(m.label)}"></div>`;
  };
  showModal(`<div class="modal-head"><h2>补齐才能进入「${esc(SHIP_LABEL[stage] || stage)}」</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">${esc(x.shipment_no)} · 还差 ${missing.length} 项：</p>
      <div class="form-row">${missing.map(field).join('')}</div>
      <ul class="pipe-gate-why">${missing.map(m => `<li><b>${esc(m.label)}</b> — ${esc(m.hint || '')}</li>`).join('')}</ul>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="ship-gate-save" data-id="${esc(x.id)}" data-stage="${esc(stage)}">保存并推进</button></div>`);
}

async function saveShipGate(id, stage) {
  const extra = {};
  for (const f of ['booking_no', 'container_type', 'etd', 'atd', 'ata', 'cleared_at', 'delivered_at']) {
    const el = $('#pg-' + f);
    if (el) extra[f] = el.value || null;
  }
  const pk = $('#pg-packages');
  if (pk) {
    // 只给箱数没给明细时，用箱数兜底（体积留 0，闸门允许）
    try { await api('/api/shipments/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ packages: Number(pk.value || 0) }) }); } catch (e) { /* 下面统一报错 */ }
  }
  try {
    await api(`/api/shipments/${encodeURIComponent(id)}/move`, { method: 'POST', body: JSON.stringify({ status: stage, ...extra }) });
    closeModal();
    toast(`已进入「${SHIP_LABEL[stage] || stage}」`);
    await showShipments();
  } catch (e) {
    if (e.status === 409 && e.data?.missing?.length) return shipGateModal(await (await api('/api/shipments/' + encodeURIComponent(id))).shipment, stage, e.data.missing);
    toast(e.message, true);
  }
}

async function shipAdvance(id, stage) {
  const d = await api('/api/shipments/' + encodeURIComponent(id));
  const x = d.shipment;
  if (x.next_stage && x.next_stage.missing.length) return shipGateModal(x, stage, x.next_stage.missing);
  try {
    await api(`/api/shipments/${encodeURIComponent(id)}/move`, { method: 'POST', body: JSON.stringify({ status: stage }) });
    closeModal();
    toast(`已进入「${SHIP_LABEL[stage] || stage}」`);
    await showShipments();
  } catch (e) { toast(e.message, true); }
}

async function saveShipLines(id) {
  const lines = readShipLines($('#ship-lines-wrap') || document);
  const container_type = $('#sd-container')?.value || '';
  try {
    await api('/api/shipments/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ lines, container_type: container_type || undefined }) });
    toast('装柜明细已保存，箱数与体积已重算');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

async function markShipException(id) {
  const text = prompt('异常说明（甩柜 / 查验 / 延误原因）：');
  if (!text) return;
  try {
    await api('/api/shipments/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ exception: text }) });
    toast('已记录异常，进风险');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

/* -------------------------------------------------------------- 生产单 ---
 * 生产单是真正发给工厂的那张纸。这一段要解决的是"发出去没有、对方认不认"：
 *   1. 没定工厂不给发单按钮 —— 没写工厂的单发出去，将来没人认领；
 *   2. 发单后显示哪天发的、通过什么发的；工厂没回签就一直标「待回签」；
 *   3. 工厂回签要填承诺交期，跟订单 ETD 一比，晚几天就当场标红 ——
 *      这种事越早知道越好，等客户来问就已经晚了。
 */
const PO_ISSUE_STATE = {
  draft: { label: '未发工厂', tone: 'amber' },
  issued: { label: '已发工厂 · 待回签', tone: 'blue' },
  acked: { label: '工厂已回签', tone: 'green' },
};
const PO_VIA_CN = { email: '邮件', im: '微信 / WhatsApp', portal: '供应商门户', print: '打印纸质', other: '其它' };

function productionBlock(production, quote) {
  const p = (production || [])[0];
  if (!p) return '';
  const st = PO_ISSUE_STATE[p.issue_state] || PO_ISSUE_STATE.draft;
  const money = n => moneyIn(n, quote.currency || 'USD');
  const factory = p.supplier_name ? `<b class="data-name" data-i18n-skip="external">${esc(p.supplier_name)}</b>` : '<span class="hint">未定工厂</span>';
  const issueLine = p.issue_state === 'draft'
    ? '<span class="hint">还没发给工厂 —— 发单后才有"哪天发的、工厂认不认"</span>'
    : p.issue_state === 'issued'
      ? `发单 ${esc(p.issued_at || '')} · ${esc(p.issued_via_label || PO_VIA_CN[p.issued_via] || '—')} · <span style="color:var(--amber)">工厂还没回签</span>`
      : `发单 ${esc(p.issued_at || '')} · 回签 ${esc(p.factory_ack_at || '')} · 承诺交期 <b>${esc(p.commit_date || '')}</b>`;
  return `<div><b>生产单</b>：${esc(p.production_status)} · ${esc(p.payment_method)}<br>
      <b>到账</b>：${esc(p.payment_status)}${p.payment_reference ? ` · ${esc(p.payment_reference)} · ${money(p.received_amount)}` : ''}<br>
      <b>工厂</b>：${factory} <span class="pill ${st.tone}">${st.label}</span></div>
    <div class="hint" style="margin-top:4px">${issueLine}</div>
    ${p.late_risk ? `<div class="pipe-gate-note blocked">工厂承诺 ${esc(p.commit_date)}，订单 ETD ${esc(p.etd)} —— 晚 ${p.late_days} 天。要么去压工厂，要么改 ETD 提前通知客户</div>` : ''}
    <div style="margin-top:6px">
      ${p.payment_status === 'pending' && ['admin', 'finance'].includes(S.role) ? `<button class="btn small primary" data-action="payment-confirm" data-id="${p.id}" data-amount="${quote.total}">财务确认到账</button>` : ''}
      ${p.payment_status === 'received' && ['admin', 'manager'].includes(S.role) ? `<button class="btn small primary" data-action="production-start" data-id="${p.id}">开始生产</button>` : ''}
      <button class="btn small" data-action="po-supplier" data-id="${p.id}">${p.supplier_name ? '换工厂' : '指派工厂'}</button>
      ${p.issue_state === 'draft' ? `<button class="btn small primary" data-action="po-issue" data-id="${p.id}">发给工厂</button>` : ''}
      ${p.issue_state === 'issued' ? `<button class="btn small primary" data-action="po-ack" data-id="${p.id}">工厂已回签</button>` : ''}
    </div>`;
}

async function poSupplierModal(id) {
  const d = await api('/api/suppliers');
  const list = d.items || [];
  if (!list.length) return toast('还没有供应商档案：先在供应商中心建一家工厂，再回来指派', true);
  showModal(`<div class="modal-head"><h2>指派工厂</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">这张生产单交给哪家工厂做。已发单的不能再换 —— 换工厂等于换供应商。</p>
      <div class="form-row">
        <div class="field"><label>工厂</label>
          <select id="po-sup">${list.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.city ? ' · ' + esc(x.city) : ''}${x.country ? ' · ' + esc(x.country) : ''}</option>`).join('')}</select>
        </div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="po-supplier-save" data-id="${id}">保存</button></div>`);
}

function poIssueModal(p) {
  const unpaid = p.payment_status !== 'received';
  const today = localToday();
  showModal(`<div class="modal-head"><h2>发给工厂 · 生产单 ${p.id}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      ${unpaid ? `<div class="pipe-gate-note blocked">客户定金还没到账（收款状态 ${esc(p.payment_status)}）。发单就是让工厂备料，钱没到等于自己垫。</div>` : ''}
      <div class="form-row">
        <div class="field"><label>发送方式</label>
          <select id="po-via">${Object.entries(PO_VIA_CN).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        </div>
        <div class="field"><label>发单日期</label><input id="po-issued" type="date" value="${today}"></div>
      </div>
      ${unpaid ? `<label class="hint" style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="po-unpaid"> 定金未到账，仍发单 —— 这条会写进事件日志</label>` : ''}
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="po-issue-save" data-id="${p.id}">确认已发出</button></div>`);
}

function poAckModal(p) {
  const today = localToday();
  showModal(`<div class="modal-head"><h2>工厂回签 · 生产单 ${p.id}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">工厂确认接这张单，并给出承诺交期。承诺交期是这整件事的目的：跟订单 ETD 一比就知道要不要提前处理。</p>
      <div class="form-row">
        <div class="field"><label>回签日期</label><input id="po-ack-at" type="date" value="${today}" min="${esc(p.issued_at || '')}"></div>
        <div class="field"><label>工厂承诺交期 *</label><input id="po-commit" type="date" value="${esc(p.commit_date || '')}"><small class="hint">完工/交货日，不是发货日</small></div>
      </div>
      ${p.etd ? `<p class="hint">订单 ETD 是 ${esc(p.etd)}，承诺晚于它就会被标成交期风险。</p>` : ''}
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="po-ack-save" data-id="${p.id}">保存回签</button></div>`);
}

async function savePoSupplier(id) {
  try {
    await api(`/api/production-orders/${id}/supplier`, { method: 'POST', body: JSON.stringify({ supplier_id: $('#po-sup')?.value || '' }) });
    closeModal(); toast('已指派工厂');
    await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}

async function savePoIssue(id) {
  try {
    await api(`/api/production-orders/${id}/issue`, {
      method: 'POST',
      body: JSON.stringify({
        issued_via: $('#po-via')?.value || '',
        issued_at: $('#po-issued')?.value || '',
        confirm_unpaid: !!$('#po-unpaid')?.checked,
      }),
    });
    closeModal(); toast('已记发单：工厂、日期、方式都留痕了');
    await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}

async function savePoAck(id) {
  try {
    const r = await api(`/api/production-orders/${id}/ack`, {
      method: 'POST',
      body: JSON.stringify({ factory_ack_at: $('#po-ack-at')?.value || '', commit_date: $('#po-commit')?.value || '' }),
    });
    closeModal();
    toast(r.late_risk ? `已回签：工厂承诺比 ETD 晚 ${r.late_days} 天，要提前处理` : '已回签，承诺交期在 ETD 之内');
    await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}

function openPoModal(kind, id) {
  const p = ((S.detail || {}).production || [])[0];
  if (!p) return toast('这张报价还没有生产单', true);
  if (kind === 'supplier') return poSupplierModal(id);
  if (kind === 'issue') return poIssueModal(p);
  return poAckModal(p);
}

/* ---------------------------------------------------------------- 提单 ---
 * 这一段存在的理由只有一个：客户三个月后说"没收到提单"时，能不能当场回答
 * 哪天寄的、快递单号多少、客户哪天签收的。
 *
 * 所以三个约束写进界面而不是只写进文档：
 *   1. 未放单时不显示"暂无"，直接给「登记放单」——没有入口就不会有留痕；
 *   2. 已放单但没签收时，下一步一定是「标记客户已签收」，不再给放单按钮
 *      （重复放单是最容易出现的脏数据）；
 *   3. 尾款没到账时，放单弹窗里那行红字必须在勾选之前就看得见。
 */
const BL_STATE_TONE = { none: 'amber', released: 'blue', received: 'green' };
const BL_DEPARTED_STAGES = ['departed', 'arrived', 'cleared', 'delivered'];

function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function blCard(x, pay) {
  const cur = x.currency || 'USD';
  const money = n => moneyIn(n, cur);
  const bl = x.bl || { state: 'none', state_label: '未放单' };
  const departed = BL_DEPARTED_STAGES.includes(x.status) && !!x.atd;
  const payNote = (pay && pay.blocking)
    ? `<div class="pipe-gate-note blocked">放单前应到账的款还没收清，合计 ${money(pay.unpaid)}：${(pay.items || []).map(i => `第 ${i.seq} 期「${esc(i.label)}」差 ${money(i.balance)}`).join('；')}</div>`
    : (pay && pay.note ? `<div class="pipe-gate-note">${esc(pay.note)}</div>` : '');

  if (bl.state === 'none') {
    return `<div class="card" style="box-shadow:none">
      <div class="card-head"><h2>提单</h2><span class="pill ${BL_STATE_TONE.none}">未放单</span></div>
      <div style="padding:0 12px">
        ${payNote}
        <p class="hint" style="margin:8px 0">放单要留痕：寄给谁、哪个快递单号、客户哪天签收。三个月后客户说没收到时，能拿出来作证的只有这几个字段。</p>
      </div>
      <div class="actions" style="padding:0 12px 12px;align-items:center">
        <button class="btn small primary" data-action="bl-release" data-id="${esc(x.id)}">登记放单</button>
        ${departed ? '' : '<span class="hint">提单是已装船提单：先记 ATD 并推进到「已离港」</span>'}
      </div></div>`;
  }

  const trackingLine = (bl.courier || bl.tracking)
    ? `${esc(bl.courier || '—')} <span class="mono">${esc(bl.tracking || '')}</span>`
    : '<span class="hint">未记快递</span>';
  const stale = bl.awaiting_receipt && bl.days_since_release !== null && bl.days_since_release >= 14;

  return `<div class="card" style="box-shadow:none">
    <div class="card-head"><h2>提单</h2><span class="pill ${BL_STATE_TONE[bl.state] || ''}">${esc(bl.state_label || '')}</span></div>
    <div style="padding:0 12px">
      ${stale ? `<div class="pipe-gate-note blocked">正本已寄出 ${bl.days_since_release} 天仍未见签收 —— 快递丢了要现在查，别等客户发现</div>` : ''}
      <div class="form-row" style="margin-top:6px">
        <div class="field"><label>提单号</label><div class="mono"><b>${esc(bl.no || '—')}</b></div></div>
        <div class="field"><label>类型</label><div>${esc(bl.type_label || '—')}</div></div>
        <div class="field"><label>放单日期</label><div>${esc(bl.released_at || '—')}${bl.days_since_release !== null ? ` <span class="hint">${bl.days_since_release} 天前</span>` : ''}</div></div>
        <div class="field"><label>快递 / 单号</label><div>${trackingLine}</div></div>
      </div>
      <div class="form-row">
        <div class="field"><label>客户签收</label><div>${bl.received_at ? `<b>${esc(bl.received_at)}</b>${bl.days_since_received !== null ? ` <span class="hint">${bl.days_since_received} 天前</span>` : ''}` : '<span class="hint">还没签收</span>'}</div></div>
      </div>
    </div>
    <div class="actions" style="padding:8px 12px">
      ${bl.state === 'released' ? `<button class="btn small primary" data-action="bl-receive" data-id="${esc(x.id)}">标记客户已签收</button>` : ''}
      <button class="btn small" data-action="bl-edit" data-id="${esc(x.id)}">更正放单信息</button>
    </div></div>`;
}

function blFormModal(x, pay, mode = 'release') {
  const bl = x.bl || {};
  const edit = mode === 'edit';
  const cur = x.currency || 'USD';
  const types = ['original', 'telex', 'seaway'];
  const typeLabel = { original: '正本提单', telex: '电放提单', seaway: '海运单' };
  const typeHint = { original: '寄出即交出纸面货权，必须记快递单号', telex: '凭电放保函放货，不出纸面', seaway: '非物权凭证，不可转让' };
  const type = bl.type || 'original';
  showModal(`<div class="modal-head"><h2>${edit ? '更正放单信息' : '登记放单'} · ${esc(x.shipment_no)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      ${!edit && pay && pay.blocking ? `<div class="pipe-gate-note blocked">放单前应到账的款还没收清，合计 ${moneyIn(pay.unpaid, pay.currency || cur)}：${(pay.items || []).map(i => `第 ${i.seq} 期「${esc(i.label)}」差 ${moneyIn(i.balance, pay.currency || cur)}`).join('；')}</div>` : ''}
      <div class="form-row">
        <div class="field"><label>提单类型</label>
          <select id="bl-type">${types.map(k => `<option value="${k}"${type === k ? ' selected' : ''}>${typeLabel[k]}</option>`).join('')}</select>
          <small class="hint" id="bl-type-hint">${typeHint[type]}</small></div>
        <div class="field"><label>提单号</label><input id="bl-no" value="${esc(bl.no || '')}" placeholder="例如 MEDU1234567"></div>
        <div class="field"><label>放单日期</label><input id="bl-released" type="date" value="${esc(bl.released_at || localToday())}"><small class="hint">正本即寄出日，电放即发出电放通知日</small></div>
        <div class="field"><label>快递公司</label><input id="bl-courier" value="${esc(bl.courier || '')}" placeholder="DHL / FedEx / 顺丰"></div>
        <div class="field"><label>快递单号</label><input id="bl-tracking" value="${esc(bl.tracking || '')}" placeholder="正本必填"><small class="hint">客户说没收到时，唯一能查的东西</small></div>
      </div>
      ${!edit && pay && pay.blocking ? `<label class="hint" style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="bl-confirm"> 已知尾款未收（${moneyIn(pay.unpaid, pay.currency || cur)}），仍放单 —— 未收金额会写进事件日志</label>` : ''}
    </div>
    <div class="modal-foot">
      ${edit ? `<button class="btn danger" data-action="bl-revoke" data-id="${esc(x.id)}">撤回这次放单</button>` : ''}
      <button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="${edit ? 'bl-edit-save' : 'bl-release-save'}" data-id="${esc(x.id)}">${edit ? '保存更正' : '确认放单'}</button>
    </div>`);
  const sel = $('#bl-type');
  if (sel) sel.addEventListener('change', () => {
    const h = $('#bl-type-hint');
    if (h) h.textContent = typeHint[sel.value] || '';
  });
}

function blReceiveModal(x) {
  showModal(`<div class="modal-head"><h2>标记客户已签收 · ${esc(x.shipment_no)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">签收日是"已放单待签收"和"客户手上真有提单"的分界。按快递回单上的日期填，别填今天。</p>
      <div class="form-row">
        <div class="field"><label>签收日期</label><input id="bl-received" type="date" value="${localToday()}" min="${esc((x.bl || {}).released_at || '')}"></div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="bl-receive-save" data-id="${esc(x.id)}">确认签收</button>
    </div>`);
}

async function saveBlRelease(id) {
  const body = {
    bl_type: $('#bl-type')?.value || '',
    bl_no: $('#bl-no')?.value || '',
    bl_released_at: $('#bl-released')?.value || '',
    bl_courier: $('#bl-courier')?.value || '',
    bl_tracking: $('#bl-tracking')?.value || '',
  };
  if ($('#bl-confirm')?.checked) body.confirm_unpaid = true;
  try {
    await api('/api/shipments/' + encodeURIComponent(id) + '/bl-release', { method: 'POST', body: JSON.stringify(body) });
    closeModal();
    toast('已放单：提单号、快递单号、放单日都留痕了');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

async function saveBlEdit(id) {
  try {
    await api('/api/shipments/' + encodeURIComponent(id) + '/bl', {
      method: 'PATCH',
      body: JSON.stringify({
        bl_type: $('#bl-type')?.value || '',
        bl_no: $('#bl-no')?.value || '',
        bl_released_at: $('#bl-released')?.value || '',
        bl_courier: $('#bl-courier')?.value || '',
        bl_tracking: $('#bl-tracking')?.value || '',
      }),
    });
    closeModal();
    toast('放单信息已更正');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

async function saveBlReceive(id) {
  try {
    await api('/api/shipments/' + encodeURIComponent(id) + '/bl-receive', {
      method: 'POST', body: JSON.stringify({ bl_received_at: $('#bl-received')?.value || '' }),
    });
    closeModal();
    toast('已记客户签收');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

async function revokeBl(id) {
  if (!confirm('撤回会清掉这张船务的提单号、放单日、快递单号与签收日，只留一条撤回日志。\n\n确认是录错了才继续。')) return;
  try {
    await api('/api/shipments/' + encodeURIComponent(id) + '/bl', {
      method: 'PATCH', body: JSON.stringify({ revoke: true, reason: '界面撤回放单' }),
    });
    closeModal();
    toast('已撤回放单记录');
    await openShipment(id);
  } catch (e) { toast(e.message, true); }
}

async function openBlRelease(id) {
  const d = await api('/api/shipments/' + encodeURIComponent(id));
  blFormModal(d.shipment, d.bl_pay, 'release');
}

async function openBlEdit(id) {
  const d = await api('/api/shipments/' + encodeURIComponent(id));
  blFormModal(d.shipment, d.bl_pay, 'edit');
}

async function openBlReceive(id) {
  const d = await api('/api/shipments/' + encodeURIComponent(id));
  blReceiveModal(d.shipment);
}

/* ------------------------------------------------------------------ 报表 ---
 * 规格 5.12。每个数字都要能说出"从哪张表、按什么窗口"来的：
 * 商机与船务是当下状态，报价/审批/事件是窗口内发生量，两者不混算比率。
 * 算不出来的（客户承诺口径的 OTD、产能）宁可不显示，也不拿近似值充数。
 */
const RANGE_OPTS = [[7, '近 7 天'], [30, '近 30 天'], [90, '近 90 天'], [365, '近一年']];
const MARGIN_BUCKET = { lt15: '<15%', '15_20': '15–20%', '20_24': '20–24%', gte24: '≥24%' };
const rbar = (rows, opts = {}) => {
  const max = Math.max(1, ...rows.map(r => Number(r.value || 0)));
  return `<div class="rbars">${rows.map(r => `<div class="rbar">
    <span class="rbar-label">${esc(r.label)}</span>
    <span class="rbar-track"><i style="width:${Math.round((Number(r.value || 0) / max) * 100)}%${r.tone ? `;background:var(--${r.tone})` : ''}"></i></span>
    <b class="rbar-val">${esc(String(r.value))}${opts.unit ? '<small>' + opts.unit + '</small>' : ''}</b>
  </div>`).join('')}</div>`;
};

async function showReports() {
  setView('reports', '报表中台');
  const range = Number(S.reportRange || 30);
  /* 两个请求并行：汇总走 /api/reports，欠款明细走 /api/reports/ar。
     明细放在单独接口，是因为它可能上千行，首页没必要背。 */
  const [d, ar] = await Promise.all([
    api('/api/reports?range=' + range),
    api('/api/reports/ar' + (S.arShowAll ? '?all=1' : '')),
  ]);
  S.reports = d; S.ar = ar;
  const p = d.pipeline, q = d.quotes, o = d.orders, sh = d.shipments, doc = d.documents, c = d.customers;
  const qual = p.quality, dl = o.delivery, rc = d.receipts, rv = d.receivables;
  const TIER_LABEL = { A: 'A · 优质', B: 'B · 良好', C: 'C · 一般', D: 'D · 偏弱', na: '未评分' };
  const TIER_TONE = { A: 'green', B: 'blue', C: 'amber', D: 'red', na: '' };
  const METHOD_CN = { tt: 'T/T 电汇', lc: 'L/C 信用证', dp: 'D/P', da: 'D/A', alipay: '支付宝', wechat: '微信', paypal: 'PayPal', card: '信用卡', cash: '现金', offset: '抵扣', other: '其他' };
  const AGING_CN = { not_due: '未到期', d1_30: '逾期 1–30 天', d31_60: '31–60 天', d61_90: '61–90 天', d90plus: '90 天以上' };
  const AGING_TONE = { not_due: '', d1_30: 'amber', d31_60: 'amber', d61_90: 'red', d90plus: 'red' };
  const GROUP_CN = { delivered: '已交付', shipped: '已出运', producing: '生产中', awaiting: '待开工', cancelled: '已取消' };
  const groupSum = k => (dl?.groups?.[k]?.count || 0);
  const outstandingList = rv?.byCurrency || [];
  const primaryCur = outstandingList[0] || null;

  const card = (title, hint, body, extra = '') => `<div class="card"${extra}>
    <div class="card-head"><h2>${esc(title)}</h2><span class="hint">${esc(hint)}</span></div>
    <div style="padding:12px 14px">${body}</div></div>`;

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>报表中台</h1><p>五块：商机数量与质量、报价、订单交付、回款、欠款。金额按币种分开，不跨币种相加；回款按到账日切窗口，欠款是当下存量——两者口径不同，不要相加。</p></div>
      <div class="actions">${RANGE_OPTS.map(([v, l]) => `<button class="btn small${range === v ? ' primary' : ''}" data-action="report-range" data-range="${v}">${l}</button>`).join('')}</div>
    </div>

    <div class="kpis kpis-5">
      <div class="kpi"><span>在手商机</span><b>${p.openCount}</b><small>加权 ${money(p.weighted)}</small></div>
      <div class="kpi"><span>企业背景均分</span><b>${qual.avgBg === null ? '—' : qual.avgBg}</b><small>${qual.scored} 条有分 · ${qual.unscored} 条无资料</small></div>
      <div class="kpi"><span>窗口报价</span><b>${q.total}</b><small>批准率 ${q.approvedRatePct === null ? '—' : q.approvedRatePct + '%'} · 均毛利 ${q.avgMargin === null ? '—' : q.avgMargin + '%'}</small></div>
      <div class="kpi"><span>在产订单</span><b>${groupSum('producing')}</b><small>待开工 ${groupSum('awaiting')} · 已出运 ${groupSum('shipped')}</small></div>
      <div class="kpi"><span>应收账款</span><b>${primaryCur ? amt(primaryCur.receivable, primaryCur.currency) : '—'}</b><small>${!primaryCur ? '还没有订单' : outstandingList.length > 1 ? `另有 ${outstandingList.length - 1} 种币种，见下方分币种` : '已收 ' + amt(primaryCur.paid, primaryCur.currency)}</small></div>
    </div>

    <!-- ───────────────────────── 1. 商机 ───────────────────────── -->
    <div class="grid grid-top">
      ${card('商机数量 · 按阶段', `${p.openCount} 条在手`, `
        ${rbar(['discovery', 'quoting', 'sampling', 'negotiating']
          .map(st => ({ stage: st, count: (p.byStage.find(x => x.stage === st) || {}).count || 0 }))
          .map(s => ({ label: SHIP_OR_PIPE(s.stage), value: s.count })))}
        <p class="hint" style="margin-top:10px">已成交 ${p.byStage.find(s => s.stage === 'won')?.count || 0} · 丢单 ${p.byStage.find(s => s.stage === 'lost')?.count || 0} · 赢单率 ${p.conversionPct === null ? '—' : p.conversionPct + '%'}</p>
        <p class="hint">停滞 ≥7 天 ${p.stale.count} 条 · 平均 ${p.stale.avgDays} 天 · 最长 ${p.stale.maxDays} 天</p>`)}

      ${card('商机质量 · 企业背景分层', `口径：企业背景质量 + 是否零售商`, `
        <table class="table"><thead><tr><th>分层</th><th class="num">商机</th><th class="num">金额</th><th class="num">零售商</th><th class="num">关闭</th><th class="num">赢单率</th></tr></thead><tbody>
          ${qual.tiers.filter(t => t.count || t.tier === 'na').map(t => `<tr>
            <td><span class="pill ${TIER_TONE[t.tier]}">${esc(TIER_LABEL[t.tier])}</span></td>
            <td class="num">${t.count}</td>
            <td class="num">${money(t.amount)}</td>
            <td class="num">${t.retailers}</td>
            <td class="num">${t.closed}</td>
            <td class="num">${t.winRatePct === null ? '—' : t.winRatePct + '%'}</td>
          </tr>`).join('')}
        </tbody></table>
        <p class="hint" style="margin-top:8px">质量分优先取客户资源库的背景分，没有则取 本地客户库 信任分；两者都没有时记「未评分」，不按 0 分算。零售商 ${qual.retailers} 条（${qual.retailerPct === null ? '—' : qual.retailerPct + '%'}），来自资源库 ${qual.fromLibrary} 条。</p>`)}
    </div>

    <!-- ───────────────────────── 2. 报价 ───────────────────────── -->
    <div class="grid grid-top">
      ${card('报价数量 · 按状态', `窗口内 ${q.total} 张`, rbar(q.byStatus.map(s => ({ label: STATUS[s.status]?.[0] || s.status, value: s.count }))) +
        `<p class="hint" style="margin-top:8px">平均版本 ${q.avgVersions} · 审批 ${q.approvals.total} 次 · 待批 ${q.approvals.pending} · 平均 ${q.approvals.avgHours} 小时出结果</p>`)}
      ${card('报价毛利分布', '窗口内报价', rbar(q.marginBuckets.map(b => ({ label: MARGIN_BUCKET[b.bucket] || b.bucket, value: b.count, tone: b.bucket === 'lt15' ? 'red' : b.bucket === '15_20' ? 'amber' : '' }))) +
        `<p class="hint" style="margin-top:8px">目标 24% · 底线 20%。低于底线的单子要有人签字才发。</p>`)}
    </div>

    <!-- ───────────────────────── 3. 订单交付 ───────────────────────── -->
    <div class="grid grid-top">
      ${card('订单交付 · 按阶段', `${o.total} 张订单`, `
        ${rbar(['delivered', 'shipped', 'producing', 'awaiting', 'cancelled'].map(k => ({ label: GROUP_CN[k], value: groupSum(k), tone: k === 'cancelled' ? 'red' : k === 'awaiting' ? 'amber' : '' })))}
        <p class="hint" style="margin-top:10px">在生产 ${groupSum('producing')} 张（平均进度 ${dl?.groups?.producing?.avgProgress ?? '—'}%）· 进行中合计 ${dl?.active ?? 0} 张</p>
        ${dl?.etdPassed ? `<p class="hint" style="color:var(--red)">已过 ETD 却未出运/交付 ${dl.etdPassed} 张</p>` : ''}
        ${dl?.other?.length ? `<p class="hint">未识别状态：${dl.other.map(x => esc(x.status) + ' ×' + x.count).join(' · ')}（需要在报表里补映射）</p>` : ''}`)}
      ${card('生产与船务', `生产单 ${o.byProduction.reduce((s, x) => s + x.count, 0)} 张 · 运单 ${sh.total} 条`, `
        ${o.byProduction.length ? rbar(o.byProduction.map(x => ({ label: x.status, value: x.count }))) : '<p class="hint">还没有生产单</p>'}
        <p class="hint" style="margin-top:10px">船务准点率 ${sh.onTimePct === null ? '—' : sh.onTimePct + '%'}（ATD ≤ ETD，${sh.measured} 条可比）· 在途 ${sh.inTransit} · 异常 ${sh.exceptions}</p>
        <p class="hint">平均航程 ${sh.avgTransitDays} 天 · 进行中运费 ${money(sh.activeCost)}</p>`)}
    </div>

    <!-- ───────────────────────── 4. 回款 ───────────────────────── -->
    <div class="grid grid-top">
      ${card('回款 · 按到账方式', `窗口内真实到账`, rc.byMethod.length ? `<table class="table"><thead><tr><th>方式</th><th class="num">笔数</th><th class="num">金额</th></tr></thead><tbody>
          ${rc.byMethod.sort((a, b) => b.amount - a.amount).map(m => `<tr><td>${esc(METHOD_CN[m.method] || m.method)}</td><td class="num">${m.count}</td><td class="num">${amt(m.amount, m.currency)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">窗口内没有回款记录。下面可以直接登记一笔。</p>')}
      ${card('回款 · 按月', '窗口内', rc.byMonth.length ? rbar(rc.byMonth.map(m => ({ label: m.month + ' ' + m.currency, value: Math.round(m.amount) })), { unit: '' }) +
        `<p class="hint" style="margin-top:8px">按到账日统计，与订单创建日无关。</p>` : '<p class="hint">暂无月度数据</p>')}
    </div>

    <div class="card">
      <div class="card-head"><h2>登记回款</h2><span class="hint">只能记已发生的到账，到账日不能晚于今天</span></div>
      <div style="padding:12px 14px">
        <div class="form-row">
          <div class="field"><label>订单</label><select id="rc-order">
            <option value="">选择有未收余额的订单</option>
            ${(ar.items || []).map(x => `<option value="${esc(x.orderId)}">${esc(x.poNo || x.orderId)} · ${esc(x.party)} · 未收 ${amt(x.balance, x.currency)}</option>`).join('')}
          </select></div>
          <div class="field"><label>金额</label><input id="rc-amount" type="number" step="0.01" min="0" placeholder="0.00"></div>
          <div class="field"><label>到账方式</label><select id="rc-method">
            ${Object.entries(METHOD_CN).map(([k, v]) => `<option value="${k}"${k === 'tt' ? ' selected' : ''}>${v}</option>`).join('')}
          </select></div>
          <div class="field"><label>到账日</label><input id="rc-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="field"><label>水单号</label><input id="rc-ref" placeholder="TT-2610-xxxxx"></div>
        </div>
        <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="receipt-save">登记这笔回款</button></div>
        <p class="hint">全额收讫时会把生产单的付款状态一起推成「已到账」；部分收款只记流水，不改生产单状态（否则「开始生产」按钮会提前解锁）。</p>
      </div>
    </div>

    <!-- ───────────────────────── 5. 欠款 ───────────────────────── -->
    ${outstandingList.length ? outstandingList.map(cur => `<div class="grid grid-top">
      ${card(`欠款 · ${cur.currency}`, `账期 ${rv.termsDays} 天`, `
        <table class="table"><tbody>
          <tr><td>应收</td><td class="num">${amt(cur.receivable, cur.currency)}</td></tr>
          <tr><td>已收</td><td class="num">${amt(cur.paid, cur.currency)}</td></tr>
          <tr><td><b>未收余额</b></td><td class="num"><b>${amt(cur.outstanding, cur.currency)}</b></td></tr>
          <tr><td>回收率</td><td class="num">${cur.collectRatePct === null ? '—' : cur.collectRatePct + '%'}</td></tr>
          <tr><td>逾期订单</td><td class="num">${cur.overdueOrders} 张 · ${amt(cur.overdueAmount, cur.currency)}</td></tr>
          <tr><td>最长逾期</td><td class="num">${cur.maxOverdueDays} 天</td></tr>
        </tbody></table>
        ${cur.overpaid > 0 ? `<p class="hint" style="color:var(--amber)">另有超收 ${amt(cur.overpaid, cur.currency)}，未抵扣其他订单</p>` : ''}`)}
      ${card(`账龄 · ${cur.currency}`, `${cur.orders} 张未清订单`, `
        ${rbar(cur.aging.map(a => ({ label: AGING_CN[a.bucket], value: Math.round(a.amount), tone: AGING_TONE[a.bucket] })), { unit: '' })}
        <p class="hint" style="margin-top:8px">柱长为欠款金额；到期日＝订单日 + ${rv.termsDays} 天账期。</p>`)}
    </div>`).join('') : card('欠款', '当前无未清订单', '<p class="hint">所有订单都已收讫，或者还没有订单。</p>')}

    <div class="card">
      <div class="card-head"><h2>欠款明细</h2><span class="hint">${ar.items.length} 张${S.arShowAll ? '（含已清）' : '未清'}${ar.truncated ? ' · 已截断至 5000 行' : ''}</span>
        <button class="btn small" data-action="ar-toggle">${S.arShowAll ? '只看未清' : '显示已清订单'}</button></div>
      ${ar.items.length ? `<table class="table"><thead><tr><th>订单</th><th>客户</th><th class="num">应收</th><th class="num">已收</th><th class="num">未收</th><th>到期日</th><th>逾期</th><th></th></tr></thead><tbody>
        ${ar.items.slice(0, 50).map(x => `<tr>
          <td class="mono">${esc(x.poNo || x.orderId)}</td>
          <td>${esc(x.party)}${x.country ? ` <span class="hint">${esc(x.country)}</span>` : ''}</td>
          <td class="num">${amt(x.receivable, x.currency)}</td>
          <td class="num">${x.paid ? amt(x.paid, x.currency) : '—'}</td>
          <td class="num">${x.balance ? `<b>${amt(x.balance, x.currency)}</b>` : '<span class="hint">已清</span>'}</td>
          <td>${dateOnly(x.dueDate)}</td>
          <td>${x.overdueDays > 0 ? `<span class="pill red">${x.overdueDays} 天</span>` : `<span class="hint">${-x.overdueDays} 天后</span>`}</td>
          <td>${x.balance > 0 ? `<button class="btn small" data-action="receipt-prefill" data-order="${esc(x.orderId)}" data-balance="${x.balance}">记回款</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table>${ar.items.length > 50 ? `<p class="hint" style="padding:10px 14px">只显示前 50 行，共 ${ar.items.length} 行。</p>` : ''}` : '<div class="empty" style="padding:24px">没有符合条件的数据</div>'}
    </div>

    <div class="grid grid-top">
      ${card('客户复购', '有过报价的客户', rbar([{ label: '客户数', value: c.buyers }, { label: '复购（≥2 张报价）', value: c.repeatBuyers }]) +
        `<p class="hint" style="margin-top:8px">复购率 ${c.repeatPct === null ? '—' : c.repeatPct + '%'} · 窗口内事件 ${d.activity.events} 条</p>`)}
      ${card('单证', `${doc.total} 份`, doc.rows.length ? `<table class="table"><thead><tr><th>类型</th><th>状态</th><th class="num">数量</th></tr></thead><tbody>
        ${doc.rows.map(r => `<tr><td class="mono">${esc(r.doc_type)}</td><td>${statusPill(r.status)}</td><td class="num">${r.count}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">还没有生成过单证</p>')}
    </div>

    <p class="hint" style="margin-top:12px">没做：订单 OTD（缺客户承诺交期字段，etd 是预计不是承诺）、产能利用率（缺排产数据）、RFQ 响应时长（缺询盘时间戳）、超收自动抵扣（当前只提示不冲账）。这些都需要先补字段，不在这里用近似值代替。</p>
  </div>`;
}

/* 登记回款：校验留给后端，前端只做「别让人白填一遍」的空值挡板。
   后端会把超收、未来日期、非法方式全部拒掉，并给出可读的原因。 */
async function saveReceipt() {
  const orderId = $('#rc-order')?.value || '';
  const amount = Number($('#rc-amount')?.value || 0);
  if (!orderId) return toast('先选一张订单', true);
  if (!(amount > 0)) return toast('金额要大于 0', true);
  const payload = {
    order_id: orderId,
    amount,
    method: $('#rc-method')?.value || 'tt',
    received_at: $('#rc-date')?.value || undefined,
    reference: $('#rc-ref')?.value || '',
  };
  try {
    const r = await api('/api/receipts', { method: 'POST', body: JSON.stringify(payload) });
    toast(r.fullyPaid ? '已登记，该订单全额收讫' : '已登记');
    /* 同一个表单在「报表中台」和「订单中心 · 付款」两处都用，
       登记完要回到用户当前所在的那一页，不能一律甩回报表。 */
    await (S.view === 'payments' ? showPayments() : showReports());
  } catch (e) {
    toast(e.message, true);
  }
}

/* ------------------------------------------------------------ 供应商中心 ---
 * 与客户中心是相反的口径：客户是应收（把货卖出去），供应商是应付（从工厂买回来）。
 * 档案共用 accounts 表（kind 区分），但报价、采购单、付款各用各的表 ——
 * 让应收与应付共用一个金额列，报表迟早会把两边加在一起。
 *
 * 三条口径照抄服务端（页面不能自己另算一遍，否则页面和接口会给出两个欠款数）：
 *   应付 = 采购单金额
 *   已付 = 挂在该单上的付款合计，**不含样品费**
 *   欠款 = max(应付 - 已付, 0)；不挂订单的付款归「未核销」，不抵扣任何应付
 */
const SUP_TABS = [
  ['profiles', '档案'], ['quotes', '报价'], ['orders', '采购单'],
  ['payments', '结款'], ['ap', '欠款'], ['compare', '比价'],
];
const SUP_KIND = { supplier: '供应商', both: '客户 + 供应商' };
const SUP_BTYPE = { manufacturer: '工厂', trader: '贸易商', both: '工贸一体' };
const SUP_QUOTE_STATUS = { draft: '草稿', received: '已收到', confirmed: '已确认', expired: '已过期', rejected: '已否决' };
const SUP_QUOTE_TONE = { draft: '', received: 'blue', confirmed: 'green', expired: 'amber', rejected: 'red' };
const SUP_ORDER_STATUS = { draft: '草稿', placed: '已下单', confirmed: '已确认', in_production: '生产中', shipped: '已出运', received: '已收货', cancelled: '已取消' };
const SUP_ORDER_TONE = { draft: '', placed: 'blue', confirmed: 'blue', in_production: 'amber', shipped: 'green', received: 'green', cancelled: 'red' };
const SUP_PAY_KIND = { deposit: '定金', balance: '尾款', freight: '运费', sample: '样品费', refund: '退款', other: '其他' };
const SUP_METHOD = { tt: 'T/T 电汇', lc: 'L/C 信用证', dp: 'D/P', da: 'D/A', alipay: '支付宝', wechat: '微信', paypal: 'PayPal', card: '信用卡', cash: '现金', offset: '抵扣', other: '其他' };
const SUP_AGING_CN = { not_due: '未到期', d1_30: '逾期 1–30 天', d31_60: '31–60 天', d61_90: '61–90 天', d90plus: '90 天以上' };
const SUP_AGING_TONE = { not_due: '', d1_30: 'amber', d31_60: 'amber', d61_90: 'red', d90plus: 'red' };

/* 金额带币种。全局 amt() 遇到 0 会返回空串（今天页用它隐藏空值），
   但供应商中心「已付 0」是有意义的信息，必须显示出来。 */
const supMoney = (v, cur) => (CUR_SIGN[cur] || (cur ? cur + ' ' : '$')) +
  Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* 单价要 4 位小数：0.05 与 0.0520 在配件上是两回事 */
const supPrice = (v, cur) => (CUR_SIGN[cur] || (cur ? cur + ' ' : '$')) +
  Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

const supCard = (title, hint, body, extra = '') => `<div class="card"${extra}>
  <div class="card-head"><h2>${esc(title)}</h2><span class="hint">${esc(hint)}</span></div>
  <div style="padding:12px 14px">${body}</div></div>`;

/* 带明细行编辑器的弹窗用宽版（980px）。默认 640px 会把「单位」「删」两列裁到框外，
   用户看不见就没法加行、删行。宽版 class 在 closeModal 里一并清掉。 */
const supModal = html => { showModal(html); $('#modal').classList.add('wide'); };

async function supEnsureSuppliers() {
  if (S.suppliers.length) return S.suppliers;
  S.suppliers = (await api('/api/suppliers?limit=500')).items;
  return S.suppliers;
}
async function supEnsureOrders() {
  if (S.supOrders.length) return S.supOrders;
  S.supOrders = (await api('/api/suppliers/orders?limit=300')).items;
  return S.supOrders;
}

async function showSuppliers() {
  const tab = SUP_TABS.some(([k]) => k === S.supTab) ? S.supTab : 'profiles';
  setView('suppliers', '供应商中心');
  const ov = await api('/api/suppliers/overview');
  S.supOverview = ov;
  const badge = $('#nav-suppliers');
  if (badge) badge.textContent = ov.suppliers.total;

  /* 每个分区只拉自己那部分，避免一进页面就背几千行付款流水。 */
  if (tab === 'profiles') {
    S.suppliers = (await api('/api/suppliers?q=' + encodeURIComponent(S.supQ || ''))).items;
  } else if (tab === 'quotes') {
    S.supQuotes = (await api('/api/suppliers/quotes?lines=1&limit=200')).items;
  } else if (tab === 'orders') {
    S.supOrders = (await api('/api/suppliers/orders?limit=200')).items;
  } else if (tab === 'payments') {
    const [p, o] = await Promise.all([
      api('/api/suppliers/payments?limit=200'),
      api('/api/suppliers/orders?limit=300'),
    ]);
    S.supPayments = p.items; S.supOrders = o.items;
  } else if (tab === 'ap') {
    S.supAp = await api('/api/suppliers/ap' + (S.supApAll ? '?all=1' : ''));
    if (!S.supOrders.length) S.supOrders = (await api('/api/suppliers/orders?limit=300')).items;
  } else if (tab === 'compare') {
    S.supProducts = (await api('/api/suppliers/products?limit=200')).items;
  }

  const BODY = { profiles: supProfilesBody, quotes: supQuotesBody, orders: supOrdersBody, payments: supPaymentsBody, ap: supApBody, compare: supCompareBody };
  const actions = {
    profiles: `<button class="btn" data-action="sup-refresh">刷新</button><button class="btn primary" data-action="sup-new">+ 新建供应商</button>`,
    quotes: `<button class="btn" data-action="sup-refresh">刷新</button><button class="btn primary" data-action="sup-quote-new">+ 新建报价</button>`,
    orders: `<button class="btn" data-action="sup-refresh">刷新</button><button class="btn primary" data-action="sup-order-new">+ 新建采购单</button>`,
    payments: `<button class="btn" data-action="sup-refresh">刷新</button><button class="btn primary" data-action="sup-pay-new">+ 登记付款</button>`,
    ap: `<button class="btn" data-action="sup-refresh">刷新</button><button class="btn primary" data-action="sup-pay-new">+ 登记付款</button>`,
    compare: `<button class="btn" data-action="sup-refresh">刷新品类</button>`,
  };
  const tabs = SUP_TABS.map(([k, l]) =>
    `<button class="tab${tab === k ? ' active' : ''}" data-action="sup-tab" data-tab="${k}">${l}</button>`).join('');

  $('#view').innerHTML = `<div class="page sup-page">
    <div class="page-head">
      <div><h1>供应商中心</h1>
        <p>档案 / 报价 / 采购单 / 结款 / 欠款 + AI 比价。这里的金额都是<b>应付</b>（从供应商买），与订单页的应收不是一回事，两边的数不能相加。</p></div>
      <div class="actions">${actions[tab]}</div>
    </div>
    <div class="tabs">${tabs}</div>
    ${BODY[tab]()}
  </div>`;
}

/* ─────────────────────────────── 一、档案 ─────────────────────────────── */
function supProfilesBody() {
  const ov = S.supOverview;
  const apCur = ov?.ap?.byCurrency || [];
  const apText = apCur.length
    ? apCur.map(c => supMoney(c.outstanding, c.currency)).join(' + ')
    : '—';
  const rows = S.suppliers;
  return `
    <div class="kpis">
      <div class="kpi"><span>供应商档案</span><b>${ov?.suppliers.total ?? 0}</b><small>其中客户兼供应商 ${ov?.suppliers.both ?? 0}</small></div>
      <div class="kpi"><span>有效报价</span><b>${ov?.quotes.active ?? 0}</b><small>已过期 ${ov?.quotes.expired ?? 0} · 覆盖 ${ov?.quotes.suppliers ?? 0} 家</small></div>
      <div class="kpi"><span>可比品类</span><b>${ov?.comparable.multi ?? 0}</b><small>单源 ${ov?.comparable.single ?? 0} 个（有断供风险）</small></div>
      <div class="kpi"><span>应付未付</span><b style="font-size:14px">${esc(apText)}</b><small>默认账期 ${ov?.termsDays ?? 30} 天</small></div>
    </div>

    <div class="ent-toolbar">
      <input id="sup-q" placeholder="搜：供应商名称 / 英文名 / 城市" value="${esc(S.supQ)}">
      <button class="btn primary" data-action="sup-search">搜索</button>
      ${S.supQ ? '<button class="btn" data-action="sup-clear">清空</button>' : ''}
    </div>

    <div class="card">
      <div class="card-head"><h2>供应商档案</h2><span class="hint">${rows.length} 条${S.supQ ? '（已筛选）' : ''} · 档案与客户共用一张表，用 kind 区分</span></div>
      ${rows.length ? `<table class="table"><thead><tr>
          <th>供应商</th><th>类型</th><th>地点</th>
          <th class="num">报价</th><th class="num">采购单</th><th class="num">采购额</th><th class="num">欠款</th>
          <th class="num">背景分</th><th>认证</th>
        </tr></thead><tbody>
        ${rows.map(s => `<tr class="clickable" data-action="sup-open" data-id="${esc(s.id)}">
          <td><b>${esc(s.name)}</b>${s.nameEn ? `<div class="hint">${esc(s.nameEn)}</div>` : ''}</td>
          <td><span class="pill ${s.kind === 'both' ? 'blue' : ''}">${esc(SUP_KIND[s.kind] || s.kind)}</span></td>
          <td>${esc([s.city, s.countryCode || s.country].filter(Boolean).join(' · ')) || '—'}</td>
          <td class="num">${s.quoteCount || 0}</td>
          <td class="num">${s.orderCount || 0}</td>
          <td class="num">${s.orderAmount ? supMoney(s.orderAmount, '') : '—'}</td>
          <td class="num">${s.outstanding > 0 ? `<b style="color:var(--red)">${supMoney(s.outstanding, '')}</b>` : '<span class="hint">已清</span>'}</td>
          <td class="num">${s.qualityScore == null ? '<span class="hint">未评分</span>' : s.qualityScore}</td>
          <td class="hint" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.certifications || '—')}</td>
        </tr>`).join('')}
      </tbody></table>` : `<div class="empty"><b>还没有供应商档案</b>新建一个，或从客户资源库把 kind 改成「客户 + 供应商」。</div>`}
    </div>
    <p class="hint" style="margin-top:10px">采购额与欠款按各供应商全部采购单合计；逐单到期日与账龄见「欠款」分区。币种不在这一列合并显示——不同币种的采购额相加没有意义。</p>`;
}

/* ─────────────────────────────── 二、报价 ─────────────────────────────── */
function supQuotesBody() {
  const qs = S.supQuotes;
  return `
    ${qs.length ? qs.map(q => `
      <div class="card" style="margin-bottom:10px">
        <div class="card-head">
          <h2>${esc(q.quoteNo || q.id)} · ${esc(q.supplier)}</h2>
          <span class="hint">
            ${dateOnly(q.quoteDate)} · ${esc(q.currency)}
            ${q.incoterm ? ' · ' + esc(q.incoterm) : ''}
            ${q.leadTimeDays != null ? ' · 交期 ' + q.leadTimeDays + ' 天' : ''}
            ${q.lineCount} 行
            <span class="pill ${q.expired ? 'amber' : (SUP_QUOTE_TONE[q.status] || '')}">${q.expired ? '已过期' : (SUP_QUOTE_STATUS[q.status] || q.status)}</span>
          </span>
        </div>
        ${q.lines?.length ? `<table class="table"><thead><tr>
            <th>品名</th><th>规格</th><th class="num">起订量</th><th class="num">档位数量</th>
            <th class="num">单价</th><th>单位</th><th class="num">箱装</th><th class="num">CBM/箱</th>
          </tr></thead><tbody>
          ${q.lines.map(l => `<tr>
            <td>${esc(l.productName)}${l.sku ? ` <span class="hint">${esc(l.sku)}</span>` : ''}</td>
            <td class="hint">${esc(l.spec || '—')}</td>
            <td class="num">${l.moq}</td>
            <td class="num">${l.qty || '—'}</td>
            <td class="num"><b>${supPrice(l.unitPrice, q.currency)}</b></td>
            <td>${esc(l.unit)}</td>
            <td class="num">${l.cartonQty || '—'}</td>
            <td class="num">${l.cbmPerCarton ?? '—'}</td>
          </tr>`).join('')}
        </tbody></table>` : '<div class="empty" style="padding:18px">这张报价没有明细行</div>'}
        ${q.validUntil ? `<p class="hint" style="padding:8px 14px 12px">有效期至 ${dateOnly(q.validUntil)}${q.expired ? '（已过期，比价时会被排除）' : ''}${q.paymentTerms ? ' · 账期：' + esc(q.paymentTerms) : ''}</p>` : ''}
      </div>`).join('') : '<div class="card"><div class="empty"><b>还没有供应商报价</b>点右上「新建报价」，把工厂发来的 Excel / 邮件里的价格录进来。</div></div>'}
    <p class="hint">比价按「品名归一化」分组：同一品类、至少两家报过价，才有得比。只有一家的品类会在「比价」分区标为单源。</p>`;
}

/* ────────────────────────────── 三、采购单 ────────────────────────────── */
function supOrdersBody() {
  const os = S.supOrders;
  const over = os.filter(o => o.outstanding > 0 && o.overdueDays > 0);
  return `
    <div class="kpis">
      <div class="kpi"><span>采购单</span><b>${os.length}</b><small>进行中 ${os.filter(o => !['received', 'cancelled'].includes(o.status)).length}</small></div>
      <div class="kpi"><span>逾期未付</span><b>${over.length}</b><small>${over.length ? '最长 ' + Math.max(...over.map(o => o.overdueDays)) + ' 天' : '没有逾期'}</small></div>
      <div class="kpi"><span>在产</span><b>${os.filter(o => o.status === 'in_production').length}</b><small>已下单待确认 ${os.filter(o => o.status === 'placed').length}</small></div>
      <div class="kpi"><span>已收货</span><b>${os.filter(o => o.status === 'received').length}</b><small>已出运未收 ${os.filter(o => o.status === 'shipped').length}</small></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>采购单</h2><span class="hint">到期日＝下单日 + 该单账期（没填则用租户默认）</span></div>
      ${os.length ? `<table class="table"><thead><tr>
          <th>PO</th><th>供应商</th><th>下单</th><th>预计到货</th><th>到期</th>
          <th class="num">金额</th><th class="num">已付</th><th class="num">未付</th><th>逾期</th><th>状态</th><th></th>
        </tr></thead><tbody>
        ${os.map(o => `<tr>
          <td class="mono">${esc(o.poNo || o.id)}</td>
          <td>${esc(o.supplier)}</td>
          <td>${dateOnly(o.orderDate)}</td>
          <td>${dateOnly(o.expectedDate)}</td>
          <td>${dateOnly(o.dueDate)}</td>
          <td class="num">${supMoney(o.amount, o.currency)}</td>
          <td class="num">${o.paid ? supMoney(o.paid, o.currency) : '<span class="hint">0</span>'}</td>
          <td class="num">${o.outstanding > 0 ? `<b>${supMoney(o.outstanding, o.currency)}</b>` : '<span class="pill green">已清</span>'}</td>
          <td>${o.outstanding <= 0 ? '<span class="hint">—</span>' : o.overdueDays > 0 ? `<span class="pill red">${o.overdueDays} 天</span>` : `<span class="hint">${-o.overdueDays} 天后</span>`}</td>
          <td><span class="pill ${SUP_ORDER_TONE[o.status] || ''}">${esc(SUP_ORDER_STATUS[o.status] || o.status)}</span></td>
          <td>${o.outstanding > 0 ? `<button class="btn small" data-action="sup-pay-for" data-order="${esc(o.id)}" data-supplier="${esc(o.supplierId)}" data-amount="${o.outstanding}">记付款</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="empty"><b>还没有采购单</b>报价谈成后，用「新建采购单」把价格与数量定下来。</div>'}
    </div>
    <p class="hint" style="margin-top:10px">采购单与订单页的销售单是两回事：这里是<b>付出去</b>的钱，那边是<b>收进来</b>的钱。一张销售单可以对应多张采购单（分厂生产）。</p>`;
}

/* ─────────────────────────────── 四、结款 ─────────────────────────────── */
function supPaymentsBody() {
  const ps = S.supPayments;
  const byCur = {};
  for (const p of ps) {
    if (p.kind === 'sample') continue;
    byCur[p.currency] = (byCur[p.currency] || 0) + p.amount;
  }
  const unapplied = ps.filter(p => p.unapplied && p.kind !== 'sample');
  const sample = ps.filter(p => p.kind === 'sample');
  const curList = Object.entries(byCur).sort((a, b) => b[1] - a[1]);
  const primary = curList[0] || null;
  return `
    <div class="kpis">
      <div class="kpi"><span>付款笔数</span><b>${ps.length}</b><small>未核销（不含样品费）${unapplied.length} 笔</small></div>
      <div class="kpi"><span>已付 ${esc(primary ? primary[0] : '')}</span><b style="font-size:15px">${primary ? supMoney(primary[1], primary[0]) : '—'}</b><small>${curList.length > 1 ? `另有 ${curList.length - 1} 种币种，见流水` : '不含样品费'}</small></div>
      <div class="kpi"><span>样品费</span><b style="font-size:15px">${sample.length ? sample.map(s => supMoney(s.amount, s.currency)).join(' + ') : '—'}</b><small>不抵扣应付</small></div>
      <div class="kpi"><span>已核销</span><b>${ps.length - unapplied.length - sample.length}</b><small>挂到采购单上的付款</small></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>付款流水</h2><span class="hint">按付款日倒序 · 最近 200 笔</span></div>
      ${ps.length ? `<table class="table"><thead><tr>
          <th>付款日</th><th>供应商</th><th>采购单</th><th>类型</th><th class="num">金额</th><th>方式</th><th>水单号</th><th>核销</th>
        </tr></thead><tbody>
        ${ps.map(p => `<tr>
          <td>${dateOnly(p.paidAt)}</td>
          <td>${esc(p.supplier)}</td>
          <td class="mono">${p.poNo ? esc(p.poNo) : '<span class="hint">—</span>'}</td>
          <td><span class="pill ${p.kind === 'sample' ? 'amber' : ''}">${esc(SUP_PAY_KIND[p.kind] || p.kind)}</span></td>
          <td class="num">${supMoney(p.amount, p.currency)}</td>
          <td>${esc(SUP_METHOD[p.method] || p.method)}</td>
          <td class="hint">${esc(p.reference || '—')}</td>
          <td>${p.kind === 'sample' ? '<span class="pill amber">样品 · 不抵扣</span>' : p.unapplied ? '<span class="pill amber">未核销</span>' : '<span class="pill green">已挂单</span>'}</td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="empty"><b>还没有付款记录</b>点右上「登记付款」，只记已经付出去的钱。</div>'}
    </div>
    <p class="hint" style="margin-top:10px">「未核销」＝钱付出去了但没挂到任何一张采购单上，抵扣不了应付。常见于预付款、样品费、合并付款；这类钱会单独列在「欠款」分区，不会被悄悄算进某张单。</p>`;
}

/* ─────────────────────────────── 五、欠款 ─────────────────────────────── */
function supApBody() {
  const d = S.supAp;
  if (!d) return '';
  const s = d.summary;
  const rows = (d.items || []).slice(0, 80);
  return `
    ${(s.byCurrency || []).length ? s.byCurrency.map(cur => `<div class="grid grid-top">
      ${supCard(`欠款 · ${cur.currency}`, `账期默认 ${S.supOverview?.termsDays ?? 30} 天`, `
        <table class="table"><tbody>
          <tr><td>应付</td><td class="num">${supMoney(cur.payable, cur.currency)}</td></tr>
          <tr><td>已付</td><td class="num">${supMoney(cur.paid, cur.currency)}</td></tr>
          <tr><td><b>未付</b></td><td class="num"><b>${supMoney(cur.outstanding, cur.currency)}</b></td></tr>
          <tr><td>付款率</td><td class="num">${cur.payRatePct === null ? '—' : cur.payRatePct + '%'}</td></tr>
          <tr><td>逾期采购单</td><td class="num">${cur.overdueOrders} 张 · ${supMoney(cur.overdueAmount, cur.currency)}</td></tr>
          <tr><td>最长逾期</td><td class="num">${cur.maxOverdueDays} 天</td></tr>
        </tbody></table>`)}
      ${supCard(`账龄 · ${cur.currency}`, `${cur.orders} 张未清`, `
        ${rbar(cur.aging.map(a => ({ label: SUP_AGING_CN[a.bucket], value: Math.round(a.amount), tone: SUP_AGING_TONE[a.bucket] })), { unit: '' })}
        <p class="hint" style="margin-top:8px">柱长为该账龄桶里的未付金额；到期日＝下单日 + 账期。</p>`)}
    </div>`).join('') : supCard('欠款', '当前无未清采购单', '<p class="hint">所有采购单都已付清，或者还没有采购单。</p>')}

    ${(s.unapplied || []).length || (s.samplePaid || []).length ? `<div class="grid grid-top">
      ${supCard('未核销付款', `${(s.unapplied || []).length} 笔 · 不抵扣应付`, `
        ${(s.unapplied || []).length ? `<table class="table"><thead><tr><th>日期</th><th>供应商</th><th class="num">金额</th></tr></thead><tbody>
          ${s.unapplied.map(u => `<tr><td>${dateOnly(u.paidAt)}</td><td>${esc(u.supplier)}</td><td class="num">${supMoney(u.amount, u.currency)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">没有未核销的付款。</p>'}
        <p class="hint" style="margin-top:8px">这些钱确实付出去了，但没挂订单，所以下面的欠款没减掉它。要么补挂订单，要么当预付款看。</p>`)}
      ${supCard('样品费', '单独口径', `
        ${(s.samplePaid || []).length ? (s.samplePaid || []).map(x => `<p style="margin:0 0 6px">${supMoney(x.amount, x.currency)}</p>`).join('') : '<p class="hint">没有样品费记录。</p>'}
        <p class="hint" style="margin-top:8px">样品费不是货款，按口径不抵扣应付 —— 否则供应商来对账时，欠款会比他们账上的低。</p>`)}
    </div>` : ''}

    ${(s.topCreditors || []).length ? supCard('最大债权人', '按未付金额', `
      ${rbar(s.topCreditors.map(c => ({ label: `${c.supplier} · ${c.currency}`, value: Math.round(c.outstanding) })), { unit: '' })}`) : ''}

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>欠款明细</h2><span class="hint">${(d.items || []).length} 张${S.supApAll ? '（含已清）' : '未清'}${d.truncated ? ' · 已截断至 5000 行' : ''}</span>
        <button class="btn small" data-action="sup-ap-toggle">${S.supApAll ? '只看未清' : '显示已清'}</button></div>
      ${rows.length ? `<table class="table"><thead><tr>
          <th>PO</th><th>供应商</th><th class="num">应付</th><th class="num">已付</th><th class="num">未付</th><th>到期日</th><th>逾期</th><th></th>
        </tr></thead><tbody>
        ${rows.map(x => `<tr>
          <td class="mono">${esc(x.poNo || x.orderId)}</td>
          <td>${esc(x.supplier)}</td>
          <td class="num">${supMoney(x.payable, x.currency)}</td>
          <td class="num">${x.paid ? supMoney(x.paid, x.currency) : '<span class="hint">0</span>'}</td>
          <td class="num">${x.outstanding > 0 ? `<b>${supMoney(x.outstanding, x.currency)}</b>` : '<span class="hint">已清</span>'}</td>
          <td>${dateOnly(x.dueDate)}</td>
          <td>${x.outstanding <= 0 ? '—' : x.overdueDays > 0 ? `<span class="pill red">${x.overdueDays} 天</span>` : `<span class="hint">${-x.overdueDays} 天后</span>`}</td>
          <td>${x.outstanding > 0 ? `<button class="btn small" data-action="sup-pay-for" data-order="${esc(x.orderId)}" data-supplier="${esc(x.supplierId)}" data-amount="${x.outstanding}">记付款</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table>${(d.items || []).length > rows.length ? `<p class="hint" style="padding:10px 14px">只显示前 ${rows.length} 行，共 ${d.items.length} 行。</p>` : ''}` : '<div class="empty" style="padding:24px">没有符合条件的数据</div>'}
    </div>`;
}

/* ─────────────────────────────── 六、比价 ─────────────────────────────── */
/* 品类列表与比价结果上下排，不用左右分栏：
   比价表有 10 列，塞进 300px 的右栏会把供应商名和列头挤成两行，
   横向读不动。列表本身也只需要一行一个品类，占满宽度不浪费。 */
function supCompareBody() {
  const ps = S.supProducts;
  const active = S.supPick;
  return `<div class="card">
      <div class="card-head"><h2>可比品类</h2><span class="hint">${ps.length} 个品类 · 按供应商家数排序 · 点一行选中</span></div>
      ${ps.length ? `<table class="table"><thead><tr>
          <th>品类</th><th class="num">供应商</th><th class="num">最低</th><th class="num">最高</th><th class="num">价差</th><th>最近报价</th>
        </tr></thead><tbody>
        ${ps.map(p => `<tr class="clickable" data-action="sup-pick" data-key="${esc(p.productKey)}"
            style="cursor:pointer${p.productKey === active ? ';background:var(--brand-soft)' : ''}">
          <td><b>${esc(p.productName)}</b>${p.singleSource ? ' <span class="pill amber">单源</span>' : ''}
            <span class="hint">${esc(p.productKey)}</span></td>
          <td class="num">${p.suppliers}</td>
          <td class="num">${supPrice(p.minPrice, p.currency)}</td>
          <td class="num">${supPrice(p.maxPrice, p.currency)}</td>
          <td class="num">${p.spreadPct === null ? '—' : p.spreadPct + '%'}</td>
          <td>${dateOnly(p.lastQuote)}</td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="empty"><b>还没有可比的品类</b>同一个品名至少要有两家报过价。</div>'}
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>比价结果</h2><span class="hint">${active ? esc(active) : '未选品类'}</span></div>
      <div style="padding:12px 14px">
        <div class="form-row" style="max-width:560px">
          <div class="field"><label>目标采购数量（件，留空则按起订量比）</label>
            <input id="sup-qty" type="number" min="1" step="1" value="${S.supQty || ''}" placeholder="例如 600"></div>
          <div class="field"><label>&nbsp;</label>
            <div class="actions"><button class="btn primary" data-action="sup-compare">比价</button><button class="btn" data-action="sup-ai">AI 解读</button></div></div>
        </div>
        <div id="sup-cmp-body">${supCmpBody()}</div>
      </div>
    </div>`;
}

/* 比价结果面板。所有判断都来自服务端算好的字段，这里只负责把「哪句话不能当真」标出来：
   规格不一致 / 贸易术语不一致 / 跨币种 / 档位外推 / 起订量高于目标量。 */
function supCmpBody() {
  if (!S.supPick) return '<div class="empty" style="padding:24px"><b>先选一个品类</b>点左边列表里的任意一行。</div>';
  const c = S.supCompare;
  if (!c) return '<div class="empty" style="padding:24px"><b>还没有结果</b>填目标数量后点「比价」；不填则按起订量比。</div>';
  const st = c.stats;
  const ai = S.supAi;

  const flags = [];
  if (c.specDiffer) flags.push(['red', `同一分组里规格不一致：${c.specs.join(' / ')}。价差可能来自不同规格，不能直接按最低价下单。`]);
  if (c.incotermMismatch) flags.push(['amber', `贸易术语不一致：${c.incoterms.join(' / ')}。FOB 不含运费、CIF 含，单价不可直接比。这里只提示，不折算成到岸价。`]);
  if (c.mixedCurrency) flags.push(['amber', `跨币种：${c.currencies.join(' / ')}。没有汇率表就不换算，下面只展示 ${c.currency} 的 ${c.rows.length} 家。`]);
  if (st.feasible === 0 && c.targetQty > 0) flags.push(['red', `目标 ${c.targetQty} 件低于所有供应商的起订量，这一单按现有报价下不了。`]);
  else if (st.minFeasible !== null && st.min !== null && st.minFeasible > st.min + 1e-9) {
    flags.push(['amber', `最低价 ${supPrice(st.min, c.currency)} 在这个量上拿不到：报最低价那家的起订量高于 ${c.targetQty}。这个量真正能买的最低价是 ${supPrice(st.minFeasible, c.currency)}。`]);
  }

  return `
    ${flags.map(([tone, txt]) => `<div class="pill ${tone}" style="display:block;white-space:normal;line-height:1.6;padding:7px 9px;margin-bottom:7px">${esc(txt)}</div>`).join('')}

    <table class="table" style="margin-bottom:8px"><thead><tr>
      <th class="num">家数</th><th class="num">最低</th><th class="num">中位</th><th class="num">最高</th>
      <th class="num">价差</th><th class="num">这个量能买</th><th class="num">平均背景分</th>
    </tr></thead><tbody><tr>
      <td class="num">${st.suppliers}</td>
      <td class="num"><b>${st.min === null ? '—' : supPrice(st.min, c.currency)}</b></td>
      <td class="num">${st.median === null ? '—' : supPrice(st.median, c.currency)}</td>
      <td class="num">${st.max === null ? '—' : supPrice(st.max, c.currency)}</td>
      <td class="num">${st.spreadPct === null ? '—' : st.spreadPct + '%'}</td>
      <td class="num">${st.minFeasible === null ? '<span class="pill red">无</span>' : `<b>${supPrice(st.minFeasible, c.currency)}</b><div class="hint">${st.feasible}/${st.suppliers} 家可接</div>`}</td>
      <td class="num">${st.avgQuality === null ? '—' : st.avgQuality}</td>
    </tr></tbody></table>

    <table class="table"><thead><tr>
      <th>#</th><th>供应商</th><th class="num">单价</th><th class="num">价差</th>
      <th class="num">起订</th><th class="num">档位</th><th class="num">估算货款</th><th>交期</th><th>术语</th><th class="num">背景分</th>
    </tr></thead><tbody>
    ${c.rows.map(r => `<tr>
      <td><b>${esc(r.label)}</b></td>
      <td>${esc(r.supplier)}<div class="hint">${esc([r.countryCode, SUP_BTYPE[r.businessType]].filter(Boolean).join(' · '))}</div></td>
      <td class="num"><b>${supPrice(r.unitPrice, r.currency)}</b></td>
      <td class="num">${r.gapToBestPct === null ? '—' : (r.gapToBestPct > 0 ? '+' : '') + r.gapToBestPct + '%'}</td>
      <td class="num">${r.moq}${r.feasibleAtTarget ? '' : ` <span class="pill red">量不够</span>`}</td>
      <td class="num">${r.tierQty}${r.tierCovers ? '' : ' <span class="pill amber">外推</span>'}</td>
      <td class="num">${supMoney(r.estAmount, r.currency)}</td>
      <td>${r.leadTimeDays == null ? '<span class="hint">—</span>' : r.leadTimeDays + ' 天'}</td>
      <td class="hint">${esc(r.incoterm || '—')}</td>
      <td class="num">${r.qualityScore == null ? '<span class="hint">—</span>' : r.qualityScore}</td>
    </tr>`).join('')}
    </tbody></table>
    <p class="hint" style="margin-top:8px">
      「量不够」＝起订量高于目标数量，这个单价本次拿不到，估算货款按<b>该家起订量</b>算（因为下不了更小的单）；
      「外推」＝报价档位没覆盖目标数量，估算货款是按该档单价乘目标量外推的，不是承诺价。
      ${c.targetQty ? '' : '（没填目标数量，一律按各家起订量比）'}
    </p>

    ${(c.excluded || []).length ? `<p class="hint" style="margin-top:6px">已排除 ${c.excluded.length} 条过期报价：${c.excluded.map(x => esc(x.supplier) + '（' + dateOnly(x.validUntil) + ' 到期）').join('、')}</p>` : ''}

    ${ai ? `<div style="margin-top:12px;border-top:1px solid var(--line2);padding-top:10px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <b style="font-size:12px">AI 解读</b>
        <span class="pill ${ai.trustworthy ? 'green' : 'red'}">${ai.trustworthy ? (ai.guard === 'ok' ? '编号校验通过' : '未引用编号') : '编号越界，不可信'}</span>
        <span class="hint">${esc(ai.model || '')} · ${ai.latencyMs}ms</span>
      </div>
      ${ai.trustworthy ? '' : `<div class="pill red" style="display:block;white-space:normal;line-height:1.6;padding:7px 9px;margin-bottom:7px">
        模型提到了不存在的供应商编号 ${esc((ai.bogusLabels || []).join('、'))}（本表只有 S1–S${c.rows.length}）。这段解读不能当事实用，请重新生成。</div>`}
      <div style="white-space:pre-wrap;font-size:11px;line-height:1.75;color:var(--ink)">${esc(ai.narrative)}</div>
      <p class="hint" style="margin-top:8px">数字全部由服务端 SQL 算出，模型只做解读；它不允许编造供应商或价格，出现越界编号会被上面这道校验拦下来。</p>
    </div>` : ''}`;
}

function supPaintCompare() {
  const box = $('#sup-cmp-body');
  if (box) box.innerHTML = supCmpBody();
}

async function supRunCompare() {
  if (!S.supPick) return toast('先选一个品类', true);
  S.supQty = Number($('#sup-qty')?.value || 0);
  S.supAi = null;
  S.supCompare = await api(`/api/suppliers/compare?product_key=${encodeURIComponent(S.supPick)}&qty=${S.supQty}`);
  supPaintCompare();
}

async function supRunAi() {
  if (!S.supPick) return toast('先选一个品类', true);
  S.supQty = Number($('#sup-qty')?.value || 0);
  toast('正在生成解读…');
  try {
    const r = await api('/api/suppliers/compare', {
      method: 'POST',
      body: JSON.stringify({ product_key: S.supPick, qty: S.supQty }),
    });
    S.supAi = r;
    S.supCompare = r.comparison;
    supPaintCompare();
    toast(r.trustworthy ? '解读已生成' : '解读生成但有编号越界，已标红', !r.trustworthy);
  } catch (e) {
    toast(e.message, true);
  }
}

/* ─────────────────────────────── 新建表单 ─────────────────────────────── */
function supSupplierModal() {
  showModal(`<div class="modal-head"><h2>新建供应商档案</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>供应商名称 *</label><input id="sup-f-name" placeholder="例：宁波某某宠物用品有限公司"></div>
        <div class="field"><label>英文名</label><input id="sup-f-name-en" placeholder="Ningbo XX Pet Products Co., Ltd."></div>
      </div>
      <div class="form-row">
        <div class="field"><label>档案类型</label><select id="sup-f-kind">
          <option value="supplier">供应商</option><option value="both">客户 + 供应商</option></select></div>
        <div class="field"><label>业务类型</label><select id="sup-f-btype">
          <option value="manufacturer">工厂</option><option value="trader">贸易商</option><option value="both">工贸一体</option></select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>国家</label><input id="sup-f-country" placeholder="China"></div>
        <div class="field"><label>国家代码</label><input id="sup-f-cc" placeholder="CN" maxlength="2"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>城市</label><input id="sup-f-city" placeholder="宁波"></div>
        <div class="field"><label>成立年份</label><input id="sup-f-year" type="number" min="1800" max="2100" placeholder="2012"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>网站</label><input id="sup-f-web" placeholder="https://"></div>
        <div class="field"><label>邮箱</label><input id="sup-f-email" placeholder="sales@"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>电话</label><input id="sup-f-phone" placeholder="+86 ..."></div>
        <div class="field"><label>认证</label><input id="sup-f-cert" placeholder="BSCI / ISO9001 / FSC"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="sup-save">保存档案</button></div>`);
}

async function supSaveSupplier() {
  const name = $('#sup-f-name')?.value?.trim();
  if (!name) return toast('供应商名称必填', true);
  const payload = {
    name,
    name_en: $('#sup-f-name-en')?.value || '',
    kind: $('#sup-f-kind')?.value || 'supplier',
    business_type: $('#sup-f-btype')?.value || 'manufacturer',
    country: $('#sup-f-country')?.value || '',
    country_code: $('#sup-f-cc')?.value || '',
    city: $('#sup-f-city')?.value || '',
    founded_year: $('#sup-f-year')?.value || '',
    website: $('#sup-f-web')?.value || '',
    email: $('#sup-f-email')?.value || '',
    phone: $('#sup-f-phone')?.value || '',
    certifications: $('#sup-f-cert')?.value || '',
  };
  try {
    await api('/api/suppliers', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    toast('档案已建立');
    S.suppliers = [];
    await showSuppliers();
  } catch (e) {
    toast(e.message, true);
  }
}

function supLineRowHtml(l = {}) {
  return `<tr>
    <td><input class="sup-l-name" value="${esc(l.productName || '')}" placeholder="品名 *" style="width:100%"></td>
    <td><input class="sup-l-spec" value="${esc(l.spec || '')}" placeholder="规格" style="width:100%"></td>
    <td><input class="sup-l-moq" type="number" min="1" step="1" value="${l.moq || 1}" style="width:76px"></td>
    <td><input class="sup-l-qty" type="number" min="0" step="1" value="${l.qty || ''}" placeholder="档位" style="width:76px"></td>
    <td><input class="sup-l-price" type="number" min="0" step="0.0001" value="${l.unitPrice ?? ''}" style="width:92px"></td>
    <td><input class="sup-l-unit" value="${esc(l.unit || 'PCS')}" style="width:62px"></td>
    <td><button class="btn small danger" data-action="sup-line-del">删除</button></td>
  </tr>`;
}

function supOrderLineRowHtml(l = {}) {
  return `<tr>
    <td><input class="sup-l-name" value="${esc(l.productName || '')}" placeholder="品名 *" style="width:100%"></td>
    <td><input class="sup-l-spec" value="${esc(l.spec || '')}" placeholder="规格" style="width:100%"></td>
    <td><input class="sup-l-qty" type="number" min="1" step="1" value="${l.qty || ''}" style="width:80px"></td>
    <td><input class="sup-l-price" type="number" min="0" step="0.0001" value="${l.unitPrice ?? ''}" style="width:92px"></td>
    <td><input class="sup-l-unit" value="${esc(l.unit || 'PCS')}" style="width:62px"></td>
    <td><button class="btn small danger" data-action="sup-line-del">删除</button></td>
  </tr>`;
}

function readSupLines(kind) {
  return $$('#sup-lines tbody tr').map(tr => ({
    product_name: tr.querySelector('.sup-l-name')?.value?.trim() || '',
    spec: tr.querySelector('.sup-l-spec')?.value?.trim() || '',
    moq: Number(tr.querySelector('.sup-l-moq')?.value || 1),
    qty: Number(tr.querySelector('.sup-l-qty')?.value || 0),
    unit_price: Number(tr.querySelector('.sup-l-price')?.value || 0),
    unit: tr.querySelector('.sup-l-unit')?.value?.trim() || 'PCS',
    ...(kind === 'order' ? { moq: 1 } : {}),
  })).filter(l => l.product_name);
}

async function supQuoteModal(supplierId = '') {
  const list = await supEnsureSuppliers();
  if (!list.length) return toast('先建一个供应商档案', true);
  const opts = list.map(s => `<option value="${esc(s.id)}"${supplierId === s.id ? ' selected' : ''}>${esc(s.name)}${s.city ? ' · ' + esc(s.city) : ''}</option>`).join('');
  supModal(`<div class="modal-head"><h2>新建供应商报价</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>供应商 *</label><select id="sup-q-supplier" data-i18n-skip="external" class="data-name">${opts}</select></div>
        <div class="field"><label>报价单号</label><input id="sup-q-no" placeholder="QT-2610-01"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>报价日</label><input id="sup-q-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field"><label>有效期至</label><input id="sup-q-valid" type="date"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>币种</label><input id="sup-q-cur" value="USD" maxlength="3"></div>
        <div class="field"><label>贸易术语</label><select id="sup-q-inco">
          ${['FOB', 'CIF', 'CFR', 'EXW', 'DDP', 'DAP', 'FCA'].map(x => `<option>${x}</option>`).join('')}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>交期（天）</label><input id="sup-q-lead" type="number" min="0" placeholder="25"></div>
        <div class="field"><label>账期条款</label><input id="sup-q-terms" placeholder="30% 定金 + 70% 见提单副本"></div>
      </div>
      <div style="margin:10px 0 6px;font-size:9px;color:var(--faint);letter-spacing:.06em">明细行（单价 4 位小数；起订量必填，档位数量可留空）</div>
      <div id="sup-lines"><table class="table"><thead><tr>
        <th>品名</th><th>规格</th><th class="num">起订量</th><th class="num">档位数量</th><th class="num">单价</th><th>单位</th><th></th>
      </tr></thead><tbody>${supLineRowHtml()}</tbody></table></div>
      <div class="actions" style="margin-top:8px"><button class="btn small" data-action="sup-line-add" data-kind="quote">+ 加一行</button></div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="sup-quote-save">保存报价</button></div>`);
}

async function supSaveQuote() {
  const lines = readSupLines('quote');
  if (!lines.length) return toast('至少填一行明细', true);
  const payload = {
    supplier_id: $('#sup-q-supplier')?.value,
    quote_no: $('#sup-q-no')?.value || '',
    quote_date: $('#sup-q-date')?.value || undefined,
    valid_until: $('#sup-q-valid')?.value || undefined,
    currency: $('#sup-q-cur')?.value || 'USD',
    incoterm: $('#sup-q-inco')?.value || 'FOB',
    payment_terms: $('#sup-q-terms')?.value || '',
    lead_time_days: $('#sup-q-lead')?.value || '',
    lines,
  };
  try {
    await api('/api/suppliers/quotes', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast('报价已保存');
    S.supTab = 'quotes'; S.supQuotes = [];
    await showSuppliers();
  } catch (e) { toast(e.message, true); }
}

async function supOrderModal(supplierId = '') {
  const list = await supEnsureSuppliers();
  if (!list.length) return toast('先建一个供应商档案', true);
  const opts = list.map(s => `<option value="${esc(s.id)}"${supplierId === s.id ? ' selected' : ''}>${esc(s.name)}${s.city ? ' · ' + esc(s.city) : ''}</option>`).join('');
  supModal(`<div class="modal-head"><h2>新建采购单</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>供应商 *</label><select id="sup-o-supplier" data-i18n-skip="external" class="data-name">${opts}</select></div>
        <div class="field"><label>PO 号</label><input id="sup-o-no" placeholder="PO-2610-01"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>下单日</label><input id="sup-o-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field"><label>预计到货</label><input id="sup-o-expected" type="date"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>币种</label><input id="sup-o-cur" value="USD" maxlength="3"></div>
        <div class="field"><label>贸易术语</label><select id="sup-o-inco">
          ${['FOB', 'CIF', 'CFR', 'EXW', 'DDP', 'DAP', 'FCA'].map(x => `<option>${x}</option>`).join('')}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>账期（天，留空用默认）</label><input id="sup-o-terms-days" type="number" min="0" placeholder="30"></div>
        <div class="field"><label>定金比例 %</label><input id="sup-o-deposit" type="number" min="0" max="100" placeholder="30"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>状态</label><select id="sup-o-status">
          ${Object.entries(SUP_ORDER_STATUS).filter(([k]) => k !== 'cancelled').map(([k, v]) => `<option value="${k}"${k === 'placed' ? ' selected' : ''}>${v}</option>`).join('')}
        </select></div>
        <div class="field"><label>账期条款</label><input id="sup-o-pay-terms" placeholder="30% 定金 + 70% 发货前"></div>
      </div>
      <div style="margin:10px 0 6px;font-size:9px;color:var(--faint);letter-spacing:.06em">明细行（数量与单价必填，金额由服务端合计）</div>
      <div id="sup-lines"><table class="table"><thead><tr>
        <th>品名</th><th>规格</th><th class="num">数量</th><th class="num">单价</th><th>单位</th><th></th>
      </tr></thead><tbody>${supOrderLineRowHtml()}</tbody></table></div>
      <div class="actions" style="margin-top:8px"><button class="btn small" data-action="sup-line-add" data-kind="order">+ 加一行</button></div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="sup-order-save">保存采购单</button></div>`);
}

async function supSaveOrder() {
  const lines = readSupLines('order');
  if (!lines.length) return toast('至少填一行明细', true);
  const payload = {
    supplier_id: $('#sup-o-supplier')?.value,
    po_no: $('#sup-o-no')?.value || '',
    order_date: $('#sup-o-date')?.value || undefined,
    expected_date: $('#sup-o-expected')?.value || undefined,
    currency: $('#sup-o-cur')?.value || 'USD',
    incoterm: $('#sup-o-inco')?.value || 'FOB',
    terms_days: $('#sup-o-terms-days')?.value || '',
    deposit_pct: $('#sup-o-deposit')?.value || 0,
    status: $('#sup-o-status')?.value || 'placed',
    payment_terms: $('#sup-o-pay-terms')?.value || '',
    lines,
  };
  try {
    await api('/api/suppliers/orders', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast('采购单已建立');
    S.supTab = 'orders'; S.supOrders = [];
    await showSuppliers();
  } catch (e) { toast(e.message, true); }
}

async function supPayModal(supplierId = '', orderId = '', amount = '') {
  const [list, orders] = await Promise.all([supEnsureSuppliers(), supEnsureOrders()]);
  if (!list.length) return toast('先建一个供应商档案', true);
  const sid = supplierId || list[0].id;
  const supOpts = list.map(s => `<option value="${esc(s.id)}"${sid === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
  const ordOpts = supOrderOptions(sid, orderId);
  showModal(`<div class="modal-head"><h2>登记付款</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>供应商 *</label><select id="sup-p-supplier" data-i18n-skip="external" class="data-name">${supOpts}</select></div>
        <div class="field"><label>采购单</label><select id="sup-p-order">${ordOpts}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>金额 *</label><input id="sup-p-amount" type="number" step="0.01" min="0" value="${amount ? Number(amount).toFixed(2) : ''}"></div>
        <div class="field"><label>币种</label><input id="sup-p-cur" maxlength="3" placeholder="留空跟随采购单"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>付款类型</label><select id="sup-p-kind">
          ${Object.entries(SUP_PAY_KIND).map(([k, v]) => `<option value="${k}"${k === 'balance' ? ' selected' : ''}>${v}</option>`).join('')}
        </select></div>
        <div class="field"><label>付款方式</label><select id="sup-p-method">
          ${Object.entries(SUP_METHOD).map(([k, v]) => `<option value="${k}"${k === 'tt' ? ' selected' : ''}>${v}</option>`).join('')}
        </select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>付款日（不能晚于今天）</label><input id="sup-p-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field"><label>水单号</label><input id="sup-p-ref" placeholder="TT-2610-xxxxx"></div>
      </div>
      <p class="hint" style="margin-top:8px">样品费按口径不抵扣应付；不选采购单的钱会记为「未核销」，不会被悄悄抵到某张单上。超过该单未付余额会被拒绝（除非确认是预付款）。</p>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="sup-pay-save">登记这笔付款</button></div>`);
}

function supOrderOptions(supplierId, selectedId = '') {
  const os = (S.supOrders || []).filter(o => o.supplierId === supplierId && o.status !== 'cancelled');
  const head = `<option value="">不挂订单（登记为未核销）</option>`;
  return head + os.map(o =>
    `<option value="${esc(o.id)}"${selectedId === o.id ? ' selected' : ''}>${esc(o.poNo || o.id)} · 未付 ${supMoney(o.outstanding, o.currency)}</option>`).join('');
}

async function supSavePayment() {
  const supplierId = $('#sup-p-supplier')?.value;
  const amount = Number($('#sup-p-amount')?.value || 0);
  if (!supplierId) return toast('先选供应商', true);
  if (!(amount > 0)) return toast('金额要大于 0', true);
  const payload = {
    supplier_id: supplierId,
    order_id: $('#sup-p-order')?.value || undefined,
    amount,
    currency: ($('#sup-p-cur')?.value || '').toUpperCase(),
    kind: $('#sup-p-kind')?.value || 'balance',
    method: $('#sup-p-method')?.value || 'tt',
    paid_at: $('#sup-p-date')?.value || undefined,
    reference: $('#sup-p-ref')?.value || '',
  };
  try {
    const r = await api('/api/suppliers/payments', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    toast(r.applied ? '已登记并核销到采购单' : '已登记为未核销付款');
    S.supPayments = []; S.supOrders = []; S.supAp = null;
    await showSuppliers();
  } catch (e) { toast(e.message, true); }
}

/* 供应商详情：档案 + 该家的报价/采购单/付款三张小表 */
async function supPickSupplier(id) {
  const [qs, os, ps] = await Promise.all([
    api(`/api/suppliers/quotes?supplier_id=${encodeURIComponent(id)}&limit=20`),
    api(`/api/suppliers/orders?supplier_id=${encodeURIComponent(id)}&limit=20`),
    api(`/api/suppliers/payments?supplier_id=${encodeURIComponent(id)}&limit=20`),
  ]);
  const s = (S.suppliers || []).find(x => x.id === id) || {};
  const payable = os.items.reduce((a, o) => a + (o.status === 'cancelled' ? 0 : o.amount), 0);
  const paid = os.items.reduce((a, o) => a + (o.status === 'cancelled' ? 0 : o.paid), 0);
  showModal(`<div class="modal-head"><h2>${esc(s.name || id)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <span class="pill ${s.kind === 'both' ? 'blue' : ''}">${esc(SUP_KIND[s.kind] || '供应商')}</span>
        ${s.businessType ? `<span class="pill">${esc(SUP_BTYPE[s.businessType] || s.businessType)}</span>` : ''}
        ${s.qualityScore != null ? `<span class="pill green">背景分 ${s.qualityScore}</span>` : '<span class="pill">未评分</span>'}
      </div>
      <table class="table" style="margin-bottom:12px"><tbody>
        <tr><td>地点</td><td>${esc([s.city, s.country].filter(Boolean).join(' · ') || '—')}</td></tr>
        <tr><td>网站</td><td>${s.website ? esc(s.website) : '—'}</td></tr>
        <tr><td>联系</td><td>${esc([s.email, s.phone].filter(Boolean).join(' · ') || '—')}</td></tr>
        <tr><td>认证</td><td>${esc(s.certifications || '—')}</td></tr>
        <tr><td>采购额</td><td>${supMoney(s.orderAmount || payable, '')}　已付 ${supMoney(s.orderAmount ? s.orderAmount - (s.outstanding || 0) : paid, '')}　<b style="color:var(--red)">欠款 ${supMoney(s.outstanding || Math.max(payable - paid, 0), '')}</b></td></tr>
      </tbody></table>

      <div style="font-size:9px;color:var(--faint);letter-spacing:.06em;margin-bottom:4px">报价 ${qs.items.length} 张</div>
      ${qs.items.length ? `<table class="table" style="margin-bottom:10px"><tbody>
        ${qs.items.map(q => `<tr><td class="mono">${esc(q.quoteNo || q.id)}</td><td>${dateOnly(q.quoteDate)}</td>
          <td class="num">${esc(q.currency)}</td><td class="num">${q.lineCount} 行</td>
          <td>${q.expired ? '<span class="pill amber">已过期</span>' : `<span class="pill ${SUP_QUOTE_TONE[q.status] || ''}">${esc(SUP_QUOTE_STATUS[q.status] || q.status)}</span>`}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">还没有报价</p>'}

      <div style="font-size:9px;color:var(--faint);letter-spacing:.06em;margin-bottom:4px">采购单 ${os.items.length} 张</div>
      ${os.items.length ? `<table class="table" style="margin-bottom:10px"><tbody>
        ${os.items.map(o => `<tr><td class="mono">${esc(o.poNo || o.id)}</td><td>${dateOnly(o.orderDate)}</td>
          <td class="num">${supMoney(o.amount, o.currency)}</td>
          <td class="num">${o.outstanding > 0 ? `<b>${supMoney(o.outstanding, o.currency)}</b>` : '<span class="pill green">已清</span>'}</td>
          <td><span class="pill ${SUP_ORDER_TONE[o.status] || ''}">${esc(SUP_ORDER_STATUS[o.status] || o.status)}</span></td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">还没有采购单</p>'}

      <div style="font-size:9px;color:var(--faint);letter-spacing:.06em;margin-bottom:4px">付款 ${ps.items.length} 笔</div>
      ${ps.items.length ? `<table class="table"><tbody>
        ${ps.items.map(p => `<tr><td>${dateOnly(p.paidAt)}</td><td>${esc(SUP_PAY_KIND[p.kind] || p.kind)}</td>
          <td class="num">${supMoney(p.amount, p.currency)}</td>
          <td class="hint">${p.unapplied ? '未核销' : esc(p.poNo || '')}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">还没有付款</p>'}
    </div>
    <div class="modal-foot">
      <button class="btn" data-action="sup-quote-new" data-supplier="${esc(id)}">新建报价</button>
      <button class="btn" data-action="sup-order-new" data-supplier="${esc(id)}">新建采购单</button>
      <button class="btn primary" data-action="sup-pay-new" data-supplier="${esc(id)}">登记付款</button>
    </div>`);
}

/* 供应商中心自己的动作分发。放在这里而不是主分发器里，
   是为了让这一整块（含动作名）在一个地方看得完；动作名统一 sup- 前缀，不会和主分发器撞车。 */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (!action || !action.startsWith('sup-')) return;
  const guard = fn => Promise.resolve().then(fn).catch(err => toast(err.message, true));
  if (action === 'sup-tab') { S.supTab = el.dataset.tab; await guard(showSuppliers); }
  if (action === 'sup-refresh') { await guard(showSuppliers); }
  if (action === 'sup-search') { S.supQ = $('#sup-q')?.value || ''; await guard(showSuppliers); }
  if (action === 'sup-clear') { S.supQ = ''; await guard(showSuppliers); }
  if (action === 'sup-new') supSupplierModal();
  if (action === 'sup-save') supSaveSupplier();
  if (action === 'sup-open') await guard(() => supPickSupplier(el.dataset.id));
  if (action === 'sup-quote-new') await guard(() => supQuoteModal(el.dataset.supplier || ''));
  if (action === 'sup-quote-save') supSaveQuote();
  if (action === 'sup-order-new') await guard(() => supOrderModal(el.dataset.supplier || ''));
  if (action === 'sup-order-save') supSaveOrder();
  if (action === 'sup-pay-new') await guard(() => supPayModal('', '', ''));
  if (action === 'sup-pay-for') await guard(() => supPayModal(el.dataset.supplier || '', el.dataset.order || '', el.dataset.amount || ''));
  if (action === 'sup-pay-save') supSavePayment();
  if (action === 'sup-line-add') {
    const tb = $('#sup-lines tbody');
    if (tb) tb.insertAdjacentHTML('beforeend', el.dataset.kind === 'order' ? supOrderLineRowHtml() : supLineRowHtml());
  }
  if (action === 'sup-line-del') el.closest('tr')?.remove();
  if (action === 'sup-pick') {
    S.supPick = el.dataset.key;
    S.supAi = null;
    S.supQty = Number($('#sup-qty')?.value || 0);
    await guard(showSuppliers);
  }
  if (action === 'sup-compare') await guard(supRunCompare);
  if (action === 'sup-ai') await guard(supRunAi);
  if (action === 'sup-ap-toggle') { S.supApAll = !S.supApAll; await guard(showSuppliers); }
});

/* 付款弹窗里换供应商时，采购单下拉要跟着换 —— 否则会有人把 A 厂的付款挂到 B 厂的单上。 */
document.addEventListener('change', e => {
  if (e.target?.id !== 'sup-p-supplier') return;
  const sel = $('#sup-p-order');
  if (sel) sel.innerHTML = supOrderOptions(e.target.value, '');
});

const SHIP_OR_PIPE = (stage) => ({ discovery: '发现', quoting: '报价中', sampling: '打样', negotiating: '谈判', won: '已成交', lost: '丢单' }[stage] || stage);

/* ------------------------------------------------------------------ 设置 ---
 * 规格 5.15。只放"改完能验证"的项。没做的（端云同步冲突、设备列表、AI 额度）
 * 明确列在页面底部，不放灰色开关充数——一个点不动的开关比没有更糟。
 */
async function showSettings() {
  setView('settings', '设置');
  const d = await api('/api/settings');
  S.settings = d;
  const t = d.tenant;
  const src = d.sources || {};
  const roleCn = r => roleName(r);

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>设置</h1><p>公司信息与默认值、团队与权益、数据源状态、会话安全。改动即时生效，写库前会校验格式。</p></div>
    </div>

    <div class="grid grid-top">
      <div class="card">
        <div class="card-head"><h2>公司信息</h2><span class="hint">影响报价抬头、报表币种与时间显示</span></div>
        <div style="padding:12px 14px">
          <div class="form-row">
            <div class="field"><label>公司名称</label><input id="st-name" value="${esc(t.name)}"></div>
            <div class="field"><label>套餐</label><input value="${esc(t.plan)}" disabled></div>
          </div>
          <div class="form-row">
            <div class="field"><label>默认币种</label><select id="st-currency">${ccyOptions(t.currency)}</select></div>
            <div class="field"><label>语言</label><select id="st-locale"><option value="zh-CN" ${t.locale === 'zh-CN' ? 'selected' : ''}>简体中文</option><option value="en" ${t.locale === 'en' ? 'selected' : ''}>English</option></select></div>
            <div class="field"><label>时区</label><select id="st-timezone">${['Asia/Shanghai', 'Asia/Tokyo', 'Europe/Berlin', 'America/New_York', 'UTC'].map(z => `<option ${t.timezone === z ? 'selected' : ''}>${z}</option>`).join('')}</select></div>
          </div>
          <div class="form-row">
            <div class="field"><label>品牌色</label><input id="st-brand" value="${esc(t.brand_color)}" placeholder="#0f6b57"></div>
            <div class="field"><label>Logo 地址</label><input id="st-logo" value="${esc(t.logo_url)}" placeholder="https://..."></div>
          </div>
          <p class="hint">时区目前只影响界面上的日期显示；「今天」的截止判定仍按服务器时间，改成业务时区需要把所有窗口计算统一改写（已记在待办）。</p>
          <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="settings-save">保存</button></div>
        </div>
      </div>

      <div class="col">
        <div class="card">
          <div class="card-head"><h2>团队与权益</h2><span class="hint">${d.seats.used} 个活跃账号</span></div>
          <div style="padding:12px 14px">
            ${d.members.map(m => `<div class="set-row"><b>${esc(roleCn(m.role))}</b><span>${m.count} 人 · ${m.permissions} 项权限</span></div>`).join('') || '<p class="hint">还没有成员</p>'}
            <div class="actions" style="margin-top:10px"><button class="btn small" data-action="open-view" data-view="org">去组织与权限管理</button></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>数据源</h2><span class="hint">只显示真实就绪度</span></div>
          <div style="padding:12px 14px">
            <div class="set-row"><b>邮件发送</b><span>${src.mail?.ready ? `已配置 · ${esc(src.mail.host)} · ${esc(src.mail.from || '')}` : '未配置（报价邮件与通知不会发出）'}</span></div>
            <div class="set-row"><b>企业库同步</b><span>${src.gpi?.last_sync_at ? '最近同步 ' + fmtTime(src.gpi.last_sync_at) : '未接入（按指示不读 本地客户库 企业数据）'}</span></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>安全</h2><span class="hint">${d.sessionTotal ?? (d.sessions || []).length} 个活跃会话</span></div>
          <div style="padding:12px 14px">
            ${(d.sessions || []).slice(0, 6).map(s => `<div class="set-row"><b>${esc(s.name || s.email)}${s.current ? ' <em class="set-cur">当前</em>' : ''}</b><span>${esc(s.email)} · 登录 ${fmtTime(s.created_at)} · 到期 ${dateOnly(s.expires_at)}</span></div>`).join('') || '<p class="hint">没有活跃会话</p>'}
            ${d.sessionTotal > (d.sessions || []).length ? `<p class="hint">只列最近 ${(d.sessions || []).length} 条，共 ${d.sessionTotal} 条</p>` : ''}
            <div class="actions" style="margin-top:10px"><button class="btn small" data-action="settings-password">修改密码</button><button class="btn small danger" data-action="settings-revoke">下线其他所有设备</button></div>
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>公司抬头（出口商主体）</h2><span class="hint">PI / CI / 合同 / 报关单上的卖方信息全部取自这里</span></div>
      <div style="padding:12px 14px">
        ${(() => {
          const lh = t.letterhead || {};
          const miss = t.letterheadReady || [];
          const bankMiss = miss.filter(x => /^bank_/.test(x.key));
          return `
          ${miss.length
            ? `<div class="sync-note" style="margin-bottom:10px">还没填：${miss.map(x => `<b>${esc(x.label)}</b>`).join('、')}${bankMiss.length ? '<div style="margin-top:4px">收款账户缺项时 PI 的 BANK INFORMATION 块会是空的 —— 客户拿不到账号就不会打定金。</div>' : ''}</div>`
            : `<div class="sync-note" style="margin-bottom:10px">抬头齐了：报价单、PI、合同、报关单都能自动带出卖方信息与银行账户。</div>`}
          <div class="form-row">
            <div class="field"><label>出口商全称（单证用）</label><input id="lh-legal-name" value="${esc(lh.legal_name || '')}" placeholder="义乌 XX 进出口有限公司"></div>
            <div class="field"><label>纳税人识别号</label><input id="lh-tax-id" value="${esc(lh.tax_id || '')}" placeholder="91330782XXXXXXXXXX"></div>
            <div class="field"><label>海关注册编码</label><input id="lh-customs-code" value="${esc(lh.customs_code || '')}" placeholder="报关单「境内发货人」用"></div>
          </div>
          <div class="form-row">
            <div class="field" style="flex:2 1 320px"><label>详细地址</label><input id="lh-address" value="${esc(lh.address || '')}" placeholder="北苑街道机场路 588 号 3 号楼"></div>
            <div class="field"><label>城市</label><input id="lh-city" value="${esc(lh.city || '')}"></div>
            <div class="field"><label>省 / 州</label><input id="lh-province" value="${esc(lh.province || '')}"></div>
          </div>
          <div class="form-row">
            <div class="field"><label>邮编</label><input id="lh-postcode" value="${esc(lh.postcode || '')}"></div>
            <div class="field"><label>国家</label><input id="lh-country" value="${esc(lh.country || '')}" placeholder="中国"></div>
            <div class="field"><label>国家代码</label><input id="lh-country-code" value="${esc(lh.country_code || '')}" maxlength="2" placeholder="CN" style="text-transform:uppercase"></div>
          </div>
          <div class="form-row">
            <div class="field"><label>电话</label><input id="lh-phone" value="${esc(lh.phone || '')}" placeholder="+86 579 8888 0000"></div>
            <div class="field"><label>邮箱</label><input id="lh-email" value="${esc(lh.email || '')}" placeholder="sales@example.com"></div>
            <div class="field"><label>官网</label><input id="lh-website" value="${esc(lh.website || '')}" placeholder="https://"></div>
          </div>

          <div class="sec-title" style="margin:14px 0 8px;font-weight:700">收款账户（印在 PI 的 BANK INFORMATION 块）</div>
          <div class="form-row">
            <div class="field"><label>收款人 / Account Name</label><input id="lh-bank-account-name" value="${esc(lh.bank_account_name || '')}" placeholder="须与合同主体一致"></div>
            <div class="field"><label>开户行 / Bank</label><input id="lh-bank-name" value="${esc(lh.bank_name || '')}" placeholder="Bank of China, Yiwu Branch"></div>
            <div class="field"><label>账号 / Account No.</label><input id="lh-bank-account" value="${esc(lh.bank_account || '')}"></div>
          </div>
          <div class="form-row">
            <div class="field"><label>SWIFT / BIC</label><input id="lh-bank-swift" value="${esc(lh.bank_swift || '')}" placeholder="8 或 11 位，如 BKCHCNBJ950"></div>
            <div class="field" style="flex:2 1 320px"><label>开户行地址</label><input id="lh-bank-address" value="${esc(lh.bank_address || '')}"></div>
          </div>
          <p class="hint">SWIFT 写错的代价是把钱打到不存在的路径上，所以这里会校验位数。填不满也可以存，只是 PI 上这几行会是空的。</p>

          <div class="form-row" style="margin-top:8px">
            <div class="field"><label>签字人</label><input id="lh-signatory" value="${esc(lh.signatory || '')}" placeholder="打印在 Signatory 一行，也用于邮件落款"></div>
            <div class="field" style="flex:2 1 320px"><label>页脚补充条款</label><input id="lh-note" value="${esc(lh.letterhead_note || '')}" placeholder="如：本报价以人民币结算，汇率按付款日中间价"></div>
          </div>
          <div class="actions" style="margin-top:10px">
            <button class="btn primary" data-action="settings-save">保存抬头</button>
            <button class="btn" data-action="lh-preview">按此抬头生成一张 PI 预览</button>
          </div>`;
        })()}
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>当前角色的权限</h2><span class="hint">${esc(roleCn(d.me.role))} · ${(d.me.permissions || []).length} / ${d.catalog.length} 项</span></div>
      <div style="padding:12px 14px" class="perm-chips">
        ${d.catalog.map(p => `<span class="pill ${(d.me.permissions || []).includes(p.key) ? 'green' : ''}">${esc(p.label)}</span>`).join('')}
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>尚未实现</h2><span class="hint">列出来而不是做成点不动的开关</span></div>
      <ul class="set-todo">${(d.notImplemented || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>
  </div>`;
}

async function saveSettingsForm() {
  const v = id => ($(id)?.value || '').trim();
  try {
    await api('/api/settings', { method: 'PATCH', body: JSON.stringify({
      name: v('#st-name'), currency: v('#st-currency'), locale: v('#st-locale'),
      timezone: v('#st-timezone'), brand_color: v('#st-brand'), logo_url: v('#st-logo'),
      /* 抬头一并提交。空串是有意义的 —— 用户清掉一个字段要能生效，
         所以后端按「传了就写」处理，不做"空值忽略"。 */
      legal_name: v('#lh-legal-name'), tax_id: v('#lh-tax-id'), customs_code: v('#lh-customs-code'),
      address: v('#lh-address'), city: v('#lh-city'), province: v('#lh-province'),
      postcode: v('#lh-postcode'), country: v('#lh-country'), country_code: v('#lh-country-code'),
      phone: v('#lh-phone'), email: v('#lh-email'), website: v('#lh-website'),
      bank_account_name: v('#lh-bank-account-name'), bank_name: v('#lh-bank-name'),
      bank_account: v('#lh-bank-account'), bank_swift: v('#lh-bank-swift'), bank_address: v('#lh-bank-address'),
      signatory: v('#lh-signatory'), letterhead_note: v('#lh-note'),
    }) });
    toast('设置已保存');
    await showSettings();
  } catch (e) { toast(e.message, true); }
}

/* 用当前抬头直接打一张空的 PI。
   填完抬头最该做的事是"看一眼打出来长什么样"—— 不然客户那边才发现银行名
   拼错、地址串行，就得重发一遍 PI，客户还得重新确认。 */
async function letterheadPreview() {
  try {
    toast('正在生成 PI 预览…');
    const r = await api('/api/documents/export', { method: 'POST', body: JSON.stringify({
      type: 'pi',
      data: {
        pi_no: 'PREVIEW', date: new Date().toISOString().slice(0, 10),
        buyer: 'PREVIEW BUYER LTD.', currency: 'USD', incoterm: 'FOB',
        lines: [{ description: 'Sample line for letterhead preview', qty: 1, unit: 'PCS', unit_price: 0 }],
      },
    }) });
    const bin = atob(r.pdf_base64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
    window.open(url, '_blank');
  } catch (e) { toast(e.message, true); }
}

async function revokeSessions() {
  if (!confirm('下线后其他设备需要重新登录，确定吗？')) return;
  try {
    const r = await api('/api/settings/sessions/revoke', { method: 'POST', body: '{}' });
    toast(`已下线 ${r.revoked} 个会话`);
    await showSettings();
  } catch (e) { toast(e.message, true); }
}

/* 修改密码：本地模式种子账号统一是 PetInOS!2026，登录后应尽快改成自己的。 */
function changePasswordModal() {
  showModal(`<div class="modal-head"><h2>修改密码</h2><button class="close" data-action="close-modal">×</button></div>
    <div style="padding:14px">
      <label>当前密码<input id="cp-current" type="password" placeholder="当前密码"></label>
      <label>新密码<input id="cp-new" type="password" placeholder="新密码（至少 8 位）"></label>
      <p class="hint" style="margin-top:8px">改完后其他设备上的登录会失效，需要重新登录。</p>
      <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="settings-password-save">保存</button></div>
    </div>`);
}

async function savePassword() {
  const current = ($('#cp-current')?.value || '');
  const next = ($('#cp-new')?.value || '');
  if (!current || !next) { toast('当前密码和新密码都要填', true); return; }
  try {
    await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
    closeModal();
    toast('密码已修改，其他设备已下线');
  } catch (e) { toast(e.message, true); }
}

/* ─────────────────────────── 订单流程（Deal Flow）───────────────────────
   一条报价从选品走到提单的全过程，17 个环节。
   数据全在服务端 /api/flow/:quoteId 判定好，这里只负责画：
   - 每一步给 state（done / current / todo）+ 证据 + 一个动作按钮
   - 顶部单独一栏 warnings 放"账对不上"的问题，不混进待办
   前端不做任何"猜"，否则页面和服务端两套判断迟早会打架。 */
const FLOW_STATE = {
  done:    { dot: '✓', label: '已完成', cls: 'done' },
  current: { dot: '●', label: '进行中', cls: 'current' },
  todo:    { dot: '',  label: '未开始', cls: 'todo' },
};

async function showFlow(quoteId) {
  setView('flow', '订单流程', '订单中心');
  if (!quoteId) { toast('缺报价号', true); return showQuotes(); }
  S.flowQuote = quoteId;
  const d = await api(`/api/flow/${encodeURIComponent(quoteId)}`);
  const q = d.quote;
  const p = d.progress;
  $('#view').innerHTML = `<div class="page">
    <button class="back" data-action="flow-back">← 返回报价</button>
    <div class="page-head"><div>
      <div class="detail-head"><h1>${esc(q.company_name)}</h1>
        <span class="pill green">${esc(q.incoterm || '—')}</span>
        <span class="pill">${esc(q.currency)} ${Number(q.total).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
        <span class="pill">${esc(statusLabel(q.status))}</span></div>
      <p>${esc(q.id)} · 版本 v${q.version} · 有效期 ${esc(dateOnly(q.valid_until) || '未填')} · 毛利 ${pct(q.margin_pct)}</p>
    </div><div class="actions"><button class="btn" data-action="flow-refresh" data-id="${esc(q.id)}">刷新</button><button class="btn" data-action="open-quote" data-id="${esc(q.id)}">打开报价单</button></div></div>

    <div class="flow-summary">
      <div class="flow-bar"><i style="width:${p.pct}%"></i></div>
      <div class="flow-summary-num"><b>${p.done}</b> / ${p.total} 步完成 · ${p.pct}%
        ${d.current ? ` · 下一步：<b>${esc(flowLabel(d, d.current))}</b>` : ' · 全部完成 ✅'}</div>
      <div class="flow-summary-pay">已收 <b>${moneyIn(d.payment.received, q.currency)}</b> / ${moneyIn(d.payment.total, q.currency)}
        （${(d.payment.pct * 100).toFixed(0)}%）
        ${d.payment.source === 'production_order' ? '<span class="hint">· 金额来自生产单登记</span>' : d.payment.source === 'none' ? '<span class="hint">· 无回款记录</span>' : ''}</div>
    </div>

    ${(d.warnings || []).length ? `<div class="flow-warn"><b>数据对不上，先核这几处</b><ul>${d.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}

    <ol class="flow-list">
      ${d.steps.map((s, i) => {
        const st = FLOW_STATE[s.state] || FLOW_STATE.todo;
        return `<li class="flow-step ${st.cls}${s.key === d.current ? ' is-next' : ''}">
          <div class="flow-dot">${st.dot || (i + 1)}</div>
          <div class="flow-body">
            <div class="flow-title"><b>${esc(s.label)}</b>
              ${s.key === d.current ? '<span class="pill amber">下一步</span>' : ''}
              <span class="hint">${st.label}</span></div>
            <div class="flow-sum">${esc(s.summary)}</div>
            ${(s.evidence || []).length ? `<div class="flow-ev">${s.evidence.map(ev =>
              `<span>${esc(ev.text)}${ev.amount !== undefined && ev.amount !== null ? ` · ${Number(ev.amount).toFixed(2)}` : ''}${ev.date ? ` · ${esc(dateOnly(ev.date))}` : ''}</span>`).join('')}</div>` : ''}
            ${s.action ? `<div class="flow-act"><button class="btn small${s.key === d.current ? ' primary' : ''}" data-action="flow-go" data-view="${esc(s.action.view)}">${esc(s.action.label)}</button></div>` : ''}
          </div>
        </li>`;
      }).join('')}
    </ol>
    <p class="hint" style="margin-top:12px">流程只认硬证据：查不到单据/回款/记录的那一步一律不算完成。若某步确实做了但系统里没有，去对应页面补录，而不是在这里点过。</p>
  </div>`;
}

function flowLabel(d, key) {
  const s = (d.steps || []).find(x => x.key === key);
  return s ? s.label : key;
}

/* 状态中文：报价单上用的是英文 state，这里必须与列表页同一套词。 */
function statusLabel(s) {
  return ({
    draft: '草稿', pending_approval: '待审批', approved: '已批准', rejected: '已否决',
    feedback: '客户有反馈', po_confirmed: '客户已下 PO', won: '已成交', lost: '已丢单',
  })[String(s)] || String(s || '');
}

async function showQuotes() {
  setView('quotes', '报价');
  await loadBase();
  const open = S.quotes.filter(q => !['approved', 'rejected'].includes(q.status));
  const avg = S.quotes.length ? S.quotes.reduce((a, q) => a + Number(q.margin_pct), 0) / S.quotes.length : 0;
  const high = S.risks.filter(r => r.status === 'open' && r.severity === 'high').length;
  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>报价</h1><p>确定性计价 + 版本 + 审批。当前是 mock 核心，所有写操作走模拟 PetIn API。</p></div>
      <div class="actions">${S.role==='admin'?'<button class="btn" data-action="mail-settings">邮件设置</button>':''}<button class="btn" data-action="refresh">刷新</button><button class="btn primary" data-action="new-quote">新建报价</button></div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>进行中报价</span><b>${open.length}</b><small>草稿 / 待审批</small></div>
      <div class="kpi"><span>待审批</span><b>${S.quotes.filter(q => q.status === 'pending_approval').length}</b><small>价格闸门</small></div>
      <div class="kpi"><span>平均毛利</span><b>${pct(avg)}</b><small>目标 24% · 底线 20%</small></div>
      <div class="kpi"><span>高风险</span><b style="color:${high ? 'var(--red)' : 'inherit'}">${high}</b><small>交付 / 毛利 / 单证</small></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>全部报价</h2><span class="hint">${S.quotes.length} 条</span></div>
      ${S.quotes.length ? `<table class="table"><thead><tr><th>报价号</th><th>客户</th><th>贸易术语</th><th class="num">总额</th><th class="num">毛利</th><th>状态</th><th>版本</th><th>有效期</th><th></th></tr></thead><tbody>
        ${S.quotes.map(q => `<tr class="clickable" data-action="open-quote" data-id="${esc(q.id)}">
          <td class="mono">${esc(q.id)}</td><td><b>${esc(q.company_name)}</b> <span class="hint">${esc(q.country_code)}</span></td>
          <td>${esc(q.incoterm)}</td><td class="num">${moneyIn(q.total, q.currency)}</td>
          <td class="num" style="color:${Number(q.margin_pct) < 20 ? 'var(--red)' : Number(q.margin_pct) < 24 ? 'var(--amber)' : 'var(--brand)'}">${pct(q.margin_pct)}</td>
          <td>${statusPill(q.status)}</td><td>v${q.version}</td><td class="hint">${esc(dateOnly(q.valid_until))}</td>
          <td><button class="btn small" data-action="flow-open" data-id="${esc(q.id)}" title="看这条报价走到哪一步了">流程</button></td>
        </tr>`).join('')}
      </tbody></table>` : `<div class="empty"><b>还没有报价</b>从一家 本地客户库 客户开始，建第一版报价。</div>`}
    </div>
  </div>`;
}

async function openQuote(id) {
  setView('quotes', '报价详情');
  if (!S.quoteProducts) S.quoteProducts = (await api('/api/products')).items;
  const detail = await api(`/api/quotes/${encodeURIComponent(id)}`);
  /* 门户单独取：没分享给客户的报价也要能打开详情，不能因为这里 409 就整页失败 */
  S.portal = await api(`/api/quotes/${encodeURIComponent(id)}/portal`).catch(e => ({ error: e.message, shared: false, messages: [], changes: [], catalogs: [] }));
  S.selected = id;
  S.detail = detail;
  S.skillOutput = null;
  renderQuote();
}

function renderQuote() {
  const { quote, lines, versions, approvals = [], approval, risks, terms = {}, documents = [], production = [] } = S.detail;
  /* 整页的金额都按这张单的币种出，别在 30 多处逐个改，也别忘了某一处 */
  const money = n => moneyIn(n, quote.currency);
  const editable = ['draft', 'revising'].includes(quote.status);
  const margin = Number(quote.margin_pct);
  const warn = margin < 24;
  const current = approvals.find(a => a.status === 'pending') || null;
  const pending = quote.status === 'pending_approval' && !!current;
  const canApprove = !!current && (S.role === 'admin' || S.role === current.required_role);
  const canRun = S.skills.find(s => s.id === 'quote-pro')?.status === 'enabled';

  $('#view').innerHTML = `<div class="page">
    <button class="back" data-action="back-quotes">← 返回报价列表</button>
    <div class="page-head">
      <div>
        <div class="detail-head"><h1>${esc(quote.id)}</h1>${statusPill(quote.status)}<span class="pill">v${quote.version}</span></div>
        <p>${esc(quote.company_name)} · ${esc(quote.country)} · ${esc(quote.incoterm)} · ${esc(quote.currency)} · 有效期 ${esc(dateOnly(quote.valid_until))}</p>
        ${quote.fx_rate ? `<p class="hint">汇率（开单时冻结）：1 ${esc(quote.currency)} = ${Number(quote.fx_rate).toFixed(4)} ${esc(quote.fx_base)} · ${esc(dateOnly(quote.fx_as_of))} · ${esc(quote.fx_source || '')}</p>` : `<p class="hint" style="color:var(--amber)">这张单没有冻结汇率，折合本位币金额不可复现，建议重新保存一次</p>`}
      </div>
      <div class="actions">
        ${editable ? `<button class="btn" data-action="save-quote">保存新版本</button>` : ''}
        ${editable ? `<button class="btn primary" data-action="submit-quote">提交审批</button>` : ''}
        ${pending ? `<button class="btn danger" data-action="reject-quote" ${canApprove ? '' : 'disabled'}>拒绝</button>` : ''}
        ${pending ? `<button class="btn primary" data-action="approve-quote" ${canApprove ? '' : 'disabled'}>${canApprove ? '审批通过' : `需 ${roleName(current.required_role)} 审批`}</button>` : ''}
        ${pending && !canApprove ? `<button class="btn" data-action="switch-role" data-role="${current.required_role}">切换为 ${roleName(current.required_role)}</button>` : ''}
        ${quote.status === 'approved' ? `<button class="btn primary" data-action="send-quote">发送报价</button>` : ''}
        ${['approved','sent','feedback'].includes(quote.status) ? `<button class="btn" data-action="share-quote">客户确认链接</button><button class="btn" data-action="email-quote">发送报价邮件</button>` : ''}
        ${['sent','feedback'].includes(quote.status) ? `<button class="btn" data-action="quote-feedback">记录客户反馈</button>` : ''}
        ${['approved','sent','feedback','po_confirmed'].includes(quote.status) ? `<button class="btn" data-action="revise-quote">发起修订</button>` : ''}
        ${['approved','sent','po_confirmed'].includes(quote.status) ? `<button class="btn" data-action="quote-doc">生成 PI/PO</button>` : ''}
        ${['approved','sent','po_confirmed'].includes(quote.status) && !production.length ? `<button class="btn" data-action="quote-production">确认生产单</button>` : ''}
        <button class="btn" data-action="quote-pdf">预览 / 下载 PDF</button>
        <button class="btn" data-action="quote-sample" data-id="${esc(quote.id)}" data-line="0">寄样</button>
        <button class="btn" data-action="open-playbook" data-id="quote-review" data-case-type="quote" data-case-id="${esc(quote.id)}">报价体检</button>
        ${canRun ? `<button class="btn" data-action="run-skill">运行报价技能</button>` : `<button class="btn" disabled>报价技能已停用</button>`}
      </div>
    </div>
    <div class="grid">
      <div class="col">
        <div class="card">
          <div class="card-head"><h2>报价明细</h2><span class="hint">${editable ? '可编辑，保存后生成新版本' : '已提交，只读'}</span></div>
          <table class="table line-table" id="lines"><thead><tr><th style="width:44px"></th><th style="width:110px">SKU</th><th>产品</th><th class="num" style="width:80px">数量</th><th class="num" style="width:78px">成本</th><th class="num" style="width:78px">单价</th><th class="num" style="width:90px">小计</th><th></th></tr></thead><tbody>
            ${lines.map((l, i) => `<tr>
              <td>${l.image_url?`<img class="product-thumb" src="${esc(l.image_url)}" alt="">`:'<div class="thumb-fallback">P</div>'}</td>
              <td><input data-k="sku" value="${esc(l.sku)}" ${editable ? '' : 'disabled'}></td>
              <td><input data-k="product" value="${esc(l.product)}" ${editable ? '' : 'disabled'}><div class="hint">MOQ ${Number(l.moq||1)} · MOA ${l.moa?money(l.moa):'—'} · ${esc(l.specs||'')}</div></td>
              <td class="num"><input data-k="qty" type="number" min="1" value="${l.qty}" ${editable ? '' : 'disabled'}></td>
              <td class="num"><input data-k="unitCost" type="number" step="0.01" min="0" value="${l.unit_cost}" ${editable ? '' : 'disabled'}>${l.cost_basis === 'retail_imported' ? '<div class="hint" style="color:var(--amber)" title="该成本来自零售价导入，不是采购成本；本行毛利不可当真">零售价</div>' : ''}</td>
              <td class="num"><input data-k="unitPrice" type="number" step="0.01" min="0" value="${l.unit_price}" ${editable ? '' : 'disabled'}></td>
              <td class="num sub">${money(l.qty * l.unit_price)}</td>
              <td>${editable ? '<button class="btn small" data-action="remove-line">×</button>' : ''}<button class="btn small" data-action="quote-sample" data-id="${esc(quote.id)}" data-line="${i}" title="按这一行寄样，客户与 SKU 自动带入">寄样</button></td>
            </tr>`).join('')}
          </tbody></table>
          ${editable ? `<div style="padding:8px 14px"><button class="btn small" data-action="quote-add-product">+ 从商品中台添加</button><button class="btn small" data-action="add-line">+ 手工行</button></div>` : ''}
          <div class="totals"><span>合计 <b id="edit-total">${money(quote.total)}</b></span><span>总成本 <b id="edit-cost">${money(quote.cost_total)}</b></span><span>毛利率 <b id="edit-margin" style="color:${warn ? 'var(--amber)' : 'var(--brand)'}">${pct(margin)}</b></span></div>
          ${warn ? `<div class="warnbar">⚠ 毛利 ${pct(margin)} 低于目标 24%；低于 20% 会触发高风险，提交后需审批。</div>` : ''}
        </div>

        <div class="card">
          <div class="card-head"><h2>报价技能输出</h2><span class="pill ${canRun ? 'green' : ''}">${canRun ? 'quote-pro 已启用' : '已停用'}</span></div>
          ${S.skillOutput ? renderSkillOutput(S.skillOutput) : `<div class="empty" style="padding:22px"><b>还没有运行</b>点右上角"运行报价技能"，检查总额/毛利/有效期并给出提价建议。</div>`}
        </div>
      </div>

      <div class="col">
        <div class="card">
          <div class="card-head"><h2>审批链</h2>${current ? approvalPill(current.status) : approval ? approvalPill(approval.status) : '<span class="hint">未提交</span>'}</div>
          ${approvals.length ? approvals.map(a => `<div class="approval-line ${a.status === 'approved' ? 'done' : a.status === 'pending' ? 'current' : ''}">
            <div class="step">${a.status === 'approved' ? '✓' : a.step}</div>
            <div><b>${roleName(a.required_role)} · 第 ${a.step}/${a.total_steps} 步</b>
              <p>${a.status === 'approved' ? `已通过 · ${esc(a.approved_by || '')} · ${fmtTime(a.decided_at)}` : a.status === 'pending' ? `待 ${roleName(a.required_role)} 审批 · 申请人 ${esc(a.requested_by)}` : a.status === 'rejected' ? `已拒绝 · ${esc(a.approved_by || '')}` : '已取消'}</p>
            </div>
          </div>`).join('') : `<div style="padding:12px 14px;font-size:10px;color:var(--muted)">毛利 ≥24% 自动通过；20–24% 需销售总监；&lt;20% 需销售总监 + 财务。</div>`}
          ${pending && !canApprove ? `<div class="role-hint">当前角色是 ${roleName(S.role)}；这一步需要 ${roleName(current.required_role)}。点上方"切换为 ${roleName(current.required_role)}"即可。</div>` : ''}
          ${pending && canApprove ? `<div class="role-hint" style="background:var(--brand-soft);color:var(--brand)">当前角色是 ${roleName(S.role)}，可以审批这一步。</div>` : ''}
        </div>

        <div class="card">
          <div class="card-head"><h2>风险</h2><span class="hint">${risks.filter(r => r.status === 'open').length} 个 open</span></div>
          ${risks.length ? risks.map(r => `<div class="risk-row"><i class="dot ${esc(r.severity)}"></i><div><b>${esc(r.code)}</b><p>${esc(r.reason)}</p></div><span class="pill ${r.status === 'resolved' ? 'green' : r.severity === 'high' ? 'red' : 'amber'}">${r.status === 'resolved' ? '已解决' : r.severity}</span></div>`).join('') : `<div class="empty" style="padding:20px">暂无风险</div>`}
        </div>

        <div class="card">
          <div class="card-head"><h2>报价流程 / 单证</h2><span class="hint">付款 + 生产 + 物流</span></div>
          <div style="padding:12px 14px;font-size:11px;line-height:1.9">
            <div><b>付款方式</b>：${esc(terms.payment_terms || terms.payment_method || '未设置')}</div>
            <div><b>生产周期</b>：${Number(terms.production_lead_time||30)} 天</div>
            <div><b>测试要求</b>：${esc(terms.testing_requirements || '未设置')}</div>
            <div><b>发送</b>：${terms.sent_at?fmtTime(terms.sent_at):'未发送'} · <b>反馈</b>：${terms.feedback?esc(terms.feedback.slice(0,80)):'—'}</div>
            ${production.length?productionBlock(production, quote):''}
            <div style="margin-top:8px"><b>单证</b> ${documents.length?documents.map(d=>docPillHtml(d)).join(' '):'<span class="hint">暂无</span>'}</div>
            ${['approved','sent','po_confirmed'].includes(quote.status)?`<button class="btn small" style="margin-top:8px" data-action="quote-doc">+ 添加 PO/PI/托书</button>`:''}
          </div>
        </div>

        ${acceptanceCard()}
        ${clientDecisionsCard()}

        ${portalCard()}

        <div class="card">
          <div class="card-head"><h2>版本</h2><span class="hint">${versions.length}</span></div>
          ${versions.map(v => `<div class="version-row"><div><b>v${v.version}</b> · ${pct(v.margin_pct)} ${v.version === quote.version ? '<span class="pill green" style="margin-left:4px">当前</span>' : ''}</div><span>${money(v.total)} <button class="btn small" data-action="diff-version" data-version="${v.version}">对比</button>${v.version !== quote.version ? `<button class="btn small" data-action="restore-version" data-version="${v.version}">恢复</button>` : ''}</span></div>`).join('') || '<div class="empty" style="padding:18px">暂无版本</div>'}
        </div>
      </div>
    </div>
  </div>`;
  bindLineInputs();
}

/* 客户确认留痕：接受的是哪一版、当时什么条款、PO 号谁填的。
   以前这里只有一个"已确认"的徽章 —— 而版本来回改过之后，
   业务会以为"当前这版已经谈定了"，其实客户确认的是两版之前的价。 */
const ACC_SOURCE = { portal: '客户在门户确认', sales: '业务代客登记' };
const ACC_PO_SOURCE = { customer: '客户在门户填写', sales: '业务补录', none: '未提供' };
function acceptanceCard() {
  const q = S.detail?.quote || {};
  const a = S.detail?.acceptance || null;
  const canRecord = ['admin', 'manager', 'sales'].includes(S.role);
  if (!a) {
    return `<div class="card">
      <div class="card-head"><h2>客户确认</h2><span class="hint">还没有确认记录</span></div>
      <div class="empty" style="padding:20px">
        客户在门户点「确认接受」后，这里会记下他接受的是哪一版、当时什么条款、PO 号。
        ${canRecord ? '线下（邮件/电话）确认的，用「代客登记」并写明依据 —— 那条记录会标明是业务代录的，不会被当成客户自己点的。' : ''}
      </div>
      ${canRecord ? `<div style="padding:0 14px 12px"><button class="btn small" data-action="accept-manual">代客登记确认</button></div>` : ''}
    </div>`;
  }
  const stale = Number(a.version) < Number(q.version);
  const po = a.po_no
    ? `<b class="mono">${esc(a.po_no)}</b> <span class="hint">${esc(ACC_PO_SOURCE[a.po_source] || a.po_source)}${a.po_recorded_by ? ` · ${esc(a.po_recorded_by)}` : ''}${a.po_recorded_at ? ` · ${fmtTime(a.po_recorded_at)}` : ''}</span>`
    : `<span style="color:var(--amber)">未提供</span> <span class="hint">客户确认时没给 PO 号</span>`;
  const snap = a.snapshot || {};
  const t = snap.terms || {};
  return `<div class="card">
    <div class="card-head"><h2>客户确认</h2><span class="pill green">${esc(ACC_SOURCE[a.source] || a.source)}</span></div>
    ${stale ? `<div class="warnbar" style="margin:0 14px 10px">⚠ 客户确认的是 <b>v${Number(a.version)}</b>，当前已经是 <b>v${Number(q.version)}</b>。改版后的价格与条款客户没有确认过，出单前需要重新确认。</div>` : ''}
    <div style="padding:12px 14px;font-size:11px;line-height:1.95">
      <div><b>确认时间</b>：${fmtTime(a.accepted_at)} · <b>确认人</b>：${esc(a.accepted_by || '—')}${a.customer_name ? ` · ${esc(a.customer_name)}` : ''}</div>
      <div><b>接受的版本</b>：v${Number(a.version)} · <b>总价</b>：${moneyIn(a.total, String(a.currency || q.currency || '').trim())}</div>
      <div><b>PO</b>：${po} ${canRecord ? `<button class="btn small" data-action="accept-po">${a.po_no ? '改 PO' : '补录 PO'}</button>` : ''}</div>
      <div><b>当时条款</b>：${esc(snap.incoterm || q.incoterm || '—')} · 付款 ${esc(t.payment_terms || '—')} · 交期 ${Number(t.production_lead_time || 30)} 天${t.testing_requirements ? ` · 测试 ${esc(t.testing_requirements)}` : ''}</div>
      <div><b>有效期</b>：${esc(a.valid_until || '—')}${a.note ? `<div class="hint" style="margin-top:4px">依据：${esc(a.note)}</div>` : ''}</div>
      <div class="hint" style="margin-top:6px">快照不会被后续改版覆盖 —— 这一份就是客户当时看到并接受的那一版。</div>
    </div>
  </div>`;
}

const DEC_PILL = { agree: ['同意', 'green'], requote: ['更新报价', 'amber'], cancel: ['取消这行', 'red'], hold: ['保留待定', ''] };
function clientDecisionsCard() {
  const dec = (S.portal?.decisions || []);
  if (!dec.length) return '';
  const groups = {};
  for (const d of dec) (groups[d.decision] = groups[d.decision] || []).push(d);
  return `<div class="card">
    <div class="card-head"><h2>客户逐行意见</h2><span class="hint">${dec.length} 行已标记 · 客户在门户按行点的</span></div>
    <div style="padding:4px 14px 12px">
      ${dec.map(d => {
        const [label, cls] = DEC_PILL[d.decision] || [d.decision, ''];
        return `<div class="risk-row" style="padding:7px 0">
          <span class="pill ${cls}">${esc(label)}</span>
          <div><b class="mono">${esc(d.sku)}</b>${d.qty ? ` <span class="hint">客户填的数量 ${Number(d.qty).toLocaleString()}</span>` : ''}
            ${d.note ? `<p>${esc(d.note)}</p>` : ''}</div>
          <span class="hint">${fmtTime(d.at)}</span>
        </div>`;
      }).join('')}
      <div class="hint" style="margin-top:8px">这些是**意见**，不会自动改单。要按它改价/删行，走「发起修订」出新版本，客户再确认。</div>
    </div>
  </div>`;
}

function acceptancePoModal() {
  const a = S.detail?.acceptance || {};
  showModal(`<div class="modal-head"><h2>${a.po_no ? '修改客户 PO 号' : '补录客户 PO 号'}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">客户确认时没给 PO 号的，拿到后在这里补 —— 记录会写明是业务补录的，不会冒充"客户自己填的"。</p>
      <div class="form-grid">
        <label class="full">PO 号<input id="acc-po" value="${esc(a.po_no || '')}" placeholder="PO-2026-1234"></label>
        <label class="full">备注<input id="acc-po-note" placeholder="例如：客户 11/02 邮件补发，附件在共享邮箱"></label>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="accept-po-save">保存</button></div>`);
}
async function saveAcceptancePo() {
  try {
    const po = ($('#acc-po')?.value || '').trim();
    if (!po) return toast('请填 PO 号', true);
    await api(`/api/quotes/${encodeURIComponent(S.selected)}/acceptance`, {
      method: 'POST', body: JSON.stringify({ po_no: po, note: ($('#acc-po-note')?.value || '').trim() }),
    });
    closeModal(); toast('PO 号已记录'); await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}
function acceptanceManualModal() {
  showModal(`<div class="modal-head"><h2>代客登记客户确认</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">客户用邮件 / 微信 / 电话确认、没走门户时用这个。记录会写明「业务代客登记」，并冻结当时的版本与条款。依据必填 —— 没有依据的"确认"和"没人确认"分不出来。</p>
      <div class="form-grid">
        <label class="full">依据（邮件时间/主题、微信记录、电话纪要）<textarea id="acc-manual-note" rows="3" placeholder="例如：客户 10/28 邮件「价格 OK，按 v3 走」，邮件在共享邮箱 2026-10-28 那一封"></textarea></label>
        <label>客户 PO 号（可留空）<input id="acc-manual-po" placeholder="PO-2026-1234"></label>
        <label>客户联系人<input id="acc-manual-name" placeholder="买家姓名"></label>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="accept-manual-save">登记</button></div>`);
}
async function saveAcceptanceManual() {
  try {
    const note = ($('#acc-manual-note')?.value || '').trim();
    if (!note) return toast('请写明依据', true);
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/acceptance`, {
      method: 'POST', body: JSON.stringify({
        manual: true, note,
        po_no: ($('#acc-manual-po')?.value || '').trim(),
        customer_name: ($('#acc-manual-name')?.value || '').trim(),
      }),
    });
    closeModal();
    /* 已经走到 po_confirmed / ordered 的单子补留痕时状态不动 —— 否则会退回
       "等出 PO"，重新挤进今日队列。这里要把这个区别说出来，别让人以为坏了。 */
    toast(r && r.status_advanced === false
      ? `已登记（报价状态保持 ${r.quote_status} 不变）`
      : '已登记客户确认');
    await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}

/* 业务侧的客户门户：客户能改数量、看共享目录、跟对的人单线聊。
   这一块不做成独立页面 —— 业务判断"要不要采纳这个数量"必须看着报价上下文，
   跳走一页就看不到成本与毛利了。 */
function portalCard() {
  const p = S.portal;
  if (!p || p.error) return `<div class="card"><div class="card-head"><h2>客户门户</h2><span class="hint">未开通</span></div>
    <div class="empty" style="padding:20px">${esc(p?.error || '这张报价还没有分享给客户。')}</div></div>`;
  if (!p.shared) return `<div class="card"><div class="card-head"><h2>客户门户</h2><span class="hint">未分享</span></div>
    <div class="empty" style="padding:20px">还没有生成客户链接。先「客户确认链接」，客户就能加减数量、看共享目录并直接找你。</div></div>`;

  const pend = p.changes.filter(c => c.status === 'pending');
  /* 链接状态必须一眼看到：过期/停用的链接复制出去，客户打开就是一片报错。
     后端 shareState() 是唯一判据，这里只负责显示。 */
  const st = p.state || 'active';
  const stPill = st === 'active'
    ? `<span class="pill green">链接有效</span>`
    : st === 'revoked' ? `<span class="pill red">已停用</span>` : `<span class="pill amber">已过期</span>`;
  const catOpts = [`<option value="">不共享目录</option>`]
    .concat(p.catalogs.map(c => `<option value="${c.id}" ${p.catalog_id === c.id ? 'selected' : ''}>${esc(c.name)}（${c.count} 项）</option>`));

  return `<div class="card">
    <div class="card-head"><h2>客户门户</h2>
      <span class="hint">${p.unread ? `<b style="color:var(--red)">${p.unread} 条未读</b>` : '无未读'}${pend.length ? ` · ${pend.length} 个数量变更待处理` : ''}</span></div>

    <div style="padding:12px 14px;font-size:10.5px;line-height:1.9;border-bottom:1px solid var(--line2)">
      <div><b>链接</b>：${stPill} · 有效期至 ${esc(dateOnly(p.expires_at))}
        ${st === 'revoked' ? '<span class="hint">客户现在打不开这个页面</span>' : ''}</div>
      <div><b>对接</b>：${p.contact ? `${esc(p.contact.name)}（${esc(p.contact.title || '业务')}）` : '<span style="color:var(--amber)">未指定</span>'}
        ${p.manager ? ` · 主管 ${esc(p.manager.name)}（${esc(p.manager.title || '')}）` : ' · <span style="color:var(--amber)">无主管</span>'}</div>
      <div><b>客户看到的</b>：${p.customer_name ? esc(p.customer_name) : '<span style="color:var(--muted)">匿名</span>'}
        ${p.viewed_at ? ` · 首次打开 ${fmtTime(p.viewed_at)}` : ' · 还没打开过'}
        ${p.last_seen_at ? ` · 最近 ${fmtTime(p.last_seen_at)}` : ''}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <button class="btn small" data-action="portal-copy" ${st === 'active' ? '' : 'disabled'}>复制客户链接</button>
        <button class="btn small" data-action="portal-open">打开客户页</button>
        ${st === 'active' ? `<button class="btn small danger" data-action="portal-revoke">停用链接</button>` : ''}
        <button class="btn small ${st === 'active' ? '' : 'primary'}" data-action="portal-rotate">${st === 'active' ? '换发新链接' : '重新生成链接'}</button>
      </div>
      <p class="hint" style="margin-top:4px">停用后旧链接立刻失效（换发新链接可延续同一条对话记录）。</p>
    </div>

    ${p.changes.length ? `<div style="padding:10px 14px;border-bottom:1px solid var(--line2)">
      <div class="hint" style="margin-bottom:6px">客户提交的数量变更</div>
      ${p.changes.map(c => `<div class="portal-chg">
        <div><b>${(c.lines || []).map(l => `${esc(l.sku)} ${Number(l.qty_before).toLocaleString()}→${Number(l.qty_after).toLocaleString()}`).join('，')}</b>
          <div class="hint">${money(c.amount_before)} → ${money(c.amount_after)} · ${fmtTime(c.at)}${c.note ? ` · ${esc(c.note)}` : ''}</div></div>
        <div style="white-space:nowrap">${c.status === 'pending'
          ? `<button class="btn small primary" data-action="portal-accept" data-id="${c.id}">采纳</button>
             <button class="btn small" data-action="portal-reject" data-id="${c.id}">拒绝</button>`
          : `<span class="pill ${c.status === 'accepted' ? 'green' : 'red'}">${c.status === 'accepted' ? '已采纳' : '已拒绝'}</span>`}</div>
      </div>`).join('')}
    </div>` : ''}

    <div style="padding:10px 14px;border-bottom:1px solid var(--line2)">
      <div class="hint" style="margin-bottom:5px">客户可见设置</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:10.5px">
        <select data-portal="catalog" style="flex:1;min-width:140px">${catOpts.join('')}</select>
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer">
          <input type="checkbox" data-portal="pdf" ${p.allow_pdf ? 'checked' : ''}> 允许下载 PDF
        </label>
      </div>
      <p class="hint" style="margin-top:5px">默认不允许下载；客户只能在线看，要文件请走对接人。</p>
    </div>

    <div style="padding:10px 14px">
      <div class="hint" style="margin-bottom:6px">单线沟通（客户只看到与你的这一条线）</div>
      <div class="portal-chat">
        ${p.messages.length ? p.messages.slice(-8).map(m => `<div class="pm ${m.direction === 'customer' ? 'them' : 'me'}">
          <div class="by">${esc(m.author || (m.direction === 'customer' ? '客户' : '我'))} · ${fmtTime(m.at)}</div>${esc(m.body)}</div>`).join('')
          : '<div class="hint" style="padding:8px 0">还没有对话</div>'}
      </div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <input id="portal-say" placeholder="回复客户…" style="flex:1">
        <button class="btn small primary" data-action="portal-say">发送</button>
      </div>
    </div>
  </div>`;
}

function renderSkillOutput(out) {
  return `<div class="skill-output">
    <div style="margin-bottom:5px"><b>毛利 ${pct(out.margin)}</b> · 目标 ${out.targetMargin}% · 底线 ${out.floorMargin}% · 距目标 ${money(out.priceGap)}</div>
    ${out.checks.map(c => `<div class="check ${c.ok ? '' : 'bad'}"><i>${c.ok ? '✓' : '!'}</i><span>${esc(c.detail)}</span></div>`).join('')}
    <div style="margin-top:7px">${out.suggestions.map(s => `<div style="padding:2px 0">→ <b>${esc(s.label)}</b>${s.amount ? ` · ${money(s.amount)}` : ''}<div class="hint">${esc(s.note)}</div></div>`).join('')}</div>
  </div>`;
}

function collectLines(scope = '#lines') {
  return $$(`${scope} tbody tr`).map((tr, i) => {
    const meta = S.detail?.lines?.[i] || {};
    return {
      sku: $('[data-k="sku"]', tr).value.trim(),
      product: $('[data-k="product"]', tr).value.trim(),
      qty: Number($('[data-k="qty"]', tr).value),
      unitCost: Number($('[data-k="unitCost"]', tr).value),
      unitPrice: Number($('[data-k="unitPrice"]', tr).value),
      product_id: meta.product_id, image_url: meta.image_url, moq: meta.moq, moa: meta.moa,
      specs: meta.specs, tiers: meta.tiers, lead_time_days: meta.lead_time_days, testing_requirements: meta.testing_requirements
    };
  }).filter(l => l.sku);
}

function recalc() {
  const lines = collectLines();
  let cost = 0, total = 0;
  $$('#lines tbody tr').forEach(tr => {
    const qty = Number($('[data-k="qty"]', tr).value) || 0;
    const uc = Number($('[data-k="unitCost"]', tr).value) || 0;
    const up = Number($('[data-k="unitPrice"]', tr).value) || 0;
    cost += qty * uc; total += qty * up;
    $('.sub', tr).textContent = money(qty * up);
  });
  const margin = total ? (total - cost) / total * 100 : 0;
  if ($('#edit-total')) {
    $('#edit-total').textContent = money(total);
    $('#edit-cost').textContent = money(cost);
    $('#edit-margin').textContent = pct(margin);
    $('#edit-margin').style.color = margin < 20 ? 'var(--red)' : margin < 24 ? 'var(--amber)' : 'var(--brand)';
  }
}

function bindLineInputs() {
  $$('#lines input').forEach(i => i.addEventListener('input', recalc));
}

async function saveQuote() {
  try {
    const body = {
      incoterm: S.detail.quote.incoterm,
      currency: S.detail.quote.currency,
      validUntil: S.detail.quote.valid_until,
      terms: S.detail.terms || {},
      lines: collectLines()
    };
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}`, { method: 'PUT', body: JSON.stringify(body) });
    toast(`已保存 v${r.version}，成本快照已记录`);
    await openQuote(S.selected);
    await loadBase();
  } catch (e) { toast(e.message, true); }
}

async function submitQuote() {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/submit`, { method: 'POST', body: '{}' });
    toast(r.autoApproved ? '毛利 ≥24%，已自动通过' : `已提交：待 ${roleName(r.requiredRole)} 审批`);
    await openQuote(S.selected);
    await loadBase();
  } catch (e) { toast(e.message, true); }
}

async function decide(decision) {
  try {
    const approvalId = S.detail.approval?.id;
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision, approvalId, note: decision === 'approved' ? 'sandbox approval' : 'sandbox rejection' })
    });
    toast(decision === 'rejected' ? '已拒绝' : r.status === 'pending_approval' ? `本步已通过，待 ${roleName(r.nextRole)} 审批` : '已审批通过');
    await openQuote(S.selected);
    await loadBase();
  } catch (e) { toast(e.message, true); }
}

async function runSkill() {
  try {
    const out = await api('/api/skills/quote-pro/run', {
      method: 'POST',
      body: JSON.stringify({ quoteId: S.selected })
    });
    S.skillOutput = out;
    renderQuote();
    await loadBase();
    toast('报价技能已运行，输出已记录到 agent_runs');
  } catch (e) { toast(e.message, true); }
}

/* 侧栏左下角的环境标签 + 品牌下的版本号。
   原来写死成「MOCK CORE · 本地数据」，而线上 app.example.com 连的是真生产库 ——
   标签在说假话。改成从 /api/health 的 env 块推（后端按真实 PGHOST / PETINOS_ENV 算），
   连不上就直说连不上，也不猜。 */
async function paintEnv() {
  const tag = $('#env-tag'), ver = $('#brand-ver');
  let h = null;
  try { h = await api('/api/health'); } catch { /* 下面走兜底分支 */ }
  const env = h?.env || null;
  if (tag) {
    if (!env) {
      tag.className = 'env bad';
      tag.innerHTML = '<i></i> 服务未应答';
      tag.title = '健康检查没拿到结果：后端或数据库不可用。此时页面上的数字不能信。';
    } else {
      const isProd = env.name === 'prod';
      const local = /^(127\.0\.0\.1|localhost|::1)$/.test(String(env.db_host || ''));
      /* 生产环境的 host 是容器名（db），显示出来只是噪音；非生产才带 host，
         因为那时候"连的是哪台"才是人真正想知道的。 */
      const showHost = !local && !isProd;
      tag.className = 'env' + (isProd ? ' prod' : '');
      tag.innerHTML = `<i></i> ${esc(env.label)}${showHost ? ' · ' + esc(env.db_host) : ''}`;
      tag.title = `环境 ${env.name}｜库 ${env.db_name}@${env.db_host}:${env.db_port}｜版本 v${env.version}`
        + '\n标签由服务端按真实连接推断，不是写死的文案。';
    }
  }
  if (ver && env) ver.textContent = `v${env.version}`;
}

async function bootAuth() {
  paintEnv();   // 不 await：环境标签不该拖慢首屏
  try {
    const me = await api('/api/auth/me');
    S.user = me.user; S.tenant = me.tenant; S.role = me.user.role;
    localStorage.setItem('petinos.role', S.role);
    applyRoleLabels();
    $('#login-screen').style.display = 'none';
    $('#app').hidden = false;
    paintNav();   // 恢复上次的分组开合状态（localStorage）
    paintInfoBar();
    paintInboxBadge();   // 不 await：徽章不该拖慢首屏
    /* 资讯条上的四个时区要"自己走"：30 秒重绘一次足够，不必每秒刷 DOM。 */
    if (!S.infoTimer) S.infoTimer = setInterval(paintInfoBar, 30000);
    await showHome();
    /* 深链：/?view=reports 直接落到某个视图，方便把报表链接发给同事。
       只认下面这张白名单，不做任意函数调度 —— 白名单之外的参数一律忽略。
       订单中心四个子视图也进来：合同/发票/样品是最常被单独甩链接的页面。 */
    const want = new URLSearchParams(location.search).get('view');
    const DEEP = {
      today: showToday, pipeline: showPipeline, orders: showOrders, shipments: showShipments,
      reports: showReports, settings: showSettings, suppliers: showSuppliers,
      quotes: showQuotes, samples: showSamples, contracts: showContracts,
      invoices: showInvoices, payments: showPayments,
      products: showProducts, shows: showShows, enterprises: showEnterprises,
      inbox: showInbox,
    };
    const target = want && Object.prototype.hasOwnProperty.call(DEEP, want) ? DEEP[want] : null;
    if (target) await target().catch(err => toast(err.message, true));
    /* 订单流程要带报价号，单独处理：/?view=flow&quote=Q-2026-0170 */
    if (want === 'flow') {
      const qid = new URLSearchParams(location.search).get('quote');
      if (qid) await showFlow(qid).catch(err => toast(err.message, true));
    }
  } catch (e) {
    /* 只有 401（确实没登录）才回退到登录页。网络抖、sidecar 未就绪、503 这些
       「服务暂不可用」如果也跳登录页，用户刷新时就会被莫名其妙踢回登录页 ——
       这正是「刷新回退」的根因。服务不可用时显示「重连中」并自动重试。 */
    if (e.status === 401) {
      $('#login-screen').style.display = 'flex';
      $('#app').hidden = true;
      const envEl = document.getElementById('login-env'); if (envEl) envEl.textContent = '连接：' + location.origin;
    } else {
      const envEl = document.getElementById('login-env');
      if (envEl) envEl.textContent = '连接中断，自动重连中…（' + (e.status || 'network') + '）';
      $('#login-screen').style.display = 'flex';
      $('#app').hidden = true;
      setTimeout(bootAuth, 1500);
    }
  }
}
async function submitLogin(e) {
  e.preventDefault();
  const err = $('#login-error'); err.textContent = '';
  try {
    await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: $('#login-email').value.trim(), password: $('#login-password').value.replace(/\s+$/, '') }) });
    location.reload();
  } catch (x) { err.textContent = x.message; }
}
/* 自助注册：不跳外部站、不依赖 GPI/JFPS 账号。成功后直接 reload，
   让 bootAuth() 走正常会话路径 —— 与手工登录共用同一条启动链。 */
async function submitRegister() {
  const msg = $('#register-msg'); if (!msg) return;
  msg.textContent = '正在提交…';
  const btn = $('#register-send'); if (btn) btn.disabled = true;
  try {
    await api('/api/auth/register', { method: 'POST', body: JSON.stringify({
      email: $('#login-email').value.trim(),
      name: $('#register-name').value.trim(),
      company: $('#register-company').value.trim(),
      password: $('#register-password').value.replace(/\s+$/, '')
    }) });
    location.reload();
  } catch (x) {
    msg.textContent = x.message;
    if (btn) btn.disabled = false;
  }
}
/* 忘记密码：服务端对"邮箱存不存在"回同一句话，所以这里也不能替它猜。
   邮件通道没通时说清楚下一步干什么，别让人对着"已发送"干等。 */
async function submitForgot() {
  const box = $('#forgot-box'), msg = $('#forgot-msg'), btn = $('#forgot-send');
  const email = ($('#forgot-email').value || $('#login-email').value || '').trim();
  if (!email) { msg.textContent = '先填邮箱'; return; }
  btn.disabled = true; btn.textContent = '正在提交…';
  try {
    const r = await api('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) });
    if (r.mail_available) {
      msg.innerHTML = `如果 <b>${esc(email)}</b> 在工作台有账号，重置链接已经发出，请查收邮件（含垃圾箱）。`;
    } else {
      msg.innerHTML = `系统还没有开通邮件发送，链接发不出去。<br>请联系管理员在「组织与权限 → 成员」里为你生成一条重置链接。`;
    }
  } catch (x) {
    msg.textContent = x.message;
  } finally {
    btn.disabled = false; btn.textContent = '发送重置链接';
  }
}
async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  location.reload();
}

function applyRoleLabels() {
  const meta = ROLE_META[S.role] || ROLE_META.sales;
  $('#side-user').textContent = S.user?.name || meta.name;
  $('#side-role').textContent = `${meta.label} · ${S.tenant?.name || 'PetInOS'}`;
  const top = $('#top-user');
  if (top) top.textContent = S.user?.name || meta.name;
  const sel = $('#role-select');
  if (sel) sel.value = S.role;
}

function switchRole(role) {
  if (!ROLE_META[role]) return;
  S.role = role;
  localStorage.setItem('petinos.role', role);
  applyRoleLabels();
  toast(`已切换为 ${ROLE_META[role].name} · ${ROLE_META[role].label}`);
  if (S.detail && S.view === 'quotes') renderQuote();
  else if (S.view === 'today') showToday().catch(err => toast(err.message, true));
  else if (S.view === 'pipeline') showPipeline().catch(err => toast(err.message, true));
  else if (S.view === 'shipments') showShipments().catch(err => toast(err.message, true));
  else if (S.view === 'reports') showReports().catch(err => toast(err.message, true));
  else if (S.view === 'suppliers') showSuppliers().catch(err => toast(err.message, true));
  else if (S.view === 'settings') showSettings().catch(err => toast(err.message, true));
  else if (S.view === 'org') showOrg().catch(err => toast(err.message, true));
  else if (S.view === 'documents') showDocuments().catch(err => toast(err.message, true));
  else if (S.view === 'quotes') showQuotes().catch(err => toast(err.message, true));
  else if (S.view === 'samples') showSamples().catch(err => toast(err.message, true));
  else if (S.view === 'contracts') showContracts().catch(err => toast(err.message, true));
  else if (S.view === 'invoices') showInvoices().catch(err => toast(err.message, true));
  else if (S.view === 'payments') showPayments().catch(err => toast(err.message, true));
  else if (S.view === 'orders') showOrders().catch(err => toast(err.message, true));
  else if (S.view === 'approvals') showApprovals().catch(err => toast(err.message, true));
  else if (S.view === 'data') showData().catch(err => toast(err.message, true));
  else if (S.view === 'enterprises') showEnterprises().catch(err => toast(err.message, true));
  else if (S.view === 'intel') showIntel().catch(err => toast(err.message, true));
  else if (S.view === 'playbook') showPlaybook().catch(err => toast(err.message, true));
  else if (S.view === 'compliance') showCompliance().catch(err => toast(err.message, true));
  else if (S.view === 'notes') showNotes().catch(err => toast(err.message, true));
  else if (S.view === 'calendar') showCalendar().catch(err => toast(err.message, true));
  else if (S.view === 'products') showProducts().catch(err => toast(err.message, true));
  else if (S.view === 'public-catalog') showPublicCatalog().catch(err => toast(err.message, true));
  else if (S.view === 'geo') showGeo().catch(err => toast(err.message, true));
  else if (S.view === 'geo-prompts') showGeoPrompts().catch(err => toast(err.message, true));
  else if (S.view === 'geo-citations') showGeoCitations().catch(err => toast(err.message, true));
  else if (S.view === 'geo-mentions') showGeoMentions().catch(err => toast(err.message, true));
  else if (S.view === 'geo-competitors') showGeoCompetitors().catch(err => toast(err.message, true));
  else if (S.view === 'geo-audit') showGeoAudit().catch(err => toast(err.message, true));
  else if (S.view === 'geo-authority') showGeoAuthority().catch(err => toast(err.message, true));
  else if (S.view === 'geo-discovery') showGeoDiscovery().catch(err => toast(err.message, true));
  else if (S.view === 'geo-content') showGeoContent().catch(err => toast(err.message, true));
  else if (S.view === 'risks') showRisks().catch(err => toast(err.message, true));
  else if (S.view === 'skills') showSkills().catch(err => toast(err.message, true));
}

function openRestore(version) {
  const d = S.detail;
  const v = d?.versions?.find(x => x.version === version);
  if (!v) return;
  showModal(`<div class="modal-head"><h2>恢复 v${version} 为新版本</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p style="font-size:11px;line-height:1.7;margin:0 0 10px">把 <b>v${version}</b> 的明细、价格、Incoterm 复制成一个新版本。当前报价会变为 <b>修订中</b>，旧版本和审批历史保留；如果已有订单，系统会拒绝直接回滚。</p>
      <div class="diff-summary">
        <div class="diff-box"><span>恢复版本</span><b>v${version}</b><em>${fmtTime(v.created_at)}</em></div>
        <div class="diff-box"><span>总额</span><b>${money(v.total)}</b><em>当前 ${money(d.quote.total)}</em></div>
        <div class="diff-box"><span>毛利率</span><b>${pct(v.margin_pct)}</b><em>当前 ${pct(d.quote.margin_pct)}</em></div>
      </div>
      <p class="hint">恢复后需要重新提交审批；新版本会写入 quote_versions 和事件日志。</p>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="confirm-restore" data-version="${version}">恢复为新版本</button></div>`);
}

async function restoreVersion(version) {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ version })
    });
    closeModal();
    toast(`已从 v${r.restoredFrom} 生成 v${r.newVersion}，需重新提交审批`);
    await loadBase();
    await openQuote(S.selected);
  } catch (e) { toast(e.message, true); }
}

function showModal(html) {
  $('#modal-back').hidden = false;
  $('#modal').innerHTML = html;
}

function deltaMoney(n) {
  const v = Number(n || 0);
  if (Math.abs(v) < 0.005) return '—';
  return `${v > 0 ? '+' : '-'}${money(Math.abs(v))}`;
}
function deltaPct(n) {
  const v = Number(n || 0);
  if (Math.abs(v) < 0.005) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}pp`;
}

function openDiff(version) {
  const d = S.detail;
  if (!d) return;
  const versions = [...d.versions].sort((a, b) => a.version - b.version);
  const selected = versions.find(v => v.version === version);
  if (!selected) return;
  const currentVersion = d.quote.version;
  let from = selected;
  let to = versions.find(v => v.version === currentVersion) || versions[versions.length - 1];
  if (selected.version === currentVersion) {
    to = selected;
    from = [...versions].reverse().find(v => v.version < selected.version) || selected;
  }
  const snap = v => v?.snapshot || {};
  const fromSnap = snap(from);
  const toSnap = snap(to);
  const fromLines = fromSnap.lines || [];
  const toLines = toSnap.lines || d.lines.map(l => ({ sku: l.sku, product: l.product, qty: l.qty, unit_cost: l.unit_cost, unit_price: l.unit_price }));
  const fromTotal = Number(from.total || 0), toTotal = Number(to.total || d.quote.total || 0);
  const fromCost = Number(from.cost_total || 0), toCost = Number(to.cost_total || d.quote.cost_total || 0);
  const fromMargin = Number(from.margin_pct || 0), toMargin = Number(to.margin_pct || d.quote.margin_pct || 0);

  const map = (lines) => new Map(lines.map(l => [l.sku, l]));
  const a = map(fromLines), b = map(toLines);
  const skus = [...new Set([...a.keys(), ...b.keys()])].sort();
  const rows = skus.map(sku => {
    const o = a.get(sku), n = b.get(sku);
    const oSub = o ? Number(o.qty) * Number(o.unit_price) : 0;
    const nSub = n ? Number(n.qty) * Number(n.unit_price) : 0;
    const status = !o ? '新增' : !n ? '移除' : (Number(o.qty) !== Number(n.qty) || Number(o.unit_price) !== Number(n.unit_price)) ? '变更' : '不变';
    return `<tr>
      <td class="mono">${esc(sku)}</td>
      <td class="data-name" data-i18n-skip="external">${esc(n?.product || o?.product || '')}</td>
      <td class="num">${o ? `${o.qty} @ ${Number(o.unit_price).toFixed(2)}` : '—'}</td>
      <td class="num">${n ? `${n.qty} @ ${Number(n.unit_price).toFixed(2)}` : '—'}</td>
      <td class="num ${nSub - oSub > 0 ? 'delta-up' : nSub - oSub < 0 ? 'delta-down' : ''}">${deltaMoney(nSub - oSub)}</td>
      <td>${status === '不变' ? '<span class="hint">—</span>' : `<span class="pill ${status === '新增' ? 'green' : status === '移除' ? 'red' : 'amber'}">${status}</span>`}</td>
    </tr>`;
  }).join('');

  showModal(`<div class="modal-head"><h2>版本对比 v${from.version} → v${to.version}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="diff-summary">
        <div class="diff-box"><span>总额</span><b>${money(toTotal)}</b><em>${deltaMoney(toTotal - fromTotal)}</em></div>
        <div class="diff-box"><span>总成本</span><b>${money(toCost)}</b><em>${deltaMoney(toCost - fromCost)}</em></div>
        <div class="diff-box"><span>毛利率</span><b>${pct(toMargin)}</b><em>${deltaPct(toMargin - fromMargin)}</em></div>
      </div>
      <table class="table diff-table"><thead><tr><th>SKU</th><th>产品</th><th class="num">旧版</th><th class="num">新版</th><th class="num">小计变化</th><th>状态</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="hint">两版明细一致</td></tr>'}</tbody></table>
      <p class="hint" style="margin:9px 0 0">旧版：${esc(fromSnap.incoterm || '—')} · 有效期 ${esc(fromSnap.valid_until || '—')}；新版：${esc(toSnap.incoterm || d.quote.incoterm)} · 有效期 ${esc(dateOnly(toSnap.valid_until || d.quote.valid_until))}</p>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">关闭</button></div>`);
}

async function showData() {
  setView('data', '本地客户库 索引');
  const s = await api('/api/gpi/status');
  const can = S.role === 'admin';
  const state = s.state || {};
  const lag = s.index.indexed < s.sourceCount ? s.sourceCount - s.index.indexed : 0;
  const runs = s.runs || [];
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>本地客户库 索引</h1><p>只读副本 → 本地索引。搜索、报价选客户、离线 360 都读这里，不直连 本地客户库 生产库。</p></div>
      <div class="actions">
        ${can ? `<button class="btn" data-action="gpi-sync" data-mode="incremental">增量同步</button><button class="btn primary" data-action="gpi-sync" data-mode="full">全量同步</button>` : `<button class="btn" data-action="switch-role" data-role="admin">切换为 Admin 同步</button>`}
      </div></div>
    <div class="kpis">
      <div class="kpi"><span>本地索引</span><b>${s.index.indexed}</b><small>家公司</small></div>
      <div class="kpi"><span>只读源</span><b>${s.sourceCount}</b><small>家公司</small></div>
      <div class="kpi"><span>待补 / 删除</span><b style="color:${lag ? 'var(--amber)' : 'inherit'}">${lag}</b><small>${s.index.deleted} 软删除</small></div>
      <div class="kpi"><span>最后同步</span><b style="font-size:15px">${state.last_sync_at ? fmtTime(state.last_sync_at) : '未同步'}</b><small>${s.index.stale} 条超 180 天</small></div>
    </div>
    <div class="grid">
      <div class="col">
        <div class="card"><div class="card-head"><h2>同步运行</h2><span class="hint">最近 ${runs.length} 次</span></div>
          ${runs.length ? `<table class="table"><thead><tr><th>#</th><th>模式</th><th>状态</th><th class="num">源 / 更新</th><th>游标</th><th>时间</th></tr></thead><tbody>
            ${runs.map(r => `<tr><td class="mono">${r.id}</td><td><span class="pill ${r.mode === 'full' ? 'amber' : 'blue'}">${r.mode}</span></td><td><span class="pill ${r.status === 'done' ? 'green' : r.status === 'failed' ? 'red' : 'amber'}">${r.status}</span></td><td class="num">${r.source_count ?? '—'} / ${r.upserted ?? '—'}</td><td class="hint mono">${esc((r.cursor_after || '').slice(0, 26))}</td><td class="hint">${fmtTime(r.finished_at || r.started_at)}</td></tr>`).join('')}
          </tbody></table>` : '<div class="empty">还没有同步记录</div>'}
          <div class="sync-note">源：<code>petin_ro</code>（只读副本） · 目标：<code>petinos_app</code> 写入 <code>gpi_index</code> · 全量会软删除源中不存在的公司，增量不删除。<br>游标：<code>${esc(state.cursor || '—')}</code></div>
        </div>
        <div class="card"><div class="card-head"><h2>验证本地索引</h2><span class="hint">/api/companies</span></div>
          <div class="gpi-search"><input id="gpi-q" placeholder="试试 leash / harness / Germany" value="leash"><button class="btn primary" data-action="gpi-search">搜索</button></div>
          <div id="gpi-results"><div class="empty" style="padding:18px">输入关键词，验证搜索走索引而不是源库。</div></div>
        </div>
      </div>
      <div class="col">
        <div class="card"><div class="card-head"><h2>同步策略</h2></div>
          <div class="sync-note">
            <b style="color:var(--ink)">全量</b>：首次/修复；按 gpi_id upsert，源中不存在的标记 <code>is_deleted</code>，不物理删。<br><br>
            <b style="color:var(--ink)">增量</b>：按 <code>updated_at</code> 游标拉取；checksum 相同则跳过，不写重复版本。<br><br>
            <b style="color:var(--ink)">安全</b>：源账号只有 SELECT；写索引只能用 <code>petinos_app</code>；同步运行写 <code>sync_runs</code> 审计。
          </div>
        </div>
        <div class="card"><div class="card-head"><h2>离线能力</h2></div>
          <div class="sync-note">索引在本地 Postgres/SQLite，报价选客户、公司 360、本地客户库 搜索都不依赖 本地客户库 实时接口；联系人解锁/RFQ 仍然走 REST。</div>
        </div>
      </div>
    </div>
  </div>`;
}

async function syncGpi(mode) {
  try {
    toast(mode === 'full' ? '全量同步中…' : '增量同步中…');
    const r = await api('/api/gpi/sync', { method: 'POST', body: JSON.stringify({ mode }) });
    toast(`同步完成：${r.mode} · 源 ${r.sourceCount ?? 0} · 更新 ${r.upserted ?? 0} · 软删 ${r.softDeleted ?? 0}`);
    await showData();
  } catch (e) { toast(e.message, true); }
}

async function gpiSearch() {
  try {
    const q = ($('#gpi-q')?.value || '').trim();
    const r = await api(`/api/companies?q=${encodeURIComponent(q)}&limit=8`);
    $('#gpi-results').innerHTML = r.items.length ? r.items.map(c => `<div class="gpi-result"><div><b>${esc(c.name)}</b><p>${esc(c.country)} · ${esc(c.city || '—')} · ${esc((c.categories || []).join(' / '))}</p></div><span>${c.trust_score ?? '—'}</span></div>`).join('') : '<div class="empty" style="padding:18px">没有命中；先做一次全量同步。</div>';
  } catch (e) { toast(e.message, true); }
}

/* 本地客户数据库 —— 读 petinos.accounts（我自己导入/维护的客户）。
 * 注意它和「本地客户库 云端线索」不是同一张表：那边是 gpi_master（公开企业库，
 * 全量同步才有数据），这边是 accounts（客户资源导入写进来的）。
 * 这两个列表合成一个，会让「这家客户是谁的、从哪来的」永远说不清。 */
const ACCOUNT_KIND = { customer: '客户', supplier: '供应商', both: '客户+供应商', prospect: '潜在客户' };

/* 国家判定结果的小标签。只在**没有** country_code 时出现 —— 已经有国家的行
   再挂一个"疑似"只会制造两个互相矛盾的说法。
   三种结论的颜色不同：certain 绿、likely 黄、分不清/判不出来灰。
   分不清的时候标签上写"分不清"，不写某个国家：标签本身就容易被当成结论。 */
function geoPill(c) {
  if (c.country_code) return '';
  const g = c.geo;
  if (!g || g.verdict === 'unknown') {
    return `<span class="pill" title="地址里没有能指向国家的线索">国家待补</span>`;
  }
  if (g.verdict === 'ambiguous' || !g.code) {
    return `<span class="pill" title="${esc(g.text || '')}">分不清</span>`;
  }
  const cls = g.verdict === 'certain' ? 'green' : 'amber';
  /* 「疑似」是界面词，后面的国家名是数据 —— 必须拆成两个节点。
     同一个节点里既有界面词又有中文数据时，运行时只要还能读到一个汉字就整句保留
     （i18n.js 的分段兜底是"全有或全无"），「疑似 中国 CN」会原样留在英文界面上。
     title 那句是**判定依据**：它是从地址里推出来的证据串，机器翻一遍等于改证据，
     和客户来信原文同理，所以随数据一起跳过。 */
  return `<span class="pill ${cls}">疑似 <span class="data-name" data-i18n-skip="external" title="${esc(g.text || '')}">${esc(g.label || '')} ${esc(g.code)}</span></span>`;
}

async function showEnterprises(reset = false) {
  setView('enterprises', '本地客户数据库');
  if (reset) S.entOffset = 0;
  const params = new URLSearchParams({
    q: S.entQ, country: S.entCountry, kind: S.entType, owner: S.entOwner || '',
    limit: '24', offset: String(S.entOffset)
  });
  const data = await api(`/api/accounts?${params}`);
  S.entItems = data.items; S.entTotal = data.total;
  S.entCountries = data.countries || []; S.entBatches = data.batches || [];
  S.entMissing = Number(data.missing_country || 0);
  S.entOwners = data.owners || []; S.entMembers = data.members || [];
  S.entUnassigned = Number(data.unassigned || 0);
  const initials = c => {
    const n = c.name || '';
    if (/[\u4e00-\u9fff]/.test(n)) return n.slice(0, 2);
    return n.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase() || 'CO';
  };
  /* categories 是 text[]（accounts）而不是分号串（gpi_master），两种都认 */
  const catOf = c => (Array.isArray(c.categories) ? c.categories
    : String(c.categories || '').split(';')).map(x => String(x || '').trim()).filter(Boolean);
  const cards = S.entItems.map(c => {
    const cats = catOf(c).slice(0, 3);
    const qs = Number(c.quality_score || 0);
    return `<article class="ent-card" data-action="open-enterprise" data-id="${esc(c.id)}">
      <div class="ent-top"><div class="ent-logo data-name" data-i18n-skip="external">${esc(initials(c))}</div><div style="min-width:0"><div class="ent-name data-name" data-i18n-skip="external">${esc(c.name)}</div><div class="ent-sub"><span class="data-name" data-i18n-skip="external">${esc(c.country || c.country_code || '—')}${c.city ? ' · ' + esc(c.city) : ''}</span> · ${esc(ACCOUNT_KIND[c.kind] || c.kind || '')}</div>${geoPill(c) ? `<div style="margin-top:4px">${geoPill(c)}</div>` : ''}</div></div>
      <div class="ent-cats">${cats.map(x => `<span class="data-name" data-i18n-skip="external">${esc(x)}</span>`).join('') || '<span>品类待补</span>'}</div>
      <div class="ent-foot">
        <span class="conf">质量 <i><em style="width:${qs}%"></em></i> ${qs}</span>
        <span>${c.company_id ? '<b>已开单</b>' : (c.has_email ? '有邮箱' : '无邮箱')} · ${c.contact_count || 0} 联系人 · ${c.opp_count || 0} 商机</span>
      </div>
      <div class="ent-owner">${c.owner_user_id
        ? `负责人 <b class="data-name" data-i18n-skip="external">${esc(c.owner_name || c.owner_user_id)}</b>`
        : '<span style="color:var(--amber)">未指派</span>'}</div>
    </article>`;
  }).join('');
  const countryOptions = (S.entCountries || []).length
    ? S.entCountries.map(c => `<option value="${esc(c.country_code)}" ${S.entCountry === c.country_code ? 'selected' : ''}>${esc(c.country || c.country_code)} (${c.n})</option>`).join('')
    : ['CN','US','GB','FR','DE','IT','ES','JP','TR','RU','CA','AU'].map(x => `<option ${S.entCountry===x?'selected':''}>${x}</option>`).join('');
  /* 最近一次导入必须显式写在页面上：用户导入完看不到东西时，
     要能一眼分辨"没导进去"和"导进去了但没显示"。 */
  const lastBatch = (S.entBatches || [])[0];
  /* 负责人筛选：只有真有人负责才显示（新库里全未指派时不必占一行） */
  const ownerOptions = (S.entOwners || []).length
    ? S.entOwners.map(o => `<option value="${esc(o.id)}" ${S.entOwner === o.id ? 'selected' : ''}>${esc(o.name || o.id)} (${o.n})</option>`).join('')
    : '';
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>本地客户数据库</h1>
      <p>${S.entTotal.toLocaleString('en-US')} 家 · 来自客户资源导入与我手工维护的客户档案。本地客户库 云端线索是另一套（公开企业库），在左边单独一页。</p>
      ${S.entMissing ? `<p class="hint" style="margin-top:4px">其中 <b>${S.entMissing}</b> 家没有国家。地址能判的可以逐条采纳，判定只是建议，不会自动写库。</p>` : ''}
      ${S.entUnassigned ? `<p class="hint" style="margin-top:4px">其中 <b>${S.entUnassigned}</b> 家还没有负责人。导入的名录默认「未指派」—— 由业务认领或点进客户详情转给对应的人，不要让它一直挂着。</p>` : ''}</div>
      <div class="actions">
        ${S.entMissing ? `<button class="btn" data-action="geo-scan">按地址判定国家（${S.entMissing}）</button>` : ''}
        <button class="btn" data-action="account-new">+ 新建客户</button>
        <a class="btn" href="/import.html" style="text-decoration:none">+ 导入客户名录</a><button class="btn" data-action="refresh">刷新</button></div></div>
    ${lastBatch ? `<div class="sync-note" style="margin-bottom:10px">最近一次导入：<b>${esc(lastBatch.filename)}</b> · ${lastBatch.status === 'committed' ? '已提交' : lastBatch.status} · 该批次进库 <b>${lastBatch.account_count} 家</b> · ${fmtTime(lastBatch.created_at)}</div>` : ''}
    <div class="ent-toolbar">
      <input id="ent-q" placeholder="搜公司名、品牌、城市、官网…" value="${esc(S.entQ)}">
      <select id="ent-country"><option value="">所有国家</option>${countryOptions}</select>
      <select id="ent-type"><option value="">所有类型</option>${Object.entries(ACCOUNT_KIND).map(([v,l]) => `<option value="${v}" ${S.entType===v?'selected':''}>${l}</option>`).join('')}</select>
      ${ownerOptions ? `<select id="ent-owner"><option value="">所有负责人</option>${ownerOptions}${S.entUnassigned ? `<option value="__none__" ${S.entOwner === '__none__' ? 'selected' : ''}>未指派 (${S.entUnassigned})</option>` : ''}</select>` : ''}
      <button class="btn primary" data-action="enterprise-search">搜索</button>
    </div>
    <div class="ent-grid">${cards || '<div class="empty" style="grid-column:1/-1"><b>还没有本地客户</b>点右上角「导入客户名录」上传展会名录 / 客户清单（xls / xlsx / csv），提交后会出现在这里。</div>'}</div>
    ${S.entTotal > 24 ? `<div class="pager"><span>第 ${S.entOffset + 1}–${Math.min(S.entOffset + 24, S.entTotal)} / ${S.entTotal.toLocaleString('en-US')}</span><div style="display:flex;gap:6px"><button class="btn small" data-action="enterprise-page" data-offset="${Math.max(0,S.entOffset-24)}" ${S.entOffset===0?'disabled':''}>上一页</button><button class="btn small" data-action="enterprise-page" data-offset="${S.entOffset+24}" ${S.entOffset+24>=S.entTotal?'disabled':''}>下一页</button></div></div>` : ''}
  </div>`;
}

/* 按地址判定国家：把缺国家的客户列出来，逐条给建议 + 依据，逐条采纳。
 *
 * 为什么不给「全部采纳」按钮：判定是推断，不是录入。一次点全部，等于用推断值
 * 覆盖了本该由人去核的国家字段，之后谁也分不清哪些是真地址、哪些是猜的。
 * 所以这里只有单条「采纳」——麻烦一点，但每一步都可追溯。
 */
async function showGeoScan() {
  setView('enterprises', '按地址判定国家');
  if (!S.geoScan) {
    S.geoScanBusy = true;
    try {
      S.geoScan = await api('/api/accounts/geo/scan', { method: 'POST', body: JSON.stringify({ limit: 500 }) });
    } finally { S.geoScanBusy = false; }
  }
  const d = S.geoScan;
  const t = d.tally || {};
  const rank = { certain: 0, likely: 1, ambiguous: 2, unknown: 3 };
  const items = [...(d.items || [])].sort((a, b) => (rank[a.verdict] - rank[b.verdict]) || String(a.name).localeCompare(String(b.name)));

  const addrOf = it => [it.address, it.city, it.province, it.phone].filter(Boolean).join(' · ') || '（没有地址字段）';
  const pillOf = it => {
    if (it.verdict === 'certain') return `<span class="pill green">确定 ${esc(it.label)} ${esc(it.code)}</span>`;
    if (it.verdict === 'likely') return `<span class="pill amber">可能 ${esc(it.label)} ${esc(it.code)}</span>`;
    if (it.verdict === 'ambiguous') return `<span class="pill">分不清</span>`;
    return `<span class="pill">判不出来</span>`;
  };
  const rowOf = it => `<tr data-row="${esc(it.id)}">
      <td><b>${esc(it.name)}</b><div class="hint" style="margin-top:2px">${esc(addrOf(it))}</div></td>
      <td>${pillOf(it)}<div class="hint" style="margin-top:3px">${esc(it.text || '')}</div></td>
      <td class="num">${it.score || 0}</td>
      <td style="white-space:nowrap">${it.code
        ? `<button class="btn small primary" data-action="geo-adopt" data-id="${esc(it.id)}" data-code="${esc(it.code)}" data-name="${esc(it.name)}">采纳 ${esc(it.code)}</button>`
        : '<span class="hint">不采纳</span>'}</td>
    </tr>`;

  const group = (vd, title, hint) => {
    const rows = items.filter(x => x.verdict === vd);
    if (!rows.length) return '';
    return `<div class="card"><div class="card-head"><h2>${title}</h2><span class="hint">${rows.length} 家 · ${hint}</span></div>
      <table class="table"><thead><tr><th>客户 / 地址</th><th>判定与依据</th><th class="num">分值</th><th></th></tr></thead>
      <tbody>${rows.map(rowOf).join('')}</tbody></table></div>`;
  };

  $('#view').innerHTML = `<div class="page">
    <button class="back" data-action="back-enterprises">← 返回本地客户数据库</button>
    <div class="page-head"><div><h1>按地址判定国家</h1>
      <p>扫了 <b>${d.scanned}</b> 家缺国家的客户：确定 ${t.certain || 0} · 可能 ${t.likely || 0} · 分不清 ${t.ambiguous || 0} · 判不出来 ${t.unknown || 0}。
      <b>已写库 ${d.written || 0} 条</b> —— 判定不会自动落库，点「采纳」才写。</p></div>
      <div class="actions"><button class="btn" data-action="geo-rescan">重新扫描</button></div></div>
    <div class="sync-note" style="margin-bottom:10px">
      判定只用地址里已有的线索（国家名、中国省市、电话区号、邮编格式），不查外部库。
      「确定」＝两条独立证据同指一国，「可能」＝只有一条，「分不清」＝证据指向两个国家（例如刚果（布）/刚果（金）），这种**不要**采纳。
    </div>
    ${group('certain', '确定', '两条以上独立证据')}
    ${group('likely', '可能', '只有一条证据，建议人工核一下再采纳')}
    ${group('ambiguous', '分不清', '证据指向多个国家，采纳会写错')}
    ${group('unknown', '判不出来', '地址里没有国家线索')}
    ${items.length ? '' : '<div class="empty"><b>没有缺国家的客户</b>所有客户的国家字段都已经填好。</div>'}
  </div>`;
}

/* 采纳一条：写 country / country_code，然后把这一行从待办里去掉。
   只写这两列 —— 不碰地址、不改 quality_flags，避免"顺手"改了别的东西。 */
async function adoptGeoCountry(id, code, name) {
  try {
    const r = await api('/api/accounts/geo/apply', { method: 'POST', body: JSON.stringify({ id, code }) });
    toast(`${name || id} → ${r.account?.country || code}（${code}）`);
    if (S.geoScan) {
      S.geoScan.items = (S.geoScan.items || []).filter(x => x.id !== id);
      S.geoScan.scanned = Math.max(0, (S.geoScan.scanned || 1) - 1);
      S.geoScan.written = (S.geoScan.written || 0) + 1;
    }
    await showGeoScan();
  } catch (e) { toast(e.message, true); }
}

/* 在客户档案里采纳：写完重新打开档案，让页面上的国家变成真值。
   顺手把扫描缓存清掉 —— 那一行已经不在待办里了，留着会显示过期数据。 */
async function geoAdoptHere(id, code, name) {
  try {
    const r = await api('/api/accounts/geo/apply', { method: 'POST', body: JSON.stringify({ id, code }) });
    toast(`${name || id} → ${r.account?.country || code}（${code}）`);
    S.geoScan = null;
    await openEnterprise(id);
  } catch (e) { toast(e.message, true); }
}

async function openEnterprise(id) {
  setView('enterprises', '客户档案');
  const d = await api(`/api/accounts/${encodeURIComponent(id)}`);
  const c = d.account;
  /* 缺国家的档案顺手判一次，把依据摊开给用户看。判定失败不影响页面 ——
     这只是一个辅助卡片，不能因为它挂了整张档案都打不开。 */
  let geo = null;
  if (!String(c.country_code || '').trim()) {
    try { geo = await api(`/api/accounts/geo/preview?account_id=${encodeURIComponent(id)}`); }
    catch { geo = null; }
  }
  const qs = Number(c.quality_score || 0);
  const cats = Array.isArray(c.categories) ? c.categories : String(c.categories || '').split(';').filter(Boolean);
  /* 联系人姓名 / 职位 / 邮箱都是外部数据（客户自己填的），必须跳过翻译；
     但「未命名联系人」「邮箱未解锁」是我们说的界面话，得留在可翻译节点里。
     所以按"有没有值"决定挂不挂 data-i18n-skip，而不是无条件挂。 */
  const extOr = (v, orText, cls) => (v
    ? `<${cls} class="data-name" data-i18n-skip="external">${esc(v)}</${cls}>`
    : `<${cls}>${orText}</${cls}>`);
  const contacts = (d.contacts || []).map(x => `<div class="contact-card"><div class="ent-logo data-name" data-i18n-skip="external" style="width:28px;height:28px;font-size:9px">${esc((x.name || '?').slice(0,1))}</div><div><b${x.name ? ' class="data-name" data-i18n-skip="external"' : ''}>${esc(x.name || '未命名联系人')}</b><p>${extOr(x.title, '—', 'span')} · ${extOr(x.email, '邮箱未解锁', 'span')}</p></div><button class="btn small" data-action="unlock-contact">解锁</button></div>`).join('');
  const quotes = (d.quotes || []).map(q => `<tr class="clickable" data-action="open-quote-row" data-id="${esc(q.id)}"><td class="mono">${esc(q.id)}</td><td>${statusPill(q.status)}</td><td class="num">${moneyIn(q.total, String(q.currency || 'USD').trim())}</td><td class="hint">${esc(dateOnly(q.valid_until))}</td></tr>`).join('');
  const opps = (d.opportunities || []).map(o => `<tr><td class="mono">${esc(o.id)}</td><td>${esc(o.stage)}</td><td class="num">${o.amount ? moneyIn(o.amount, o.currency) : '—'}</td><td class="hint">${esc(o.next_action || '')}</td></tr>`).join('');
  /* 这条线索还没变成客户主档时，「新建报价」一定是灰的 —— 报价外键指向
     petin_core.companies，硬点只会在后台撞 foreign key。所以先把话说清楚。 */
  const promoted = Boolean(c.company_id);
  /* 国家判定卡：只在缺 country_code 时出现。依据要一条条列出来，
     只说"疑似荷兰"没有意义 —— 用户没法判断该不该采纳。
     「为什么」一栏有两种来源：geo.reason 是固定的判定说明（纯界面文案，要翻）,
     geo.text 是 describeGuess() 拼出来的**逐条依据**（带省名、字段名，属于证据）。
     两者必须分开放：写成 `${reason || text}` 会把证据当成说明塞进可翻译节点。 */
  const geoWhy = geo
    ? (geo.reason
        ? `<b>${esc(geo.reason)}</b>`
        : `<b class="data-text" data-i18n-skip="external">${esc(geo.text || '')}</b>`)
    : '';
  const geoCard = geo ? `<div class="card"><div class="card-head"><h2>国家判定</h2>
      <span class="hint">${geo.verdict === 'certain' ? '确定' : geo.verdict === 'likely' ? '可能' : geo.verdict === 'ambiguous' ? '分不清' : '判不出来'}</span></div>
    <div class="fact-grid" style="padding-bottom:0">
      <div><span>结论</span><b>${geo.code ? `<span class="data-name" data-i18n-skip="external">${esc(geo.label)}</span>（${esc(geo.code)}）` : '无法判断'}</b></div>
      <div><span>分值</span><b>${geo.score || 0}</b></div>
      <div style="grid-column:1/-1"><span>为什么</span>${geoWhy}</div>
    </div>
    ${(geo.evidence || []).length ? `<div style="padding:8px 14px 0">
      <table class="table"><thead><tr><th>依据</th><th>命中</th><th class="num">权重</th></tr></thead><tbody>
      ${(geo.evidence || []).map(e => `<tr><td class="data-text" data-i18n-skip="external">${esc(e.note || '')}</td><td class="mono">${esc(e.match || '')}</td><td class="num">${e.weight}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="sync-note">地址、城市、电话里都没有国家线索，只能人工补。</div>'}
    ${(geo.candidates || []).length > 1 ? `<div class="sync-note"><span>候选：</span><span class="data-name" data-i18n-skip="external">${(geo.candidates || []).map(x => `${esc(x.code)}（${x.score}）`).join(' / ')}</span> —— 分不清时不要硬填。</div>` : ''}
    <div style="padding:10px 14px 14px;display:flex;gap:8px;align-items:center">
      ${geo.code
        ? `<button class="btn primary" data-action="geo-adopt-here" data-id="${esc(c.id)}" data-code="${esc(geo.code)}" data-name="${esc(c.name)}">采纳 ${esc(geo.code)}</button>`
        : ''}
      <span class="hint">采纳只写「国家」和「国家代码」两列，不改地址。</span>
    </div></div>` : '';
  $('#view').innerHTML = `<div class="page">
    <button class="back" data-action="back-enterprises">← 返回本地客户数据库</button>
    <div class="page-head"><div><div class="detail-head"><h1 class="data-name" data-i18n-skip="external">${esc(c.name)}</h1>
        <span class="pill green">${esc(ACCOUNT_KIND[c.kind] || c.kind || '')}</span>
        <span class="pill data-name" data-i18n-skip="external">${esc(c.country || '—')}</span>
        ${promoted ? '<span class="pill blue">已转客户</span>' : '<span class="pill amber">未转客户</span>'}</div>
      <p><span class="data-name" data-i18n-skip="external">${[c.name_en, c.city, c.brand && ('品牌 ' + c.brand)].filter(Boolean).map(esc).join(' · ') || '—'}</span> · 质量分 ${qs}</p></div>
      <div class="actions">
        <button class="btn" data-action="account-edit" data-id="${esc(c.id)}">编辑档案</button>
        <button class="btn" data-action="account-assign" data-id="${esc(c.id)}">${d.owner ? '转移客户' : '指派负责人'}</button>
        <button class="btn" data-action="open-playbook" data-id="customer-due-diligence" data-case-type="company" data-case-id="${esc(c.id)}">客户背调</button>
        ${promoted
          ? `<button class="btn primary" data-action="new-quote-for-account" data-id="${esc(c.id)}">新建报价</button>`
          : `<button class="btn primary" data-action="promote-account" data-id="${esc(c.id)}" data-name="${esc(c.name)}">转为客户并报价</button>`}
      </div></div>
    <div class="detail-grid">
      <div class="col">
        <div class="card"><div class="card-head"><h2>客户档案</h2><span class="hint">${esc(c.id)}</span></div>
          <div class="fact-grid">
            <div><span>官网</span><b>${c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.website)}</a>` : '—'}</b></div>
            <div><span>域名</span><b>${esc(c.domain || '—')}</b></div>
            <div><span>类型</span><b>${esc(c.business_type || ACCOUNT_KIND[c.kind] || '—')}</b></div>
            <div><span>地区</span><b>${esc([c.province, c.city].filter(Boolean).join(' · ') || '—')}</b></div>
            <div><span>成立年份</span><b>${esc(c.founded_year || '—')}</b></div>
            <div><span>员工</span><b>${esc(c.employee_count || '—')}</b></div>
            <div><span>年营收</span><b>${esc(c.annual_revenue || '—')}</b></div>
            <div><span>联系方式</span><b>${c.email || c.phone ? '有（需解锁）' : '—'}</b></div>
            <div><span>成立地</span><b>${esc(c.founder || '—')}</b></div>
            <div><span>认证</span><b>${esc(c.certifications || '—')}</b></div>
            <div><span>负责人</span><b>${d.owner
              ? esc(d.owner.name || d.owner.email)
              : '<span style="color:var(--amber)">未指派</span>'}</b></div>
          </div>
          ${cats.length ? `<div style="padding:0 14px 12px"><div class="ent-cats">${cats.map(x => `<span>${esc(x)}</span>`).join('')}</div></div>` : ''}
          ${c.description ? `<div class="sync-note">${esc(c.description)}</div>` : ''}
        </div>
        ${geoCard}
        <div class="card"><div class="card-head"><h2>来源</h2><span class="hint">${d.batch ? '导入批次' : '手工录入'}</span></div>
          <div class="sync-note">${d.batch
            ? `<div>· ${esc(d.batch.filename)}</div><div>· 该批次共 ${d.batch.rows_total} 行，提交 ${d.batch.rows_committed} 行 · ${fmtTime(d.batch.created_at)}</div>`
            : '<div>· 手工录入或历史数据，无导入批次</div>'}</div></div>
        <div class="card"><div class="card-head"><h2>报价</h2><span class="hint">${(d.quotes || []).length} 张</span></div>
          ${quotes ? `<table class="table"><thead><tr><th>报价号</th><th>状态</th><th class="num">总额</th><th>有效期</th></tr></thead><tbody>${quotes}</tbody></table>`
            : `<div class="empty" style="padding:20px">${promoted ? '还没有报价，点右上角「新建报价」。' : '还没有转成客户主档，转完才能开报价。'}</div>`}</div>
      </div>
      <div class="col">
        <div class="card"><div class="card-head"><h2>联系人</h2><span class="hint">${(d.contacts || []).length} 人 · 脱敏</span></div>
          ${contacts || '<div class="empty" style="padding:20px">这次导入的表里没有联系人列；后续可单独补录。</div>'}</div>
        <div class="card"><div class="card-head"><h2>商机</h2><span class="hint">${(d.opportunities || []).length} 条</span></div>
          ${opps ? `<table class="table"><thead><tr><th>商机</th><th>阶段</th><th class="num">金额</th><th>下一步</th></tr></thead><tbody>${opps}</tbody></table>`
            : '<div class="empty" style="padding:20px">还没有商机。这条客户还没进入跟进流程。</div>'}</div>
        ${(d.events || []).length ? `<div class="card"><div class="card-head"><h2>动态</h2><span class="hint">谁在什么时候改了什么</span></div>
          <div class="pipe-timeline">${d.events.map(e => {
            const p = e.payload || {};
            const label = e.type === 'account.owner_changed'
              ? `负责人 ${p.from_name || '未指派'} → ${p.to_name || '未指派'}`
              : e.type;
            return `<div><span>${fmtTime(e.created_at)}</span><b>${esc(label)}</b><span class="hint">${esc(e.actor || '')}</span></div>`;
          }).join('')}</div></div>` : ''}
      </div>
    </div>
  </div>`;
}

/* 客户档案的新建 / 编辑。
   之前这块只能靠 Excel 导入：想手工加一家、或者改个电话，没有入口。
   字段顺序按外贸看客户的习惯排：先身份（名称/类型/国家），再联系方式，
   再品类与备注 —— 地址放最后，因为它是判定国家的依据，不是第一眼要看的。 */
function accountModal(a = {}, members = null) {
  const team = members || S.entMembers || [];
  /* 负责人下拉的选项是成员姓名 —— 数据，不是界面文案。
     不标 external 的话，英文界面上这个下拉会列出一排名为「身份验收」的中文选项，
     而它右侧的 label 已经翻成了 Owner，看上去就像漏翻。 */
  const ownerOpts = `<option value="">未指派</option>${team.map(m => `<option class="data-name" data-i18n-skip="external" value="${esc(m.id)}" ${a.owner_user_id === m.id ? 'selected' : ''}>${esc(m.name || m.email || m.id)}</option>`).join('')}`;
  const isNew = !a.id;
  showModal(`<div class="modal-head"><h2>${isNew ? '新建客户' : '编辑客户'}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="acc-id" value="${esc(a.id || '')}">
    <div class="form-grid">
      <label>客户名称<input id="acc-name" value="${esc(a.name || '')}" placeholder="上海宠幸宠物用品有限公司"></label>
      <label>类型<select id="acc-kind">${Object.entries(ACCOUNT_KIND).map(([v, l]) => `<option value="${v}" ${(a.kind || 'customer') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>英文名<input id="acc-name-en" value="${esc(a.name_en || '')}"></label>
      <label>当地语言名<input id="acc-name-local" value="${esc(a.name_local || '')}"></label>
      <label>国家代码<input id="acc-cc" value="${esc(a.country_code || '')}" placeholder="CN" maxlength="2" style="text-transform:uppercase"></label>
      <label>国家名<input id="acc-country" value="${esc(a.country || '')}" placeholder="中国"></label>
      <label>省 / 州<input id="acc-province" value="${esc(a.province || '')}"></label>
      <label>城市<input id="acc-city" value="${esc(a.city || '')}"></label>
      <label class="full">地址<input id="acc-address" value="${esc(a.address || '')}" placeholder="上海市松江区九亭镇涞坊路1000号"></label>
      <label>电话<input id="acc-phone" value="${esc(a.phone || '')}"></label>
      <label>邮箱<input id="acc-email" value="${esc(a.email || '')}"></label>
      <label>官网<input id="acc-website" value="${esc(a.website || '')}" placeholder="https://"></label>
      <label>域名<input id="acc-domain" value="${esc(a.domain || '')}" placeholder="example.com"></label>
      <label>业务类型<input id="acc-btype" value="${esc(a.business_type || '')}" placeholder="品牌商 / 进口商 / 批发商"></label>
      <label>负责人<select id="acc-owner">${ownerOpts}</select></label>
      <label>品牌<input id="acc-brand" value="${esc(a.brand || '')}"></label>
      <label class="full">品类（逗号分隔）<input id="acc-cats" value="${esc((Array.isArray(a.categories) ? a.categories : String(a.categories || '').split(/[,;，；]/)).filter(Boolean).join(', '))}"></label>
      <label class="full">备注<textarea id="acc-desc" rows="2">${esc(a.description || '')}</textarea></label>
    </div>
  </div>
  <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="account-save">保存</button></div>`);
}

/* 组织内转移客户：只改负责人，不动档案其它字段。
   单独一个入口而不是塞进编辑弹窗 —— 转移是日常动作，编辑档案是偶尔的事。
   转出会留一条 account.owner_changed 事件，客户时间线上能查到谁在什么时候转的。 */
async function accountAssign(id) {
  const d = await api(`/api/accounts/${encodeURIComponent(id)}`);
  const members = d.members || [];
  if (!members.length) return toast('这个租户没有可转的成员', true);
  const cur = d.account.owner_user_id || '';
  showModal(`<div class="modal-head"><h2>转移客户</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="sync-note">把 <b>${esc(d.account.name)}</b> 交给另一个人负责；选「未指派」等于收回。</div>
      <label>负责人<select id="assign-owner"><option value="" ${cur ? '' : 'selected'}>未指派（收回）</option>${members.map(m => `<option value="${esc(m.id)}" ${cur === m.id ? 'selected' : ''}>${esc(m.name || m.email || m.id)} · ${esc(m.role || '')}</option>`).join('')}</select></label>
      <input type="hidden" id="assign-id" value="${esc(id)}">
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="account-assign-save">确认转移</button></div>`);
}

async function accountAssignSave() {
  const id = $('#assign-id').value;
  const owner = $('#assign-owner').value;
  try {
    await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ owner_user_id: owner }) });
    closeModal();
    toast(owner ? '已转移' : '已收回为未指派');
    await openEnterprise(id);
  } catch (e) { toast(e.message, true); }
}

async function saveAccount() {
  const id = $('#acc-id').value;
  const payload = {
    name: $('#acc-name').value.trim(),
    kind: $('#acc-kind').value,
    name_en: $('#acc-name-en').value.trim(),
    name_local: $('#acc-name-local').value.trim(),
    country_code: $('#acc-cc').value.trim().toUpperCase(),
    country: $('#acc-country').value.trim(),
    province: $('#acc-province').value.trim(),
    city: $('#acc-city').value.trim(),
    address: $('#acc-address').value.trim(),
    phone: $('#acc-phone').value.trim(),
    email: $('#acc-email').value.trim(),
    website: $('#acc-website').value.trim(),
    domain: $('#acc-domain').value.trim(),
    business_type: $('#acc-btype').value.trim(),
    brand: $('#acc-brand').value.trim(),
    categories: $('#acc-cats').value.split(/[,;，；]/).map(x => x.trim()).filter(Boolean),
    description: $('#acc-desc').value.trim(),
    /* 空串 = 未指派。后端会把它写成 NULL，不会当成"没改这个字段"，
       否则一旦指派过就再也退不回未指派。 */
    owner_user_id: $('#acc-owner')?.value || '',
  };
  if (!payload.name) return toast('客户名称必填', true);
  try {
    if (id) await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/accounts', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    toast(id ? '客户档案已更新' : '客户已创建');
    if (id) await openEnterprise(id); else await showEnterprises();
  } catch (e) { toast(e.message, true); }
}

/* 线索 → 客户主档。报价外键指向 petin_core.companies，不先建主档开不了单。 */
async function promoteAccountAndQuote(id) {
  try {
    const r = await api(`/api/accounts/${encodeURIComponent(id)}/promote`, { method: 'POST', body: '{}' });
    toast(r.created ? '已转为客户主档' : '已经是客户主档');
    await openNewQuote({ id: r.company.id, name: r.company.name, country_code: '' });
  } catch (e) { toast(e.message, true); }
}

/* ------------------------------------------------------ 市场中心 · 展会 ---
 * 展会不是一张"活动日程表"，它的价值在参展商：同一场展会里有哪些同行、
 * 我认识了几家、几家已经开单。所以参展商不另存一份，直接就是
 * accounts 里 source_batch_id = 本展会批次 的那些行 —— 导一次名录，两边都对。
 */
/* 一场展的"参展商有多少家"有两个来源，必须分开看：
   · 本地客户库 的 term count（这场展官方有多少家）—— exhibitor_count
   · 我们自己导进来的名录（accounts 里挂在这场展的）—— local_exhibitor_count
   两边都可能为 0，也可能都有值，所以取"有值的那个"来显示，并在详情里分列。 */
const showExhCount = s => Number(s.exhibitor_count || 0) || Number(s.local_exhibitor_count || 0);

async function showShows() {
  setView('shows', '展会 / Trade Show');
  const d = await api('/api/trade-shows');
  const shows = d.shows || [];
  const sugg = d.suggestions || [];
  S.shows = shows;
  const totalEx = shows.reduce((a, s) => a + showExhCount(s), 0);
  const reportTotal = shows.reduce((a, s) => a + Number(s.report_count || 0), 0);
  const gpiCount = shows.filter(s => s.source === 'gpi').length;
  const lastSync = shows.map(s => s.synced_at).filter(Boolean).sort().pop() || '';
  const next = shows.find(s => s.start_date && new Date(s.start_date) >= new Date()) || shows[0];

  $('#view').innerHTML = `<div class="page">
    <div class="page-head">
      <div><h1>展会 / Trade Show</h1>
        <p>市场中心的展会板块。${gpiCount ? `其中 ${gpiCount} 场从 本地客户库 同步（日期、场馆、参展商数、实地报告）；` : ''}自己导进来的名录会挂成参展商，同一批客户同时进「本地客户数据库」—— 不重复录两遍。</p></div>
      <div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn" data-action="shows-sync">从 本地客户库 同步</button><button class="btn primary" data-action="show-new">+ 新建展会</button></div>
    </div>
    <div class="kpis">
      <div class="kpi"><span>展会</span><b>${shows.length}</b><small>已登记</small></div>
      <div class="kpi"><span>参展商</span><b>${totalEx.toLocaleString('en-US')}</b><small>本地客户库 官方口径 + 本地名录</small></div>
      <div class="kpi"><span>报告</span><b>${reportTotal}</b><small>本地客户库 实地报告</small></div>
      <div class="kpi"><span>最近一场</span><b style="font-size:15px">${esc(next ? (next.edition ? next.edition + ' ' : '') + next.name : '—')}</b><small>${esc(next?.start_date ? dateOnly(next.start_date) : '日期未填')}</small></div>
      <div class="kpi"><span>待登记名录</span><b${sugg.length ? ' style="color:var(--amber)"' : ''}>${sugg.length}</b><small>已导入但还没归到展会</small></div>
    </div>
    ${sugg.length ? `<div class="card"><div class="card-head"><h2>这批导入还没归到展会</h2><span class="hint">一键登记，参展商自动挂上</span></div>
      <table class="table"><thead><tr><th>文件</th><th class="num">行数</th><th class="num">已进库</th><th>导入时间</th><th></th></tr></thead><tbody>
        ${sugg.map(b => `<tr><td>${esc(b.filename)}</td><td class="num">${b.rows_total}</td><td class="num">${b.account_count}</td><td class="hint">${fmtTime(b.created_at)}</td>
          <td><button class="btn small primary" data-action="show-from-batch" data-id="${esc(b.id)}">登记为展会</button></td></tr>`).join('')}
      </tbody></table></div>` : ''}
    <div class="ent-grid" style="margin-top:12px">
      ${shows.map(s => `<article class="ent-card" data-action="show-open" data-id="${esc(s.id)}">
        <div class="ent-top"><div class="${s.name ? 'ent-logo data-name' : 'ent-logo'}"${s.name ? ' data-i18n-skip="external"' : ''}>${esc((s.name || '展').slice(0, 2))}</div>
          <div style="min-width:0"><div class="ent-name data-name" data-i18n-skip="external">${esc((s.edition ? s.edition + ' ' : '') + s.name)}</div>
          <div class="ent-sub">${[s.city, s.country, s.venue].filter(Boolean).length ? `<span class="data-name" data-i18n-skip="external">${esc([s.city, s.country, s.venue].filter(Boolean).join(' · '))}</span>` : '地点未填'}</div></div></div>
        <div class="ent-cats">${[s.category, s.start_date ? dateOnly(s.start_date) + (s.end_date ? ' ~ ' + dateOnly(s.end_date) : '') : '', Number(s.report_count) ? `报告 ${s.report_count} 篇` : ''].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('') || '<span>待补信息</span>'}</div>
        <div class="ent-foot"><span class="conf">参展商 <b>${showExhCount(s).toLocaleString('en-US')} 家</b></span><span>${esc(s.source === 'import' ? '名录导入' : s.source === 'gpi' ? '本地客户库 同步' : '手工')}</span></div>
      </article>`).join('') || '<div class="empty" style="grid-column:1/-1"><b>还没有登记展会</b>上面那批「第140届广交会…」点一下「登记为展会」，参展商就自动挂进来了。</div>'}
    </div>
    <p class="hint" style="margin-top:12px">${gpiCount
      ? `本地客户库 展会最后同步于 ${esc(lastSync ? fmtTime(lastSync) : '—')}。本地客户库 上改了日期或新增展会，点「从 本地客户库 同步」即可；参展商名单仍在 本地客户库 展会页（本系统只存数量，不复制名单）。`
      : '还没有从 本地客户库 同步过展会。点右上角「从 本地客户库 同步」，21 场宠物展的日期、场馆、参展商数和实地报告会一起进来。'}</p>
  </div>`;
}

async function openShow(id) {
  setView('shows', '展会详情');
  const d = await api(`/api/trade-shows/${encodeURIComponent(id)}`);
  const s = d.show, ex = d.exhibitors || [], by = d.byCountry || [];
  const reports = d.reports || [];
  const gpiExh = Number(s.exhibitor_count || 0);
  const promoted = ex.filter(x => x.company_id).length;
  const missingCc = ex.filter(x => !x.country_code).length;
  $('#view').innerHTML = `<div class="page">
    <button class="back" data-action="shows-back">← 返回展会</button>
    <div class="page-head"><div><div class="detail-head"><h1>${esc((s.edition ? s.edition + ' ' : '') + s.name)}</h1>
        <span class="pill green">${esc(s.category || '宠物用品')}</span><span class="pill">${esc(s.city || '—')}</span></div>
      <p>${[s.start_date && dateOnly(s.start_date), s.end_date && '~ ' + dateOnly(s.end_date), s.venue, s.location, s.website && `<a href="${esc(s.website)}" target="_blank" rel="noopener">${esc(String(s.website).replace(/^https?:\/\//, ''))}</a>`].filter(Boolean).map(x => String(x).startsWith('<a ') ? x : esc(x)).join(' · ') || '日期与场馆未填'}</p></div>
      <div class="actions">
        ${d.external_roster_url ? `<a class="btn" href="${esc(d.external_roster_url)}" target="_blank" rel="noopener">在 本地客户库 看参展商名单 ↗</a>` : ''}
        ${d.has_local_roster ? `<button class="btn" data-action="show-pdf" data-id="${esc(s.id)}">导出参展商名单</button>` : ''}</div></div>
    <div class="kpis">
      <div class="kpi"><span>参展商</span><b>${(gpiExh || ex.length).toLocaleString('en-US')}</b><small>${gpiExh ? '本地客户库 官方口径' : '本场名录'}${gpiExh && ex.length ? ` · 本地已录 ${ex.length}` : ''}</small></div>
      <div class="kpi"><span>实地报告</span><b>${reports.length}</b><small>${reports.length ? '本地客户库 现场报道' : '还没有这场展的报告'}</small></div>
      <div class="kpi"><span>${d.has_local_roster ? '已转客户' : '覆盖国家/地区'}</span><b>${d.has_local_roster ? promoted : (by.length || '—')}</b><small>${d.has_local_roster ? `还没开单 ${ex.length - promoted} 家` : (by.length ? esc(by.map(x => x.country_code).slice(0, 6).join(' · ')) : '本场没有本地名录')}</small></div>
      <div class="kpi"><span>来源</span><b style="font-size:15px">${esc(s.source === 'import' ? '名录导入' : s.source === 'gpi' ? '本地客户库 同步' : '手工')}</b><small>${esc(s.source === 'gpi' ? (s.synced_at ? '同步于 ' + fmtTime(s.synced_at) : '本地客户库') : (s.source_batch_id || '—'))}</small></div>
    </div>
    ${reports.length ? `<div class="card"><div class="card-head"><h2>实地报告</h2><span class="hint">${reports.length} 篇 · 来自 本地客户库 现场报道</span></div>
      ${reports.map(r => `<div class="event" style="border-top:0;padding:10px 14px">
        <div style="flex:1;min-width:0">
          <b style="font-size:11px">${r.edition ? `<span class="pill" style="margin-right:5px">${esc(r.edition)} 届</span>` : ''}${esc(r.title)}</b>
          <p style="margin:3px 0 0;font-size:9.5px;color:var(--muted);line-height:1.6">${esc(r.excerpt || '')}</p>
          <p style="margin:4px 0 0;font-size:8.5px;color:var(--faint)">${esc(r.published_at ? dateOnly(r.published_at) : '')}${r.match_kind === 'series' ? ' · 同系列往届报告' : ''}</p>
        </div>
        <a class="btn small" href="${esc(r.url)}" target="_blank" rel="noopener" style="align-self:center">读原文 ↗</a>
      </div>`).join('')}</div>` : ''}
    <div class="card"><div class="card-head"><h2>参展商</h2><span class="hint">${ex.length
      ? `${ex.length} 家 · 点名字看客户档案${missingCc ? ` · <b style="color:var(--amber)">${missingCc} 家缺国家</b>（名录源文件没带国家列）` : ''}`
      : (gpiExh > 0 ? `本系统 0 家 · 本地客户库 官方口径 ${gpiExh.toLocaleString('en-US')} 家` : '本场没有参展商')}</span></div>
      ${ex.length ? `<table class="table"><thead><tr><th>公司</th><th>国家 / 城市</th><th>品类</th><th>官网</th><th class="num">质量</th><th>状态</th></tr></thead><tbody>
        ${ex.map(x => `<tr class="clickable" data-action="open-enterprise" data-id="${esc(x.id)}">
          <td><b>${esc(x.name)}</b>${x.name_en ? `<div class="hint">${esc(x.name_en)}</div>` : ''}</td>
          <td>${esc(x.country_code || '—')}${x.city ? ' · ' + esc(x.city) : ''}</td>
          <td class="hint">${esc((Array.isArray(x.categories) ? x.categories : []).slice(0, 2).join(' / ')) || '—'}</td>
          <td class="hint">${x.website ? `<a href="${esc(x.website)}" target="_blank" rel="noopener">${esc(String(x.website).replace(/^https?:\/\//, '').slice(0, 28))}</a>` : '—'}</td>
          <td class="num">${x.quality_score ?? '—'}</td>
          <td>${x.company_id ? '<span class="pill green">已转客户</span>' : '<span class="pill">待跟进</span>'}</td>
        </tr>`).join('')}
      </tbody></table>` : (d.external_roster_url && gpiExh > 0
        ? `<div class="empty" style="padding:24px"><b>这 ${gpiExh.toLocaleString('en-US')} 家参展商在 本地客户库，不在本系统</b>
            <div style="margin:6px 0 10px;line-height:1.7">本系统只记数量、不复制名单 —— 本地客户库 那边每周都在增补，抄进来第二天就旧了。
            要把这场的参展商变成可跟进的客户，走「名录导入」：把名单导成批次，登记为展会时就会自动挂上来。</div>
            <a class="btn primary" href="${esc(d.external_roster_url)}" target="_blank" rel="noopener">去 本地客户库 看这 ${gpiExh.toLocaleString('en-US')} 家 ↗</a></div>`
        : '<div class="empty" style="padding:24px"><b>这条展会没有挂参展商</b>它可能是手工建的；参展商来自导入的名录批次。</div>')}
    </div>
  </div>`;
}

function showNewModal() {
  showModal(`<div class="modal-head"><h2>新建展会</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label class="full">展会名称 *<input id="ts-name" placeholder="广交会 / Global Pet Expo"></label>
      <label>届次<input id="ts-edition" placeholder="第140届"></label>
      <label>展区 / 品类<input id="ts-cat" placeholder="宠物用品展区"></label>
      <label>城市<input id="ts-city" placeholder="广州"></label>
      <label>国家<input id="ts-country" placeholder="China"></label>
      <label>开始<input id="ts-start" type="date"></label>
      <label>结束<input id="ts-end" type="date"></label>
      <label>场馆<input id="ts-venue" placeholder="广交会展馆 A 区"></label>
      <label>官网<input id="ts-web" placeholder="https://"></label>
    </div></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="show-save">创建</button></div>`);
}

async function saveShow() {
  const name = ($('#ts-name')?.value || '').trim();
  if (!name) return toast('展会名称必填', true);
  try {
    const r = await api('/api/trade-shows', { method: 'POST', body: JSON.stringify({
      name, edition: $('#ts-edition').value.trim(), category: $('#ts-cat').value.trim(),
      city: $('#ts-city').value.trim(), country: $('#ts-country').value.trim(),
      start_date: $('#ts-start').value || null, end_date: $('#ts-end').value || null,
      venue: $('#ts-venue').value.trim(), website: $('#ts-web').value.trim(), source: 'manual',
    }) });
    closeModal(); toast('展会已创建'); await showShows();
  } catch (e) { toast(e.message, true); }
}

async function showFromBatch(batchId) {
  try {
    const r = await api('/api/trade-shows', { method: 'POST', body: JSON.stringify({ source_batch_id: batchId }) });
    toast(r.created === false ? '这个批次已经登记过了，已为你打开' : '已登记为展会，参展商已挂上');
    await showShows();
  } catch (e) { toast(e.message, true); }
}

/* 从 本地客户库 拉展会。本地客户库 那边是 WordPress，云端连不到它的 MySQL，只能走 HTTP。
   同步是「覆盖式更新」：日期、场馆、参展商数量、实地报告都以 本地客户库 为准；
   但 source='import' 的展会不动（那是自己导名录建的，本地客户库 上未必有），
   本地客户库 上消失的展会也不删 —— 展会办过了是历史事实，删了就查不到当时的客户是从哪儿来的。 */
async function syncShowsFromGpi(btn) {
  const b = btn && btn.tagName === 'BUTTON' ? btn : null;
  const label = b ? b.textContent : '';
  if (b) { b.disabled = true; b.textContent = '同步中…'; }
  try {
    toast('正在从 本地客户库 同步展会…');
    const r = await api('/api/trade-shows/sync', { method: 'POST' });
    const add = r.inserted || 0, upd = r.updated || 0;
    toast(`同步完成：本地客户库 上 ${r.source ?? 0} 场 · 新增 ${add} 场 · 更新 ${upd} 场 · 实地报告 ${r.reports ?? 0} 篇${r.unlinkedReports ? `（${r.unlinkedReports} 篇没挂到任何展会）` : ''}`);
    await showShows();
  } catch (e) {
    toast(e.message, true);
    if (b) { b.disabled = false; b.textContent = label || '从 本地客户库 同步'; }
  }
}

/* 导出参展商名单：CSV 而不是 PDF —— 名单是要拿去分给业务、导进 CRM 的，
   PDF 只能看不能改。文件名带展会名与日期，和单证导出的命名规则保持一致。 */
async function exportShowCsv(id) {
  try {
    const d = await api(`/api/trade-shows/${encodeURIComponent(id)}`);
    const s = d.show, ex = d.exhibitors || [];
    const head = ['公司', '英文名', '国家', '城市', '品类', '品牌', '官网', '邮箱', '质量分', '状态'];
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = ex.map(x => [
      x.name, x.name_en, x.country_code, x.city,
      (Array.isArray(x.categories) ? x.categories : []).join(' / '),
      x.brand, x.website, x.has_email ? '有' : '', x.quality_score,
      x.company_id ? '已转客户' : '待跟进',
    ].map(cell).join(','));
    const csv = '\uFEFF' + [head.map(cell).join(','), ...rows].join('\r\n');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const fname = `${(s.edition ? s.edition + '-' : '') + s.name}-参展商名单-${ex.length}家-${stamp}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('已导出 ' + fname);
  } catch (e) { toast(e.message, true); }
}

/* [页签全称, 英文键, 徽章短名] —— 徽章是个 28px 的小方块，原来只放
   分类名的第一个字（公/投/市/产/政/其），中文用户都认不全，英文更没法翻。
   现在用两字短名：既塞得进 28px，又是一个完整的词。 */
const INTEL_CATS = {
  '': ['全部', '', '全部'],
  company: ['公司新闻', 'company', '公司'],
  investment: ['投资并购', 'investment', '投资'],
  market: ['市场热点', 'market', '市场'],
  product: ['产品/新品', 'product', '产品'],
  regulation: ['政策/监管', 'regulation', '政策'],
  event: ['展会/活动', 'event', '展会'],
  other: ['其他', 'other', '其他']
};

async function showIntel() {
  setView('intel', '情报站');
  const [st, feed] = await Promise.all([api('/api/intel/stats'), api(`/api/intel/feed?category=${encodeURIComponent(S.intelCategory)}&limit=40`)]);
  S.intelStats = st; S.intelItems = feed.items;
  const can = S.role === 'admin';
  const t1 = (st.tiers || []).find(x => Number(x.tier) === 1) || { n: 0, active: 0 };
  const t2 = (st.tiers || []).find(x => Number(x.tier) === 2) || { n: 0, active: 0 };
  const tabs = Object.entries(INTEL_CATS).map(([k, [label]]) => `<button class="tab ${S.intelCategory===k?'active':''}" data-action="intel-filter" data-cat="${k}">${label}</button>`).join('');
  const items = feed.items.map(i => {
    const cat = INTEL_CATS[i.category]?.[0] || '其他';
    const short = INTEL_CATS[i.category]?.[2] || '其他';
    return `<div class="intel-item"><div class="intel-cat ${esc(i.category)}">${esc(short)}</div><div class="intel-body">
      <a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>
      <p>${esc(i.summary || '')}</p>
      <div class="intel-meta"><span>${esc(cat)}</span><span>${esc(i.source_name)}</span><span>${fmtTime(i.published_at || i.fetched_at)}</span>${i.company_name ? `<span class="co" data-action="open-enterprise" data-id="${esc(i.company_id)}">${esc(i.company_name)}</span>` : ''}</div>
    </div></div>`;
  }).join('');
  const cats = st.categories.map(x => `<div class="source-stat" style="display:flex;justify-content:space-between"><span>${esc(INTEL_CATS[x.category]?.[0] || x.category)}</span><b>${x.n}</b></div>`).join('');
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>情报站</h1><p>追踪 ${st.sources.total.toLocaleString('en-US')} 个来源：公司新闻、投资并购、市场热点、产品与政策。</p></div>
      <div class="actions">${can ? `<button class="btn" data-action="intel-sources">来源管理</button><button class="btn" data-action="intel-source-new">新增信源</button><button class="btn primary" data-action="intel-collect">采集活跃源</button>` : `<button class="btn" data-action="switch-role" data-role="admin">切换为 Admin 采集</button>`}</div></div>
    <div class="kpis">
      <div class="kpi"><span>来源池</span><b>${st.sources.total.toLocaleString('en-US')}</b><small>Tier1 ${t1.n} · Tier2 ${t2.n}</small></div>
      <div class="kpi"><span>今日新增</span><b>${st.items.today}</b><small>最近 24h</small></div>
      <div class="kpi"><span>情报总数</span><b>${st.items.total}</b><small>去重后</small></div>
      <div class="kpi"><span>最后采集</span><b style="font-size:15px">${st.sources.last_fetched ? fmtTime(st.sources.last_fetched) : '未采集'}</b><small>${st.sources.errors} 个错误源</small></div>
    </div>
    <div class="intel-layout">
      <div class="card"><div class="card-head"><h2>情报流</h2><span class="hint">按发布时间</span></div>
        <div class="tabs" style="padding:10px 14px 0;margin-bottom:0;flex-wrap:wrap">${tabs}</div>
        ${items || '<div class="empty"><b>还没有情报</b>启动采集，或先启用新闻源。</div>'}
      </div>
      <div class="col">
        <div class="card"><div class="card-head"><h2>来源覆盖</h2><span class="hint">${st.sources.active}/${st.sources.total}</span></div>
          <div class="source-stat">已注册 ${st.sources.total.toLocaleString('en-US')} 个来源：Tier1 权威源 ${t1.n} 个，Tier2 企业/目录源 ${t2.n} 个。当前启用 ${st.sources.active} 个。企业站点与只填了首页地址的源默认关闭 —— 首页采不到新闻，改成 RSS/栏目页地址后再启用。</div>
          <div style="padding:0 14px 14px"><div class="progress"><i style="width:${Math.max(1, st.sources.active/st.sources.total*100)}%"></i></div></div>
        </div>
        <div class="card"><div class="card-head"><h2>分类</h2><span class="hint">当前情报</span></div>${cats}</div>
        <div class="card"><div class="card-head"><h2>关注建议</h2></div><div class="source-stat">优先盯：投资并购、头部公司新闻、法规召回、展会新品。公司站点采集会直接绑定企业卡片。</div></div>
      </div>
    </div>
  </div>`;
}

async function toggleIntelSource(id, active) {
  try {
    await api(`/api/intel/sources/${id}/toggle`, { method: 'POST', body: JSON.stringify({ active }) });
    toast(active ? '来源已启用' : '来源已关闭');
    await openIntelSources();
  } catch (e) { toast(e.message, true); }
}

async function openIntelSources(q = S.intelSourceQ || '') {
  S.intelSourceQ = q;
  const r = await api(`/api/intel/sources?limit=100&q=${encodeURIComponent(q)}`);
  S.intelSources = r.items;
  const row = (s) => {
    const needUrl = s.metadata?.needs_feed_url === true;
    return `<tr>
      <td><b>${esc(s.name)}</b><div class="hint">${esc(s.url)}${needUrl ? ' · <span style="color:var(--amber)">待补订阅地址</span>' : ''}</div></td>
      <td><span class="pill ${s.tier === 1 ? 'green' : ''}">T${s.tier}</span></td>
      <td>${esc(s.source_type)}</td>
      <td>${esc(s.country || '—')}</td>
      <td class="mono">${Number(s.items || 0)}</td>
      <td><span class="pill ${s.active ? 'green' : ''}">${s.active ? '启用' : '关闭'}</span></td>
      <td class="hint">${s.last_fetched_at ? fmtTime(s.last_fetched_at) : '—'}${s.last_status === 'error' ? `<div style="color:var(--red)">${esc((s.last_error || '').slice(0, 40))}</div>` : ''}</td>
      <td style="white-space:nowrap">
        <button class="btn small" data-action="intel-source-test" data-id="${s.id}">试抓</button>
        <button class="btn small" data-action="intel-source-edit" data-id="${s.id}">编辑</button>
        <button class="btn small" data-action="toggle-intel-source" data-id="${s.id}" data-active="${s.active ? '0' : '1'}">${s.active ? '停用' : '启用'}</button>
        <button class="btn small" data-action="intel-source-del" data-id="${s.id}" data-items="${Number(s.items || 0)}">删除</button>
      </td></tr>`;
  };
  showModal(`<div class="modal-head"><h2>来源管理</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint" style="margin:0 0 10px">共 ${(S.intelStats?.sources?.total ?? 0).toLocaleString('en-US')} 个来源，这里按条件展示前 100 个。填站点首页采不到新闻 —— 要填 RSS/Atom 或栏目页地址。</p>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <input id="intel-src-q" placeholder="按名称或网址搜索" value="${esc(q)}" style="flex:1">
        <button class="btn" data-action="intel-source-search">搜索</button>
        <button class="btn primary" data-action="intel-source-new">新增信源</button>
      </div>
      <table class="table"><thead><tr><th>来源</th><th>等级</th><th>类型</th><th>国家</th><th>条目</th><th>状态</th><th>上次采集</th><th></th></tr></thead>
      <tbody>${r.items.map(row).join('') || '<tr><td colspan="8" class="hint">没有匹配的来源</td></tr>'}</tbody></table>
    </div><div class="modal-foot"><button class="btn" data-action="close-modal">关闭</button></div>`);
}

const INTEL_TYPE_OPTS = [['news', '新闻媒体'], ['association', '协会/机构'], ['market', '市场/研究'], ['investment', '投资并购'], ['company_site', '企业站点'], ['event', '展会活动'], ['other', '其他']];

/* 新增/编辑信源。编辑时 id 走隐藏域；url 单独强调，因为"填首页"是最常见的错。 */
function intelSourceModal(id = '') {
  const s = id ? (S.intelSources || []).find(x => String(x.id) === String(id)) : null;
  if (id && !s) return toast('先刷新来源列表再编辑', true);
  const v = s || { name: '', url: '', source_type: 'news', tier: 2, country: 'US', language: 'en', fetch_interval_minutes: 720, active: true };
  showModal(`<div class="modal-head"><h2>${s ? '编辑信源' : '新增信源'}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="sync-note">地址要填能给出一串条目的地方：RSS/Atom 最好（<span class="mono">/rss</span>、<span class="mono">/feed</span>、<span class="mono">feeds/news</span>），也可以填栏目的列表页。填成 <span class="mono">https://site.com</span> 这种首页，采回来只会是一条官网标题。</div>
      <div class="form-row">
        <div class="field full"><label>来源名称 *</label><input id="isrc-name" placeholder="Petfood Industry" value="${esc(v.name)}"></div>
        <div class="field full"><label>网址 *</label><input id="isrc-url" placeholder="https://www.petfoodindustry.com/rss/" value="${esc(v.url)}"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>类型</label><select id="isrc-type">${INTEL_TYPE_OPTS.map(([k, t]) => `<option value="${k}" ${v.source_type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="field"><label>等级</label><select id="isrc-tier">${[1, 2, 3].map(t => `<option value="${t}" ${Number(v.tier) === t ? 'selected' : ''}>Tier ${t}${t === 1 ? '（权威）' : t === 3 ? '（补充）' : ''}</option>`).join('')}</select></div>
        <div class="field"><label>国家</label><input id="isrc-country" maxlength="2" placeholder="US" value="${esc(v.country || '')}"></div>
        <div class="field"><label>语言</label><input id="isrc-lang" placeholder="en" value="${esc(v.language || 'en')}"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>采集间隔（分钟）</label><input id="isrc-interval" type="number" min="15" max="10080" value="${Number(v.fetch_interval_minutes || 720)}"></div>
        <div class="field"><label>状态</label><select id="isrc-active"><option value="1" ${v.active ? 'selected' : ''}>启用</option><option value="0" ${v.active ? '' : 'selected'}>关闭</option></select></div>
      </div>
      <input type="hidden" id="isrc-id" value="${esc(id)}">
      <div id="isrc-test" class="hint"></div>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn" data-action="intel-source-test" data-id="${esc(id)}" ${id ? '' : 'disabled title="先保存再试抓"'}>试抓</button><button class="btn primary" data-action="intel-source-save">保存</button></div>`);
}

async function saveIntelSource() {
  const id = $('#isrc-id').value;
  const payload = {
    name: $('#isrc-name').value.trim(),
    url: $('#isrc-url').value.trim(),
    source_type: $('#isrc-type').value,
    tier: Number($('#isrc-tier').value),
    country: $('#isrc-country').value.trim().toUpperCase(),
    language: $('#isrc-lang').value.trim() || 'en',
    fetch_interval_minutes: Number($('#isrc-interval').value || 720),
    active: $('#isrc-active').value === '1',
  };
  if (!payload.name) return toast('来源名称必填', true);
  if (!payload.url) return toast('网址必填', true);
  try {
    if (id) await api(`/api/intel/sources/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    else await api('/api/intel/sources', { method: 'POST', body: JSON.stringify(payload) });
    toast(id ? '信源已更新' : '信源已新增');
    /* 保存后清掉搜索词再刷新：改了名字还在按旧名字过滤，列表会突然"空了"，
       看起来像保存把源弄丢了。 */
    await openIntelSources('');
    await showIntel();
  } catch (e) {
    toast(e.message, true);
    const box = $('#isrc-test');
    if (box) box.textContent = e.message;
  }
}

/* 试抓：录入完当场看这个地址能不能出条目，别等定时器跑了才发现 403。 */
async function testIntelSource(id) {
  if (!id) return toast('先保存再试抓', true);
  const box = $('#isrc-test');
  if (box) box.textContent = '正在试抓…';
  try {
    const r = await api(`/api/intel/sources/${id}/collect`, { method: 'POST', body: JSON.stringify({}) });
    const msg = r.status === 'ok'
      ? `抓取成功：解析 ${r.fetched} 条，入库/更新 ${r.added} 条`
      : `抓取失败：${r.error || '未知原因'}`;
    if (box) box.textContent = msg;
    toast(msg, r.status !== 'ok');
    if (r.status === 'ok') { await openIntelSources(); await showIntel(); }
  } catch (e) {
    if (box) box.textContent = e.message;
    toast(e.message, true);
  }
}

/* 删源会连带删掉它抓到的情报，所以先问一句；已采到条目的源默认劝退（改停用）。 */
async function deleteIntelSource(id, items) {
  if (items > 0) return toast(`这个来源下已有 ${items} 条情报，删除会一并清掉；只想停止采集请点「停用」`, true);
  if (!confirm('确认删除这个信源？')) return;
  try {
    await api(`/api/intel/sources/${id}`, { method: 'DELETE' });
    toast('信源已删除');
    await openIntelSources();
    await showIntel();
  } catch (e) { toast(e.message, true); }
}

async function collectIntel() {
  try {
    toast('采集中…');
    const r = await api('/api/intel/collect', { method: 'POST', body: JSON.stringify({ limit: 5 }) });
    const added = r.results.reduce((a, x) => a + (x.added || 0), 0);
    toast(`采集完成：${r.sources} 个源，新增/更新 ${added} 条`);
    await showIntel();
  } catch (e) { toast(e.message, true); }
}

function docExportHtml() {
  return `<div class="pb-section"><h2>生成正式单据 PDF</h2><div class="pb-calc">
    <button class="btn" data-action="export-doc" data-type="ci">CI 商业发票</button>
    <button class="btn" data-action="export-doc" data-type="pl">PL 装箱单</button>
    <button class="btn" data-action="export-doc" data-type="booking">Booking 订舱</button>
    <button class="btn primary" data-action="export-doc" data-type="customs">报关单</button>
    <div style="grid-column:1/-1" class="hint">使用当前 Case Context 的客户/金额/贸易术语；没有上下文时生成示例单据。生成后人工核对再盖章。</div>
  </div></div>`;
}
async function exportDoc(type) {
  try {
    const v = S.playbookCase?.values || {};
    const qty = Number(v.quantity || 0) || 1;
    const amount = Number(v.amount || 1000);
    const data = {
      buyer: v.buyer || v.company_name || 'Sample Buyer', consignee: v.consignee || v.company_name || 'Sample Consignee',
      invoice_no: v.quote_id || v.order_id || 'INV-DRAFT', contract_no: v.order_id || v.quote_id || '',
      incoterm: v.incoterm || 'FOB', pol: v.pol || 'Ningbo', pod: v.destination || v.country || 'Los Angeles',
      amount, currency: v.currency || 'USD', product: v.product || 'Pet product', quantity: qty,
      unit_price: qty ? amount / qty : amount, lines: [{ description: v.product || 'Pet product', hs: '', qty, unit_price: qty ? amount / qty : amount }],
      cartons: Math.max(1, Math.ceil(qty / 20)), nw: '', gw: '', cbm: '',
      country: v.country || '', booking_no: 'BK-DRAFT', container: '1 x 40HQ'
    };
    const r = await api('/api/documents/export', { method: 'POST', body: JSON.stringify({ type, data }) });
    showPdfModal(`${docTitleCn(type)} · ${data.invoice_no || data.contract_no || ''}`, r.filename, r.pdf_base64);
  } catch (e) { toast(e.message, true); }
}

/* 弹窗标题用中文名，不要拿英文 type 直接顶上去 */
const DOC_TITLE_CN = {
  quote: '报价单', pi: '形式发票 PI', ci: '商业发票 CI', pl: '装箱单 PL',
  contract: '销售合同', po: '采购订单 PO', booking: '订舱托书', loading_list: '装柜单',
  outbound: '出仓单', customs: '报关单', customs_contract: '销售合同（报关）',
  customs_invoice: '商业发票（报关）', customs_pl: '装箱单（报关）',
  customs_decl: '出口货物报关单', customs_auth: '代理报关委托书',
  sample: '样品单', sample_order: '样品单',
  inspection: '验货报告', inspection_report: '验货报告',
};
const docTitleCn = t => DOC_TITLE_CN[String(t || '').toLowerCase()] || String(t || '单证');

function emailGenHtml() {
  return `<div class="pb-section"><h2>生成一封开发信</h2><div class="pb-calc">
    <label>公司<input id="eg-company" placeholder="Acme Pet Nutrition"></label>
    <label>联系人<input id="eg-contact" placeholder="Buyer name"></label>
    <label>国家<input id="eg-country" placeholder="France"></label>
    <label>产品<input id="eg-product" placeholder="cat tree / harness"></label>
    <label>触发点<input id="eg-trigger" placeholder="new line / trade show"></label>
    <label>类型<select id="eg-kind"><option value="email">冷开发/跟进</option><option value="inquiry_reply">询盘回复</option></select></label>
    <button class="btn primary" data-action="generate-email">生成草稿</button>
    <div id="eg-result" class="pb-calc-result" style="grid-column:1/-1"></div>
  </div></div>`;
}
async function generateEmail() {
  const box = document.getElementById('eg-result');
  if (!box) return;
  box.innerHTML = '生成中…本地模型可能需要 20–40 秒';
  try {
    const r = await api('/api/agent/draft', { method: 'POST', body: JSON.stringify({ kind: document.getElementById('eg-kind').value, context: {
      company: document.getElementById('eg-company').value.trim(), contact: document.getElementById('eg-contact').value.trim(),
      country: document.getElementById('eg-country').value.trim(), product: document.getElementById('eg-product').value.trim(),
      trigger: document.getElementById('eg-trigger').value.trim()
    }}) });
    S.generatedEmail = r.text;
    box.innerHTML = `<div style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center"><b>${r.provider} · ${r.model}</b><button class="btn small" data-action="copy-generated-email">复制</button></div><pre style="grid-column:1/-1;white-space:pre-wrap;font-size:9.5px;line-height:1.6;color:var(--muted)">${esc(r.text)}</pre>`;
  } catch (e) { box.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
}

function quoteCalcHtml() {
  return `<div class="pb-section"><h2>利润试算器</h2><div class="pb-calc">
    <label>单件总成本（RMB）<input id="qc-cost" type="number" value="100" oninput="pbQuoteCalc()"></label>
    <label>目标毛利率 %<input id="qc-margin" type="number" value="24" oninput="pbQuoteCalc()"></label>
    <label>汇率 RMB/USD<input id="qc-fx" type="number" value="7.15" step="0.01" oninput="pbQuoteCalc()"></label>
    <div id="pb-calc-result" class="pb-calc-result"></div>
  </div></div>`;
}
function pbQuoteCalc() {
  const cost = Number(document.getElementById('qc-cost')?.value || 0);
  const margin = Number(document.getElementById('qc-margin')?.value || 0);
  const fx = Number(document.getElementById('qc-fx')?.value || 0);
  const el = document.getElementById('pb-calc-result'); if (!el) return;
  if (!cost || !fx || margin >= 100) { el.innerHTML = '请输入有效成本/汇率，毛利率需 <100%。'; return; }
  const price = cost / (1 - margin / 100);
  const usd = price / fx;
  el.innerHTML = `<div><span>报价（RMB）</span><b>¥${price.toFixed(2)}</b></div><div><span>报价（USD）</span><b>$${usd.toFixed(2)}</b></div><div><span>单件毛利</span><b>¥${(price - cost).toFixed(2)}</b></div><div><span>换汇率（成本/美金价）</span><b>${(cost / usd).toFixed(2)}</b></div>`;
}
function containerCalcHtml() {
  return `<div class="pb-section"><h2>装柜试算器</h2><div class="pb-calc">
    <label>箱长 cm<input id="cc-l" type="number" value="60" oninput="pbContainerCalc()"></label>
    <label>箱宽 cm<input id="cc-w" type="number" value="40" oninput="pbContainerCalc()"></label>
    <label>箱高 cm<input id="cc-h" type="number" value="30" oninput="pbContainerCalc()"></label>
    <label>箱数<input id="cc-qty" type="number" value="500" oninput="pbContainerCalc()"></label>
    <label>单箱毛重 kg<input id="cc-kg" type="number" value="8" oninput="pbContainerCalc()"></label>
    <label>柜型<select id="cc-type" onchange="pbContainerCalc()"><option value="28">20GP（28 CBM / 21t）</option><option value="58">40GP（58 CBM / 24.5t）</option><option value="68">40HQ（68 CBM / 26t）</option></select></label>
    <div id="pb-calc-result" class="pb-calc-result"></div>
  </div></div>`;
}
function pbContainerCalc() {
  const l = Number(document.getElementById('cc-l')?.value || 0), w = Number(document.getElementById('cc-w')?.value || 0), h = Number(document.getElementById('cc-h')?.value || 0);
  const qty = Number(document.getElementById('cc-qty')?.value || 0), kg = Number(document.getElementById('cc-kg')?.value || 0);
  const cap = Number(document.getElementById('cc-type')?.value || 28);
  const el = document.getElementById('pb-calc-result'); if (!el) return;
  if (!l || !w || !h || !qty) { el.innerHTML = '请输入箱规与箱数。'; return; }
  const cbm = l * w * h * qty / 1000000;
  const tw = kg * qty / 1000;
  const containers = Math.max(1, Math.ceil(cbm / cap));
  const util = cbm / (cap * containers) * 100;
  const limit = cap === 28 ? 21 : (cap === 58 ? 24.5 : 26);
  const perWeight = tw / containers;
  const volumeNote = cbm > cap ? `需 ${containers} 柜` : '1 柜可装';
  el.innerHTML = `<div><span>总体积</span><b>${cbm.toFixed(2)} CBM</b></div><div><span>总毛重</span><b>${tw.toFixed(2)} t</b></div><div><span>柜数</span><b>${containers} × ${cap}CBM</b></div><div><span>装载率</span><b>${util.toFixed(1)}%（${volumeNote}）</b></div><div><span>单柜均重</span><b>${perWeight.toFixed(2)} t ${perWeight > limit ? '超重' : '正常'}</b></div>`;
}

function complianceBadge(days) {
  if (days === null || days === undefined) return '<span class="hint">无到期日</span>';
  if (days < 0) return `<span class="expiry-red">已过期 ${Math.abs(days)} 天</span>`;
  if (days <= 7) return `<span class="expiry-red">${days} 天后到期</span>`;
  if (days <= 30) return `<span class="expiry-amber">${days} 天后到期</span>`;
  if (days <= 90) return `<span class="expiry-amber">${days} 天后到期</span>`;
  return `<span class="expiry-ok">${days} 天</span>`;
}

function openEventAction(id) {
  const e = S.calEvents.find(x => Number(x.id) === Number(id)) || {};
  eventModal(e, '');
}
function noteModal(n = {}) {
  const id = n.id || '';
  showModal(`<div class="modal-head"><h2>${id ? '编辑笔记' : '新建笔记'}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="note-id" value="${id}"><div class="form-grid">
    <label class="full">标题<input id="note-title" value="${esc(n.title || '')}" placeholder="客户/项目/会议笔记"></label>
    <label class="full">正文<textarea id="note-body" style="min-height:180px" placeholder="Markdown / 纯文本">${esc(n.body || '')}</textarea></label>
    <label>标签（逗号分隔）<input id="note-tags" value="${esc((n.tags || []).join(', '))}" placeholder="客户, 报价, SOP"></label>
    <label>关联企业 ID<input id="note-company" value="${esc(n.company_id || '')}" placeholder="PC-..."></label>
    <label>关联报价<input id="note-quote" value="${esc(n.quote_id || '')}"></label>
    <label>关联订单<input id="note-order" value="${esc(n.order_id || '')}"></label>
    <label><input type="checkbox" id="note-pinned" ${n.pinned ? 'checked' : ''}> 置顶</label>
  </div></div><div class="modal-foot">${id ? `<button class="btn danger" data-action="note-delete" data-id="${id}">删除</button>` : ''}<button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="note-save">保存</button></div>`);
}
async function showNotes() {
  setView('notes', '笔记');
  const d = await api(`/api/notes?q=${encodeURIComponent(S.noteQ)}`);
  S.notesItems = d.items;
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>笔记</h1><p>客户、报价、订单、验厂、会议记录；本地优先，支持 Markdown 纯文本。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn primary" data-action="note-new">新建笔记</button></div></div>
    <div class="ent-toolbar"><input id="note-q" placeholder="搜标题/正文…" value="${esc(S.noteQ)}"><button class="btn primary" data-action="note-search">搜索</button></div>
    <div class="notes-grid">${d.items.map(n => `<article class="note-card" data-action="note-open" data-id="${n.id}"><span class="pin">${n.pinned ? '●' : ''}</span><h3>${esc(n.title)}</h3><p>${esc(n.body || '')}</p><div class="tags">${(n.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</div><div class="meta"><span>${esc(n.company_name || n.company_id || '未关联')}</span><span>${fmtTime(n.updated_at)}</span></div></article>`).join('') || '<div class="empty" style="grid-column:1/-1"><b>还没有笔记</b>从客户、报价或会议开始记录。</div>'}</div></div>`;
}
async function openNote(id) {
  const n = id ? await api(`/api/notes/${id}`) : {};
  noteModal(n);
}
async function saveNote() {
  try {
    const id = $('#note-id').value;
    const payload = {
      title: $('#note-title').value.trim() || '未命名笔记', body: $('#note-body').value,
      tags: $('#note-tags').value.split(',').map(x => x.trim()).filter(Boolean),
      company_id: $('#note-company').value.trim() || null, quote_id: $('#note-quote').value.trim() || null,
      order_id: $('#note-order').value.trim() || null, pinned: $('#note-pinned').checked
    };
    if (id) await api(`/api/notes/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/notes', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast('笔记已保存'); await showNotes();
  } catch (e) { toast(e.message, true); }
}
async function deleteNote(id) {
  if (!confirm('确认删除这条笔记？')) return;
  try { await api(`/api/notes/${id}`, { method: 'DELETE' }); closeModal(); toast('已删除'); await showNotes(); }
  catch (e) { toast(e.message, true); }
}

/* ------------------------------------------------------------------ 邮件台 ---
 * 把「收件 → 识别 → 草拟 → 人工确认 → 推送」放在一个页面里走完。
 *
 * 这个页面的纪律：**不替用户做决定**。
 * 模型写的稿子必须落进 textarea、有人看过、点过「确认并发送」才会出去；
 * 没确认之前发送按钮是禁用的。数据库那边还有一层约束兜底
 * （email_drafts_sent_requires_approval），所以"绕过界面直接调接口"也发不出去。
 *
 * 另一个纪律：识别结果必须**可解释**。风险后面永远跟着原因，
 * 商机分旁边写着它凭什么这么高。一个说不出理由的红灯，用户第三天就不看了。
 */
const INBOX_CLASS_LABEL = {
  inquiry: '询价', quote_reply: '报价回应', order_update: '订单变更',
  logistics: '物流船务', complaint: '投诉索赔', payment: '付款', spam: '垃圾邮件',
  /* 退信单独一档：它不是"不想看的垃圾"，而是"外发名单里有死地址"的证据。
     混进垃圾邮件，失败地址就永远没人去清。 */
  bounce: '退信/投递失败', other: '其他'
};
const INBOX_RISK_LABEL = { high: ['red', '高风险'], medium: ['amber', '中风险'], low: ['blue', '低风险'], none: ['', '无风险'] };
const INBOX_ST_LABEL = { new: '新到', analyzed: '已识别', drafted: '已拟稿', awaiting_approval: '待确认', replied: '已回复', archived: '已归档', ignored: '已忽略' };
const INBOX_TABS = [['inbox', '收件箱'], ['drafts', '待确认'], ['followup', '待跟进'], ['suppress', '抑制名单']];

const inboxRiskPill = (lvl) => {
  const [tone, label] = INBOX_RISK_LABEL[lvl] || INBOX_RISK_LABEL.none;
  return `<span class="pill ${tone}">${esc(label)}</span>`;
};

async function showInbox(tab) {
  if (tab) S.inboxTab = tab;
  const t = S.inboxTab || 'inbox';
  setView('inbox', '邮件台');
  const tabs = `<div class="seg">${INBOX_TABS.map(([k, l]) =>
    `<button class="${t === k ? 'on' : ''}" data-action="inbox-tab" data-tab="${k}">${esc(l)}</button>`).join('')}</div>`;

  if (t === 'followup') return inboxFollowup(tabs);
  if (t === 'drafts') return inboxDrafts(tabs);
  if (t === 'suppress') return inboxSuppressions(tabs);

  const q = S.inboxQ || '';
  const d = await api(`/api/inbox?limit=80${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  S.inboxItems = d.items || [];
  if (d.counts) { S.inboxCounts = d.counts; navCounts(); }

  const rows = S.inboxItems.map((m) => `
    <tr data-action="inbox-open" data-id="${m.id}" style="cursor:pointer">
      <td>${inboxRiskPill(m.risk_level)}</td>
      <td data-i18n-skip="external" class="mail-from"><b>${esc(m.from_name || m.from_addr)}</b><span class="sub mail-snippet">${esc(m.from_addr)}</span></td>
      <td data-i18n-skip="external" class="mail-subject"><b>${esc(m.subject || '(无主题)')}</b><span class="sub mail-snippet">${esc(m.snippet || '')}</span></td>
      <td>${esc(INBOX_CLASS_LABEL[m.classify] || m.classify)}</td>
      <td class="mono">${m.opportunity === null || m.opportunity === undefined ? '—' : m.opportunity}</td>
      <td>${esc(INBOX_ST_LABEL[m.status] || m.status)}${m.draft ? ` · ${m.draft.count}` : ''}</td>
      <td>${fmtTime(m.received_at)}</td>
      <td><button class="btn" data-action="inbox-open" data-id="${m.id}">打开</button></td>
    </tr>`).join('');

  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>邮件台</h1>
      <p>客户来信在这里被识别成「询价 / 投诉 / 付款 / 船务」，高风险会说清原因；回信由模型起草，人工确认后才发出。</p></div>
      <div class="actions">
        <button class="btn" data-action="mail-settings">邮箱设置</button>
        <button class="btn" data-action="inbox-refresh">刷新</button>
        <button class="btn" data-action="inbox-pull">从邮箱收信</button>
      </div></div>
    ${tabs}
    <div class="ent-toolbar"><input id="inbox-q" placeholder="搜主题 / 发件人 / 摘要" value="${esc(q)}">
      <button class="btn primary" data-action="inbox-search">搜索</button>
      <span class="muted">共 ${S.inboxItems.length} 封</span></div>
    <div class="card"><table class="table"><thead><tr>
      <th>风险</th><th>来件人</th><th>主题</th><th>分类</th><th>商机</th><th>状态</th><th>收到</th><th></th>
    </tr></thead><tbody>${rows || `<tr><td colspan="8"><div class="empty"><b>还没有来信</b>点「从邮箱收信」拉一次；没配 IMAP 的话，先把客户邮件原文导进来也能跑完整条链路。</div></td></tr>`}</tbody></table></div>
  </div>`;
}

async function inboxDrafts(tabs) {
  const a = await api('/api/inbox/drafts?status=draft');
  const b = await api('/api/inbox/drafts?status=approved');
  const items = [...(b.items || []), ...(a.items || [])];
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>待确认的回复</h1>
      <p>草稿都停在这里。确认之后才会发出去 —— 已确认的先发，草稿状态的等你过目。</p></div>
      <div class="actions"><button class="btn" data-action="inbox-refresh">刷新</button></div></div>
    ${tabs}
    <div class="card"><table class="table"><thead><tr><th>状态</th><th>收件人</th><th>主题</th><th>语言</th><th>模型</th><th>生成于</th><th></th></tr></thead>
    <tbody>${items.map((d) => `<tr>
      <td><span class="pill ${d.status === 'approved' ? 'green' : 'amber'}">${d.status === 'approved' ? '已确认' : '草稿'}</span></td>
      <td class="mono">${esc(d.to_addrs)}</td><td>${esc(d.subject)}</td><td>${esc(d.language || '')}</td>
      <td class="mono">${esc(d.model || 'rules')}</td><td>${fmtTime(d.created_at)}</td>
      <td>${d.inbox_id ? `<button class="btn" data-action="inbox-open" data-id="${d.inbox_id}">查看来件</button>` : ''}</td>
    </tr>`).join('') || `<tr><td colspan="7"><div class="empty"><b>没有待确认的草稿</b>先去收件箱打开一封来信，点「生成回信草稿」。</div></td></tr>`}</tbody></table></div>
  </div>`;
}

async function inboxFollowup(tabs) {
  const d = await api('/api/followup');
  const items = d.items || [];
  const tone = { high: 'red', medium: 'amber', low: 'blue' };
  const kindLabel = { inbox: '来信', quote: '报价', payment: '收款', production: '生产' };
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>待跟进</h1>
      <p>不用你去翻：报价发了几天没回、哪笔尾款逾期、哪个工厂交期过了、哪封高风险来信还躺着 —— 都在这儿，每条都带原因。</p></div>
      <div class="actions"><button class="btn" data-action="inbox-refresh">刷新</button></div></div>
    ${tabs}
    <div class="card"><table class="table"><thead><tr><th>紧急</th><th>类型</th><th>对象</th><th>为什么</th><th>建议动作</th><th></th></tr></thead>
    <tbody>${items.map((i) => `<tr>
      <td><span class="pill ${tone[i.urgency] || ''}">${i.urgency === 'high' ? '高' : i.urgency === 'medium' ? '中' : '低'}</span></td>
      <td>${esc(kindLabel[i.kind] || i.kind)}</td>
      <td><b>${esc(i.title)}</b><span class="sub">${esc(i.party || '')}</span></td>
      <td>${esc(i.reason)}</td><td>${esc(i.suggested)}</td>
      <td>${i.kind === 'inbox'
        ? `<button class="btn" data-action="inbox-open" data-id="${i.ref_id}">打开来信</button>`
        : `<button class="btn primary" data-action="fu-draft" data-kind="${i.kind}" data-ref="${esc(i.ref_id)}">生成跟进</button>`}</td>
    </tr>`).join('') || `<tr><td colspan="6"><div class="empty"><b>暂时没有要跟进的事</b>报价、收款、生产都按时，来信也都处理完了。</div></td></tr>`}</tbody></table></div>
  </div>`;
}

/* ── 抑制名单 ───────────────────────────────────────────────────────
 * 这一屏存在的理由：退信里写着"这个地址不存在"，但那个信息原来只在我方
 * 数据库里，业务员既看不见、也改不了 —— 于是同一封开发信下个月还会发给
 * 同一个死地址，再退一次。
 *
 * 三个设计约束：
 *   1. **永久与临时必须分开显示**。5.1.1 是地址没了，5.7.1 是对方拦了内容，
 *      421 是对面服务器今天忙。若都写成"失败"，人会一律不敢发。
 *   2. 移除要留理由：移除后这个地址立刻可以再发，误点一次就是一次退信。
 *   3. 域名汇总只显示 ≥2 个地址的域名 —— 单个地址退信是地址问题，
 *      整个域名都在退是域名/网关问题，处置完全不同。
 */
async function inboxSuppressions(tabs) {
  const q = S.supQ || '';
  const d = await api(`/api/inbox/suppressions?limit=300${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const items = d.items || [];
  const byDomain = d.by_domain || [];
  const perm = items.filter((x) => x.permanent).length;

  const rows = items.map((x) => `<tr>
      <td class="mono"><b>${esc(x.email)}</b>${x.company_id ? `<span class="sub">客户 ${esc(x.company_id)}</span>` : ''}</td>
      <td>${esc(x.reason || '—')}</td>
      <td class="mono">${esc(x.smtp_code || '—')}</td>
      <td><span class="pill ${x.permanent ? 'red' : 'amber'}">${x.permanent ? '永久不可达' : '临时失败'}</span></td>
      <td class="mono">${x.hits ?? 1}</td>
      <td>${fmtTime(x.last_seen)}</td>
      <td><button class="btn" data-action="sup-remove" data-email="${esc(x.email)}">移除</button></td>
    </tr>`).join('');

  const domainRows = byDomain.map((x) => `<tr>
      <td class="mono">${esc(x.domain)}</td>
      <td class="mono">${x.n}</td>
      <td class="mono">${x.hits}</td>
      <td><button class="btn small" data-action="sup-search" data-q="${esc(x.domain)}">看这些地址</button></td>
    </tr>`).join('');

  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>抑制名单</h1>
      <p>对方服务器拒收过的地址。这里<b>永久不可达</b>的地址，确认与发送都会被拦下来 ——
         不是不让你发，是这封信发出去只会再退一次。地址修好了（换了人、改了拼写）就在这里移除。</p></div>
      <div class="actions"><button class="btn" data-action="inbox-refresh">刷新</button></div></div>
    ${tabs}
    <div class="ent-toolbar"><input id="sup-q" placeholder="搜邮箱或域名" value="${esc(q)}">
      <button class="btn primary" data-action="sup-search">搜索</button>
      <span class="muted">共 ${items.length} 个地址 · 永久 ${perm} · 临时 ${items.length - perm}</span></div>
    <div class="card"><table class="table"><thead><tr>
      <th>地址</th><th>原因</th><th>诊断码</th><th>类型</th><th>退信次数</th><th>最后退信</th><th></th>
    </tr></thead><tbody>${rows || `<tr><td colspan="7"><div class="empty"><b>还没有被抑制的地址</b>
      收到的退信会自动解析出失败地址攒在这里；没有退信就没有这一屏，是好事。</div></td></tr>`}</tbody></table></div>
    ${byDomain.length ? `<div class="card" style="margin-top:14px"><div class="card-head"><h3 style="margin:0">整个域名都在退</h3>
      <span class="muted">同一域名有 2 个以上地址退信 —— 多半是域名或网关问题，不是某个人离职</span></div>
      <table class="table"><thead><tr><th>域名</th><th>地址数</th><th>累计退信</th><th></th></tr></thead>
      <tbody>${domainRows}</tbody></table></div>` : ''}
  </div>`;
}

async function supRemove(email) {
  if (!confirm(`移除后 ${email} 立刻可以再发。\n\n只有确认地址已经修好（换了收件人、改了拼写）才移除，否则下一次发信还会退。\n\n确认移除？`)) return;
  try {
    await api(`/api/inbox/suppressions/${encodeURIComponent(email)}`, { method: 'DELETE' });
    toast('已从抑制名单移除');
    await showInbox('suppress');
  } catch (e) { toast(e.message, true); }
}

/* ── 邮箱设置（SMTP 发信 + IMAP 收信）───────────────────────────────
 * 为什么要把预置放进界面：Hostinger 用邮箱口令就能登录 IMAP，而 Gmail
 * 必须用「应用专用密码」（开了两步验证才有），企业邮箱又各不相同。
 * 让用户自己去猜 imap.gmail.com:993 这种参数，配错的形态会是"拉不到信但
 * 没有报错"—— 界面上必须把这一步讲清楚，并且给一键填充。
 *
 * 另一个必须在界面上说清的事：**退信只写自己的库**。用户配自己的 Gmail
 * 之后，他收到的退信只会进他自己租户的抑制名单和客户表；共享企业库
 * 只在"永久失败"时补一个状态位，且可以整体关掉。
 */
const MAIL_PRESETS = {
  gmail: { label: 'Gmail / Google Workspace', smtp: ['smtp.gmail.com', 587], imap: ['imap.gmail.com', 993],
           hint: 'Gmail 不能用登录密码：先开两步验证，再生成「应用专用密码」，把它填进口令。' },
  outlook: { label: 'Outlook / Microsoft 365', smtp: ['smtp.office365.com', 587], imap: ['outlook.office365.com', 993],
             hint: '若组织启用了安全默认值，需要管理员为这个邮箱开启 SMTP AUTH / IMAP。' },
  exmail: { label: '腾讯企业邮', smtp: ['smtp.exmail.qq.com', 465], imap: ['imap.exmail.qq.com', 993],
            hint: '口令用「客户端专用密码」；有的企业要求先在管理后台开启 IMAP/SMTP 服务。' },
  hostinger: { label: 'Hostinger', smtp: ['smtp.hostinger.com', 465], imap: ['imap.hostinger.com', 993],
               hint: 'Hostinger 的收件与发件用同一个邮箱口令，不需要单独生成授权码。' }
};

async function openMailSettings() {
  const s = await api('/api/mail/settings').catch(() => ({}));
  const im = s.imap || {};
  showModal(`<div class="modal-head"><h2>邮箱设置</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body">
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">
      ${Object.entries(MAIL_PRESETS).map(([k, v]) =>
        `<button class="btn small" data-action="mail-preset" data-preset="${k}">${esc(v.label)}</button>`).join('')}
      <span class="muted" id="ms-hint">选一个服务商可自动填主机与端口</span>
    </div>
    <h3>收件（IMAP）</h3>
    <div class="form-grid">
      <label>主机<input id="ms-imap-host" value="${esc(im.host || '')}" placeholder="imap.example.com"></label>
      <label>端口<input id="ms-imap-port" value="${im.port || 993}"></label>
      <label>账号<input id="ms-imap-user" value="${esc(im.user || '')}" placeholder="you@company.com"></label>
      <label>口令 / 应用专用密码<input id="ms-imap-pass" type="password" placeholder="${im.configured ? '已配置，留空不改' : '填口令'}"></label>
      <label>邮箱目录<input id="ms-imap-mailbox" value="${esc(im.mailbox || 'INBOX')}"></label>
      <label>自动收件<select id="ms-auto-pull">
        <option value="1" ${im.autoPull ? 'selected' : ''}>开启（每 10 分钟拉一次并识别）</option>
        <option value="0" ${im.autoPull ? '' : 'selected'}>关闭（只手动拉）</option></select></label>
    </div>
    <h3>发件（SMTP）</h3>
    <div class="form-grid">
      <label>主机<input id="ms-smtp-host" value="${esc(s.host || '')}" placeholder="smtp.example.com"></label>
      <label>端口<input id="ms-smtp-port" value="${s.port || 587}"></label>
      <label>账号<input id="ms-smtp-user" value="${esc(s.username || '')}"></label>
      <label>口令<input id="ms-smtp-pass" type="password" placeholder="${s.configured ? '已配置，留空不改' : '填口令'}"></label>
      <label>发件地址<input id="ms-from" value="${esc(s.from || '')}" placeholder="you@company.com"></label>
      <label>通知邮箱<input id="ms-notify" value="${esc(s.notify || '')}" placeholder="提醒抄送到这里（可空）"></label>
    </div>
    <div class="callout"><b>用自己的邮箱时，退信怎么处理</b>
      <ul>
        <li>退信里解析出的失败地址只进<b>你自己的</b>抑制名单与客户表，别人看不到，也影响不到别人的发信。</li>
        <li>共享企业库（本地）只在<b>永久失败</b>（地址不存在 / 域名不存在）时补一个状态位，并且会记下是谁写的；
            临时失败（对方服务器当天故障）不写，免得把别人也挡住。</li>
        <li>下次选客会直接跳过这些地址，不再把它们写进开发信。</li>
      </ul></div>
  </div>
  <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
    <button class="btn" data-action="mail-test-pull">测试收信</button>
    <button class="btn primary" data-action="mail-settings-save">保存</button>
  </div>`);
}

function applyMailPreset(key) {
  const p = MAIL_PRESETS[key];
  if (!p) return;
  const set = (id, v) => { const el = $('#' + id); if (el) el.value = v; };
  set('ms-smtp-host', p.smtp[0]); set('ms-smtp-port', p.smtp[1]);
  set('ms-imap-host', p.imap[0]); set('ms-imap-port', p.imap[1]);
  const hint = $('#ms-hint');
  if (hint) hint.textContent = p.hint;
}

async function saveMailSettingsForm() {
  const val = (id) => ($('#' + id)?.value || '').trim();
  const body = {
    host: val('ms-smtp-host'), port: Number(val('ms-smtp-port') || 587),
    username: val('ms-smtp-user'), from: val('ms-from'), notify: val('ms-notify'),
    imap: {
      host: val('ms-imap-host'), port: Number(val('ms-imap-port') || 993),
      user: val('ms-imap-user'), mailbox: val('ms-imap-mailbox') || 'INBOX',
      autoPull: val('ms-auto-pull') === '1'
    }
  };
  const sp = val('ms-smtp-pass'); if (sp) body.password = sp;
  const ip = val('ms-imap-pass'); if (ip) body.imap.password = ip;
  try {
    await api('/api/mail/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('邮箱设置已保存');
    closeModal();
    await showInbox('inbox');
  } catch (e) { toast(e.message, true); }
}

async function mailTestPull() {
  try {
    const r = await api('/api/inbox/pull', { method: 'POST', body: JSON.stringify({ limit: 1 }) });
    toast(`收信成功：拉到 ${r.inserted ?? 0} 封（重复 ${r.duplicates ?? 0}）`);
  } catch (e) { toast('收信失败：' + e.message, true); }
}

async function openInboxMsg(id) {
  const d = await api(`/api/inbox/${id}`);
  const m = d.message;
  S.currentInbox = m.id;   // 翻译/润色后要重开这一屏，得记住是哪封
  const drafts = d.drafts || [];
  const cur = drafts[0] || null;
  /* 关联任务与"可挂的任务"一起拉：这一屏要同时回答"这封信属于哪件事"
     和"要不要把它挂到某件事上"。任一失败都不该让整封邮件打不开。 */
  const [linked, openTasks] = await Promise.all([
    api(`/api/tasks/for?entity_type=inbox&entity_id=${encodeURIComponent(id)}`).catch(() => ({ items: [] })),
    api('/api/tasks?status=open&limit=50').catch(() => ({ items: [] }))
  ]);
  const linkTasks = linked.items || [];
  const allOpenTasks = openTasks.items || [];
  const reasons = (m.risk_reasons || []).map((r) => `<li>${esc(r)}</li>`).join('');
  const links = [
    m.quote_id ? `报价 ${esc(m.quote_id)}` : '',
    m.order_id ? `订单 ${esc(m.order_id)}` : '',
    m.company_id ? `客户 ${esc(m.company_id)}` : ''
  ].filter(Boolean).join(' · ') || '未关联（客户信里没写清单号，或单号对不上）';

  /* 发送按钮的可用性只由状态决定：没确认就禁用。
     禁用不是防呆，是让"必须先确认"这件事在界面上看得见。 */
  const canSend = cur && cur.status === 'approved';
  const draftBox = cur ? `
    <div class="form-grid">
      <label>收件人<input id="ib-to" value="${esc(cur.to_addrs)}"></label>
      <label>主题<input id="ib-subject" value="${esc(cur.subject)}"></label>
      <label class="full">正文<textarea id="ib-body" rows="14" class="data-text" data-i18n-skip="external">${esc(cur.body_text)}</textarea></label>
    </div>
    <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 10px">
      <button class="btn small" data-action="inbox-quote" data-id="${m.id}">引用客户原文</button>
      <button class="btn small" data-action="inbox-polish" data-id="${cur.id}">AI 润色</button>
      <button class="btn small" data-action="draft-translate" data-id="${cur.id}">${cur.body_text_zh ? '看中文对照' : '翻译成中文'}</button>
      <span class="muted" id="ib-polish-note"></span>
    </div>
    ${cur.body_text_zh ? `<div id="ib-draft-zh" hidden><h3>这封去信的中文对照 <span class="pill amber">机器翻译</span></h3>
      <pre class="mail-body">${esc(cur.body_text_zh)}</pre></div>` : ''}
    <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
      ${cur.status === 'sent'
        ? `<span class="muted">已于 ${fmtTime(cur.sent_at)} 发出 · ${esc(cur.out_message_id)}</span>`
        : `<button class="btn" data-action="inbox-save-draft" data-id="${cur.id}">保存修改</button>
           <button class="btn" data-action="inbox-approve" data-id="${cur.id}">仅确认</button>
           <button class="btn primary" data-action="inbox-approve-send" data-id="${cur.id}" ${canSend ? '' : ''}>确认并发送</button>
           ${canSend ? '<span class="pill green">已确认，可直接发送</span>' : '<span class="muted">点「确认并发送」＝ 你已过目并同意发出</span>'}`}
    </div>` : m.classify === 'bounce' ? `
    <div class="empty"><b>这是投递失败报告，不回信</b>
      它要的不是回复，是清理：失败地址已经收进抑制名单，名单里的地址在修好之前发不出去。
      回给 mailer-daemon 只会再退一次。</div>` : `
    <div class="empty"><b>还没有草稿</b>让模型按这封来信起草，或者你直接写。</div>
    <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn primary" data-action="inbox-draft" data-id="${m.id}">生成回信草稿</button>
    </div>`;

  showModal(`<div class="modal-head"><h2>${esc(m.subject || '(无主题)')}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body">
    <div class="kv">
      <div><span>来件人</span><b>${esc(m.from_name || '')} &lt;${esc(m.from_addr)}&gt;</b></div>
      <div><span>收到</span><b>${fmtTime(m.received_at)}</b></div>
      <div><span>分类</span><b>${esc(INBOX_CLASS_LABEL[m.classify] || m.classify)} ${inboxRiskPill(m.risk_level)}</b></div>
      <div><span>商机分</span><b>${m.opportunity ?? '—'}</b></div>
      <div><span>关联</span><b>${links}</b></div>
      <div><span>状态</span><b>${esc(INBOX_ST_LABEL[m.status] || m.status)}</b></div>
    </div>
    ${reasons ? `<div class="callout"><b>为什么判为这个风险</b><ul data-i18n-skip="external" class="data-text">${reasons}</ul></div>` : ''}
    ${(m.attachments || []).length ? `<p class="muted">附件：${(m.attachments || []).map((a) => esc(a.name || a.type || '')).join('、')}</p>` : ''}
    <h3>来信原文 <span class="pill">${esc(String(m.language || '').toUpperCase() || '原文')}</span>
      <button class="btn small" data-action="inbox-translate" data-id="${m.id}">${m.body_text_zh ? (S.inboxZh ? '隐藏中文对照' : '显示中文对照') : '翻译成中文'}</button>
    </h3>
    <pre class="mail-body" data-i18n-skip="external">${esc(m.body_text || '(无正文)')}</pre>
    ${m.body_text_zh ? `<div id="ib-zh" ${S.inboxZh ? '' : 'hidden'}>
      <h3>中文对照 <span class="pill amber">机器翻译</span><span class="muted"> · 原文在上，以原文为准</span></h3>
      ${m.subject_zh ? `<p class="muted">${esc(m.subject_zh)}</p>` : ''}
      <pre class="mail-body">${esc(m.body_text_zh)}</pre>
    </div>` : ''}
    <div class="card" style="margin:10px 0"><div class="card-head"><h3 style="margin:0">关联任务</h3>
      <span class="muted">这封信属于哪件事</span></div>
      <div id="ib-tasks">${linkTasks.length
        ? linkTasks.map((t) => `<div class="row"><span class="pill ${t.status === 'done' ? 'green' : t.priority === 'high' ? 'red' : ''}">${esc(TASK_ST[t.status] || t.status)}</span>
            <b class="data-text" data-i18n-skip="external">${esc(t.title)}</b><span class="muted">${t.due_date ? '到期 ' + esc(t.due_date) : '无期限'}</span></div>`).join('')
        : '<p class="muted">还没有挂任务。</p>'}</div>
      <div class="row" style="gap:8px;align-items:center;margin-top:8px">
        <select id="ib-task-sel"><option value="">挂到已有任务…</option>${allOpenTasks.map((t) => `<option class="data-text" data-i18n-skip="external" value="${esc(t.id)}">${esc(t.title)}</option>`).join('')}</select>
        <button class="btn small" data-action="inbox-link-task" data-id="${m.id}">挂上</button>
        <button class="btn small" data-action="inbox-new-task" data-id="${m.id}">新建任务并挂上</button>
      </div>
    </div>
    <h3>回信</h3>
    ${draftBox}
  </div>
  <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
    <button class="btn" data-action="inbox-analyze" data-id="${m.id}">重新识别</button>
    <button class="btn" data-action="inbox-archive" data-id="${m.id}">归档到客户</button>
    <button class="btn" data-action="inbox-ignore" data-id="${m.id}">忽略这封</button>
  </div>`);
}

/* 三个草稿动作共用同一段取值，避免"确认时用的正文"和"发送时用的正文"不是同一份。 */
function inboxDraftPayload() {
  return {
    to_addrs: ($('#ib-to')?.value || '').trim(),
    subject: ($('#ib-subject')?.value || '').trim(),
    body_text: ($('#ib-body')?.value || '')
  };
}

async function inboxPull() {
  try {
    const r = await api('/api/inbox/pull', { method: 'POST', body: JSON.stringify({ limit: 20 }) });
    toast(`收到 ${r.inserted} 封新信${r.duplicates ? `，${r.duplicates} 封已存在` : ''}`);
    await showInbox();
  } catch (e) {
    /* IMAP 没配是**预期状态**，不是错误：给一句能照做的提示，
       而不是把 503 原文糊在用户脸上。 */
    if (/IMAP 未配置/.test(e.message)) toast('还没配收件：设置 → 邮箱里填 IMAP 主机/账号/口令', true);
    else toast(e.message, true);
  }
}

async function inboxAnalyze(id) {
  try {
    const r = await api(`/api/inbox/${id}/analyze`, { method: 'POST', body: '{}' });
    toast(`识别完成：${INBOX_CLASS_LABEL[r.analysis.classify] || r.analysis.classify} · ${(INBOX_RISK_LABEL[r.analysis.risk_level] || [])[1] || ''}`);
    if (r.model_error) toast(`模型没参与这次识别（${r.model_error}），结论来自规则`, true);
    await openInboxMsg(id);
    await showInbox(S.inboxTab);
  } catch (e) { toast(e.message, true); }
}

async function inboxDraft(id) {
  const btn = $('#modal .btn.primary');
  if (btn) { btn.disabled = true; btn.textContent = '起草中…'; }
  try {
    const r = await api(`/api/inbox/${id}/draft`, { method: 'POST', body: '{}' });
    toast(r.used_model ? '草稿已生成，请过目' : '模型不可用，已开一封空白草稿，你可以直接写');
    await openInboxMsg(id);
  } catch (e) {
    toast(e.message, true);
    if (btn) { btn.disabled = false; btn.textContent = '生成回信草稿'; }
  }
}

async function inboxSaveDraft(id) {
  try {
    await api(`/api/inbox/drafts/${id}`, { method: 'PUT', body: JSON.stringify(inboxDraftPayload()) });
    toast('已保存（还没发出去）');
  } catch (e) { toast(e.message, true); }
}

/** 确认（可带人工修改）→ 可选立即发送。
 *  分两步调用是故意的：确认是一次写库（approved_by 落库），发送另一次，
 *  两步各自都能重试，不会出现"发送失败但确认也丢了"的状态。 */
async function inboxApprove(id, thenSend) {
  try {
    await api(`/api/inbox/drafts/${id}/approve`, { method: 'POST', body: JSON.stringify(inboxDraftPayload()) });
    if (!thenSend) { toast('已确认，随时可以发送'); await showInbox(S.inboxTab); return; }
    const r = await api(`/api/inbox/drafts/${id}/send`, { method: 'POST', body: '{}' });
    toast(`已发出 → ${(r.recipients || []).join(', ')}`);
    closeModal();
    await showInbox(S.inboxTab);
  } catch (e) { toast(e.message, true); }
}

async function inboxIgnore(id) {
  try {
    await api(`/api/inbox/${id}/ignore`, { method: 'POST', body: '{}' });
    toast('已忽略'); closeModal(); await showInbox(S.inboxTab);
  } catch (e) { toast(e.message, true); }
}

/* ── 双语对照 ───────────────────────────────────────────────────────
 * 译文只用于阅读。界面上原文永远在上、译文在下，且译文带「机器翻译」标记 ——
 * 用户要能一眼分清哪句是客户说的、哪句是我们翻的。
 * 开关状态记在 S.inboxZh：同一封信反复开关不该每次都重新翻译（那是花钱的事）。 */
async function inboxTranslate(id) {
  try {
    const d = await api(`/api/inbox/${id}`);
    const has = Boolean(d.message.body_text_zh);
    if (has) { S.inboxZh = !S.inboxZh; await openInboxMsg(id); return; }
    toast('翻译中…');
    const r = await api(`/api/inbox/${id}/translate`, { method: 'POST', body: '{}' });
    if (r.skipped) { toast(r.reason || '这封不需要翻译'); return; }
    S.inboxZh = true;
    await openInboxMsg(id);
  } catch (e) { toast(e.message, true); }
}

/** 去信的中文对照（开发信是英文写的，业务员看不懂就不敢确认）。 */
async function draftTranslate(id) {
  try {
    const box = $('#ib-draft-zh');
    if (box) { box.hidden = !box.hidden; return; }
    toast('翻译中…');
    const r = await api(`/api/inbox/drafts/${id}/translate`, { method: 'POST', body: '{}' });
    if (r.skipped) { toast(r.reason || '这封本身就是中文'); return; }
    if (S.currentInbox) await openInboxMsg(S.currentInbox);
    const zh = $('#ib-draft-zh'); if (zh) zh.hidden = false;
  } catch (e) { toast(e.message, true); }
}

/** AI 润色：只改文本框，不落库。
 *  用户可能连试三版才满意 —— 每版都写库会在 edits[] 里留下三条无意义的中间态，
 *  事后对账看不出哪一条是他真正选的那一版。落库统一由「确认」那一步做。 */
async function inboxPolish(draftId) {
  const btn = $('#modal .btn.small[data-action="inbox-polish"]');
  const note = $('#ib-polish-note');
  const ta = $('#ib-body');
  if (!ta) return;
  if (btn) { btn.disabled = true; btn.textContent = '润色中…'; }
  try {
    const r = await api(`/api/inbox/drafts/${draftId}/polish`, {
      method: 'POST', body: JSON.stringify({ body_text: ta.value, tone: 'professional' })
    });
    ta.value = r.body_text;
    if (note) note.textContent = `已润色（${r.chars_in} → ${r.chars_out} 字符）· 还没保存，点「确认并发送」时才落库`;
  } catch (e) { toast(e.message, true); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'AI 润色'; } }
}

/** 「基于客户原始邮件回复」：把原文按引用格式追加到正文末尾。
 *  不覆盖已写内容，不放在开头 —— 开发信/回信的礼貌顺序是先答后引。 */
async function inboxQuoteOriginal(id) {
  try {
    const d = await api(`/api/inbox/${id}`);
    const m = d.message;
    const quoted = String(m.body_text || '').split('\n').map((l) => `> ${l}`).join('\n');
    const ta = $('#ib-body');
    if (!ta) return;
    ta.value = `${ta.value.trimEnd()}\n\n----- 客户原文（${m.from_addr}）-----\n${quoted}`;
    toast('已引用客户原文到正文末尾');
  } catch (e) { toast(e.message, true); }
}

async function inboxArchive(id) {
  try {
    const r = await api(`/api/inbox/${id}/archive`, { method: 'POST', body: JSON.stringify({}) });
    toast(r.company_id
      ? `已归档到客户档案（${r.matched_by === 'domain' ? '按发件域名自动认出' : '手工指定'}）`
      : '已归档；这封信的发件域名没有对应客户档案，可在客户中心补建后重新归档');
    closeModal(); await showInbox(S.inboxTab);
  } catch (e) { toast(e.message, true); }
}

async function inboxLinkTask(inboxId) {
  const sel = $('#ib-task-sel');
  const taskId = sel?.value || '';
  if (!taskId) { toast('先选一个任务', true); return; }
  try {
    await api(`/api/tasks/${taskId}/link`, { method: 'POST', body: JSON.stringify({ entity_type: 'inbox', entity_id: inboxId }) });
    toast('已挂到任务上');
    await openInboxMsg(inboxId);
  } catch (e) { toast(e.message, true); }
}

/** 从一封来信直接建任务：标题取主题，到期默认 3 天后，建完立刻挂上这封信。 */
async function inboxNewTask(inboxId) {
  try {
    const d = await api(`/api/inbox/${inboxId}`);
    const m = d.message;
    const due = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const t = await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: `跟进：${m.subject || m.from_addr}`, detail: `来自 ${m.from_addr}`, due_date: due, priority: m.risk_level === 'high' ? 'high' : 'normal' })
    });
    await api(`/api/tasks/${t.id}/link`, { method: 'POST', body: JSON.stringify({ entity_type: 'inbox', entity_id: inboxId }) });
    toast(`已建任务并挂上（到期 ${due}）`);
    await openInboxMsg(inboxId);
  } catch (e) { toast(e.message, true); }
}

/* ══ 自动化任务 ══════════════════════════════════════════════════════
 * 这一页要回答三个问题，所以三块内容缺一不可：
 *   1. 现在有哪些自动化、每天几点跑（任务列表）
 *   2. 今天跑出什么了（运行记录，带"挑中/成稿/拦掉"的数字）
 *   3. 手动补一次（立即运行）—— 但仍然受"一天一次"约束，点了没跑会明说原因
 */
const AUTO_STATUS = { done: ['green', '完成'], failed: ['red', '失败'], running: ['amber', '运行中'], skipped: ['', '跳过'] };

/* ------------------------------------------------------------------ 智能体 ---
 * 这一屏要回答三个问题，缺一个用户就不敢用：
 *   1. 它能干什么（工具清单，读的写的分开列）；
 *   2. 它刚才干了什么（每一步调了什么工具、参数是什么、成没成功）；
 *   3. 它想动什么还没动（待审批的写操作，逐条批准）。
 * 第 3 点是最关键的：如果界面上看不出"哪些事在等我点头"，
 * 那用户就只能事后去数据库里找它做了什么 —— 那样的智能体没人敢开。
 */
/* 示例句本身是**给人看的中文长句**，按钮上不能直接截前 16 个字 ——
   中文按字数截断，切出来的「找 3 家德国的宠物用品公司，查…」既不像标签，
   又因为截断位置随文案变动而永远进不了字典。所以另给一份短标签：
   句子仍然是中文（进字典），标签也是中文（同样进字典），但两者都稳定。 */
const AGENT_EXAMPLES = [
  '找 3 家德国的宠物用品公司，查它们的可用联系人，并给第一家起草一封英文开发信草稿（不要发送）',
  '有哪些询价来信还没处理？挑最急的一封，说明该怎么回',
  '查一下最近 5 张报价单，毛利低于 20% 的给我建跟进任务'
];
const AGENT_EXAMPLE_LABELS = ['找德国客户并起草', '挑最急的询价来信', '查低毛利报价单'];
/* 输入框的占位提示单独写成常量：它必须是一句**固定**的话，
   才能和字典里的键一字不差地配上（拼了变量就永远配不上）。 */
const AGENT_PLACEHOLDER = '例：找 3 家德国的宠物用品公司，查它们的可用联系人';
const AGENT_RISK_LABEL = { read: ['blue', '只读'], write: ['amber', '需审批'], send: ['red', '外发'] };

/* 一轮运行的细节（工具、参数、成败）默认收起来。
   对话正文是给人看的，步骤表是给人查的 —— 混在一起会把"它答了什么"淹掉。

   摘要这一行**拆成三个 span** 而不是一整句：整句里既有变量（次数、token）
   又有中文（"次工具调用"、"已给出结论"），一整句进字典就等于给每一种
   数字组合各写一条，永远补不完。拆开以后「N 次工具调用」走模式表、
   「已给出结论」走精确字典，两边都只有一条。 */
function agentRunDetail(run) {
  if (!run) return '';
  const out = (() => { try { return JSON.parse(run.output || '{}'); } catch { return {}; } })();
  const steps = out.steps_list || null;
  const stopText = out.stop_reason === 'answered' ? '已给出结论'
    : out.stop_reason === 'budget' ? '撞到 token 预算'
      : out.stop_reason === 'max_steps' ? '到步数上限' : '';
  return `<details style="margin-top:6px"><summary class="muted" style="cursor:pointer">
      <span>${run.tool_calls?.length ?? 0} 次工具调用</span> · token ${run.tokens_in ?? 0}+${run.tokens_out ?? 0}
      ${stopText ? ` · <span>${stopText}</span>` : ''}
    </summary>
    ${steps ? `<table class="table" style="margin-top:6px"><thead><tr><th>#</th><th>工具</th><th>参数</th><th>结果</th></tr></thead><tbody>
      ${steps.filter((s) => s.type === 'tool').map((s) => `<tr>
        <td class="mono">${s.step}</td><td class="mono"><b>${esc(s.tool)}</b></td>
        <td class="mono data-text" data-i18n-skip="external" style="max-width:260px;overflow:hidden;text-overflow:ellipsis">${esc(JSON.stringify(s.args || {}).slice(0, 140))}</td>
        <td>${s.ok ? '<span class="pill green">成功</span>' : '<span class="pill red">失败</span>'}
          <span class="sub mono data-text" data-i18n-skip="external" style="display:block;max-width:300px;overflow:hidden;text-overflow:ellipsis">${esc(String(s.result_preview || '').slice(0, 110))}</span></td>
      </tr>`).join('')}</tbody></table>` : '<p class="muted">这一轮的步骤记录已被清理</p>'}
  </details>`;
}

async function showAgent() {
  setView('agent', '智能体');
  const [toolsR, aprsR, thrsR, rosterR] = await Promise.all([
    api('/api/agent/tools').catch(() => ({ items: [] })),
    api('/api/agent/approvals?status=pending').catch(() => ({ items: [], counts: {} })),
    api('/api/agent/threads').catch(() => ({ items: [] })),
    api('/api/agent/roster').catch(() => ({ items: [] }))
  ]);
  const list = toolsR.items || [];
  const roster = rosterR.items || [];
  const pending = aprsR.items || [];
  const threads = thrsR.items || [];

  /* 没有指定会话就落到最近一个；一个都没有就先不建 —— 用户点"新会话"或直接说话时再建，
     否则每刷新一次就会多出一堆空会话。 */
  let tid = S.agentThread && threads.some((t) => t.id === S.agentThread) ? S.agentThread : (threads[0]?.id || '');
  S.agentThread = tid;
  const detail = tid ? await api(`/api/agent/threads/${encodeURIComponent(tid)}`).catch(() => null) : null;

  const navBadge = $('#nav-agent');
  if (navBadge) navBadge.textContent = pending.length ? String(pending.length) : '';

  /* 会话标题是**用户自己说的话**（第一次发问的前 40 字），属于数据：
     英文界面下把「多轮验收」翻成英文，等于改了用户的记录。所以整块标 data-name，
     只让后面那行「N 轮 · 时间」继续走翻译。 */
  const threadBtns = threads.map((t) => `<button class="btn small" data-action="agent-thread" data-id="${t.id}"
      style="display:block;width:100%;text-align:left;margin-bottom:6px;${t.id === tid ? 'border-color:var(--accent,#0E5C63);font-weight:700' : ''}">
      ${t.title ? `<span class="data-name" data-i18n-skip="external">${esc(t.title)}</span>` : '<span>新会话</span>'}<span class="sub" style="display:block">${t.turns} 轮 · ${fmtTime(t.updated_at)}</span></button>`).join('');

  const runsById = new Map((detail?.runs || []).map((r) => [r.id, r]));
  /* 对话正文同样是数据：用户问了什么、模型答了什么，都是**记录**。
     英文界面下把它翻掉，回头对账就对不上原话了。所以正文标 data-text，
     只有围栏文案（"这一轮没有文字结论"）继续走翻译。 */
  const msgHtml = (detail?.messages || []).map((m) => {
    const run = runsById.get(m.run_id);
    if (m.role === 'user') {
      return `<div class="row" style="justify-content:flex-end;margin:10px 0">
        <div class="data-text" data-i18n-skip="external" style="max-width:76%;background:#0E5C63;color:#fff;padding:9px 12px;border-radius:10px;white-space:pre-wrap">${esc(m.content)}</div>
      </div>`;
    }
    return `<div class="row" style="justify-content:flex-start;margin:10px 0">
      <div style="max-width:86%;background:#F3F6F8;border:1px solid #E3E9EF;padding:9px 12px;border-radius:10px">
        <div style="white-space:pre-wrap">${m.content ? `<span class="data-text" data-i18n-skip="external">${esc(m.content)}</span>` : '（这一轮没有文字结论）'}</div>
        ${agentRunDetail(run)}
      </div>
    </div>`;
  }).join('');

  /* 待审批这一行的「要做什么」是服务端按参数拼出来的一句话（`起草开发信给 xx@yy：
     主题…`），里面混着邮箱和主题 —— 属于数据。参数那一格是 JSON，本来就靠 .mono
     跳过翻译，这里只补上「要做什么」这一列。 */
  const aprRows = pending.map((a) => {
    const args = a.args || {};
    return `<tr>
      <td><b class="data-text" data-i18n-skip="external">${esc(a.summary || a.tool)}</b><span class="sub mono">${esc(a.tool)}</span></td>
      <td class="mono data-text" data-i18n-skip="external" style="max-width:300px">${esc(JSON.stringify(args).slice(0, 220))}</td>
      <td>${fmtTime(a.created_at)}</td>
      <td style="white-space:nowrap">
        <button class="btn primary" data-action="agent-approve" data-id="${a.id}">批准并执行</button>
        <button class="btn" data-action="agent-reject" data-id="${a.id}">拒绝</button>
      </td></tr>`;
  }).join('');

  /* 下面这段模板里，凡是 `${...}` 直接吐出来的**用户/客户/模型内容**都单独包一层
     data-name / data-text 并标 external：英文界面要翻的是围栏文案，不是记录本身。
     反过来，凡是被中文包住的变量（`N 轮`、`N 个工具可用`、`N 次工具调用`）
     都尽量拆成独立文本节点 —— 一句里既有变量又有中文，字典就得为每种数字组合
     各写一条，永远补不完。 */
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>智能体</h1>
      <p>像跟同事说话一样：说一句，它自己查、自己判断下一步。<b>只读工具直接执行</b>；
         <b>写操作只登记不执行</b> —— 建任务、建草稿都停在上面的待审批列表，你点了才动。
         <b>发信不在这里开口子</b>，仍只能走草稿确认。</p></div>
      <div class="actions"><button class="btn" data-action="agent-refresh">刷新</button></div></div>

    <div style="display:grid;grid-template-columns:216px 1fr;gap:14px;align-items:start">
      <div class="card"><div class="card-head"><h3 style="margin:0">会话</h3>
          <button class="btn small" data-action="agent-new-thread">新会话</button></div>
        ${threadBtns || '<p class="muted">还没有会话。直接说话就会开始一个。</p>'}
      </div>

      <div>
        ${aprRows ? `<div class="card" style="margin-bottom:14px;border-color:#E9B44C"><div class="card-head">
            <h3 style="margin:0">等你点头（${pending.length}）</h3>
            <span class="muted">批准之前什么都没发生</span></div>
          <table class="table"><thead><tr><th>要做什么</th><th>参数</th><th>提出时间</th><th></th></tr></thead>
          <tbody>${aprRows}</tbody></table></div>` : ''}

        <div class="card"><div class="card-head"><h3 style="margin:0">${detail?.thread?.title ? `<span class="data-name" data-i18n-skip="external">${esc(detail.thread.title)}</span>` : '对话'}</h3>
            <span class="muted">${list.length} 个工具可用${tid ? ` · <button class="btn small" data-action="agent-thread-del" data-id="${tid}">删掉这个会话</button>` : ''}</span></div>
          <div id="agent-msgs" style="max-height:52vh;overflow:auto;padding:4px 2px">
            ${msgHtml || `<div class="empty"><b>说一句要它做的事</b>它会自己决定查什么、按顺序调几次工具。查不到会说查不到；要建东西会先来问你。</div>`}
          </div>
          <div style="border-top:1px solid #E3E9EF;padding-top:10px;margin-top:6px">
            <textarea id="agent-goal" rows="2" style="width:100%" placeholder="${esc(AGENT_PLACEHOLDER)}">${esc(S.agentGoal || '')}</textarea>
            <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
              <span class="muted">角色</span>
              <button class="btn small ${!S.agentRole ? 'primary' : ''}" data-action="agent-role" data-role="">通用</button>
              ${roster.map((a) => `<button class="btn small ${S.agentRole === a.id ? 'primary' : ''}" data-action="agent-role" data-role="${a.id}" title="${esc(a.description || '')}">${esc(a.icon || '')}${esc(a.name || a.id)}</button>`).join('')}
            </div>
            <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
              <button class="btn primary" data-action="agent-run">发送</button>
              <span class="muted">示例：</span>
              ${AGENT_EXAMPLES.map((e, i) => `<button class="btn small" data-action="agent-example" data-i="${i}" title="${esc(e)}">${esc(AGENT_EXAMPLE_LABELS[i] || e.slice(0, 16))}</button>`).join('')}
            </div>
            <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
              ${list.map((t) => { const [tone, label] = AGENT_RISK_LABEL[t.risk] || ['', t.risk];
                return `<span class="pill ${tone}" title="${esc(t.description || '')}">${esc(t.name)} · <span>${esc(label)}</span></span>`; }).join('')}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;

  const box = $('#agent-msgs');
  if (box) box.scrollTop = box.scrollHeight;
}

/* 发一句话。没有会话就先建一个 —— 用户不该为了提问先点"新建"。 */
async function agentSayNow(text) {
  const msg = String(text || '').trim();
  if (!msg) { toast('先写一句要它做的事', true); return; }
  S.agentGoal = '';
  try {
    let tid = S.agentThread;
    if (!tid) {
      const t = await api('/api/agent/threads', { method: 'POST', body: JSON.stringify({ title: msg.slice(0, 40) }) });
      tid = t.id; S.agentThread = tid;
    }
    toast('正在跑，可能几十秒…');
    const r = await api(`/api/agent/threads/${encodeURIComponent(tid)}/say`, {
      method: 'POST', body: JSON.stringify({ message: msg, max_steps: 8, agent: S.agentRole || undefined })
    });
    await showAgent();
    if (r.approvals?.length) toast(`有 ${r.approvals.length} 个写操作在等你批准`);
    else toast('跑完了');
  } catch (e) {
    toast(e.message, true);
    await showAgent();
  }
}

async function agentNewThread() {
  const t = await api('/api/agent/threads', { method: 'POST', body: JSON.stringify({ title: '' }) });
  S.agentThread = t.id;
  await showAgent();
  $('#agent-goal')?.focus();
}

async function agentDelThread(id) {
  if (!confirm('删掉这个会话？对话记录会一起删掉（已经建出来的任务和草稿不受影响）。')) return;
  try {
    await api(`/api/agent/threads/${encodeURIComponent(id)}`, { method: 'DELETE' });
    S.agentThread = '';
    await showAgent();
    toast('会话已删除');
  } catch (e) { toast(e.message, true); }
}

async function agentDecideAction(id, action) {
  if (action === 'approve' && !confirm('批准后它会立刻执行这条写操作。\n\n确认参数没问题再点。')) return;
  try {
    await api(`/api/agent/approvals/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
    toast(action === 'approve' ? '已批准并执行' : '已拒绝');
    await showAgent();
  } catch (e) { toast(e.message, true); }
}

async function showAutomation() {
  setView('automation', '自动化');
  const [jobs, runs] = await Promise.all([api('/api/automation/jobs'), api('/api/automation/runs')]);
  const js = jobs.items || [];
  const rs = runs.items || [];
  const jobRows = js.map((j) => {
    const p = j.params || {};
    const [tone, label] = AUTO_STATUS[j.last_status] || ['', '还没跑过'];
    return `<tr>
      <td><b class="data-name" data-i18n-skip="external">${esc(j.name)}</b><span class="sub">${esc(j.kind === 'daily_prospecting' ? '每日开发信' : j.kind === 'agent_goal' ? '智能体任务' : j.kind)}</span></td>
      <td class="mono">${esc(j.run_at)}</td>
      <td>${j.enabled ? '<span class="pill green">启用</span>' : '<span class="pill">暂停</span>'}</td>
      <td>${j.kind === 'agent_goal'
        ? esc(String(j.params?.goal || '').slice(0, 40)) + `… · ≤${j.params?.max_steps ?? 6} 步`
        : `${p.count || 10} 家 · ${esc((p.countries || []).join('/') || '不限国家')} · 最低可信 ${p.minTrust ?? 50}`}</td>
      <td><span class="pill ${tone}">${label}</span>${j.last_error ? `<span class="sub">${esc(j.last_error)}</span>` : ''}</td>
      <td class="mono">${j.targets || 0}</td>
      <td class="mono">${j.last_run ? fmtTime(j.last_run) : '—'}</td>
      <td><button class="btn small" data-action="auto-run" data-id="${j.id}">立即运行</button>
          <button class="btn small" data-action="auto-toggle" data-id="${j.id}" data-enabled="${j.enabled ? '1' : '0'}">${j.enabled ? '暂停' : '启用'}</button></td>
    </tr>`;
  }).join('');

  const runRows = rs.map((r) => {
    const s = r.summary || {};
    const [tone, label] = AUTO_STATUS[r.status] || ['', r.status];
    return `<tr>
      <td class="mono">${fmtTime(r.started_at)}</td>
      <td><span class="data-name" data-i18n-skip="external">${esc(r.job_name || '')}</span></td>
      <td><span class="pill ${tone}">${label}</span>${r.trigger === 'manual' ? '<span class="sub">手动</span>' : ''}</td>
      <td class="mono">${s.picked ?? '—'}</td>
      <td class="mono">${s.drafted ?? '—'}</td>
      <td class="mono">${s.failed ?? '—'}</td>
      <td class="muted">${esc(r.error || (s.blocked ? `拦掉脏数据 ${Object.values(s.blocked).reduce((a, b) => a + b, 0)} 行` : s.note || ''))}</td>
    </tr>`;
  }).join('');

  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>自动化</h1>
      <p>每天到点自己跑：从企业库挑客户 → 按品类配产品 → 写好中英双语开发信，停在「待确认」等你过目。同一个任务一天只跑一次，手动点也一样。</p></div>
      <div class="actions">
        <button class="btn" data-action="auto-new-agent">新建智能体任务</button>
        <button class="btn primary" data-action="auto-new">新建开发信任务</button></div></div>
    <div class="card"><div class="card-head"><h2>任务</h2><span class="muted">${js.length} 个</span></div>
      <table class="table"><thead><tr><th>名称</th><th>每天</th><th>状态</th><th>参数</th><th>上次结果</th><th>已开发</th><th>上次运行</th><th></th></tr></thead>
      <tbody>${jobRows || `<tr><td colspan="8"><div class="empty"><b>还没有自动化任务</b>建一个：每天 9 点挑 10 家，写好的开发信会出现在邮件台的「待确认」。</div></td></tr>`}</tbody></table></div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h2>运行记录</h2><span class="muted">最近 50 次</span></div>
      <table class="table"><thead><tr><th>开始</th><th>任务</th><th>结果</th><th>挑中</th><th>成稿</th><th>失败</th><th>说明</th></tr></thead>
      <tbody>${runRows || `<tr><td colspan="7"><div class="empty">还没跑过。</div></td></tr>`}</tbody></table></div>
  </div>`;
}

function autoNewModal() {
  showModal(`<div class="modal-head"><h2>新建自动化任务</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body">
    <div class="form-grid">
      <label>名称<input id="auto-name" placeholder="欧洲零售开发信" value="每日开发信"></label>
      <label>每天几点<input id="auto-at" type="time" value="09:00"></label>
      <label>每天挑几家<input id="auto-count" type="number" min="1" max="50" value="10"></label>
      <label>最低可信分<input id="auto-trust" type="number" min="0" max="100" value="50"></label>
      <label>国家（逗号分隔，留空=不限）<input id="auto-countries" placeholder="DE,NL,FR"></label>
      <label>业态（逗号分隔，留空=不限）<input id="auto-types" placeholder="Retailer,Wholesaler"></label>
    </div>
    <p class="hint" style="margin-top:10px">生成的是**草稿**，进邮件台的「待确认」；确认之后才会发出去。同一家企业只会被开发一次。</p>
  </div>
  <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
    <button class="btn" data-action="close-modal">取消</button>
    <button class="btn primary" data-action="auto-create">创建</button>
  </div>`);
}

/* 智能体定时任务：交给模型的是**目标**，不是流水线的参数。
 * 与「每日开发信」的区别要说清楚 —— 前者路径固定、可预测；后者自己决定查什么，
 * 同样的任务明天可能走另一条路。所以承诺只给一条：写操作一律进待审批。 */
function autoAgentModal() {
  showModal(`<div class="modal-head"><h2>新建智能体任务</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body">
    <label style="display:block">名称<input id="ag-name" value="每日智能体巡航"></label>
    <label style="display:block;margin-top:8px">每天几点<input id="ag-at" type="time" value="09:00"></label>
    <label style="display:block;margin-top:8px">要它做什么（一句话说清目标）
      <textarea id="ag-goal" rows="3" style="width:100%" placeholder="例：从企业库挑 3 家荷兰宠物零售商，各查一个可用邮箱，各起草一封英文开发信草稿，并给每家建一条 3 天后到期的跟进任务"></textarea></label>
    <div class="form-grid" style="margin-top:8px">
      <label>最多几步<input id="ag-steps" type="number" min="1" max="12" value="6"></label>
      <label>token 预算<input id="ag-budget" type="number" min="5000" max="200000" step="5000" value="40000"></label>
    </div>
    <p class="hint" style="margin-top:10px">到点它自己查、自己判断，但<b>写操作一律进待审批</b> —— 不会自己建任务、不会自己发信。
      每次运行会留一个会话，可以在「智能体」页回看它当时怎么做的、接着追问。</p>
  </div>
  <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
    <button class="btn" data-action="close-modal">取消</button>
    <button class="btn primary" data-action="auto-agent-create">创建</button>
  </div>`);
}

async function autoAgentCreate() {
  const goal = ($('#ag-goal')?.value || '').trim();
  if (!goal) { toast('先写清楚要它做什么', true); return; }
  try {
    await api('/api/automation/jobs', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'agent_goal',
        name: ($('#ag-name')?.value || '').trim() || '智能体任务',
        run_at: $('#ag-at')?.value || '09:00',
        params: {
          goal,
          max_steps: Number($('#ag-steps')?.value || 6),
          token_budget: Number($('#ag-budget')?.value || 40000)
        }
      })
    });
    closeModal(); toast('已创建，到点它自己跑，产物进待审批'); await showAutomation();
  } catch (e) { toast(e.message, true); }
}

async function autoCreate() {
  const split = (v) => String(v || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
  try {    await api('/api/automation/jobs', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'daily_prospecting',
        name: ($('#auto-name')?.value || '').trim() || '每日开发信',
        run_at: $('#auto-at')?.value || '09:00',
        params: {
          count: Number($('#auto-count')?.value || 10),
          minTrust: Number($('#auto-trust')?.value || 50),
          countries: split($('#auto-countries')?.value).map((s) => s.toUpperCase()),
          businessTypes: split($('#auto-types')?.value)
        }
      })
    });
    closeModal(); toast('已创建，到点自动跑'); await showAutomation();
  } catch (e) { toast(e.message, true); }
}

async function autoRun(id) {
  const btn = $(`#modal .btn[data-action="auto-run"]`);
  toast('运行中：挑客户 + 写开发信，通常 20–40 秒…');
  try {
    const r = await api(`/api/automation/jobs/${id}/run`, { method: 'POST', body: '{}' });
    if (r.skipped) { toast(r.reason, true); await showAutomation(); return; }
    const s = r.summary || {};
    /* 两种任务的产出不是一回事：开发信任务给"挑中/成稿"，智能体任务给"待审批/步数"。
       混着报会让人以为智能体挑中了 0 家客户。 */
    toast(s.approvals !== undefined && s.stop_reason
      ? `完成：产出 ${s.approvals} 条待审批（${s.steps ?? 0} 步 / token ${s.tokens ?? 0}），到「智能体」页看过程`
      : `完成：挑中 ${s.picked ?? 0} 家，成稿 ${s.drafted ?? 0} 封${s.failed ? `，失败 ${s.failed}` : ''}`);
    await showAutomation();
  } catch (e) { toast(e.message, true); }
}

async function autoToggle(id, enabled) {
  try {
    await api(`/api/automation/jobs/${id}`, { method: 'PUT', body: JSON.stringify({ enabled: !enabled }) });
    toast(enabled ? '已暂停' : '已启用');
    await showAutomation();
  } catch (e) { toast(e.message, true); }
}

/* ══ 任务 ════════════════════════════════════════════════════════════
 * 任务不是"备忘"。它有负责人、有到期日、能挂具体对象（邮件/草稿/客户/单据），
 * 关掉它要留时间 —— 否则"这单什么时候结的"永远只能靠猜。
 */
const TASK_ST = { open: '待办', doing: '进行中', done: '已完成', cancelled: '已取消' };
const TASK_PR = { low: '低', normal: '中', high: '高' };
const TASK_ENT = { inbox: '来信', draft: '草稿', quote: '报价', order: '订单', account: '客户', document: '单据', opportunity: '商机', prospect: '开发目标' };

/* 关联对象的短标签。label 是界面词（走字典），后面的 id 是记录号。
 * 两者必须分在两个节点里：写成一个文本节点「开发目标 pt-982fd」时，
 * 运行期只能整串匹配 —— 整串里带着每天都变的 id，永远进不了字典，
 * 于是英文界面上这枚 chip 会整块留中文。拆开之后 label 能翻、id 走 .mono 不翻。 */
function taskLinkChips(t) {
  const links = t.links || [];
  if (!links.length) return '<span class="muted">未关联</span>';
  return links.map((l) => {
    const label = TASK_ENT[l.entity_type] || l.entity_type;
    return l.entity_type === 'inbox'
      ? `<button class="chip" data-action="inbox-open" data-id="${esc(l.entity_id)}">${esc(label)}</button>`
      : `<span class="chip">${esc(label)}<span class="mono"> ${esc(String(l.entity_id).slice(0, 8))}</span></span>`;
  }).join(' ');
}

async function showTasks() {
  setView('tasks', '任务');
  const d = await api('/api/tasks?status=all&limit=200');
  const items = d.items || [];
  const c = d.counts || {};
  const rows = items.map((t) => `<tr>
    <td><span class="pill ${t.status === 'done' ? 'green' : t.status === 'cancelled' ? '' : t.priority === 'high' ? 'red' : ''}">${esc(TASK_ST[t.status] || t.status)}</span></td>
    <td><b class="data-text" data-i18n-skip="external">${esc(t.title)}</b><span class="sub data-text" data-i18n-skip="external">${esc(t.detail || '')}</span></td>
    <td>${esc(TASK_PR[t.priority] || t.priority)}</td>
    <td class="mono">${t.due_date ? esc(t.due_date) : '—'}</td>
    <td>${esc(t.owner_name || '')}</td>
    <td>${t.source === 'automation' ? '<span class="pill blue">自动化</span>' : '<span class="muted">手工</span>'}</td>
    <td>${taskLinkChips(t)}</td>
    <td>${['open', 'doing'].includes(t.status)
      ? `<button class="btn small" data-action="task-close" data-id="${t.id}">标记完成</button>` : ''}</td>
  </tr>`).join('');

  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>任务</h1>
      <p>开发信跟进、催款回签、寄样确认都落在这里。每条都能挂到具体的邮件或单据上，关掉它要留时间。</p></div>
      <div class="actions"><button class="btn primary" data-action="task-new">新建任务</button></div></div>
    <div class="kpis" style="margin-bottom:12px">
      <div class="kpi"><span>待办</span><b>${c.open ?? 0}</b><small>${c.overdue ?? 0} 条已逾期</small></div>
      <div class="kpi"><span>高优先级</span><b>${c.high ?? 0}</b><small>今天该先干的</small></div>
      <div class="kpi"><span>近 7 天完成</span><b>${c.done7 ?? 0}</b><small>已关闭</small></div>
    </div>
    <div class="card"><table class="table"><thead><tr><th>状态</th><th>任务</th><th>优先级</th><th>到期</th><th>负责人</th><th>来源</th><th>关联</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="8"><div class="empty"><b>没有任务</b>自动化跑出开发信时会自动建一条；也可以手工建。</div></td></tr>`}</tbody></table></div>
  </div>`;
}

function taskNewModal() {
  showModal(`<div class="modal-head"><h2>新建任务</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label class="full">标题<input id="task-title" placeholder="跟进 Marcellus 500 件报价"></label>
    <label>到期日<input id="task-due" type="date"></label>
    <label>优先级<select id="task-pri"><option value="normal">中</option><option value="high">高</option><option value="low">低</option></select></label>
    <label class="full">说明<textarea id="task-detail" rows="3"></textarea></label>
  </div></div>
  <div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
    <button class="btn" data-action="close-modal">取消</button>
    <button class="btn primary" data-action="task-create">创建</button>
  </div>`);
}

async function taskCreate() {
  try {
    await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: ($('#task-title')?.value || '').trim(),
        detail: ($('#task-detail')?.value || '').trim(),
        due_date: $('#task-due')?.value || null,
        priority: $('#task-pri')?.value || 'normal'
      })
    });
    closeModal(); toast('已创建'); await showTasks();
  } catch (e) { toast(e.message, true); }
}

async function taskClose(id) {
  try {
    await api(`/api/tasks/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'done' }) });
    toast('已完成');
    await showTasks();
  } catch (e) { toast(e.message, true); }
}

/* ── 工单与支持 ───────────────────────────────────────────────────────
   官网 /w/support 的本地版。三态：open（待回复）/ answered（已回复）/ closed。 */
const SUPPORT_ST = { open: '待处理', answered: '已回复', closed: '已关闭' };
async function showSupport() {
  setView('support', '工单与支持');
  const status = S.supportStatus || '';
  const d = await api(`/api/support/tickets${status ? '?status=' + encodeURIComponent(status) : ''}`);
  const items = d.items || [];
  const filter = ['', 'open', 'answered', 'closed'].map(s =>
    `<button class="btn small ${s === status ? 'primary' : ''}" data-action="support-filter" data-status="${s}">${s ? (SUPPORT_ST[s] || s) : '全部'}</button>`).join(' ');
  const rows = items.map(t => `<tr>
    <td><span class="pill ${t.status === 'open' ? 'red' : t.status === 'answered' ? 'green' : ''}">${SUPPORT_ST[t.status] || t.status}</span></td>
    <td><b class="data-text" data-i18n-skip="external">${esc(t.subject)}</b><span class="sub data-text" data-i18n-skip="external">${esc((t.body || '').slice(0, 100))}</span></td>
    <td>${esc(t.category || '')}</td>
    <td>${t.severity === 'urgent' ? '<span class="pill red">紧急</span>' : t.severity === 'high' ? '<span class="pill">高</span>' : '普通'}</td>
    <td class="mono">${t.created_at ? esc(String(t.created_at).slice(0, 16).replace('T', ' ')) : '—'}</td>
    <td><button class="btn small" data-action="support-open" data-id="${t.id}">查看</button></td>
  </tr>`).join('');
  $('#view').innerHTML = `
    <div class="page-head"><div><h2>工单与支持</h2><p class="muted">从这里提问、报 bug、提需求。工单会带上你当前页面的上下文，方便第一句就答到点上。</p></div>
      <button class="btn primary" data-action="support-new">新建工单</button></div>
    <div class="toolbar">${filter}</div>
    <table><thead><tr><th>状态</th><th>主题</th><th>分类</th><th>紧急度</th><th>创建时间</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="muted">还没有工单</td></tr>'}</tbody></table>`;
}

async function supportNewModal() {
  showModal(`<div class="modal-head"><h2>新建工单</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body">
    <div class="field full"><label>主题 *</label><input id="sp-subject" maxlength="200" placeholder="一句话说清楚问题"></div>
    <div class="field"><label>分类</label><select id="sp-category">
      <option value="question">问题咨询</option><option value="bug">缺陷报告</option>
      <option value="feature">功能建议</option><option value="billing">账单</option><option value="other">其他</option></select></div>
    <div class="field"><label>紧急度</label><select id="sp-severity">
      <option value="normal">普通</option><option value="high">高</option><option value="urgent">紧急</option></select></div>
    <div class="field full"><label>详情 *</label><textarea id="sp-body" rows="6" placeholder="发生了什么、期望什么、怎么复现"></textarea></div>
    <div class="field full"><label>上下文页面</label><input id="sp-context" value="${esc(location.pathname + location.search)}" readonly></div>
    </div><div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="support-create">提交工单</button></div>`);
}

async function supportCreate() {
  const subject = ($('#sp-subject')?.value || '').trim();
  const bodyText = ($('#sp-body')?.value || '').trim();
  if (!subject || !bodyText) { toast('主题和详情都要填', true); return; }
  try {
    await api('/api/support/tickets', { method: 'POST', body: JSON.stringify({
      subject, body: bodyText,
      category: $('#sp-category')?.value || 'other',
      severity: $('#sp-severity')?.value || 'normal',
      contextUrl: $('#sp-context')?.value || ''
    }) });
    closeModal(); toast('工单已提交'); await showSupport();
  } catch (e) { toast(e.message, true); }
}

async function supportOpen(id) {
  try {
    const t = await api(`/api/support/tickets/${id}`);
    const msgs = (t.messages || []).map(m => `<div class="msg ${m.author === 'team' ? 'from-team' : ''}">
      <div class="muted">${m.author === 'team' ? '支持团队' : '我'} · ${esc(String(m.created_at || '').slice(0, 16).replace('T', ' '))}</div>
      <div>${esc(m.body)}</div></div>`).join('');
    showModal(`<div class="modal-head"><h2>工单 #${t.id} · ${esc(t.subject)}</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body">
      <p class="muted">状态：${SUPPORT_ST[t.status] || t.status}　分类：${esc(t.category || '')}　来自：${esc(t.context_url || '—')}</p>
      <div class="support-thread">${msgs}</div>
      ${t.status !== 'closed' ? `<div class="field full"><label>追加回复</label><textarea id="sp-reply" rows="4" placeholder="补充信息或追问"></textarea></div>
        </div><div class="modal-foot" style="display:flex;gap:8px;justify-content:flex-end">
          <button class="btn" data-action="support-status" data-id="${t.id}" data-status="closed">关闭工单</button>
          <button class="btn primary" data-action="support-reply" data-id="${t.id}">发送回复</button></div>` : ''}</div>`);
  } catch (e) { toast(e.message, true); }
}

async function supportReply(id) {
  const bodyText = ($('#sp-reply')?.value || '').trim();
  if (!bodyText) { toast('回复内容不能为空', true); return; }
  try {
    await api(`/api/support/tickets/${id}/messages`, { method: 'POST', body: JSON.stringify({ body: bodyText }) });
    closeModal(); toast('回复已发送'); await supportOpen(id);
  } catch (e) { toast(e.message, true); }
}

async function supportStatus(id, status) {
  try {
    await api(`/api/support/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    closeModal(); toast('状态已更新'); await showSupport();
  } catch (e) { toast(e.message, true); }
}

function eventModal(e = {}, dateStr = '') {
  const id = e.id || '';
  const start = e.start_at ? toLocalInput(e.start_at) : `${dateStr || localDateKey(new Date())}T09:00`;
  const end = e.end_at ? toLocalInput(e.end_at) : '';
  showModal(`<div class="modal-head"><h2>${id ? '编辑日程' : '新建日程'}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="event-id" value="${id}"><div class="form-grid">
    <label class="full">标题<input id="event-title" value="${esc(e.title || '')}" placeholder="客户会议 / 验货 / 报告到期"></label>
    <label>开始<input id="event-start" type="datetime-local" value="${start}"></label>
    <label>结束<input id="event-end" type="datetime-local" value="${end}"></label>
    <label>类型<select id="event-type">${['meeting','call','deadline','trade_show','task','other'].map(t => `<option value="${t}" ${e.event_type===t?'selected':''}>${t}</option>`).join('')}</select></label>
    <label>关联企业 ID<input id="event-company" value="${esc(e.company_id || '')}" placeholder="PC-..."></label>
    <label>报价号<input id="event-quote" value="${esc(e.quote_id || '')}"></label>
    <label>订单号<input id="event-order" value="${esc(e.order_id || '')}"></label>
    <label>提前提醒（分钟）<input id="event-reminder" type="number" value="${e.reminder_minutes || 30}"></label>
    <label class="full">备注<textarea id="event-desc">${esc(e.description || '')}</textarea></label>
  </div></div><div class="modal-foot">${id ? `<button class="btn danger" data-action="event-delete" data-id="${id}">删除</button>` : ''}<button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="event-save">保存</button></div>`);
}
async function showCalendar() {
  setView('calendar', '日程');
  const y = S.calMonth.getFullYear(), m = S.calMonth.getMonth();
  const from = `${y}-${pad2(m+1)}-01`;
  const last = new Date(y, m+1, 0);
  const to = `${y}-${pad2(m+1)}-${pad2(last.getDate())}`;
  const [d, all] = await Promise.all([api(`/api/calendar?from=${from}&to=${to}`), api('/api/calendar')]);
  S.calEvents = all.items;
  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - first.getDay());
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = localDateKey(day);
    const evs = d.items.filter(e => localDateKey(new Date(e.start_at)) === key);
    cells.push(`<div class="cal-day ${day.getMonth()!==m?'dim':''} ${key===localDateKey(new Date())?'today':''}" data-action="calendar-day-new" data-date="${key}"><div class="d">${day.getDate()}</div>${evs.map(e => `<div class="cal-event ${esc(e.event_type)}" data-action="calendar-event" data-id="${e.id}"><span>${esc(new Date(e.start_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}))}</span> <span class="data-text" data-i18n-skip="external">${esc(e.title)}</span></div>`).join('')}</div>`);
  }
  const upcoming = all.items.filter(e => new Date(e.start_at) >= new Date()).slice(0, 8);
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>日程</h1><p>会议、验货、报告到期、展会；可关联客户/报价/订单。</p></div><div class="actions"><button class="btn primary" data-action="event-new">新建日程</button></div></div>
    <div class="card"><div class="cal-toolbar"><button class="btn small" data-action="calendar-prev">‹</button><span class="cal-title">${y} 年 ${m+1} 月</span><button class="btn small" data-action="calendar-next">›</button><button class="btn small" data-action="calendar-today">今天</button></div>
      <div class="cal-grid">${['周日','周一','周二','周三','周四','周五','周六'].map(x=>`<div class="cal-dow">${x}</div>`).join('')}${cells.join('')}</div>
    </div>
    <div class="card" style="margin-top:10px"><div class="card-head"><h2>接下来</h2><span class="hint">${upcoming.length} 项</span></div>
      <table class="table"><thead><tr><th>时间</th><th>日程</th><th>类型</th><th>关联</th></tr></thead><tbody>${upcoming.map(e=>`<tr class="clickable" data-action="calendar-event" data-id="${e.id}"><td>${fmtTime(e.start_at)}</td><td class="data-text" data-i18n-skip="external"><b>${esc(e.title)}</b></td><td>${esc(e.event_type)}</td><td>${esc(e.company_name||e.order_id||e.quote_id||'—')}</td></tr>`).join('') || '<tr><td colspan="4" class="hint">本月暂无日程</td></tr>'}</tbody></table></div></div>`;
}
async function saveEvent() {
  try {
    const id = $('#event-id').value;
    const start = new Date($('#event-start').value); const end = $('#event-end').value ? new Date($('#event-end').value) : null;
    if (isNaN(start.getTime())) return toast('开始时间无效', true);
    const payload = { title: $('#event-title').value.trim() || '未命名日程', start_at: start.toISOString(), end_at: end ? end.toISOString() : null, event_type: $('#event-type').value, company_id: $('#event-company').value.trim() || null, quote_id: $('#event-quote').value.trim() || null, order_id: $('#event-order').value.trim() || null, reminder_minutes: Number($('#event-reminder').value||0), description: $('#event-desc').value };
    if (id) await api(`/api/calendar/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/calendar', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast('日程已保存'); await showCalendar();
  } catch (e) { toast(e.message, true); }
}
async function deleteEvent(id) {
  if (!confirm('确认删除这条日程？')) return;
  try { await api(`/api/calendar/${id}`, { method: 'DELETE' }); closeModal(); toast('已删除'); await showCalendar(); }
  catch (e) { toast(e.message, true); }
}

function orgDeptOptions(departments, excludeId = null) {
  const byParent = {};
  for (const d of departments) (byParent[d.parent_id || 0] ||= []).push(d);
  const out = [];
  const walk = (parent, depth) => {
    for (const d of byParent[parent] || []) {
      if (Number(d.id) !== Number(excludeId)) out.push({ ...d, depth });
      walk(d.id, depth + 1);
    }
  };
  walk(0, 0);
  return out;
}
function roleLabel(r) { return ({ admin: '管理员', manager: '经理', sales: '销售', finance: '财务' })[r] || r; }

async function showOrg() {
  setView('org', '组织与权限');
  if (!['admin','manager'].includes(S.user?.role)) {
    $('#view').innerHTML = '<div class="page"><div class="empty"><b>没有组织管理权限</b><p>只有管理员或经理可以查看组织架构。</p></div></div>';
    return;
  }
  const d = await api('/api/org/overview'); S.org = d;
  S.invites = (await api('/api/invites').catch(() => ({ items: [] }))).items || [];
  S.resets = await api('/api/org/password-resets').catch(() => ({ items: [], mail_available: true }));
  const admin = S.user.role === 'admin';
  const deptName = id => d.departments.find(x => Number(x.id) === Number(id))?.name || '未分配';
  const tree = orgDeptOptions(d.departments);
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>组织与权限</h1><p>租户隔离：${esc(S.tenant?.name || d.tenantId)} · 成员、部门、角色和细粒度权限。</p></div><div class="actions">${admin?'<button class="btn" data-action="org-new-dept">新建部门</button><button class="btn primary" data-action="org-new-user">新建成员</button>':''}<button class="btn" data-action="org-invite">邀请成员</button></div></div>
    <div class="kpis"><div class="kpi"><span>成员</span><b>${d.users.length}</b><small>当前租户</small></div><div class="kpi"><span>部门</span><b>${d.departments.length}</b><small>组织树</small></div><div class="kpi"><span>启用</span><b>${d.users.filter(u=>u.status==='active').length}</b><small>可登录账号</small></div><div class="kpi"><span>角色</span><b>${d.roles.length}</b><small>管理员/经理/销售/财务</small></div></div>
    <div class="org-grid"><div class="card"><div class="card-head"><h2>组织架构</h2><span class="hint">${admin?'可添加子部门':'只读'}</span></div><div class="org-tree">${tree.map(x=>`<div class="tree-item" style="padding-left:${12+x.depth*16}px"><span class="dot"></span><b>${esc(x.name)}</b><em>${d.users.filter(u=>Number(u.department_id)===Number(x.id)).length}</em>${admin?`<button class="btn small" data-action="org-subdept" data-id="${x.id}">+</button>`:''}</div>`).join('')||'<div class="empty">还没有部门</div>'}</div></div>
      <div class="card"><div class="card-head"><h2>成员</h2><span class="hint">${d.users.length} 人</span></div><table class="table org-table"><thead><tr><th>成员</th><th>角色</th><th>部门/职位</th><th>状态</th><th>权限</th><th></th></tr></thead><tbody>${d.users.map(u=>`<tr><td><b class="data-name" data-i18n-skip="external">${esc(u.name)}</b><div class="hint data-name" data-i18n-skip="external">${esc(u.email)}</div></td><td><span class="role-chip ${u.role}">${roleLabel(u.role)}</span></td><td>${esc(u.department_name||'未分配')}<div class="hint">${esc(u.title||'')}</div></td><td>${u.status==='active'?'<span class="pill green">启用</span>':'<span class="pill">停用</span>'}</td><td><span class="hint">${(u.permissions||[]).length} 项</span></td><td class="actions-cell">${admin?`<button class="btn small" data-action="org-edit-user" data-id="${u.id}">编辑</button><button class="btn small" data-action="org-perm" data-id="${u.id}">权限</button><button class="btn small" data-action="org-reset" data-id="${u.id}">重置密码</button>`:''}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card" style="margin-top:12px"><div class="card-head"><h2>邀请（开通账号）</h2>
      <span class="hint">${S.invites.filter(i=>i.status==='pending').length} 张待接受</span></div>
      <p class="hint" style="margin-bottom:8px">邀请链接只能使用一次，默认 14 天有效。对方自己设密码即可登录，不需要你先建账号再传密码。</p>
      ${S.invites.length ? `<table class="table org-table"><thead><tr><th>受邀邮箱</th><th>角色</th><th>邀请人</th><th>状态</th><th></th></tr></thead><tbody>
        ${S.invites.map(i=>`<tr><td><b class="data-name" data-i18n-skip="external">${esc(i.email)}</b><div class="hint data-text" data-i18n-skip="external">${esc(i.name||'')}${i.note?' · '+esc(i.note):''}</div></td>
          <td><span class="role-chip ${i.role}">${roleLabel(i.role)}</span></td>
          <td>${esc(i.invited_by||'—')}<div class="hint">${fmtTime(i.created_at)}</div></td>
          <td>${i.status==='accepted'?'<span class="pill green">已接受</span>':i.status==='revoked'?'<span class="pill">已撤回</span>':i.expired?'<span class="pill amber">已过期</span>':`<span class="pill blue">待接受</span><div class="hint">至 ${esc(dateOnly(i.expires_at))}</div>`}</td>
          <td class="actions-cell">${i.status==='pending'?`<button class="btn small" data-action="invite-copy" data-token="${esc(i.token)}">复制链接</button><button class="btn small" data-action="invite-revoke" data-id="${i.id}">撤回</button>`:''}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty" style="padding:14px">还没有邀请过成员。</div>'}
    </div>
    ${(S.resets?.items || []).length ? `<div class="card" style="margin-top:12px"><div class="card-head"><h2>待处理的重置申请</h2>
      <span class="hint">${S.resets.items.length} 条</span></div>
      <p class="hint" style="margin-bottom:8px">这些人在登录页点了「忘记密码」，但邮件还没发出去（系统未配置 SMTP 时一定会出现）。
        给他们生成一条重置链接，用微信或电话把链接发过去即可。</p>
      <table class="table org-table"><thead><tr><th>成员</th><th>申请时间</th><th>来源 IP</th><th></th></tr></thead><tbody>
      ${S.resets.items.map(r=>`<tr><td><b>${esc(r.email)}</b><div class="hint">${esc(r.name||'')}</div></td>
        <td>${fmtTime(r.created_at)}</td><td class="hint">${esc(r.issued_ip||'—')}</td>
        <td class="actions-cell"><button class="btn small" data-action="org-reset" data-id="${esc(r.user_id)}">处理</button></td></tr>`).join('')}
      </tbody></table></div>` : ''}
    <p class="hint" style="margin-top:10px">权限模型：角色默认权限 + 成员级覆盖；所有成员/部门查询都带 tenant_id。</p></div>`;
}

function orgUserModal(u = {}) {
  const depts = orgDeptOptions(S.org?.departments || []);
  showModal(`<div class="modal-head"><h2>${u.id?'编辑成员':'新建成员'}</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><input type="hidden" id="ou-id" value="${u.id||''}"><div class="form-grid">
    <label>邮箱<input id="ou-email" value="${esc(u.email||'')}" ${u.id?'disabled':''} placeholder="name@company.com"></label>
    <label>姓名<input id="ou-name" value="${esc(u.name||'')}"></label>
    <label>角色<select id="ou-role">${(S.org?.roles||['admin','manager','sales','finance']).map(r=>`<option value="${r}" ${u.role===r?'selected':''}>${roleLabel(r)}</option>`).join('')}</select></label>
    <label>状态<select id="ou-status"><option value="active" ${u.status!=='disabled'?'selected':''}>启用</option><option value="disabled" ${u.status==='disabled'?'selected':''}>停用</option></select></label>
    <label>部门<select id="ou-dept"><option value="">未分配</option>${depts.map(x=>`<option value="${x.id}" ${Number(u.department_id)===Number(x.id)?'selected':''}>${'— '.repeat(x.depth)}${esc(x.name)}</option>`).join('')}</select></label>
    <label>职位<input id="ou-title" value="${esc(u.title||'')}" placeholder="销售经理"></label>
    ${u.id?'':'<label class="full">初始密码（留空自动生成）<input id="ou-password" type="password" placeholder="至少 10 位"></label>'}
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="org-save-user">保存</button></div>`);
}
async function saveOrgUser() {
  try {
    const id = $('#ou-id').value;
    const payload = { email: $('#ou-email').value.trim(), name: $('#ou-name').value.trim(), role: $('#ou-role').value, status: $('#ou-status').value, departmentId: $('#ou-dept').value || null, title: $('#ou-title').value.trim() };
    if (!id && $('#ou-password')?.value) payload.password = $('#ou-password').value;
    let r;
    if (id) r = await api(`/api/org/users/${id}`, {method:'PUT', body:JSON.stringify(payload)});
    else r = await api('/api/org/users', {method:'POST', body:JSON.stringify(payload)});
    closeModal();
    if (r.temporaryPassword) showTemporaryPassword(r.user.email, r.temporaryPassword);
    else toast('成员已保存');
    await showOrg();
  } catch(e) { toast(e.message, true); }
}
function showTemporaryPassword(email, password) {
  showModal(`<div class="modal-head"><h2>临时密码</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">请把以下密码交给 ${esc(email)}；只显示一次。</p><div class="temp-password"><code>${esc(password)}</code><button class="btn small" data-action="org-copy-password" data-password="${esc(password)}">复制</button></div></div><div class="modal-foot"><button class="btn" data-action="close-modal">关闭</button></div>`);
}

/* ── 邀请成员（C 档①）───────────────────────────────────────────────
 * 和「新建成员」的区别：新建成员要你替对方设一个密码再传过去（密码会经过微信/邮件），
 * 邀请只发链接，密码由对方自己设。少一次密码传递，少一次泄露面。 */
function orgInviteModal() {
  showModal(`<div class="modal-head"><h2>邀请成员</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><div class="form-grid">
      <label class="full">邮箱<input id="in-email" placeholder="name@company.com"></label>
      <label>姓名（可选）<input id="in-name"></label>
      <label>角色<select id="in-role">${(S.org?.roles||['admin','manager','sales','finance']).map(r=>`<option value="${r}" ${r==='sales'?'selected':''}>${roleLabel(r)}</option>`).join('')}</select></label>
      <label>有效期（天）<input id="in-days" type="number" value="14" min="1" max="30"></label>
      <label class="full">备注<input id="in-note" placeholder="比如：本地客户库 年费会员 · 销售岗"></label>
    </div><p class="hint" style="margin-top:8px">生成后把链接发给对方，对方自己设密码即可登录。链接只能使用一次。</p></div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="org-invite-save">生成邀请链接</button></div>`);
}
async function saveOrgInvite() {
  try {
    const payload = { email: $('#in-email').value.trim(), name: $('#in-name').value.trim(),
      role: $('#in-role').value, days: Number($('#in-days').value) || 14, note: $('#in-note').value.trim() };
    const r = await api('/api/invites', { method:'POST', body: JSON.stringify(payload) });
    const url = location.origin + r.path;
    closeModal();
    await showOrg();
    showModal(`<div class="modal-head"><h2>邀请链接</h2><button class="close" data-action="close-modal">×</button></div>
      <div class="modal-body"><p class="hint">把这条链接发给 <b>${esc(r.email)}</b>。${esc(dateOnly(r.expires_at))} 前有效，只能用一次。</p>
      <div class="temp-password"><code style="font-size:10px">${esc(url)}</code><button class="btn small" data-action="copy-share-link" data-url="${esc(url)}">复制</button></div>
      <p class="hint" style="margin-top:8px">${esc(url)}</p></div>
      <div class="modal-foot"><button class="btn primary" data-action="close-modal">知道了</button></div>`);
  } catch(e) { toast(e.message, true); }
}
function inviteCopy(token) {
  const url = location.origin + '/i/' + token;
  navigator.clipboard?.writeText(url).then(() => toast('邀请链接已复制'), () => toast(url, false));
}
async function inviteRevoke(id) {
  if (!confirm('撤回后这张邀请链接立刻失效，对方打不开。确认撤回？')) return;
  try {
    await api(`/api/invites/${id}/revoke`, { method:'POST', body:'{}' });
    toast('邀请已撤回');
    await showOrg();
  } catch(e) { toast(e.message, true); }
}
async function orgReset(id) {
  const u = (S.org?.users || []).find(x => x.id === id) || {};
  showModal(`<div class="modal-head"><h2>重置 ${esc(u.email || '成员')} 的密码</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">推荐用一次性链接：由对方自己设密码，你不需要把任何明文密码经微信或电话传出去。
        链接只能用一次，用过即失效。</p>
      <label style="display:block;margin-top:12px;font-size:10px;color:var(--muted)">链接有效期
        <select id="rl-hours" style="display:block;width:100%;margin-top:4px">
          <option value="1">1 小时</option><option value="24" selected>24 小时</option>
          <option value="72">3 天</option><option value="168">7 天</option>
        </select></label>
      <div class="warn" style="margin-top:10px;background:#fdf6ea;border:1px solid #efdfc2;color:#7a5518;border-radius:8px;padding:9px 11px;font-size:10px;line-height:1.6">
        两种方式都会踢掉该成员所有已登录设备。临时密码只适合现场电话口述的场合。</div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-action="org-reset-temp" data-id="${esc(id)}">生成临时密码</button>
      <button class="btn primary" data-action="org-reset-link" data-id="${esc(id)}">生成重置链接</button>
    </div>`);
}
async function orgResetLink(id) {
  const hours = Number($('#rl-hours')?.value) || 24;
  try {
    const r = await api(`/api/org/users/${id}/reset-link`, { method: 'POST', body: JSON.stringify({ hours }) });
    const url = location.origin + r.path;
    showModal(`<div class="modal-head"><h2>重置链接</h2><button class="close" data-action="close-modal">×</button></div>
      <div class="modal-body"><p class="hint">把这条链接发给 <b>${esc(r.user.email)}</b>。
        ${esc(new Date(r.expires_at).toLocaleString('zh-CN'))} 前有效，只能用一次。</p>
        <div class="temp-password"><code style="font-size:10px">${esc(url)}</code>
          <button class="btn small" data-action="copy-share-link" data-url="${esc(url)}">复制</button></div>
        <p class="hint" style="margin-top:8px">对方打开后自己设新密码，设置成功时这个账号在其他设备上的登录会全部失效。</p></div>
      <div class="modal-foot"><button class="btn primary" data-action="close-modal">知道了</button></div>`);
  } catch (e) { toast(e.message, true); }
}
async function orgResetTemp(id) {
  if (!confirm('生成临时密码并踢下线所有 session？')) return;
  try { const r = await api(`/api/org/users/${id}/reset-password`, { method: 'POST', body: '{}' }); showTemporaryPassword(r.user.email, r.temporaryPassword); }
  catch (e) { toast(e.message, true); }
}
function orgDeptModal(parentId = null, dept = {}) {
  const opts = orgDeptOptions(S.org?.departments || [], dept.id);
  showModal(`<div class="modal-head"><h2>${dept.id?'编辑部门':'新建部门'}</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><input type="hidden" id="od-id" value="${dept.id||''}"><div class="form-grid">
    <label class="full">部门名<input id="od-name" value="${esc(dept.name||'')}"></label>
    <label class="full">上级部门<select id="od-parent"><option value="">无</option>${opts.map(x=>`<option value="${x.id}" ${Number(dept.parent_id||parentId)===Number(x.id)?'selected':''}>${'— '.repeat(x.depth)}${esc(x.name)}</option>`).join('')}</select></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="org-save-dept">保存</button></div>`);
}
async function saveOrgDept() {
  try {
    const id = $('#od-id').value;
    const payload = { name: $('#od-name').value.trim(), parentId: $('#od-parent').value || null };
    if (!payload.name) return toast('部门名必填', true);
    if (id) await api(`/api/org/departments/${id}`, {method:'PUT', body:JSON.stringify(payload)});
    else await api('/api/org/departments', {method:'POST', body:JSON.stringify(payload)});
    closeModal(); toast('部门已保存'); await showOrg();
  } catch(e) { toast(e.message, true); }
}
function orgPermModal(u) {
  const keys = new Set(u.permissions || []);
  showModal(`<div class="modal-head"><h2>权限 · ${esc(u.name)}</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">角色默认 + 成员覆盖；管理员始终拥有全部权限。</p><div class="perm-grid">${(S.org?.catalog||[]).map(p=>`<label class="perm-item"><input type="checkbox" data-perm="${p.key}" ${keys.has(p.key)?'checked':''}> <span>${esc(p.label)}</span><code>${p.key}</code></label>`).join('')}</div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="org-save-perms" data-id="${u.id}">保存权限</button></div>`);
}
async function saveOrgPerms(id) {
  try {
    const permissions = {};
    $$('[data-perm]').forEach(x => permissions[x.dataset.perm] = x.checked);
    await api(`/api/org/users/${id}/permissions`, {method:'PUT', body:JSON.stringify({permissions})});
    closeModal(); toast('权限已保存'); await showOrg();
  } catch(e) { toast(e.message, true); }
}

async function showDocuments() {
  setView('documents', '单证中心');
  const types = [['ci','CI 商业发票','Commercial Invoice'],['pl','PL 装箱单','Packing List'],['booking','Booking 订舱','Booking Request'],['customs','报关单','Customs Declaration']];
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>单证中心</h1><p>按订单数据生成 CI / PL / Booking / 报关单 PDF；正式申报前人工核对。</p></div></div>
    <div class="notes-grid">${types.map(([id,name,en])=>`<article class="note-card" data-action="doc-select" data-type="${id}"><h3>${name}</h3><p>${en}<br>生成可打印 PDF</p><div class="meta"><span>PetIn export</span><span>→</span></div></article>`).join('')}</div>
    <div class="card" style="margin-top:10px"><div class="card-head"><h2>单据信息</h2><span class="hint">选择上方类型，填写后生成</span></div><div class="card-body">
      <div class="form-grid">
        <label>类型<select id="doc-type">${types.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select></label>
        <label>Invoice/Booking No.<input id="doc-no" value="INV-DRAFT"></label>
        <label>Buyer<input id="doc-buyer" placeholder="Buyer name"></label>
        <label>Consignee<input id="doc-consignee" placeholder="Consignee"></label>
        <label>Incoterm<input id="doc-incoterm" value="FOB"></label>
        <label>POL<input id="doc-pol" value="Ningbo"></label>
        <label>POD<input id="doc-pod" placeholder="Los Angeles"></label>
        <label>Amount<input id="doc-amount" type="number" value="1000"></label>
        <label>Product<input id="doc-product" placeholder="Cat tree"></label>
        <label>Qty<input id="doc-qty" type="number" value="10"></label>
        <label>Cartons<input id="doc-cartons" type="number" value="1"></label>
        <label>GW / CBM<input id="doc-gw" placeholder="10 KGS / 0.5 CBM"></label>
        <label class="full">备注<textarea id="doc-notes" placeholder="特殊条款、唛头、申报要素"></textarea></label>
      </div>
      <div class="actions" style="margin-top:10px"><button class="btn primary" data-action="doc-generate">生成 PDF</button></div>
    </div></div>
    <p class="hint" style="margin-top:10px">正式报关/订舱仍需在单一窗口/货代系统提交；这里是可打印核对版。</p></div>`;
}
async function docSelect(type) {
  const el = document.getElementById('doc-type'); if (el) el.value = type;
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
}
async function generateDocCenter() {
  try {
    const type = $('#doc-type').value;
    const amount = Number($('#doc-amount').value || 0);
    const qty = Number($('#doc-qty').value || 1);
    const data = {
      buyer: $('#doc-buyer').value.trim() || 'Sample Buyer', consignee: $('#doc-consignee').value.trim() || $('#doc-buyer').value.trim() || 'Sample Consignee',
      invoice_no: $('#doc-no').value.trim() || 'INV-DRAFT', booking_no: $('#doc-no').value.trim(),
      incoterm: $('#doc-incoterm').value.trim(), pol: $('#doc-pol').value.trim(), pod: $('#doc-pod').value.trim(),
      amount, currency: 'USD', product: $('#doc-product').value.trim(), quantity: qty, unit_price: qty ? amount/qty : amount,
      lines: [{ description: $('#doc-product').value.trim() || 'Pet product', qty, unit_price: qty ? amount/qty : amount }],
      cartons: $('#doc-cartons').value, gw: $('#doc-gw').value, cbm: '', notes: $('#doc-notes').value
    };
    const r = await api('/api/documents/export', { method:'POST', body: JSON.stringify({ type, data }) });
    /* 单证中心也改成先预览：报关单/装箱单的版面错一列就白打一叠纸，
       先看一眼比下载完再发现便宜得多。 */
    showPdfModal(`${$('#doc-type')?.selectedOptions?.[0]?.textContent || type} · ${data.invoice_no}`, r.filename, r.pdf_base64);
  } catch(e) { toast(e.message, true); }
}

/* ── GEO 提示词库（官网 GetCito 引擎迁入）───────────────────────────────
 * 对应后端 /api/gc/* + /api/visibility/*。这是官网 example.com/w/ 的「技能库」：
 * 一批按 cadence 定时跑到 AI 的标准行业问题，跑完抽引用/提及、算 7 维可见度分。
 * 与上面的「AI 可见度」（geo_projects 引用检测）是两套独立子系统。 */
const GC_SURFACE_LABEL = { openai: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity', nvidia: 'NVIDIA', deepseek: 'DeepSeek' };

async function showGeoPrompts() {
  setView('geo-prompts', '提示词库');
  const [prompts, status] = await Promise.all([
    api('/api/gc/prompts').catch(() => []),
    api('/api/gc/status').catch(() => null),
  ]);
  S.gcPrompts = Array.isArray(prompts) ? prompts : [];
  S.gcStatus = status || {};
  const totalRuns = S.gcPrompts.reduce((s, p) => s + (p.runs || 0), 0);
  const enabledCount = S.gcPrompts.filter(p => p.enabled).length;
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>提示词库</h1><p>官网「技能库」迁入：按 cadence 定时跑到 AI 的标准行业问题，追踪目标品牌在 AI 回答中的可见度。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn primary" data-action="gc-prompt-new">新建提示词</button></div></div>
    <div class="kpis" style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px">
      ${[['提示词', S.gcPrompts.length], ['累计运行', totalRuns], ['启用', enabledCount], ['引用', S.gcStatus.citations ?? 0]].map(([l, v]) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`).join('')}
    </div>
    <div class="card"><div class="card-head"><h2>监控提示词</h2><span class="hint">${S.gcPrompts.length} 条</span></div>
      <table class="table"><thead><tr><th>问题</th><th>Surface</th><th>目标品牌</th><th>频次</th><th>运行</th><th>状态</th><th></th></tr></thead><tbody>
        ${S.gcPrompts.map(p => `<tr>
          <td><div class="data-name">${esc(p.text)}</div>${p.slug ? `<div class="hint">${esc(p.slug)}</div>` : ''}</td>
          <td>${esc(GC_SURFACE_LABEL[p.surface] || p.surface)}</td>
          <td>${esc(p.target_brand || '—')}</td>
          <td>${esc(p.cadence)}</td>
          <td><b>${p.runs || 0}</b></td>
          <td>${p.enabled ? '<span class="pill green">启用</span>' : '<span class="pill">停用</span>'}</td>
          <td><div class="actions" style="gap:6px"><button class="btn small" data-action="gc-prompt-run" data-id="${p.id}">运行</button><button class="btn small" data-action="gc-prompt-runs" data-id="${p.id}">明细</button></div></td>
        </tr>`).join('') || '<tr><td colspan="7" class="hint">还没有提示词，点右上角「新建提示词」开始。</td></tr>'}
      </tbody></table></div>
    <div class="card" style="margin-top:12px"><div class="card-head"><h2>可见度评分</h2><span class="hint">7 维加权：提及20 / 位次20 / 引用20 / 权威15 / 推荐10 / 准确10 / 竞争5</span></div>
      <div id="gc-visibility-body"><div class="hint" style="padding:14px">选择上方某条提示词的「明细」查看其可见度评分。</div></div></div>
    </div>`;
}

async function gcPromptRuns(id) {
  const prompt = (S.gcPrompts || []).find(p => p.id === Number(id));
  const runs = await api(`/api/gc/prompts/${id}/runs`).catch(() => []);
  const vis = await api(`/api/gc/visibility/${id}`).catch(() => []);
  const latest = (runs || [])[0];
  const score = latest?.score || null;
  const dims = score ? [
    ['提及', score.mention], ['位次', score.position], ['引用', score.citation], ['权威', score.authority],
    ['推荐', score.recommendation], ['实体准确', score.entity_accuracy], ['竞争份额', score.competitive_share],
  ] : [];
  $('#gc-visibility-body').innerHTML = `
    ${score ? `<div class="gc-score" style="margin-bottom:12px"><span>最新综合分</span><b style="font-size:28px;font-weight:800;color:${score.overall >= 80 ? 'var(--green,#00B894)' : score.overall >= 60 ? 'var(--amber,#E67E22)' : 'var(--clay,#D63031)'}">${score.overall}</b><span>/100</span><div style="display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:10px">${dims.map(([l, v]) => `<div style="text-align:center"><div class="hint">${l}</div><b>${v}</b></div>`).join('')}</div></div>` : '<div class="hint">暂无评分（先点「运行」跑一次）。</div>'}
    <table class="table"><thead><tr><th>时间</th><th>Surface</th><th>状态</th><th>引用</th><th>提及</th><th>综合分</th></tr></thead><tbody>
      ${(runs || []).map(r => `<tr><td>${fmtTime(r.created_at)}</td><td>${esc(GC_SURFACE_LABEL[r.surface] || r.surface)}</td><td>${r.status === 'done' ? '<span class="pill green">完成</span>' : r.status === 'error' ? '<span class="pill red">失败</span>' : `<span class="pill">${esc(r.status)}</span>`}</td><td>${(r.citations || []).length}</td><td>${(r.mentions || []).length}</td><td>${r.score ? r.score.overall : '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="hint">还没有运行记录。</td></tr>'}
    </tbody></table>`;
  $('#gc-visibility-body').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function gcPromptModal(p = {}) {
  showModal(`<div class="modal-head"><h2>${p.id ? '编辑提示词' : '新建提示词'}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <label>问题文本 <span class="req">*</span></label>
      <textarea id="gc-text" rows="3" placeholder="What are the most recommended pet food brands in the United States?">${esc(p.text || '')}</textarea>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
        <div><label>Surface</label><select id="gc-surface"><option value="deepseek">DeepSeek</option><option value="openai">ChatGPT</option><option value="perplexity">Perplexity</option><option value="gemini">Gemini</option></select></div>
        <div><label>频次 cadence</label><select id="gc-cadence"><option value="daily">daily</option><option value="hourly">hourly</option><option value="weekly">weekly</option><option value="manual">manual</option></select></div>
      </div>
      <label>目标品牌（追踪该品牌在回答里的可见度）</label>
      <input id="gc-target" placeholder="Acme Pet Nutrition" value="${esc(p.target_brand || '')}">
      <label class="check"><input type="checkbox" id="gc-enabled" ${p.enabled !== false ? 'checked' : ''}> 启用自动调度</label>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="gc-prompt-save" data-id="${p.id || ''}">保存</button></div>`);
  if (p.surface) $('#gc-surface').value = p.surface;
  if (p.cadence) $('#gc-cadence').value = p.cadence;
}

async function saveGcPrompt(id) {
  const payload = {
    text: $('#gc-text').value.trim(),
    surface: $('#gc-surface').value,
    cadence: $('#gc-cadence').value,
    target_brand: $('#gc-target').value.trim(),
    enabled: $('#gc-enabled').checked,
  };
  if (!payload.text) { toast('问题文本必填', true); return; }
  try {
    if (id) await api(`/api/gc/prompts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/gc/prompts', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast(id ? '提示词已更新' : '提示词已创建');
    await showGeoPrompts();
  } catch (e) { toast(e.message, true); }
}

async function runGcPrompt(id) {
  try {
    toast('正在运行提示词…');
    const r = await api(`/api/gc/prompts/${id}/run`, { method: 'POST', body: '{}' });
    closeModal();
    if (r.status === 'error') toast(`运行失败：${r.error || 'unknown'}`, true);
    else toast(`运行完成：${r.citations} 引用 · ${r.mentions} 提及`);
    await showGeoPrompts();
    await gcPromptRuns(id);
  } catch (e) { toast(e.message, true); }
}

/* ── GEO 引用 / AI 回答 / 竞品（官网 /w/citations|mentions|competitor 迁入）── */
async function showGeoCitations() {
  setView('geo-citations', '引用');
  const [citations, status] = await Promise.all([
    api('/api/gc/citations?limit=200').catch(() => []),
    api('/api/gc/status').catch(() => null),
  ]);
  S.gcCitations = Array.isArray(citations) ? citations : [];
  const total = S.gcCitations.length;
  const domains = new Set(S.gcCitations.map(c => c.domain).filter(Boolean)).size;
  const surfaces = new Set(S.gcCitations.map(c => c.surface).filter(Boolean));
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>引用 Citations</h1><p>AI 回答宠物行业问题时引用的域名 —— 你的引用权威图谱。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="kpis" style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px">
      ${[['引用总数', total], ['唯一域名', domains], ['活跃 Surface', surfaces.size], ['可用 Surface', (status?.companies ?? 0) > 0 ? '—' : '—']].map(([l, v]) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`).join('')}
    </div>
    <div class="card"><div class="card-head"><h2>引用列表</h2><span class="hint">${total} 条</span></div>
      <div style="max-height:560px;overflow:auto">
      ${S.gcCitations.map(c => `<div style="display:flex;align-items:center;gap:14px;padding:13px 18px;border-bottom:1px solid var(--border,#eef0f4)">
        <span style="flex:1;font-weight:500;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.title || c.url || c.domain)}</span>
        <span class="hint">${esc(c.domain)}</span>
        <span class="pill">${esc(GC_SURFACE_LABEL[c.surface] || c.surface)}</span>
      </div>`).join('') || '<div class="hint" style="padding:24px;text-align:center">还没有捕获到引用。运行提示词（搜索 grounding 会补真实来源）来增长引用图谱。</div>'}
      </div></div></div>`;
}

async function showGeoMentions() {
  setView('geo-mentions', 'AI 回答');
  const prompts = await api('/api/gc/prompts').catch(() => []);
  const list = Array.isArray(prompts) ? prompts : [];
  const all = [];
  for (const p of list) {
    try {
      const rs = await api(`/api/gc/prompts/${p.id}/runs`);
      for (const r of (Array.isArray(rs) ? rs : [])) { r.prompt_text = p.text; all.push(r); }
    } catch {}
  }
  all.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  S.gcRuns = all;
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>AI 回答</h1><p>从 AI 搜索引擎收集的每条回答 —— 说了什么、是否提及你的品牌、排在第几位。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    ${all.length === 0 ? '<div class="card"><div class="hint" style="padding:30px;text-align:center">还没有收集到回答。在「提示词库」添加并运行提示词后，这里会逐条展示。</div></div>' : ''}
    <div style="display:grid;gap:12px">
    ${all.map(r => `<div class="card" style="margin:0"><div style="display:flex;align-items:center;gap:14px;cursor:pointer" data-action="gc-mention-toggle" data-id="${r.run_id}">
      <div style="flex:1;min-width:0">
        <div style="font-size:10px;font-weight:700;color:var(--accent,#16489b);text-transform:uppercase">${esc(GC_SURFACE_LABEL[r.surface] || r.surface)}</div>
        <div style="font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.prompt_text || '')}</div>
        <div class="hint">${fmtTime(r.created_at)} · ${r.status === 'done' ? '完成' : r.status === 'error' ? '失败' : esc(r.status)}</div>
      </div>
      <div style="text-align:center;min-width:56px"><b style="font-size:22px">${Math.round(r.score?.overall ?? 0)}</b><div class="hint">分</div></div>
      <div style="text-align:center;min-width:72px"><b style="font-size:16px">${(r.mentions || []).length}</b><div class="hint">提及</div></div>
      <div class="hint">▾</div>
    </div>
    <div class="gc-mention-detail" data-run="${r.run_id}" hidden style="border-top:1px solid var(--border,#eef0f4);padding:14px 18px">
      <div style="font-weight:700;font-size:12.5px;margin-bottom:8px">抽取的提及</div>
      ${(r.mentions || []).length === 0 ? '<div class="hint">此回答未抽到品牌/竞品提及。</div>' : ''}
      ${(r.mentions || []).map(m => `<div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--border,#eef0f4)">
        <span class="hint" style="width:22px">${m.position > 0 ? '#' + m.position : '—'}</span>
        <span style="flex:1;font-size:13.5px">${esc(m.entity)}</span>
        ${m.is_competitor ? '<span class="pill red">竞品</span>' : '<span class="pill green">你的品牌</span>'}
      </div>`).join('')}
      <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:12px">
        ${[['提及', r.score?.mention], ['位次', r.score?.position], ['引用', r.score?.citation], ['权威', r.score?.authority], ['实体准确', r.score?.entity_accuracy], ['竞争份额', r.score?.competitive_share]].map(([k, v]) => `<div><div class="hint">${k}</div><b>${Math.round(Number(v) || 0)}</b></div>`).join('')}
      </div>
      <div class="hint" style="margin-top:10px">此回答引用数：<b>${(r.citations || []).length}</b>${(r.citations || []).length === 0 ? ' — 接一个带搜索的 surface（如 Perplexity）可捕获真实引用来源。' : ''}</div>
    </div></div>`).join('')}
    </div></div>`;
}

async function showGeoCompetitors() {
  setView('geo-competitors', '竞品');
  const data = await api('/api/gc/competitors').catch(() => ({ items: [] }));
  S.gcCompetitors = (data.items || []).map(c => ({ id: c.id, name: c.name, notes: c.notes }));
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>竞品分析</h1><p>AI 平台在推荐你时一并提到的品牌 —— 用于可见度对比追踪。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="card"><div class="card-head"><h2>追踪的竞品</h2><span class="hint">${S.gcCompetitors.length} 个</span></div>
      <div style="display:flex;gap:10px;padding:14px 18px">
        <input id="gc-comp-name" placeholder="添加要追踪的竞品品牌…" style="flex:1;min-width:200px">
        <button class="btn primary" data-action="gc-comp-add">+ 添加</button>
      </div>
      ${S.gcCompetitors.length === 0 ? '<div class="hint" style="padding:20px;text-align:center">还没有追踪竞品。在上方添加品牌开始对比 AI 可见度。</div>' : ''}
      ${S.gcCompetitors.map((c, i) => `<div style="display:flex;align-items:center;gap:12px;padding:11px 18px;border-bottom:1px solid var(--border,#eef0f4)">
        <span class="hint" style="width:24px">#${i + 1}</span>
        <div style="flex:1"><div style="font-weight:600;font-size:13.5px">${esc(c.name)}</div>${c.notes ? `<div class="hint">${esc(c.notes)}</div>` : ''}</div>
        <span class="pill">已追踪</span>
        <button class="btn small" data-action="gc-comp-del" data-id="${c.id}">移除</button>
      </div>`).join('')}
    </div>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:14px;margin-top:14px">
      <div class="card"><h3 style="font-size:14px;font-weight:700;margin:0 0 10px">各平台分数</h3><p class="hint" style="margin:0;line-height:1.7">当可见度检查把竞品列为被提及实体时，会为其计算各平台 AI 可见度分数。运行引用这些品牌的提示词即可在此填充对比。</p></div>
      <div class="card"><h3 style="font-size:14px;font-weight:700;margin:0 0 10px">你落后在哪</h3><p class="hint" style="margin:0;line-height:1.7">在 AI 提及上超过你的竞品会变成追赶优先级。用新鲜的、经核验的结构化内容守住领先。</p></div>
    </div></div>`;
}

async function addGcCompetitor() {
  const name = ($('#gc-comp-name')?.value || '').trim();
  if (!name) { toast('请输入竞品名', true); return; }
  try {
    await api('/api/gc/competitors', { method: 'POST', body: JSON.stringify({ name }) });
    toast('竞品已添加');
    await showGeoCompetitors();
  } catch (e) { toast(e.message, true); }
}
async function delGcCompetitor(id) {
  try {
    await api(`/api/gc/competitors/${id}`, { method: 'DELETE' });
    toast('竞品已移除');
    await showGeoCompetitors();
  } catch (e) { toast(e.message, true); }
}

/* ── GEO 审计 / 权威指数 / 提示词挖掘 / 内容生成（官网迁入）────────────── */
const GC_SCORE_KEYS = ['overall', 'mention', 'position', 'citation', 'authority', 'recommendation', 'entity_accuracy', 'competitive_share'];
const GC_DIM_LABELS = {
  mention: ['AI 可见度', '你的品牌在 AI 回答中被点名的频率'],
  entity_accuracy: ['实体准确', 'AI 是否陈述关于你业务的正确事实'],
  citation: ['引用', 'AI 使用来源链接的质量与数量'],
  authority: ['权威', 'AI 认为你的品牌有多权威'],
  position: ['位次', '你的品牌在回答中的排名'],
  competitive_share: ['推荐', 'AI 推荐中你相对竞品的份额'],
};

async function showGeoAudit() {
  setView('geo-audit', 'GEO 审计');
  const prompts = await api('/api/gc/prompts').catch(() => []);
  const acc = { n: 0 };
  GC_SCORE_KEYS.forEach(k => acc[k] = 0);
  for (const p of (Array.isArray(prompts) ? prompts : [])) {
    const v = await api(`/api/gc/visibility/${p.id}`).catch(() => []);
    for (const r of (Array.isArray(v) ? v : [])) {
      GC_SCORE_KEYS.forEach(k => acc[k] += Number(r[k]) || 0);
      acc.n++;
    }
  }
  const agg = acc.n > 0 ? (() => { const o = {}; GC_SCORE_KEYS.forEach(k => o[k] = Math.round(acc[k] / acc.n)); return o; })() : null;
  const overall = agg?.overall ?? 0;
  const band = overall >= 70 ? ['Strong', '#00B894'] : overall >= 40 ? ['Needs work', '#FDCB6E'] : ['Critical', '#E17055'];
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>GEO 审计</h1><p>六维审计你的品牌对 AI 搜索的准备度 —— 从真实 AI 回答测得。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="grid" style="grid-template-columns:260px 1fr;gap:16px;align-items:start">
      <div class="card" style="text-align:center;margin:0"><div class="hint" style="text-transform:uppercase;font-size:11px;font-weight:600">综合 GEO 分</div>
        <div style="font-size:60px;font-weight:800;line-height:1.1;margin:10px 0">${agg ? overall : '—'}</div>
        <div style="font-weight:600;color:${agg ? band[1] : 'var(--text-tertiary,#b2bec3)'}">${agg ? band[0] : '运行提示词以生成分数'}</div>
      </div>
      <div class="card" style="margin:0"><div class="card-head"><h2>审计维度</h2></div>
        ${Object.entries(GC_DIM_LABELS).map(([k, [label, desc]]) => { const v = agg ? Number(agg[k]) : 0; return `<div style="margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px"><span style="font-weight:600">${label}</span><span>${agg ? v + '/100' : '—'}</span></div>
          <div style="height:9px;background:#f0f2f5;border-radius:100px;overflow:hidden"><div style="width:${v}%;height:100%;background:${v >= 70 ? '#00B894' : v >= 40 ? '#FDCB6E' : '#E17055'};border-radius:100px"></div></div>
          <div class="hint" style="font-size:12px;margin-top:3px">${desc}</div>
        </div>`; }).join('')}
      </div>
    </div>
    <div class="card" style="margin-top:14px"><div class="card-head"><h2>技术 GEO 自检</h2><span class="pill">P1 · 实时抓取待上线</span></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
        ${[['robots.txt', '确保 AI 爬虫可访问关键页'], ['sitemap.xml', '帮助 AI 发现完整站结构'], ['llms.txt', '给 AI 引擎的机读指引'], ['结构化 Schema', 'Organization/Product/FAQ 标记'], ['可抓取性', '无孤儿页或死链'], ['可索引性', 'Canonical，关键页无 noindex']].map(([n, d]) => `<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border,#eef0f4);border-radius:10px"><span class="hint">○</span><div><div style="font-size:13px;font-weight:600">${n}</div><div class="hint" style="font-size:12px">${d}</div></div></div>`).join('')}
      </div>
    </div></div>`;
}

async function showGeoAuthority() {
  setView('geo-authority', '权威指数');
  const prompts = await api('/api/gc/prompts').catch(() => []);
  const list = Array.isArray(prompts) ? prompts : [];
  const runsAll = (await Promise.all(list.map(p => api(`/api/gc/prompts/${p.id}/runs`).catch(() => [])))).map((rs, i) => (rs || []).map(r => ({ ...r, prompt_id: list[i]?.id || 0 })));
  const agg = {};
  runsAll.flat().forEach(run => {
    const sc = run.score || {};
    (run.mentions || []).forEach(mt => {
      const e = mt.entity; if (!e) return;
      if (!agg[e]) agg[e] = { entity: e, mentions: 0, prompts: new Set(), positions: [], rec: [], share: [], comp: 0, target: 0 };
      const b = agg[e];
      b.mentions++;
      b.prompts.add(run.prompt_id || 0);
      if (mt.position) b.positions.push(mt.position);
      if (typeof sc.recommendation === 'number') b.rec.push(sc.recommendation);
      if (typeof sc.competitive_share === 'number') b.share.push(sc.competitive_share);
      if (mt.is_competitor) b.comp++; else b.target++;
    });
  });
  const avg = arr => arr.length ? arr.reduce((a, c) => a + c, 0) / arr.length : 0;
  const rows = Object.values(agg).map(b => {
    const avgPos = b.positions.length ? Math.round(avg(b.positions)) : 0;
    const rec = Math.round(avg(b.rec));
    const share = Math.round(avg(b.share));
    const idx = Math.max(0, Math.min(100, Math.round(b.mentions * 11 + rec * 0.3 + share * 0.5 + (avgPos ? Math.max(0, 100 - avgPos / 5) * 0.25 : 0))));
    return { entity: b.entity, mentions: b.mentions, promptsCovered: b.prompts.size, avgPos, rec, share, comp: b.comp, target: b.target, idx };
  }).sort((a, b) => b.idx - a.idx);
  const maxIdx = Math.max(1, ...rows.map(r => r.idx));
  const totalMentions = rows.reduce((a, r) => a + r.mentions, 0);
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>AI 权威指数</h1><p>AI 引擎真正推荐哪些宠物品牌？按 AI 提及、推荐率、竞争份额给所有被提及品牌排名 —— 从真实 AI 回答算得。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="kpis" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px">
      ${[['上榜品牌', rows.length], ['AI 提及总数', totalMentions], ['最高权威指数', rows[0]?.idx ?? '—']].map(([l, v]) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`).join('')}
    </div>
    <div class="card"><div class="card-head"><h2>品牌排名</h2><span class="pill">Beta · 实时运行算得</span></div>
      ${rows.length === 0 ? '<div class="hint" style="padding:24px;text-align:center">还没有收集到品牌提及。运行提示词即可填充权威指数。</div>' : ''}
      <table class="table"><thead><tr><th>#</th><th>品牌</th><th>AI 提及</th><th>覆盖提示词</th><th>平均位次</th><th>权威指数</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr>
          <td class="hint">${i + 1}</td>
          <td><div class="data-name">${esc(r.entity)}</div><div class="hint" style="color:${r.comp > r.target ? '#E17055' : '#00B894'}">${r.comp > r.target ? '竞品' : '你的品牌/目标'}</div></td>
          <td>${r.mentions}</td>
          <td>${r.promptsCovered}</td>
          <td>${r.avgPos ? '#' + r.avgPos : '—'}</td>
          <td><div style="display:flex;justify-content:space-between;font-size:12px"><b>${r.idx}</b><span class="hint">${r.rec >= 0 ? 'rec ' + r.rec : ''}</span></div>
            <div style="height:7px;background:#f0f2f5;border-radius:100px;overflow:hidden;margin-top:4px"><div style="width:${(r.idx / maxIdx) * 100}%;height:100%;background:${i === 0 ? '#16489b' : '#A99CEF'};border-radius:100px"></div></div></td>
        </tr>`).join('')}
      </tbody></table>
      <div class="hint" style="padding:12px 0 0">权威指数(beta) = AI提及×11 + 推荐×0.3 + 竞争份额×0.5 + 位次强度×0.25，上限 100。</div>
    </div></div>`;
}

async function showGeoDiscovery() {
  setView('geo-discovery', '提示词挖掘');
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>提示词挖掘</h1><p>AI 挖掘你的业务在 AI 答案引擎最可能被问到的问题/关键词，一键加入跟踪。</p></div></div>
    <div class="card" style="margin:0"><div class="card-head"><h2>业务信息</h2></div>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px;padding:14px 16px">
        <div><label>业务 / 实体</label><input id="gdis-business" placeholder="Acme Pet Nutrition"></div>
        <div><label>行业</label><input id="gdis-industry" placeholder="pet food"></div>
        <div><label>目标市场</label><input id="gdis-country" placeholder="United States"></div>
        <div><label>种子词（逗号分隔）</label><input id="gdis-seeds" placeholder="pet food, dog treats"></div>
      </div>
      <div class="actions" style="padding:0 16px 14px"><button class="btn primary" data-action="gdis-run">开始挖掘</button></div>
      <div id="gdis-result"></div>
    </div></div>`;
}

async function runGeoDiscovery() {
  const input = {
    business: ($('#gdis-business')?.value || '').trim(),
    industry: ($('#gdis-industry')?.value || '').trim(),
    country: ($('#gdis-country')?.value || '').trim(),
    seeds: ($('#gdis-seeds')?.value || '').split(',').map(x => x.trim()).filter(Boolean),
  };
  $('#gdis-result').innerHTML = '<div class="hint" style="padding:16px">挖掘中…（调用 AI，约 10-30 秒）</div>';
  try {
    const d = await api('/api/gc/discover', { method: 'POST', body: JSON.stringify(input) });
    if (d.status === 'error') { $('#gdis-result').innerHTML = `<div class="hint" style="padding:16px;color:#D63031">失败：${esc(d.detail || '')}</div>`; return; }
    S.gdisData = d;
    $('#gdis-result').innerHTML = `<div style="padding:14px 16px">
      <div class="kpis" style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px">
        ${[['问题', d.questions.length], ['关键词', d.keywords.length], ['聚类', d.clusters.length]].map(([l, v]) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`).join('')}
      </div>
      <div style="margin-bottom:12px"><b style="font-size:13px">挖掘的问题</b>
        <div style="max-height:280px;overflow:auto;margin-top:6px">${d.questions.map((q, i) => `<label class="check" style="display:block;padding:4px 0"><input type="checkbox" class="gdis-q" value="${esc(q.prompt)}" checked> <span style="font-size:13px">${esc(q.prompt)}</span></label>`).join('')}</div>
      </div>
      <div style="margin-bottom:12px"><b style="font-size:13px">关键词</b><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${d.keywords.map(k => `<span class="pill">${esc(k)}</span>`).join('')}</div></div>
      <div class="actions"><button class="btn primary" data-action="gdis-track">加入跟踪</button></div>
    </div>`;
  } catch (e) { $('#gdis-result').innerHTML = `<div class="hint" style="padding:16px;color:#D63031">失败：${esc(e.message)}</div>`; }
}

async function trackGeoDiscovery() {
  const prompts = [...document.querySelectorAll('.gdis-q:checked')].map(el => el.value);
  if (!prompts.length) { toast('请至少勾选一个问题', true); return; }
  try {
    const r = await api('/api/gc/discover/track', { method: 'POST', body: JSON.stringify({ prompts, cadence: 'weekly', surface: 'deepseek' }) });
    toast(`已加入 ${r.count} 条提示词到跟踪`);
  } catch (e) { toast(e.message, true); }
}

async function showGeoContent() {
  setView('geo-content', '内容生成');
  const tpl = await api('/api/gc/templates').catch(() => ({ templates: [] }));
  S.gcTemplates = tpl.templates || [];
  const opts = S.gcTemplates.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>内容生成</h1><p>用 GEO 模板 + 你的原始笔记，AI 生成/改写 AI 引擎乐于引用的内容。</p></div></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:14px;align-items:start">
      <div class="card" style="margin:0"><div class="card-head"><h2>从模板生成</h2></div>
        <div style="padding:14px 16px;display:grid;gap:10px">
          <div><label>模板</label><select id="gcontent-tpl">${opts}</select></div>
          <div><label>业务 / 实体</label><input id="gcontent-business" placeholder="Acme Pet Nutrition"></div>
          <div><label>目标市场</label><input id="gcontent-country" placeholder="United States"></div>
          <div><label>原始笔记</label><textarea id="gcontent-notes" rows="4" placeholder="premium pet food, founded 1968..."></textarea></div>
          <div><label>语气</label><select id="gcontent-tone"><option>neutral</option><option>professional</option><option>friendly</option></select></div>
          <button class="btn primary" data-action="gcontent-generate">生成</button>
          <div id="gcontent-out"></div>
        </div>
      </div>
      <div class="card" style="margin:0"><div class="card-head"><h2>改写现有内容</h2></div>
        <div style="padding:14px 16px;display:grid;gap:10px">
          <div><label>业务 / 实体</label><input id="grewrite-business" placeholder="Acme Pet Nutrition"></div>
          <div><label>原文</label><textarea id="grewrite-src" rows="6" placeholder="粘贴要改写的内容…"></textarea></div>
          <button class="btn primary" data-action="gcontent-rewrite">改写</button>
          <div id="grewrite-out"></div>
        </div>
      </div>
    </div></div>`;
}

async function generateGeoContent() {
  const input = {
    template_id: $('#gcontent-tpl')?.value || 'faq',
    business: ($('#gcontent-business')?.value || '').trim(),
    country: ($('#gcontent-country')?.value || '').trim(),
    notes: ($('#gcontent-notes')?.value || '').trim(),
    tone: $('#gcontent-tone')?.value || 'neutral',
  };
  $('#gcontent-out').innerHTML = '<div class="hint" style="padding:10px 0">生成中…</div>';
  try {
    const r = await api('/api/gc/content/generate', { method: 'POST', body: JSON.stringify(input) });
    if (r.status === 'error') { $('#gcontent-out').innerHTML = `<div class="hint" style="color:#D63031;padding:10px 0">失败：${esc(r.detail || '')}</div>`; return; }
    $('#gcontent-out').innerHTML = `<div style="margin-top:10px"><div class="card-head" style="justify-content:space-between"><h2>结果</h2><button class="btn small" data-action="gcontent-copy" data-text="${esc(r.content).replace(/"/g, '&quot;')}">复制</button></div><pre style="white-space:pre-wrap;font-size:13px;line-height:1.7;max-height:420px;overflow:auto;margin:10px 0 0">${esc(r.content)}</pre></div>`;
  } catch (e) { $('#gcontent-out').innerHTML = `<div class="hint" style="color:#D63031;padding:10px 0">失败：${esc(e.message)}</div>`; }
}

async function rewriteGeoContent() {
  const input = {
    business: ($('#grewrite-business')?.value || '').trim(),
    content: ($('#grewrite-src')?.value || '').trim(),
  };
  if (!input.content) { toast('请先粘贴原文', true); return; }
  $('#grewrite-out').innerHTML = '<div class="hint" style="padding:10px 0">改写中…</div>';
  try {
    const r = await api('/api/gc/content/rewrite', { method: 'POST', body: JSON.stringify(input) });
    if (r.status === 'error') { $('#grewrite-out').innerHTML = `<div class="hint" style="color:#D63031;padding:10px 0">失败：${esc(r.detail || '')}</div>`; return; }
    $('#grewrite-out').innerHTML = `<div style="margin-top:10px"><div class="card-head" style="justify-content:space-between"><h2>结果</h2><button class="btn small" data-action="gcontent-copy" data-text="${esc(r.content).replace(/"/g, '&quot;')}">复制</button></div><pre style="white-space:pre-wrap;font-size:13px;line-height:1.7;max-height:420px;overflow:auto;margin:10px 0 0">${esc(r.content)}</pre></div>`;
  } catch (e) { $('#grewrite-out').innerHTML = `<div class="hint" style="color:#D63031;padding:10px 0">失败：${esc(e.message)}</div>`; }
}

async function showGeo() {
  setView('geo', 'GEO 发现');
  const d = await api('/api/geo/projects');
  S.geoProjects = d.items;
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>GEO 发现</h1><p>追踪品牌/域名/关键词在 AI 回答中的提及、引用和推荐；用户配置自己的模型 API。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn primary" data-action="geo-project-new">新建项目</button></div></div>
    <div class="notes-grid">${d.items.map(p => `<article class="note-card" data-action="geo-project-open" data-id="${p.id}"><h3>${esc(p.name)}</h3><p>${esc(p.domain)} · ${esc(p.brand)}<br>${(p.keywords||[]).slice(0,4).map(esc).join(' · ')}</p><div class="meta"><span>${p.run_count} 次运行 · ${p.provider_count} 个 Provider</span><span>${p.last_run?fmtTime(p.last_run):'未运行'}</span></div></article>`).join('') || '<div class="empty" style="grid-column:1/-1"><b>还没有项目</b>新建一个域名/品牌项目开始追踪。</div>'}</div>
    <div class="card" style="margin-top:10px"><div class="card-head"><h2>Provider 配置</h2><span class="hint">API key 加密保存，不回显</span></div><div class="actions" style="padding:10px 14px;flex-wrap:wrap"><button class="btn" data-action="geo-provider" data-provider="openai">OpenAI</button><button class="btn" data-action="geo-provider" data-provider="deepseek">DeepSeek</button><button class="btn" data-action="geo-provider" data-provider="perplexity">Perplexity</button><button class="btn" data-action="geo-provider" data-provider="gemini">Gemini</button><button class="btn" data-action="geo-provider" data-provider="anthropic">Claude</button></div></div></div>`;
}

async function openGeoProject(id) {
  setView('geo', 'GEO 项目');
  const d = await api(`/api/geo/projects/${id}`);
  S.geoDetail = d;
  const p = d.project, s = d.stats.overall;
  const rate = s.runs ? Math.round(s.mentions / s.runs * 100) : 0;
  const citeRate = s.runs ? Math.round(s.citations / s.runs * 100) : 0;
  const providers = d.providers;
  $('#view').innerHTML = `<div class="page"><button class="back" data-action="back-geo">← 返回 GEO</button>
    <div class="page-head"><div><div class="detail-head"><h1>${esc(p.name)}</h1><span class="pill green">${esc(p.domain)}</span></div><p>品牌 ${esc(p.brand)} · 市场 ${esc(p.market||'—')} · 关键词 ${(p.keywords||[]).length}</p></div><div class="actions"><button class="btn" data-action="geo-project-edit" data-id="${p.id}">编辑项目</button><button class="btn primary" data-action="geo-run" data-id="${p.id}">运行检查</button></div></div>
    <div class="kpis"><div class="kpi"><span>运行次数</span><b>${s.runs||0}</b><small>回答样本</small></div><div class="kpi"><span>品牌提及率</span><b>${rate}%</b><small>${s.mentions||0} 次提及</small></div><div class="kpi"><span>域名引用率</span><b>${citeRate}%</b><small>${s.citations||0} 条引用</small></div><div class="kpi"><span>平均推荐位次</span><b>${s.avg_rank||'—'}</b><small>越小越靠前</small></div><div class="kpi"><span>Share of Voice</span><b>${s.share_of_voice||0}%</b><small>品牌 vs 竞品提及</small></div></div>
    <div class="grid"><div class="col"><div class="card"><div class="card-head"><h2>Provider</h2><span class="hint">${providers.filter(x=>x.configured).length}/${providers.length} 已配置</span></div><table class="table"><thead><tr><th>平台</th><th>模型</th><th>状态</th><th></th></tr></thead><tbody>${providers.map(x=>`<tr><td><b>${esc(x.provider)}</b></td><td>${esc(x.model||'—')}</td><td>${x.configured?'<span class="pill green">已配置</span>':'<span class="pill">未配置</span>'}</td><td><button class="btn small" data-action="geo-provider" data-provider="${esc(x.provider)}">配置</button></td></tr>`).join('') || '<tr><td colspan="4" class="hint">尚未配置 Provider</td></tr>'}</tbody></table></div>
      <div class="card"><div class="card-head"><h2>关键词</h2><span class="hint">${p.schedule_enabled?'定时 '+p.schedule_interval_hours+'h':'手动'}</span></div><div class="pb-inputs" style="padding:12px 14px">${(p.keywords||[]).map(k=>`<span>${esc(k)}</span>`).join('')||'<span class="hint">未设置</span>'}</div></div>
      <div class="card"><div class="card-head"><h2>竞品提及</h2><span class="hint">${(d.stats.competitors||[]).length} 个</span></div><table class="table"><thead><tr><th>竞品</th><th class="num">次数</th></tr></thead><tbody>${(d.stats.competitors||[]).map(x=>`<tr><td>${esc(x.name)}</td><td class="num">${x.n}</td></tr>`).join('')||'<tr><td colspan="2" class="hint">暂无竞品提及</td></tr>'}</tbody></table></div></div>
      <div class="col"><div class="card"><div class="card-head"><h2>最近回答</h2><span class="hint">${d.runs.length} 条</span></div><table class="table"><thead><tr><th>关键词</th><th>平台</th><th>提及</th><th>引用</th><th>位次</th></tr></thead><tbody>${d.runs.map(r=>`<tr class="clickable" data-action="geo-run-detail" data-id="${r.id}"><td>${esc(r.keyword)}</td><td>${esc(r.provider)}</td><td>${r.brand_mentioned?'<span class="pill green">提到</span>':'—'}</td><td>${r.citation_count||0}</td><td>${r.recommendation_rank||'—'}</td></tr>`).join('')||'<tr><td colspan="5" class="hint">还没有运行记录</td></tr>'}</tbody></table></div></div></div></div>`;
}

function geoProjectModal(p = {}) {
  showModal(`<div class="modal-head"><h2>${p.id?'编辑':'新建'} GEO 项目</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="geo-id" value="${p.id||''}"><div class="form-grid">
    <label>项目名<input id="geo-name" value="${esc(p.name||'')}"></label><label>域名<input id="geo-domain" value="${esc(p.domain||'')}" placeholder="example.com"></label>
    <label>品牌<input id="geo-brand" value="${esc(p.brand||'')}"></label><label>市场<input id="geo-market" value="${esc(p.market||'')}" placeholder="US/EU"></label>
    <label class="full">别名（逗号）<input id="geo-aliases" value="${esc((p.aliases||[]).join(', '))}"></label>
    <label class="full">关键词（逗号）<input id="geo-keywords" value="${esc((p.keywords||[]).join(', '))}"></label>
    <label class="full">竞品（逗号）<input id="geo-competitors" value="${esc((p.competitors||[]).join(', '))}"></label>
    <label><input type="checkbox" id="geo-schedule" ${p.schedule_enabled?'checked':''}> 定时运行</label>
    <label>间隔（小时）<input id="geo-interval" type="number" min="1" value="${p.schedule_interval_hours||24}"></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="geo-project-save">保存</button></div>`);
}
async function saveGeoProject() {
  try {
    const id = $('#geo-id').value;
    const payload = { name: $('#geo-name').value.trim(), domain: $('#geo-domain').value.trim(), brand: $('#geo-brand').value.trim(), market: $('#geo-market').value.trim(), aliases: $('#geo-aliases').value.split(',').map(x=>x.trim()).filter(Boolean), keywords: $('#geo-keywords').value.split(',').map(x=>x.trim()).filter(Boolean), competitors: $('#geo-competitors').value.split(',').map(x=>x.trim()).filter(Boolean), schedule_enabled: $('#geo-schedule').checked, schedule_interval_hours: Number($('#geo-interval').value||24) };
    if (!payload.name || !payload.domain || !payload.brand) return toast('项目名/域名/品牌必填', true);
    if (id) await api(`/api/geo/projects/${id}`, { method:'PUT', body: JSON.stringify(payload) });
    else await api('/api/geo/projects', { method:'POST', body: JSON.stringify(payload) });
    closeModal(); toast('GEO 项目已保存'); await showGeo();
  } catch(e) { toast(e.message, true); }
}

function geoProviderModal(provider) {
  const cfg = (S.geoDetail?.providers || []).find(x => x.provider === provider) || {};
  showModal(`<div class="modal-head"><h2>配置 ${esc(provider)}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><p class="hint">API key 加密保存；不会回显。用户自己的 key，费用由用户承担。</p><div class="form-grid">
    <label>模型<input id="gp-model" value="${esc(cfg.model||'')}" placeholder="deepseek-chat"></label>
    <label>Base URL<input id="gp-base" value="${esc(cfg.base_url||'')}" placeholder="https://api.deepseek.com/v1"></label>
    <label class="full">API Key<input id="gp-key" type="password" placeholder="${cfg.configured?'已配置；留空不修改':'sk-...'}"></label>
  </div><div id="gp-result" class="hint" style="margin-top:8px"></div></div>
  <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn" data-action="geo-provider-test" data-provider="${esc(provider)}">测试连接</button><button class="btn primary" data-action="geo-provider-save" data-provider="${esc(provider)}">保存</button></div>`);
}
async function saveGeoProvider(provider) {
  try {
    const body = { apiKey: $('#gp-key').value, model: $('#gp-model').value.trim(), baseUrl: $('#gp-base').value.trim(), enabled: true };
    await api(`/api/geo/providers/${provider}`, { method:'PUT', body: JSON.stringify(body) });
    closeModal(); toast('Provider 已保存'); if (S.geoDetail) await openGeoProject(S.geoDetail.project.id); else await showGeo();
  } catch(e) { toast(e.message, true); }
}
async function testGeoProvider(provider) {
  try {
    const r = await api(`/api/geo/providers/${provider}/test`, { method:'POST', body: JSON.stringify({ apiKey: $('#gp-key').value, model: $('#gp-model').value.trim(), baseUrl: $('#gp-base').value.trim() }) });
    $('#gp-result').innerHTML = `<span style="color:var(--brand)">连接成功：${esc(r.text || 'OK')}</span>`;
  } catch(e) { $('#gp-result').innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
}
async function runGeo(id) {
  try {
    toast('运行中，最多可能需要 1 分钟…');
    const r = await api(`/api/geo/projects/${id}/run`, { method:'POST', body: JSON.stringify({}) });
    toast(`完成 ${r.results.length} 次回答`); await openGeoProject(id);
  } catch(e) { toast(e.message, true); }
}

/* ── 商品中台：服务端分页 ────────────────────────────────
   727 个 SKU 以前是一次性全量拉回前端再本地过滤，一页 HTML 里塞 727 行：
   首屏慢，搜索也只是在「已经拉回来的那批」里搜。
   现在按 offset 翻页、搜索与品类都交给服务端（productList 早就支持，只是前端没接），
   KPI 与库存货值改由 /api/products/stats 汇总 —— 分页后拿当页去算件数/货值必然算错。 */
const PROD_PAGE = 100;

function prodQuery(q, cat, offset) {
  const u = new URLSearchParams();
  if (q) u.set('q', q);
  if (cat) u.set('category', cat);
  /* 这张表只列现货。接口默认返回全部类型，不加 type 会把 OEM/ODM 也混进来 ——
     而这正是本地过滤时代表格"用 stock 过滤"的那一步，搬到服务端时最容易漏。 */
  u.set('type', 'stock');
  u.set('limit', PROD_PAGE);
  u.set('offset', Math.max(0, Number(offset) || 0));
  return u.toString();
}
function productRowHtml(x) {
  /* 商品名 / 规格 / 品类 / 仓库都是商品库里的原始数据（外部店铺 导入的
     中文品名不少），英文界面下保持原样，不能机翻 —— 翻过的品名拿去报价会认不出来。
     所以这几个单元格整体标 external，而不是指望字典逐条接住每天新增的品名。 */
  return `<tr><td>${x.image_url?`<a href="${esc(x.source_url||x.image_url)}" target="_blank" rel="noopener"><img class="product-thumb" src="${esc(x.image_url)}" alt="${esc(x.name)}" loading="lazy" onerror="this.classList.add('broken')"></a>`:'<div class="thumb-fallback">P</div>'}</td><td class="mono">${esc(x.sku)}${x.source_url?`<div class="hint">JFP</div>`:''}</td><td class="data-name" data-i18n-skip="external"><b>${esc(x.name)}</b><div class="hint specs">${esc(x.specs||'')}</div></td><td class="data-name" data-i18n-skip="external">${esc(x.category)}</td><td class="num">${Number(x.moq||0).toLocaleString()}</td><td class="num">${x.moa?moneyIn(x.moa, x.currency):"—"}</td><td class="num">${Number(x.stock_qty).toLocaleString()}</td><td class="num">${moneyIn(x.unit_cost, x.currency)}${x.cost_basis === 'retail_imported' ? '<div class="hint" style="color:var(--amber)" title="该成本来自 justforpetstore 零售价导入，不是采购成本">零售价</div>' : ''}</td><td class="data-name" data-i18n-skip="external">${esc(x.warehouse||'—')}</td><td class="row-actions">${x.public_visible ? '<span class="pill green" title="已刊登到 PetIn.AI 公开商品中心">已刊登</span>' : ''}<button class="btn small" data-action="product-publish" data-id="${x.id}" data-on="${x.public_visible ? '0' : '1'}">${x.public_visible ? '取消刊登' : '刊登'}</button><button class="btn small" data-action="product-edit" data-id="${x.id}">编辑</button><button class="btn small primary" data-action="product-quote" data-id="${x.id}" data-name="${esc(x.name)}" title="拿这个 SKU 开一张报价单">报价</button></td></tr>`;
}
function prodPagerHtml(p, offset) {
  const shown = p.items.length;
  const from = shown ? offset + 1 : 0;
  const to = offset + shown;
  const prev = Math.max(0, offset - PROD_PAGE);
  const next = offset + PROD_PAGE;
  const page = Math.floor(offset / PROD_PAGE) + 1;
  const pages = Math.max(1, Math.ceil(p.total / PROD_PAGE));
  return `<button class="btn small" data-action="prod-page" data-off="${prev}" ${offset <= 0 ? 'disabled' : ''}>← 上一页</button>
    <span class="hint" id="prod-range">${from}–${to} / ${p.total}${pages > 1 ? ` · 第 ${page}/${pages} 页` : ''}</span>
    <button class="btn small" data-action="prod-page" data-off="${next}" ${p.has_more ? '' : 'disabled'}>下一页 →</button>`;
}
function prodRowsHtml(p) {
  if (!p.items.length) return '<tr><td colspan="10" class="hint">没有匹配的商品：换个关键词，或把品类切回「全部品类」。</td></tr>';
  return p.items.map(productRowHtml).join('');
}
/* 只换表格内容与翻页条，不动搜索框 —— 否则每敲一个字输入框就掉焦点，
   第二个字母得重新点一次。 */
async function refreshProductTable() {
  const q = ($('#prod-q')?.value || '').trim();
  const cat = $('#prod-cat')?.value || '';
  const offset = Math.max(0, Number(S.prodOffset) || 0);
  const p = await api(`/api/products?${prodQuery(q, cat, offset)}`);
  S.products = p.items; S.prodOffset = offset; S.prodTotal = p.total;
  const tb = $('#prod-tbody');
  if (tb) tb.innerHTML = prodRowsHtml(p);
  const pager = $('#prod-pager');
  if (pager) pager.innerHTML = prodPagerHtml(p, offset);
  const count = $('#prod-count');
  if (count) count.textContent = p.total;
}

async function showProducts() {
  setView('products', '商品中台');
  S.prodOffset = 0;
  const [p, o, c, s] = await Promise.all([
    api(`/api/products?${prodQuery('', '', 0)}`),
    api('/api/oem-projects'),
    api('/api/catalogs'),
    api('/api/products/stats').catch(() => null),
  ]);
  S.products = p.items; S.oem = o.items; S.catalogs = c.items;
  S.productCats = p.categories || []; S.productTotal = p.total_all || p.total || p.items.length;
  S.prodTotal = p.total;
  const st = (s && s.stock) || { skus: 0, units: 0, retail_only: 0, by_currency: [] };
  /* 多币种库存货值：不同币种直接相加是个没有意义的数字。
     缺汇率的币种不并入总额，单独报「N 个未折算」——
     宁可少算一个，也不把 ¥ 和 $ 混加成一个假数字。

     ★ 零售价（cost_basis=retail_imported）也不能当成本计入 ——
     那是店铺卖价，不是采购价，混进去会把库存货值整体抬高，
     而报价时的毛利却是按真成本算的，两边对不上。
     这类 SKU 单独报个数，逼着人把真实成本补上。 */
  const baseCcy = (S.fx && S.fx.base) || 'CNY';
  let value = 0, unpriced = 0;
  for (const cur of (st.by_currency || [])) {
    const raw = Number(cur.value || 0);
    if (!raw) continue;
    const r = fxRate(cur.currency, baseCcy);
    if (r == null) { unpriced += Number(cur.skus || 0); continue; }
    value += raw * r;
  }
  const retailOnly = Number(st.retail_only || 0);
  const valueNote = [
    `按成本价折 ${baseCcy}`,
    unpriced ? `${unpriced} 个 SKU 缺汇率未计` : '',
    retailOnly ? `${retailOnly} 个只有零售价未计` : '',
  ].filter(Boolean).join(' · ');
  const can = ['admin','manager'].includes(S.role);
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>商品中台</h1><p>现货库存 + OEM/ODM 项目 + 店铺授权导入 + 目录册/报价单导入。每个 SKU 后面都能直接开报价。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn" data-action="store-import">授权导入店铺商品</button><button class="btn" data-action="product-new" ${can?'':'disabled'}>新增现货</button><button class="btn" data-action="oem-new" data-kind="oem">新增 OEM</button><button class="btn" data-action="oem-new" data-kind="odm">新增 ODM</button><button class="btn primary" data-action="catalog-import" ${can?'':'disabled'}>导入目录册/报价单</button></div></div>
    <div class="kpis"><div class="kpi"><span>现货 SKU</span><b>${Number(st.skus || 0).toLocaleString()}</b><small>${Number(st.units || 0).toLocaleString()} 件在库</small></div><div class="kpi"><span>库存货值</span><b>${moneyIn(value, baseCcy).replace(/\.\d\d$/, '')}</b><small>${esc(valueNote)}</small></div><div class="kpi"><span>OEM / ODM</span><b>${o.items.length}</b><small>打样/报价/生产</small></div><div class="kpi"><span>导入资料</span><b>${c.items.length}</b><small>目录册 + 报价单</small></div></div>
    <div class="card"><div class="card-head"><h2>现货库存</h2><span class="hint">共 <b id="prod-count">${p.total}</b> 个 SKU 命中${Number(st.skus || 0) > p.total ? ` · 全库 ${Number(st.skus || 0).toLocaleString()} 个现货` : ''}</span></div>
      <div class="ent-toolbar" style="padding:0 14px 10px">
        <input id="prod-q" placeholder="搜 SKU / 品名 / 规格，例如 cat tree、猫砂盆、LB-04829" autocomplete="off">
        <select id="prod-cat"><option value="">全部品类</option>${(S.productCats || []).map(c => `<option value="${esc(c.category)}">${esc(c.category)} (${c.n})</option>`).join('')}</select>
        <button class="btn small" data-action="product-filter-reset">清空</button>
      </div>
      <table class="table product-table"><thead><tr><th></th><th>SKU</th><th>产品</th><th>品类</th><th class="num">MOQ</th><th class="num">MOA</th><th class="num">在库</th><th class="num">成本</th><th>仓库</th><th></th></tr></thead>
      <tbody id="prod-tbody">${prodRowsHtml(p)}</tbody></table>
      <div class="actions" id="prod-pager" style="padding:10px 14px;justify-content:flex-end">${prodPagerHtml(p, 0)}</div></div>
    <div class="card"><div class="card-head"><h2>OEM / ODM 项目</h2><span class="hint">${o.items.length} 个 · OEM=客户品牌我方生产 / ODM=我方设计客户贴牌</span></div><table class="table"><thead><tr><th>项目</th><th>模式</th><th>客户</th><th>阶段</th><th class="num">目标价</th><th class="num">MOQ</th><th>交期</th><th>备注</th></tr></thead><tbody>
      ${o.items.map(x => `<tr><td><b>${esc(x.name)}</b><div class="hint mono">${esc(x.sku||'')}</div></td><td><span class="pill${x.kind === 'odm' ? ' green' : ''}">${esc(String(x.kind || 'oem').toUpperCase())}</span></td><td>${esc(x.company_name||'—')}</td><td>${esc(x.stage)}</td><td class="num">${x.target_price?money(x.target_price):'—'}</td><td class="num">${x.moq||'—'}</td><td>${x.due_date?dateOnly(x.due_date):'—'}</td><td class="hint">${esc(x.notes||'')}</td></tr>`).join('') || '<tr><td colspan="8" class="hint">暂无 OEM / ODM 项目</td></tr>'}
    </tbody></table></div>
    <div class="card"><div class="card-head"><h2>目录册 / 报价单</h2><span class="hint">${c.items.length} 份</span></div><table class="table"><thead><tr><th>名称</th><th>类型</th><th>文件</th><th class="num">行数</th><th>导入时间</th><th></th></tr></thead><tbody>
      ${c.items.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${x.kind==='catalog'?'目录册':'报价单'}</td><td class="hint">${esc(x.filename||'—')}</td><td class="num">${x.row_count}</td><td>${fmtTime(x.imported_at)}</td><td><button class="btn small" data-action="catalog-view" data-id="${x.id}">查看</button></td></tr>`).join('') || '<tr><td colspan="6" class="hint">还没有导入资料</td></tr>'}
    </tbody></table></div>
    <p class="hint" style="margin-top:10px">商品中台数据存储在本地 Postgres；导入文件不留存原文件，只保存解析行。</p></div>`;

  /* 搜索与品类都走服务端：只在本地切行的 hidden 只能搜到「已经拉回来的那一页」，
     727 个 SKU 里搜一个在第 5 页的 SKU 会搜不到，看着像不存在。
     输入框在表格之外，只换 tbody 与翻页条，不失焦。 */
  const qEl = $('#prod-q'), catEl = $('#prod-cat');
  let timer = null;
  const later = (reset) => { clearTimeout(timer); timer = setTimeout(() => { if (reset) S.prodOffset = 0; refreshProductTable().catch(e => toast(e.message, true)); }, 260); };
  if (qEl) qEl.addEventListener('input', () => later(true));
  if (catEl) catEl.addEventListener('change', () => later(true));
}

/* 翻页：只换页码里的数据，筛选条件保持不动。 */
async function gotoProductPage(off) {
  S.prodOffset = Math.max(0, Number(off) || 0);
  await refreshProductTable();
}

function productModal(p = {}) {
  showModal(`<div class="modal-head"><h2>${p.id?'编辑现货':'新增现货'}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="prod-id" value="${p.id||''}"><div class="form-grid">
    <label>SKU<input id="prod-sku" value="${esc(p.sku||'')}" ${p.id?'disabled':''}></label><label>标题<input id="prod-name" value="${esc(p.name||'')}"></label>
    <label>品类<input id="prod-cat" value="${esc(p.category||'')}"></label><label>规格<input id="prod-spec" value="${esc(p.specs||'')}"></label>
    <label class="full">缩略图 URL<input id="prod-image" value="${esc(p.image_url||'')}" placeholder="https://..."></label>
    <label class="full">来源 URL<input id="prod-source" value="${esc(p.source_url||'')}" placeholder="https://supplier.example/product/..."></label>
    <label>材质<input id="prod-mat" value="${esc(p.materials||'')}"></label><label>单位<input id="prod-unit" value="${esc(p.unit||'PCS')}"></label>
    <label>成本<input id="prod-cost" type="number" value="${p.unit_cost||0}"></label><label>币种<input id="prod-cur" value="${esc(p.currency||'USD')}"></label>
    <label>在库<input id="prod-stock" type="number" value="${p.stock_qty||0}"></label><label>占用<input id="prod-reserved" type="number" value="${p.reserved_qty||0}"></label>
    <label>仓库<input id="prod-wh" value="${esc(p.warehouse||'')}"></label><label>MOQ（数量）<input id="prod-moq" type="number" value="${p.moq||1}"></label>
    <label>MOA（最小订单金额）<input id="prod-moa" type="number" value="${p.moa||0}"></label>
    <label>测试要求<input id="prod-testing" value="${esc(p.testing_requirements||'')}" placeholder="EN71 / REACH"></label>
    <label class="full">阶梯价（数量:单价，逗号分隔）<input id="prod-tiers" value="${esc((p.tier_prices||[]).map(t=>`${t.min_qty}:${t.price}`).join(', '))}" placeholder="50:12.00, 100:11.00"></label>
    <label>交期（天）<input id="prod-lead" type="number" value="${p.lead_time_days||30}"></label><label>状态<select id="prod-status"><option ${p.status==='active'?'selected':''}>active</option><option ${p.status==='archived'?'selected':''}>archived</option></select></label>
    <label class="full">备注<textarea id="prod-notes">${esc(p.notes||'')}</textarea></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="product-save">保存</button></div>`);
}
async function saveProduct() {
  try {
    const id = $('#prod-id').value;
    const tiers = $('#prod-tiers').value.split(',').map(x=>x.trim()).filter(Boolean).map(x=>{const [q,p]=x.split(':');return {min_qty:Number(q)||0,price:Number(p)||0};}).filter(x=>x.min_qty && x.price);
    const payload = { sku: $('#prod-sku').value.trim(), name: $('#prod-name').value.trim(), category: $('#prod-cat').value.trim(), specs: $('#prod-spec').value.trim(), materials: $('#prod-mat').value.trim(), unit: $('#prod-unit').value.trim(), unit_cost: Number($('#prod-cost').value||0), currency: $('#prod-cur').value.trim(), stock_qty: Number($('#prod-stock').value||0), reserved_qty: Number($('#prod-reserved').value||0), warehouse: $('#prod-wh').value.trim(), moq: Number($('#prod-moq').value||1), moa: Number($('#prod-moa').value||0), lead_time_days: Number($('#prod-lead').value||30), image_url: $('#prod-image').value.trim(), source_url: $('#prod-source').value.trim(), status: $('#prod-status').value, notes: $('#prod-notes').value.trim(), product_type: 'stock', tier_prices: tiers, testing_requirements: $('#prod-testing').value.trim() };
    if (!payload.sku || !payload.name) return toast('SKU/产品名必填', true);
    if (id) await api(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/products', { method: 'POST', body: JSON.stringify(payload) });
    closeModal(); toast('产品已保存'); await showProducts();
  } catch (e) { toast(e.message, true); }
}
/* 刊登 / 取消刊登：翻转该 SKU 是否进 PetIn.AI 公开商品中心。
   公开池对所有人可见（含未登录访客），但**不泄成本价** —— 后端函数只回白名单列。
   供应商只能翻转自己租户的商品，越权会被后端 404。 */
async function toggleProductPublish(id, visible) {
  try {
    await api(`/api/products/${id}/publish`, { method: 'PUT', body: JSON.stringify({ visible }) });
    toast(visible ? '已刊登到公开商品中心' : '已取消刊登');
    await refreshProductTable();   // 只刷表格，不动搜索框与分页
  } catch (e) { toast(e.message, true); }
}

/* 公开商品中心：供应商同意刊登的、所有人可见的商品池。
   这里读的是匿名接口 /api/public/products（不需要登录也能看的那一份），
   所以连"未登录访客看到什么"都是同一份数据，不会出现两套口径。 */
async function showPublicCatalog() {
  setView('public-catalog', '平台商品中心');
  const d = await api('/api/public/products?limit=500').catch(() => ({ items: [], total: 0 }));
  const items = d.items || [];
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>平台商品中心</h1><p>供应商同意刊登到 PetIn.AI 的商品，所有人可见（含未登录访客）。这里展示的是公开信息，不含采购成本。</p></div>
      <div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn" data-action="go-products">去商品中台</button></div></div>
    <div class="card"><div class="card-head"><h2>公开商品</h2><span class="hint">${items.length} 个已刊登</span></div>
      <table class="table product-table"><thead><tr><th></th><th>SKU</th><th>产品</th><th>品类</th><th class="num">MOQ</th><th>供应商</th><th>刊登时间</th></tr></thead><tbody>
      ${items.map(x => `<tr><td>${x.image_url ? `<img class="product-thumb" src="${esc(x.image_url)}" alt="${esc(x.name)}" loading="lazy" onerror="this.classList.add('broken')">` : '<div class="thumb-fallback">P</div>'}</td>
        <td class="mono">${esc(x.sku)}</td>
        <td class="data-name" data-i18n-skip="external"><b>${esc(x.name)}</b><div class="hint specs">${esc(x.specs || '')}</div></td>
        <td class="data-name" data-i18n-skip="external">${esc(x.category || '—')}</td>
        <td class="num">${Number(x.moq || 0).toLocaleString()}</td>
        <td class="data-name" data-i18n-skip="external">${esc(x.supplier_name || '—')}</td>
        <td class="hint">${x.published_at ? fmtTime(x.published_at) : '—'}</td></tr>`).join('') || '<tr><td colspan="7" class="hint">还没有供应商刊登商品。去「商品中台」把商品刊登到平台，或等供应商授权。</td></tr>'}
      </tbody></table></div>
    <p class="hint" style="margin-top:10px">商品由各供应商在其商品中台里勾选「刊登」后进入这里；取消刊登会立即从本页消失。</p></div>`;
}

/* OEM / ODM 只差一个"设计归属"：
   OEM = 客户给设计/品牌，我方按图生产，模具与图纸归客户；
   ODM = 我方出设计与方案，客户贴自己的牌子。
   业务上这是两条不同的报价逻辑（开发费谁承担、模具归谁），所以必须分开建，不能混成一个"OEM"。 */
function oemModal(kind = 'oem') {
  const isOdm = kind === 'odm';
  showModal(`<div class="modal-head"><h2>新增 ${isOdm ? 'ODM（我方设计 · 客户贴牌）' : 'OEM（客户品牌 · 我方生产）'}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label>项目名<input id="oem-name" placeholder="${isOdm ? '猫爬架 ODM 方案 A' : '猫爬架 OEM'}"></label><label>SKU<input id="oem-sku"></label>
    <label>客户企业 ID<input id="oem-company" placeholder="co-... / PC-..."></label>
    <label>阶段<select id="oem-stage"><option>brief</option><option>design</option><option>sample</option><option>quote</option><option>pab</option><option>production</option></select></label>
    <label>目标价<input id="oem-price" type="number"></label><label>MOQ<input id="oem-moq" type="number"></label>
    <label>交期<input id="oem-due" type="date"></label>
    <label>${isOdm ? '开发费承担' : '模具费承担'}<select id="oem-tooling"><option value="">未定</option><option value="customer">客户承担</option><option value="us">我方承担（摊入单价）</option><option value="shared">分摊</option></select></label>
    <label class="full">备注<input id="oem-notes" placeholder="${isOdm ? '我方提供 3 款外观方案，客户选型后贴牌' : '客户提供图纸与品牌 logo'}"></label>
  </div>
  <p class="hint" style="margin:9px 0 0">${isOdm
    ? 'ODM：设计与方案由我方出，客户只贴自己的品牌。开发费/模具费的归属直接决定单价怎么报。'
    : 'OEM：客户提供设计、图纸、品牌，我方按图生产。模具与图纸归客户，需在合同里写明。'}</p>
  </div>
  <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="oem-save" data-kind="${esc(kind)}">创建 ${esc(kind.toUpperCase())}</button></div>`);
}
async function saveOem(kind = 'oem') {
  try {
    const tooling = $('#oem-tooling')?.value || '';
    const notes = $('#oem-notes').value.trim();
    await api('/api/oem-projects', { method: 'POST', body: JSON.stringify({
      name: $('#oem-name').value.trim(), sku: $('#oem-sku').value.trim(),
      company_id: $('#oem-company').value.trim()||null, stage: $('#oem-stage').value,
      target_price: Number($('#oem-price').value)||null, moq: Number($('#oem-moq').value)||null,
      due_date: $('#oem-due').value||null, kind,
      /* 费用归属没有独立列，落进 notes 的前缀里 —— 不为此再加一张表，
         但必须能查得到，否则报价时会漏掉这笔钱。 */
      notes: (tooling ? `[${kind === 'odm' ? '开发费' : '模具费'}：${{customer:'客户承担',us:'我方承担',shared:'分摊'}[tooling] || tooling}] ` : '') + notes,
    }) });
    closeModal(); toast(`${kind.toUpperCase()} 项目已创建`); await showProducts();
  } catch (e) { toast(e.message, true); }
}
function catalogImportModal() {
  showModal(`<div class="modal-head"><h2>导入目录册 / 报价单</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid"><label>类型<select id="cat-kind"><option value="catalog">目录册</option><option value="price_list">报价单</option></select></label><label>名称<input id="cat-name" placeholder="2027 宠物用品目录"></label><label class="full">文件（xlsx/xls/csv）<input id="cat-file" type="file" accept=".xlsx,.xls,.csv" onchange="parseCatalogFile(this)"></label></div><div id="cat-preview" style="margin-top:10px"></div></div>
  <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="catalog-confirm" disabled>确认导入</button></div>`);
}
async function parseCatalogFile(input) {
  const f = input.files?.[0]; if (!f) return;
  const box = document.getElementById('cat-preview'); box.innerHTML = '解析中…';
  try {
    const data = await new Promise((resolve,reject)=>{ const r=new FileReader(); r.onload=()=>resolve(r.result); r.onerror=reject; r.readAsDataURL(f); });
    S.catalogImport = { filename: f.name, data, kind: document.getElementById('cat-kind').value, name: document.getElementById('cat-name').value || f.name };
    const r = await api('/api/catalogs/parse', { method:'POST', body: JSON.stringify(S.catalogImport) });
    box.innerHTML = `<p class="hint">${r.count} 行 · 映射：${Object.entries(r.mapping||{}).filter(([k,v])=>v>=0).map(([k])=>k).join(', ')}${r.warnings?.length?' · '+esc(r.warnings.join('; ')):''}</p><table class="table"><thead><tr><th>SKU</th><th>产品</th><th>规格</th><th>价格</th></tr></thead><tbody>${r.rows.slice(0,8).map(x=>`<tr><td class="mono">${esc(x.sku)}</td><td class="data-name" data-i18n-skip="external">${esc(x.name)}</td><td class="data-name" data-i18n-skip="external">${esc(x.spec)}</td><td>${x.price??'—'}</td></tr>`).join('')}</tbody></table>`;
    document.querySelector('button[data-action="catalog-confirm"]').disabled = false;
  } catch(e) { box.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
}
async function confirmCatalogImport() {
  try {
    if (!S.catalogImport) return;
    await api('/api/catalogs/import', { method:'POST', body: JSON.stringify(S.catalogImport) });
    closeModal(); toast('导入完成'); await showProducts();
  } catch(e) { toast(e.message, true); }
}
async function openCatalog(id) {
  const r = await api(`/api/catalogs/${id}/items`);
  showModal(`<div class="modal-head"><h2>导入明细</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><table class="table"><thead><tr><th>SKU</th><th>产品</th><th>规格</th><th>价格</th><th>MOQ</th></tr></thead><tbody>${r.items.map(x=>`<tr><td class="mono">${esc(x.sku)}</td><td class="data-name" data-i18n-skip="external">${esc(x.name)}</td><td class="data-name" data-i18n-skip="external">${esc(x.spec)}</td><td>${x.price??'—'}</td><td>${x.moq??'—'}</td></tr>`).join('')}</tbody></table></div><div class="modal-foot"><button class="btn" data-action="close-modal">关闭</button></div>`);
}

async function showCompliance() {
  setView('compliance', '合规台账');
  const [ov, pd, rp, au, rm] = await Promise.all([
    api('/api/compliance/overview'), api('/api/compliance/products'),
    api('/api/compliance/reports'), api('/api/compliance/audits'), api('/api/compliance/reminders')
  ]);
  S.compliance = { overview: ov, products: pd.items, reports: rp.items, audits: au.items, reminders: rm.items };
  const can = ['admin','manager'].includes(S.role);
  const b = ov.buckets;
  const alert = (b.expired + b.d7 + b.d30 + b.d90) > 0;
  const alertText = [b.expired ? `${b.expired} 个已过期` : '', b.d7 ? `${b.d7} 个 7 天内到期` : '', b.d30 ? `${b.d30} 个 30 天内到期` : '', b.d90 ? `${b.d90} 个 90 天内到期` : ''].filter(Boolean).join(' · ');
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>合规台账</h1><p>产品 / 测试要求 / 测试报告 / 验厂四本账，按有效期和证据状态管理。</p></div>
      <div class="actions"><button class="btn" data-action="refresh">刷新</button><button class="btn" data-action="compliance-reminders-run" ${can?'':'disabled'}>发送今日提醒</button><button class="btn" data-action="compliance-product-new" ${can?'':'disabled'}>新增产品</button><button class="btn" data-action="compliance-requirement-new" ${can?'':'disabled'}>新增要求</button><button class="btn" data-action="compliance-report-new" ${can?'':'disabled'}>新增测试报告</button><button class="btn" data-action="compliance-import" ${can?'':'disabled'}>导入报告</button><button class="btn primary" data-action="compliance-audit-new" ${can?'':'disabled'}>新增验厂</button></div>
    </div>
    ${alert ? `<div class="compliance-alert"><b>到期提醒</b><span>${alertText}</span><span class="hint">建议 90/30/7 天三级提醒</span></div>` : ''}
    <div class="card"><div class="card-head"><h2>每日提醒</h2><span class="hint">每日 09:00 检查；Mac 通知</span></div>
      <table class="table"><thead><tr><th>日期</th><th>对象</th><th>到期</th><th>状态</th></tr></thead><tbody>
      ${(rm.items||[]).slice(0,5).map(x=>`<tr><td>${dateOnly(x.run_date)}</td><td class="data-name" data-i18n-skip="external">${esc(x.item_name||x.ref)}</td><td>${complianceBadge(x.days_left)}</td><td>${esc(x.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="hint">今天还没有提醒记录</td></tr>'}
      </tbody></table></div>
    <div class="kpis">
      <div class="kpi"><span>产品</span><b>${ov.products}</b><small>SKU 级</small></div>
      <div class="kpi"><span>测试要求</span><b>${ov.requirements}</b><small>按市场/客户</small></div>
      <div class="kpi"><span>测试报告</span><b>${ov.reports}</b><small>含过期/待补</small></div>
      <div class="kpi"><span>验厂</span><b>${ov.audits}</b><small>BSCI/Sedex/质量/反恐</small></div>
    </div>
    <div class="card"><div class="card-head"><h2>到期预警</h2><span class="hint">${ov.expiring.length} 条 · 90 天内/已过期</span></div>
      <table class="table"><thead><tr><th>类型</th><th>编号</th><th>对象</th><th>标准</th><th>到期日</th><th>状态</th></tr></thead><tbody>
      ${ov.expiring.map(x => `<tr><td>${x.kind === 'test_report' ? '测试报告' : '验厂'}</td><td class="mono">${esc(x.ref)}</td><td class="data-name" data-i18n-skip="external">${esc(x.item_name || '—')}</td><td>${esc(x.standard || '—')}</td><td>${x.expiry_date ? dateOnly(x.expiry_date) : '—'}</td><td>${complianceBadge(x.days_left)}</td></tr>`).join('') || '<tr><td colspan="6" class="hint">暂无到期项</td></tr>'}
      </tbody></table>
    </div>
    <div class="card"><div class="card-head"><h2>产品与要求</h2><span class="hint">${pd.items.length} 个产品</span></div>
      <table class="table"><thead><tr><th>SKU</th><th>产品</th><th>品类</th><th>市场</th><th>要求</th><th>报告</th><th>最近到期</th><th></th></tr></thead><tbody>
      ${pd.items.map(p => `<tr class="clickable" data-action="compliance-product-detail" data-id="${p.id}"><td class="mono">${esc(p.sku)}</td><td><b class="data-name" data-i18n-skip="external">${esc(p.name)}</b><div class="hint">${esc(p.materials || '')}</div></td><td>${esc(p.category)}</td><td>${(p.markets || []).map(esc).join(', ') || '—'}</td><td>${p.requirement_count}</td><td>${p.report_count}</td><td>${p.next_expiry ? dateOnly(p.next_expiry) : '—'}</td><td><button class="btn small" data-action="delete-compliance" data-kind="products" data-id="${p.id}">删除</button></td></tr>`).join('') || '<tr><td colspan="7" class="hint">暂无产品</td></tr>'}
      </tbody></table>
    </div>
    <div class="grid" style="margin-top:10px">
      <div class="col"><div class="card"><div class="card-head"><h2>测试报告</h2><span class="hint">${rp.items.length} 份</span></div>
        <table class="table"><thead><tr><th>报告号</th><th>产品</th><th>实验室</th><th>到期</th><th></th></tr></thead><tbody>
        ${rp.items.map(x => `<tr><td class="mono">${esc(x.report_no)}</td><td class="data-name" data-i18n-skip="external">${esc(x.product_name || x.sku || '—')}</td><td>${esc(x.lab || '—')}</td><td>${x.expiry_date ? dateOnly(x.expiry_date) : '—'}</td><td><button class="btn small" data-action="delete-compliance" data-kind="reports" data-id="${x.id}">删除</button></td></tr>`).join('') || '<tr><td colspan="4" class="hint">暂无报告</td></tr>'}
        </tbody></table></div></div>
      <div class="col"><div class="card"><div class="card-head"><h2>验厂报告</h2><span class="hint">${au.items.length} 份</span></div>
        <table class="table"><thead><tr><th>报告号</th><th>工厂</th><th>类型</th><th>到期</th><th></th></tr></thead><tbody>
        ${au.items.map(x => `<tr><td class="mono">${esc(x.report_no)}</td><td class="data-name" data-i18n-skip="external">${esc(x.factory_name)}</td><td>${esc(x.audit_type)}</td><td>${x.expiry_date ? dateOnly(x.expiry_date) : '—'}</td><td><button class="btn small" data-action="delete-compliance" data-kind="audits" data-id="${x.id}">删除</button></td></tr>`).join('') || '<tr><td colspan="4" class="hint">暂无验厂</td></tr>'}
        </tbody></table></div></div>
    </div>
    <p class="hint" style="margin-top:10px">新增/修改需要 Admin 或 Manager；Sales 只读。当前为沙箱数据。</p>
  </div>`;
}

function openComplianceProduct() {
  showModal(`<div class="modal-head"><h2>新增产品</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label>SKU<input id="cp-sku" placeholder="HARNESS-001"></label>
    <label>产品名<input id="cp-name" placeholder="品名，如：反光尼龙胸背"></label>
    <label>品类<input id="cp-cat" placeholder="harness"></label>
    <label>公司 ID（可选）<input id="cp-company" placeholder="PC-..."></label>
    <label class="full">材质<input id="cp-mat" placeholder="尼龙织带/金属扣/反光条"></label>
    <label class="full">市场（逗号分隔）<input id="cp-mk" placeholder="EU,US"></label>
    <label><input type="checkbox" id="cp-elec"> 含电子/电池</label>
    <label class="full">备注<textarea id="cp-notes"></textarea></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="submit-compliance-product">保存</button></div>`);
}
async function submitComplianceProduct() {
  try {
    await api('/api/compliance/products', { method: 'POST', body: JSON.stringify({
      sku: $('#cp-sku').value.trim(), name: $('#cp-name').value.trim(), category: $('#cp-cat').value.trim(),
      company_id: $('#cp-company').value.trim() || null, materials: $('#cp-mat').value.trim(),
      markets: $('#cp-mk').value.split(',').map(x => x.trim()).filter(Boolean), has_electronics: $('#cp-elec').checked,
      notes: $('#cp-notes').value.trim()
    })});
    closeModal(); toast('产品已新增'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}

function openComplianceRequirement() {
  const opts = (S.compliance?.products || []).map(p => `<option class="data-name" data-i18n-skip="external" value="${p.id}">${esc(p.sku)} · ${esc(p.name)}</option>`).join('');
  showModal(`<div class="modal-head"><h2>新增测试要求</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label>产品<select id="ct-product">${opts}</select></label>
    <label>市场<input id="ct-market" placeholder="EU / US / UK"></label>
    <label>客户<input id="ct-customer" placeholder="客户名/渠道"></label>
    <label>标准<input id="ct-std" placeholder="EN71 + REACH"></label>
    <label>测试项目<input id="ct-items" placeholder="EN71-1/2/3, PAHs..."></label>
    <label>实验室<input id="ct-lab" placeholder="SGS/BV/TUV"></label>
    <label>状态<select id="ct-status"><option value="required">required</option><option value="missing">missing</option><option value="available">available</option><option value="expired">expired</option></select></label>
    <label>样品数量<input id="ct-qty" placeholder="3 pcs"></label>
    <label class="full">备注<textarea id="ct-notes"></textarea></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="submit-compliance-requirement">保存</button></div>`);
}
async function submitComplianceRequirement() {
  try {
    await api('/api/compliance/requirements', { method: 'POST', body: JSON.stringify({
      product_id: Number($('#ct-product').value), market: $('#ct-market').value.trim(), customer: $('#ct-customer').value.trim(),
      standard: $('#ct-std').value.trim(), test_items: $('#ct-items').value.trim(), lab: $('#ct-lab').value.trim(),
      status: $('#ct-status').value, sample_qty: $('#ct-qty').value.trim(), notes: $('#ct-notes').value.trim()
    })});
    closeModal(); toast('测试要求已新增'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}

function openComplianceReport() {
  const opts = (S.compliance?.products || []).map(p => `<option class="data-name" data-i18n-skip="external" value="${p.id}">${esc(p.sku)} · ${esc(p.name)}</option>`).join('');
  showModal(`<div class="modal-head"><h2>新增测试报告</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label>产品<select id="cr-product">${opts}</select></label>
    <label>报告号<input id="cr-no" placeholder="SGS-2026-..."></label>
    <label>实验室<input id="cr-lab" placeholder="SGS"></label>
    <label>标准<input id="cr-std" placeholder="EN71 + REACH"></label>
    <label>签发日<input id="cr-issue" type="date"></label>
    <label>到期日<input id="cr-expiry" type="date"></label>
    <label>覆盖型号<input id="cr-models" placeholder="HARNESS-001"></label>
    <label>覆盖颜色<input id="cr-colors" placeholder="black/blue"></label>
    <label class="full">备注<textarea id="cr-notes"></textarea></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="submit-compliance-report">保存</button></div>`);
}
async function submitComplianceReport() {
  try {
    await api('/api/compliance/reports', { method: 'POST', body: JSON.stringify({
      product_id: Number($('#cr-product').value), report_no: $('#cr-no').value.trim(), lab: $('#cr-lab').value.trim(),
      standard: $('#cr-std').value.trim(), issue_date: $('#cr-issue').value || null, expiry_date: $('#cr-expiry').value || null,
      models_covered: $('#cr-models').value.trim(), colors_covered: $('#cr-colors').value.trim(), notes: $('#cr-notes').value.trim()
    })});
    closeModal(); toast('测试报告已新增'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}

function openComplianceAudit() {
  showModal(`<div class="modal-head"><h2>新增验厂</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><div class="form-grid">
    <label>工厂名<input id="ca-factory" placeholder="合作工厂 A"></label>
    <label>类型<input id="ca-type" placeholder="BSCI / Sedex / 质量 / 反恐"></label>
    <label>标准<input id="ca-std" placeholder="BSCI 2.0"></label>
    <label>审核机构<input id="ca-body" placeholder="SGS"></label>
    <label>等级<input id="ca-grade" placeholder="C / Orange / Pass"></label>
    <label>报告号<input id="ca-no" placeholder="BSCI-2026-..."></label>
    <label>签发日<input id="ca-issue" type="date"></label>
    <label>到期日<input id="ca-expiry" type="date"></label>
    <label class="full">CAP/备注<textarea id="ca-notes"></textarea></label>
  </div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="submit-compliance-audit">保存</button></div>`);
}
async function submitComplianceAudit() {
  try {
    await api('/api/compliance/audits', { method: 'POST', body: JSON.stringify({
      factory_name: $('#ca-factory').value.trim(), audit_type: $('#ca-type').value.trim(), standard: $('#ca-std').value.trim(),
      audit_body: $('#ca-body').value.trim(), grade: $('#ca-grade').value.trim(), report_no: $('#ca-no').value.trim(),
      issue_date: $('#ca-issue').value || null, expiry_date: $('#ca-expiry').value || null, notes: $('#ca-notes').value.trim()
    })});
    closeModal(); toast('验厂报告已新增'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}

async function runReminders() {
  try {
    const r = await api('/api/compliance/reminders/run', { method: 'POST', body: JSON.stringify({ notify: true }) });
    toast(`提醒：${r.message}`);
    await showCompliance();
  } catch (e) { toast(e.message, true); }
}

async function openComplianceProductDetail(id) {
  try {
    const d = await api(`/api/compliance/products/${id}`);
    const p = d.product;
    showModal(`<div class="modal-head"><h2 class="data-name" data-i18n-skip="external">${esc(p.sku)} · ${esc(p.name)}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body"><p class="hint">${esc(p.category)} · ${(p.markets||[]).map(esc).join(', ')} · ${p.has_electronics?'含电子/电池':'不含电子'}</p>
      <h2 style="font-size:11px;margin:10px 0 5px">测试要求</h2>
      <table class="table"><thead><tr><th>市场</th><th>标准</th><th>状态</th><th>实验室</th></tr></thead><tbody>${d.requirements.map(x=>`<tr><td>${esc(x.market)}</td><td>${esc(x.standard)}</td><td>${esc(x.status)}</td><td>${esc(x.lab||'—')}</td></tr>`).join('') || '<tr><td colspan="4" class="hint">暂无要求</td></tr>'}</tbody></table>
      <h2 style="font-size:11px;margin:12px 0 5px">测试报告</h2>
      <table class="table"><thead><tr><th>报告号</th><th>到期</th><th>结果</th></tr></thead><tbody>${d.reports.map(x=>`<tr><td class="mono">${esc(x.report_no)}</td><td>${x.expiry_date?dateOnly(x.expiry_date):'—'}</td><td>${esc(x.result)}</td></tr>`).join('') || '<tr><td colspan="3" class="hint">暂无报告</td></tr>'}</tbody></table>
    </div><div class="modal-foot"><button class="btn" data-action="close-modal">关闭</button></div>`);
  } catch (e) { toast(e.message, true); }
}

async function deleteCompliance(kind, id) {
  if (!confirm('确认删除这条台账记录？')) return;
  try { await api(`/api/compliance/${kind}/${id}`, { method: 'DELETE' }); toast('已删除'); await showCompliance(); }
  catch (e) { toast(e.message, true); }
}

function openComplianceImport() {
  showModal(`<div class="modal-head"><h2>导入测试/验厂报告</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><p class="hint">支持 PDF / DOCX / TXT，最大 10MB。先抽取，再人工确认入库。</p>
    <input id="ci-file" type="file" accept=".pdf,.docx,.doc,.txt,.md" onchange="previewComplianceFile(this)">
    <div id="ci-preview" style="margin-top:10px"></div>
  </div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button></div>`);
}
async function previewComplianceFile(input) {
  const f = input.files?.[0]; if (!f) return;
  const box = document.getElementById('ci-preview'); box.innerHTML = '解析中…';
  try {
    const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f); });
    const r = await api('/api/compliance/extract', { method: 'POST', body: JSON.stringify({ filename: f.name, data }) });
    S.extract = r;
    const fld = r.fields;
    const productOpts = (S.compliance?.products || []).map(p => `<option class="data-name" data-i18n-skip="external" value="${p.id}">${esc(p.sku)} · ${esc(p.name)}</option>`).join('');
    box.innerHTML = `<div class="pb-case"><div class="pb-case-head"><span class="pill ${r.kind==='factory_audit'?'':'green'}">${r.kind==='factory_audit'?'验厂报告':'测试报告'}</span><span>置信度 ${(r.confidence*100).toFixed(0)}%${r.ocr?' · OCR':''} · ${esc(r.filename)}</span></div>
      <div class="form-grid">
        ${r.kind==='factory_audit' ? `<label>工厂名<input id="ci-factory" placeholder="工厂名"></label>` : `<label>产品<select id="ci-product">${productOpts}</select></label>`}
        <label>报告号<input id="ci-no" value="${esc(fld.report_no || '')}"></label>
        <label>标准<input id="ci-std" value="${esc(fld.standard || '')}"></label>
        <label>签发日<input id="ci-issue" type="date" value="${esc(fld.issue_date || '')}"></label>
        <label>到期日<input id="ci-expiry" type="date" value="${esc(fld.expiry_date || '')}"></label>
        <label>型号<input id="ci-models" value="${esc(fld.models_covered || '')}"></label>
        <label>颜色<input id="ci-colors" value="${esc(fld.colors_covered || '')}"></label>
        <label class="full">不符合项<textarea id="ci-nc">${esc((fld.nonconformities || []).join('\\n'))}</textarea></label>
      </div>
      <div class="actions" style="margin-top:8px"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="${r.kind==='factory_audit'?'save-extract-audit':'save-extract-report'}">确认入库</button></div>
      <details style="margin-top:6px"><summary class="hint">查看原文片段</summary><pre class="hint" style="white-space:pre-wrap;font-size:8px">${esc(r.excerpt)}</pre></details>
    </div>`;
  } catch (e) { box.innerHTML = `<div class="hint" style="color:var(--red)">${esc(e.message)}</div>`; }
}
async function saveExtractReport() {
  try {
    await api('/api/compliance/reports', { method: 'POST', body: JSON.stringify({
      product_id: Number($('#ci-product').value), report_no: $('#ci-no').value.trim(), standard: $('#ci-std').value.trim(),
      issue_date: $('#ci-issue').value || null, expiry_date: $('#ci-expiry').value || null,
      models_covered: $('#ci-models').value.trim(), colors_covered: $('#ci-colors').value.trim(), notes: $('#ci-nc').value.trim()
    })});
    closeModal(); toast('报告已入台账'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}
async function saveExtractAudit() {
  try {
    await api('/api/compliance/audits', { method: 'POST', body: JSON.stringify({
      factory_name: $('#ci-factory').value.trim(), audit_type: '验厂', standard: $('#ci-std').value.trim(),
      report_no: $('#ci-no').value.trim(), issue_date: $('#ci-issue').value || null, expiry_date: $('#ci-expiry').value || null,
      notes: $('#ci-nc').value.trim()
    })});
    closeModal(); toast('验厂报告已入台账'); await showCompliance();
  } catch (e) { toast(e.message, true); }
}

async function showPlaybook() {
  setView('playbook', '外贸手册');
  if (!S.playbookItems.length) {
    const d = await api('/api/playbook');
    S.playbookItems = d.items; S.playbookCats = d.categories; S.playbookSource = d.source; S.playbookDisclaimer = d.disclaimer;
  }
  const cats = S.playbookCats;
  const catName = id => cats.find(c => c.id === id)?.name || id;
  const q = S.playbookQ.toLowerCase();
  const list = S.playbookItems.filter(x => (!S.playbookCat || x.category === S.playbookCat) && (!q || (x.name + x.purpose + x.trigger).toLowerCase().includes(q)));
  const tabs = [{ id: '', name: '全部' }, ...cats].map(c => `<button class="tab ${S.playbookCat===c.id?'active':''}" data-action="playbook-filter" data-cat="${c.id}">${c.name}</button>`).join('');
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>外贸手册</h1><p>把 ${S.playbookItems.length} 个真实外贸动作做成可执行 skill：询盘、背调、样品、报价、测试认证、验厂、订单、单证、风控、索赔、谈判。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="ent-toolbar"><input id="pb-q" placeholder="搜：验厂 / 测试 / 报价 / 索赔 / 展会…" value="${esc(S.playbookQ)}"><button class="btn primary" data-action="playbook-search">搜索</button></div>
    <div class="tabs" style="flex-wrap:wrap">${tabs}</div>
    <div class="pb-grid">${list.map(x => `<article class="pb-card" data-action="open-playbook" data-id="${esc(x.id)}">
      <span class="cat">${esc(catName(x.category))}</span><b>${esc(x.name)}</b><p>${esc(x.purpose)}</p>
      <div class="meta"><span>${x.step_count} 步</span><span>${x.red_flag_count} 条红线</span><span>${esc(x.trigger).slice(0, 26)}</span></div>
    </article>`).join('') || '<div class="empty" style="grid-column:1/-1"><b>没有匹配</b>换个关键词或分类。</div>'}</div>
    <p class="hint" style="margin-top:10px">来源：外贸业务岗位操作手册（匿名化整理）。具体参数以公司现行制度和客户合同为准。</p>
  </div>`;
}

async function openPlaybook(id, caseType, caseId) {
  setView('playbook', '外贸手册');
  const d = await api(`/api/playbook/${encodeURIComponent(id)}`);
  S.playbookDetail = d;
  S.playbookCase = null;
  let run = null, ctx = null;
  if (caseType && caseId) {
    ctx = await api(`/api/cases/${caseType}/${encodeURIComponent(caseId)}`);
    S.playbookCase = ctx;
    run = await api(`/api/playbook/${encodeURIComponent(id)}/run`, { method: 'POST', body: JSON.stringify({ context: ctx.values }) });
  }
  const cat = S.playbookCats.find(c => c.id === d.category)?.name || d.category;
  const steps = d.steps.map((st, i) => `<div class="pb-step"><div class="pb-num">${i + 1}</div><div style="flex:1"><b>${esc(st.title)}</b><ul>${st.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>${st.output ? `<div class="out">输出：${esc(st.output)}${st.sla ? ` · SLA：${esc(st.sla)}` : ''}</div>` : ''}</div></div>`).join('');
  const tables = (d.tables || []).map(t => `<div class="pb-section"><h2>${esc(t.title)}</h2><table class="table"><thead><tr>${t.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('');
  const templates = (d.templates || []).map((t, i) => `<div class="pb-tpl" style="margin-bottom:7px"><div class="pb-tpl-head"><b>${esc(t.name)}</b><button class="btn small" data-action="copy-template" data-index="${i}">复制</button></div>${esc(t.body)}</div>`).join('');
  $('#view').innerHTML = `<div class="page pb-detail">
    <button class="back" data-action="back-playbook">← 返回外贸手册</button>
    <div class="page-head"><div><span class="cat" style="font-size:9px;background:var(--brand-soft);color:var(--brand);padding:3px 7px;border-radius:4px">${esc(cat)}</span><h1 style="margin-top:7px">${esc(d.name)}</h1><p>${esc(d.purpose)}</p><p class="hint" style="margin-top:4px">触发：${esc(d.trigger)}</p></div><div class="actions"><button class="btn primary" data-action="copy-playbook">复制执行清单</button></div></div>
    ${run ? `<div class="pb-section pb-case"><h2>Case Context · ${esc(ctx.title)}</h2><div class="pb-case-head"><span class="pill ${run.status==='ready'?'green':''}">${run.status==='ready'?'信息齐备':'待补齐'}</span><span>${esc(run.next_action)}</span></div><div class="pb-case-inputs">${run.inputs.map(x => `<div><span>${esc(x.label)}</span><b>${x.value === null || x.value === '' ? '缺失' : esc(String(x.value))}</b></div>`).join('')}</div>${run.missing_inputs.length ? `<div class="pb-missing">缺：${run.missing_inputs.map(esc).join('、')}</div>` : ''}${run.requires_approval ? '<div class="hint">此 skill 的输出涉及价格/条款/单证，需人工审批后对外。</div>' : ''}</div>` : ''}
    ${d.id === 'docs-expert' ? docExportHtml() : ''}
    ${d.id === 'email-dev' ? emailGenHtml() : ''}
    ${d.calculator === 'quote-margin' ? quoteCalcHtml() : ''}
    ${d.calculator === 'container-loading' ? containerCalcHtml() : ''}
    <div class="pb-section"><h2>需要的输入</h2><div class="pb-inputs">${d.inputs.map(x => `<span>${esc(x)}</span>`).join('')}</div></div>
    <div class="pb-section"><h2>执行步骤</h2>${steps}</div>
    ${tables}
    <div class="pb-section pb-flags"><h2>红线 / 必须停下来确认</h2>${d.red_flags.map(x => `<div>· ${esc(x)}</div>`).join('')}</div>
    <div class="pb-section"><h2>最终输出</h2><div class="pb-inputs">${d.outputs.map(x => `<span>${esc(x)}</span>`).join('')}</div></div>
    ${templates ? `<div class="pb-section"><h2>模板</h2>${templates}</div>` : ''}
    <p class="hint" style="margin-top:12px">Agent 行为：先收集输入；缺信息先问，不编造；发现红线立即提示；输出交付物并标注人工确认点。</p>
  </div>`;
}

async function showOrders() {
  setView('orders', '订单');
  const d = await api('/api/orders');
  $('#view').innerHTML = `<div class="page"><div class="page-head"><div><h1>订单</h1><p>报价批准后的履约视图：生产进度、ETD、单证、验货、装柜。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="card"><div class="card-head"><h2>全部订单</h2><span class="hint">${d.items.length} 条</span></div>
    <table class="table"><thead><tr><th>订单号</th><th>客户</th><th>PO</th><th>状态</th><th class="num">金额</th><th class="num">进度</th><th>ETD</th></tr></thead><tbody>
    ${d.items.map(o => `<tr class="clickable" data-action="open-order" data-id="${esc(o.id)}"><td class="mono">${esc(o.id)}</td><td><b>${esc(o.company_name)}</b> <span class="hint">${esc(o.country_code)}</span></td><td class="mono">${esc(o.po_no)}</td><td>${statusPill(o.status)}</td><td class="num">${moneyIn(o.amount, o.currency)}</td><td class="num">${o.progress}%</td><td>${dateOnly(o.etd)}</td></tr>`).join('') || '<tr><td colspan="7" class="hint">暂无订单</td></tr>'}
    </tbody></table></div></div>`;
}

/* ── 单据链 + 验货 / 出货 QC（P2） ──────────────────────────────────────
 * 订单是履约的中心：报价怎么定的、样品是哪一版、发给哪家工厂、走的哪趟船、
 * 验货过没过 —— 以前散在五个页面，问一句要翻五次。这里串成一条链。
 *
 * 验货这一格真正值钱的不是"验过"，而是它拦得住"判了不通过还发走"：
 * 判 fail 且没让步接收，这单就离不了港（闸门在服务端，这里只负责说清原因和出路）。
 */
const INSP_RESULT_CN = { pending: '待验', pass: '通过', conditional: '有条件通过', fail: '不通过' };
const INSP_RESULT_TONE = { pending: '', pass: 'green', conditional: 'amber', fail: 'red' };
const INSP_KIND_CN = { initial: '初期', mid: '中期', final: '尾期（出货前）', loading: '监装' };

function inspPill(result) {
  const k = String(result || 'pending');
  return `<span class="pill ${INSP_RESULT_TONE[k] || ''}">${esc(INSP_RESULT_CN[k] || k)}</span>`;
}

/* 缺陷三档必须分开显示：致命 0 是"可以过"的前提，主要/次要才是返工量的依据。
   合成一个"不合格 7 件"会让人以为都长一样。 */
function inspDefects(x) {
  const d = [];
  if (Number(x.critical_defects)) d.push(`致命 ${x.critical_defects}`);
  if (Number(x.major_defects)) d.push(`主要 ${x.major_defects}`);
  if (Number(x.minor_defects)) d.push(`次要 ${x.minor_defects}`);
  if (!d.length) return '<span class="hint">无缺陷</span>';
  return d.join(' · ') + (x.defect_rate != null ? `<span class="hint"> · ${x.defect_rate}%</span>` : '');
}

/* 订单时间线：把散在八个模块里的节点按"真实发生时间"排开，回答唯一那个问题——这单到哪了。
   和链路卡分工：链路卡说"缺没缺这一环"，时间线说"什么时候、谁、走到哪一步"。
   没日期的节点一律显示 "—"，不当成 0 也不猜 —— 后端本来就不给假日期。 */
function timelineCard(tl) {
  if (!tl || !Array.isArray(tl.nodes)) return '';
  const n = tl.nodes;
  if (!n.length) return '';
  const c = tl.counts || {};
  const next = tl.next;
  const row = x => `<li class="tl-row ${x.status === 'blocked' ? 'bad' : x.status === 'pending' ? 'todo' : ''}">
      <span class="tl-dot"></span>
      <span class="tl-date mono">${esc(x.at || '—')}</span>
      <span class="tl-body"><span class="tl-label">${esc(x.label)}</span>
        <span class="tl-tag">${esc(x.group)}</span>
        ${x.note ? `<span class="tl-note">${esc(x.note)}</span>` : ''}</span>
    </li>`;
  return `<div class="card"><div class="card-head"><h2>订单时间线</h2>
      <span class="hint">${n.length} 个节点 · 已完成 ${c.done || 0} · 待办 ${c.pending || 0}${c.blocked ? ` · <b style="color:#b4453c">卡住 ${c.blocked}</b>` : ''}</span></div>
    ${next ? `<div class="tl-next ${next.status === 'blocked' ? 'bad' : ''}">下一步：<b>${esc(next.label)}</b>${next.at ? `（${esc(next.at)}）` : ''}${next.note ? ` <span class="hint">${esc(next.note)}</span>` : ''}</div>` : ''}
    <ul class="tl">${n.map(row).join('')}</ul>
  </div>`;
}

/* 链路：六格横向铺开，每一格给"现在是什么"而不是"做过没"。
   空格子也画出来 —— 缺哪一环才看得见（没验货比"验了没通过"更常见也更要命）。 */
function traceCard(d) {
  const o = d.order || {};
  const samples = d.samples || [];
  const ships = d.shipments || [];
  const insps = d.inspections || [];
  const prod = (d.production || [])[0] || null;
  const lastInsp = insps[0] || null;

  const sampleTxt = samples.length
    ? samples.map(s => `V${Number(s.version || 1)}`).join('/') + ` <span class="hint">${esc(INSP_KIND_CN[samples[samples.length - 1].kind] || samples[samples.length - 1].kind || '')}</span>`
    : '<span class="hint">没有寄样</span>';
  const shipTxt = ships.length
    ? ships.map(s => `<a href="#" data-action="ship-open" data-id="${esc(s.id)}" class="mono">${esc(s.shipment_no || s.id)}</a> <span class="hint">${esc(s.status)}</span>`).join('<br>')
    : '<span class="hint">还没安排船务</span>';
  const inspTxt = lastInsp
    ? `${inspPill(lastInsp.result)} <span class="hint">${esc(INSP_KIND_CN[lastInsp.kind] || lastInsp.kind)} · ${esc(lastInsp.inspected_at || lastInsp.scheduled_at || '')}</span>`
    : '<span class="hint">没验货</span>';
  const prodTxt = prod
    ? `#${prod.id} <span class="hint">${esc(prod.production_status || '')}</span>`
    : '<span class="hint">没下生产单</span>';

  const cell = (k, label, html, tone = '') => `<div class="trace-cell ${tone}"><div class="trace-k">${label}</div><div class="trace-v">${html}</div></div>`;
  return `<div class="card"><div class="card-head"><h2>单据链</h2><span class="hint">报价 → 样品 → 订单 → 生产单 → 船务 → 验货</span></div>
    <div class="trace">
      ${cell('quote', '报价', `<span class="mono">${esc(o.quote_id || '—')}</span>`, o.quote_id ? 'on' : 'off')}
      ${cell('sample', '样品', sampleTxt, samples.length ? 'on' : 'off')}
      ${cell('order', '订单', `<span class="mono">${esc(o.id || '')}</span>`, 'on')}
      ${cell('production', '生产单', prodTxt, prod ? 'on' : 'off')}
      ${cell('shipment', '船务', shipTxt, ships.length ? 'on' : 'off')}
      ${cell('inspection', '验货', inspTxt, lastInsp ? (lastInsp.blocking ? 'bad' : 'on') : 'off')}
    </div></div>`;
}

/* 验货卡：结论在最上面（一句人能读懂的话），下面是每一次的记录。
   判 fail 且未让步时，卡片顶部直接写清两条出路 —— 不给 force 按钮，
   因为"绕过闸门"不是一条正路，返工复验和客户让步才是。 */
function qcCard(qc, inspections, orderId) {
  const items = inspections || [];
  const q = qc || {};
  const latest = q.latest || null;
  const banner = q.blocking
    ? `<div class="pipe-gate-note blocked"><b>验货不通过 · 不能离港。</b>${esc(q.note || '')}
        <div style="margin-top:6px">两条正路：① 整改后复验通过；② 记一笔客户书面让步接收（要写清谁同意、哪天）。</div></div>`
    : !q.has
      ? `<div class="pipe-gate-note"><b>还没有验货记录。</b>小单可以客户不验，但凡是要验的单子，这一格空着就等于"没人看过货"。</div>`
      : `<div class="pipe-gate-note ready"><b>${esc(q.note || '')}</b>${latest && latest.concession ? ` · 客户已让步接收（${esc(latest.concession_by || '')} ${esc(latest.concession_at || '')}）` : ''}</div>`;

  return `<div class="card"><div class="card-head"><h2>验货 / 出货 QC</h2>
      <div class="actions"><button class="btn small primary" data-action="insp-new" data-order="${esc(orderId)}">+ 登记验货</button></div></div>
    <div style="padding:0 14px 12px">${banner}
      ${items.length ? `<table class="table"><thead><tr><th>类型</th><th>验货日</th><th>验货人 / 机构</th><th>AQL / 抽样</th><th>缺陷</th><th>结论</th><th>报告号</th><th></th></tr></thead><tbody>
        ${items.map(x => `<tr>
          <td>${esc(INSP_KIND_CN[x.kind] || x.kind)}</td>
          <td>${x.inspected_at ? esc(x.inspected_at) : `<span class="hint">约定 ${esc(x.scheduled_at || '—')}</span>`}</td>
          <td>${esc(x.inspector || '—')}${x.agency ? `<div class="hint">${esc(x.agency)}</div>` : ''}</td>
          <td class="mono">${esc(x.aql || '—')}${x.sample_size != null ? `<div class="hint">抽 ${x.sample_size}</div>` : ''}</td>
          <td>${inspDefects(x)}</td>
          <td>${inspPill(x.result)}${x.concession ? '<div class="hint">已让步</div>' : ''}</td>
          <td class="mono">${esc(x.report_no || '—')}</td>
          <td style="white-space:nowrap">
            <button class="btn small" data-action="insp-pdf" data-id="${esc(x.id)}">报告</button>
            <button class="btn small ghost" data-action="insp-pdf-en" data-id="${esc(x.id)}" title="买方明确要求纯英文时用">纯英文</button>
            ${x.result === 'fail' && !x.concession ? `<button class="btn small" data-action="insp-concede" data-id="${esc(x.id)}" data-order="${esc(orderId)}">让步接收</button>` : ''}
            ${x.concession ? `<button class="btn small" data-action="insp-revoke" data-id="${esc(x.id)}" data-order="${esc(orderId)}">撤回让步</button>` : ''}
          </td>
        </tr>`).join('')}
      </tbody></table>` : '<p class="hint" style="padding:6px 0 0">还没有记录。出货前验一次、装上柜再监装一次，是最常见的两次。</p>'}
    </div></div>`;
}

function inspModal(orderId) {
  const d = new Date();
  const today = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  showModal(`<div class="modal-head"><h2>登记验货</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint" style="margin:0 0 8px">尾期验货（出货前）这一档决定能不能发。判了「不通过」又没让步接收，这单就离不了港。</p>
      <div class="form-row">
        <div class="field"><label>验货类型</label>
          <select id="ins-kind">${Object.entries(INSP_KIND_CN).map(([k, v]) => `<option value="${k}"${k === 'final' ? ' selected' : ''}>${v}</option>`).join('')}</select>
        </div>
        <div class="field"><label>实际验货日</label><input id="ins-at" type="date" value="${today}" max="${today}"></div>
        <div class="field"><label>结论</label>
          <select id="ins-result">
            <option value="pending">待验</option><option value="pass">通过</option>
            <option value="conditional">有条件通过</option><option value="fail">不通过</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="field"><label>验货人</label><input id="ins-inspector" placeholder="客户 QC / 自己 / 第三方工程师"></div>
        <div class="field"><label>机构</label><input id="ins-agency" placeholder="SGS / BV / Intertek"></div>
        <div class="field"><label>报告号</label><input id="ins-report" placeholder="SGS-2026-0912"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>AQL</label><input id="ins-aql" placeholder="2.5"></div>
        <div class="field"><label>抽样数</label><input id="ins-size" type="number" min="0" step="1" placeholder="80"></div>
        <div class="field"><label>致命缺陷</label><input id="ins-crit" type="number" min="0" step="1" value="0"></div>
        <div class="field"><label>主要缺陷</label><input id="ins-major" type="number" min="0" step="1" value="0"></div>
        <div class="field"><label>次要缺陷</label><input id="ins-minor" type="number" min="0" step="1" value="0"></div>
      </div>
      <label class="hint" style="display:block;margin-top:8px">备注（整改要求 / 现场情况）
        <input id="ins-notes" placeholder="拉链头毛刺，需返工后复验"></label>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="insp-save" data-order="${esc(orderId)}">保存</button></div>`);
}

async function saveInsp(orderId) {
  try {
    await api('/api/inspections', {
      method: 'POST',
      body: JSON.stringify({
        order_id: orderId,
        kind: $('#ins-kind')?.value || 'final',
        result: $('#ins-result')?.value || 'pending',
        inspected_at: $('#ins-at')?.value || null,
        inspector: ($('#ins-inspector')?.value || '').trim(),
        agency: ($('#ins-agency')?.value || '').trim(),
        report_no: ($('#ins-report')?.value || '').trim(),
        aql: ($('#ins-aql')?.value || '').trim(),
        sample_size: $('#ins-size')?.value === '' ? null : Number($('#ins-size')?.value),
        critical_defects: Number($('#ins-crit')?.value || 0),
        major_defects: Number($('#ins-major')?.value || 0),
        minor_defects: Number($('#ins-minor')?.value || 0),
        notes: ($('#ins-notes')?.value || '').trim(),
      }),
    });
    closeModal();
    toast('验货已登记');
    await openOrder(orderId);
  } catch (e) { toast(e.message, true); }
}

function inspConcedeModal(id, note, orderId) {
  const d = new Date();
  const today = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  showModal(`<div class="modal-head"><h2>让步接收</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="pipe-gate-note blocked">让步接收 = 客户书面同意接受这一批不合格品。记清是谁在什么时候同意的 —— 出事时这张单要能回答「当初是谁决定发的」。</div>
      ${note ? `<p class="hint">${esc(note)}</p>` : ''}
      <div class="form-row">
        <div class="field" style="flex:2"><label>谁同意的 *</label><input id="ic-by" placeholder="Acme Pet GmbH / Jens（邮件 2026-11-01）"></div>
        <div class="field"><label>同意日期</label><input id="ic-at" type="date" value="${today}" max="${today}"></div>
      </div>
      <label class="hint" style="display:block;margin-top:8px">说明
        <input id="ic-note" placeholder="赶船期先发，下批整改并补 3% 折扣"></label>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button>
      <button class="btn primary" data-action="insp-concede-save" data-id="${esc(id)}" data-order="${esc(orderId || '')}">记录让步接收</button></div>`);
}

async function saveInspConcede(id, orderId) {
  const by = ($('#ic-by')?.value || '').trim();
  if (!by) return toast('必须写明是谁同意的', true);
  try {
    await api(`/api/inspections/${encodeURIComponent(id)}/concession`, {
      method: 'POST',
      body: JSON.stringify({ by, at: $('#ic-at')?.value || null, note: ($('#ic-note')?.value || '').trim() }),
    });
    closeModal();
    toast('已记录让步接收，这一单可以离港');
    await openOrder(orderId);
  } catch (e) { toast(e.message, true); }
}

async function revokeInspConcession(id, orderId) {
  try {
    await api(`/api/inspections/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify({ concession: false }),
    });
    toast('已撤回让步接收，这一单重新挡住离港');
    await openOrder(orderId);
  } catch (e) { toast(e.message, true); }
}

/* 验货报告默认出中英对照：一份纸同时给买方（读英文）和工厂/仓管（读中文）签，
   不给两边各发一版 —— 两份纸各说各话，出了争议分不清哪份算数。
   买方明确要求纯英文时才走 lang='en'。 */
async function previewInspPdf(id, lang) {
  try {
    const r = await api(`/api/inspections/${encodeURIComponent(id)}/pdf`,
      { method: 'POST', body: JSON.stringify({ lang: lang || 'bi' }) });
    showPdfModal(lang === 'en' ? '验货报告（纯英文）' : '验货报告（中英对照）', r.filename, r.pdf_base64);
  } catch (e) { toast(e.message, true); }
}

async function openOrder(id) {
  setView('orders', '订单详情');
  /* 付款计划单独一个接口：它要按回款重算每期状态，塞进订单详情会让
     详情变慢，而且订单详情在别处（报价转订单后）也会被调用。 */
  const [d, ps, tl] = await Promise.all([
    api(`/api/orders/${encodeURIComponent(id)}`),
    api(`/api/orders/${encodeURIComponent(id)}/payment-schedule`).catch(() => null),
    /* 时间线单独一个接口、失败不影响整页：它是"看全局"的辅助视图，
       挂了不该把订单明细一起拖下水。 */
    api(`/api/orders/${encodeURIComponent(id)}/timeline`).catch(() => null),
  ]);
  const o = d.order;
  /* 编辑弹窗要按 id 取当期数据。再打一次接口不值当，直接留一份在内存里。 */
  S.orderSched = ps; S.orderCurrency = o.currency || 'USD';
  $('#view').innerHTML = `<div class="page"><button class="back" data-action="back-orders">← 返回订单</button>
    <div class="page-head"><div><div class="detail-head"><h1>${esc(o.id)}</h1>${statusPill(o.status)}<span class="pill">${esc(o.incoterm)}</span></div><p>${esc(o.company_name)} · ${esc(o.country)} · PO ${esc(o.po_no)} · ETD ${dateOnly(o.etd)}</p></div>
      <div class="actions"><button class="btn" data-action="open-playbook" data-id="inspection" data-case-type="order" data-case-id="${esc(o.id)}">验货 skill</button><button class="btn" data-action="open-playbook" data-id="docs-expert" data-case-type="order" data-case-id="${esc(o.id)}">单证 skill</button><button class="btn primary" data-action="open-playbook" data-id="container-loading" data-case-type="order" data-case-id="${esc(o.id)}">装柜 skill</button></div></div>
    <div class="kpis"><div class="kpi"><span>订单金额</span><b>${moneyIn(o.amount, o.currency)}</b><small>${esc(o.currency)}</small></div><div class="kpi"><span>生产进度</span><b>${o.progress}%</b><small>在产</small></div><div class="kpi"><span>毛利</span><b>${pct(o.margin_pct)}</b><small>报价口径</small></div><div class="kpi"><span>ETD</span><b>${dateOnly(o.etd)}</b><small>预计开船</small></div></div>
    ${timelineCard(tl)}
    ${traceCard(d)}
    ${qcCard(d.qc, d.inspections, o.id)}
    ${payScheduleCard(o, ps)}
    <div class="card"><div class="card-head"><h2>订单明细</h2><span class="hint">${d.lines.length} 行</span></div><table class="table"><thead><tr><th>SKU</th><th>产品</th><th class="num">数量</th><th class="num">成本</th><th class="num">单价</th><th class="num">小计</th></tr></thead><tbody>
    ${d.lines.map(l => `<tr><td class="mono">${esc(l.sku)}</td><td class="data-name" data-i18n-skip="external">${esc(l.product)}</td><td class="num">${Number(l.qty).toLocaleString()}</td><td class="num">${moneyIn(l.unit_cost, o.currency)}</td><td class="num">${moneyIn(l.unit_price, o.currency)}</td><td class="num">${moneyIn(Number(l.qty)*Number(l.unit_price), o.currency)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}

/* ── 收款计划卡 ────────────────────────────────────────────────────────────
 * 之前这张单只有"应收 / 已收 / 未收"三个数，看不出 30% 定金到没到、尾款什么时候该催。
 * 这里按期次列出来：条款（PI 确认后 / 见提单副本）、比例、金额、到期日、已收、余额。
 *
 * 一条产品约束：**状态不能手工改**。已付只有一种产生方式 —— 登记回款后自动核销。
 * 手工标"已付"就是对不上银行流水的假账，而这正是财务最不能容忍的那种错。 */
const PAY_STATUS_CN = { pending: '待付', partial: '部分到账', paid: '已收', waived: '已豁免' };
/* 与后端 PAY_TRIGGER_LABEL 一一对应。前端也要一份是因为编辑弹窗要出下拉；
   以标签取键的话改一个中文文案就会把选项全打空，所以这里显式列键。 */
const PAY_TRIGGER_CN = {
  pi_confirmed: 'PI 确认后', before_shipment: '发货前', bl_copy: '见提单副本',
  on_arrival: '到港前后', after_delivery: '收货后', manual: '其它（按到期日）',
};
const PAY_STATUS_TONE = { pending: 'amber', partial: 'blue', paid: 'green', waived: '' };

function payScheduleCard(o, ps) {
  const cur = (o.currency || 'USD');
  if (!ps) {
    return `<div class="card"><div class="card-head"><h2>收款计划</h2><span class="hint">读取失败</span></div>
      <div class="empty"><b>暂时读不到付款计划</b>这不代表没有计划，可能是接口异常。刷新一次；仍然失败再查服务端日志。</div></div>`;
  }
  const items = ps.items || [];
  const sum = ps.summary || {};

  if (!items.length) {
    return `<div class="card"><div class="card-head"><h2>收款计划</h2><span class="hint">还没排期</span></div>
      <div style="padding:12px 14px">
        <p class="hint" style="margin:0 0 10px">这一单还没有分期。选一个条款模板就按订单金额自动拆好，之后每期都能单独登记到账。
          FOB 最常见的 30/70 在下面第一个；尾款的触发条件是「见提单副本」—— 这也是放单前必须收到那笔钱的原因。</p>
        <div class="actions">
          ${(ps.templates || []).map(t => `<button class="btn${t.key === '30-70' ? ' primary' : ''}" data-action="pay-plan-create" data-order="${esc(o.id)}" data-template="${esc(t.key)}">${esc(t.label)}</button>`).join('')}
        </div>
      </div></div>`;
  }

  const row = x => {
    const late = x.overdueDays > 0;
    const pctOf = x.ratio === null || x.ratio === undefined ? '—' : `${Number(x.ratio).toFixed(0)}%`;
    return `<tr>
      <td class="num">${x.seq}</td>
      <td><b>${esc(x.label || '')}</b>${x.note ? `<div class="hint">${esc(x.note)}</div>` : ''}</td>
      <td class="num">${pctOf}</td>
      <td class="num"><b>${moneyIn(x.amount, cur)}</b></td>
      <td>${esc(x.triggerLabel || x.trigger || '—')}</td>
      <td>${x.due_date ? esc(dateOnly(x.due_date)) : '<span class="hint">未定</span>'}${late ? `<div class="hint" style="color:var(--red)">逾期 ${x.overdueDays} 天</div>` : ''}</td>
      <td><span class="pill ${PAY_STATUS_TONE[x.status] || ''}">${PAY_STATUS_CN[x.status] || x.status}</span></td>
      <td class="num">${x.paid_amount ? moneyIn(x.paid_amount, cur) : '—'}</td>
      <td class="num">${x.status === 'waived' ? '<span class="hint">已免</span>' : `<b${late ? ' style="color:var(--red)"' : ''}>${moneyIn(x.balance, cur)}</b>`}</td>
      <td>
        ${x.status === 'paid' || x.status === 'waived' ? '' : `<button class="btn small primary" data-action="pay-plan-receipt" data-id="${esc(x.id)}" data-balance="${x.balance}" data-label="${esc(x.label || '')}">登记到账</button>`}
        <button class="btn small" data-action="pay-plan-edit" data-id="${esc(x.id)}">改</button>
      </td></tr>`;
  };

  return `<div class="card">
    <div class="card-head"><h2>收款计划</h2><span class="hint">${sum.count} 期 · 已收 ${sum.paidCount} 期${sum.overdueCount ? ` · 逾期 ${sum.overdueCount} 期` : ''}</span></div>
    <div class="kpis" style="border:none;border-bottom:1px solid var(--line)">
      <div class="kpi"><span>应收合计</span><b>${moneyIn(sum.total, cur)}</b><small>${sum.count} 期</small></div>
      <div class="kpi"><span>已收</span><b style="color:var(--green)">${moneyIn(sum.paid, cur)}</b><small>${sum.paidCount} 期收讫</small></div>
      <div class="kpi"><span>未收</span><b>${moneyIn(sum.outstanding, cur)}</b><small>${sum.nextSeq ? `下一期：第 ${sum.nextSeq} 期` : '全部收讫'}</small></div>
      <div class="kpi"><span>逾期</span><b${sum.overdueCount ? ' style="color:var(--red)"' : ''}>${sum.overdueCount}</b><small>${sum.overdueCount ? `欠 ${moneyIn(sum.overdueAmount, cur)}` : '没有逾期期次'}</small></div>
    </div>
    <table class="table"><thead><tr><th class="num">期</th><th>条款</th><th class="num">比例</th><th class="num">金额</th><th>收款条件</th><th>到期日</th><th>状态</th><th class="num">已收</th><th class="num">余额</th><th></th></tr></thead>
    <tbody>${items.map(row).join('')}</tbody></table>
    <div style="padding:10px 14px;border-top:1px solid var(--line)" class="hint">
      状态由回款自动核销：登记到账后这里会跟着变，没有「手工标已付」这个动作 —— 账要对得上银行流水。
      ${sum.nextDue ? `下一期到期日 ${esc(dateOnly(sum.nextDue))}。` : ''}
    </div></div>`;
}

/* 登记到期的到账。金额默认填本期余额，但允许改小（客户先付一部分是常事）。 */
function payScheduleReceiptModal(id, balance, label, orderId, currency) {
  showModal(`<div class="modal-head"><h2>登记到账 · ${esc(label || '这一期')}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="ps-id" value="${esc(id)}"><input type="hidden" id="ps-order" value="${esc(orderId)}">
    <div class="form-grid">
      <label>金额<input id="ps-amount" type="number" step="0.01" min="0" value="${Number(balance).toFixed(2)}"></label>
      <label>到账方式<select id="ps-method">${Object.entries(PAY_METHOD_CN).map(([k, v]) => `<option value="${k}"${k === 'tt' ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>到账日<input id="ps-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>
      <label>水单号<input id="ps-ref" placeholder="TT-2611-xxxxx"></label>
    </div>
    <p class="hint" style="margin-top:8px">本期余额 ${esc(moneyIn(balance, currency))}。到账日不能晚于今天 —— 回款只记已发生的事。</p>
  </div>
  <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="pay-plan-receipt-save">保存</button></div>`);
}

async function savePayScheduleReceipt() {
  const orderId = $('#ps-order').value;
  try {
    await api('/api/receipts', { method: 'POST', body: JSON.stringify({
      order_id: orderId,
      schedule_id: $('#ps-id').value,
      amount: Number($('#ps-amount').value),
      method: $('#ps-method').value,
      received_at: $('#ps-date').value,
      reference: $('#ps-ref').value.trim(),
    }) });
    closeModal();
    toast('已登记，并核销到这一期');
    await openOrder(orderId);
  } catch (e) { toast(e.message, true); }
}

function payScheduleEditModal(x, currency) {
  showModal(`<div class="modal-head"><h2>第 ${x.seq} 期 · ${esc(x.label || '')}</h2><button class="close" data-action="close-modal">×</button></div>
  <div class="modal-body"><input type="hidden" id="pse-id" value="${esc(x.id)}"><input type="hidden" id="pse-order" value="${esc(x.order_id)}">
    <div class="form-grid">
      <label>条款名<input id="pse-label" value="${esc(x.label || '')}"></label>
      <label>金额<input id="pse-amount" type="number" step="0.01" min="0" value="${Number(x.amount).toFixed(2)}"></label>
      <label>收款条件<select id="pse-trigger">${Object.entries(PAY_TRIGGER_CN).map(([k, v]) => `<option value="${k}"${k === x.trigger ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>到期日<input id="pse-due" type="date" value="${x.due_date ? String(x.due_date).slice(0, 10) : ''}"></label>
      <label class="full">备注<input id="pse-note" value="${esc(x.note || '')}" placeholder="如：客户要求分两笔汇"></label>
    </div>
    <p class="hint" style="margin-top:8px">金额改动只影响本期；各期合计与订单金额差太多时，未收余额会跟着变。已收 ${esc(moneyIn(x.paid_amount, currency))}，改小于已收金额会导致这一期"超收"，请先确认回款是否正确。</p>
  </div>
  <div class="modal-foot">
    <button class="btn danger" data-action="pay-plan-del" data-id="${esc(x.id)}">删除这一期</button>
    ${x.paid_amount > 0 || x.status === 'paid' ? '' : `<button class="btn" data-action="pay-plan-waive" data-id="${esc(x.id)}">客户免了这一期</button>`}
    <button class="btn" data-action="close-modal">取消</button>
    <button class="btn primary" data-action="pay-plan-edit-save">保存</button>
  </div>`);
}

async function savePayScheduleEdit() {
  const id = $('#pse-id').value, orderId = $('#pse-order').value;
  try {
    await api(`/api/payment-schedule/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({
      label: $('#pse-label').value.trim(),
      amount: Number($('#pse-amount').value),
      trigger: $('#pse-trigger').value,
      due_date: $('#pse-due').value,
      note: $('#pse-note').value.trim(),
    }) });
    closeModal();
    toast('这一期已更新');
    await openOrder(orderId);
  } catch (e) { toast(e.message, true); }
}

async function showApprovals() {
  setView('approvals', '审批');
  const all = (await api('/api/approvals?status=all')).items;
  S.approvals = all;
  navCounts();
  const pending = all.filter(a => a.status === 'pending');
  const mine = pending.filter(a => S.role === 'admin' || a.required_role === S.role);
  const done = all.filter(a => a.status !== 'pending');
  const list = S.approvalFilter === 'mine' ? mine : S.approvalFilter === 'all' ? pending : done;
  const high = pending.filter(a => Number(a.margin_pct) < 20).length;
  const hours = pending.length ? Math.round(pending.reduce((sum, a) => sum + (Date.now() - new Date(a.created_at)) / 36e5, 0) / pending.length) : 0;

  const wait = a => {
    const h = (Date.now() - new Date(a.created_at)) / 36e5;
    return h < 1 ? '<1h' : h < 24 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
  };
  const row = a => {
    const can = S.role === 'admin' || a.required_role === S.role;
    const isPending = a.status === 'pending';
    return `<tr>
      <td><b class="mono">${esc(a.entity_id)}</b><div class="hint">${esc(a.incoterm)} · ${esc(a.currency)}</div></td>
      <td><b>${esc(a.company_name)}</b> <span class="hint">${esc(a.country_code)}</span></td>
      <td class="num"><b>${money(a.total)}</b><div class="hint" style="color:${Number(a.margin_pct) < 20 ? 'var(--red)' : 'var(--amber)'}">${pct(a.margin_pct)}</div></td>
      <td><span class="pill ${a.step === 1 && a.total_steps > 1 ? 'amber' : 'blue'}">第 ${a.step}/${a.total_steps} 步 · ${roleName(a.required_role)}</span></td>
      <td><span class="waiting">${isPending ? wait(a) : fmtTime(a.decided_at)}</span><div class="hint">${esc(a.requested_by)}</div></td>
      <td><div class="approval-actions">
        ${isPending && can ? `<button class="btn small" data-action="decide-approval" data-id="${a.id}" data-quote="${esc(a.entity_id)}" data-decision="rejected">拒绝</button><button class="btn small primary" data-action="decide-approval" data-id="${a.id}" data-quote="${esc(a.entity_id)}" data-decision="approved">通过</button>` : ''}
        ${isPending && !can ? `<button class="btn small" data-action="switch-role" data-role="${a.required_role}">切换为 ${roleName(a.required_role)}</button>` : ''}
        ${!isPending ? `<span class="pill ${a.status === 'approved' ? 'green' : a.status === 'rejected' ? 'red' : ''}">${a.status === 'approved' ? '已通过' : a.status === 'rejected' ? '已拒绝' : '已取消'}</span>` : ''}
        <button class="btn small" data-action="open-quote" data-id="${esc(a.entity_id)}">看报价</button>
      </div></td>
    </tr>`;
  };

  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>审批</h1><p>价格闸门按角色流转：销售总监 → 财务。当前角色 <b>${roleName(S.role)}</b>。</p></div><div class="actions"><button class="btn" data-action="refresh-approvals">刷新</button></div></div>
    <div class="kpis">
      <div class="kpi"><span>待我审批</span><b style="color:${mine.length ? 'var(--amber)' : 'inherit'}">${mine.length}</b><small>${roleName(S.role)}</small></div>
      <div class="kpi"><span>全部待办</span><b>${pending.length}</b><small>含其他角色</small></div>
      <div class="kpi"><span>高风险</span><b style="color:${high ? 'var(--red)' : 'inherit'}">${high}</b><small>毛利 &lt;20%</small></div>
      <div class="kpi"><span>平均等待</span><b>${hours}h</b><small>待办报价</small></div>
    </div>
    <div class="tabs">
      <button class="tab ${S.approvalFilter === 'mine' ? 'active' : ''}" data-action="approval-filter" data-filter="mine">我的待办 <em>${mine.length}</em></button>
      <button class="tab ${S.approvalFilter === 'all' ? 'active' : ''}" data-action="approval-filter" data-filter="all">全部待办 <em>${pending.length}</em></button>
      <button class="tab ${S.approvalFilter === 'done' ? 'active' : ''}" data-action="approval-filter" data-filter="done">最近已处理 <em>${done.length}</em></button>
    </div>
    <div class="card"><div class="card-head"><h2>${S.approvalFilter === 'done' ? '已处理' : '待审批'}</h2><span class="hint">${list.length} 条 · 按等待时间</span></div>
      ${list.length ? `<table class="table approval-table"><thead><tr><th>报价</th><th>客户</th><th class="num">金额 / 毛利</th><th>审批步骤</th><th>等待 / 申请</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>` : `<div class="empty"><b>${S.approvalFilter === 'mine' ? '当前角色没有待审批' : '没有记录'}</b>${S.approvalFilter === 'mine' ? `当前是 ${roleName(S.role)}；切到待审批角色，或去"全部待办"看看。` : ''}${S.approvalFilter === 'mine' && pending.length ? `<br><br><button class="btn primary" data-action="switch-role" data-role="${pending[0].required_role}">切换为 ${roleName(pending[0].required_role)}</button>` : ''}</div>`}
    </div>
  </div>`;
}

async function decideApproval(id, quoteId, decision) {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(quoteId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision, approvalId: Number(id), note: decision === 'approved' ? 'inbox approval' : 'inbox rejection' })
    });
    toast(decision === 'rejected' ? '已拒绝' : r.status === 'pending_approval' ? `本步已通过，转 ${roleName(r.nextRole)}` : '已审批通过');
    await loadBase();
    await showApprovals();
  } catch (e) { toast(e.message, true); }
}

async function showRisks() {
  setView('risks', '风险');
  await loadBase();
  const open = S.risks.filter(r => r.status === 'open');
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>风险</h1><p>报价、交付、单证的风险统一进这张表；每条都能回到对象页。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="kpis">
      <div class="kpi"><span>Open</span><b>${open.length}</b><small>待处理</small></div>
      <div class="kpi"><span>High</span><b style="color:var(--red)">${open.filter(r => r.severity === 'high').length}</b><small>需当天处理</small></div>
      <div class="kpi"><span>Medium</span><b style="color:var(--amber)">${open.filter(r => r.severity === 'medium').length}</b><small>本周处理</small></div>
      <div class="kpi"><span>已解决</span><b>${S.risks.filter(r => r.status === 'resolved').length}</b><small>累计</small></div>
    </div>
    <div class="card"><div class="card-head"><h2>风险清单</h2><span class="hint">按严重度排序</span></div>
      ${S.risks.length ? S.risks.map(r => `<div class="risk-row">
        <i class="dot ${esc(r.severity)}"></i>
        <div><b>${esc(r.reason)}</b><p>${esc(r.entity_type)} · ${esc(r.entity_id)} · ${esc(r.code)}</p></div>
        <span class="pill ${r.status === 'resolved' ? 'green' : r.severity === 'high' ? 'red' : 'amber'}">${r.status === 'resolved' ? '已解决' : r.status === 'acknowledged' ? '已确认' : '待处理'}</span>
        <div style="display:flex;gap:5px">
          ${r.entity_type === 'quote' ? `<button class="btn small" data-action="open-quote" data-id="${esc(r.entity_id)}">看报价</button>` : ''}
          ${r.status === 'open' ? `<button class="btn small" data-action="ack-risk" data-id="${r.id}">确认</button>` : ''}
          ${r.status !== 'resolved' ? `<button class="btn small" data-action="resolve-risk" data-id="${r.id}">解决</button>` : ''}
        </div>
      </div>`).join('') : '<div class="empty"><b>没有风险</b>运行报价技能或提交低毛利报价后，这里会出现记录。</div>'}
    </div>
  </div>`;
}

async function showSkills() {
  setView('skills', '技能');
  await loadBase();
  const quoteOptions = S.quotes.map(q => `<option value="${esc(q.id)}">${esc(q.id)} · ${esc(q.company_name)} · ${pct(q.margin_pct)}</option>`).join('');
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>技能</h1><p>v0.1 只实现报价技能；其他技能是占位，不能运行。启停/运行/输出都记录在 agent_runs。</p></div><div class="actions"><button class="btn" data-action="refresh">刷新</button></div></div>
    <div class="grid">
      <div class="card"><div class="card-head"><h2>已安装</h2><span class="hint">${S.skills.length}</span></div>
        ${S.skills.map(sk => {
          const impl = sk.id === 'quote-pro';
          const pill = !impl ? '<span class="pill">占位</span>' : `<span class="pill ${sk.status === 'enabled' ? 'green' : ''}">${sk.status === 'enabled' ? '已启用' : '已停用'}</span>`;
          const btn = impl
            ? `<button class="btn small" data-action="toggle-skill" data-id="${esc(sk.id)}" data-enable="${sk.status === 'enabled' ? '0' : '1'}">${sk.status === 'enabled' ? '停用' : '启用'}</button>`
            : '<button class="btn small" disabled>待接入</button>';
          /* 图标改成 skill id 的首字母（ASCII）。原来取的是**中文名首字**：
             英文界面下名字被字典翻走了，图标还孤零零一个「智」「邮」——
             翻不掉、也没法解释，只能算一条永远修不掉的漏翻。 */
          return `<div class="skill-card">
          <div class="skill-ico">${esc(String(sk.id || sk.name || '?').slice(0, 1).toUpperCase())}</div>
          <div class="skill-body"><b>${esc(sk.name)}</b> ${pill}
            <p>${esc(sk.manifest?.permissions?.read?.join(' / ') || '')} → ${esc(sk.manifest?.permissions?.write?.join(' / ') || 'read-only')}</p>
            <div class="skill-meta"><span>v${esc(sk.version)}</span><span>${esc(sk.id)}</span><span>${esc(sk.installed_by)}</span></div>
          </div>
          <div class="skill-actions">${btn}</div>
        </div>`;
        }).join('')}
      </div>
      <div class="card"><div class="card-head"><h2>运行报价技能</h2><span class="hint">quote-pro</span></div>
        <div style="padding:14px">
          <div class="field" style="margin-bottom:8px"><label>选择报价</label><select id="skill-quote">${quoteOptions || '<option value="">暂无报价</option>'}</select></div>
          <button class="btn primary" data-action="skill-run-from-page" ${quoteOptions ? '' : 'disabled'}>运行</button>
          <p class="hint" style="margin-top:10px;line-height:1.6">技能只读报价 + 规则计算，不调用云端模型；输出会写入 agent_runs，低于 20% 自动建高风险。</p>
        </div>
      </div>
    </div>
    <div class="card" style="margin-top:12px"><div class="card-head"><h2>agent_runs</h2><button class="btn small" data-action="load-runs">刷新运行记录</button></div><div id="runs"><div class="empty" style="padding:20px">点"刷新运行记录"查看</div></div></div>
  </div>`;
}

async function showEvents() {
  setView('events', '事件');
  const e = await api('/api/events');
  S.events = e.items;
  $('#view').innerHTML = `<div class="page">
    <div class="page-head"><div><h1>事件</h1><p>追加写的事件日志；报价、审批、技能运行都能追溯。</p></div><div class="actions"><button class="btn" data-action="refresh-events">刷新</button></div></div>
    <div class="card"><div class="card-head"><h2>最近 50 条</h2><span class="hint">event log</span></div><div class="events">
      ${S.events.map(ev => `<div class="event"><span class="t">${fmtTime(ev.created_at)}</span><div><b>${esc(ev.type)}</b><p class="data-text" data-i18n-skip="external">${esc(ev.aggregate_id)} · ${esc(ev.actor)} · ${esc(JSON.stringify(ev.payload))}</p></div></div>`).join('') || '<div class="empty">暂无事件</div>'}
    </div></div>
  </div>`;
}

async function loadRuns() {
  const r = await api('/api/agent-runs');
  $('#runs').innerHTML = r.items.length ? `<table class="table"><thead><tr><th>时间</th><th>技能</th><th>模型</th><th>输出</th></tr></thead><tbody>
    ${r.items.map(x => `<tr><td class="hint">${fmtTime(x.created_at)}</td><td>${esc(x.skill_id)}</td><td class="mono">${esc(x.model)}</td><td class="hint">${esc(JSON.stringify(x.output).slice(0, 180))}</td></tr>`).join('')}
  </tbody></table>` : '<div class="empty">暂无运行记录</div>';
}

/* prefill     = 客户（{id,name,country_code}），从客户档案点「报价」时带进来
   productId   = 商品 SKU，从商品中台某一行的「报价」按钮带进来
   两个都是可选：都不给就是空白的「新建报价」。 */
/* ── 授权导入店铺商品 ──────────────────────────────────────────────────
   两个页签：
     「授权导入店铺商品」 连自己的店（Shopify / WooCommerce），拉商品勾选入库
     「搜索历史产品」     在已导入过的商品里查，避免同一件东西导第二遍
   这一屏的定位是"把店搬进商品中台"，所以默认停在导入页签，
   历史搜索是配套的去重手段，不是主流程。 */
function storeImportModal(tab = 'pull') {
  S.storePull = null;
  showModal(`<div class="modal-head"><h2>店铺商品</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="tabs" style="margin-bottom:12px">
        <button class="tab${tab === 'pull' ? ' active' : ''}" data-action="store-tab" data-tab="pull">授权导入店铺商品</button>
        <button class="tab${tab === 'search' ? ' active' : ''}" data-action="store-tab" data-tab="search">搜索历史产品</button>
      </div>
      <div id="store-body">${tab === 'pull' ? storePullForm() : storeSearchForm()}</div>
    </div>
    <div class="modal-foot" id="store-foot">
      ${tab === 'pull' ? '<button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="store-pull">连接并拉取商品</button>' : '<button class="btn" data-action="close-modal">关闭</button>'}
    </div>`);
  storePlatformSwitch();   // 首次渲染就按当前平台把不该显示的字段藏掉
}

function storePullForm() {
  return `<div class="form-grid">
      <label>店铺平台<select id="st-platform" onchange="storePlatformSwitch()">
        <option value="shopify">Shopify</option><option value="woocommerce">WooCommerce（后台接口，需密钥）</option><option value="woocommerce-store">WooCommerce 公开接口（无需密钥）</option></select></label>
      <label>店铺地址<input id="st-domain" placeholder="your-store.example"></label>
      <label class="full" id="st-token-wrap">Admin API token（可留空，留空走公开 /products.json）
        <input id="st-token" placeholder="shpat_..."></label>
      <label id="st-key-wrap" hidden>Consumer key<input id="st-key" placeholder="ck_..."></label>
      <label id="st-secret-wrap" hidden>Consumer secret<input id="st-secret" placeholder="cs_..."></label>
      <label>导入条数上限<input id="st-limit" type="number" value="50"></label>
      <label>币种<select id="st-ccy">${ccyOptions('USD')}</select></label>
    </div>
    <p class="hint" style="margin:10px 0 0">拉的是店铺自己的商品接口，不解析网页。拿到的价格是<b>零售价不是采购成本</b>，导入后成本列会打「零售价」角标，方便你后补真实成本。</p>
    <p class="hint" style="margin:6px 0 0" id="st-store-note" hidden>公开接口分页拉全（每页 100），上限填多少拉多少；库存数拿不到，只能知道有货/缺货。</p>
    <div id="st-result" style="margin-top:10px"></div>`;
}

function storeSearchForm() {
  return `<div class="form-row" style="display:flex;gap:8px;align-items:flex-end">
      <div class="field" style="flex:1"><label>按 SKU / 名称查已导入的商品</label>
        <input id="st-q" placeholder="cat bed / BOWL-009" value=""></div>
      <button class="btn" data-action="store-search">搜索</button>
    </div>
    <div id="st-found" style="margin-top:10px"><p class="hint">输关键词后点搜索。历史产品指已经进了商品中台的 SKU（含店铺导入与目录册导入）。</p></div>`;
}

/* 拉回来的商品逐行勾选。默认只勾"库里还没有"的 —— 已存在的多半是导过的，
   默认不勾能避免一次误操作把 500 个 SKU 又插一遍（虽然有 ON CONFLICT 兜着）。 */
function storePullResult(d) {
  const items = d.items || [];
  return `<div class="card" style="box-shadow:none">
    <div class="card-head"><h2>拉到 ${items.length} 条</h2>
      <span class="hint">${esc(d.origin)} · 新 SKU ${d.new_count} 条 · 已在库 ${items.length - d.new_count} 条</span></div>
    <div class="actions" style="padding:8px 14px;gap:8px">
      <button class="btn small" data-action="store-check" data-on="1">全选新 SKU</button>
      <button class="btn small" data-action="store-check" data-on="0">全不选</button>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted);margin-left:8px">
        <input type="checkbox" id="st-publish"> 导入后同时刊登到 PetIn.AI 公开商品中心</label>
      <button class="btn small primary" data-action="store-import-submit">导入勾选的</button>
    </div>
    <table class="table"><thead><tr><th style="width:34px"></th><th>SKU</th><th>产品</th><th>品类</th><th class="num">售价</th><th class="num">库存</th><th>状态</th></tr></thead><tbody>
    ${items.map((x, i) => `<tr><td><input type="checkbox" class="st-pick" data-i="${i}" ${x.exists ? '' : 'checked'}></td>
      <td class="mono">${esc(x.sku)}</td><td><b>${esc(x.name)}</b><div class="hint">${esc(x.specs || '')}</div></td>
      <td class="hint">${esc(x.category || '—')}</td><td class="num">${moneyIn(x.unit_cost, x.currency)}</td>
      <td class="num">${Number(x.stock_qty || 0).toLocaleString()}</td>
      <td>${x.exists ? '<span class="pill">已在库</span>' : '<span class="pill green">新</span>'}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function storePickAll(on) {
  $$('.st-pick').forEach(cb => { cb.checked = !!on && !cb.closest('tr').querySelector('.pill:not(.green)'); });
}

/* Shopify 与 WooCommerce 要的东西不一样：前者一个 Admin token（也可以完全不给，
   走公开 /products.json），后者必须 key+secret。所以按平台切换显示的字段，
   而不是让人对着一屏用不上的输入框猜"哪个必填"。 */
function storePlatformSwitch() {
  const p = $('#st-platform')?.value || 'shopify';
  const shop = p === 'shopify';
  const pub = p === 'woocommerce-store';   // 公开接口：不需要任何密钥
  if ($('#st-token-wrap')) $('#st-token-wrap').hidden = !shop;
  if ($('#st-key-wrap')) $('#st-key-wrap').hidden = shop || pub;
  if ($('#st-secret-wrap')) $('#st-secret-wrap').hidden = shop || pub;
  if ($('#st-store-note')) $('#st-store-note').hidden = !pub;
  /* 公开接口默认一次拉全：721 个 SKU 分页拉，填 50 只会让人以为"只有 50 个"。 */
  const lim = $('#st-limit');
  if (lim && pub && lim.value === '50') lim.value = '2000';
  if (lim && !pub && lim.value === '2000') lim.value = '50';
  const ph = $('#st-domain');
  if (ph && !ph.dataset.touched) ph.placeholder = shop ? 'your-store.myshopify.com' : 'your-store.example';
}

async function doStorePull() {
  const platform = $('#st-platform').value;
  const box = $('#st-result');
  box.innerHTML = '<p class="hint">正在连接店铺…</p>';
  try {
    const d = await api('/api/store/pull', { method: 'POST', body: JSON.stringify({
      platform, domain: $('#st-domain').value.trim(),
      token: $('#st-token') ? $('#st-token').value.trim() : '',
      key: $('#st-key') ? $('#st-key').value.trim() : '',
      secret: $('#st-secret') ? $('#st-secret').value.trim() : '',
      limit: Number($('#st-limit').value || 50), currency: $('#st-ccy').value,
    }) });
    S.storePull = d;
    box.innerHTML = storePullResult(d);
  } catch (e) {
    box.innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>
      <p class="hint">常见原因：域名写错、店铺没开公开商品接口（Shopify 需要 Admin token）、WooCommerce 没开 REST API 或 key 权限不够。</p>`;
  }
}

async function doStoreImport() {
  const picks = $$('.st-pick').filter(cb => cb.checked).map(cb => S.storePull.items[Number(cb.dataset.i)]);
  if (!picks.length) return toast('先勾选要导入的商品', true);
  const publish = document.getElementById('st-publish')?.checked || false;
  try {
    const r = await api('/api/store/import', { method: 'POST', body: JSON.stringify({ items: picks, publish }) });
    closeModal();
    toast(`导入完成：新增 ${r.created} 条${r.skipped ? `，跳过 ${r.skipped} 条` : ''}${r.published ? `，其中 ${r.published} 条已刊登到平台` : ''}`);
    await showProducts();
  } catch (e) { toast(e.message, true); }
}

async function doStoreSearch() {
  const q = ($('#st-q')?.value || '').trim();
  const box = $('#st-found');
  if (!q) return toast('先输关键词', true);
  box.innerHTML = '<p class="hint">查询中…</p>';
  try {
    const d = await api(`/api/products?q=${encodeURIComponent(q)}`);
    box.innerHTML = d.items.length
      ? `<table class="table"><thead><tr><th>SKU</th><th>产品</th><th>品类</th><th class="num">成本</th><th class="num">在库</th><th>来源</th><th></th></tr></thead><tbody>
         ${d.items.map(x => `<tr><td class="mono">${esc(x.sku)}</td><td><b>${esc(x.name)}</b></td><td class="hint">${esc(x.category || '—')}</td>
           <td class="num">${moneyIn(x.unit_cost, x.currency)}</td><td class="num">${Number(x.stock_qty || 0).toLocaleString()}</td>
           <td class="hint">${x.source_url ? '店铺/网页' : '手录'}</td>
           <td><button class="btn small primary" data-action="store-quote" data-id="${x.id}">报价</button></td></tr>`).join('')}
         </tbody></table>`
      : '<p class="hint">没有匹配的历史产品。换关键词，或去「授权导入店铺商品」把店里的拉进来。</p>';
  } catch (e) { box.innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>`; }
}

/* 选品卡片：图 + 品名 + SKU/MOQ/品类，整张卡可点（label 包 checkbox）。
   图用 image_url 原地址，加载失败就换成灰底占位，不留破图图标 ——
   破图比没图更让人以为是系统坏了。 */
function pickCardHtml(x) {
  const img = String(x.image_url || '').trim();
  const moq = Math.max(0, Number(x.moq || 0));
  const key = [x.sku, x.name, x.specs, x.category].filter(Boolean).join(' ').toLowerCase();
  const meta = [x.sku || '', moq ? `MOQ ${moq}` : '', x.category || '']
    .filter(Boolean).map(esc).join(' · ');
  return `<label class="pick-card" data-key="${esc(key)}">
    <input type="checkbox" data-k="pick" value="${Number(x.id)}">
    <span class="pick-th">${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('is-empty');this.remove()">` : ''}</span>
    <span class="pick-body"><b>${esc(x.name || '')}</b><span class="pick-meta">${meta || '—'}</span></span>
  </label>`;
}

async function openNewQuote(prefill = null, productId = null) {
  const [c, p] = await Promise.all([api('/api/companies?limit=100'), api('/api/products')]);
  S.companies = c.items; S.quoteProducts = p.items;
  if (prefill && !S.companies.find(x => x.id === prefill.id)) {
    S.companies = [{ id: prefill.id, name: prefill.name, country_code: prefill.country_code || '' }, ...S.companies];
  }
  const selectedId = prefill?.id || '';
  const today = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  $('#modal-back').hidden = false;
  $('#modal').innerHTML = `<div class="modal-head"><h2>新建报价 · 选品</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label>客户</label><select id="n-company">${S.companies.map(x => `<option value="${esc(x.id)}" ${x.id === selectedId ? 'selected' : ''}>${esc(x.name)} · ${esc(x.country_code)}</option>`).join('')}</select></div>
        <div class="field"><label>价格术语</label><select id="n-incoterm"><option>FOB Shanghai</option><option>FOB Ningbo</option><option>CIF Hamburg</option><option>CFR Vancouver</option><option>EXW Ningbo</option><option>DDP Los Angeles</option></select></div>
      </div>
      <div class="form-row">
        <div class="field"><label>币种</label><select id="n-currency">${ccyOptions('USD')}</select></div>
        <div class="field"><label>有效期</label><input id="n-valid" type="date" value="${today}"></div>
        <div class="field"><label>付款方式</label><input id="n-payment" placeholder="30% T/T deposit, 70% before shipment"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>生产周期（天）</label><input id="n-lead" type="number" value="30"></div>
        <div class="field"><label>测试要求</label><input id="n-testing" placeholder="EN71 / REACH / BSCI"></div>
        <div class="field full"><label>备注</label><input id="n-notes" placeholder="包装、唛头、特殊条款"></div>
      </div>
      <div class="card" style="box-shadow:none"><div class="card-head"><h2>从商品中台选品</h2><span class="hint">点卡片勾选，可多选 · MOQ / MOA / 阶梯价自动带入</span></div>
        <!-- 原来是 <select multiple size="6">：一行一个「SKU · 名称」，
             没有图，一屏 6 个。727 个 SKU 里同系列不同尺寸的猫爬架名字
             几乎一样，只能靠读标题猜，猜错就是一张错的报价单。
             现在按卡片列出：图 + 品名 + SKU + MOQ + 品类，带搜索。 -->
        <div class="pick-bar">
          <input id="n-prod-q" placeholder="搜 SKU / 品名 / 规格，例如 cat tree、猫砂盆" autocomplete="off">
          <span class="pick-count" id="n-prod-count"></span>
          <button class="btn small primary" data-action="new-product-line">+ 加入报价</button>
        </div>
        <div class="pick-grid" id="n-prod-grid">${p.items.map(x => pickCardHtml(x)).join('')}</div>
        <table class="table line-table" id="new-lines"><thead><tr><th></th><th>产品 / 规格</th><th>阶梯价</th><th class="num">数量</th><th class="num">成本</th><th class="num">单价</th><th class="num">小计</th><th></th></tr></thead><tbody></tbody></table>
        <div class="totals"><span>合计 <b id="new-total">$0.00</b></span><span>毛利率 <b id="new-margin">0.0%</b></span></div>
      </div>
      <p class="hint" style="margin:9px 0 0">价格按所选数量对应的阶梯价带入；低于 MOQ 或 MOA 不能提交。</p>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="create-quote">创建报价</button></div>`;
  if (!p.items.length) toast('商品中台没有产品，请先导入', true);

  /* 从商品中台点「报价」进来的：把那个 SKU 预选好并直接落成一行，
     省掉"再在选品区里找一遍同一件商品"这一步。
     找不到（比如商品刚被归档）就退回空白报价，不挡人。 */
  if (productId) {
    const pid = String(productId);
    const hitP = p.items.find(x => String(x.id) === pid);
    if (hitP) {
      const box = $(`#n-prod-grid input[data-k="pick"][value="${Number(hitP.id)}"]`);
      if (box) box.checked = true;
      addProductLine();
    } else {
      toast('该商品已不在货架，已打开空白报价', true);
    }
  }

  /* 选品区搜索：全部 727 个已在 DOM 里，本地过滤即可，不回服务端。
     只切 hidden，不重排，勾选状态在过滤前后都留着 —— 搜完再收窄条件时
     已经勾好的商品不应该被悄悄取消。 */
  const qBox = $('#n-prod-q');
  const grid = $('#n-prod-grid');
  const count = $('#n-prod-count');
  const paintCount = () => {
    if (!grid || !count) return;
    const all = $$('.pick-card', grid);
    const shown = all.filter(el => !el.hidden).length;
    const picked = all.filter(el => $('input[data-k="pick"]', el)?.checked).length;
    count.textContent = `${shown} / ${all.length} 个${picked ? ` · 已选 ${picked}` : ''}`;
  };
  if (qBox && grid) {
    qBox.addEventListener('input', () => {
      const kw = qBox.value.trim().toLowerCase();
      for (const el of $$('.pick-card', grid)) {
        el.hidden = kw ? !String(el.dataset.key || '').includes(kw) : false;
      }
      paintCount();
    });
    grid.addEventListener('change', paintCount);
    paintCount();
  }
}

function tierForQty(product, qty) {
  const tiers = Array.isArray(product.tier_prices) ? product.tier_prices : [];
  const sorted = [...tiers].sort((a,b) => Number(a.min_qty||0) - Number(b.min_qty||0));
  let hit = null;
  for (const t of sorted) if (Number(qty) >= Number(t.min_qty || 0)) hit = t;
  return hit;
}
function productLineHtml(product) {
  const qty = Math.max(1, Number(product.moq || 1));
  const tiers = Array.isArray(product.tier_prices) ? product.tier_prices : [];
  const hit = tierForQty(product, qty);
  const price = quoteUnitPrice(product, qty);
  return `<tr data-product-id="${product.id}" data-moq="${Number(product.moq||1)}" data-moa="${Number(product.moa||0)}">
    <td>${product.image_url?`<img class="product-thumb" src="${esc(product.image_url)}" alt="">`:'<div class="thumb-fallback">P</div>'}</td>
    <td class="data-name" data-i18n-skip="external"><b>${esc(product.name)}</b><div class="hint">${esc(product.sku)} · ${esc(product.specs||'')}</div><div class="hint">MOQ ${Number(product.moq||1)} · MOA ${product.moa?money(product.moa):'—'}</div></td>
    <td><select data-k="tier">${tiers.length?tiers.map(t=>`<option value="${Number(t.price)}" data-min="${Number(t.min_qty||0)}" ${hit&&Number(hit.min_qty)===Number(t.min_qty)?'selected':''}>${Number(t.min_qty||0)}+ @ ${money(t.price)}</option>`).join(''):`<option value="${price}">默认 ${money(price)}</option>`}</select></td>
    <td class="num"><input data-k="qty" type="number" min="${Number(product.moq||1)}" value="${qty}"></td>
    <td class="num"><input data-k="unitCost" type="number" step="0.01" value="${Number(product.unit_cost||0)}"></td>
    <td class="num"><input data-k="unitPrice" type="number" step="0.01" value="${price}"></td>
    <td class="num sub">${money(qty * price)}</td>
    <td><button class="btn small" data-action="remove-new-line">×</button></td>
  </tr>`;
}
/* 一次可加多个商品。以前只有一个下拉、点一次加一行 —— 客户要 20 个 SKU 就得点 20 次，
   每次还要重新在下拉里找位置。现在多选，选的顺序不影响结果：已有的一律跳过并报数，
   而不是静默覆盖（静默覆盖会让"我明明加了"和"表里没有"对不上）。 */
function addProductLine() {
  /* 选品区改成勾选卡片后，来源从 selectedOptions 换成勾上的 checkbox。
     保留旧分支：报价页还有一个入口会临时插一个 <select id="n-product">。 */
  const grid = $('#n-prod-grid');
  const boxes = grid ? $$('#n-prod-grid input[data-k="pick"]:checked') : [];
  const el = $('#n-product');
  const ids = boxes.length
    ? boxes.map(b => Number(b.value))
    : Array.from(el?.selectedOptions || []).map(o => Number(o.value));
  if (!ids.length) return toast('先勾选商品（卡片可以多选）', true);
  let added = 0, dup = 0, missing = 0;
  for (const id of ids) {
    const product = (S.quoteProducts || []).find(x => Number(x.id) === id);
    if (!product) { missing++; continue; }
    if ($(`#new-lines tr[data-product-id="${id}"]`)) { dup++; continue; }
    $('#new-lines tbody').insertAdjacentHTML('beforeend', productLineHtml(product));
    added++;
  }
  bindNewLineInputs();
  /* 加完把勾选清掉：不清的话第二次点「加入」会整批报"都已在报价里"，
     像是按钮坏了。选了 3 个加进去、剩下 2 个重复时也一样清，
     人一眼能看出"这一批处理完了"。 */
  if (added) {
    for (const b of boxes) b.checked = false;
    for (const o of Array.from(el?.options || [])) o.selected = false;
    const count = $('#n-prod-count');
    if (count && grid) {
      const all = $$('.pick-card', grid).filter(x => !x.hidden).length;
      count.textContent = `${all} / ${$$('.pick-card', grid).length} 个`;
    }
  }
  if (added) toast(`已加入 ${added} 个商品${dup ? `，${dup} 个本来就在表里` : ''}${missing ? `，${missing} 个找不到` : ''}`);
  else toast(dup ? '选中的商品都已在报价里' : '没有可加入的商品', true);
}
function selectTierForRow(tr) {
  const qty = Number($('[data-k="qty"]', tr).value) || 0;
  const opts = $$('[data-k="tier"] option', tr);
  if (!opts.length) return;
  let pick = opts[0];
  for (const o of opts) if (qty >= Number(o.dataset.min || 0)) pick = o;
  $('[data-k="tier"]', tr).value = pick.value;
  $('[data-k="unitPrice"]', tr).value = Number(pick.value).toFixed(2);
}
function bindNewLineInputs() {
  $$('#new-lines input, #new-lines select').forEach(i => i.addEventListener('input', e => {
    const tr = e.target.closest('tr');
    if (e.target.dataset.k === 'qty') selectTierForRow(tr);
    if (e.target.dataset.k === 'tier') $('[data-k="unitPrice"]', tr).value = Number(e.target.value).toFixed(2);
    recalcNew();
  }));
  recalcNew();
}
function recalcNew() {
  let cost = 0, total = 0;
  $$('#new-lines tbody tr').forEach(tr => {
    const qty = Number($('[data-k="qty"]', tr).value) || 0;
    const c = Number($('[data-k="unitCost"]', tr).value) || 0;
    const p = Number($('[data-k="unitPrice"]', tr).value) || 0;
    cost += qty * c; total += qty * p;
    const sub = $('.sub', tr); if (sub) sub.textContent = money(qty * p);
  });
  if ($('#new-total')) {
    $('#new-total').textContent = money(total);
    $('#new-margin').textContent = pct(total ? (total - cost) / total * 100 : 0);
  }
}
async function createQuote() {
  try {
    const lines = $$('#new-lines tbody tr').map(tr => {
      const p = (S.quoteProducts || []).find(x => Number(x.id) === Number(tr.dataset.productId));
      const qty = Number($('[data-k="qty"]', tr).value);
      const price = Number($('[data-k="unitPrice"]', tr).value);
      const moq = Number(tr.dataset.moq || 1), moa = Number(tr.dataset.moa || 0);
      if (!p) throw new Error('产品不存在');
      if (qty < moq) throw new Error(`${p.sku} 数量低于 MOQ ${moq}`);
      if (moa && qty * price < moa) throw new Error(`${p.sku} 金额低于 MOA ${money(moa)}`);
      return { sku:p.sku, product:p.name, qty, unitCost:Number($('[data-k="unitCost"]', tr).value), unitPrice:price,
        product_id:p.id, image_url:p.image_url, moq, moa, specs:p.specs,
        tiers:Array.isArray(p.tier_prices)?p.tier_prices:[], lead_time_days:p.lead_time_days,
        testing_requirements:p.testing_requirements || '' };
    });
    if (!lines.length) throw new Error('至少选择一个产品');
    const created = await api('/api/quotes', { method:'POST', body: JSON.stringify({
      companyId: $('#n-company').value, incoterm: $('#n-incoterm').value, currency: $('#n-currency').value,
      validUntil: $('#n-valid').value,
      terms: { payment_terms:$('#n-payment').value.trim(), production_lead_time:Number($('#n-lead').value||30), testing_requirements:$('#n-testing').value.trim(), notes:$('#n-notes').value.trim() },
      lines
    })});
    closeModal(); toast(`已创建 ${created.quote.id}`); await loadBase(); await openQuote(created.quote.id);
  } catch (e) { toast(e.message, true); }
}

/* 阶梯价只有一个口径：命中阶梯就用阶梯价，没命中按成本 ×1.3 兜底。
   以前这段散在三处（新建行、再次选品、报价页重算），改一处忘一处就会
   出现"同一个 SKU 在两处标价不同"。 */
function quoteUnitPrice(product, qty) {
  const hit = tierForQty(product, qty);
  return hit ? Number(hit.price) : +(Number(product.unit_cost || 0) * 1.3).toFixed(2);
}

/* 再次选品：勾选式多选，一行一个商品，数量默认 MOQ。
   以前是单选下拉 + 一个数量框，加 8 个 SKU 就要重复 8 次"选商品→填数量→点添加"。 */
function quoteAddProductModal() {
  const chosen = new Set((S.detail?.lines || []).map(x => Number(x.product_id)));
  const products = (S.quoteProducts || []).filter(x => !chosen.has(Number(x.id)));
  if (!products.length) return toast('没有可添加的商品（已在这张报价里的不再列出）', true);
  showModal(`<div class="modal-head"><h2>再次选品</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">勾选要加进这一版报价的商品，可以一次勾多个。数量默认取 MOQ，单价按数量自动命中阶梯价。</p>
      <table class="table qa-table"><thead><tr><th style="width:32px"><input type="checkbox" id="qa-all" title="全选 / 全不选"></th><th style="width:48px"></th><th>产品 / 规格</th><th class="num">MOQ</th><th class="num">数量</th><th class="num">单价</th></tr></thead><tbody>
        ${products.map(x => {
          const moq = Math.max(1, Number(x.moq || 1));
          const qty = moq;
          const img = String(x.image_url || '').trim();
          return `<tr data-product-id="${x.id}"><td><input type="checkbox" data-k="pick"></td>
            <td><span class="pick-th">${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('is-empty');this.remove()">` : ''}</span></td>
            <td class="data-name" data-i18n-skip="external"><b>${esc(x.name)}</b><div class="hint">${esc(x.sku)}${x.specs ? ` · ${esc(x.specs)}` : ''}</div></td>
            <td class="num">${moq}</td>
            <td class="num"><input data-k="qty" type="number" min="${moq}" value="${qty}" style="width:92px"></td>
            <td class="num" data-k="price">${money(quoteUnitPrice(x, qty))}</td></tr>`;
        }).join('')}
      </tbody></table>
      <p class="hint" style="margin:8px 0 0">添加后保存会生成新版本；旧版本仍保留。</p>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="quote-add-product-save">添加所选</button></div>`);
  $('#qa-all')?.addEventListener('change', e => {
    $$('.qa-table tbody input[data-k="pick"]').forEach(cb => { cb.checked = e.target.checked; });
  });
  $$('.qa-table tbody tr').forEach(tr => {
    const q = $('[data-k="qty"]', tr);
    q?.addEventListener('input', () => {
      const p = (S.quoteProducts || []).find(x => Number(x.id) === Number(tr.dataset.productId));
      const cell = $('[data-k="price"]', tr);
      if (p && cell) cell.textContent = money(quoteUnitPrice(p, Math.max(1, Number(q.value) || 1)));
    });
  });
}
async function saveQuoteAddProduct() {
  const rows = $$('.qa-table tbody tr').filter(tr => $('[data-k="pick"]', tr)?.checked);
  if (!rows.length) return toast('先勾选要加的商品', true);
  const added = [];
  for (const tr of rows) {
    const p = (S.quoteProducts || []).find(x => Number(x.id) === Number(tr.dataset.productId));
    if (!p) continue;
    const moq = Math.max(1, Number(p.moq || 1));
    const qty = Math.max(Number($('[data-k="qty"]', tr)?.value || moq), moq);
    const price = quoteUnitPrice(p, qty);
    S.detail.lines.push({ ...p, qty, unit_cost:p.unit_cost, unit_price:price, moq:p.moq, moa:p.moa, image_url:p.image_url, specs:p.specs, tiers:p.tier_prices||[], product_id:p.id, lead_time_days:p.lead_time_days, testing_requirements:p.testing_requirements });
    added.push(p.sku);
  }
  if (!added.length) return toast('选中的商品已不在货架上', true);
  closeModal(); renderQuote();
  toast(added.length > 1 ? `已添加 ${added.length} 个商品，保存后生成新版本` : '已添加，保存后生成新版本');
}

/* 原来的 downloadQuotePdf 已并入 previewQuotePdf（预览层里带下载按钮），
   不再保留第二个"点了就下载"的入口 —— 两条路并存迟早有一处忘了改。 */

function paymentConfirmModal(id, amount) {
  showModal(`<div class="modal-head"><h2>财务确认到账</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">只有财务确认到账后，生产单才能开始。</p><div class="form-grid"><label>到账金额<input id="pay-amount" type="number" value="${Number(amount||0)}"></label><label>收款参考号<input id="pay-ref" placeholder="水单号 / 银行流水"></label></div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="payment-confirm-save" data-id="${id}">确认到账</button></div>`);
}
async function savePaymentConfirm(id) {
  try { await api(`/api/production-orders/${id}/payment-confirm`, { method:'POST', body: JSON.stringify({ received_amount:Number($('#pay-amount').value||0), payment_reference:$('#pay-ref').value.trim() }) }); closeModal(); toast('已确认到账'); await openQuote(S.selected); }
  catch(e){ toast(e.message,true); }
}
async function startProduction(id) {
  try { await api(`/api/production-orders/${id}/production-start`, { method:'POST', body:'{}' }); toast('生产已开始'); await openQuote(S.selected); }
  catch(e){ toast(e.message,true); }
}

async function mailSettingsModal() {
  try {
    const c = await api('/api/mail/settings');
    showModal(`<div class="modal-head"><h2>邮件设置</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">用于发送报价邮件和客户确认通知。密码加密保存，不回显。</p><div class="form-grid">
      <label>SMTP Host<input id="ms-host" value="${esc(c.host||'')}" placeholder="smtp.hostinger.com"></label>
      <label>Port<input id="ms-port" type="number" value="${c.port||587}"></label>
      <label>用户名<input id="ms-user" value="${esc(c.username||'')}" placeholder="notifications@example.com"></label>
      <label>密码<input id="ms-pass" type="password" placeholder="${c.configured?'已配置；留空不修改':'邮箱密码/授权码'}"></label>
      <label>发件人<input id="ms-from" value="${esc(c.from||'')}" placeholder="PetInOS &lt;notifications@example.com&gt;"></label>
      <label>通知收件人<input id="ms-notify" value="${esc(c.notify||'')}" placeholder="admin@example.com"></label>
      <label class="full"><input type="checkbox" id="ms-tls" ${c.tls!==false?'checked':''}> 使用 TLS（587 STARTTLS；465 自动 SSL）</label>
    </div><div id="ms-result" class="hint" style="margin-top:8px"></div></div><div class="modal-foot"><button class="btn" data-action="mail-settings-test">发送测试</button><button class="btn primary" data-action="mail-settings-save">保存</button></div>`);
  } catch(e){ toast(e.message, true); }
}
async function saveMailSettings() {
  try {
    await api('/api/mail/settings', { method:'PUT', body: JSON.stringify({ host:$('#ms-host').value.trim(), port:Number($('#ms-port').value||587), username:$('#ms-user').value.trim(), password:$('#ms-pass').value, from:$('#ms-from').value.trim(), notify:$('#ms-notify').value.trim(), tls:$('#ms-tls').checked }) });
    toast('邮件设置已保存'); await mailSettingsModal();
  } catch(e){ toast(e.message, true); }
}
async function testMailSettings() {
  try {
    const r = await api('/api/mail/test', { method:'POST', body: JSON.stringify({ to:$('#ms-notify').value.trim() }) });
    $('#ms-result').innerHTML = `<span style="color:var(--brand)">测试邮件已发送：${esc(r.to)}</span>`;
  } catch(e){ $('#ms-result').innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
}

function emailQuoteModal() {
  const q = S.detail.quote;
  showModal(`<div class="modal-head"><h2>发送报价邮件</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><div class="form-grid"><label>收件人<input id="em-to" placeholder="buyer@example.com"></label><label>主题<input id="em-subject" value="Quotation ${esc(q.id)} · ${esc(q.company_name)}"></label><label class="full">正文<textarea id="em-body" rows="8">Dear ${esc(q.company_name)},

Please find our quotation ${esc(q.id)} (version ${q.version}, valid until ${esc(q.valid_until||'')}).

View and confirm online:
（发送时自动生成客户确认链接）

Total: ${esc(q.currency)} ${Number(q.total).toFixed(2)}
Incoterm: ${esc(q.incoterm)}
Payment: ${esc(S.detail.terms?.payment_terms||'')}

Best regards,
PetInOS</textarea></label></div><p class="hint">邮件会附带报价 PDF；客户确认链接自动插入。SMTP 未配置时会提示。</p></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="email-quote-save">发送</button></div>`);
}
async function sendQuoteEmail() {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/email`, { method:'POST', body: JSON.stringify({ to:$('#em-to').value.trim(), subject:$('#em-subject').value.trim(), message:$('#em-body').value }) });
    closeModal(); toast(`已发送给 ${r.recipients?.join(', ')||'客户'}`); await openQuote(S.selected);
  } catch(e){ toast(e.message, true); }
}

/* 单证 PDF 现在统一走 previewBizDocPdf：默认先预览，要下载在预览层里点一下。 */

async function shareQuoteLink() {
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/share`, { method:'POST', body:'{}' });
    const url = location.origin + r.path;
    showModal(`<div class="modal-head"><h2>客户确认链接</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">客户打开后可：按本报价加减数量并提交给你确认、浏览你共享的商品目录、与你及你的直属主管单线沟通。<b>文件默认不提供下载</b>（可在「客户门户」里单独打开）。链接 14 天有效。</p><div class="temp-password"><code style="font-size:10px">${esc(url)}</code><button class="btn small" data-action="copy-share-link" data-url="${esc(url)}">复制</button></div><p class="hint" style="margin-top:8px">${esc(url)}</p></div><div class="modal-foot"><button class="btn primary" data-action="close-modal">知道了</button></div>`);
    await openQuote(S.selected);
  } catch(e) { toast(e.message, true); }
}

function portalUrl() { return location.origin + (S.portal?.path || ''); }
function portalCopyLink() {
  const url = portalUrl();
  if (!S.portal?.path) return toast('还没有客户链接', true);
  navigator.clipboard?.writeText(url).then(() => toast('客户链接已复制'), () => toast(url, false));
}
function portalOpenLink() {
  if (!S.portal?.path) return toast('还没有客户链接', true);
  window.open(portalUrl(), '_blank', 'noopener');
}
async function portalSay() {
  const el = $('#portal-say');
  const body = (el?.value || '').trim();
  if (!body) return toast('请先写内容', true);
  try {
    await api(`/api/quotes/${encodeURIComponent(S.selected)}/portal/reply`, { method:'POST', body: JSON.stringify({ body }) });
    el.value = '';
    await openQuote(S.selected);
  } catch(e) { toast(e.message, true); }
}
async function portalChange(cid, act) {
  if (act === 'reject' && !confirm('确认拒绝这条数量变更？客户会在对话里看到你的说明。')) return;
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/portal/changes/${cid}`, { method:'POST', body: JSON.stringify({ action: act }) });
    toast(act === 'accept' ? `已采纳，生成 v${r.version} · 合计 ${money(r.total)}` : '已拒绝');
    await openQuote(S.selected);
  } catch(e) { toast(e.message, true); }
}
async function portalSet(field, value) {
  try {
    await api(`/api/quotes/${encodeURIComponent(S.selected)}/portal`, { method:'PATCH', body: JSON.stringify({ [field]: value }) });
    toast(field === 'allow_pdf' ? (value ? '已允许客户下载 PDF' : '已关闭客户下载') : '共享目录已更新');
    await openQuote(S.selected);
  } catch(e) { toast(e.message, true); }
}
async function portalRevoke() {
  if (!confirm('停用后这个链接立刻失效，客户打不开页面，也收不到你的新回复。\n已经发出去的消息和数量变更都会保留。确认停用？')) return;
  try {
    await api(`/api/quotes/${encodeURIComponent(S.selected)}/portal/revoke`, { method:'POST', body:'{}' });
    toast('链接已停用');
    await openQuote(S.selected);
  } catch(e) { toast(e.message, true); }
}
async function portalRotate() {
  const st = S.portal?.state;
  const tip = st === 'active'
    ? '换发后旧链接立刻失效，客户需要重新打开新链接。\n对话记录会保留。确认换发？'
    : '重新生成一条 14 天有效的新链接（对话记录保留）。确认？';
  if (!confirm(tip)) return;
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/portal/rotate`, { method:'POST', body: JSON.stringify({ days: 14 }) });
    await openQuote(S.selected);
    showModal(`<div class="modal-head"><h2>新客户链接</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">旧链接已失效。新链接 ${esc(dateOnly(r.expires_at))} 到期，对话记录与数量变更都还在。</p><div class="temp-password"><code style="font-size:10px">${esc(location.origin + r.path)}</code><button class="btn small" data-action="copy-share-link" data-url="${esc(location.origin + r.path)}">复制</button></div><p class="hint" style="margin-top:8px">${esc(location.origin + r.path)}</p></div><div class="modal-foot"><button class="btn primary" data-action="close-modal">知道了</button></div>`);
  } catch(e) { toast(e.message, true); }
}

async function sendQuoteFlow() {
  try { await api(`/api/quotes/${encodeURIComponent(S.selected)}/send`, { method:'POST', body:'{}' }); toast('报价已发送'); await openQuote(S.selected); await loadBase(); }
  catch(e){ toast(e.message,true); }
}
function quoteFeedbackModal() {
  showModal(`<div class="modal-head"><h2>客户反馈</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><label>反馈内容<textarea id="qf-text" rows="5" placeholder="价格、数量、交期、测试、包装..."></textarea></label></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="quote-feedback-save">保存</button></div>`);
}
async function saveQuoteFeedback() {
  try { await api(`/api/quotes/${encodeURIComponent(S.selected)}/feedback`, { method:'POST', body: JSON.stringify({ feedback: $('#qf-text').value.trim() }) }); closeModal(); toast('反馈已记录'); await openQuote(S.selected); }
  catch(e){ toast(e.message,true); }
}
async function reviseQuoteFlow() {
  if (!confirm('发起修订会保留当前版本，并进入可编辑状态。继续？')) return;
  try { await api(`/api/quotes/${encodeURIComponent(S.selected)}/revise`, { method:'POST', body:'{}' }); toast('已进入修订'); await openQuote(S.selected); }
  catch(e){ toast(e.message,true); }
}
/* 单证列表里的每一格。作废件不是"删掉"，是"留痕但划掉" ——
   业务要能一眼看出这张纸曾经开过、又为什么不算数了，而不是以为系统吃单。
   作废的仍然能预览：万一客户手上攥着那张纸来对，我们得调得出来。 */
function docPillHtml(d) {
  const isVoid = String(d.status || '').toLowerCase() === 'void';
  const canVoid = ['admin', 'manager', 'sales'].includes(S.role);
  const label = `${esc(d.doc_type)} ${esc(d.doc_no)}`;
  const pdfBtn = `<button class="btn small" data-action="quote-doc-pdf" data-id="${d.id}" data-no="${esc(d.doc_no)}">预览</button>`;
  if (isVoid) {
    const tip = `作废原因：${d.void_reason || '—'}｜作废人：${d.voided_by || '—'}｜${d.voided_at ? fmtTime(d.voided_at) : '—'}`;
    return `<span style="display:inline-flex;align-items:center;gap:4px;margin:0 10px 6px 0;opacity:.75" title="${esc(tip)}">`
      + `<span class="pill red" style="text-decoration:line-through">${label}</span>`
      + `<small class="hint" style="max-width:220px">已作废${d.void_reason ? ' · ' + esc(String(d.void_reason).slice(0, 40)) : ''}</small>`
      + pdfBtn + `</span>`;
  }
  return `<span style="display:inline-flex;align-items:center;gap:4px;margin:0 10px 6px 0">`
    + `<span class="pill">${label}</span>${pdfBtn}`
    + (canVoid ? `<button class="btn small" data-action="quote-doc-void" data-id="${d.id}" data-no="${esc(d.doc_no)}" data-type="${esc(d.doc_type)}">作废</button>` : '')
    + `</span>`;
}

function quoteDocVoidModal(docId, docNo, docType) {
  showModal(`<div class="modal-head"><h2>作废 ${esc(docType || '')} ${esc(docNo || '')}</h2><button class="close" data-action="close-modal">×</button></div>
    <div class="modal-body">
      <p class="hint">作废≠删除：单号会留在记录里并标为「已作废」，客户门户不再显示这张单；已发出的纸该回收还是要回收。</p>
      <label>作废原因 *<textarea id="qv-reason" rows="3" placeholder="发错号 / 客户取消 / 内容有误 / 重复开具…"></textarea></label>
    </div>
    <div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="quote-doc-void-save" data-id="${docId}">确认作废</button></div>`);
  setTimeout(() => $('#qv-reason')?.focus(), 0);
}
async function saveQuoteDocVoid(docId) {
  const reason = ($('#qv-reason')?.value || '').trim();
  if (!reason) return toast('必须写清作废原因', true);
  const btn = $('[data-action="quote-doc-void-save"]');
  if (btn) { btn.disabled = true; btn.textContent = '作废中…'; }
  try {
    const r = await api(`/api/quotes/${encodeURIComponent(S.selected)}/documents/${encodeURIComponent(docId)}/void`,
      { method: 'POST', body: JSON.stringify({ reason }) });
    closeModal();
    toast(`已作废 ${r?.document?.doc_no || ''}`);
    /* 号同时登记在报价条款上时，作废单据不会顺手清掉条款里的号 ——
       那句话必须留到用户眼前，否则改了单据还以为条款也跟着改了。 */
    if (r?.hint) setTimeout(() => toast(r.hint, true), 700);
    await openQuote(S.selected);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '确认作废'; }
    toast(e.message, true);
  }
}

function quoteDocModal() {
  const types = [['PI','PI 形式发票'],['PO','PO 采购订单'],['BOOKING','Booking 托书'],['LOADING_LIST','装柜单'],['OUTBOUND','出仓单'],['CUSTOMS','报关单']];
  showModal(`<div class="modal-head"><h2>关联单证</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><div class="form-grid"><label>类型<select id="qd-type">${types.map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>单号<input id="qd-no" placeholder="PI-2026-001"></label><label class="full">备注<input id="qd-note" placeholder="关联 PO / 装柜 / 进舱"></label></div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="quote-doc-save">保存</button></div>`);
}
async function saveQuoteDoc() {
  try { await api(`/api/quotes/${encodeURIComponent(S.selected)}/documents`, { method:'POST', body: JSON.stringify({ doc_type:$('#qd-type').value, doc_no:$('#qd-no').value.trim(), data:{ note:$('#qd-note').value.trim() } }) }); closeModal(); toast('单证已关联'); await openQuote(S.selected); }
  catch(e){ toast(e.message,true); }
}
function quoteProductionModal() {
  showModal(`<div class="modal-head"><h2>确认生产单</h2><button class="close" data-action="close-modal">×</button></div><div class="modal-body"><p class="hint">必须先确认收款方式，未填写不能进入生产。</p><div class="form-grid"><label class="full">收款方式 *<select id="qp-method"><option value="">请选择</option><option>T/T 30% deposit, 70% before shipment</option><option>T/T 100% before production</option><option>L/C at sight</option><option>PayPal / 信用卡</option></select></label><label>PO 号<input id="qp-po" placeholder="PO-2026-001"></label><label>ETD<input id="qp-etd" type="date"></label><label>生产单币种<select id="qp-cur"><option value="">跟随报价单</option>${ccyOptions(null)}</select></label><label class="full">备注<input id="qp-notes"></label></div></div><div class="modal-foot"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="quote-production-save">确认生产单</button></div>`);
}
async function saveQuoteProduction() {
  const method = $('#qp-method').value;
  if (!method) return toast('必须选择收款方式', true);
  try { const r=await api(`/api/quotes/${encodeURIComponent(S.selected)}/production`, { method:'POST', body: JSON.stringify({ payment_method:method, po_no:$('#qp-po').value.trim(), etd:$('#qp-etd').value||null, currency:$('#qp-cur').value||undefined, notes:$('#qp-notes').value.trim() }) }); closeModal(); toast(`生产单 ${r.order_id} 已确认`); await openQuote(S.selected); await loadBase(); }
  catch(e){ toast(e.message,true); }
}

/* 关弹窗要顺手回收 PDF 的 blob URL：点 ×、点遮罩、按 Esc 都走这里，
   只在"关闭"按钮上 revoke 的话，另外两条路每关一次就漏一份几百 KB。 */
function closeModal() { pdfRevoke(); $('#modal-back').hidden = true; $('#modal').innerHTML = ''; $('#modal').classList.remove('wide'); }

function toggleSkill(id, enable) {
  return api(`/api/skills/${encodeURIComponent(id)}/toggle`, { method: 'POST', body: JSON.stringify({ enabled: enable }) })
    .then(async () => { toast(enable ? '技能已启用' : '技能已停用'); await showSkills(); })
    .catch(e => toast(e.message, true));
}

function updateRisk(id, action) {
  return api(`/api/risks/${id}/${action}`, { method: 'POST', body: '{}' })
    .then(async () => { toast(action === 'resolve' ? '风险已解决' : '风险已确认'); await showRisks(); })
    .catch(e => toast(e.message, true));
}

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  /* 今天页的卡片按钮：只做客户端跳转，真正的动作留给人到对象页去做。 */
  /* 清空商品筛选：两个控件清零，offset 归零后重新向服务端要第一页 */
  if (action === 'product-filter-reset') {
    const q = $('#prod-q'), c = $('#prod-cat');
    if (q) q.value = '';
    if (c) c.value = '';
    S.prodOffset = 0;
    await refreshProductTable();
  }
  if (action === 'prod-page') await gotoProductPage(el.dataset.off);
  if (action === 'open-view') {
    const v = el.dataset.view;
    const go = {
      approvals: showApprovals, quotes: showQuotes, orders: showOrders, compliance: showCompliance,
      calendar: showCalendar, pipeline: showPipeline, shipments: showShipments,
      samples: showSamples, contracts: showContracts, invoices: showInvoices, payments: showPayments,
    }[v];
    if (go) go().catch(err => toast(err.message, true));
    else toast('这个对象还没有对应的页面', true);
    return;
  }
  if (action === 'report-range') { S.reportRange = Number(el.dataset.range) || 30; showReports().catch(err => toast(err.message, true)); }
  if (action === 'receipt-save') saveReceipt();
  if (action === 'receipt-prefill') {
    const sel = $('#rc-order'); const amtEl = $('#rc-amount');
    if (sel) sel.value = el.dataset.order || '';
    if (amtEl) { amtEl.value = Number(el.dataset.balance || 0).toFixed(2); amtEl.focus(); }
    document.querySelector('#rc-order')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  if (action === 'ar-toggle') { S.arShowAll = !S.arShowAll; showReports().catch(err => toast(err.message, true)); }
  if (action === 'settings-save') saveSettingsForm();
  if (action === 'lh-preview') letterheadPreview();
  if (action === 'settings-revoke') revokeSessions();
  if (action === 'settings-password') changePasswordModal();
  if (action === 'settings-password-save') savePassword();
  if (action === 'ship-new') shipNewModal();
  if (action === 'ship-create') saveShipNew();
  if (action === 'ship-open') openShipment(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'ship-next') shipAdvance(el.dataset.id, el.dataset.stage);
  if (action === 'ship-gate-save') saveShipGate(el.dataset.id, el.dataset.stage);
  if (action === 'ship-exception') markShipException(el.dataset.id);
  if (action === 'bl-release') openBlRelease(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'bl-release-save') saveBlRelease(el.dataset.id);
  if (action === 'bl-edit') openBlEdit(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'bl-edit-save') saveBlEdit(el.dataset.id);
  if (action === 'bl-receive') openBlReceive(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'bl-receive-save') saveBlReceive(el.dataset.id);
  if (action === 'bl-revoke') revokeBl(el.dataset.id);
  if (action === 'po-supplier') openPoModal('supplier', el.dataset.id);
  if (action === 'po-supplier-save') savePoSupplier(el.dataset.id);
  if (action === 'po-issue') openPoModal('issue', el.dataset.id);
  if (action === 'po-issue-save') savePoIssue(el.dataset.id);
  if (action === 'po-ack') openPoModal('ack', el.dataset.id);
  if (action === 'po-ack-save') savePoAck(el.dataset.id);
  if (action === 'ship-lines-save') saveShipLines(el.dataset.id);
  if (action === 'ship-calc-run') shipRecalc();
  if (action === 'ship-line-add') { const tb = $('#ship-lines-wrap tbody'); if (tb) { tb.insertAdjacentHTML('beforeend', shipLineRowHtml({}, tb.children.length)); shipRecalc(); } }
  if (action === 'ship-line-del') { el.closest('tr')?.remove(); shipRecalc(); }
  if (action === 'ship-search') { S.shipQ = $('#ship-q')?.value || ''; showShipments().catch(err => toast(err.message, true)); }
  if (action === 'ship-status') { S.shipStatus = el.dataset.status || ''; showShipments().catch(err => toast(err.message, true)); }
  if (action === 'pipe-open') openPipe(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'pipe-new') pipeNewModal(el.dataset.stage || 'discovery');
  if (action === 'pipe-create') savePipeNew();
  if (action === 'pipe-next') { const it = (S.pipeline?.items || []).find(z => z.id === el.dataset.id); if (!it) return; if (it.gate_next && it.gate_next.missing.length) pipeGateModal(it, el.dataset.stage, it.gate_next.missing); else movePipe(el.dataset.id, el.dataset.stage); }
  if (action === 'pipe-gate-save') savePipeGate(el.dataset.id, el.dataset.stage);
  if (action === 'pipe-assign') pipeAssign(el.dataset.id);
  if (action === 'pipe-assign-save') pipeAssignSave();
  if (action === 'pipe-lose') { const it = (S.pipeline?.items || []).find(z => z.id === el.dataset.id) || { id: el.dataset.id, account_name: '', currency: 'USD' }; pipeGateModal(it, 'lost', [{ field: 'lost_reason', label: '丢单原因', hint: '必填：价格 / 交期 / 认证 / 付款 / 关系 / 其他' }]); }
  if (action === 'pipe-search') { S.pipeQ = $('#pipe-q')?.value || ''; S.pipeOwner = $('#pipe-owner')?.value || ''; S.pipeCountry = $('#pipe-country')?.value || ''; showPipeline().catch(err => toast(err.message, true)); }
  if (action === 'pipe-mine') { S.pipeMine = !S.pipeMine; showPipeline().catch(err => toast(err.message, true)); }
  if (action === 'pipe-reset') { S.pipeQ = ''; S.pipeOwner = ''; S.pipeCountry = ''; S.pipeMine = false; showPipeline().catch(err => toast(err.message, true)); }
  if (action === 'pipe-mode') { S.pipeMode = el.dataset.mode === 'list' ? 'list' : 'board'; showPipeline().catch(err => toast(err.message, true)); }
  if (action === 'open-quote') openQuote(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'enterprise-search') {
    S.entQ = $('#ent-q')?.value || ''; S.entCountry = $('#ent-country')?.value || ''; S.entType = $('#ent-type')?.value || '';
    S.entOwner = $('#ent-owner')?.value || '';
    S.entOffset = 0;
    showEnterprises().catch(err => toast(err.message, true));
  }
  if (action === 'enterprise-page') { S.entOffset = Number(el.dataset.offset) || 0; showEnterprises().catch(err => toast(err.message, true)); }
  if (action === 'open-enterprise') openEnterprise(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'geo-scan') showGeoScan().catch(err => toast(err.message, true));
  if (action === 'geo-rescan') { S.geoScan = null; showGeoScan().catch(err => toast(err.message, true)); }
  if (action === 'geo-adopt') adoptGeoCountry(el.dataset.id, el.dataset.code, el.dataset.name);
  if (action === 'geo-adopt-here') geoAdoptHere(el.dataset.id, el.dataset.code, el.dataset.name);
  if (action === 'account-new') accountModal({}, S.entMembers || []);
  /* ── 收款计划 ────────────────────────────────────────────────────────
     创建走模板；登记到账直接复用 /api/receipts（带 schedule_id 核销），
     不另开一套收款接口 —— 钱只有一条流水，两套入口迟早对不上。 */
  if (action === 'pay-plan-create') {
    api(`/api/orders/${encodeURIComponent(el.dataset.order)}/payment-schedule`, {
      method: 'POST', body: JSON.stringify({ template: el.dataset.template }),
    }).then(() => { toast('已按模板排好分期'); return openOrder(el.dataset.order); })
      .catch(err => toast(err.message, true));
  }
  if (action === 'pay-plan-receipt') {
    const cur = S.orderCurrency || 'USD';
    payScheduleReceiptModal(el.dataset.id, Number(el.dataset.balance), el.dataset.label,
      (S.orderSched && S.orderSched.order && S.orderSched.order.id) || '', cur);
  }
  if (action === 'pay-plan-receipt-save') savePayScheduleReceipt();
  if (action === 'pay-plan-edit') {
    const x = ((S.orderSched || {}).items || []).find(i => i.id === el.dataset.id);
    if (x) payScheduleEditModal(x, S.orderCurrency || 'USD');
    else toast('这一期已经变了，刷新一下再改', true);
  }
  if (action === 'pay-plan-edit-save') savePayScheduleEdit();
  if (action === 'pay-plan-waive') {
    if (!confirm('标记为「客户免了这一期」？这一期会从应收里去掉。')) { /* 取消 */ }
    else api(`/api/payment-schedule/${encodeURIComponent(el.dataset.id)}`, {
      method: 'PUT', body: JSON.stringify({ status: 'waived' }),
    }).then(() => { closeModal(); toast('已豁免'); return openOrder((S.orderSched.order || {}).id); })
      .catch(err => toast(err.message, true));
  }
  if (action === 'pay-plan-del') {
    if (confirm('删除这一期？已经核销过回款的期次不能删。')) {
      api(`/api/payment-schedule/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' })
        .then(() => { closeModal(); toast('已删除'); return openOrder((S.orderSched.order || {}).id); })
        .catch(err => toast(err.message, true));
    }
  }
  if (action === 'account-save') saveAccount();
  if (action === 'account-assign') accountAssign(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'account-assign-save') accountAssignSave();
  if (action === 'account-edit') {
    /* 从已渲染的列表里取这一行，比再打一次详情接口快；取不到才回落到接口，
       否则从深链直接进详情页时列表是空的，编辑按钮会打开一个空表单。 */
    const cached = (S.entItems || []).find(x => x.id === el.dataset.id);
    if (cached) accountModal(cached, S.entMembers || []);
    else api(`/api/accounts/${encodeURIComponent(el.dataset.id)}`)
      .then(d => accountModal(d.account, d.members || []))
      .catch(err => toast(err.message, true));
  }
  if (action === 'back-enterprises') showEnterprises().catch(err => toast(err.message, true));
  if (action === 'new-quote-for-company') openNewQuote({ id: el.dataset.id, name: el.dataset.name, country_code: el.dataset.cc }).catch(err => toast(err.message, true));
  /* 本地客户库走这两条：先转客户主档，再开报价（accounts.id 在 companies 里不存在） */
  if (action === 'promote-account') promoteAccountAndQuote(el.dataset.id);
  if (action === 'new-quote-for-account') promoteAccountAndQuote(el.dataset.id);
  if (action === 'open-quote-row') openQuote(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'unlock-contact') toast('本地客户库 联系人解锁走 REST，沙箱暂未接解锁接口');
  if (action === 'open-intel') showIntel().catch(err => toast(err.message, true));
  if (action === 'playbook-search') { S.playbookQ = $('#pb-q')?.value || ''; showPlaybook().catch(err => toast(err.message, true)); }
  if (action === 'playbook-filter') { S.playbookCat = el.dataset.cat || ''; showPlaybook().catch(err => toast(err.message, true)); }
  if (action === 'open-playbook') openPlaybook(el.dataset.id, el.dataset.caseType, el.dataset.caseId).catch(err => toast(err.message, true));
  if (action === 'back-playbook') showPlaybook().catch(err => toast(err.message, true));
  if (action === 'copy-playbook') {
    const d = S.playbookDetail;
    const lines = [];
    if (d) {
      lines.push(d.name, '');
      d.steps.forEach((st, i) => {
        lines.push(`${i + 1}. ${st.title}`);
        st.actions.forEach(a => lines.push(`- ${a}`));
        lines.push('');
      });
      lines.push('红线：');
      d.red_flags.forEach(x => lines.push(`- ${x}`));
    }
    const txt = lines.join('\n');
    navigator.clipboard?.writeText(txt).then(() => toast('执行清单已复制')).catch(() => toast('复制失败', true));
  }
  if (action === 'org-new-user') orgUserModal({});
  if (action === 'org-edit-user') { const u=(S.org?.users||[]).find(x=>x.id===el.dataset.id); if(u) orgUserModal(u); }
  if (action === 'org-perm') { const u=(S.org?.users||[]).find(x=>x.id===el.dataset.id); if(u) orgPermModal(u); }
  if (action === 'org-reset') orgReset(el.dataset.id);
  if (action === 'org-reset-link') orgResetLink(el.dataset.id);
  if (action === 'org-reset-temp') orgResetTemp(el.dataset.id);
  if (action === 'org-save-user') saveOrgUser();
  if (action === 'org-invite') orgInviteModal();
  if (action === 'org-invite-save') saveOrgInvite();
  if (action === 'invite-copy') inviteCopy(el.dataset.token);
  if (action === 'invite-revoke') inviteRevoke(el.dataset.id);
  if (action === 'org-new-dept') orgDeptModal();
  if (action === 'org-subdept') orgDeptModal(el.dataset.id);
  if (action === 'org-save-dept') saveOrgDept();
  if (action === 'org-save-perms') saveOrgPerms(el.dataset.id);
  if (action === 'org-copy-password') { navigator.clipboard?.writeText(el.dataset.password).then(()=>toast('已复制'),()=>toast('复制失败',true)); }
  if (action === 'doc-select') docSelect(el.dataset.type);
  if (action === 'doc-generate') generateDocCenter();
  if (action === 'geo-run-detail') openGeoRunDetail(el.dataset.id);
  if (action === 'geo-project-new') geoProjectModal({});
  if (action === 'geo-project-open') openGeoProject(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'geo-project-edit') { const p = S.geoDetail?.project; if (p) geoProjectModal(p); }
  if (action === 'geo-project-save') saveGeoProject();
  if (action === 'back-geo') showGeo().catch(err => toast(err.message, true));
  if (action === 'geo-provider') geoProviderModal(el.dataset.provider);
  if (action === 'geo-provider-save') saveGeoProvider(el.dataset.provider);
  if (action === 'geo-provider-test') testGeoProvider(el.dataset.provider);
  if (action === 'geo-run') runGeo(el.dataset.id);
  if (action === 'gc-prompt-new') gcPromptModal({});
  if (action === 'gc-prompt-edit') { const p = (S.gcPrompts || []).find(x => Number(x.id) === Number(el.dataset.id)); if (p) gcPromptModal(p); }
  if (action === 'gc-prompt-save') saveGcPrompt(el.dataset.id);
  if (action === 'gc-prompt-run') runGcPrompt(el.dataset.id);
  if (action === 'gc-prompt-runs') gcPromptRuns(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'gc-comp-add') addGcCompetitor();
  if (action === 'gc-comp-del') delGcCompetitor(el.dataset.id);
  if (action === 'gc-mention-toggle') { const d = document.querySelector(`.gc-mention-detail[data-run="${el.dataset.id}"]`); if (d) d.hidden = !d.hidden; }
  if (action === 'gdis-run') runGeoDiscovery();
  if (action === 'gdis-track') trackGeoDiscovery();
  if (action === 'gcontent-generate') generateGeoContent();
  if (action === 'gcontent-rewrite') rewriteGeoContent();
  if (action === 'gcontent-copy') { try { navigator.clipboard.writeText(el.dataset.text || ''); toast('已复制'); } catch { toast('复制失败', true); } }
  if (action === 'product-new') productModal({});
  if (action === 'product-edit') { const p = S.products.find(x => Number(x.id)===Number(el.dataset.id)); if (p) productModal(p); }
  if (action === 'product-save') saveProduct();
  /* 商品中台某一行后面那个「刊登/取消刊登」：翻转该 SKU 是否进公开商品中心。 */
  if (action === 'product-publish') toggleProductPublish(el.dataset.id, el.dataset.on === '1');
  /* 商品中台某一行后面那个「报价」：带着这个 SKU 直接开一张报价单。 */
  if (action === 'product-quote') openNewQuote(null, el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'oem-new') oemModal(el.dataset.kind || 'oem');
  if (action === 'oem-save') saveOem(el.dataset.kind || 'oem');
  if (action === 'store-import') storeImportModal();
  if (action === 'store-tab') {
    const t = el.dataset.tab;
    $$('#modal .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
    $('#store-body').innerHTML = t === 'pull' ? storePullForm() : storeSearchForm();
    $('#store-foot').innerHTML = t === 'pull'
      ? '<button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="store-pull">连接并拉取商品</button>'
      : '<button class="btn" data-action="close-modal">关闭</button>';
    storePlatformSwitch();
  }
  if (action === 'store-platform') storePlatformSwitch();
  if (action === 'store-pull') doStorePull();
  if (action === 'store-check') storePickAll(el.dataset.on === '1');
  if (action === 'store-import-submit') doStoreImport();
  if (action === 'store-search') doStoreSearch();
  if (action === 'store-quote') openNewQuote(null, el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'catalog-import') catalogImportModal();
  if (action === 'catalog-confirm') confirmCatalogImport();
  if (action === 'catalog-view') openCatalog(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'note-new') openNote(null);
  if (action === 'note-open') { if (!el.closest('.note-card') || el.closest('.note-card') === el) openNote(el.dataset.id); }
  if (action === 'note-search') { S.noteQ = $('#note-q')?.value || ''; showNotes().catch(err => toast(err.message, true)); }
  if (action === 'note-save') saveNote();
  if (action === 'note-delete') deleteNote(el.dataset.id);
  if (action === 'event-new') eventModal({}, '');
  if (action === 'event-save') saveEvent();
  if (action === 'event-delete') deleteEvent(el.dataset.id);
  if (action === 'calendar-event') openEventAction(el.dataset.id);
  if (action === 'calendar-day-new') eventModal({}, el.dataset.date);
  if (action === 'calendar-prev') { S.calMonth = new Date(S.calMonth.getFullYear(), S.calMonth.getMonth()-1, 1); showCalendar().catch(err => toast(err.message, true)); }
  if (action === 'calendar-next') { S.calMonth = new Date(S.calMonth.getFullYear(), S.calMonth.getMonth()+1, 1); showCalendar().catch(err => toast(err.message, true)); }
  if (action === 'calendar-today') { S.calMonth = new Date(); showCalendar().catch(err => toast(err.message, true)); }
  if (action === 'compliance-reminders-run') runReminders();
  if (action === 'compliance-product-detail') openComplianceProductDetail(el.dataset.id);
  if (action === 'delete-compliance') deleteCompliance(el.dataset.kind, el.dataset.id);
  if (action === 'compliance-import') openComplianceImport();
  if (action === 'save-extract-report') saveExtractReport();
  if (action === 'save-extract-audit') saveExtractAudit();
  if (action === 'compliance-product-new') openComplianceProduct();
  if (action === 'compliance-requirement-new') openComplianceRequirement();
  if (action === 'submit-compliance-requirement') submitComplianceRequirement();
  if (action === 'compliance-report-new') openComplianceReport();
  if (action === 'compliance-audit-new') openComplianceAudit();
  if (action === 'submit-compliance-product') submitComplianceProduct();
  if (action === 'submit-compliance-report') submitComplianceReport();
  if (action === 'submit-compliance-audit') submitComplianceAudit();
  if (action === 'export-doc') exportDoc(el.dataset.type);
  if (action === 'generate-email') generateEmail();
  if (action === 'copy-generated-email') { navigator.clipboard?.writeText(S.generatedEmail || '').then(() => toast('草稿已复制')).catch(() => toast('复制失败', true)); }
  if (action === 'copy-template') {
    const t = S.playbookDetail?.templates?.[Number(el.dataset.index)];
    if (t) navigator.clipboard?.writeText(t.body).then(() => toast('模板已复制')).catch(() => toast('复制失败', true));
  }
  if (action === 'intel-filter') { S.intelCategory = el.dataset.cat || ''; showIntel().catch(err => toast(err.message, true)); }
  if (action === 'intel-collect') collectIntel();
  if (action === 'intel-sources') openIntelSources().catch(err => toast(err.message, true));
  if (action === 'intel-source-search') openIntelSources($('#intel-src-q')?.value.trim() || '').catch(err => toast(err.message, true));
  if (action === 'intel-source-new') intelSourceModal();
  if (action === 'intel-source-edit') intelSourceModal(el.dataset.id);
  if (action === 'intel-source-save') saveIntelSource();
  if (action === 'intel-source-test') testIntelSource(el.dataset.id);
  if (action === 'intel-source-del') deleteIntelSource(el.dataset.id, Number(el.dataset.items || 0));
  if (action === 'toggle-intel-source') toggleIntelSource(el.dataset.id, el.dataset.active === '1');
  if (action === 'back-quotes') showQuotes().catch(err => toast(err.message, true));
  if (action === 'back-orders') showOrders().catch(err => toast(err.message, true));
  /* ── 订单详情的单据链 / 验货（P2） ── */
  if (action === 'insp-new') inspModal(el.dataset.order);
  if (action === 'insp-save') saveInsp(el.dataset.order);
  if (action === 'insp-concede') inspConcedeModal(el.dataset.id, '', el.dataset.order);
  if (action === 'insp-concede-save') saveInspConcede(el.dataset.id, el.dataset.order);
  if (action === 'insp-revoke') revokeInspConcession(el.dataset.id, el.dataset.order);
  if (action === 'insp-pdf') previewInspPdf(el.dataset.id, 'bi');
  if (action === 'insp-pdf-en') previewInspPdf(el.dataset.id, 'en');
  if (action === 'open-order') openOrder(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'refresh') location.reload();
  if (action === 'new-quote') openNewQuote().catch(err => toast(err.message, true));
  if (action === 'save-quote') saveQuote();
  if (action === 'submit-quote') submitQuote();
  if (action === 'approve-quote') decide('approved');
  if (action === 'reject-quote') decide('rejected');
  if (action === 'run-skill') runSkill();
  if (action === 'switch-role') switchRole(el.dataset.role);
  if (action === 'diff-version') openDiff(Number(el.dataset.version));
  if (action === 'restore-version') openRestore(Number(el.dataset.version));
  if (action === 'confirm-restore') restoreVersion(Number(el.dataset.version));
  if (action === 'approval-filter') { S.approvalFilter = el.dataset.filter; showApprovals().catch(err => toast(err.message, true)); }
  if (action === 'gpi-sync') syncGpi(el.dataset.mode);
  if (action === 'gpi-search') gpiSearch();
  if (action === 'decide-approval') decideApproval(el.dataset.id, el.dataset.quote, el.dataset.decision);
  if (action === 'refresh-approvals') showApprovals().catch(err => toast(err.message, true));
  if (action === 'add-line') {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input data-k="sku" value="NEW-SKU"></td><td><input data-k="product" value="新产品"></td><td class="num"><input data-k="qty" type="number" value="1000"></td><td class="num"><input data-k="unitCost" type="number" step="0.01" value="1.00"></td><td class="num"><input data-k="unitPrice" type="number" step="0.01" value="1.30"></td><td><button class="btn small" data-action="remove-line">×</button></td>`;
    $('#lines tbody').appendChild(tr);
    bindLineInputs(); recalc();
  }
  if (action === 'remove-line') { el.closest('tr').remove(); recalc(); }
  if (action === 'ack-risk') updateRisk(el.dataset.id, 'ack');
  if (action === 'resolve-risk') updateRisk(el.dataset.id, 'resolve');
  if (action === 'toggle-skill') toggleSkill(el.dataset.id, el.dataset.enable === '1');
  if (action === 'skill-run-from-page') {
    const id = $('#skill-quote')?.value;
    if (!id) return toast('先选一个报价', true);
    try {
      const out = await api('/api/skills/quote-pro/run', { method: 'POST', body: JSON.stringify({ quoteId: id }) });
      toast(`已运行：毛利 ${pct(out.margin)}，建议 ${out.suggestions.length} 条`);
      await openQuote(id);
      S.skillOutput = out;
      renderQuote();
    } catch (err) { toast(err.message, true); }
  }
  if (action === 'load-runs') loadRuns().catch(err => toast(err.message, true));
  if (action === 'logout') logout();
  if (action === 'close-modal') closeModal();
  if (action === 'create-quote') createQuote();
  /* 报价单 PDF 先预览再决定下不下 —— 原来一点就下载，看不到版面就不能确认。 */
  if (action === 'quote-pdf') previewQuotePdf();

  /* ── 订单中心四视图 ── */
  if (action === 'sample-refresh') showSamples().catch(err => toast(err.message, true));
  if (action === 'sample-new') sampleNewModal().catch(err => toast(err.message, true));
  /* 从报价详情寄样：把报价号与该行序号带进弹窗，客户与 SKU 自动填好，
     不用再把同一份信息手打一遍（268）。 */
  if (action === 'quote-sample') {
    const qid = el.dataset.id;
    if (!qid) return toast('缺报价号', true);
    const lineNo = el.dataset.line === undefined ? 0 : Number(el.dataset.line);
    sampleNewModal({ quote_id: qid, line_no: Number.isInteger(lineNo) ? lineNo : 0 }).catch(err => toast(err.message, true));
  }
  if (action === 'sample-save') saveSampleNew();
  if (action === 'sample-advance') sampleAdvance(el.dataset.id, el.dataset.next);
  if (action === 'sample-advance-save') saveSampleAdvance(el.dataset.id, el.dataset.next);
  /* P1：样品版本 / 样品收款 / 检测报告挂单 —— 详情里分发，列表只留「详情」一个入口 */
  if (action === 'sample-detail') openSampleDetail(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'sample-revise') sampleReviseModal(el.dataset.id);
  if (action === 'sample-revise-save') saveSampleRevise(el.dataset.id);
  if (action === 'sample-approve') sampleApproveModal(el.dataset.id);
  if (action === 'sample-approve-save') saveSampleApprove(el.dataset.id);
  if (action === 'sample-fee') sampleFeeModal(el.dataset.id);
  if (action === 'sample-fee-save') saveSampleFee(el.dataset.id);
  if (action === 'sample-test') sampleTestModal(el.dataset.id);
  if (action === 'sample-test-save') saveSampleTest(el.dataset.id);
  if (action === 'sample-pdf') previewSamplePdf(el.dataset.id);
  if (action === 'bizdoc-refresh') showBizDocs(el.dataset.kind || S.bizDocKind).catch(err => toast(err.message, true));
  if (action === 'bizdoc-new') bizDocNewModal(el.dataset.kind || S.bizDocKind).catch(err => toast(err.message, true));
  if (action === 'bizdoc-new-save') saveBizDocNew();
  if (action === 'bizdoc-pdf') previewBizDocPdf(el.dataset.id, el.dataset.title, el.dataset.download === '1');
  if (action === 'pay-refresh') showPayments().catch(err => toast(err.message, true));
  if (action === 'pay-toggle') { S.payShowAll = !S.payShowAll; showPayments().catch(err => toast(err.message, true)); }

  /* ── 窄屏侧栏抽屉 ── */
  if (action === 'nav-drawer') navDrawer();

  /* ── 订单流程 ── */
  if (action === 'flow-open') showFlow(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'flow-refresh') showFlow(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'flow-back') openQuote(el.dataset.id || S.flowQuote).catch(err => toast(err.message, true));
  /* 流程里每个动作只是"跳到那一页"，具体填什么由那一页自己决定 ——
     不在流程里内联表单，否则一个页面会长成第二个系统。 */
  if (action === 'flow-go') {
    const v = el.dataset.view;
    const go = { quotes: showQuotes, payments: showPayments, samples: showSamples, orders: showOrders,
      shipments: showShipments, documents: showDocuments, invoices: showInvoices,
      compliance: showCompliance }[v];
    if (go) go().catch(err => toast(err.message, true));
    else toast('该环节还没有对应页面', true);
  }

  /* ── 市场中心 · 展会 / Trade Show ── */
  if (action === 'show-open') openShow(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'shows-back') showShows().catch(err => toast(err.message, true));
  if (action === 'show-pdf') exportShowCsv(el.dataset.id);
  if (action === 'show-new') showNewModal();
  if (action === 'show-save') saveShow();
  if (action === 'shows-sync') syncShowsFromGpi(el);
  if (action === 'show-from-batch') showFromBatch(el.dataset.id);

  /* ── PDF 预览层 ── */
  if (action === 'pdf-download') pdfDownload();
  if (action === 'pdf-close') { pdfRevoke(); closeModal(); }
  if (action === 'share-quote') shareQuoteLink();
  if (action === 'portal-copy') portalCopyLink();
  if (action === 'portal-open') portalOpenLink();
  if (action === 'portal-revoke') portalRevoke();
  if (action === 'portal-rotate') portalRotate();
  if (action === 'portal-say') portalSay();
  if (action === 'portal-accept') portalChange(el.dataset.id, 'accept');
  if (action === 'portal-reject') portalChange(el.dataset.id, 'reject');
  if (action === 'mail-settings') mailSettingsModal();
  if (action === 'mail-settings-save') saveMailSettings();
  if (action === 'mail-settings-test') testMailSettings();

  /* ── 邮件台 ── */
  if (action === 'inbox-refresh') showInbox().catch(err => toast(err.message, true));
  if (action === 'inbox-tab') showInbox(el.dataset.tab).catch(err => toast(err.message, true));
  if (action === 'inbox-search') { S.inboxQ = ($('#inbox-q')?.value || '').trim(); showInbox().catch(err => toast(err.message, true)); }
  if (action === 'sup-search') {
    S.supQ = el.dataset.q !== undefined ? el.dataset.q : ($('#sup-q')?.value || '').trim();
    S.inboxTab = 'suppress';
    showInbox('suppress').catch(err => toast(err.message, true));
  }
  if (action === 'sup-remove') supRemove(el.dataset.email);
  if (action === 'mail-settings') openMailSettings().catch(err => toast(err.message, true));
  if (action === 'mail-preset') applyMailPreset(el.dataset.preset);
  if (action === 'mail-settings-save') saveMailSettingsForm();
  if (action === 'mail-test-pull') mailTestPull();
  /* ── 智能体 ── */
  if (action === 'agent-refresh') showAgent().catch(err => toast(err.message, true));
  if (action === 'agent-run') agentSayNow($('#agent-goal')?.value || '');
  if (action === 'agent-role') { S.agentRole = el.dataset.role || ''; showAgent().catch(err => toast(err.message, true)); }
  if (action === 'agent-example') agentSayNow(AGENT_EXAMPLES[Number(el.dataset.i)] || '');
  if (action === 'agent-new-thread') agentNewThread().catch(err => toast(err.message, true));
  if (action === 'agent-thread') { S.agentThread = el.dataset.id; showAgent().catch(err => toast(err.message, true)); }
  if (action === 'agent-thread-del') agentDelThread(el.dataset.id);
  if (action === 'agent-approve') agentDecideAction(el.dataset.id, 'approve');
  if (action === 'agent-reject') agentDecideAction(el.dataset.id, 'reject');
  if (action === 'inbox-open') openInboxMsg(el.dataset.id).catch(err => toast(err.message, true));
  if (action === 'inbox-pull') inboxPull();
  if (action === 'inbox-analyze') inboxAnalyze(el.dataset.id);
  if (action === 'inbox-draft') inboxDraft(el.dataset.id);
  if (action === 'inbox-save-draft') inboxSaveDraft(el.dataset.id);
  if (action === 'inbox-approve') inboxApprove(el.dataset.id, false);
  if (action === 'inbox-approve-send') inboxApprove(el.dataset.id, true);
  if (action === 'inbox-ignore') inboxIgnore(el.dataset.id);
  if (action === 'inbox-translate') inboxTranslate(el.dataset.id);
  if (action === 'inbox-polish') inboxPolish(el.dataset.id);
  if (action === 'inbox-quote') inboxQuoteOriginal(el.dataset.id);
  if (action === 'inbox-archive') inboxArchive(el.dataset.id);
  if (action === 'inbox-link-task') inboxLinkTask(el.dataset.id);
  if (action === 'inbox-new-task') inboxNewTask(el.dataset.id);
  if (action === 'draft-translate') draftTranslate(el.dataset.id);
  /* ── 自动化 / 任务 ── */
  if (action === 'auto-run') autoRun(el.dataset.id);
  if (action === 'auto-toggle') autoToggle(el.dataset.id, el.dataset.enabled === '1');
  if (action === 'auto-new') autoNewModal();
  if (action === 'auto-new-agent') autoAgentModal();
  if (action === 'auto-agent-create') autoAgentCreate();
  if (action === 'auto-create') autoCreate();
  if (action === 'task-new') taskNewModal();
  if (action === 'task-create') taskCreate();
  if (action === 'task-close') taskClose(el.dataset.id);
  if (action === 'support-new') supportNewModal();
  if (action === 'support-create') supportCreate();
  if (action === 'support-open') supportOpen(el.dataset.id);
  if (action === 'support-reply') supportReply(el.dataset.id);
  if (action === 'support-status') supportStatus(el.dataset.id, el.dataset.status);
  if (action === 'support-filter') { S.supportStatus = el.dataset.status; showSupport().catch(err => toast(err.message, true)); }
  if (action === 'proc-new') procNewModal();
  if (action === 'proc-create') procCreate();
  if (action === 'proc-open') procOpen(el.dataset.id);
  if (action === 'proc-calc') procCalc();
  if (action === 'proc-discover') procDiscover(el.dataset.id);
  if (action === 'proc-shortlist') procShortlist(el.dataset.id, 'shortlist');
  if (action === 'proc-plan') procShortlist(el.dataset.id, 'plan');
  if (action === 'proc-approve') procApprove(el.dataset.id, el.dataset.hash);
  if (action === 'proc-rfq') procRfq(el.dataset.id);
  if (action === 'wl-new') wlEditModal({});
  if (action === 'wl-edit') { const b = (S.wlBrands || []).find(x => x.id == el.dataset.id); wlEditModal(b || { id: el.dataset.id }); }
  if (action === 'wl-save') wlSave(el.dataset.id);
  if (action === 'wl-default') wlDefault(el.dataset.id);
  if (action === 'wl-del') wlDel(el.dataset.id);
  if (action === 'ent-grant') entGrant();
  if (action === 'fu-draft') fuDraft(el.dataset.kind, el.dataset.ref);
  if (action === 'email-quote') emailQuoteModal();
  if (action === 'email-quote-save') sendQuoteEmail();
  if (action === 'quote-doc-pdf') previewBizDocPdf(el.dataset.id, `${el.dataset.no || '单证'} 预览`, el.dataset.download === '1');
  if (action === 'quote-doc-void') quoteDocVoidModal(el.dataset.id, el.dataset.no, el.dataset.type);
  if (action === 'quote-doc-void-save') saveQuoteDocVoid(el.dataset.id);
  if (action === 'payment-confirm') paymentConfirmModal(el.dataset.id, el.dataset.amount);
  if (action === 'payment-confirm-save') savePaymentConfirm(el.dataset.id);
  if (action === 'production-start') startProduction(el.dataset.id);
  if (action === 'copy-share-link') navigator.clipboard?.writeText(el.dataset.url).then(()=>toast('链接已复制'),()=>toast('复制失败',true));
  if (action === 'send-quote') sendQuoteFlow();
  if (action === 'quote-feedback') quoteFeedbackModal();
  if (action === 'quote-feedback-save') saveQuoteFeedback();
  if (action === 'revise-quote') reviseQuoteFlow();
  if (action === 'quote-doc') quoteDocModal();
  if (action === 'quote-doc-save') saveQuoteDoc();
  if (action === 'quote-production') quoteProductionModal();
  if (action === 'quote-production-save') saveQuoteProduction();
  if (action === 'quote-add-product') quoteAddProductModal();
  if (action === 'quote-add-product-save') saveQuoteAddProduct();
  if (action === 'accept-po') acceptancePoModal();
  if (action === 'accept-po-save') saveAcceptancePo();
  if (action === 'accept-manual') acceptanceManualModal();
  if (action === 'accept-manual-save') saveAcceptanceManual();
  if (action === 'new-line' || action === 'new-product-line') addProductLine();
  if (action === 'remove-new-line') { el.closest('tr').remove(); recalcNew(); }
  if (action === 'go-products') setView('products', '商品中台');
  if (action === 'go-today') showToday().catch(err => toast(err.message, true));
  if (action === 'go-view') {
    /* 引导页入口卡片跳转：白名单映射到 showXxx，不做任意函数调度。 */
    const v = el.dataset.view;
    const go = {
      enterprises: showEnterprises, intel: showIntel, quotes: showQuotes,
      orders: showOrders, compliance: showCompliance, products: showProducts, reports: showReports,
    }[v];
    if (go) go().catch(err => toast(err.message, true));
    else toast('这个板块还没有页面', true);
  }
});

/* 脚本在 body 末尾，DOM 已就绪。标题折叠绑定必须先于 paintNav 里的同步，
   否则首次绘制时标题上还没有 .can-fold，箭头不会出现。 */
bindNavLabels();
$$('.nav').forEach(b => b.addEventListener('click', () => {
  const v = b.dataset.view;
  navDrawer(false);   // 窄屏抽屉：选中任意菜单就收起，别把人关在抽屉里
  /* 一级菜单先处理折叠，再决定去哪一页：
     点当前这条 → 只收放它自己；点别的组 → 展开它、收起其余。 */
  if (!b.classList.contains('sub')) {
    toggleNavGroup(b.dataset.group || '工具', b.dataset.view !== S.view);
  }
  if (v === 'today') showToday().catch(err => toast(err.message, true));
  if (v === 'inbox') showInbox().catch(err => toast(err.message, true));
  if (v === 'tasks') showTasks().catch(err => toast(err.message, true));
  if (v === 'support') showSupport().catch(err => toast(err.message, true));
  if (v === 'automation') showAutomation().catch(err => toast(err.message, true));
  if (v === 'agent') showAgent().catch(err => toast(err.message, true));
  if (v === 'pipeline') showPipeline().catch(err => toast(err.message, true));
  if (v === 'shipments') showShipments().catch(err => toast(err.message, true));
  if (v === 'reports') showReports().catch(err => toast(err.message, true));
  if (v === 'suppliers') showSuppliers().catch(err => toast(err.message, true));
  if (v === 'settings') showSettings().catch(err => toast(err.message, true));
  if (v === 'enterprises') showEnterprises().catch(err => toast(err.message, true));
  if (v === 'intel') showIntel().catch(err => toast(err.message, true));
  if (v === 'shows') showShows().catch(err => toast(err.message, true));
  if (v === 'playbook') showPlaybook().catch(err => toast(err.message, true));
  if (v === 'compliance') showCompliance().catch(err => toast(err.message, true));
  if (v === 'notes') showNotes().catch(err => toast(err.message, true));
  if (v === 'calendar') showCalendar().catch(err => toast(err.message, true));
  if (v === 'products') showProducts().catch(err => toast(err.message, true));
  if (v === 'public-catalog') showPublicCatalog().catch(err => toast(err.message, true));
  if (v === 'geo') showGeo().catch(err => toast(err.message, true));
  if (v === 'org') showOrg().catch(err => toast(err.message, true));
  if (v === 'documents') showDocuments().catch(err => toast(err.message, true));
  if (v === 'quotes') showQuotes().catch(err => toast(err.message, true));
  if (v === 'samples') showSamples().catch(err => toast(err.message, true));
  if (v === 'contracts') showContracts().catch(err => toast(err.message, true));
  if (v === 'invoices') showInvoices().catch(err => toast(err.message, true));
  if (v === 'payments') showPayments().catch(err => toast(err.message, true));
  if (v === 'orders') showOrders().catch(err => toast(err.message, true));
  if (v === 'approvals') showApprovals().catch(err => toast(err.message, true));
  if (v === 'data') showData().catch(err => toast(err.message, true));
  if (v === 'risks') showRisks().catch(err => toast(err.message, true));
  if (v === 'skills') showSkills().catch(err => toast(err.message, true));
  if (v === 'events') showEvents().catch(err => toast(err.message, true));
}));

$('#modal-back').addEventListener('click', e => { if (e.target.id === 'modal-back') closeModal(); });
/* 装柜表格里任何一个数字变了就重算，不必让用户去点"重新计算"。 */
document.addEventListener('change', e => {
  if (e.target && e.target.classList && e.target.classList.contains('ship-in')) shipRecalc();
  /* 客户门户的两个开关：改了立刻落库，不跟"保存"按钮捆绑 ——
     业务改完就想把链接发出去，多一步确认只会忘 */
  const p = e.target?.dataset?.portal;
  if (p === 'catalog') portalSet('catalog_id', e.target.value ? Number(e.target.value) : null);
  if (p === 'pdf') portalSet('allow_pdf', e.target.checked);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

$('#login-form').addEventListener('submit', submitLogin);
const forgotOpen = document.getElementById('forgot-open');
if (forgotOpen) forgotOpen.addEventListener('click', e => {
  e.preventDefault();
  const box = document.getElementById('forgot-box');
  box.hidden = !box.hidden;
  const fe = document.getElementById('forgot-email');
  if (!box.hidden && fe) { fe.value = fe.value || (document.getElementById('login-email').value || ''); fe.focus(); }
});
const forgotSend = document.getElementById('forgot-send');
if (forgotSend) forgotSend.addEventListener('click', submitForgot);
const registerOpen = document.getElementById('register-open');
if (registerOpen) registerOpen.addEventListener('click', e => {
  e.preventDefault();
  const box = document.getElementById('register-box');
  box.hidden = !box.hidden;
  if (!box.hidden) {
    const f = document.getElementById('forgot-box'); if (f) f.hidden = true;
    const n = document.getElementById('register-name'); if (n) n.focus();
  }
});
const registerSend = document.getElementById('register-send');
if (registerSend) registerSend.addEventListener('click', submitRegister);
const togglePw = document.getElementById('toggle-password');
if (togglePw) togglePw.addEventListener('click', () => { const p = document.getElementById('login-password'); const show = p.type === 'password'; p.type = show ? 'text' : 'password'; togglePw.textContent = show ? '隐藏' : '显示'; togglePw.setAttribute('aria-label', show ? '隐藏密码' : '显示密码'); });
bootAuth();
