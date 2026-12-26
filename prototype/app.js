const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const titles = {
  today: ['工作台', '今天'],
  pipeline: ['工作台', '商机'],
  account: ['客户', 'Leashes and Paws'],
  quote: ['报价', 'Q-2026-0148'],
  orders: ['履约', 'PO-2026-0031'],
  docs: ['履约', '单证'],
  skills: ['扩展', '技能'],
  empty: ['工作台', '模块']
};

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('err', isError);
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 2800);
}

function showScreen(id) {
  if (!titles[id]) id = 'empty';
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === `screen-${id}`));
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.nav === id));
  const [root, title] = titles[id];
  $('#crumb-root').textContent = root;
  $('#crumb-title').textContent = title;
  $('.screen-wrap').scrollTop = 0;
  closeAgent();
}

function openAccount(name) {
  if (name) {
    $('#account-name').textContent = name;
    const initials = name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    $('.logo-bubble').textContent = initials || 'PC';
  }
  showScreen('account');
}

function closeAgent() {
  $('#agent-drawer').classList.remove('open');
  $('#agent-scrim').classList.remove('show');
}

function openAgent() {
  $('#agent-drawer').classList.add('open');
  $('#agent-scrim').classList.add('show');
  setTimeout(() => $('#agent-input').focus(), 250);
}

function agentMessage(html, tools = []) {
  const wrap = document.createElement('div');
  wrap.className = 'msg agent';
  wrap.innerHTML = `<div class="msg-role">PETIN AGENT</div><p>${html}</p>${tools.length ? `<div class="msg-tools">${tools.map(t => `<span>${t}</span>`).join('')}</div>` : ''}`;
  return wrap;
}

function userMessage(text) {
  const wrap = document.createElement('div');
  wrap.className = 'msg user';
  wrap.innerHTML = `<div class="msg-role">YOU</div><p>${text}</p>`;
  return wrap;
}

function agentReply(text) {
  const t = text.toLowerCase();
  if (text.includes('找') && (text.includes('买家') || text.includes('线索'))) {
    return {
      html: `我在 GPI 里按 <b>dog leash + 美国 + retailer</b> 筛了 42 家，去掉 6 个月无动态和重复的，剩 9 家值得看。<br><br>
      1. <b>Leashes and Paws</b> · Portland · 82 分 · 已有报价<br>
      2. <b>Tailwag Supply</b> · Austin · 76 分 · 有 RFQ 记录<br>
      3. <b>Paws & Co. Retail</b> · Seattle · 71 分 · 缺联系人<br><br>
      要我把前 3 家转成线索并生成 Account brief 吗？`,
      tools: ['gpi.search_companies', 'lead.score', 'crm.upsert_lead']
    };
  }
  if (text.includes('毛利') || text.includes('报价')) {
    return {
      html: `Q-2026-0148 总成本 <b>$14,295</b>，报价 <b>$18,420</b>，毛利 <b>$4,125（22.4%）</b>。<br><br>
      主要变化：海运从 $960 涨到 $1,020（+6.4%）；TRAVEL-022 包装从 $0.18 调到 $0.21。<br><br>
      三个方案：<br>
      1. 维持价格，申请毛利例外（最快，需 Linda 批）<br>
      2. 改 40GP，省 $180，但交期 +3 天<br>
      3. TRAVEL-022 改 FOB 不含包装，毛利回到 23.8%<br><br>
      我建议 3，客户感知最小。`,
      tools: ['quote.compute', 'freight.rates', 'fx.snapshot']
    };
  }
  if (text.includes('延期') || text.includes('DYE')) {
    return {
      html: `根因：DYE-02 染料批次晚 2 天，影响 LEASH-014 的缝制排产。<br><br>
      1. <b>空运 300 pcs 赶 11/18</b>：成本 +$1,850，毛利降至 18.2%<br>
      2. <b>分批发运</b>：首批 11/18，余量 11/25，需客户确认<br>
      3. <b>整体改期 11/22</b>：不增加成本，但违反已承诺 ETD<br><br>
      建议 2：先保 11/18 的首批，再和 Maya 谈余量。要我起草邮件并锁舱吗？`,
      tools: ['production.get_timeline', 'risk.evaluate', 'quote.recompute']
    };
  }
  if (text.includes('邮件') || text.includes('Maya') || text.includes('回复')) {
    return {
      html: `草稿已生成，主题：<b>REACH report + sample ETA — Q-2026-0148</b><br><br>
      Hi Maya,<br><br>
      The REACH report for the reflective leash is attached. Samples were delivered on Oct 25; the remaining travel bags will ship with the bulk order. We can hold the quoted FOB price until Nov 15.<br><br>
      Best,<br>Scott<br><br>
      <span style="color:#6b7871">语气：简洁、先给答案；未承诺具体到货日，只承诺报价有效期。</span>`,
      tools: ['email.draft', 'docs.get', 'crm.log_activity']
    };
  }
  if (text.includes('技能')) {
    return {
      html: `按你的业务，最值得先装这 3 个：<br><br>
      1. <b>单证校验官</b>——你们 PI/CI/PL 的字段错误是高风险；<br>
      2. <b>展会线索扫描</b>——GPI 展会名单可以直接变成线索；<br>
      3. <b>汇率对冲提醒</b>——报价用美元，汇率波动直接影响毛利。<br><br>
      要我把它们加入待安装清单吗？`,
      tools: ['skills.recommend', 'tenant.policy']
    };
  }
  return {
    html: `我可以基于当前上下文继续。你能让我做三类事：<br><br>
    1. <b>查</b>：GPI 公司、历史报价、订单进度、单证状态<br>
    2. <b>算</b>：报价、毛利、CBM、柜型、汇率影响<br>
    3. <b>写</b>：客户 brief、跟进邮件、报价说明、周报<br><br>
    涉及外发、价格和单证签发时，我会先请求审批。`,
    tools: ['workspace.context']
  };
}

function askAgent(text) {
  openAgent();
  const thread = $('#agent-thread');
  thread.appendChild(userMessage(text));
  const typing = document.createElement('div');
  typing.className = 'msg agent';
  typing.innerHTML = '<div class="msg-role">PETIN AGENT</div><p style="color:#98a29b">正在查看上下文与证据…</p>';
  thread.appendChild(typing);
  thread.scrollTop = thread.scrollHeight;

  setTimeout(() => {
    const reply = agentReply(text);
    typing.replaceWith(agentMessage(reply.html, reply.tools));
    thread.scrollTop = thread.scrollHeight;
  }, 650);
}

function recalcQuote() {
  let total = 0, cost = 0;
  $$('#quote-table tbody tr').forEach(tr => {
    const qty = Number(tr.querySelector('.qty').value) || 0;
    const price = Number(tr.querySelector('.price').value) || 0;
    const unitCost = Number(tr.dataset.cost) || 0;
    const sub = qty * price;
    const rowCost = qty * unitCost;
    total += sub; cost += rowCost;
    tr.querySelector('.sub').textContent = sub.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const margin = sub > 0 ? ((sub - rowCost) / sub) * 100 : 0;
    tr.querySelector('.mg').textContent = `${margin.toFixed(1)}%`;
    tr.querySelector('.mg').style.color = margin < 20 ? 'var(--red)' : 'var(--ink)';
  });
  const margin = total > 0 ? ((total - cost) / total) * 100 : 0;
  $('#quote-total').textContent = `$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  $('#quote-cost').textContent = `$${cost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  $('#quote-margin').textContent = `${margin.toFixed(1)}%`;
  $('#quote-margin').style.color = margin < 24 ? 'var(--amber)' : 'var(--brand)';
  const bar = $('.gauge-bar i');
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, margin))}%`;
}

function approveQuote() {
  const h1 = $('#screen-quote .page-head h1');
  const pill = h1.querySelector('.pill');
  if (pill) { pill.textContent = '已提交审批'; pill.className = 'pill warn'; }
  const btn = $('#approve-quote');
  btn.textContent = '已提交 · 待 Linda';
  btn.disabled = true;
  toast('已提交审批：销售总监 Linda Zhou');
  askAgent('审批提交后，下一步该做什么？');
}

// nav
$$('.nav-item').forEach(btn => btn.addEventListener('click', () => {
  if (btn.dataset.soon) { showScreen('empty'); return; }
  showScreen(btn.dataset.nav);
}));
$$('[data-nav-target]').forEach(el => el.addEventListener('click', e => {
  e.stopPropagation();
  showScreen(el.dataset.navTarget);
}));
$$('[data-open-quote]').forEach(el => el.addEventListener('click', e => {
  e.stopPropagation();
  showScreen('quote');
}));
$$('[data-account]').forEach(el => el.addEventListener('click', e => {
  e.stopPropagation();
  openAccount(el.dataset.account);
}));

// quote
$$('#quote-table input').forEach(input => input.addEventListener('input', recalcQuote));
$('#approve-quote').addEventListener('click', approveQuote);
$('#save-quote').addEventListener('click', () => {
  toast('已保存为 v4，并记录成本快照');
  recalcQuote();
});

// agent
$('#agent-open').addEventListener('click', () => openAgent());
$('#agent-close').addEventListener('click', closeAgent);
$('#agent-scrim').addEventListener('click', closeAgent);
$$('[data-agent-preset]').forEach(el => el.addEventListener('click', e => {
  e.stopPropagation();
  askAgent(el.dataset.agentPreset);
}));
function sendAgent() {
  const input = $('#agent-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.style.height = 'auto';
  askAgent(text);
}
$('#agent-send').addEventListener('click', sendAgent);
$('#agent-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAgent(); }
});
$('#agent-input').addEventListener('input', e => {
  e.target.style.height = 'auto';
  e.target.style.height = `${Math.min(e.target.scrollHeight, 110)}px`;
});

// skills switches
$$('.skill-card .switch input').forEach(input => input.addEventListener('change', () => {
  toast(input.checked ? '技能已启用，下一次对话生效' : '技能已停用');
}));
$$('.skill-card > .btn').forEach(btn => btn.addEventListener('click', () => {
  btn.textContent = '已安装';
  btn.disabled = true;
  btn.closest('.skill-card').classList.add('installed');
  toast('已安装，等待授权');
}));

// notifications
$('#notify-btn').addEventListener('click', () => {
  toast('3 条新提醒：报价审批、染料延期、运费到期');
});

// palette
const palette = $('#palette');
const paletteInput = $('#palette-input');
function openPalette() {
  palette.classList.add('show');
  paletteInput.value = '';
  filterPalette('');
  setTimeout(() => paletteInput.focus(), 50);
}
function closePalette() { palette.classList.remove('show'); }
function filterPalette(q) {
  const query = q.trim().toLowerCase();
  $$('.palette-list button').forEach(btn => {
    btn.style.display = btn.textContent.toLowerCase().includes(query) ? '' : 'none';
  });
}
paletteInput.addEventListener('input', e => filterPalette(e.target.value));
palette.addEventListener('click', e => { if (e.target === palette) closePalette(); });
$$('.palette-list button').forEach(btn => btn.addEventListener('click', () => {
  closePalette();
  if (btn.dataset.navTarget) showScreen(btn.dataset.navTarget);
  if (btn.dataset.agentPreset) askAgent(btn.dataset.agentPreset);
}));
$('#global-search').addEventListener('click', openPalette);
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') { closePalette(); closeAgent(); }
});

// click dashboard action "看订单" etc already handled; action cards with data-open-quote
recalcQuote();
