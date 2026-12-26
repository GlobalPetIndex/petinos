import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
const { Pool } = pg;
pg.types.setTypeParser(1082, v => v);
import { runIntelBatch, collectSource } from './intel/collector.mjs';
import { previewImport, remapImport, commitImport, discardBatch, listBatches, listAccounts }
  from './import/import-service.mjs';
/* createQuote 在本文件里已有同名函数（客户报价），供应商报价用别名，
   避免"改一个报价接口结果动到另一个"这种最难查的错。 */
import {
  supplierOverview, listSuppliers, createSupplier,
  listQuotes as listSupplierQuotes, createQuote as createSupplierQuote,
  listOrders as listSupplierOrders, createOrder as createSupplierOrder,
  listPayments as listSupplierPayments, createPayment as createSupplierPayment, apDetail,
  comparableProducts, compare as compareSupplierQuotes, analyzeCompare
} from './suppliers/supplier-service.mjs';
import { renderDoc, docTitle, docKind, DOC_KINDS } from './docs/doc-templates.mjs';
/* 取图/内联单独成模块：这条链路的失败模式全是「看起来正常」，必须能被单测断言。 */
import { hydrateLinePhotos } from './docs/doc-photos.mjs';
/* 商品名清洗与 HS 归类：纯函数，单测见 app/tests/quote-fields.mjs */
import { stripChannelTag } from './lib/product-name.mjs';
import { resolveHs, buildHsMap } from './lib/hs-code.mjs';
/* 循环防呆（重复调用判据）单独成模块：只有模型真重复时才走得到，
   埋在 server.mjs 里就只能靠运气验证。单测 app/tests/agent-guard.mjs。 */
import { agentCallKey, agentDupVerdict } from './lib/agent-loop-guard.mjs';
/* 多货币：汇率算法全在 lib/fx.mjs（纯函数，单测 app/tests/fx.mjs），
   这里只负责取数、缓存、落库与单据冻结。 */
import {
  buildRates, convert as fxConvert, rateOf, freezeFx, parseFxPayload,
  normCcy, ageDays, isStale, BASE_CCY, CURRENCIES,
} from './lib/fx.mjs';
/* 地址判国家：引擎是纯函数（单测 app/tests/geo-country.mjs），
   这里只做「取字段 → 判 → 回证据」。它只给建议，写库由用户点「采纳」触发。 */
import { guessCountry, describeGuess, countryLabel, isIsoCountry, WEIGHT as GEO_WEIGHT } from './lib/geo-country.mjs';
/* GEO 可见度引擎（官网 GetCito 迁入）：7 维评分 + 提及/引用抽取（纯函数）。
   搜索补引用单独成模块 —— 这条链路失败模式全是「看起来正常」，必须能单测。 */
import { computeScores, extractMentions, normalizeCitations, recommendationPresent } from './lib/geo-visibility.mjs';
import { ground as groundGc, parseDdgHtml, parseBingHtml, resolveToken, domainOf } from './lib/geo-grounding.mjs';
/* GEO 能力提升（官网 geo_discovery.py / geo_content.py 迁入）：AI 挖掘提示词 +
   GEO 内容模板/改写。纯函数层，AI 调用复用 llmChat。 */
import { DISCOVERY_SYSTEM, buildDiscoveryPrompt, extractJson, toTrackingPrompts } from './lib/geo-discovery.mjs';
import { TEMPLATES as GC_TEMPLATES, GEN_SYSTEM, getTemplate as gcGetTemplate, buildGeneratePrompt, buildRewritePrompt, stripFences as gcStripFences } from './lib/geo-content.mjs';
/* Agent 集群名册：角色化 system prompt + 工具白名单 + 公开视图（CEO/市场/客服/采购/财务/法务/设计）。 */
import { getAgent, listAgents, agentSystemPrompt, agentToolWhitelist, rosterPublic } from './lib/agent-roster.mjs';
/* 设计大脑：产品设计 Agent 的品牌视觉/卖点/标题知识库（吸收 → 沉淀 → 进化）。 */
import { queryBrain, saveBrainEntry } from './lib/design-brain.mjs';
/* 法务政策知识库：RAG 检索（市场/品类/关键词匹配，带来源）。 */
import { searchPolicies } from './lib/legal-policy.mjs';

const PORT = Number(process.env.PETINOS_API_PORT || 7081);
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const MODEL = process.env.OLLAMA_MODEL || 'qwen3.5:35b-a3b';
const LLAMA_BASE = (process.env.LLAMA_BASE_URL || 'http://127.0.0.1:8080/v1').replace(/\/+$/, '');
const LLAMA_MODEL = process.env.LLAMA_MODEL || 'local-model';
const PROVIDER = (process.env.MODEL_PROVIDER || 'ollama').toLowerCase();
const CLOUD_BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const CLOUD_KEY = process.env.OPENAI_API_KEY || process.env.CLOUD_API_KEY || '';
const CLOUD_MODEL = process.env.CLOUD_MODEL || 'gpt-4o-mini';
const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const IS_MAC = process.platform === 'darwin';
const CHROME_BIN = process.env.CHROME_BIN || (IS_MAC ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/chromium');
const PDFTOTEXT_BIN = process.env.PDFTOTEXT_BIN || (IS_MAC ? '/opt/homebrew/bin/pdftotext' : '/usr/bin/pdftotext');
const PDFTOPPM_BIN = process.env.PDFTOPPM_BIN || (IS_MAC ? '/opt/homebrew/bin/pdftoppm' : '/usr/bin/pdftoppm');
const TESSERACT_BIN = process.env.TESSERACT_BIN || (IS_MAC ? '/opt/homebrew/bin/tesseract' : '/usr/bin/tesseract');
const TEXTUTIL_BIN = process.env.TEXTUTIL_BIN || '/usr/bin/textutil';
const PANDOC_BIN = process.env.PANDOC_BIN || '/usr/bin/pandoc';
const PUBLIC = path.join(APP_ROOT, 'public');
const PLAYBOOK_PATH = path.join(APP_ROOT, '..', 'knowledge', 'foreign-trade', 'playbook.json');
let PLAYBOOK = { categories: [], skills: [] };
try { PLAYBOOK = JSON.parse(fs.readFileSync(PLAYBOOK_PATH, 'utf8')); } catch (e) { console.error('playbook load failed', e.message); }
/* 内容工厂（pet-content-pipeline）根目录：内容营销官 Agent 的 content_* 工具在这里调 petpipe CLI。 */
const PETPIPE_HOME = process.env.PETPIPE_HOME || path.join(os.homedir(), 'Documents', 'Harness', 'pet-content-pipeline');
const PETPIPE_BIN = path.join(PETPIPE_HOME, 'petpipe');
const TARGET_MARGIN = 24;
const FLOOR_MARGIN = 20;

/* ─── 运行环境自述 ────────────────────────────────────────────────────────
 * 侧栏那个「MOCK CORE · 本地数据」是硬编码的静态文案，早就与事实脱节：
 * 线上 app.example.com 连的是真生产库，标签却还在说 mock；本地这套连的是沙箱库，
 * 却也没告诉人是沙箱。人看着错标签做判断，比没有标签更糟。
 *
 * 所以环境标签一律**从运行时的真实连接推**，不接受手写：
 *   - 数据库主机是不是本机 → 决定 local / remote
 *   - PETINOS_ENV 显式覆盖（生产 compose 里设 prod）
 * 版本号读 package.json，别再手写 v0.1 —— 那个数字从 0.4.0 起就没跟上过。
 */
/* 版本号取三层，先到先用：
   ① PETINOS_VERSION 环境变量（部署时可以钉死）
   ② ../electron/package.json —— 产品的真实版本在那边（桌面包按它打 dmg），
      本地开发树里读得到
   ③ 本目录 package.json —— 发布脚本会把真实版本写进打包后的这份，容器里只有它
   三处都不写死一个数字：写死过一次（侧栏原来的「SANDBOX v0.1」），就再没跟上来过。 */
const APP_VERSION = (() => {
  const explicit = String(process.env.PETINOS_VERSION || '').trim();
  if (explicit) return explicit;
  for (const p of [path.join(APP_ROOT, '..', 'electron', 'package.json'),
                   path.join(APP_ROOT, 'package.json')]) {
    try {
      const v = JSON.parse(fs.readFileSync(p, 'utf8')).version;
      if (v) return String(v);
    } catch { /* 下一个 */ }
  }
  return '0.0.0';
})();

const ENV_INFO = (() => {
  const host = String(process.env.PGHOST || '127.0.0.1');
  const isLocal = /^(127\.0\.0\.1|localhost|::1)$/.test(host);
  const declared = String(process.env.PETINOS_ENV || '').trim().toLowerCase();
  const name = declared || (isLocal ? 'local' : 'remote');
  return {
    name,
    label: { local: '本地沙箱库', prod: '生产库', staging: '预发布库', remote: '远端库' }[name] || '远端库',
    db_host: host,
    db_port: Number(process.env.PGPORT || 55432),
    db_name: process.env.PGDATABASE || 'petinos',
    version: APP_VERSION,
  };
})();

if (!process.env.PETINOS_APP_PASSWORD) {
  console.error('PETINOS_APP_PASSWORD missing; source sandbox/.env first');
  process.exit(1);
}

const pgPool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 55432),
  database: process.env.PGDATABASE || 'petinos',
  user: process.env.PGUSER || 'petinos_app',
  password: process.env.PETINOS_APP_PASSWORD,
  max: Number(process.env.PG_POOL_MAX || 5),
  /* 开了 RLS 之后每个已认证请求都要独占一条连接直到响应结束（见下面 68 行起的说明），
     于是"池里还剩几条"直接决定还能并发几个请求。pool 默认没有获取超时 ——
     池一满，请求就无限期挂着，既不报错也不返回，运维看到的是"网站卡住了"。
     给 10s 上限：拿不到就快速失败成 503，比无声挂死可诊断得多。 */
  connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000)
});

/* ── 租户上下文（P0-3 RLS 的应用侧一半，见 sandbox/sql/046_rls.sql）────────
 *
 * 问题：RLS 判断"这条行属于哪个租户"要靠连接上的 app.tenant_id，而这个变量是
 * **连接级**的，不是请求级的。应用是连接池共享，所以必须做到：
 *   请求开始时借一条连接 → 在它身上设租户 → 该请求所有查询都走这条连接 → 还回去前清掉。
 *
 * 三个容易出事的点，都在代码里标了：
 *  1. 还回去前必须 `set_config('app.tenant_id','',false)`。忘了清，下一个拿到这条
 *     连接的请求会继承上一个租户 —— 这不是"查不到数据"，是"看到别人的数据"。
 *  2. `tx()` 不能再从池里另借一条（新连接没有租户上下文，被当成未设上下文而放行）。
 *     改成就地开事务 / 嵌套用 SAVEPOINT。
 *  3. 276 处 `pool.query(...)` 不逐个改：下面把 pool 换成"有上下文就用上下文连接"
 *     的代理，调用点一个字都不用动。
 */
const rlsStore = new AsyncLocalStorage();
/* 默认开启，只有显式 `RLS_ENFORCE=0` 才关。
   074 把策略改成 fail-closed 之后，"没设上下文"= 一行都看不见，所以"上下文绑定"
   不能是可选项：本地以前没配这个变量，等于从来没设过上下文（只是当时策略 fail-open
   才没出事）。开关留着只为排障时临时关掉，不要靠它跑日常环境。 */
const RLS_ENFORCE = process.env.RLS_ENFORCE !== '0';

/* 请求级"连接盒子"：请求最外层建，bindTenant 往里挂，代理读它。
   为什么不用 AsyncLocalStorage.enterWith 存 client 本身：enterWith 改的是
   **当前执行帧**的上下文，在 await 调用的嵌套函数里 enterWith 之后再返回调用方，
   调用方所在的帧可能仍看不到这条连接 —— 表现就是同一条请求里有些查询带租户、
   有些查询不带（实测：/api/auth/me 的 current_setting 返回空，但其它表能查到）。
   盒子是在最外层帧建的对象，整条链共享同一个引用，赋值一定可见。 */
const rlsBox = new AsyncLocalStorage();
function heldClient() {
  const box = rlsBox.getStore();
  return box ? box.client : null;
}
/* 全局 `pool` 就是代理：有请求上下文时走那条已设租户的连接，否则原样走池。
   正因如此，下面 276 处 `pool.query(...)` 一处都不用改。 */
const pool = {
  query: (...args) => {
    const held = heldClient();
    return held ? held.query(...args) : pgPool.query(...args);
  },
  connect: (...args) => pgPool.connect(...args),
  end: (...args) => pgPool.end(...args),
};

/* ── 请求级"后设上下文"（074 fail-closed 需要的另一半）──────────────────
 *
 * 074 把策略从 `(current_tenant() IS NULL) OR tenant_id = current_tenant()`
 * 改成 `tenant_id = current_tenant()`：没设上下文的连接**一行都看不见**。
 * 于是"先查 token、再知道租户"的那些路径（登录、重置密码、邀请接受、
 * 公开报价链接）必须在拿到租户的**那一刻**补上上下文，不能等外层 handler。
 */
async function bindTenant(tenantId) {
  if (!RLS_ENFORCE || !tenantId) return null;
  const box = rlsBox.getStore();
  const tid = String(tenantId);
  const held = heldClient();
  if (held) {
    await held.query("SELECT set_config('app.tenant_id', $1, false)", [tid]);
    return held;
  }
  const client = await pgPool.connect();
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, false)", [tid]);
  } catch (e) {
    client.release(true);
    throw e;
  }
  if (box) box.client = client;
  return client;
}

/* 后台任务的租户作用域：定时器跑在请求之外，没有盒子，就必须自己开一个
   AsyncLocalStorage 作用域，否则 fail-closed 之后它是"什么都读不到"而不是"读全部"。 */
async function withTenant(tenantId, fn) {
  if (!RLS_ENFORCE || !tenantId) return fn(pool);
  const box = { client: null };
  return rlsBox.run(box, async () => {
    const client = await bindTenant(tenantId);
    try {
      return await fn(client);
    } finally {
      if (box.client) {
        try { await box.client.query("SELECT set_config('app.tenant_id', '', false)"); box.client.release(); }
        catch { box.client.release(true); }
        box.client = null;
      }
    }
  });
}

const CORS = {
  'Access-Control-Allow-Origin': 'http://127.0.0.1:7090',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-PetInOS-Role, X-PetInOS-User'
};

const ROLE_NAMES = { sales: 'Admin User', manager: 'Linda Zhou', finance: 'Grace Lin', admin: 'Admin' };
const ROLES = new Set(Object.keys(ROLE_NAMES));
const AUTH_ENFORCE = process.env.AUTH_ENFORCE === '1';
/* 本地 APP 免登录的开关。只有 Electron 打包的 sidecar 才会注入这个变量，
   且下面还要求请求来自 127.0.0.1 —— 两个条件缺一不可。云端进程即使被误配
   了这个变量，应用端口也不对公网开放，来源 IP 检查会把请求挡掉。 */
const LOCAL_AUTOLOGIN = process.env.PETINOS_LOCAL_MODE === '1';
const SESSION_COOKIE = 'petinos_session';
const PUBLIC_URL = (process.env.PETINOS_PUBLIC_URL || 'https://app.example.com').replace(/\/+$/, '');

const PERMISSION_CATALOG = [
  { key: 'org.view', label: '查看组织/成员' },
  { key: 'org.manage', label: '管理组织/账户/权限' },
  { key: 'quotes.read', label: '查看报价' },
  { key: 'quotes.write', label: '创建/编辑报价' },
  { key: 'quotes.approve', label: '审批报价' },
  { key: 'pipeline.read', label: '查看商机' },
  { key: 'pipeline.write', label: '创建/推进商机' },
  { key: 'payments.confirm', label: '财务确认到账' },
  { key: 'orders.read', label: '查看订单' },
  { key: 'orders.write', label: '编辑订单' },
  { key: 'suppliers.manage', label: '管理供应商/采购' },
  { key: 'products.read', label: '查看商品中台' },
  { key: 'products.write', label: '编辑商品/导入目录' },
  { key: 'compliance.read', label: '查看合规台账' },
  { key: 'compliance.write', label: '编辑合规/报告/审核' },
  { key: 'geo.read', label: '查看 GEO' },
  { key: 'geo.write', label: '配置/运行 GEO' },
  { key: 'notes.read', label: '查看笔记/日程' },
  { key: 'notes.write', label: '编辑笔记/日程' },
  { key: 'intel.read', label: '查看情报/企业库' },
  { key: 'intel.write', label: '采集/同步情报' },
  { key: 'settings.manage', label: '系统设置' }
];
const ALL_PERMISSIONS = PERMISSION_CATALOG.map(x => x.key);
const ROLE_PERMISSIONS = {
  admin: ALL_PERMISSIONS,
  manager: ['org.view','quotes.read','quotes.write','quotes.approve','pipeline.read','pipeline.write','orders.read','orders.write','suppliers.manage','products.read','products.write','compliance.read','compliance.write','geo.read','geo.write','notes.read','notes.write','intel.read','intel.write'],
  sales: ['quotes.read','quotes.write','pipeline.read','pipeline.write','orders.read','orders.write','products.read','products.write','geo.read','geo.write','notes.read','notes.write','intel.read'],
  finance: ['quotes.read','quotes.approve','pipeline.read','orders.read','compliance.read','notes.read','intel.read','payments.confirm','suppliers.manage']
};
function effectivePermissions(role, overrides = []) {
  const set = new Set(ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.sales);
  for (const o of overrides) { if (o.allowed) set.add(o.permission); else set.delete(o.permission); }
  return [...set];
}
function hasPermission(req, key) {
  if (req.auth?.role === 'admin') return true;
  return Boolean(req.auth?.permissions?.includes(key));
}
/* ---------------------------------------------------------------- today ---
 * 规格 5.1「今天」。唯一目标：打开就知道现在做什么。
 *
 * 三条硬约束，写在代码里而不是只写在文档里：
 *  1. 只读。这个接口不写任何表、不改任何状态；卡片只负责跳到对象页，
 *     真正的动作由人在对象页上完成。一个会自己改状态的"日报"没法被信任。
 *  2. 不读 GlobalPetIndex。企业库 / 商机雷达 / 线索池一律不参与——本模块的每一条数据
 *     都来自租户自己的报价、生产单、合规台账、日程和风险表。
 *  3. 同一对象只出现一次。客户接受报价之后，"待审批"那张卡必须消失，
 *     否则队列里会有两张卡指向同一笔生意，用户点第二张才发现已经处理过。
 *
 * 排序用规格给的公式：
 *     priority = 0.35*urgency + 0.25*amount_norm + 0.20*risk + 0.20*win_prob
 * 四个分量原样返回（`why`），因为"这张卡凭什么排在第一位"必须能解释；
 * 一个不解释的分数，用户第二天就不看了。
 */
const TODAY_LIMIT = 10;
const APPROVAL_SLA_HOURS = 24;

async function todayFeed(tenantId, who) {
  const items = [];
  const nowMs = Date.now();
  const hoursSince = (t) => (t ? (nowMs - new Date(t).getTime()) / 36e5 : 0);
  const add = (x) => items.push(x);

  /* 1) 等我审批 —— SLA 24h。admin 看全部；其他人只看 required_role 命中自己的。
        一条审批都没被指派给具体人，所以"我的"= 我的角色能批的。 */
  const appr = (await pool.query(
    `SELECT a.id, a.entity_id AS quote_id, a.gate, a.required_role, a.created_at, a.requested_by,
            q.total, q.currency, q.incoterm, q.margin_pct, q.status AS quote_status, q.valid_until,
            c.name AS company_name
       FROM petinos.approvals a
       JOIN petin_core.quotes q ON q.id = a.entity_id
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE a.tenant_id = $1 AND a.status = 'pending'
      ORDER BY a.created_at ASC LIMIT 40`, [tenantId])).rows;
  for (const r of appr) {
    if (who.role !== 'admin' && r.required_role !== who.role) continue;
    const waited = hoursSince(r.created_at);
    const overSla = waited >= APPROVAL_SLA_HOURS;
    add({
      key: `quote:${r.quote_id}`,
      kind: 'approval',
      title: '待你审批的报价',
      subject: r.company_name || r.quote_id,
      sub: [r.quote_id, r.incoterm, r.currency].filter(Boolean).join(' · '),
      amount: Number(r.total) || 0,
      currency: r.currency || '',
      entity_type: 'quote',
      entity_id: r.quote_id,
      due_at: new Date(new Date(r.created_at).getTime() + APPROVAL_SLA_HOURS * 36e5).toISOString(),
      reason: overSla
        ? `已等 ${Math.round(waited / 24)} 天，超过 ${APPROVAL_SLA_HOURS} 小时审批 SLA`
        : `已等 ${Math.max(1, Math.round(waited))} 小时`,
      risk: Number(r.margin_pct) < 20 ? 0.8 : 0.3,
      win: 0.7,
      urgency: Math.min(1, waited / APPROVAL_SLA_HOURS),
      action: { label: '去审批', view: 'approvals' },
    });
  }

  /* 2) 客户已经在等 —— 接受或提了反馈，报价却还停在 sent。
        这类最贵：钱在客户手里，时间在对手那边。 */
  const shares = (await pool.query(
    `SELECT s.quote_id, s.status, s.customer_name, s.accepted_at, s.created_at AS shared_at,
            q.total, q.currency, q.status AS quote_status, q.valid_until,
            c.name AS company_name
       FROM petinos.quote_shares s
       JOIN petin_core.quotes q ON q.id = s.quote_id
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE s.tenant_id = $1 AND s.status IN ('accepted','feedback')
      ORDER BY s.created_at DESC LIMIT 20`, [tenantId])).rows;
  for (const r of shares) {
    if (['po_confirmed', 'accepted'].includes(r.quote_status)) continue;
    const waited = hoursSince(r.accepted_at || r.shared_at);
    const accepted = r.status === 'accepted';
    add({
      key: `quote:${r.quote_id}`,
      kind: accepted ? 'accepted' : 'feedback',
      title: accepted ? '客户已接受，等你出 PO/PI' : '客户提了反馈，等你改版',
      subject: r.company_name || r.quote_id,
      sub: [r.quote_id, r.customer_name].filter(Boolean).join(' · '),
      amount: Number(r.total) || 0,
      currency: r.currency || '',
      entity_type: 'quote',
      entity_id: r.quote_id,
      due_at: null,
      reason: accepted
        ? `客户 ${Math.round(waited)} 小时前接受了这一版`
        : `客户 ${Math.round(waited)} 小时前留下反馈`,
      risk: accepted ? 0.5 : 0.6,
      win: accepted ? 0.92 : 0.6,
      urgency: Math.min(1, waited / 72),
      action: { label: accepted ? '去出单' : '去改版', view: 'quotes' },
    });
  }

  /* 2b) 报价已经停在 feedback 状态，但没有对应的 share 行 —— 早期版本改状态
        不走 share 表，只写 quotes.status。不补这一条，这类报价会从队列里
        整个消失，只在 KPI 的"待跟进"里留一个数字。同一 key 会被下一段
        去重，所以不会和 2) 重复。 */
  const fbQuotes = (await pool.query(
    `SELECT q.id, q.total, q.currency, q.created_at, c.name AS company_name
       FROM petin_core.quotes q
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE q.tenant_id = $1 AND q.status = 'feedback'
      ORDER BY q.created_at DESC LIMIT 10`, [tenantId])).rows;
  for (const r of fbQuotes) {
    const waited = hoursSince(r.created_at);
    add({
      key: `quote:${r.id}`,
      kind: 'feedback',
      title: '报价收到客户反馈，等你改版',
      subject: r.company_name || r.id,
      sub: r.id,
      amount: Number(r.total) || 0,
      currency: r.currency || '',
      entity_type: 'quote',
      entity_id: r.id,
      due_at: null,
      reason: `报价状态停在 feedback 已 ${Math.round(waited / 24) || 1} 天`,
      risk: 0.6,
      win: 0.6,
      urgency: Math.min(1, waited / 48),
      action: { label: '去改版', view: 'quotes' },
    });
  }

  /* 3) 生产单的两个门槛：已收款未开工 / 未收款却已确认。 */
  const pos = (await pool.query(
    `SELECT p.id, p.quote_id, p.payment_method, p.payment_status, p.production_status,
            p.received_amount, p.created_at,
            q.total, q.currency, c.name AS company_name
       FROM petinos.production_orders p
       LEFT JOIN petin_core.quotes q ON q.id = p.quote_id
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE p.tenant_id = $1
        AND p.production_status NOT IN ('in_production','completed','cancelled')
      ORDER BY p.created_at ASC LIMIT 20`, [tenantId])).rows;
  for (const r of pos) {
    const paid = r.payment_status === 'received';
    const waited = hoursSince(r.created_at);
    add({
      key: `production:${r.id}`,
      kind: paid ? 'start_production' : 'chase_payment',
      title: paid ? '钱已到账，可以开工' : '生产单已确认，款还没到',
      subject: r.company_name || r.quote_id || String(r.id),
      sub: [r.quote_id, r.payment_method].filter(Boolean).join(' · '),
      amount: Number(paid ? r.received_amount : r.total) || 0,
      currency: r.currency || '',
      entity_type: 'production',
      entity_id: String(r.id),
      due_at: null,
      reason: paid
        ? `到账 ${Number(r.received_amount || 0).toLocaleString('en-US')}，尚未开始生产`
        : `已等 ${Math.round(waited / 24) || 1} 天未收款，生产不能开工`,
      risk: paid ? 0.4 : 0.75,
      win: 0.85,
      urgency: Math.min(1, waited / (paid ? 48 : 168)),
      action: { label: paid ? '开始生产' : '去确认收款', view: 'orders' },
    });
  }

  /* 3b) 商机停着没动 / 到了该动手的日子 —— 规格 5.4 的停滞检测落到「今天」。
        两个触发条件合成一张卡（同一个 key，只留分最高的一张）：
          · next_action_at 到期 —— 约好了今天做，这是最该动的
          · stale_days >= 14 —— 连下一步都没写、停在原地，看板上的黄标升级成队列
        只写"停了 N 天"没用，得把"下一步是什么"摆出来：停住的原因几乎总是
        没人写下一步，那就让这句话自己显形。 */
  const staleOpps = (await pool.query(
    `SELECT id, account_name, stage, amount, currency, stale_days, next_action, next_action_at,
            CASE WHEN next_action_at IS NULL THEN NULL
                 ELSE (CURRENT_DATE - next_action_at::date) END AS action_days
       FROM petinos.v_pipeline
      WHERE tenant_id = $1 AND stage IN ('discovery','quoting','sampling','negotiating')
        AND (
          stale_days >= 14
          OR (next_action_at IS NOT NULL AND next_action_at < now() + interval '1 day')
        )
      ORDER BY stale_days DESC, amount DESC LIMIT 12`, [tenantId])).rows;
  for (const r of staleOpps) {
    const st = pipeStage(r.stage);
    const actionLate = r.action_days == null ? null : Number(r.action_days);
    const dueNow = actionLate != null && actionLate >= 0;
    add({
      key: `opportunity:${r.id}`,
      kind: 'stale',
      title: dueNow ? '商机：今天该动手了' : '商机停着没动',
      subject: r.account_name,
      sub: [st?.label,
            dueNow ? (actionLate === 0 ? '原定今天' : `原定 ${actionLate} 天前`)
                   : `${r.stale_days} 天没动作`].filter(Boolean).join(' · '),
      amount: Number(r.amount) || 0,
      currency: r.currency || '',
      entity_type: 'opportunity',
      entity_id: r.id,
      due_at: r.next_action_at || null,
      reason: dueNow
        ? (r.next_action ? `该做：${r.next_action}` : '约好的动作到期了，但没写是什么')
        : (r.next_action ? `下一步：${r.next_action}` : '没有写下一步 —— 这就是它停住的原因'),
      risk: dueNow
        ? (actionLate >= 3 ? 0.75 : 0.55)
        : (r.stale_days >= 30 ? 0.85 : 0.6),
      win: (st?.prob ?? 20) / 100,
      urgency: dueNow
        ? Math.min(1, 0.55 + (actionLate || 0) / 7)
        : Math.min(1, r.stale_days / 30),
      action: { label: dueNow ? '去做这件事' : '去推进', view: 'pipeline' },
    });
  }

  /* 3c) 船务：ETD 7 天内没订舱、已过 ETD 没开船、到港没清关、有甩柜/查验异常。
        阈值写在 v_shipment_alerts 里，这里只负责把它翻译成一句人话 ——
        同一套阈值如果在这里再写一遍，两边迟早会不同步。 */
  const shipAlerts = (await pool.query(
    `SELECT v.id, v.shipment_no, v.status, v.container_type, v.etd, v.eta, v.exception,
            v.alert_code, v.alert_level, v.days_to_etd, v.cost_total, v.currency
       FROM petinos.v_shipment_alerts v
      WHERE v.tenant_id = $1 AND v.alert_code IS NOT NULL
      ORDER BY CASE v.alert_level WHEN 'high' THEN 0 ELSE 1 END, v.etd ASC NULLS LAST
      LIMIT 12`, [tenantId])).rows;
  for (const r of shipAlerts) {
    const stage = SHIP_STAGES.find(x => x.key === r.status);
    const d = Number(r.days_to_etd);
    const reasonText = r.alert_code === 'exception'
      ? `异常：${r.exception}`
      : r.alert_code === 'etd_no_booking'
        ? `ETD ${Math.max(0, d)} 天后，还没订舱`
        : r.alert_code === 'overdue_departure'
          ? `已过 ETD ${Math.abs(Math.min(0, d))} 天仍未离港`
          : r.alert_code === 'overdue_arrival'
            ? `ETA ${r.eta || ''} 已过，仍未到港`
            : `已到港 ${r.eta || ''}，尚未清关`;
    add({
      key: `shipment:${r.id}`,
      kind: 'shipment',
      title: ALERT_LABEL[r.alert_code] || '船务需要处理',
      subject: r.shipment_no,
      sub: [r.container_type, stage?.label, r.etd ? 'ETD ' + r.etd : ''].filter(Boolean).join(' · '),
      amount: Number(r.cost_total) || 0,
      currency: r.currency || '',
      entity_type: 'shipment',
      entity_id: r.id,
      due_at: r.etd || null,
      reason: reasonText,
      risk: r.alert_level === 'high' ? 0.9 : 0.55,
      win: 0.5,
      urgency: r.alert_code === 'exception' || r.alert_code === 'overdue_departure' ? 1
        : r.alert_code === 'etd_no_booking' ? Math.min(1, Math.max(0.3, (7 - Math.max(0, d)) / 7 + 0.4))
          : 0.6,
      action: { label: '去船务', view: 'shipments' },
    });
  }

  /* 4) 合规到期 —— 30 天内进队列，已过期直接封顶。 */
  const comp = (await pool.query(
    `SELECT kind, id, ref, item_name, expiry_date, days_left, owner
       FROM petinos.v_compliance_expiry
      WHERE tenant_id = $1 AND days_left <= 30
      ORDER BY days_left ASC LIMIT 20`, [tenantId])).rows;
  for (const r of comp) {
    add({
      key: `compliance:${r.kind}:${r.id}`,
      kind: 'compliance',
      title: r.days_left < 0 ? '合规文件已过期' : '合规文件即将到期',
      subject: r.item_name || r.ref || '',
      sub: [r.kind === 'test_report' ? '检测报告' : '验厂报告', r.standard, r.owner].filter(Boolean).join(' · '),
      amount: 0,
      currency: '',
      entity_type: 'compliance',
      entity_id: String(r.id),
      due_at: r.expiry_date,
      reason: r.days_left < 0
        ? `已过期 ${Math.abs(r.days_left)} 天：${r.ref || ''}`
        : `${r.days_left} 天后到期：${r.ref || ''}`,
      risk: r.days_left < 0 ? 1 : r.days_left <= 7 ? 0.8 : 0.5,
      win: 0.5,
      urgency: r.days_left < 0 ? 1 : Math.min(1, (30 - r.days_left) / 30),
      action: { label: '去合规台账', view: 'compliance' },
    });
  }

  /* 5) 日程：今天 + 明天。
   * 只给 24 小时窗口的话，一天里大半天这一格都是空的 —— 而「明天下午三点开会」
   * 恰恰是今天就得先备料的事。所以按**日历天**取到明天结束，卡片措辞区分
   * 今天/明天/已过点，sub 里带具体时间，不让用户把明天的事当成今天的。
   * 时区前提：node 与 PG 都是 Asia/Shanghai（已实测），故 start_at::date 可直接比。 */
  const evs = (await pool.query(
    `SELECT id, title, start_at, event_type, status,
            (start_at::date - CURRENT_DATE) AS day_offset
       FROM petinos.calendar_events
      WHERE tenant_id = $1 AND status = 'open'
        AND start_at < date_trunc('day', now()) + interval '2 days'
      ORDER BY start_at ASC LIMIT 12`, [tenantId])).rows;
  for (const r of evs) {
    const late = hoursSince(r.start_at);
    const tomorrow = Number(r.day_offset) >= 1;
    const hhmm = new Date(r.start_at).toLocaleString('zh-CN',
      { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    const timeOnly = new Date(r.start_at).toLocaleTimeString('zh-CN',
      { hour: '2-digit', minute: '2-digit', hour12: false });
    /* 日程类型在库里是英文枚举（日程页也照原样显示）；但这张卡整张都是中文，
       直接吐 'meeting' 会显得像没做完。只在卡片上用中文，不动库里的值。 */
    const evType = { meeting: '会议', call: '电话', deadline: '截止', trade_show: '展会', task: '任务', other: '其他' }[r.event_type] || (r.event_type || '日程');
    add({
      key: `event:${r.id}`,
      kind: 'event',
      title: late > 0 ? '日程已过点还没关' : tomorrow ? '明天有日程' : '今天有日程',
      subject: r.title,
      sub: `${evType} · ${hhmm}`,
      amount: 0,
      currency: '',
      entity_type: 'event',
      entity_id: String(r.id),
      due_at: r.start_at,
      reason: late > 0
        ? `已过 ${Math.round(late)} 小时，还没关掉`
        : tomorrow
          ? `明天 ${timeOnly} 开始，今天先备`
          : `${Math.max(0, Math.round(-late))} 小时后开始`,
      risk: 0.3,
      win: 0.4,
      /* 明天的日程让位给今天的事：0.35 低于所有当日卡，配比吃紧时先被挤出去的是它。 */
      urgency: late > 0 ? 1 : tomorrow ? 0.35 : Math.max(0.3, Math.min(0.9, 1 - -late / 24)),
      action: { label: '去日程', view: 'calendar' },
    });
  }

  /* 6) 订单节点 —— 离交货还有几天，比"生产到哪了"更容易变成客户电话。
        只看还没出运的：已出运/已收货/已取消的不该占今天的注意力。 */
  const ORDERS_WINDOW_DAYS = 21;
  const ords = (await pool.query(
    `SELECT o.id, o.po_no, o.status, o.amount, o.currency, o.progress, o.etd,
            (o.etd - CURRENT_DATE) AS days_left,
            c.name AS company_name,
            p.production_status, p.payment_status
       FROM petin_core.orders o
       LEFT JOIN petin_core.companies c ON c.id = o.company_id
       /* 一个订单可能有多条生产单（重下、改单），取最新一条，别让行数翻倍 */
       LEFT JOIN LATERAL (
         SELECT production_status, payment_status
           FROM petinos.production_orders
          WHERE order_id = o.id AND tenant_id = o.tenant_id
          ORDER BY id DESC LIMIT 1) p ON true
      WHERE o.tenant_id = $1
        AND o.etd IS NOT NULL
        AND o.status NOT IN ('shipped','received','cancelled','closed')
        AND o.etd <= CURRENT_DATE + $2::int
      ORDER BY o.etd ASC LIMIT 20`, [tenantId, ORDERS_WINDOW_DAYS])).rows;
  for (const r of ords) {
    const d = Number(r.days_left);
    const late = d < 0;
    const progress = Number(r.progress) || 0;
    add({
      key: `order:${r.id}`,
      kind: 'order',
      title: late ? '过了 ETD 还没出货' : d === 0 ? '今天开船' : '临近开船',
      subject: r.company_name || r.id,
      sub: [r.po_no, `进度 ${progress}%`, r.production_status || ''].filter(Boolean).join(' · '),
      amount: Number(r.amount) || 0,
      currency: r.currency || '',
      entity_type: 'order',
      entity_id: r.id,
      due_at: r.etd ? new Date(r.etd).toISOString() : null,
      reason: late
        ? `ETD 已过 ${-d} 天，进度还停在 ${progress}%`
        : d === 0
          ? `今天就是 ETD，进度 ${progress}%`
          : `距 ETD 还有 ${d} 天，进度 ${progress}%`,
      risk: late ? 0.9 : progress < 50 ? 0.6 : 0.35,
      win: 0.8,
      urgency: late ? 1 : Math.max(0.3, 1 - d / ORDERS_WINDOW_DAYS),
      action: { label: '去订单', view: 'orders' },
    });
  }

  /* 打分：先算 amount_norm（相对本次队列最大金额），再按公式合成。 */
  const maxAmount = items.reduce((m, x) => Math.max(m, x.amount || 0), 0);
  for (const x of items) {
    const amountNorm = maxAmount > 0 ? (x.amount || 0) / maxAmount : 0;
    x.why = {
      urgency: +x.urgency.toFixed(3),
      amountNorm: +amountNorm.toFixed(3),
      risk: +x.risk.toFixed(3),
      win: +x.win.toFixed(3),
    };
    x.priority = +(0.35 * x.urgency + 0.25 * amountNorm + 0.2 * x.risk + 0.2 * x.win).toFixed(4);
  }

  /* 去重 + 配比 + 截断：同一 key 只留分最高的一张（约束 3）。
     另外按类型限流 —— 合规台账一次能塞二十条到期项，如果不限，队列会变成
     一张"合规清单"，用户就再也不会把它当"今天做什么"来看。同一类型最多
     2 张（审批 3 张），保证队列始终是混合的。 */
  const KIND_CAP = { approval: 3, compliance: 2, event: 2, feedback: 2, accepted: 2, start_production: 2, chase_payment: 2, stale: 2, shipment: 2, order: 2 };
  const seen = new Set();
  const used = new Map();
  let droppedDup = 0;
  let droppedCap = 0;
  const queue = items
    .sort((a, b) => b.priority - a.priority)
    .filter((x) => {
      if (seen.has(x.key)) { droppedDup++; return false; }   // 同一对象只留一张
      const cap = KIND_CAP[x.kind] ?? 2;
      const n = used.get(x.kind) || 0;
      if (n >= cap) { droppedCap++; return false; }          // 同一类型不占满队列
      seen.add(x.key); used.set(x.kind, n + 1);
      return true;
    })
    .slice(0, TODAY_LIMIT);

  /* 日程保底：日程天生 amount=0，四个因子里「金额」那 25% 结构性地拿 0 分，
     队列一挤满就必然被金额大的单子顶出去（实测 17 条候选里它排第 11）。
     可「明天下午三点开会」恰恰是漏不得的事，所以窗口内确有日程却一条都没
     进榜时，用最早的一条替换掉榜尾最低分的那张，只换 1 条。
     被替换的仍然计入 capped，前端那句「配比移出 N 条」才不会说话不实。 */
  if (!queue.some((x) => x.kind === 'event')) {
    const firstEv = items
      .filter((x) => x.kind === 'event')
      .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
    if (firstEv && queue.length >= TODAY_LIMIT) {
      queue.pop();
      queue.push(firstEv);
      queue.sort((a, b) => b.priority - a.priority);
      droppedCap++;
    }
  }

  /* KPI 条 —— 规格点名的四个。回款按币种分组，不跨币种相加。 */
  const k = (await pool.query(
    `SELECT
       (SELECT count(*)::int FROM petin_core.quotes
         WHERE tenant_id=$1 AND status IN ('sent','feedback')) AS followup,
       (SELECT count(*)::int FROM petin_core.quotes
         WHERE tenant_id=$1 AND status IN ('draft','revising','pending_approval')) AS quoting,
       (SELECT count(*)::int FROM petinos.production_orders
         WHERE tenant_id=$1 AND production_status IN ('ready','in_production')) AS producing,
       (SELECT count(*)::int FROM petinos.approvals
         WHERE tenant_id=$1 AND status='pending' AND ($2 = 'admin' OR required_role = $2)) AS awaiting_me,
       (SELECT COALESCE(json_agg(t), '[]'::json) FROM (
          SELECT q.currency, sum(p.received_amount)::numeric AS amount
            FROM petinos.production_orders p JOIN petin_core.quotes q ON q.id = p.quote_id
           WHERE p.tenant_id=$1 AND p.payment_received_at >= date_trunc('month', now())
           GROUP BY q.currency) t) AS month_paid`, [tenantId, who.role])).rows[0];

  /* 风险雷达：未关闭的风险，按"影响金额 × 时间"降序（规格 5.1 第 4 条）。 */
  const radar = (await pool.query(
    `SELECT r.id, r.entity_type, r.entity_id, r.code, r.severity, r.reason, r.created_at,
            q.total, q.currency, c.name AS company_name
       FROM petinos.risk_alerts r
       LEFT JOIN petin_core.quotes q
              ON r.entity_type = 'quote' AND q.id = r.entity_id AND q.tenant_id = r.tenant_id
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE r.tenant_id = $1 AND r.status = 'open'
      ORDER BY CASE r.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
               COALESCE(q.total, 0) DESC, r.created_at DESC
      LIMIT 8`, [tenantId])).rows;

  const activity = (await pool.query(
    `SELECT id, aggregate_type, aggregate_id, type, actor, created_at
       FROM petinos.events WHERE tenant_id = $1 ORDER BY id DESC LIMIT 8`, [tenantId])).rows;

  return {
    generatedAt: new Date().toISOString(),
    forRole: who.role,
    kpi: {
      followup: k.followup, quoting: k.quoting, producing: k.producing,
      awaitingMe: k.awaiting_me, monthPaid: k.month_paid,
    },
    queue,
    radar,
    activity,
    /* 让前端能诚实地显示"队列里没有东西"而不是显示一个空白页：
       四个计数分别告诉用户是"真没事"、"有候选但被合并"还是"被配比挤掉"。 */
    counts: {
      candidates: items.length,
      shown: queue.length,
      merged: droppedDup,
      capped: droppedCap,
    },
  };
}

/* ------------------------------------------------------------ 商机 Pipeline ---
 * 规格 5.4。看板五列（发现 / 报价中 / 打样 / 谈判 / 已成交），lost 是移出看板的结果。
 *
 * 三条产品约束全部在服务端强制，前端只是镜子：
 *   1. 阶段闸门：报价前要有询盘/需求，打样前要有报价，赢单前要有 PO/PI + 原因。
 *      这不是表单校验，是防止销售把阶段当备忘录用——阶段一动，报表里的
 *      加权金额和成单率就跟着动，脏数据会一路污染到"今天"的排序。
 *   2. 金额加权：amount × probability；probability 空就回落到阶段默认值，
 *      这样改默认概率不会把历史商机一起改写。
 *   3. 停滞：7/14/30 天没动作分别标低/中/高，并作为「今天」的候选。
 *
 * 金额一律按币种分组，不做折算——折算要汇率快照，那是规格 5.6 报价 Studio 的事。
 */
const PIPE_STAGES = [
  { key: 'discovery',   label: '发现',   prob: 10, hint: '还没问清需求' },
  { key: 'quoting',     label: '报价中', prob: 30, hint: '已出价，等客户回' },
  { key: 'sampling',    label: '打样',   prob: 45, hint: '样品在产或在途' },
  { key: 'negotiating', label: '谈判',   prob: 65, hint: '价格/条款在磨' },
  { key: 'won',         label: '已成交', prob: 100, hint: '有 PO/PI' },
];
const PIPE_STAGE_KEYS = PIPE_STAGES.map(s => s.key);
const PIPE_OPEN_STAGES = ['discovery', 'quoting', 'sampling', 'negotiating'];
const LOST_REASONS = ['price', 'delivery', 'certification', 'payment', 'relationship', 'other'];
const LOST_REASON_LABEL = { price: '价格', delivery: '交期', certification: '认证', payment: '付款', relationship: '关系', other: '其他' };
const PIPE_EDITABLE = ['account_name', 'country', 'country_code', 'amount', 'currency', 'probability',
  'score', 'score_reason', 'requirements', 'requirement_fields', 'next_action', 'next_action_at',
  'quote_id', 'quote_amount', 'sample_status', 'po_no', 'order_id', 'owner_id', 'source'];

function pipeStage(key) { return PIPE_STAGES.find(s => s.key === key) || null; }
function pipeProb(row) {
  return row.probability === null || row.probability === undefined ? (pipeStage(row.stage)?.prob ?? 0) : Number(row.probability);
}

/* 闸门只回答一件事：从 from 到 to，还差哪些字段。返回空数组即放行。 */
function pipeGate(o, to) {
  const missing = [];
  const hasText = v => String(v || '').trim().length > 0;
  const hasQuote = o.quote_id || Number(o.quote_amount || 0) > 0;
  if (to === 'quoting' && !hasText(o.requirements)) {
    missing.push({ field: 'requirements', label: '询盘/需求', hint: '报价前必须先有一条询盘或需求，否则价格没有依据' });
  }
  if ((to === 'sampling' || to === 'negotiating' || to === 'won') && !hasQuote) {
    missing.push({ field: 'quote_amount', label: '报价金额', hint: '打样 / 谈判 / 赢单之前必须已经出过报价' });
  }
  if (to === 'sampling' && !hasText(o.sample_status)) {
    missing.push({ field: 'sample_status', label: '样品状态', hint: '进入打样要写清样品是申请、在产还是在途' });
  }
  if (to === 'won') {
    if (!hasText(o.po_no) && !o.order_id) missing.push({ field: 'po_no', label: 'PO / PI 号', hint: '赢单前必须有客户 PO 或 PI，没单据的赢单会在对账时爆掉' });
    if (!o.won_reason) missing.push({ field: 'won_reason', label: '赢单原因', hint: '价格 / 交期 / 认证 / 付款 / 关系 / 其他，必填' });
  }
  if (to === 'lost' && !LOST_REASONS.includes(String(o.lost_reason || ''))) {
    missing.push({ field: 'lost_reason', label: '丢单原因', hint: '价格 / 交期 / 认证 / 付款 / 关系 / 其他，必填' });
  }
  return missing;
}

function pipeStaleLevel(staleDays, stage) {
  if (stage === 'won' || stage === 'lost') return null;
  if (staleDays >= 30) return 'high';
  if (staleDays >= 14) return 'medium';
  if (staleDays >= 7) return 'low';
  return null;
}

function pipeShape(r) {
  const st = pipeStage(r.stage) || { label: r.stage, prob: 0 };
  const stale = Number(r.stale_days || 0);
  return {
    id: r.id,
    account_name: r.account_name,
    country: r.country || '',
    country_code: (r.country_code || '').trim(),
    company_id: r.company_id || null,
    stage: r.stage,
    stage_label: st.label,
    amount: Number(r.amount || 0),
    currency: (r.currency || 'USD').trim(),
    probability: pipeProb(r),
    weighted_amount: Number(r.weighted_amount || 0),
    score: r.score === null || r.score === undefined ? null : Number(r.score),
    score_reason: r.score_reason || '',
    requirements: r.requirements || '',
    next_action: r.next_action || '',
    next_action_at: r.next_action_at,
    quote_id: r.quote_id || null,
    quote_amount: r.quote_amount === null || r.quote_amount === undefined ? null : Number(r.quote_amount),
    po_no: r.po_no || '',
    owner_id: r.owner_id || null,
    owner_name: r.owner_name || '',
    source: r.source || '',
    lost_reason: r.lost_reason || '',
    won_reason: r.won_reason || '',
    stale_days: stale,
    stale_level: pipeStaleLevel(stale, r.stage),
    last_activity_at: r.last_activity_at,
    stage_entered_at: r.stage_entered_at,
    closed_at: r.closed_at,
    gate_next: (() => {
      const i = PIPE_STAGE_KEYS.indexOf(r.stage);
      const next = r.stage === 'lost' ? 'discovery' : PIPE_STAGE_KEYS[i + 1] || null;
      return next ? { stage: next, label: pipeStage(next)?.label || next, missing: pipeGate(r, next) } : null;
    })(),
  };
}

function sumByCurrency(rows, field) {
  const m = new Map();
  for (const r of rows) {
    const v = Number(r[field] || 0);
    if (!v) continue;
    const c = (r.currency || 'USD').trim();
    m.set(c, (m.get(c) || 0) + v);
  }
  return [...m.entries()]
    .map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
    .sort((a, b) => b.amount - a.amount);
}

function pipeBoard(items) {
  return PIPE_STAGES.map(s => {
    const rows = items.filter(x => x.stage === s.key);
    return {
      key: s.key, label: s.label, prob: s.prob, hint: s.hint,
      count: rows.length,
      amount: sumByCurrency(rows, 'amount'),
      weighted: sumByCurrency(rows, 'weighted_amount'),
    };
  });
}

async function pipelineList(who, query = {}) {
  const where = ['o.tenant_id = $1'];
  const args = [who.tenantId];
  if (query.owner) { args.push(String(query.owner)); where.push(`o.owner_id = $${args.length}`); }
  if (query.country) { args.push(String(query.country).toUpperCase().slice(0, 2)); where.push(`upper(trim(o.country_code)) = $${args.length}`); }
  if (query.q) {
    args.push(`%${String(query.q).toLowerCase()}%`);
    where.push(`(lower(o.account_name) LIKE $${args.length} OR lower(o.requirements) LIKE $${args.length} OR lower(o.next_action) LIKE $${args.length})`);
  }
  if (query.mine === '1') { args.push(who.userId); where.push(`o.owner_id = $${args.length}`); }

  const rows = (await pool.query(
    `SELECT o.*, u.name AS owner_name
       FROM petinos.v_pipeline o
       LEFT JOIN petinos.users u ON u.id = o.owner_id
      WHERE ${where.join(' AND ')}
      ORDER BY o.weighted_amount DESC, o.stale_days DESC
      LIMIT 500`, args)).rows.map(pipeShape);

  const open = rows.filter(x => PIPE_OPEN_STAGES.includes(x.stage));
  const won = rows.filter(x => x.stage === 'won');
  const lost = rows.filter(x => x.stage === 'lost');
  const stale = open.filter(x => x.stale_level);

  const owners = [...new Map(rows.filter(r => r.owner_id).map(r => [r.owner_id, r.owner_name || r.owner_id])).entries()]
    .map(([id, name]) => ({ id, name }));
  const countries = [...new Set(rows.map(r => (r.country_code || '').trim()).filter(Boolean))].sort();

  return {
    forRole: who.role,
    stages: pipeBoard(rows),
    items: rows,
    open, won, lost,
    summary: {
      open: open.length,
      openAmount: sumByCurrency(open, 'amount'),
      weighted: sumByCurrency(open, 'weighted_amount'),
      wonCount: won.length,
      wonAmount: sumByCurrency(won, 'amount'),
      lostCount: lost.length,
      lostAmount: sumByCurrency(lost, 'amount'),
      staleCount: stale.length,
      stale14: stale.filter(x => x.stale_days >= 14).length,
      staleHigh: stale.filter(x => x.stale_level === 'high').length,
      avgScore: open.length ? Math.round(open.reduce((s, x) => s + (x.score || 0), 0) / open.filter(x => x.score !== null).length || 0) : 0,
      winRate: (won.length + lost.length) ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
      lostReasons: LOST_REASONS.map(k => ({ key: k, label: LOST_REASON_LABEL[k], count: lost.filter(x => x.lost_reason === k).length })).filter(x => x.count),
    },
    filters: { owners, countries, stages: PIPE_STAGES },
  };
}

async function pipelineDetail(who, id) {
  const r = (await pool.query(
    `SELECT o.*, u.name AS owner_name
       FROM petinos.v_pipeline o LEFT JOIN petinos.users u ON u.id = o.owner_id
      WHERE o.id = $1 AND o.tenant_id = $2`, [id, who.tenantId])).rows[0];
  if (!r) throw Object.assign(new Error('opportunity not found'), { status: 404 });
  const events = (await pool.query(
    `SELECT type, payload, actor, created_at FROM petinos.events
      WHERE tenant_id = $1 AND aggregate_type = 'opportunity' AND aggregate_id = $2
      ORDER BY created_at DESC LIMIT 20`, [who.tenantId, id])).rows;
  const row = pipeShape(r);
  /* 详情弹窗要能直接改派，所以成员清单跟着详情一起给 ——
     filters.owners 只有"已经挂着商机的人"，没接到商机的人选不到，不能拿来当改派名单。 */
  const members = (await pool.query(
    `SELECT id, name, email, role FROM petinos.users
      WHERE tenant_id = $1 AND status = 'active' ORDER BY name`, [who.tenantId])).rows;
  return { opportunity: row, events, stages: PIPE_STAGES, gate: { next: row.gate_next }, members };
}

/* 负责人必须指向本租户的真实成员。演示模式的 actor 是 demo-admin 这种伪 id，
   直接写进 owner_id 会撞外键；宁可留空显示"未指派"，也不要塞一个不存在的 id。 */
async function resolvePipeOwner(who, wanted) {
  const cand = wanted || who.userId || null;
  if (!cand) return null;
  const r = await pool.query('SELECT id FROM petinos.users WHERE id=$1 AND tenant_id=$2', [cand, who.tenantId]);
  return r.rowCount ? cand : null;
}

async function pipelineCreate(who, input) {
  const accountName = String(input.account_name || '').trim();
  if (!accountName) throw Object.assign(new Error('客户名称必填'), { status: 400 });
  const currency = normCurrency(input.currency);
  const amount = Number(input.amount || 0);
  if (!Number.isFinite(amount) || amount < 0) throw Object.assign(new Error('金额必须是非负数'), { status: 400 });
  const stage = PIPE_STAGE_KEYS.includes(input.stage) ? input.stage : 'discovery';

  /* 同一客户还开着商机时先拦一下 —— 不是硬唯一键（一个客户可以有多条商机线），
     而是提醒"你要不要接着推那一条"。force=1 可越过。 */
  if (!input.force) {
    const dup = (await pool.query(
      `SELECT id, stage FROM petinos.opportunities
        WHERE tenant_id = $1 AND lower(account_name) = lower($2) AND stage <> 'lost'
        ORDER BY created_at DESC LIMIT 1`, [who.tenantId, accountName])).rows[0];
    if (dup) {
      return { duplicate: true, existing: { id: dup.id, stage: dup.stage, stage_label: pipeStage(dup.stage)?.label || dup.stage } };
    }
  }

  const id = 'opp-' + crypto.randomBytes(5).toString('hex');
  const ownerId = await resolvePipeOwner(who, input.owner_id);
  await pool.query(
    `INSERT INTO petinos.opportunities
       (id, tenant_id, account_name, country, country_code, company_id, stage, amount, currency,
        probability, score, score_reason, requirements, next_action, next_action_at,
        quote_id, quote_amount, po_no, owner_id, source, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
    [id, who.tenantId, accountName, String(input.country || ''), input.country_code ? String(input.country_code).toUpperCase().slice(0, 2) : null,
     input.company_id || null, stage, amount, currency,
     Number.isFinite(Number(input.probability)) && input.probability !== '' && input.probability !== null ? Number(input.probability) : null,
     Number.isFinite(Number(input.score)) && input.score !== '' && input.score !== null ? Number(input.score) : null,
     String(input.score_reason || ''), String(input.requirements || ''), String(input.next_action || ''),
     input.next_action_at || null, input.quote_id || null,
     input.quote_amount === undefined || input.quote_amount === null || input.quote_amount === '' ? null : Number(input.quote_amount),
     String(input.po_no || ''), ownerId, String(input.source || 'manual'), who.email || who.name || '']);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'opportunity',$2,'opportunity.created',$3,$4)`,
    [who.tenantId, id, JSON.stringify({ account_name: accountName, amount, currency, stage }), who.email || who.name || who.role]);
  return pipelineDetail(who, id);
}

async function pipelineUpdate(who, id, input) {
  const cur = (await pool.query('SELECT * FROM petinos.opportunities WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('opportunity not found'), { status: 404 });

  const sets = [];
  const args = [id, who.tenantId];
  let ownerChange = null;
  for (const f of PIPE_EDITABLE) {
    if (!(f in input)) continue;
    let v = input[f];
    if (f === 'amount' || f === 'quote_amount') { v = v === null || v === '' ? null : Number(v); if (v !== null && (!Number.isFinite(v) || v < 0)) throw Object.assign(new Error(`${f} 必须是非负数`), { status: 400 }); }
    if (f === 'probability' || f === 'score') { v = v === null || v === '' ? null : Number(v); if (v !== null && (v < 0 || v > 100)) throw Object.assign(new Error(`${f} 必须在 0–100 之间`), { status: 400 }); }
    if (f === 'currency') { v = normCurrency(v); }
    if (f === 'account_name') { v = String(v).trim(); if (!v) throw Object.assign(new Error('客户名称不能为空'), { status: 400 }); }
    if (f === 'country_code') { v = v ? String(v).toUpperCase().slice(0, 2) : null; }
    /* 改派：给空 = 收回为未指派；给了人就必须是本租户的成员。
       不能沿用 resolvePipeOwner 的"查不到就静默留空"—— 那会让 UI 上看着像转成功了，
       实际商机掉在地上没人管。新建商机仍走宽松版（演示账号的伪 id 不该挡住建单）。 */
    if (f === 'owner_id') {
      const raw = v === null || v === undefined ? '' : String(v).trim();
      v = raw ? await resolvePipeOwner(who, raw) : null;
      if (raw && !v) throw Object.assign(new Error('负责人不在本租户的成员里'), { status: 400 });
      const prevOwner = cur.owner_id || null;
      if (v !== prevOwner) ownerChange = { from: prevOwner, to: v };
    }
    if (f === 'next_action_at') { v = v || null; }
    args.push(v);
    sets.push(`${f} = $${args.length}`);
  }
  if (!sets.length) return pipelineDetail(who, id);
  sets.push('updated_at = now()', 'last_activity_at = now()');
  await pool.query(`UPDATE petinos.opportunities SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  const actor = who.email || who.name || who.role || '';
  /* owner_id 一律不进笼统的 updated —— 变了有 owner_changed 专记，没变则无话可说。
     否则时间线上会飘出一堆"更新字段 owner_id"却看不出任何动作的空事件。 */
  const fields = Object.keys(input).filter(k => PIPE_EDITABLE.includes(k) && k !== 'owner_id');
  if (fields.length) {
    await pool.query(
      `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
       VALUES ($1,'opportunity',$2,'opportunity.updated',$3,$4)`,
      [who.tenantId, id, JSON.stringify({ fields }), actor]);
  }
  if (ownerChange) {
    const ids = [ownerChange.from, ownerChange.to].filter(Boolean);
    const names = ids.length ? (await pool.query(
      'SELECT id, name FROM petinos.users WHERE tenant_id=$1 AND id = ANY($2::text[])',
      [who.tenantId, ids])).rows : [];
    const nm = x => (names.find(n => n.id === x) || {}).name || '';
    await pool.query(
      `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
       VALUES ($1,'opportunity',$2,'opportunity.owner_changed',$3,$4)`,
      [who.tenantId, id, JSON.stringify({
        from_user_id: ownerChange.from || null, from_name: nm(ownerChange.from),
        to_user_id: ownerChange.to || null, to_name: nm(ownerChange.to),
      }), actor]);
  }
  return pipelineDetail(who, id);
}

/* 阶段迁移。给 force 也没用 —— 闸门不是"提示"，是拒绝。 */
async function pipelineMove(who, id, input) {
  const cur = (await pool.query('SELECT * FROM petinos.opportunities WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('opportunity not found'), { status: 404 });
  const to = String(input.stage || '');
  if (![...PIPE_STAGE_KEYS, 'lost'].includes(to)) throw Object.assign(new Error('未知阶段：' + to), { status: 400 });
  if (to === cur.stage) return pipelineDetail(who, id);

  const merged = { ...cur };
  for (const f of ['requirements', 'po_no', 'won_reason', 'lost_reason', 'quote_id', 'quote_amount', 'sample_status', 'order_id']) {
    if (f in input) merged[f] = input[f];
  }
  const missing = pipeGate(merged, to);
  if (missing.length) {
    throw Object.assign(new Error(`还差 ${missing.length} 项才能进入「${pipeStage(to)?.label || '丢单'}」：${missing.map(m => m.label).join('、')}`), {
      status: 409, missing, from: cur.stage, to,
    });
  }
  if (to === 'lost' && !LOST_REASONS.includes(String(merged.lost_reason || ''))) {
    throw Object.assign(new Error('丢单原因不合规'), { status: 400 });
  }

  const sets = ['stage = $3', 'stage_entered_at = now()', 'last_activity_at = now()', 'updated_at = now()',
    'closed_at = ' + (to === 'won' || to === 'lost' ? 'now()' : 'NULL')];
  const args = [id, who.tenantId, to];
  for (const f of ['requirements', 'po_no', 'won_reason', 'lost_reason', 'quote_id', 'quote_amount', 'sample_status', 'order_id']) {
    if (!(f in input)) continue;
    args.push(f === 'quote_amount' ? (input[f] === null || input[f] === '' ? null : Number(input[f])) : input[f]);
    sets.push(`${f} = $${args.length}`);
  }
  await pool.query(`UPDATE petinos.opportunities SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'opportunity',$2,'opportunity.stage_changed',$3,$4)`,
    [who.tenantId, id, JSON.stringify({ from: cur.stage, to, reason: to === 'lost' ? merged.lost_reason : to === 'won' ? merged.won_reason : '' }), who.email || who.name || who.role]);
  const d = await pipelineDetail(who, id);
  return { ...d, moved: { from: cur.stage, to } };
}

/* ------------------------------------------------------------ 船务 Shipments ---
 * 规格 5.10。七个状态一条链：planning → booked → stuffed → departed → arrived →
 * cleared → delivered（cancelled 出链）。
 *
 * 三个判断放在服务端，理由是它们都会真的花错钱：
 *   1. 装柜容量：CBM 超过柜型标称容量不是提示，是装不进去，要当场算出需要几个柜；
 *   2. 状态闸门：没有订舱号不能算已订舱，没有实际离港日不能算已离港；
 *   3. 风险：ETD ≤7 天还没订舱、已过 ETD 仍未开船、有异常（甩柜/查验）——
 *      这三类在库里算好，前端和「今天」共用一份阈值。
 *
 * 舱位容量取标称值，不预先打折（20GP 33.2 / 40GP 67.7 / 40HQ 76.4 CBM）。
 * 实际能装多少取决于箱子堆法，那是业务判断，不该写死在代码里冒充事实。
 */
const SHIP_STAGES = [
  { key: 'planning', label: '计划', hint: '还没订舱' },
  { key: 'booked', label: '已订舱', hint: '有 SO / 截关日' },
  { key: 'stuffed', label: '已装柜', hint: '箱数与体积已确认' },
  { key: 'departed', label: '已离港', hint: 'ATD' },
  { key: 'arrived', label: '已到港', hint: 'ATA' },
  { key: 'cleared', label: '已清关', hint: '清关完成日' },
  { key: 'delivered', label: '已派送', hint: '签收日' },
];
const SHIP_STAGE_KEYS = SHIP_STAGES.map(s => s.key);
const ALERT_LABEL = {
  exception: '船务异常（甩柜/查验/延误）',
  overdue_departure: '已过 ETD 仍未离港',
  etd_no_booking: 'ETD 7 天内仍未订舱',
  overdue_arrival: '已过 ETA 仍未到港',
  clearance_pending: '到港 14 天仍未清关',
};
const CONTAINER_SPEC = {
  '20GP': { cbm: 33.2, payload: 28000 },
  '40GP': { cbm: 67.7, payload: 26000 },
  '40HQ': { cbm: 76.4, payload: 26000 },
  '45HQ': { cbm: 86.0, payload: 27000 },
  LCL: { cbm: null, payload: null },
  AIR: { cbm: null, payload: null },
};
const SHIP_EDITABLE = ['shipment_no', 'order_id', 'quote_id', 'mode', 'container_type', 'booking_no', 'so_no',
  'carrier', 'forwarder', 'pol', 'pod', 'etd', 'eta', 'atd', 'ata', 'cut_off', 'docs_cut_off',
  'cleared_at', 'delivered_at', 'freight', 'surcharges', 'insurance', 'dest_charges', 'currency',
  'exception', 'notes'];
/* 提单相关六列不在 SHIP_EDITABLE 里，这是有意的。
   放单要过两道闸（已离港、尾款是否收讫），如果它只是 PATCH 的一个普通字段，
   任何一次顺手保存都能把 bl_released_at 写上去，闸门等于没有。
   所以放单只走 POST /api/shipments/:id/bl-release，更正只走 PATCH /api/shipments/:id/bl。 */

/* 三类提单是三种货权，混在一起谈"放单"没有意义：
   original 正本 —— 凭纸面放货，寄丢了就是货权纠纷，所以必须留快递单号；
   telex   电放 —— 发货人出保函给船司，目的港凭身份放货，不出纸面，无需快递；
   seaway  海运单 —— 不是物权凭证、不可转让，通常随单电邮。 */
const BL_TYPES = [
  { key: 'original', label: '正本提单', hint: '三正三副，寄出即交出纸面货权，必须记快递公司与单号' },
  { key: 'telex', label: '电放提单', hint: '凭电放保函放货，不出纸面，不必记快递' },
  { key: 'seaway', label: '海运单', hint: '非物权凭证、不可转让，通常随单电邮' },
];
const BL_TYPE_LABEL = Object.fromEntries(BL_TYPES.map(t => [t.key, t.label]));
const BL_STATE_LABEL = { none: '未放单', released: '已放单 · 待签收', received: '客户已签收' };
/* 这三类条款都是"放单之前该到账"的。到港后 / 收货后付款的期次不拦 ——
   拦了就等于逼业务去系统外点一下"已放单"，留痕反而更差。 */
const BL_PAID_BEFORE_TRIGGERS = ['pi_confirmed', 'before_shipment', 'bl_copy'];

/* 装柜计算：箱数优先由「数量 / 每箱数量」推出，没有每箱数量才用报上来的箱数。
   这样工厂只给一个总数量也能算，给了箱数就以箱数为准（工厂的装箱单更可信）。 */
function shipCalc(input = {}) {
  const type = String(input.container_type || '').toUpperCase();
  const spec = CONTAINER_SPEC[type] || null;
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  let cartons = 0, cbm = 0, weight = 0;
  const detail = rawLines.map((l, i) => {
    const qty = Number(l.qty || 0);
    const per = Number(l.qty_per_carton || 0);
    const c = Number(l.cbm_per_carton || 0);
    const w = Number(l.gross_kg_per_carton || 0);
    const cartonsLine = per > 0 ? Math.ceil(qty / per) : Number(l.cartons || 0);
    cartons += cartonsLine;
    cbm += cartonsLine * c;
    weight += cartonsLine * w;
    return {
      line_no: i + 1,
      sku: l.sku || '',
      cartons: cartonsLine,
      cartons_source: per > 0 ? 'computed' : 'given',
      cbm: Math.round(cartonsLine * c * 1000) / 1000,
      gross_weight: Math.round(cartonsLine * w * 100) / 100,
    };
  });
  const capacity = spec?.cbm || null;
  const containers = capacity ? Math.max(1, Math.ceil(cbm / capacity)) : null;
  const totalCapacity = capacity && containers ? capacity * containers : null;
  return {
    container_type: type,
    capacity_cbm: capacity,
    payload_kg: spec?.payload || null,
    cartons,
    cbm: Math.round(cbm * 1000) / 1000,
    gross_weight: Math.round(weight * 100) / 100,
    containers,
    utilization_pct: totalCapacity ? Math.round((cbm / totalCapacity) * 1000) / 10 : null,
    cbm_per_container: containers ? Math.round((cbm / containers) * 1000) / 1000 : null,
    over_one_container: capacity ? cbm > capacity : false,
    payload_ok: spec?.payload && containers ? weight <= spec.payload * containers : null,
    detail,
  };
}

function shipGate(s, to) {
  const missing = [];
  const has = v => String(v || '').trim().length > 0;
  if (to === 'booked') {
    if (!has(s.booking_no)) missing.push({ field: 'booking_no', label: '订舱号 / SO', hint: '没有订舱号就不算订舱完成' });
    if (!has(s.container_type)) missing.push({ field: 'container_type', label: '柜型', hint: '20GP / 40GP / 40HQ / LCL / AIR' });
    if (!s.etd) missing.push({ field: 'etd', label: 'ETD', hint: '预计离港日是后面所有风险判定的基准' });
  }
  if (to === 'stuffed') {
    if (!s.container_type) missing.push({ field: 'container_type', label: '柜型', hint: '装柜前必须有柜型' });
    if (!(Number(s.cbm) > 0 || Number(s.packages) > 0)) missing.push({ field: 'cbm', label: '箱数或体积', hint: '装柜要能说出装了多少箱、多少方' });
  }
  if (to === 'departed' && !s.atd) missing.push({ field: 'atd', label: '实际离港日 ATD', hint: '没有实际离港日就不算离港' });
  if (to === 'arrived' && !s.ata) missing.push({ field: 'ata', label: '实际到港日 ATA', hint: '没有到港日就不算到港' });
  if (to === 'cleared' && !s.cleared_at) missing.push({ field: 'cleared_at', label: '清关完成日', hint: '清关完成才能进派送' });
  if (to === 'delivered' && !s.delivered_at) missing.push({ field: 'delivered_at', label: '签收日', hint: '签收日是这条链的终点' });
  return missing;
}

/* 本地日历日（不是 UTC 日）。放单/签收这类日期是给人看、给纠纷用的，
   早晨 8 点前用 toISOString() 会得到昨天，那是错的。 */
function localDay(d = new Date()) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/* 提单状态由两个日期派生，不额外存一个"状态列"。
   存了就要和日期对表，早晚会出现"状态说已签收、签收日为空"这种自相矛盾的行。 */
function blShape(r) {
  const type = String(r.bl_type || '');
  const releasedAt = r.bl_released_at ? String(r.bl_released_at).slice(0, 10) : null;
  const receivedAt = r.bl_received_at ? String(r.bl_received_at).slice(0, 10) : null;
  const state = receivedAt ? 'received' : releasedAt ? 'released' : 'none';
  const since = d => Math.round((new Date(localDay()) - new Date(d)) / 86400000);
  return {
    state,
    state_label: BL_STATE_LABEL[state],
    no: r.bl_no || '',
    type,
    type_label: BL_TYPE_LABEL[type] || '',
    courier: r.bl_courier || '',
    tracking: r.bl_tracking || '',
    released_at: releasedAt,
    received_at: receivedAt,
    days_since_release: releasedAt ? since(releasedAt) : null,
    days_since_received: receivedAt ? since(receivedAt) : null,
    /* 正本已寄出但还没签收 —— 这是最需要有人盯的窗口：
       快递可能丢、可能卡在客户前台，30 天后再说"没收到"就难查了。 */
    awaiting_receipt: state === 'released' && type === 'original',
  };
}

function shipShape(r) {
  const st = SHIP_STAGES.find(s => s.key === r.status) || { label: r.status };
  const cost = Number(r.freight || 0) + Number(r.surcharges || 0) + Number(r.insurance || 0) + Number(r.dest_charges || 0);
  const cbm = Number(r.cbm || 0);
  const nextIdx = SHIP_STAGE_KEYS.indexOf(r.status) + 1;
  const nextStage = r.status === 'delivered' || r.status === 'cancelled' ? null : SHIP_STAGE_KEYS[nextIdx] || null;
  return {
    id: r.id,
    shipment_no: r.shipment_no,
    order_id: r.order_id || null,
    quote_id: r.quote_id || null,
    mode: r.mode,
    container_type: r.container_type || '',
    booking_no: r.booking_no || '',
    so_no: r.so_no || '',
    carrier: r.carrier || '',
    forwarder: r.forwarder || '',
    pol: r.pol || '',
    pod: r.pod || '',
    etd: r.etd, eta: r.eta, atd: r.atd, ata: r.ata,
    cut_off: r.cut_off, docs_cut_off: r.docs_cut_off,
    cleared_at: r.cleared_at, delivered_at: r.delivered_at,
    status: r.status,
    status_label: st.label,
    packages: Number(r.packages || 0),
    cbm,
    gross_weight: Number(r.gross_weight || 0),
    freight: Number(r.freight || 0),
    surcharges: Number(r.surcharges || 0),
    insurance: Number(r.insurance || 0),
    dest_charges: Number(r.dest_charges || 0),
    cost_total: cost,
    cost_per_cbm: cbm > 0 ? Math.round((cost / cbm) * 100) / 100 : null,
    currency: (r.currency || 'USD').trim(),
    exception: r.exception || '',
    exception_at: r.exception_at || null,
    notes: r.notes || '',
    bl: blShape(r),
    alert_code: r.alert_code || null,
    alert_level: r.alert_level || null,
    alert_label: r.alert_code ? (ALERT_LABEL[r.alert_code] || r.alert_code) : null,
    days_to_etd: r.days_to_etd === undefined ? null : r.days_to_etd,
    next_stage: nextStage ? { stage: nextStage, label: SHIP_STAGES.find(s => s.key === nextStage)?.label || nextStage, missing: shipGate(r, nextStage) } : null,
    created_at: r.created_at,
  };
}

async function shipmentsList(who, query = {}) {
  const where = ['s.tenant_id = $1'];
  const args = [who.tenantId];
  if (query.status) { args.push(String(query.status)); where.push(`s.status = $${args.length}`); }
  if (query.q) {
    args.push(`%${String(query.q).toLowerCase()}%`);
    where.push(`(lower(s.shipment_no) LIKE $${args.length} OR lower(s.booking_no) LIKE $${args.length} OR lower(s.carrier) LIKE $${args.length} OR lower(s.pol || s.pod) LIKE $${args.length})`);
  }
  const rows = (await pool.query(
    `SELECT s.*, a.alert_code, a.alert_level, a.days_to_etd
       FROM petinos.shipments s
       LEFT JOIN petinos.v_shipment_alerts a ON a.id = s.id
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(s.etd, '2999-12-31') ASC, s.created_at DESC
      LIMIT 300`, args)).rows.map(shipShape);

  const active = rows.filter(r => !['delivered', 'cancelled'].includes(r.status));
  const costByCur = (list) => {
    const m = new Map();
    for (const r of list) { const c = r.currency; m.set(c, (m.get(c) || 0) + r.cost_total); }
    return [...m.entries()].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
  };
  return {
    forRole: who.role,
    items: rows,
    stages: SHIP_STAGES.map(s => ({ key: s.key, label: s.label, count: rows.filter(r => r.status === s.key).length })),
    summary: {
      active: active.length,
      inTransit: rows.filter(r => ['departed'].includes(r.status)).length,
      alerts: rows.filter(r => r.alert_code).length,
      alertsHigh: rows.filter(r => r.alert_level === 'high').length,
      cost: costByCur(active),
      cbm: Math.round(active.reduce((s, r) => s + r.cbm, 0) * 1000) / 1000,
      overdue: rows.filter(r => r.alert_code === 'overdue_departure' || r.alert_code === 'overdue_arrival').length,
    },
  };
}

async function shipmentDetail(who, id) {
  const r = (await pool.query(
    `SELECT s.*, a.alert_code, a.alert_level, a.days_to_etd
       FROM petinos.shipments s LEFT JOIN petinos.v_shipment_alerts a ON a.id = s.id
      WHERE s.id = $1 AND s.tenant_id = $2`, [id, who.tenantId])).rows[0];
  if (!r) throw Object.assign(new Error('shipment not found'), { status: 404 });
  const lines = (await pool.query('SELECT * FROM petinos.shipment_lines WHERE shipment_id = $1 ORDER BY line_no', [id])).rows
    .map(l => ({ ...l, qty: Number(l.qty), cartons: Number(l.cartons), qty_per_carton: Number(l.qty_per_carton), cbm_per_carton: Number(l.cbm_per_carton), gross_kg_per_carton: Number(l.gross_kg_per_carton) }));
  const events = (await pool.query(
    `SELECT type, payload, actor, created_at FROM petinos.events
      WHERE tenant_id = $1 AND aggregate_type = 'shipment' AND aggregate_id = $2
      ORDER BY created_at DESC LIMIT 20`, [who.tenantId, id])).rows;
  const row = shipShape(r);
  /* 尾款状态跟船务详情一起返回：放单弹窗第一眼就要看到"还有多少没收到"，
     否则人会在点了放单、被 409 拦下之后才知道要看付款计划。 */
  const blPay = await shipmentBlPayCheck(who.tenantId, row.order_id);
  return { shipment: row, bl_pay: blPay, bl_types: BL_TYPES, lines, events, stages: SHIP_STAGES, calc: shipCalc({ container_type: row.container_type, lines }), gate: { next: row.next_stage } };
}

async function shipmentReplaceLines(who, id, lines) {
  const ship = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!ship) throw Object.assign(new Error('shipment not found'), { status: 404 });
  const list = Array.isArray(lines) ? lines : [];
  await pool.query('DELETE FROM petinos.shipment_lines WHERE shipment_id=$1', [id]);
  let no = 0;
  for (const l of list) {
    no += 1;
    await pool.query(
      `INSERT INTO petinos.shipment_lines (tenant_id, shipment_id, line_no, sku, description, qty, cartons, qty_per_carton, cbm_per_carton, gross_kg_per_carton)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [who.tenantId, id, no, String(l.sku || ''), String(l.description || ''), Number(l.qty || 0), Number(l.cartons || 0),
       Number(l.qty_per_carton || 0), Number(l.cbm_per_carton || 0), Number(l.gross_kg_per_carton || 0)]);
  }
  /* 合计值由明细重算，不允许手填 —— 手填的 cbm 和箱数对不上时，
     利用率会显示得很好看，柜子照样装不进去。 */
  const calc = shipCalc({ container_type: ship.container_type, lines: list });
  await pool.query('UPDATE petinos.shipments SET packages=$3, cbm=$4, gross_weight=$5, updated_at=now() WHERE id=$1 AND tenant_id=$2',
    [id, who.tenantId, calc.cartons, calc.cbm, calc.gross_weight]);
  return calc;
}

async function shipmentCreate(who, input) {
  const mode = ['sea', 'air', 'rail', 'express', 'land'].includes(input.mode) ? input.mode : 'sea';
  const containerType = String(input.container_type || '').toUpperCase();
  if (containerType && !(containerType in CONTAINER_SPEC)) throw Object.assign(new Error('柜型只能是 20GP/40GP/40HQ/45HQ/LCL/AIR'), { status: 400 });
  const d = new Date();
  const stamp = d.toISOString().slice(0, 10).replace(/-/g, '');
  const seq = (await pool.query(`SELECT count(*)::int AS n FROM petinos.shipments WHERE tenant_id=$1 AND created_at::date = current_date`, [who.tenantId])).rows[0].n + 1;
  const id = 'shp-' + crypto.randomBytes(4).toString('hex');
  const shipmentNo = String(input.shipment_no || '').trim() || `SHP-${stamp}-${String(seq).padStart(2, '0')}`;
  await pool.query(
    `INSERT INTO petinos.shipments
       (id, tenant_id, shipment_no, order_id, quote_id, mode, container_type, booking_no, so_no,
        carrier, forwarder, pol, pod, etd, eta, cut_off, docs_cut_off, freight, surcharges,
        insurance, dest_charges, currency, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
    [id, who.tenantId, shipmentNo, input.order_id || null, input.quote_id || null, mode, containerType,
     String(input.booking_no || ''), String(input.so_no || ''), String(input.carrier || ''), String(input.forwarder || ''),
     String(input.pol || ''), String(input.pod || ''), input.etd || null, input.eta || null, input.cut_off || null, input.docs_cut_off || null,
     Number(input.freight || 0), Number(input.surcharges || 0), Number(input.insurance || 0), Number(input.dest_charges || 0),
     normCurrency(input.currency), String(input.notes || ''), who.email || who.name || '']);
  if (Array.isArray(input.lines) && input.lines.length) await shipmentReplaceLines(who, id, input.lines);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'shipment',$2,'shipment.created',$3,$4)`,
    [who.tenantId, id, JSON.stringify({ shipment_no: shipmentNo, mode, container_type: containerType }), who.email || who.name || who.role]);
  return shipmentDetail(who, id);
}

async function shipmentUpdate(who, id, input) {
  const cur = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('shipment not found'), { status: 404 });
  const sets = [];
  const args = [id, who.tenantId];
  for (const f of SHIP_EDITABLE) {
    if (!(f in input)) continue;
    let v = input[f];
    if (['freight', 'surcharges', 'insurance', 'dest_charges'].includes(f)) {
      v = Number(v || 0);
      if (!Number.isFinite(v) || v < 0) throw Object.assign(new Error(`${f} 必须是非负数`), { status: 400 });
    }
    if (f === 'container_type') { v = String(v || '').toUpperCase(); if (v && !(v in CONTAINER_SPEC)) throw Object.assign(new Error('未知柜型'), { status: 400 }); }
    if (f === 'currency') { v = normCurrency(v); }
    if (['etd', 'eta', 'atd', 'ata', 'cut_off', 'docs_cut_off', 'cleared_at', 'delivered_at'].includes(f)) v = v || null;
    if (f === 'exception') {
      v = String(v || '');
      // 异常从无到有要打时间戳，风险按它算 SLA
      if (v && !cur.exception) sets.push(`exception_at = now()`);
      if (!v) sets.push(`exception_at = NULL`);
    }
    args.push(v);
    sets.push(`${f} = $${args.length}`);
  }
  if (Array.isArray(input.lines)) await shipmentReplaceLines(who, id, input.lines);
  if (!sets.length) return shipmentDetail(who, id);
  sets.push('updated_at = now()');
  await pool.query(`UPDATE petinos.shipments SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  return shipmentDetail(who, id);
}

async function shipmentMove(who, id, input) {
  const cur = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('shipment not found'), { status: 404 });
  const to = String(input.status || '');
  if (![...SHIP_STAGE_KEYS, 'cancelled'].includes(to)) throw Object.assign(new Error('未知状态：' + to), { status: 400 });
  if (to === cur.status) return shipmentDetail(who, id);
  const merged = { ...cur };
  for (const f of ['booking_no', 'container_type', 'etd', 'atd', 'ata', 'cleared_at', 'delivered_at']) {
    if (f in input) merged[f] = input[f];
  }
  const missing = shipGate(merged, to);
  if (missing.length) {
    throw Object.assign(new Error(`还差 ${missing.length} 项才能进入「${SHIP_STAGES.find(s => s.key === to)?.label || to}」：${missing.map(m => m.label).join('、')}`), { status: 409, missing, from: cur.status, to });
  }
  /* 验货闸：判了不通过就不许离港。
     这是全流程里唯一一道真正拦住"货有问题还发走"的门 —— 返工复验通过、或者客户
     书面让步接收，两条正路都必须在系统里留下痕迹才放行；不给 force 后门，
     否则等于没有这道门。 */
  if (to === 'departed' && merged.order_id) {
    const qc = await inspectionQc(who.tenantId, merged.order_id);
    if (qc.blocking) {
      throw Object.assign(
        new Error(`验货不通过不能离港：${qc.note}。要么整改后复验通过，要么记一笔客户书面让步接收再发`),
        { status: 409, code: 'inspection_failed', from: cur.status, to, pay: { inspection: qc.latest } });
    }
  }
  const sets = ['status = $3', 'stage_entered_at = now()', 'updated_at = now()'];
  const args = [id, who.tenantId, to];
  for (const f of ['booking_no', 'container_type', 'etd', 'atd', 'ata', 'cleared_at', 'delivered_at']) {
    if (!(f in input)) continue;
    args.push(input[f] || null);
    sets.push(`${f} = $${args.length}`);
  }
  await pool.query(`UPDATE petinos.shipments SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'shipment',$2,'shipment.status_changed',$3,$4)`,
    [who.tenantId, id, JSON.stringify({ from: cur.status, to }), who.email || who.name || who.role]);
  const d = await shipmentDetail(who, id);
  return { ...d, moved: { from: cur.status, to } };
}

/* ── 提单放单留痕 ────────────────────────────────────────────────────────
 *
 * 这段代码要回答的是一个很具体的争执：尾款收齐、业务把正本提单寄出，
 * 三个月后客户说没收到。系统必须能当场说出三件事 ——
 * 什么时候寄的、寄给谁的哪个快递单号、客户哪天签收的。
 * 所以放单不是一个布尔开关，而是一次带证据的动作。
 *
 * 两道闸都放在服务端，因为两道都是"会在现实里花错钱"的判断：
 *   1. 未离港不能放单：提单是已装船提单，没有 ATD 就没有提单可放；
 *   2. 放单前该到账的期次未收清要显式确认：款单对流。
 *      终归有 OA 客户、有老板点头先放单的情况，所以给 confirm_unpaid，
 *      但强放会把未收金额一起写进事件，事后翻得出来。
 */
async function shipmentBlPayCheck(tenantId, orderId) {
  const base = { has_order: false, has_schedule: false, blocking: false, total: 0, paid: 0, unpaid: 0, currency: '', items: [], note: '' };
  if (!orderId) return { ...base, note: '这张船务没有挂订单，系统判断不了"尾款该不该在放单前到账"' };
  const order = (await pool.query(
    'SELECT id, amount, currency FROM petin_core.orders WHERE id=$1 AND tenant_id=$2', [orderId, tenantId])).rows[0];
  if (!order) return { ...base, note: '关联的订单已不存在，无法核对尾款' };
  const currency = String(order.currency || 'USD').trim();
  const items = await recomputeSchedule(tenantId, orderId);
  if (!items.length) {
    const paid = Number((await pool.query(
      `SELECT COALESCE(SUM(amount),0) AS s FROM petinos.receipts WHERE tenant_id=$1 AND order_id=$2`,
      [tenantId, orderId])).rows[0].s);
    const total = Number(order.amount || 0);
    return {
      ...base, has_order: true, total: round2(total), paid: round2(paid),
      unpaid: round2(total - paid), currency,
      note: `这张单没有付款计划，只能看整单收了多少（${currency} ${round2(paid)} / ${round2(total)}），判断不了尾款条款`,
    };
  }
  const live = items.filter(x => x.status !== 'waived');
  const gate = live.filter(x => BL_PAID_BEFORE_TRIGGERS.includes(x.trigger) && x.status !== 'paid');
  return {
    has_order: true, has_schedule: true,
    blocking: gate.length > 0,
    total: round2(live.reduce((s, x) => s + Number(x.amount), 0)),
    paid: round2(live.reduce((s, x) => s + Number(x.paid_amount), 0)),
    unpaid: round2(gate.reduce((s, x) => s + (Number(x.amount) - Number(x.paid_amount)), 0)),
    currency,
    items: gate.map(x => ({ seq: x.seq, label: x.label, trigger: x.trigger, triggerLabel: x.triggerLabel, balance: x.balance })),
    note: gate.length ? `放单前应到账的期次还有 ${gate.length} 期没收清` : '',
  };
}

/* 日期只收 YYYY-MM-DD，且必须是真的日期（2026-02-30 这种要拦下来）。
   放单日与签收日是事后唯一凭据，让它静默变成 null 或非法值都不可接受。 */
function isoDay(v, label) {
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw Object.assign(new Error(`${label}必须是 YYYY-MM-DD 格式的日期`), { status: 400 });
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw Object.assign(new Error(`${label}不是有效日期：${s}`), { status: 400 });
  }
  return s;
}

const dbToday = async () => (await pool.query('SELECT current_date::text AS d')).rows[0].d;

async function shipmentBlRelease(who, id, input = {}) {
  const cur = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('shipment not found'), { status: 404 });
  if (cur.status === 'cancelled') throw Object.assign(new Error('已取消的船务不能放单'), { status: 409 });
  if (cur.bl_released_at) {
    throw Object.assign(new Error(`这张船务已经放过单了（提单号 ${cur.bl_no}，放单日 ${String(cur.bl_released_at).slice(0, 10)}）。改单请用「更正放单信息」，不要重复放单`), { status: 409 });
  }
  const stageIdx = SHIP_STAGE_KEYS.indexOf(cur.status);
  if (stageIdx < SHIP_STAGE_KEYS.indexOf('departed') || !cur.atd) {
    throw Object.assign(
      new Error('还没到「已离港」，不能放单：提单是已装船提单，没有实际离港日就没有提单可放。先把 ATD 记上并推进到已离港'),
      { status: 409, code: 'bl_not_departed', from: cur.status, missing: [{ field: 'atd', label: '实际离港日 ATD', hint: '提单是已装船提单，先记 ATD 并推进到「已离港」' }] });
  }
  const type = String(input.bl_type || '').trim();
  if (!BL_TYPE_LABEL[type]) {
    throw Object.assign(new Error(`提单类型只能是「正本 / 电放 / 海运单」三种，收到的是「${type || '空'}」`), { status: 400, allowed: BL_TYPES });
  }
  const blNo = String(input.bl_no || '').trim();
  if (!blNo) throw Object.assign(new Error('提单号必填 —— 客户、货代、目的港海关认的是提单号，不是我们的船务号'), { status: 400 });
  const today = await dbToday();
  const releasedAt = isoDay(input.bl_released_at || today, '放单日期');
  if (releasedAt > today) throw Object.assign(new Error(`放单日期 ${releasedAt} 晚于今天 ${today} —— 还没发生的事不能先记上`), { status: 400 });
  const atd = cur.atd ? String(cur.atd).slice(0, 10) : null;
  if (atd && releasedAt < atd) throw Object.assign(new Error(`放单日期 ${releasedAt} 早于实际离港日 ${atd} —— 船没开不可能有提单`), { status: 400 });
  const courier = String(input.bl_courier || '').trim();
  const tracking = String(input.bl_tracking || '').trim();
  if (type === 'original' && !(courier && tracking)) {
    throw Object.assign(new Error('正本提单必须记快递公司与快递单号：客户三个月后说没收到，能拿出来证明"寄过"的只有这两个字段'), { status: 400 });
  }
  const pay = await shipmentBlPayCheck(who.tenantId, cur.order_id);
  if (pay.blocking && !input.confirm_unpaid) {
    const lines = pay.items.map(x => `第 ${x.seq} 期「${x.label}」还差 ${pay.currency} ${x.balance}`).join('；');
    throw Object.assign(
      new Error(`放单前应到账的款还没收清（合计 ${pay.currency} ${pay.unpaid}）：${lines}。确实要先放单，请勾选"已知尾款未收，仍放单"`),
      { status: 409, code: 'bl_unpaid', pay });
  }
  await pool.query(
    `UPDATE petinos.shipments
        SET bl_no=$3, bl_type=$4, bl_released_at=$5, bl_courier=$6, bl_tracking=$7, updated_at=now()
      WHERE id=$1 AND tenant_id=$2`,
    [id, who.tenantId, blNo, type, releasedAt, courier, tracking]);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'shipment',$2,'shipment.bl_released',$3,$4)`,
    [who.tenantId, id, JSON.stringify({
      bl_no: blNo, bl_type: type, released_at: releasedAt, courier, tracking,
      pay_check: pay.has_schedule ? 'schedule' : pay.has_order ? 'no_schedule' : 'no_order',
      unpaid: pay.unpaid, currency: pay.currency, unlocked_by_confirm: !!pay.blocking,
    }), who.email || who.name || who.role]);
  return { ...(await shipmentDetail(who, id)), bl_pay: await shipmentBlPayCheck(who.tenantId, cur.order_id) };
}

async function shipmentBlReceive(who, id, input = {}) {
  const cur = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('shipment not found'), { status: 404 });
  if (!cur.bl_released_at) {
    throw Object.assign(new Error('这张船务还没放单，不能记签收 —— 签收的前提是先有寄出记录'), { status: 409, code: 'bl_not_released' });
  }
  const released = String(cur.bl_released_at).slice(0, 10);
  const today = await dbToday();
  const at = isoDay(input.bl_received_at || today, '签收日期');
  if (at > today) throw Object.assign(new Error(`签收日期 ${at} 晚于今天 ${today}`), { status: 400 });
  if (at < released) throw Object.assign(new Error(`签收日期 ${at} 早于放单日期 ${released}`), { status: 400 });
  await pool.query('UPDATE petinos.shipments SET bl_received_at=$3, updated_at=now() WHERE id=$1 AND tenant_id=$2', [id, who.tenantId, at]);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'shipment',$2,'shipment.bl_received',$3,$4)`,
    [who.tenantId, id, JSON.stringify({ bl_no: cur.bl_no, received_at: at, courier: cur.bl_courier, tracking: cur.bl_tracking }),
      who.email || who.name || who.role]);
  return shipmentDetail(who, id);
}

/* 更正已放的单（提单号写错、快递单号抄错）。不允许用这个接口"补"放单记录，
   否则闸门可以被绕过；真要撤回放错的那一次，走 revoke。 */
async function shipmentBlUpdate(who, id, input = {}) {
  const cur = (await pool.query('SELECT * FROM petinos.shipments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('shipment not found'), { status: 404 });
  if (!cur.bl_released_at) {
    throw Object.assign(new Error('这张船务还没放单。放单要走「登记放单」（那里会核对尾款），不能用更正接口补记'), { status: 409, code: 'bl_not_released' });
  }
  if (input.revoke) {
    await pool.query(
      `UPDATE petinos.shipments SET bl_no='', bl_type='', bl_released_at=NULL, bl_courier='', bl_tracking='', bl_received_at=NULL, updated_at=now()
        WHERE id=$1 AND tenant_id=$2`, [id, who.tenantId]);
    await pool.query(
      `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
       VALUES ($1,'shipment',$2,'shipment.bl_revoked',$3,$4)`,
      [who.tenantId, id, JSON.stringify({
        bl_no: cur.bl_no, bl_type: cur.bl_type, released_at: cur.bl_released_at ? String(cur.bl_released_at).slice(0, 10) : null,
        received_at: cur.bl_received_at ? String(cur.bl_received_at).slice(0, 10) : null, reason: String(input.reason || '').slice(0, 200),
      }), who.email || who.name || who.role]);
    return shipmentDetail(who, id);
  }
  const today = await dbToday();
  const sets = [], args = [id, who.tenantId];
  const push = (f, v) => { args.push(v); sets.push(`${f} = $${args.length}`); };
  if ('bl_no' in input) {
    const v = String(input.bl_no || '').trim();
    if (!v) throw Object.assign(new Error('提单号不能置空 —— 要撤掉整条放单记录请用撤回'), { status: 400 });
    push('bl_no', v);
  }
  if ('bl_type' in input) {
    const v = String(input.bl_type || '').trim();
    if (!BL_TYPE_LABEL[v]) throw Object.assign(new Error(`提单类型只能是「正本 / 电放 / 海运单」三种`), { status: 400, allowed: BL_TYPES });
    push('bl_type', v);
  }
  if ('bl_courier' in input) push('bl_courier', String(input.bl_courier || '').trim());
  if ('bl_tracking' in input) push('bl_tracking', String(input.bl_tracking || '').trim());
  const atd = cur.atd ? String(cur.atd).slice(0, 10) : null;
  let released = cur.bl_released_at ? String(cur.bl_released_at).slice(0, 10) : null;
  if ('bl_released_at' in input) {
    released = isoDay(input.bl_released_at, '放单日期');
    if (released > today) throw Object.assign(new Error(`放单日期 ${released} 晚于今天 ${today}`), { status: 400 });
    if (atd && released < atd) throw Object.assign(new Error(`放单日期 ${released} 早于实际离港日 ${atd}`), { status: 400 });
    push('bl_released_at', released);
  }
  if ('bl_received_at' in input) {
    if (input.bl_received_at === null || input.bl_received_at === '') {
      push('bl_received_at', null);           // 签收记错了要能撤掉
    } else {
      const at = isoDay(input.bl_received_at, '签收日期');
      if (at > today) throw Object.assign(new Error(`签收日期 ${at} 晚于今天 ${today}`), { status: 400 });
      if (released && at < released) throw Object.assign(new Error(`签收日期 ${at} 早于放单日期 ${released}`), { status: 400 });
      push('bl_received_at', at);
    }
  }
  if (!sets.length) return shipmentDetail(who, id);
  sets.push('updated_at = now()');
  await pool.query(`UPDATE petinos.shipments SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'shipment',$2,'shipment.bl_updated',$3,$4)`,
    [who.tenantId, id, JSON.stringify(Object.fromEntries(Object.entries(input).filter(([k]) => k.startsWith('bl_')))), who.email || who.name || who.role]);
  return shipmentDetail(who, id);
}

/* 币种一律先校验再接受。之前几处写的是 slice(0,3) 再校验，
   "RMB1" 会被静默截成 "RMB" 存进去 —— 单据上就出现了一个不存在的币种。 */
function normCurrency(v, fallback = 'USD') {
  const raw = v === undefined || v === null || v === '' ? fallback : v;
  const c = String(raw).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw Object.assign(new Error('币种必须是三位字母代码（如 USD / EUR / CNY）'), { status: 400 });
  return c;
}

/* 单据币种只允许三种。
   报价单与生产单会走汇率折算，多一个没配汇率的币种就会让整条链断在半路，
   所以在入口就挡掉，而不是等数据库 CHECK 报 500。 */
function normDocCurrency(v, fallback = 'USD') {
  const c = normCurrency(v, fallback);
  if (!CURRENCIES.includes(c)) {
    throw Object.assign(new Error(`单据币种只支持 ${CURRENCIES.join(' / ')}，收到 ${c}`), { status: 400 });
  }
  return c;
}

/* ─── 汇率 ────────────────────────────────────────────────────────────────
 * 三层来源，优先级从高到低：
 *   ① 手工钉住（fx_manual，财务锁汇 / 合同汇率）
 *   ② 实时抓取（fx_rates 里最新的那条）
 *   ③ 库内最后一条（抓取失败时用它，并带 stale 标记）
 *
 * 抓不到汇率**绝不挡住出单**，但也绝不静默按 1:1 —— freezeFx() 缺汇率直接抛错。
 */
const fxState = {
  rates: new Map(), meta: new Map(), manual: new Map(),
  as_of: null, source: '', loaded: false, error: '', checked_at: null,
};

async function loadFx() {
  const fetched = (await pool.query(
    `SELECT base_ccy, quote_ccy, rate, as_of, source FROM (
       SELECT DISTINCT ON (base_ccy, quote_ccy) base_ccy, quote_ccy, rate, as_of, source
         FROM petinos.fx_rates
        ORDER BY base_ccy, quote_ccy, as_of DESC, id DESC) t`
  )).rows;
  const manual = (await pool.query(
    'SELECT base_ccy, quote_ccy, rate, updated_at, note FROM petinos.fx_manual'
  )).rows;

  /* 手工值放后面，buildRates 里同向 key 会被后者覆盖 —— 锁汇就是要盖掉抓取值。 */
  const rows = [
    ...fetched.map(r => ({ base: r.base_ccy, quote_ccy: r.quote_ccy, rate: r.rate })),
    ...manual.map(r => ({ base: r.base_ccy, quote_ccy: r.quote_ccy, rate: r.rate })),
  ];

  const meta = new Map();
  let asOf = null;
  for (const r of fetched) {
    const a = normCcy(r.base_ccy), b = normCcy(r.quote_ccy);
    meta.set(`${a}->${b}`, { as_of: r.as_of, source: r.source });
    if (!asOf || (r.as_of && r.as_of > asOf)) asOf = r.as_of;
  }
  for (const r of manual) {
    const a = normCcy(r.base_ccy), b = normCcy(r.quote_ccy);
    meta.set(`${a}->${b}`, { as_of: String(r.updated_at).slice(0, 10), source: 'manual' });
  }

  fxState.rates = buildRates(rows);
  fxState.meta = meta;
  fxState.manual = new Map(manual.map(r => [`${normCcy(r.base_ccy)}->${normCcy(r.quote_ccy)}`, Number(r.rate)]));
  fxState.as_of = asOf;
  fxState.source = fetched.some(r => r.source) ? [...new Set(fetched.map(r => r.source))].join('+') : 'manual';
  fxState.loaded = true;
  return fxState;
}

/** 单据用的「单据币种 → 本位币」汇率与汇率日。已能取到就返回，缺了返回 null。 */
function fxForDoc(docCcy) {
  const c = normCcy(docCcy);
  const rate = rateOf(c, BASE_CCY, fxState.rates);
  if (!(rate > 0)) return null;
  const m = fxState.meta.get(`${c}->${BASE_CCY}`);
  return { fx_base: BASE_CCY, fx_rate: rate, fx_as_of: (m && m.as_of) || fxState.as_of, fx_source: (m && m.source) || fxState.source || 'system' };
}

/** 把汇率钉到单据上。缺汇率就拒绝开单——不能写 0，也不能按 1:1 糊过去。 */
async function freezeQuoteFx(client, quoteId, currency) {
  const f = fxForDoc(currency);
  if (!f) {
    throw Object.assign(
      new Error(`缺少 ${normCcy(currency)}→${BASE_CCY} 汇率，无法开单。请先刷新汇率（POST /api/fx/refresh）或手工设定`),
      { status: 409 }
    );
  }
  /* petin_core.quotes 是列级授权，应用账号只能改 status / tenant_id。
     写 fx_* 必须走 SECURITY DEFINER 函数，别去放宽列权限。 */
  await client.query(
    'SELECT petin_core.api_set_quote_fx($1,$2,$3,$4::date,$5)',
    [quoteId, f.fx_base, f.fx_rate, f.fx_as_of, f.fx_source]
  );
  return f;
}

function fxSnapshot() {
  const pairs = [];
  for (const [k, v] of fxState.rates) {
    const [a, b] = k.split('->');
    pairs.push({ pair: k, base: a, quote: b, rate: v,
                 ...(fxState.meta.get(k) || { as_of: fxState.as_of, source: fxState.source || 'derived' }) });
  }
  pairs.sort((x, y) => (x.pair < y.pair ? -1 : 1));
  const days = ageDays(fxState.as_of);
  return {
    base: BASE_CCY, currencies: CURRENCIES, as_of: fxState.as_of,
    source: fxState.source, stale: isStale(fxState.as_of), age_days: days,
    checked_at: fxState.checked_at, error: fxState.error,
    manual: [...fxState.manual].map(([pair, rate]) => ({ pair, rate })),
    pairs,
  };
}

/* 抓取源。
   frankfurter 的 symbols 必须由 CURRENCIES 推出来，不能手写固定串——
   056 时手写的 `symbols=CNY,EUR`，062 加了 GBP/JPY 之后，如果这里还是一串固定值，
   frankfurter 会「抓取成功但只回三种」，GBP/JPY 就永远停在 062 种下的那一天，
   而且错误日志里一个字都不会出现。币种清单只该有一处定义。 */
const FX_SOURCES = () => [
  {
    url: `https://api.frankfurter.dev/v1/latest?base=USD&symbols=${CURRENCIES.filter(c => c !== 'USD').join(',')}`,
    name: 'frankfurter',
  },
  { url: 'https://open.er-api.com/v6/latest/USD', name: 'er-api' },
];


async function refreshFx() {
  const errors = [];
  for (const src of FX_SOURCES()) {
    try {
      const r = await fetch(src.url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) { errors.push(`${src.name} HTTP ${r.status}`); continue; }
      const parsed = parseFxPayload(await r.json());
      if (!parsed.rows.length) { errors.push(`${src.name} 无可用币种`); continue; }
      for (const row of parsed.rows) {
        await pool.query(
          `INSERT INTO petinos.fx_rates (base_ccy, quote_ccy, rate, as_of, source)
           VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5)
           ON CONFLICT (base_ccy, quote_ccy, as_of)
           DO UPDATE SET rate = EXCLUDED.rate, source = EXCLUDED.source, fetched_at = now()`,
          [row.base, row.quote_ccy, row.rate, parsed.as_of, parsed.source]
        );
      }
      await loadFx();
      fxState.error = '';
      fxState.checked_at = new Date().toISOString();
      return { ok: true, source: parsed.source, as_of: parsed.as_of, pairs: parsed.rows.length, skipped: errors };
    } catch (e) {
      errors.push(`${src.name} ${e.message}`);
    }
  }
  /* 全挂：保留库内旧值，只记错误。出单照常，界面显示 stale。 */
  fxState.error = errors.join('; ');
  fxState.checked_at = new Date().toISOString();
  return { ok: false, error: fxState.error, as_of: fxState.as_of, stale: true };
}

/* ------------------------------------------------------------ 报表 Reports ---
 * 规格 5.12。只统计"能算出来"的东西，算不出来的（比如 OTD 的客户承诺口径、
 * 产能）明确不出现，而不是拿一个近似值顶上——报表里一个说不清来源的数字，
 * 比缺这个数字危险得多。
 *
 * 全部按 range 天窗口取数；商机与船务看当下状态（它们本身就是"现在"的视图），
 * 报价/审批/事件看窗口内的发生量，两者不能混在一起算比率。
 */
async function reportsOverview(who, rangeDays = 30) {
  const days = [7, 30, 90, 365].includes(Number(rangeDays)) ? Number(rangeDays) : 30;
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const t = who.tenantId;

  const pipe = (await pool.query(
    `SELECT stage, count(*)::int AS n, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(weighted_amount),0) AS weighted
       FROM petinos.v_pipeline WHERE tenant_id = $1 GROUP BY stage`, [t])).rows;
  const stale = (await pool.query(
    `SELECT count(*)::int AS n, COALESCE(AVG(stale_days),0)::numeric(10,1) AS avg_days, COALESCE(MAX(stale_days),0)::int AS max_days
       FROM petinos.v_pipeline
      WHERE tenant_id = $1 AND stage IN ('discovery','quoting','sampling','negotiating') AND stale_days >= 7`, [t])).rows[0];

  const quoteStatus = (await pool.query(
    `SELECT status, count(*)::int AS n, COALESCE(AVG(margin_pct),0)::numeric(6,2) AS avg_margin,
            COALESCE(SUM(total),0) AS amount
       FROM petin_core.quotes WHERE tenant_id = $1 AND created_at >= $2 GROUP BY status`, [t, since])).rows;
  const marginBuckets = (await pool.query(
    `SELECT CASE WHEN margin_pct < 15 THEN 'lt15' WHEN margin_pct < 20 THEN '15_20'
                 WHEN margin_pct < 24 THEN '20_24' ELSE 'gte24' END AS bucket, count(*)::int AS n
       FROM petin_core.quotes WHERE tenant_id = $1 AND created_at >= $2 GROUP BY 1`, [t, since])).rows;
  const versions = (await pool.query(
    `SELECT COALESCE(AVG(cnt),0)::numeric(6,2) AS avg_versions, count(*)::int AS quotes
       FROM (SELECT count(*)::int AS cnt FROM petinos.quote_versions v
               JOIN petin_core.quotes q ON q.id = v.quote_id
              WHERE q.tenant_id = $1 AND q.created_at >= $2 GROUP BY v.quote_id) s`, [t, since])).rows[0];
  const appr = (await pool.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'pending')::int AS pending,
            COALESCE(AVG(EXTRACT(EPOCH FROM (decided_at - created_at)) / 3600), 0)::numeric(10,1) AS avg_hours
       FROM petinos.approvals WHERE tenant_id = $1 AND created_at >= $2`, [t, since])).rows[0];

  const orderStatus = (await pool.query(
    `SELECT status, count(*)::int AS n, COALESCE(SUM(amount),0) AS amount
       FROM petin_core.orders WHERE tenant_id = $1 GROUP BY status`, [t])).rows;
  const prod = (await pool.query(
    `SELECT production_status, count(*)::int AS n FROM petinos.production_orders WHERE tenant_id = $1 GROUP BY 1`, [t])).rows;

  const ship = (await pool.query(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE status NOT IN ('delivered','cancelled'))::int AS active,
       count(*) FILTER (WHERE status = 'departed')::int AS in_transit,
       count(*) FILTER (WHERE exception <> '')::int AS exceptions,
       count(*) FILTER (WHERE atd IS NOT NULL AND etd IS NOT NULL)::int AS measured,
       count(*) FILTER (WHERE atd IS NOT NULL AND etd IS NOT NULL AND atd <= etd)::int AS on_time,
       COALESCE(AVG(CASE WHEN ata IS NOT NULL AND atd IS NOT NULL THEN (ata - atd) END), 0)::numeric(6,1) AS avg_transit_days,
       COALESCE(SUM(freight + surcharges + insurance + dest_charges) FILTER (WHERE status NOT IN ('delivered','cancelled')), 0) AS active_cost
     FROM petinos.shipments WHERE tenant_id = $1`, [t])).rows[0];

  /* 首页的"单证数量"是"开了多少张有效的单"，作废件算进去只会虚高。 */
  const docs = (await pool.query(
    `SELECT doc_type, status, count(*)::int AS n FROM petinos.quote_documents
      WHERE tenant_id = $1 AND status <> 'void' GROUP BY 1,2`, [t])).rows;

  const cust = (await pool.query(
    `SELECT count(DISTINCT company_id)::int AS buyers,
            count(*) FILTER (WHERE cnt >= 2)::int AS repeat_buyers
       FROM (SELECT company_id, count(*)::int AS cnt FROM petin_core.quotes
              WHERE tenant_id = $1 GROUP BY company_id) s`, [t])).rows[0];
  const eventCount = (await pool.query(`SELECT count(*)::int AS n FROM petinos.events WHERE tenant_id = $1 AND created_at >= $2`, [t, since])).rows[0].n;

  /* ── 商机质量（用户口径：企业背景质量 + 是否零售商）────────────────────
   * 质量分来自两处，优先级明确：
   *   1. petinos.accounts.quality_score —— 客户资源库导入时按网站/邮箱/电话/
   *      地址/品类/规模等字段加权算出的背景分，是本产品自己的口径；
   *   2. petin_core.companies.trust_score —— GlobalPetIndex 只读副本里的信任分，兜底。
   * 两者都没有时**不给分**（tier='na'），不用 0 或均值填充：一个空分被当成
   * 低分，会让"没资料"看起来像"客户很差"，这是报表最容易骗人的地方。
   *
   * 分级阈值 A≥80 / B≥65 / C≥50 / D<50，和导入预览页的分档保持一致。
   */
  const quality = (await pool.query(
    `WITH q AS (
       SELECT o.stage, o.amount,
              COALESCE(a.quality_score, c.trust_score) AS bg,
              COALESCE(NULLIF(a.business_type, ''), c.business_type, '') AS btype,
              (a.id IS NOT NULL) AS from_library
         FROM petinos.opportunities o
         LEFT JOIN petinos.accounts a ON a.id = o.account_id AND a.tenant_id = o.tenant_id
         LEFT JOIN petin_core.companies c ON c.id = o.company_id
        WHERE o.tenant_id = $1
     )
     SELECT stage,
            CASE WHEN bg IS NULL THEN 'na' WHEN bg >= 80 THEN 'A'
                 WHEN bg >= 65 THEN 'B' WHEN bg >= 50 THEN 'C' ELSE 'D' END AS tier,
            count(*)::int AS n,
            COALESCE(SUM(amount), 0) AS amount,
            count(*) FILTER (WHERE btype ILIKE '%retail%')::int AS retailers,
            count(*) FILTER (WHERE from_library)::int AS from_library,
            count(bg)::int AS scored,
            COALESCE(AVG(bg), 0)::numeric(5,1) AS avg_bg
       FROM q GROUP BY 1, 2 ORDER BY 1, 2`, [t])).rows;

  /* ── 订单交付 ──────────────────────────────────────────────────────────
   * orders.status 没有 CHECK 约束，取值不受控。这里按词干归成 5 组，
   * 认不出的落进 'other' 并**照实返回**——静默丢单比多一个 other 桶危险得多。
   */
  const orderBucket = (await pool.query(
    `SELECT status, count(*)::int AS n, COALESCE(SUM(amount), 0) AS amount,
            COALESCE(AVG(progress), 0)::numeric(5,1) AS avg_progress,
            count(*) FILTER (WHERE etd IS NOT NULL AND etd < CURRENT_DATE
                               AND status <> ALL (ARRAY['delivered','completed','closed','cancelled']))::int AS etd_passed
       FROM petin_core.orders WHERE tenant_id = $1 GROUP BY status`, [t])).rows;

  /* ── 应收（欠款）明细 ──────────────────────────────────────────────────
   * 应收＝订单金额，已收＝该订单下所有回款流水之和，欠款＝差额。
   * 为什么不用 production_orders.payment_status 判欠款：那是个状态枚举，
   * 不记录"收了多少钱"，部分收款只能标成 partial，账龄无从算起。
   *
   * 金额一律按币种分开，绝不跨币种相加（沿用报表页既有口径）。
   * 5000 行上限只是防呆，真到那天会在 truncated 里报出来，不静默截断。
   */
  const arRows = (await pool.query(
    `SELECT o.id AS order_id, o.status, o.amount, o.currency,
            o.created_at::date AS order_date,
            COALESCE(c.name, '') AS party,
            c.country_code AS country_code,
            COALESCE(r.paid, 0) AS paid,
            COALESCE(r.receipt_count, 0)::int AS receipt_count,
            r.last_received_at,
            (o.created_at::date + tt.ar_terms_days) AS due_date
       FROM petin_core.orders o
       JOIN petinos.tenants tt ON tt.id = o.tenant_id
       LEFT JOIN petin_core.companies c ON c.id = o.company_id
       LEFT JOIN LATERAL (
            SELECT SUM(x.amount) AS paid, count(*) AS receipt_count, MAX(x.received_at) AS last_received_at
              FROM petinos.receipts x
             WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id) r ON true
      WHERE o.tenant_id = $1
      ORDER BY o.created_at DESC
      LIMIT 5001`, [t])).rows;
  const arTruncated = arRows.length > 5000;
  if (arTruncated) arRows.length = 5000;

  const rcptByMethod = (await pool.query(
    `SELECT currency, method, SUM(amount) AS amount, count(*)::int AS n
       FROM petinos.receipts WHERE tenant_id = $1 AND received_at >= $2
      GROUP BY 1, 2`, [t, since])).rows;
  const rcptMonths = (await pool.query(
    `SELECT to_char(date_trunc('month', received_at), 'YYYY-MM') AS month, currency,
            SUM(amount) AS amount
       FROM petinos.receipts WHERE tenant_id = $1 AND received_at >= $2
      GROUP BY 1, 2 ORDER BY 1`, [t, since])).rows;
  const termsDays = (await pool.query(
    `SELECT COALESCE(ar_terms_days, 30)::int AS d FROM petinos.tenants WHERE id = $1`, [t])).rows[0]?.d ?? 30;

  const sum = (rows, f) => rows.reduce((s, r) => s + Number(r[f] || 0), 0);
  const won = pipe.find(r => r.stage === 'won');
  const lost = pipe.find(r => r.stage === 'lost');
  const open = pipe.filter(r => !['won', 'lost'].includes(r.stage));
  const qAll = sum(quoteStatus, 'n');
  const qApproved = Number(quoteStatus.find(r => ['approved', 'po_confirmed', 'accepted'].includes(r.status))?.n || 0);

  /* 商机质量：把 (stage × tier) 的格子摊平成三块视图要的东西 */
  const TIERS = ['A', 'B', 'C', 'D', 'na'];
  const tierAgg = TIERS.map(tier => {
    const rows = quality.filter(r => r.tier === tier);
    const closed = rows.filter(r => ['won', 'lost'].includes(r.stage));
    const wonN = Number(closed.filter(r => r.stage === 'won').reduce((s, r) => s + r.n, 0));
    const closedN = Number(closed.reduce((s, r) => s + r.n, 0));
    const n = Number(rows.reduce((s, r) => s + r.n, 0));
    return {
      tier,
      count: n,
      amount: Number(rows.reduce((s, r) => s + Number(r.amount), 0).toFixed(2)),
      retailers: Number(rows.reduce((s, r) => s + r.retailers, 0)),
      fromLibrary: Number(rows.reduce((s, r) => s + r.from_library, 0)),
      scored: Number(rows.reduce((s, r) => s + r.scored, 0)),
      // 加权平均而不是各行 avg 的算术平均：一个 A 档 20 条、B 档 1 条时算术平均是错的
      avgBg: Number(rows.reduce((s, r) => s + r.scored, 0))
        ? Number((rows.reduce((s, r) => s + Number(r.avg_bg) * Number(r.scored), 0)
                  / Number(rows.reduce((s, r) => s + r.scored, 0))).toFixed(1))
        : null,
      closed: closedN,
      won: wonN,
      winRatePct: closedN ? Math.round((wonN / closedN) * 100) : null,
    };
  });
  const totalOpps = Number(quality.reduce((s, r) => s + r.n, 0));
  const scoredOpps = Number(quality.reduce((s, r) => s + r.scored, 0));
  const retailerOpps = Number(quality.reduce((s, r) => s + r.retailers, 0));

  /* 订单交付：词干归桶。顺序有讲究——'cancelled' 要先于含 'cancel' 的写法判掉 */
  const ORDER_GROUPS = [
    ['delivered', (s) => /deliver|complete|closed|received|signed/.test(s)],
    ['shipped', (s) => /ship|depart|transit|dispatch|loaded/.test(s)],
    ['producing', (s) => /produc|manufactur|assembl|in_progress|in-progress/.test(s)],
    ['awaiting', (s) => /pending|draft|new|wait|hold|payment/.test(s)],
    ['cancelled', (s) => /cancel|void|refund/.test(s)],
  ];
  const delivery = { groups: {}, other: [] };
  for (const [key] of ORDER_GROUPS) delivery.groups[key] = { count: 0, amount: 0 };
  for (const row of orderBucket) {
    const raw = String(row.status || '').toLowerCase();
    const hit = ORDER_GROUPS.find(([, test]) => test(raw));
    if (hit) {
      delivery.groups[hit[0]].count += Number(row.n);
      delivery.groups[hit[0]].amount += Number(row.amount);
      delivery.groups[hit[0]].progress = delivery.groups[hit[0]].progress || [];
      delivery.groups[hit[0]].progress.push(Number(row.avg_progress));
      delivery.groups[hit[0]].etdPassed = (delivery.groups[hit[0]].etdPassed || 0) + Number(row.etd_passed);
    } else {
      // 认不出的状态照实列出来，让人自己补映射，而不是悄悄算进"其他"
      delivery.other.push({ status: row.status, count: Number(row.n), amount: Number(row.amount) });
    }
  }
  for (const g of Object.values(delivery.groups)) {
    if (g.progress) {
      g.avgProgress = Number((g.progress.reduce((a, b) => a + b, 0) / g.progress.length).toFixed(1));
      delete g.progress;
    }
    g.amount = Number(g.amount.toFixed(2));
  }
  delivery.active = delivery.groups.producing.count + delivery.groups.awaiting.count + delivery.groups.shipped.count;
  delivery.etdPassed = Object.values(delivery.groups).reduce((s, g) => s + (g.etdPassed || 0), 0);

  /* 应收 / 欠款：按币种切开，四档账龄 */
  const AGING = [
    ['not_due', (d) => d <= 0],
    ['d1_30', (d) => d > 0 && d <= 30],
    ['d31_60', (d) => d > 30 && d <= 60],
    ['d61_90', (d) => d > 60 && d <= 90],
    ['d90plus', (d) => d > 90],
  ];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const ar = arRows.map(r => {
    const receivable = Number(r.amount);
    const paid = Number(r.paid);
    const balance = Math.max(receivable - paid, 0);
    const due = r.due_date instanceof Date ? r.due_date : new Date(String(r.due_date) + 'T00:00:00');
    const overdueDays = Math.round((today - due) / 86400000);
    const closed = ['cancelled', 'void', 'refund'].some(k => String(r.status).toLowerCase().includes(k));
    return {
      orderId: r.order_id, status: r.status, party: r.party || '—',
      country: r.country_code || '', currency: (r.currency || '').trim(),
      receivable, paid, balance,
      // 超收（预收多于订单额）不倒挂成负欠款，单独标出来，否则总额会被悄悄抵掉
      overpaid: Number((paid - receivable).toFixed(2)) > 0 ? Number((paid - receivable).toFixed(2)) : 0,
      dueDate: r.due_date, overdueDays, closed,
      receiptCount: r.receipt_count, lastReceivedAt: r.last_received_at,
    };
  });
  const liveAr = ar.filter(r => !r.closed);
  const currenciesOf = [...new Set(liveAr.map(r => r.currency).filter(Boolean))].sort();
  const arByCurrency = currenciesOf.map(cur => {
    const rows = liveAr.filter(r => r.currency === cur);
    const receivable = Number(rows.reduce((s, r) => s + r.receivable, 0).toFixed(2));
    const paid = Number(rows.reduce((s, r) => s + r.paid, 0).toFixed(2));
    const outstanding = Number(rows.reduce((s, r) => s + r.balance, 0).toFixed(2));
    const aging = AGING.map(([bucket, pred]) => {
      const rs = rows.filter(r => r.balance > 0 && pred(r.overdueDays));
      return { bucket, count: rs.length, amount: Number(rs.reduce((s, r) => s + r.balance, 0).toFixed(2)) };
    });
    const overdue = rows.filter(r => r.balance > 0 && r.overdueDays > 0);
    return {
      currency: cur, orders: rows.length,
      receivable, paid, outstanding,
      collectRatePct: receivable ? Math.round((paid / receivable) * 100) : null,
      overdueOrders: overdue.length,
      overdueAmount: Number(overdue.reduce((s, r) => s + r.balance, 0).toFixed(2)),
      maxOverdueDays: overdue.reduce((m, r) => Math.max(m, r.overdueDays), 0),
      aging,
      overpaid: Number(rows.reduce((s, r) => s + r.overpaid, 0).toFixed(2)),
    };
  });
  const topDebtors = liveAr.filter(r => r.balance > 0)
    .sort((a, b) => b.balance - a.balance).slice(0, 8)
    .map(r => ({ orderId: r.orderId, party: r.party, currency: r.currency, balance: r.balance,
                 dueDate: r.dueDate, overdueDays: r.overdueDays, status: r.status }));

  return {
    range: { days, since },
    pipeline: {
      byStage: pipe.map(r => ({ stage: r.stage, count: r.n, amount: Number(r.amount), weighted: Number(r.weighted) })),
      openCount: sum(open, 'n'),
      openAmount: Number(sum(open, 'amount').toFixed(2)),
      weighted: Number(sum(open, 'weighted').toFixed(2)),
      stale: { count: stale.n, avgDays: Number(stale.avg_days), maxDays: stale.max_days },
      conversionPct: (Number(won?.n || 0) + Number(lost?.n || 0)) > 0
        ? Math.round((Number(won.n) / (Number(won.n) + Number(lost.n))) * 100) : null,
      /* 用户定义的「质量」＝企业背景质量 + 零售商。这里给的是可核对的分子分母，
         不是一个拍出来的综合分：总分怎么加权是业务决策，报表只负责把事实摆出来。 */
      quality: {
        tiers: tierAgg,
        total: totalOpps,
        scored: scoredOpps,
        unscored: totalOpps - scoredOpps,
        retailers: retailerOpps,
        retailerPct: totalOpps ? Math.round((retailerOpps / totalOpps) * 100) : null,
        avgBg: scoredOpps
          ? Number((tierAgg.reduce((s, x) => s + (x.avgBg || 0) * x.scored, 0) / scoredOpps).toFixed(1))
          : null,
        fromLibrary: Number(quality.reduce((s, r) => s + r.from_library, 0)),
      },
    },
    quotes: {
      total: qAll,
      byStatus: quoteStatus.map(r => ({ status: r.status, count: r.n, amount: Number(r.amount), avgMargin: Number(r.avg_margin) })),
      avgMargin: qAll ? Number((sum(quoteStatus, 'n') ? quoteStatus.reduce((s, r) => s + Number(r.avg_margin) * r.n, 0) / qAll : 0).toFixed(2)) : null,
      approvedRatePct: qAll ? Math.round((qApproved / qAll) * 100) : null,
      marginBuckets: ['lt15', '15_20', '20_24', 'gte24'].map(b => ({ bucket: b, count: Number(marginBuckets.find(r => r.bucket === b)?.n || 0) })),
      avgVersions: Number(versions.avg_versions),
      approvals: { total: appr.total, pending: appr.pending, avgHours: Number(appr.avg_hours) },
    },
    orders: {
      byStatus: orderStatus.map(r => ({ status: r.status, count: r.n, amount: Number(r.amount) })),
      byProduction: prod.map(r => ({ status: r.production_status, count: r.n })),
      total: sum(orderStatus, 'n'),
      delivery,
    },
    /* 回款：只报窗口内真实到账的钱（按 received_at 切），不按订单创建日切——
       账是按到账日对的，按开单日算出来的"回款"对不上银行流水。 */
    receipts: {
      byMethod: rcptByMethod.map(r => ({
        currency: (r.currency || '').trim(), method: r.method,
        amount: Number(r.amount), count: r.n,
      })),
      byMonth: rcptMonths.map(r => ({
        month: r.month, currency: (r.currency || '').trim(), amount: Number(r.amount),
      })),
    },
    receivables: {
      termsDays,
      byCurrency: arByCurrency,
      topDebtors,
      truncated: arTruncated,
      /* 全部订单（含已取消）里被排除的条数，让人知道口径边界在哪 */
      excludedClosed: ar.length - liveAr.length,
    },
    shipments: {
      total: ship.total, active: ship.active, inTransit: ship.in_transit, exceptions: ship.exceptions,
      measured: ship.measured, onTime: ship.on_time,
      onTimePct: Number(ship.measured) ? Math.round((Number(ship.on_time) / Number(ship.measured)) * 100) : null,
      avgTransitDays: Number(ship.avg_transit_days),
      activeCost: Number(ship.active_cost),
    },
    documents: { rows: docs.map(r => ({ doc_type: r.doc_type, status: r.status, count: r.n })), total: sum(docs, 'n') },
    customers: { buyers: cust.buyers, repeatBuyers: cust.repeat_buyers,
      repeatPct: Number(cust.buyers) ? Math.round((Number(cust.repeat_buyers) / Number(cust.buyers)) * 100) : null },
    activity: { events: eventCount },
  };
}

/* --------------------------------------------------------- 回款 / 应收 ---
 * 报表中台的「回款」「欠款」两块的数据来源。口径说明写在 049_receivables.sql
 * 顶部：应收＝订单金额，已收＝流水合计，欠款＝差额，账龄按「订单日 + 账期」。
 *
 * 这里只做两件写操作相关的事：
 *   createReceipt —— 登记一笔到账，顺带在订单全额收讫时把生产单的付款状态
 *                    推成 received（否则两条链路会各说各话）；
 *   arDetail      —— 给欠款表格用的逐单明细，不在 reportsOverview 里返回
 *                    是因为明细可能有几千行，报表首页不该背这个。
 */
const RECEIPT_METHODS = ['tt', 'lc', 'dp', 'da', 'alipay', 'wechat', 'paypal', 'card', 'cash', 'offset', 'other'];

function dateOnly(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? null : s;
}

/* ── 样品：版次、样品费、送检（P1） ──────────────────────────────────────
 *
 * 三件事在真实打样里是绑在一起的：
 *   1. 客户说"第二版袖口松一点"，寄回去的是第几版？没有 version/parent_id，
 *      两版之间就没有关系，"这版是不是上次那版改的"只能靠人记；
 *   2. 打样通常收钱（有的抵大货、有的不退）。fee 记**应收**，实收走
 *      receipts.sample_id —— 一个口径，不另开一套账；
 *   3. 客户问"这个 SKU 的报告是哪次送检的"，报告挂不到样品就只能靠报告号猜。
 *
 * kind 与 status 是两件事：status 说的是"寄到哪一步了"，kind 说的是"这是什么样"。
 * 产前样不是流程里的下一档，它是样品的种类 —— 混在一起，产前样就永远卡在"已寄出"。
 */
const SAMPLE_KINDS = {
  initial: '初样',
  pab: '产前样',
  pp: '生产样',
  shipment: '船样',
};

function sampleShape(r) {
  const fee = Number(r.fee || 0);
  const paid = Number(r.paid_amount || 0);
  return {
    ...r,
    fee,
    fee_currency: String(r.fee_currency || 'USD').trim(),
    kind_label: SAMPLE_KINDS[r.kind] || r.kind,
    paid_amount: round2(paid),
    balance: round2(Math.max(fee - paid, 0)),
    fee_paid: fee > 0 && paid >= fee - 0.005,
    version: Number(r.version || 1),
    report_count: Number(r.report_count || 0),
    approved: !!r.approved_at,
  };
}

/* 同一款样品的所有版本，按版次排。客户回看"当初那版长什么样"时要能一路翻回去。
 *
 * 两个方向都要走：只往上递归（早期写法）会让"打开 v1 的详情"看不到后面还有 v2 ——
 * 而 v1 恰恰是最容易被打开的那一版（它挂在早先的报价/订单上）。所以先往上找到
 * 根版，再从根版往下把整个家族铺开。分叉（同一父版同时改出两版）也照样列出来，
 * 那正是需要看见的情况。 */
async function sampleChain(tenantId, id) {
  const rows = (await pool.query(
    `WITH RECURSIVE up AS (
        SELECT * FROM petinos.samples WHERE tenant_id=$1 AND id=$2
        UNION ALL
        SELECT s.* FROM petinos.samples s JOIN up ON s.id = up.parent_id WHERE s.tenant_id=$1
     ), root AS (
        SELECT id FROM up ORDER BY version ASC LIMIT 1
     ), tree AS (
        SELECT * FROM petinos.samples WHERE tenant_id=$1 AND id = (SELECT id FROM root)
        UNION ALL
        SELECT s.* FROM petinos.samples s JOIN tree ON s.parent_id = tree.id WHERE s.tenant_id=$1
     )
     SELECT id, version, parent_id, kind, status, created_at, approved_at FROM tree
      ORDER BY version, created_at`, [tenantId, id])).rows;
  return rows;
}

/* ── 验货 / 出货 QC ────────────────────────────────────────────────────────
 *
 * 订单详情页从第一版起就写着"验货"，但没有任何数据落过地 —— 只有一个 LLM playbook
 * 按钮。真实业务里验货是**可数、可挂报告号、决定能不能走货**的记录，一单可能验
 * 一到四次。所以它是独立表（070_inspection.sql），不是 events 里的一句话。
 *
 * 判定放行只看**最新一次**的结论：
 *   pass / conditional → 可以走
 *   fail               → 不能走，除非客户书面让步接收（concession）或者复验通过
 * 没有任何验货记录 = 不拦。很多小单客户根本不验货，凭空要求一条记录等于逼人作假。
 */
const INSPECT_KINDS = [
  { key: 'initial', label: '初期验货', hint: '开工/首件阶段，看工艺与物料对不对' },
  { key: 'mid', label: '中期验货', hint: '产到 30–50% 时看一致性，早发现还来得及返工' },
  { key: 'final', label: '尾期验货（出货前）', hint: '完工、包装完成后的 AQL 抽检，这一档决定能不能发' },
  { key: 'loading', label: '监装', hint: '装柜现场核对箱数 / 唛头 / 破损，留照片' },
];
const INSPECT_KIND_LABEL = Object.fromEntries(INSPECT_KINDS.map(x => [x.key, x.label]));
const INSPECT_RESULTS = [
  { key: 'pending', label: '待验', tone: '' },
  { key: 'pass', label: '通过', tone: 'green' },
  { key: 'conditional', label: '有条件通过', tone: 'amber' },
  { key: 'fail', label: '不通过', tone: 'red' },
];
const INSPECT_RESULT_LABEL = Object.fromEntries(INSPECT_RESULTS.map(x => [x.key, x.label]));
const INSPECT_TONE = Object.fromEntries(INSPECT_RESULTS.map(x => [x.key, x.tone]));

function inspectionShape(r) {
  const d10 = v => (v ? String(v).slice(0, 10) : null);
  const crit = Number(r.critical_defects || 0);
  const major = Number(r.major_defects || 0);
  const minor = Number(r.minor_defects || 0);
  const size = r.sample_size == null ? null : Number(r.sample_size);
  const total = crit + major + minor;
  return {
    ...r,
    kind_label: INSPECT_KIND_LABEL[r.kind] || r.kind,
    result_label: INSPECT_RESULT_LABEL[r.result] || r.result,
    tone: INSPECT_TONE[r.result] || '',
    scheduled_at: d10(r.scheduled_at),
    inspected_at: d10(r.inspected_at),
    concession_at: d10(r.concession_at),
    sample_size: size,
    critical_defects: crit, major_defects: major, minor_defects: minor,
    defects_total: total,
    /* 缺陷率只在有抽样数时给：拿总数冒充"率"是最常见的误读 */
    defect_rate: size ? Math.round((total / size) * 1000) / 10 : null,
    /* 判了 fail 且没让步，就是拦住离港的那一条 */
    blocking: r.result === 'fail' && !r.concession,
  };
}

/* "最新一次验货"的排序键，列表和离港闸共用一份。
   必须带 created_at：同一天做两次验货（上午判不过、下午整改后复验通过）是常有的事，
   只按验货日排会并列，退到 id 决胜 —— 而 id 是随机串，于是闸门有一半概率选中上午那条
   fail，货就被一条已经作废的结论挡住了。created_at 才是"哪条更晚记下来"的真实依据。 */
const INSP_ORDER = 'COALESCE(inspected_at, scheduled_at) DESC NULLS LAST, created_at DESC, id DESC';

async function listInspections(tenantId, orderId, db = pool) {
  const rows = (await db.query(
    `SELECT * FROM petinos.inspections WHERE tenant_id = $1 AND order_id = $2
      ORDER BY ${INSP_ORDER}`,
    [tenantId, orderId])).rows;
  return rows.map(inspectionShape);
}

/* 离港闸门用的判定：只看最新一次。没有记录就不拦（见上方说明）。 */
async function inspectionQc(tenantId, orderId, db = pool) {
  if (!orderId) return { has: false, blocking: false, latest: null, note: '这趟船没挂订单，不校验验货' };
  const latest = (await db.query(
    `SELECT * FROM petinos.inspections WHERE tenant_id = $1 AND order_id = $2
      ORDER BY ${INSP_ORDER} LIMIT 1`,
    [tenantId, orderId])).rows[0];
  if (!latest) return { has: false, blocking: false, latest: null, note: '这一单还没有验货记录' };
  const s = inspectionShape(latest);
  return {
    has: true,
    blocking: s.blocking,
    latest: s,
    note: s.blocking
      ? `${s.kind_label}判「不通过」（致命 ${s.critical_defects} / 主要 ${s.major_defects} / 次要 ${s.minor_defects}），未让步接收不能离港`
      : s.result === 'pending' ? '验货还没出结论' : `${s.kind_label}：${s.result_label}`,
  };
}

/* 验货字段的取值校验。建单与改单共用一份，避免"建的时候拦住、改的时候放进来"。 */
function inspectionFields(input, cur = {}) {
  const pick = (k, def) => (input[k] === undefined ? def : input[k]);
  const kind = String(pick('kind', cur.kind || 'final'));
  if (!INSPECT_KIND_LABEL[kind]) {
    throw Object.assign(new Error(`验货类型只能是 ${INSPECT_KINDS.map(x => x.key).join(' / ')}（初期/中期/尾期/监装）`), { status: 400 });
  }
  const result = String(pick('result', cur.result || 'pending'));
  if (!INSPECT_RESULT_LABEL[result]) {
    throw Object.assign(new Error(`验货结论只能是 pending / pass / conditional / fail`), { status: 400 });
  }
  const num = (k, def) => {
    const v = pick(k, def);
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw Object.assign(new Error(`${k} 必须是 ≥0 的整数`), { status: 400 });
    return n;
  };
  const critical = num('critical_defects', Number(cur.critical_defects || 0)) || 0;
  const major = num('major_defects', Number(cur.major_defects || 0)) || 0;
  const minor = num('minor_defects', Number(cur.minor_defects || 0)) || 0;
  const sampleSize = num('sample_size', cur.sample_size == null ? null : Number(cur.sample_size));
  /* 致命缺陷零容忍：AQL 里 critical 的判定值就是 0。库里也有 check 约束，
     但那条会以 500 返回，这里先给人一句能读懂的话。 */
  if (result === 'pass' && critical > 0) {
    throw Object.assign(new Error(`抽到 ${critical} 件致命缺陷不能判「通过」：AQL 对致命项的判定值是 0。判「有条件通过」或「不通过」，或先整改复验`), { status: 400 });
  }
  if (sampleSize != null && critical + major + minor > sampleSize) {
    throw Object.assign(new Error(`缺陷合计 ${critical + major + minor} 超过抽样数 ${sampleSize}，抽样数或缺陷数填错了`), { status: 400 });
  }
  const scheduled = pick('scheduled_at', cur.scheduled_at) || null;
  const inspected = pick('inspected_at', cur.inspected_at) || null;
  const today = localDay();
  const sDay = scheduled ? isoDay(scheduled, '约定验货日') : null;
  const iDay = inspected ? isoDay(inspected, '实际验货日') : null;
  /* 货还没验就不能填"验完了"的日期：未来日期只允许出现在约定日上 */
  if (iDay && iDay > today) {
    throw Object.assign(new Error(`实际验货日 ${iDay} 晚于今天 ${today}，验货只记已发生的`), { status: 400 });
  }
  if (sDay && iDay && iDay < sDay) {
    throw Object.assign(new Error(`实际验货日 ${iDay} 早于约定日 ${sDay}`), { status: 400 });
  }
  return {
    kind, result, critical, major, minor, sampleSize,
    scheduled_at: sDay, inspected_at: iDay,
    inspector: String(pick('inspector', cur.inspector || '') || '').slice(0, 80),
    agency: String(pick('agency', cur.agency || '') || '').slice(0, 80),
    aql: String(pick('aql', cur.aql || '') || '').slice(0, 40),
    report_no: String(pick('report_no', cur.report_no || '') || '').trim().slice(0, 60),
    notes: String(pick('notes', cur.notes || '') || '').slice(0, 1000),
    shipment_id: String(pick('shipment_id', cur.shipment_id || '') || '').trim() || null,
    production_order_id: (() => {
      const v = pick('production_order_id', cur.production_order_id);
      if (v === null || v === '' || v === undefined) return null;
      const n = Number(v);
      if (!Number.isInteger(n)) throw Object.assign(new Error('生产单号必须是整数'), { status: 400 });
      return n;
    })(),
  };
}

async function createInspection(who, input) {
  const orderId = String(input.order_id || '').trim();
  if (!orderId) throw Object.assign(new Error('验货必须挂在订单上：客户索赔时问的是"哪一单的验货"'), { status: 400 });
  const order = (await pool.query(
    'SELECT id, quote_id FROM petin_core.orders WHERE id=$1 AND tenant_id=$2', [orderId, who.tenantId])).rows[0];
  if (!order) throw Object.assign(new Error('订单不存在或不属于当前租户'), { status: 404 });
  const f = inspectionFields(input);
  if (f.report_no) {
    const dup = (await pool.query(
      'SELECT id FROM petinos.inspections WHERE tenant_id=$1 AND report_no=$2 LIMIT 1', [who.tenantId, f.report_no])).rows[0];
    if (dup) throw Object.assign(new Error(`验货报告号 ${f.report_no} 在这一单租户里已经用过了，同一个号不能挂两次`), { status: 409, code: 'inspection_report_dup' });
  }
  const id = 'insp-' + crypto.randomBytes(4).toString('hex');
  const row = (await pool.query(
    `INSERT INTO petinos.inspections
       (id, tenant_id, order_id, quote_id, production_order_id, shipment_id, kind, inspector, agency,
        scheduled_at, inspected_at, aql, sample_size, critical_defects, major_defects, minor_defects,
        result, report_no, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [id, who.tenantId, orderId, order.quote_id || null, f.production_order_id, f.shipment_id, f.kind,
     f.inspector, f.agency, f.scheduled_at, f.inspected_at, f.aql, f.sampleSize,
     f.critical, f.major, f.minor, f.result, f.report_no, f.notes, who.name || who.role || ''])).rows[0];
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'order',$2,'inspection.created',$3,$4)`,
    [who.tenantId, orderId, JSON.stringify({ inspection_id: id, kind: f.kind, result: f.result, report_no: f.report_no }), who.name || who.role]);
  return inspectionShape(row);
}

async function updateInspection(who, id, input) {
  const cur = (await pool.query(
    'SELECT * FROM petinos.inspections WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('inspection not found'), { status: 404 });
  const f = inspectionFields(input, cur);
  if (f.report_no && f.report_no !== cur.report_no) {
    const dup = (await pool.query(
      'SELECT id FROM petinos.inspections WHERE tenant_id=$1 AND report_no=$2 AND id<>$3 LIMIT 1',
      [who.tenantId, f.report_no, id])).rows[0];
    if (dup) throw Object.assign(new Error(`验货报告号 ${f.report_no} 已经挂在另一条验货记录上`), { status: 409, code: 'inspection_report_dup' });
  }
  /* 撤回让步接收：结论仍是不通过，闸门重新关上。只清标记，不删记录 ——
     "曾经让步过又撤回"本身就是要能追溯的事实。 */
  const revokeConcession = input.concession === false;
  const row = (await pool.query(
    `UPDATE petinos.inspections SET
        kind=$3, inspector=$4, agency=$5, scheduled_at=$6, inspected_at=$7, aql=$8, sample_size=$9,
        critical_defects=$10, major_defects=$11, minor_defects=$12, result=$13, report_no=$14,
        notes=$15, shipment_id=$16, production_order_id=$17,
        concession = CASE WHEN $18 THEN false ELSE concession END,
        concession_by = CASE WHEN $18 THEN '' ELSE concession_by END,
        concession_at = CASE WHEN $18 THEN NULL ELSE concession_at END
      WHERE id=$1 AND tenant_id=$2 RETURNING *`,
    [id, who.tenantId, f.kind, f.inspector, f.agency, f.scheduled_at, f.inspected_at, f.aql, f.sampleSize,
     f.critical, f.major, f.minor, f.result, f.report_no, f.notes, f.shipment_id, f.production_order_id,
     revokeConcession])).rows[0];
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'order',$2,'inspection.updated',$3,$4)`,
    [who.tenantId, cur.order_id, JSON.stringify({ inspection_id: id, result: f.result, concession: !revokeConcession && cur.concession }), who.name || who.role]);
  return inspectionShape(row);
}

/* 让步接收：fail 之后唯一的放行路径。必须留"谁同意的、哪天、为什么" ——
   出事时这张单要能回答"当初是谁决定发的"。 */
async function inspectionConcede(who, id, input) {
  const cur = (await pool.query(
    'SELECT * FROM petinos.inspections WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!cur) throw Object.assign(new Error('inspection not found'), { status: 404 });
  if (cur.result !== 'fail') {
    throw Object.assign(new Error(`只有判「不通过」的验货才需要让步接收；这条是「${INSPECT_RESULT_LABEL[cur.result] || cur.result}」`), { status: 409, code: 'inspection_not_fail' });
  }
  const by = String(input.by || '').trim();
  if (!by) throw Object.assign(new Error('让步接收必须写明是谁同意的（客户联系人或公司）'), { status: 400 });
  const today = localDay();
  const at = input.at ? isoDay(input.at, '让步接收日期') : today;
  if (at > today) throw Object.assign(new Error(`让步接收日期 ${at} 晚于今天 ${today}`), { status: 400 });
  const note = String(input.note || '').slice(0, 500);
  const row = (await pool.query(
    `UPDATE petinos.inspections SET concession = true, concession_by = $3, concession_at = $4,
            notes = CASE WHEN $5 = '' THEN notes ELSE trim(both E'\n' from notes || E'\n' || $5) END
      WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    /* 前缀写英文：这段备注会原样印在验货报告上发给买方，报告正文全英文，
       冒出「[让步接收 2026-11-01]」对方读不懂，也像是没整理过的内部草稿。 */
    [id, who.tenantId, by.slice(0, 80), at, note ? `[Concession ${at}] ${note}` : ''])).rows[0];
  await pool.query(
    `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
     VALUES ($1,'order',$2,'inspection.conceded',$3,$4)`,
    [who.tenantId, cur.order_id, JSON.stringify({ inspection_id: id, by, at, note }), who.name || who.role]);
  return inspectionShape(row);
}

async function createReceipt(who, input) {
  const orderId = String(input.order_id || '').trim() || null;
  const quoteId = String(input.quote_id || '').trim() || null;
  const sampleId = String(input.sample_id || '').trim() || null;
  if (!orderId && !quoteId && !sampleId) {
    throw Object.assign(new Error('回款必须挂在订单、报价或样品上，否则对不上任何应收'), { status: 400 });
  }
  if (sampleId && (orderId || quoteId)) {
    throw Object.assign(new Error('样品收款不能同时挂订单或报价：样品费不进订单应收，混记会让两边都对不上'), { status: 400 });
  }
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error('金额必须是大于 0 的数字'), { status: 400 });
  }
  /* 核销到哪一期。可以不填（客户打钱很少说"这是第二期"），
     不填时由 recomputeSchedule 按最早未付期次顺序分摊。 */
  const scheduleId = String(input.schedule_id || '').trim() || null;
  const method = String(input.method || 'tt').toLowerCase();
  if (!RECEIPT_METHODS.includes(method)) {
    throw Object.assign(new Error(`到账方式必须是 ${RECEIPT_METHODS.join('/')} 之一`), { status: 400 });
  }
  /* 用 localDay() 而不是 toISOString()：UTC 是"另一个时区的今天"。
     东八区早上 6 点录今天的回款，UTC 还停在昨天，于是"到账日晚于今天"被拒 ——
     而同一份文件里放单/签收已经在用 localDay()，只有这条漏改。
     这条路径同时决定默认到账日，用 UTC 会让默认值直接错一天。 */
  const todayStr = localDay();
  const receivedAt = input.received_at ? dateOnly(input.received_at) : todayStr;
  if (!receivedAt) throw Object.assign(new Error('到账日格式必须是 YYYY-MM-DD'), { status: 400 });
  /* 未来的到账日不接受：账是按实际到账对的，允许填明天等于允许账实不符。
     （预收款也发生在今天或更早，没有例外。）*/
  if (receivedAt > todayStr) {
    throw Object.assign(new Error(`到账日 ${receivedAt} 晚于今天 ${todayStr}，回款只记已发生的到账`), { status: 400 });
  }

  return tx(async client => {
    let order = null, currency = String(input.currency || '').trim().toUpperCase(), companyId = null;
    if (orderId) {
      order = (await client.query(
        `SELECT id, amount, currency, company_id, quote_id FROM petin_core.orders
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [orderId, who.tenantId])).rows[0];
      if (!order) throw Object.assign(new Error('订单不存在或不属于当前租户'), { status: 404 });
      currency = currency || String(order.currency || '').trim();
      companyId = order.company_id;
    } else if (quoteId) {
      const q = (await client.query(
        `SELECT id, total, currency, company_id FROM petin_core.quotes
          WHERE id = $1 AND tenant_id = $2`, [quoteId, who.tenantId])).rows[0];
      if (!q) throw Object.assign(new Error('报价不存在或不属于当前租户'), { status: 404 });
      currency = currency || String(q.currency || '').trim();
      companyId = q.company_id;
    } else {
      /* 样品费。币种跟样品走，客户档案也跟样品走 —— 样品可以没有报价，
         但它一定有"寄给谁"。 */
      const smp = (await client.query(
        `SELECT id, product, company_id, fee, fee_currency FROM petinos.samples
          WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [sampleId, who.tenantId])).rows[0];
      if (!smp) throw Object.assign(new Error('样品不存在或不属于当前租户'), { status: 404 });
      currency = currency || String(smp.fee_currency || '').trim();
      companyId = smp.company_id;
      /* 样品费也有超收：收了 1200 但样品费只有 800，多出来的要么退要么抵大货，
         不能静默当成"这单样品收了 1200"。 */
      const fee = Number(smp.fee || 0);
      if (fee > 0 && input.allow_overpay !== true) {
        const paidSample = Number((await client.query(
          `SELECT COALESCE(SUM(amount), 0) AS s FROM petinos.receipts
            WHERE tenant_id = $1 AND sample_id = $2`, [who.tenantId, sampleId])).rows[0].s);
        const due = fee - paidSample;
        if (amount > due + 0.005) {
          throw Object.assign(new Error(
            `本次 ${amount.toFixed(2)} 超过该样品未收样品费 ${Math.max(due, 0).toFixed(2)}（样品费 ${fee.toFixed(2)}，已收 ${paidSample.toFixed(2)}）。` +
            '确认要记溢收（会抵大货或退款），请带 allow_overpay=true 重试'), { status: 409 });
        }
      }
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw Object.assign(new Error('币种必须是 3 位大写代码，如 USD'), { status: 400 });
    }

    /* 超收拦截。部分收款是常态，但收到比订单金额还多只有两种可能：
       填错了金额，或者这是跨订单的预收（那就该记到别的订单上）。
       默认拒绝并告诉对方还差多少；真要记，得显式 allow_overpay。 */
    if (order) {
      const paidSoFar = Number((await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS s FROM petinos.receipts
          WHERE tenant_id = $1 AND order_id = $2`, [who.tenantId, orderId])).rows[0].s);
      const due = Number(order.amount) - paidSoFar;
      if (input.allow_overpay !== true && amount > due + 0.005) {
        throw Object.assign(new Error(
          `本次 ${amount.toFixed(2)} 超过该订单未收余额 ${Math.max(due, 0).toFixed(2)}（订单 ${Number(order.amount).toFixed(2)}，已收 ${paidSoFar.toFixed(2)}）。` +
          '确认要记预收/溢收，请带 allow_overpay=true 重试'), { status: 409 });
      }
    }

    /* 核销目标要验一遍：期次可能属于另一张订单，静默接受会把钱记到别人的期上。 */
    if (scheduleId) {
      if (!orderId) throw Object.assign(new Error('只有订单收款才能核销到期次，报价收款没有分期'), { status: 400 });
      const ps = (await client.query(
        `SELECT id, status FROM petinos.payment_schedule WHERE id=$1 AND tenant_id=$2 AND order_id=$3`,
        [scheduleId, who.tenantId, orderId])).rows[0];
      if (!ps) throw Object.assign(new Error('这个付款期次不存在，或不属于该订单'), { status: 400 });
      if (ps.status === 'waived') throw Object.assign(new Error('这一期已豁免，不能再核销回款'), { status: 409 });
    }

    const id = 'rcpt-' + crypto.randomBytes(4).toString('hex');
    const row = (await client.query(
      `INSERT INTO petinos.receipts
         (id, tenant_id, order_id, quote_id, company_id, amount, currency, method,
          received_at, reference, note, created_by, schedule_id, sample_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [id, who.tenantId, orderId, quoteId || order?.quote_id || null, companyId, amount, currency, method,
       receivedAt, String(input.reference || '').slice(0, 120), String(input.note || '').slice(0, 500), who.name || '',
       scheduleId, sampleId])).rows[0];

    /* 有分期就立刻重算每期已收 —— 在同一个事务里，避免"回款进了但期次没动"
       的中间态被并发读到。 */
    let schedule = null;
    if (orderId) schedule = await recomputeSchedule(who.tenantId, orderId, client);

    /* 全额收讫时把生产单的付款状态推成 received —— 这是「财务确认到账」的
       流水版本。部分收款**不**改成 partial：payment_status 只有 pending/received
       两个取值被界面认，多造一个取值会让"确认到账/开始生产"两个按钮同时消失。 */
    let fullyPaid = false;
    if (orderId) {
      const paidTotal = Number((await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS s FROM petinos.receipts
          WHERE tenant_id = $1 AND order_id = $2`, [who.tenantId, orderId])).rows[0].s);
      fullyPaid = paidTotal >= Number(order.amount) - 0.005;
      if (fullyPaid) {
        await client.query(
          `UPDATE petinos.production_orders
              SET payment_status = 'received',
                  payment_received_at = COALESCE(payment_received_at, now()),
                  payment_reference = CASE WHEN payment_reference = '' THEN $3 ELSE payment_reference END
            WHERE tenant_id = $1 AND order_id = $2 AND payment_status <> 'received'`,
          [who.tenantId, orderId, row.reference || '']);
      }
    }

    await recordEvent(client, 'receipt.created', {
      entity_type: sampleId ? 'sample' : 'order', entity_id: sampleId || orderId || quoteId,
      receipt_id: id, amount, currency, method, received_at: receivedAt, fully_paid: fullyPaid,
      sample_id: sampleId || undefined,
    }, who.name, who.tenantId);

    return {
      receipt: row, fullyPaid,
      schedule: schedule && schedule.length
        ? { summary: scheduleSummary(schedule, currency), items: schedule }
        : null,
    };
  });
}

/* ── 付款计划（定金 / 尾款分期）与核销 ────────────────────────────────────
 *
 * 为什么非要有这张表：receipts 只记"某天到了多少钱"。FOB TT 30% 的客户
 * 打来 2,400，系统不知道这单应收 8,000、这 2,400 是 30% 定金、剩下 5,600
 * 的到期条件是"见提单副本"。于是催款只能凭记忆，交接只能靠嘴。
 *
 * 三条设计取舍，改动前先读：
 *   1. 比例(ratio)与金额(amount)都存。比例是条款，金额是当时的算式结果。
 *      客户谈价减免末期后，金额不再是比例乘出来的，此时以金额为准。
 *   2. status 只能由回款重算，接口不允许直接写 paid。账是钱说了算，
 *      不是点了按钮说了算。要消掉一期用 waived（客户免了尾款）。
 *   3. 回款核销：指定了 schedule_id 的先占位，没指定的按 seq 顺序填最早的
 *      未付期次。客户打钱很少说"这是第二期"，但财务录入时通常是知道的。
 */
const PAY_TRIGGER_LABEL = {
  pi_confirmed: 'PI 确认后',
  before_shipment: '发货前',
  bl_copy: '见提单副本',
  on_arrival: '到港前后',
  after_delivery: '收货后',
  manual: '其它（按到期日）',
};
const PAY_TEMPLATES = {
  '30-70': {
    label: '30% 定金 + 70% 见提单副本',
    items: [{ label: '定金', ratio: 30, trigger: 'pi_confirmed' }, { label: '尾款', ratio: 70, trigger: 'bl_copy' }],
  },
  '50-50': {
    label: '50% 定金 + 50% 发货前',
    items: [{ label: '定金', ratio: 50, trigger: 'pi_confirmed' }, { label: '尾款', ratio: 50, trigger: 'before_shipment' }],
  },
  '20-80': {
    label: '20% 定金 + 80% 见提单副本',
    items: [{ label: '定金', ratio: 20, trigger: 'pi_confirmed' }, { label: '尾款', ratio: 80, trigger: 'bl_copy' }],
  },
  '100': {
    label: '全额预付',
    items: [{ label: '全额预付', ratio: 100, trigger: 'pi_confirmed' }],
  },
};
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/* 重算某一单的每期已收与状态。
   每次都从 receipts 全量重来而不是"增量加减"：删一笔回款、改一次金额、
   手工核销到别的期次，增量算法都会算歪，而全量重算是幂等的、自愈的。 */
async function recomputeSchedule(tenantId, orderId, db = pool) {
  const rows = (await db.query(
    `SELECT * FROM petinos.payment_schedule WHERE tenant_id=$1 AND order_id=$2 ORDER BY seq`,
    [tenantId, orderId])).rows;
  if (!rows.length) return [];
  const grouped = (await db.query(
    `SELECT schedule_id, COALESCE(SUM(amount),0) AS s FROM petinos.receipts
      WHERE tenant_id=$1 AND order_id=$2 GROUP BY schedule_id`, [tenantId, orderId])).rows;
  const explicit = new Map();
  let unallocated = 0;
  for (const g of grouped) {
    if (g.schedule_id) explicit.set(g.schedule_id, Number(g.s));
    else unallocated += Number(g.s);
  }
  const calc = rows.map(r => ({
    row: r,
    amount: Number(r.amount),
    paid: r.status === 'waived' ? 0 : Math.min(explicit.get(r.id) || 0, Number(r.amount)),
  }));
  for (const c of calc) {
    if (c.row.status === 'waived' || unallocated <= 0.005) continue;
    const room = c.amount - c.paid;
    if (room <= 0.005) continue;
    const take = Math.min(room, unallocated);
    c.paid = round2(c.paid + take);
    unallocated = round2(unallocated - take);
  }
  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  for (const c of calc) {
    const status = c.row.status === 'waived' ? 'waived'
      : c.paid >= c.amount - 0.005 ? 'paid'
      : c.paid > 0.005 ? 'partial' : 'pending';
    if (Number(c.row.paid_amount) !== c.paid || c.row.status !== status) {
      await db.query(
        `UPDATE petinos.payment_schedule
            SET paid_amount=$2, status=$3,
                paid_at = CASE WHEN $3='paid' THEN COALESCE(paid_at, now()) ELSE NULL END,
                updated_at = now()
          WHERE id=$1 AND tenant_id=$4`, [c.row.id, c.paid, status, tenantId]);
    }
    const due = c.row.due_date ? String(c.row.due_date).slice(0, 10) : null;
    out.push({
      ...c.row,
      amount: c.amount,
      paid_amount: c.paid,
      status,
      balance: round2(c.amount - c.paid),
      overdueDays: due && c.paid < c.amount - 0.005 ? Math.round((new Date(today) - new Date(due)) / 86400000) : 0,
      triggerLabel: PAY_TRIGGER_LABEL[c.row.trigger] || c.row.trigger,
    });
  }
  return out;
}

function scheduleSummary(items, currency) {
  const live = items.filter(x => x.status !== 'waived');
  const total = round2(live.reduce((s, x) => s + Number(x.amount), 0));
  const paid = round2(live.reduce((s, x) => s + Number(x.paid_amount), 0));
  const overdue = live.filter(x => x.overdueDays > 0);
  const next = live.find(x => x.status !== 'paid') || null;
  return {
    currency,
    total, paid, outstanding: round2(total - paid),
    count: items.length,
    paidCount: live.filter(x => x.status === 'paid').length,
    overdueCount: overdue.length,
    overdueAmount: round2(overdue.reduce((s, x) => s + (Number(x.amount) - Number(x.paid_amount)), 0)),
    nextSeq: next ? next.seq : null,
    nextDue: next ? (next.due_date ? String(next.due_date).slice(0, 10) : null) : null,
  };
}

async function paymentScheduleGet(who, orderId) {
  const order = (await pool.query(
    `SELECT id, amount, currency, quote_id FROM petin_core.orders WHERE id=$1 AND tenant_id=$2`,
    [orderId, who.tenantId])).rows[0];
  if (!order) throw Object.assign(new Error('订单不存在或不属于当前租户'), { status: 404 });
  const items = await recomputeSchedule(who.tenantId, orderId);
  return {
    order: { id: order.id, amount: Number(order.amount), currency: (order.currency || 'USD').trim() },
    items, summary: scheduleSummary(items, (order.currency || 'USD').trim()),
    templates: Object.entries(PAY_TEMPLATES).map(([k, v]) => ({ key: k, label: v.label })),
  };
}

async function paymentScheduleCreate(who, orderId, input) {
  const order = (await pool.query(
    `SELECT id, amount, currency, quote_id FROM petin_core.orders WHERE id=$1 AND tenant_id=$2`,
    [orderId, who.tenantId])).rows[0];
  if (!order) throw Object.assign(new Error('订单不存在或不属于当前租户'), { status: 404 });
  const currency = (order.currency || 'USD').trim();
  const total = Number(order.amount);

  const existing = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.payment_schedule WHERE tenant_id=$1 AND order_id=$2`,
    [who.tenantId, orderId])).rows[0].n;
  /* 已经有分期就不覆盖。改条款等于改合同，必须显式删旧建新 ——
     静默覆盖会把已核销的回款对到不存在的期次上。 */
  if (existing && input.replace !== true) {
    throw Object.assign(new Error(`这一单已经有 ${existing} 期付款计划；改条款请先删掉旧的（或带 replace=true）`), { status: 409 });
  }

  let plan = [];
  if (input.template) {
    const t = PAY_TEMPLATES[String(input.template)];
    if (!t) throw Object.assign(new Error(`未知模板：${input.template}，可选 ${Object.keys(PAY_TEMPLATES).join(' / ')}`), { status: 400 });
    plan = t.items.map(x => ({ ...x }));
  } else if (Array.isArray(input.items) && input.items.length) {
    plan = input.items.map(x => ({
      label: String(x.label || '').trim().slice(0, 40),
      ratio: x.ratio === undefined || x.ratio === null || x.ratio === '' ? null : Number(x.ratio),
      amount: x.amount === undefined || x.amount === null || x.amount === '' ? null : Number(x.amount),
      trigger: PAY_TRIGGER_LABEL[String(x.trigger)] ? String(x.trigger) : 'manual',
      due_date: x.due_date ? dateOnly(x.due_date) : null,
    }));
  } else {
    throw Object.assign(new Error('要么给 template（30-70 / 50-50 / 20-80 / 100），要么给 items'), { status: 400 });
  }
  if (plan.length > 12) throw Object.assign(new Error('分期最多 12 期'), { status: 400 });
  /* 模板里的条目只有 ratio、没有 amount 键。统一补成 null，
     下面"有没有给金额"才能用一个判断 —— 用 undefined 判会漏掉模板这一路，
     于是每期金额都是 undefined，最后报一句"金额不能为负"，跟真正的原因无关。 */
  plan = plan.map(x => ({ ...x, amount: x.amount === undefined ? null : x.amount }));

  /* 金额算法：给了 amount 就用 amount；只给 ratio 就按比例乘。
     最后一行吃掉四舍五入的零头，否则 8,000 按 30/70 拆出来是 2,400 + 5,600
     还好，但 1,000 按 33.33/66.67 拆就会差 0.01，尾期永远差一分钱收不完。 */
  const withRatio = plan.some(x => x.amount === null);
  let assigned = 0;
  plan = plan.map((x, i) => {
    let amount = x.amount;
    if (amount === null) {
      amount = i === plan.length - 1 && withRatio
        ? round2(total - assigned)
        : round2(total * (Number(x.ratio) || 0) / 100);
    }
    assigned = round2(assigned + amount);
    return { ...x, amount };
  });
  if (plan.some(x => !(x.amount >= 0))) throw Object.assign(new Error('金额不能为负'), { status: 400 });
  const sum = round2(plan.reduce((s, x) => s + x.amount, 0));
  /* 不许与订单金额差太多。差一分是舍入，差一块是算错了 ——
     真要让两者不等（比如赠品单），把订单金额改对再来。 */
  if (Math.abs(sum - total) > 0.05) {
    throw Object.assign(new Error(`各期合计 ${sum.toFixed(2)} 与订单金额 ${total.toFixed(2)} 不一致`), { status: 400 });
  }

  return tx(async client => {
    if (existing && input.replace === true) {
      const used = (await client.query(
        `SELECT count(*)::int AS n FROM petinos.receipts WHERE tenant_id=$1 AND order_id=$2 AND schedule_id IS NOT NULL`,
        [who.tenantId, orderId])).rows[0].n;
      if (used) throw Object.assign(new Error(`已有 ${used} 笔回款核销到这些期次上，不能整体替换`), { status: 409 });
      await client.query(`DELETE FROM petinos.payment_schedule WHERE tenant_id=$1 AND order_id=$2`, [who.tenantId, orderId]);
    }
    const made = [];
    for (let i = 0; i < plan.length; i++) {
      const x = plan[i];
      const id = 'pays-' + crypto.randomBytes(5).toString('hex');
      const row = (await client.query(
        `INSERT INTO petinos.payment_schedule
           (id, tenant_id, order_id, quote_id, seq, label, ratio, amount, currency, trigger, due_date, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [id, who.tenantId, orderId, order.quote_id || null, i + 1, x.label || `第 ${i + 1} 期`,
         x.ratio, x.amount, currency, x.trigger, x.due_date, '', who.name || ''])).rows[0];
      made.push(row);
    }
    await recordEvent(client, 'payment_schedule.created', {
      entity_type: 'order', entity_id: orderId, count: made.length, total: sum, currency,
    }, who.name, who.tenantId);
    return made;
  });
}

async function paymentScheduleUpdate(who, id, input) {
  const row = (await pool.query(
    `SELECT * FROM petinos.payment_schedule WHERE id=$1 AND tenant_id=$2`, [id, who.tenantId])).rows[0];
  if (!row) throw Object.assign(new Error('付款期次不存在'), { status: 404 });
  const sets = [], args = [id, who.tenantId];
  for (const f of ['label', 'note']) {
    if (!(f in input)) continue;
    args.push(String(input[f] || '').trim().slice(0, 200)); sets.push(`${f} = $${args.length}`);
  }
  if ('due_date' in input) {
    const d = input.due_date ? dateOnly(input.due_date) : null;
    if (input.due_date && !d) throw Object.assign(new Error('到期日格式必须是 YYYY-MM-DD'), { status: 400 });
    args.push(d); sets.push(`due_date = $${args.length}`);
  }
  if ('ratio' in input) {
    const r = input.ratio === '' || input.ratio === null ? null : Number(input.ratio);
    if (r !== null && (!Number.isFinite(r) || r < 0 || r > 100)) throw Object.assign(new Error('比例必须在 0–100 之间'), { status: 400 });
    args.push(r); sets.push(`ratio = $${args.length}`);
  }
  if ('trigger' in input) {
    if (!PAY_TRIGGER_LABEL[String(input.trigger)]) throw Object.assign(new Error(`未知触发条件：${input.trigger}`), { status: 400 });
    args.push(String(input.trigger)); sets.push(`trigger = $${args.length}`);
  }
  if ('amount' in input) {
    const a = Number(input.amount);
    if (!Number.isFinite(a) || a < 0) throw Object.assign(new Error('金额不能为负'), { status: 400 });
    args.push(round2(a)); sets.push(`amount = $${args.length}`);
  }
  if ('status' in input) {
    /* 只允许 waived / pending 两个入参。paid 必须由回款算出来 ——
       手工标"已付"就是对不上银行流水的假账。 */
    const st = String(input.status);
    if (st === 'paid') throw Object.assign(new Error('不能手工标为已付：登记回款后会自动核销'), { status: 400 });
    if (!['waived', 'pending'].includes(st)) throw Object.assign(new Error('status 只接受 waived / pending'), { status: 400 });
    if (st === 'pending') {
      const paid = Number((await pool.query(
        `SELECT COALESCE(SUM(amount),0) AS s FROM petinos.receipts WHERE tenant_id=$1 AND schedule_id=$2`,
        [who.tenantId, id])).rows[0].s);
      if (paid > 0.005) throw Object.assign(new Error(`这一期已核销 ${paid.toFixed(2)}，不能直接恢复为待付`), { status: 409 });
    }
    if (st === 'waived') {
      const paid = Number((await pool.query(
        `SELECT COALESCE(SUM(amount),0) AS s FROM petinos.receipts WHERE tenant_id=$1 AND schedule_id=$2`,
        [who.tenantId, id])).rows[0].s);
      if (paid > 0.005) throw Object.assign(new Error(`这一期已核销 ${paid.toFixed(2)}，不能豁免`), { status: 409 });
    }
    args.push(st); sets.push(`status = $${args.length}`);
  }
  if (!sets.length) throw Object.assign(new Error('没有要改的字段'), { status: 400 });
  sets.push('updated_at = now()');
  await pool.query(`UPDATE petinos.payment_schedule SET ${sets.join(', ')} WHERE id=$1 AND tenant_id=$2`, args);
  return (await recomputeSchedule(who.tenantId, row.order_id)).find(x => x.id === id);
}

async function paymentScheduleDelete(who, id) {
  const row = (await pool.query(
    `SELECT * FROM petinos.payment_schedule WHERE id=$1 AND tenant_id=$2`, [id, who.tenantId])).rows[0];
  if (!row) throw Object.assign(new Error('付款期次不存在'), { status: 404 });
  const used = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.receipts WHERE tenant_id=$1 AND schedule_id=$2`,
    [who.tenantId, id])).rows[0].n;
  if (used) throw Object.assign(new Error(`这一期已核销 ${used} 笔回款，先把回款改挂到别的期次再删`), { status: 409 });
  await pool.query(`DELETE FROM petinos.payment_schedule WHERE id=$1 AND tenant_id=$2`, [id, who.tenantId]);
  return { deleted: true, orderId: row.order_id };
}

async function arDetail(who, { onlyOutstanding = true } = {}) {
  const rows = (await pool.query(
    `SELECT o.id AS order_id, o.po_no, o.status, o.amount, o.currency, o.etd,
            o.created_at::date AS order_date,
            COALESCE(c.name, '') AS party, COALESCE(c.country_code, '') AS country_code,
            COALESCE(r.paid, 0) AS paid, COALESCE(r.receipt_count, 0)::int AS receipt_count,
            r.last_received_at,
            (o.created_at::date + tt.ar_terms_days) AS due_date
       FROM petin_core.orders o
       JOIN petinos.tenants tt ON tt.id = o.tenant_id
       LEFT JOIN petin_core.companies c ON c.id = o.company_id
       LEFT JOIN LATERAL (
            SELECT SUM(x.amount) AS paid, count(*) AS receipt_count, MAX(x.received_at) AS last_received_at
              FROM petinos.receipts x
             WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id) r ON true
      WHERE o.tenant_id = $1
      ORDER BY o.created_at DESC
      LIMIT 5001`, [who.tenantId])).rows;
  const truncated = rows.length > 5000;
  if (truncated) rows.length = 5000;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const items = rows.map(r => {
    const receivable = Number(r.amount);
    const paid = Number(r.paid);
    const due = r.due_date instanceof Date ? r.due_date : new Date(String(r.due_date) + 'T00:00:00');
    return {
      orderId: r.order_id, poNo: r.po_no, status: r.status, party: r.party || '—',
      country: r.country_code, currency: (r.currency || '').trim(),
      receivable, paid, balance: Number(Math.max(receivable - paid, 0).toFixed(2)),
      orderDate: r.order_date, etd: r.etd, dueDate: r.due_date,
      overdueDays: Math.round((today - due) / 86400000),
      receiptCount: r.receipt_count, lastReceivedAt: r.last_received_at,
    };
  }).filter(r => (onlyOutstanding ? r.balance > 0 : true));
  return { items, truncated, onlyOutstanding };
}

async function listReceipts(who, { orderId = null, limit = 200 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
  return (await pool.query(
    `SELECT r.*, o.po_no FROM petinos.receipts r
       LEFT JOIN petin_core.orders o ON o.id = r.order_id
      WHERE r.tenant_id = $1 AND ($2::text IS NULL OR r.order_id = $2)
      ORDER BY r.received_at DESC, r.created_at DESC LIMIT $3`, [who.tenantId, orderId, n])).rows
    .map(r => ({
      id: r.id, orderId: r.order_id, poNo: r.po_no, quoteId: r.quote_id,
      amount: Number(r.amount), currency: (r.currency || '').trim(), method: r.method,
      receivedAt: r.received_at, reference: r.reference, note: r.note, createdBy: r.created_by,
    }));
}

/* ------------------------------------------------------------ 设置 Settings ---
 * 规格 5.15。只做"改完立刻能验证"的那部分：公司信息、默认币种/语言/时区、
 * 团队成员摘要、权益与权限、数据源就绪度、安全（活跃会话 + 一键下线）。
 * 没做的（端云同步冲突、设备列表、AI 额度）在这里明确标出来，不放按钮。
 */

/* ── 公司抬头 ────────────────────────────────────────────────────────────
   单证上的出口商信息只有一份来源：租户自己的抬头。之前它散在三个
   硬编码里（seller:'PetInOS Demo Supplier'），所以每张 PI 的银行块都是空的。

   letterheadOf() 把 tenants 的一行摊成「表单用的扁平对象」；
   letterheadDoc() 再把它映射成 doc-templates 认的那套键。
   两层分开是因为表单要按业务分组（主体/地址/联系/银行），
   而模板的键名是为了排版历史遗留的（seller / seller_tel / account …），
   硬把两者合成一层，改模板就会连着改表单。 */
function letterheadOf(t) {
  return {
    legal_name: t.legal_name || '',
    tax_id: t.tax_id || '',
    customs_code: t.customs_code || '',
    address: t.address || '',
    city: t.city || '',
    province: t.province || '',
    postcode: t.postcode || '',
    country: t.country || '',
    country_code: (t.country_code || '').trim(),
    phone: t.phone || '',
    email: t.email || '',
    website: t.website || '',
    bank_name: t.bank_name || '',
    bank_address: t.bank_address || '',
    bank_account_name: t.bank_account_name || '',
    bank_account: t.bank_account || '',
    bank_swift: t.bank_swift || '',
    signatory: t.signatory || '',
    letterhead_note: t.letterhead_note || '',
  };
}

/* 还缺哪几项。用来在设置页给出"现在打出来的 PI 会缺什么"，
   而不是一个笼统的"未完善" —— 缺地址和缺 SWIFT 后果完全不同。 */
function letterheadMissing(t) {
  const need = [
    ['legal_name', '出口商全称'],
    ['address', '地址'],
    ['phone', '电话'],
    ['email', '邮箱'],
    ['bank_account_name', '收款人'],
    ['bank_name', '开户行'],
    ['bank_account', '账号'],
    ['bank_swift', 'SWIFT/BIC'],
  ];
  return need.filter(([k]) => !String(t[k] || '').trim()).map(([k, label]) => ({ key: k, label }));
}

/* 拼成一行地址：中国习惯是 省 市 区 路，欧美是 路, 市, 邮编 国家。
   不追求完全本地化 —— 单证上的地址块本来就是自由文本，
   这里只保证不出现空段和重复逗号。 */
function letterheadAddressLine(lh) {
  const tail = [lh.postcode, lh.country].filter(Boolean).join(' ');
  return [lh.address, lh.city, lh.province, tail].filter(v => String(v || '').trim()).join(', ');
}

function letterheadDoc(t) {
  const lh = letterheadOf(t);
  const addr = letterheadAddressLine(lh);
  return {
    seller: lh.legal_name || t.name || '',
    seller_name: lh.legal_name || t.name || '',
    seller_address: addr,
    seller_tel: lh.phone,
    seller_email: lh.email,
    seller_web: lh.website,
    seller_code: lh.customs_code,
    tax_id: lh.tax_id,
    /* PI 的 BANK INFORMATION 块四项。键名照 doc-templates 的既有写法，
       那边 bank_account_name 是 Account Name，account 是 Account No. */
    bank: lh.bank_name,
    bank_address: lh.bank_address,
    bank_account_name: lh.bank_account_name,
    account: lh.bank_account,
    swift: lh.bank_swift,
    signatory: lh.signatory,
    letterhead_note: lh.letterhead_note,
    logo_url: t.logo_url || '',
    brand_color: t.brand_color || '',
  };
}

/* 单据 data 优先、抬头兜底。
   空串也算"没填" —— 前端表单提交时会把未填项一起带上，如果按
   `in data` 判断，抬头会被一串空串盖掉，PI 又变回空白。 */
function withLetterhead(data, lh) {
  const out = { ...(data || {}) };
  for (const [k, v] of Object.entries(lh || {})) {
    if (v === undefined || v === null || String(v).trim() === '') continue;
    const cur = out[k];
    if (cur === undefined || cur === null || String(cur).trim() === '') out[k] = v;
  }
  return out;
}

async function tenantLetterhead(tenantId) {
  const t = (await pool.query('SELECT * FROM petinos.tenants WHERE id = $1', [tenantId])).rows[0];
  return t ? letterheadDoc(t) : {};
}

async function settingsOverview(who, tokenHash = '') {
  const tenant = (await pool.query('SELECT * FROM petinos.tenants WHERE id = $1', [who.tenantId])).rows[0];
  if (!tenant) throw Object.assign(new Error('tenant not found'), { status: 404 });
  const members = (await pool.query(
    `SELECT role, count(*)::int AS n FROM petinos.users WHERE tenant_id = $1 AND status = 'active' GROUP BY role`, [who.tenantId])).rows;
  /* 标题里的「N 个活跃会话」必须是真数，不能是列表长度 —— 列表有 LIMIT，
     一旦会话超过 20 条，报出去的数字就比实际少。 */
  const sessionTotal = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.sessions WHERE tenant_id = $1 AND expires_at > now()`, [who.tenantId])).rows[0].n;
  const sessions = (await pool.query(
    `SELECT s.user_id, s.token_hash, u.name, u.email, s.created_at, s.expires_at
       FROM petinos.sessions s JOIN petinos.users u ON u.id = s.user_id
      WHERE s.tenant_id = $1 AND s.expires_at > now() ORDER BY s.created_at DESC LIMIT 20`, [who.tenantId])).rows
    /* token_hash 只用来判断哪一行是当前会话，绝不出接口 */
    .map(s => ({ user_id: s.user_id, name: s.name, email: s.email,
                 created_at: s.created_at, expires_at: s.expires_at,
                 current: Boolean(tokenHash) && s.token_hash === tokenHash }));
  const mail = (await pool.query('SELECT host, from_addr, username FROM petinos.mail_settings WHERE tenant_id = $1', [who.tenantId])).rows[0];
  const sync = (await pool.query('SELECT entity, last_sync_at, cursor FROM petinos.sync_state ORDER BY entity', [])).rows;
  // feature_flags 的值是 jsonb（{enabled:true}），不是布尔列
  const flags = (await pool.query('SELECT key, value FROM petinos.feature_flags ORDER BY key', [])).rows
    .map(f => ({ key: f.key, enabled: Boolean(f.value && f.value.enabled) }));
  return {
    tenant: {
      id: tenant.id, name: tenant.name, plan: tenant.plan,
      currency: (tenant.currency || 'USD').trim(), locale: tenant.locale || 'zh-CN',
      timezone: tenant.timezone || 'Asia/Shanghai',
      logo_url: tenant.logo_url || '', brand_color: tenant.brand_color || '#0f6b57',
      /* 抬头整包返回，前端表单直接展开，不用逐字段兜底 */
      letterhead: letterheadOf(tenant),
      letterheadReady: letterheadMissing(tenant),
      created_at: tenant.created_at, updated_at: tenant.updated_at,
    },
    me: { email: who.email, name: who.name, role: who.role, permissions: who.permissions || [] },
    catalog: PERMISSION_CATALOG,
    members: members.map(m => ({ role: m.role, count: m.n, permissions: (ROLE_PERMISSIONS[m.role] || []).length })),
    seats: { used: members.reduce((s, m) => s + m.n, 0) },
    sessions,
    sessionTotal,
    sources: {
      mail: mail && mail.host ? { ready: true, host: mail.host, from: mail.from_addr } : { ready: false },
      gpi: sync.find(s => s.entity === 'gpi_companies') || null,
      flags,
    },
    /* 这一栏是"没做"清单，前端据此显示灰色说明而不是假开关 */
    notImplemented: [
      '端云同步冲突与设备列表（规格 6.3）',
      'AI 额度与技能市场计费',
      'WhatsApp / 货代 / 汇率数据源接入',
    ],
  };
}

/* 公司抬头里可以自由填写的那批文本列。
   单独列出来而不是白名单化整张表：tenants 上有 plan / ar_terms_days 这类
   计费与账期字段，不能让设置页顺手改掉。
   bank_swift 与 country_code 不在这里 —— 它们要校验，单独处理。 */
const LETTERHEAD_TEXT_FIELDS = [
  'legal_name', 'tax_id', 'customs_code',
  'address', 'city', 'province', 'postcode', 'country',
  'phone', 'email', 'website',
  'bank_name', 'bank_address', 'bank_account_name', 'bank_account',
  'signatory', 'letterhead_note',
];

async function saveSettings(who, input, tokenHash = '') {
  const sets = [];
  const args = [who.tenantId];
  const text = ['name', 'locale', 'timezone', 'logo_url', 'brand_color', ...LETTERHEAD_TEXT_FIELDS];
  for (const f of text) {
    if (!(f in input)) continue;
    args.push(String(input[f] || '').trim().slice(0, 500));
    sets.push(`${f} = $${args.length}`);
  }
  if ('country_code' in input) {
    const cc = String(input.country_code || '').trim().toUpperCase();
    if (cc && !isIsoCountry(cc)) throw Object.assign(new Error(`${cc} 不是现行的 ISO 国家代码`), { status: 400 });
    args.push(cc || null);
    sets.push(`country_code = $${args.length}`);
  }
  if ('bank_swift' in input) {
    /* SWIFT/BIC 是 8 或 11 位字母数字。允许空（还没开户），但填了就得像。
       这一条错误在 PI 上印出来是灾难：客户照着打款，钱会退回或进不来。 */
    const sw = String(input.bank_swift || '').trim().toUpperCase().replace(/\s+/g, '');
    if (sw && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(sw)) {
      throw Object.assign(new Error('SWIFT/BIC 应为 8 位或 11 位字母数字'), { status: 400 });
    }
    args.push(sw || '');
    sets.push(`bank_swift = $${args.length}`);
  }
  if ('currency' in input) {
    args.push(normCurrency(input.currency));
    sets.push(`currency = $${args.length}`);
  }
  if ('name' in input && !String(input.name || '').trim()) throw Object.assign(new Error('公司名称不能为空'), { status: 400 });
  if ('brand_color' in input && !/^#[0-9a-fA-F]{6}$/.test(String(input.brand_color || ''))) {
    throw Object.assign(new Error('品牌色必须是 #RRGGBB'), { status: 400 });
  }
  if (!sets.length) return settingsOverview(who, tokenHash);
  sets.push('updated_at = now()');
  await pool.query(`UPDATE petinos.tenants SET ${sets.join(', ')} WHERE id = $1`, args);
  return settingsOverview(who, tokenHash);
}

async function revokeOtherSessions(req, who) {
  const token = parseCookies(req)[SESSION_COOKIE];
  const keep = token ? sessionHash(token) : null;
  const r = keep
    ? await pool.query('DELETE FROM petinos.sessions WHERE tenant_id = $1 AND token_hash <> $2', [who.tenantId, keep])
    : await pool.query('DELETE FROM petinos.sessions WHERE tenant_id = $1', [who.tenantId]);
  return { revoked: r.rowCount };
}

function requiredPermission(method, p) {
  /* 「今天」是聚合视图，只读，覆盖四个模块；用最窄的那个权限
     （quotes.read）而不是给它开一个新权限位——任何能看报价的人都能看
     自己的今日队列，看不到别人的租户数据。 */
  if (p === '/api/today') return 'quotes.read';
  if (p.startsWith('/api/org')) return method === 'GET' ? 'org.view' : 'org.manage';
  /* 邀请＝开通账号，权限等级等同改组织：看用 org.view，发/撤用 org.manage。
     注意不要并进 /api/org ——createInvite 里还要按 role 再判一次 admin|manager。 */
  if (p.startsWith('/api/invites')) return method === 'GET' ? 'org.view' : 'org.manage';
  if (p.startsWith('/api/mail')) return 'settings.manage';
  /* 邮件台：读跟看报价同权（销售必须能处理自己客户的来信），写也走 quotes.write。
     「不能绕过人工确认」不靠权限位，靠表约束 —— 权限位挡的是"谁能做"，
     约束挡的是"能不能跳过确认这个步骤"，两件事不一样。 */
  if (p.startsWith('/api/inbox') || p.startsWith('/api/followup')) return method === 'GET' ? 'quotes.read' : 'quotes.write';
  /* 智能体：跑循环和批审批都是写动作（会改任务/草稿），只有列表是读。 */
  if (p.startsWith('/api/agent')) return method === 'GET' ? 'quotes.read' : 'quotes.write';
  /* 自动化：读（今天挑中了谁、跑没跑）跟看报价同权；建/改/立即运行要主管级，
     因为一次运行＝批量生成 10 封对外开发信。 */
  if (p.startsWith('/api/automation')) return method === 'GET' ? 'quotes.read' : 'quotes.approve';
  /* 任务：销售自己就能建、能关。任务的"权限"靠归属与可见范围，不靠权限位。 */
  if (p.startsWith('/api/tasks')) return method === 'GET' ? 'quotes.read' : 'quotes.write';
  /* 工单：谁都能提、能追自己的单，不引入额外权限位（同任务的理由）。 */
  if (p.startsWith('/api/support')) return method === 'GET' ? 'quotes.read' : 'quotes.write';
  /* 采购：读需求/算成本同报价；审批是写动作（会锁版本），走 quotes.write。 */
  /* 白标：改品牌会影响所有对外报表抬头，用 quotes.write 足够（租户内隔离）。 */
  /* 权益：查询同报价读；consume 改用量计数、grant 改套餐，都属写。 */
  if (p.startsWith('/api/geo')) return method === 'GET' ? 'geo.read' : 'geo.write';
  /* 官网 GEO 可见度引擎（gcx_ 表）：/api/gc 提示词库、/api/visibility/* 可见度检查，
     都属 GEO 域，沿用 geo.read/geo.write。注意不碰 /api/companies（那是 GPI 企业名录，
     走 intel.read，见下方 /api/enterprises 那行）。 */
  if (p.startsWith('/api/gc') || p.startsWith('/api/visibility')) return method === 'GET' ? 'geo.read' : 'geo.write';
  if (p.startsWith('/api/notes') || p.startsWith('/api/calendar')) return method === 'GET' ? 'notes.read' : 'notes.write';
  if (p.startsWith('/api/products') || p.startsWith('/api/catalogs') || p.startsWith('/api/oem')) return method === 'GET' ? 'products.read' : 'products.write';
  /* 店铺授权导入：本质是往商品主档里批量写 SKU，权限跟改商品一致。
     端点里再判一次 admin|manager —— 拉取会带出店铺凭证，sales 不该碰。 */
  if (p.startsWith('/api/store')) return 'products.write';
  /* HS 归类是商品主数据的延伸：能改商品的人才能改它 */
  if (p.startsWith('/api/hs-categories')) return method === 'GET' ? 'products.read' : 'products.write';
  /* 汇率：看是 everyone 的事（单据要折算得让人知道），改是 products.write 且端点里再判 admin/manager */
  if (p.startsWith('/api/fx')) return method === 'GET' ? 'products.read' : 'products.write';
  /* 单证号预览：只是读序号表，能看报价的人就能看，不该给销售添一道门槛。 */
  if (p.startsWith('/api/doc-no')) return 'quotes.read';
  if (p.startsWith('/api/compliance')) return method === 'GET' ? 'compliance.read' : 'compliance.write';
  if (p.startsWith('/api/production-orders')) {
    if (p.endsWith('/payment-confirm')) return 'payments.confirm';
    if (p.endsWith('/production-start')) return 'orders.write';
    return method === 'GET' ? 'orders.read' : 'orders.write';
  }
  if (p.startsWith('/api/orders')) return method === 'GET' ? 'orders.read' : 'orders.write';
  /* 付款条款属于合同条件，改它跟改订单同级；看跟看订单同级。
     真正"钱到账"的动作仍然走 /api/receipts 的 payments.confirm。 */
  if (p.startsWith('/api/payment-schedule')) return method === 'GET' ? 'orders.read' : 'orders.write';
  if (p.startsWith('/api/quotes')) {
    if (method === 'GET') return 'quotes.read';
    if (p.includes('/approve') || p.includes('/reject')) return 'quotes.approve';
    return 'quotes.write';
  }
  /* 订单流程视图只是把已有记录归拢起来读，不写任何东西 → 跟看报价同权。 */
  if (p.startsWith('/api/flow')) return 'quotes.read';
  if (p.startsWith('/api/pipeline')) return method === 'GET' ? 'pipeline.read' : 'pipeline.write';
  if (p.startsWith('/api/shipments')) return method === 'GET' ? 'orders.read' : 'orders.write';
  /* 报表原本要求 org.view，但 finance 角色没有这个权限 —— 财务打不开报表是
     明显的错位。改用 quotes.read：四个角色都有，且报表里的每一块（商机/报价/
     订单/回款）都不超出报价可见范围。
     2026-11-01 拍板：保留现状，**销售能看报表**（要看他自己的商机转化与回款），
     设置页仍然是 org.view/org.manage。别把这条当漏洞"顺手收紧"。 */
  if (p.startsWith('/api/reports')) return 'quotes.read';
  /* 查回款＝看订单；登记回款是财务动作，只有 finance/admin 有 payments.confirm */
  if (p.startsWith('/api/receipts')) return method === 'GET' ? 'orders.read' : 'payments.confirm';
  /* 样品台账：跟着订单看（sales 也要能记自己寄的样），写不涉及钱，orders.write 足够。 */
  if (p.startsWith('/api/samples')) return method === 'GET' ? 'orders.read' : 'orders.write';
  /* 验货记录跟样品同理：看得懂订单的人才看得懂验货结论。
     让步接收是"同意发不合格货"，属于订单写入权限，不额外提级 —— 但它一定有留痕。 */
  if (p.startsWith('/api/inspections')) return method === 'GET' ? 'orders.read' : 'orders.write';
  /* 合同/发票清单只是把已有单据按类型捞出来，读权限跟报价一致。 */
  if (p.startsWith('/api/biz-documents')) return 'quotes.read';
  /* 供应商报价＝采购底价，读写分开：能看订单的人都能看，能改的只有采购角色。 */
  if (p.startsWith('/api/suppliers')) return method === 'GET' ? 'orders.read' : 'suppliers.manage';
  if (p.startsWith('/api/settings')) return method === 'GET' ? 'org.view' : 'org.manage';
  if (p.startsWith('/api/approvals')) return method === 'GET' ? 'quotes.read' : 'quotes.approve';
  if (p.startsWith('/api/intel') || p.startsWith('/api/gpi') || p.startsWith('/api/enterprises')) return method === 'GET' ? 'intel.read' : 'intel.write';
  /* 本地客户库就是「我的客户」：读走 pipeline.read（销售必须能看自己的客户），
     写（导入后编辑、转成客户主档）走 pipeline.write。 */
  /* 地址判国家：preview 与 scan 都是只读（只出建议、不写库），按 pipeline.read 放行；
     真正会改库的只有 apply，才要 pipeline.write。不对这两条做例外的话，
     scan 是 POST 会被下面 /api/accounts 那条接成 pipeline.write，只读角色就用不了。 */
  if (p === '/api/accounts/geo/preview' || p === '/api/accounts/geo/scan') return 'pipeline.read';
  if (p.startsWith('/api/accounts')) return method === 'GET' ? 'pipeline.read' : 'pipeline.write';
  /* 展会/市场活动：读跟情报同级（谁都能看），写只有 admin/manager 的 intel.write。 */
  if (p.startsWith('/api/trade-shows')) return method === 'GET' ? 'intel.read' : 'intel.write';
  return null;
}

function actor(req) {
  // `departmentId` is carried through so that anything attributed to the
  // actor — agent runs above all — lands in the same department the person
  // sits in. resolveAuth has always selected it; actor() used to drop it,
  // which is why agent_runs had no owner to record.
  if (req.auth) return { role: req.auth.role, name: req.auth.name, email: req.auth.email, tenantId: req.auth.tenantId, userId: req.auth.userId, departmentId: req.auth.departmentId || null, permissions: req.auth.permissions || ROLE_PERMISSIONS[req.auth.role] || [] };
  const role = String(req.headers['x-petinos-role'] || 'sales').toLowerCase();
  const safeRole = ROLES.has(role) ? role : 'sales';
  const name = String(req.headers['x-petinos-user'] || ROLE_NAMES[safeRole]).slice(0, 80);
  return { role: safeRole, name, email: '', tenantId: 'tenant-demo', userId: 'demo-' + safeRole, departmentId: null, permissions: ROLE_PERMISSIONS[safeRole] || [] };
}
function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const out = {};
  for (const part of raw.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0,i).trim()] = decodeURIComponent(part.slice(i+1).trim()); }
  return out;
}
function sessionHash(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

/* 当前请求自己的会话哈希。只用来在设置页标出「这一条是当前这台设备」，
   绝不回传 —— 列表里要能认出自己，否则「下线其他设备」等于闭着眼按。 */
function reqSessionHash(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  return token ? sessionHash(token) : '';
}
function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const got = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(hash, 'hex'));
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
}

/* 口令策略的唯一判定点。
 * 原先三处各写一遍（邀请接受写中文提示、改密码写英文、建成员只判长度不判弱），
 * 结果同一条弱口令换个入口就能过。现在三处都走这里，改规则只改一个地方。 */
const PASSWORD_MIN = 10;
/* 2026-10-31 按决策放宽为三条：长度 / 重复字符 / 精确命中弱口令表。
 * 上一版按子串拒（含 "password" 就挡），会把 NewPassword2026! 这类真实用户选择也挡掉，
 * 客户在重置页反复被拒的代价大于那点边际强度收益。这里改回精确匹配。
 * 保留"首尾空白"这一条不是为了强度，而是为了正确性：登录端点会把口令尾部空白
 * 去掉（replace(/\s+$/,'')），所以带尾随空白的口令从一开始就登不进去，
 * 不能允许它被设置成功 —— 那不是策略，那是个会把人锁在门外的 bug。 */
const PASSWORD_WEAK_EXACT = [
  'password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd',
  '1234567890', '123456789', 'qwertyuiop', 'qwerty123', '1qaz2wsx3edc',
  'admin12345', 'administrator', 'letmein123', 'welcome123', 'iloveyou123',
  'abc123456', '1111111111', '0000000000', 'a123456789', 'changeme123',
  'petin12345', 'petinos123',
];
function passwordPolicy(pw) {
  const s = String(pw || '');
  if (s.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
  if (s.length > 200) return '密码太长（上限 200 位）';
  if (/^\s|\s$/.test(s)) return '密码首尾不能是空白字符（登录时会忽略尾部空白，这样的密码会登不进去）';
  if (/^(.)\1+$/.test(s)) return '密码不能是同一个字符重复';
  if (PASSWORD_WEAK_EXACT.includes(s.toLowerCase())) return '这个密码太常见，换一个';
  return '';
}

/* ── 登录节流与锁号（04x / 评估 §4.1 第 1 条）───────────────────────
 *
 * 公开注册的入场券。没有它，撞库脚本可以直接打；有了它，一颗密码要试
 * 5 次就得等 15 分钟，而 IP 维度再兜住"换邮箱撒网"那种。
 *
 * 四条设计约束：
 *  1. 计数落库不落内存 —— 进程重启就清零的限流等于没有。
 *  2. 邮箱 + IP 双维度分别计数，两个方向各堵一边。
 *  3. 登录成功即清掉该邮箱的失败计数 —— 否则正常用户手抖几次被自己锁在门外。
 *  4. 账号不存在时也要跑一次 verifyPassword：不然"查无此人"会快一个数量级，
 *     时间差本身就是一个可以枚举邮箱的旁路。 */
const LOGIN_WINDOW_MIN = Number(process.env.LOGIN_WINDOW_MIN || 15);
const LOGIN_MAX_FAIL_EMAIL = Number(process.env.LOGIN_MAX_FAIL_EMAIL || 5);
const LOGIN_MAX_FAIL_IP = Number(process.env.LOGIN_MAX_FAIL_IP || 20);
/* 用来给"查无此人"补齐耗时；只算一次，别放进请求路径 */
const DUMMY_PASSWORD_HASH = hashPassword('not-a-real-password');

function clientIp(req) {
  /* 生产在 nginx 后面：nginx 用 $remote_addr 覆盖写 X-Real-IP，客户端伪造不了。
     X-Forwarded-For 是追加语义（$proxy_add_x_forwarded_for），只有最后一跳可信。
     应用端口只绑 127.0.0.1，外部打不到，所以信这两个头是安全的。 */
  const real = String(req.headers['x-real-ip'] || '').trim();
  if (real) return real.slice(0, 64);
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (xff.length) return xff[xff.length - 1].slice(0, 64);
  return String(req.socket?.remoteAddress || '').slice(0, 64);
}

async function loginThrottle(canon, ip) {
  const row = (await pool.query(
    `SELECT count(*) FILTER (WHERE email_canonical = $1)::int AS by_email,
            count(*) FILTER (WHERE ip = $2)::int             AS by_ip,
            min(created_at) FILTER (WHERE email_canonical = $1) AS first_email,
            min(created_at) FILTER (WHERE ip = $2)             AS first_ip
       FROM petinos.auth_attempts
      WHERE ok = false
        AND created_at > now() - ($3 || ' minutes')::interval
        AND (email_canonical = $1 OR ip = $2)`,
    [canon, ip, String(LOGIN_WINDOW_MIN)])).rows[0];

  const failsEmail = Number(row.by_email || 0);
  const failsIp = Number(row.by_ip || 0);
  const blockedEmail = failsEmail >= LOGIN_MAX_FAIL_EMAIL;
  const blockedIp = failsIp >= LOGIN_MAX_FAIL_IP;
  if (!blockedEmail && !blockedIp) {
    return { blocked: false, fails_email: failsEmail, attempts_left: Math.max(0, LOGIN_MAX_FAIL_EMAIL - failsEmail) };
  }
  const since = new Date(blockedEmail ? row.first_email : row.first_ip).getTime();
  const until = since + LOGIN_WINDOW_MIN * 60000;
  const retrySec = Math.max(60, Math.ceil((until - Date.now()) / 1000));
  return {
    blocked: true,
    scope: blockedEmail ? 'email' : 'ip',
    retry_after: retrySec,
    retry_after_min: Math.max(1, Math.ceil(retrySec / 60)),
    fails_email: failsEmail, fails_ip: failsIp,
  };
}

async function recordLoginAttempt(canon, ip, ok, reason, ua = '') {
  await pool.query(
    `INSERT INTO petinos.auth_attempts (email_canonical, ip, ok, reason, user_agent)
     VALUES ($1,$2,$3,$4,$5)`,
    [canon, ip, Boolean(ok), String(reason || ''), String(ua || '').slice(0, 200)]);
  if (ok) {
    /* 成功一次就把这个邮箱的失败清零：真实用户不应该被自己之前的手抖累计锁死 */
    await pool.query('DELETE FROM petinos.auth_attempts WHERE email_canonical=$1 AND ok=false', [canon]);
  }
  /* 顺手清理七天前的流水（2% 概率触发，不占请求路径）。只按时间删，不按成败 ——
     成功记录是事后取证用的，别为了省空间丢掉。 */
  if (Math.random() < 0.02) {
    pool.query(`DELETE FROM petinos.auth_attempts WHERE created_at < now() - interval '7 days'`)
      .catch(() => {});
  }
}

/* ── 身份层（A：枢纽落在第二代 petinos 库）───────────────────────────
 *
 * 模型是「一个身份 + 三处投影」，不是「账号同步」：
 *   identity（主） 1 ── N identity_site_link（派生）
 * 同步要双向复制，冲突永远收敛不了；投影是单向派生，某站挂了只影响该站登录。
 *
 * 三条不许松的约束：
 *   1. 钱不进身份库。付费主体在 GlobalPetIndex（Stripe/Apple）与 JFPS（WooCommerce），
 *      这里只回答"谁是谁、在哪站有账号"。
 *   2. 归一化只有 canonicalEmail 一个函数；角色邮箱不自动合并，落 conflict 队列。
 *   3. resolve() 是唯一裁决点，站点代码不许自己读 plan。 */

/* 角色邮箱前缀。这些地址背后通常是"一个部门"而不是"一个人"，
   自动按邮箱合并会把两家公司的 sales@ 合成同一个身份 —— 宁可留着不并。 */
const ROLE_LOCALPART = new Set(['info','sales','contact','support','admin','office','hello',
  'service','marketing','enquiry','inquiry','hr','finance','billing','noreply','no-reply']);

/* 刻意不做「去 +tag」「gmail 去点」：那两条会误合并，而合并错比不合并不回来 */
function canonicalEmail(raw) {
  const e = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return '';
  return e;
}
function isRoleMailbox(canonical) {
  return ROLE_LOCALPART.has(String(canonical).split('@')[0]);
}
async function flagIdentityConflict(canonical, site, localUserId, reason, payload = {}) {
  await pool.query(
    `INSERT INTO petinos.identity_conflict (email_canonical, site, local_user_id, reason, payload)
     VALUES ($1,$2,$3,$4,$5::jsonb)
     ON CONFLICT (email_canonical, site, local_user_id) DO NOTHING`,
    [canonical, site, String(localUserId || ''), reason, JSON.stringify(payload)]);
}
async function ensureIdentity(email, displayName = '', opts = {}) {
  const canon = canonicalEmail(email);
  if (!canon) throw Object.assign(new Error('邮箱格式不对'), { status: 400 });
  const found = (await pool.query('SELECT * FROM petinos.identity WHERE email_canonical=$1', [canon])).rows[0];
  if (found) return found;
  const id = 'idn-' + crypto.randomBytes(8).toString('hex');
  const row = (await pool.query(
    `INSERT INTO petinos.identity (id,email_canonical,email_display,display_name,status)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (email_canonical) DO UPDATE SET updated_at=now()
     RETURNING *`,
    [id, canon, String(email).trim(), String(displayName || '').slice(0, 120), opts.status || 'active'])).rows[0];
  if (isRoleMailbox(canon)) {
    await flagIdentityConflict(canon, opts.site || 'petinos', opts.localUserId || '',
      'role_mailbox', { email: String(email).trim(), displayName });
  }
  return row;
}
async function linkIdentity(identityId, site, localUserId, opts = {}) {
  await pool.query(
    `INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status,tenant_id,meta,last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now())
     ON CONFLICT (site, local_user_id) DO UPDATE
        SET identity_id = EXCLUDED.identity_id,
            role        = EXCLUDED.role,
            status      = EXCLUDED.status,
            tenant_id   = COALESCE(EXCLUDED.tenant_id, petinos.identity_site_link.tenant_id),
            last_seen_at = now()`,
    [identityId, site, localUserId, opts.role || '', opts.status || 'active',
     opts.tenantId || null, JSON.stringify(opts.meta || {})]);
}

/* resolve(capability, identity, site)：唯一裁决点（PRD §3.3）。
 * 返回 sources 是刻意的 —— 出问题时要能回答"这条放行是根据什么"。 */
async function resolveCapability(capability, identityId, site = 'petinos') {
  const out = { capability, site, identity_id: identityId, allowed: false, reason: '', sources: [] };
  if (!capability) throw Object.assign(new Error('capability required'), { status: 400 });
  const ident = (await pool.query('SELECT * FROM petinos.identity WHERE id=$1', [identityId])).rows[0];
  if (!ident) { out.reason = 'identity_not_found'; return out; }

  out.sources.push(`identity:${ident.status}`);
  if (ident.status === 'merged')   { out.reason = 'identity_merged';   return out; }
  if (ident.status === 'disabled') { out.reason = 'identity_disabled'; return out; }

  const link = (await pool.query(
    'SELECT * FROM petinos.identity_site_link WHERE identity_id=$1 AND site=$2', [identityId, site])).rows[0];
  if (!link) { out.reason = 'no_site_link'; return out; }

  out.sources.push(`site_link:${link.status}`);
  if (link.status !== 'active') { out.reason = `link_${link.status}`; return out; }

  /* 第一代站点与 WP 站的权益在各自库里（Stripe / WooCommerce / gpi_plan）。
     身份库不复制那笔钱，所以这里只能给"该站有账号"，给不了"该站有这个能力"。 */
  if (site !== 'petinos') { out.reason = `entitlement_lives_on_${site}`; return out; }

  /* tenants 表没有 status 列（2026-10-31 实测 10 列：id/name/plan/currency/locale/
     timezone/logo_url/brand_color/created_at/updated_at），所以这里只能按 plan 判，
     不要写 tenant.status —— 那会让整条裁决抛 42703，看起来像"权限系统坏了"。 */
  const tenant = (await pool.query('SELECT id,name,plan FROM petinos.tenants WHERE id=$1', [link.tenant_id])).rows[0];
  if (!tenant) { out.reason = 'tenant_missing'; return out; }
  out.sources.push(`tenant:${tenant.plan}`);

  if (capability === 'workbench.access') { out.allowed = true; out.reason = 'ok'; return out; }

  const overrides = (await pool.query(
    'SELECT permission,allowed FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2',
    [link.tenant_id, link.local_user_id])).rows;
  const perms = effectivePermissions(link.role, overrides);
  out.sources.push(`role:${link.role}(${perms.length})`);
  out.allowed = perms.includes(capability);
  out.reason = out.allowed ? 'ok' : 'capability_not_granted';
  return out;
}

/* 当前登录者的身份视图：本人 + 各站投影 + 几个关键裁决 */
async function myIdentity(who) {
  const out = { identity: null, links: [], resolves: {} };
  if (!who.userId || String(who.userId).startsWith('demo-')) return out;   // 角色头模拟下没有真用户
  const link = (await pool.query(
    `SELECT * FROM petinos.identity_site_link WHERE site='petinos' AND local_user_id=$1`, [who.userId])).rows[0];
  if (!link) {
    /* 老账号在 043 之前建的，第一次访问时补投影，别让"你的身份不存在"变成线上故障 */
    const u = (await pool.query('SELECT id,email,name,role,status,tenant_id FROM petinos.users WHERE id=$1', [who.userId])).rows[0];
    if (!u) return out;
    const ident = await ensureIdentity(u.email, u.name, { site: 'petinos', localUserId: u.id });
    await linkIdentity(ident.id, 'petinos', u.id, { role: u.role, tenantId: u.tenant_id,
      status: u.status === 'active' ? 'active' : 'revoked' });
  }
  const fresh = (await pool.query(
    `SELECT * FROM petinos.identity_site_link WHERE site='petinos' AND local_user_id=$1`, [who.userId])).rows[0];
  if (!fresh) return out;
  out.identity = (await pool.query('SELECT id,email_canonical,email_display,display_name,status FROM petinos.identity WHERE id=$1',
    [fresh.identity_id])).rows[0] || null;
  out.links = (await pool.query(
    `SELECT site, local_user_id, role, status, tenant_id, linked_at
       FROM petinos.identity_site_link WHERE identity_id=$1 ORDER BY site`, [fresh.identity_id])).rows;
  for (const cap of ['workbench.access', 'quotes.write', 'quotes.approve', 'org.manage']) {
    out.resolves[cap] = await resolveCapability(cap, fresh.identity_id, 'petinos');
  }
  return out;
}

/* ── 邀请（C 档①：先「开通」，不是「注册」）───────────────────────── */
const INVITE_TTL_DAYS = 14;

async function createInvite(input, who) {
  if (!['admin', 'manager'].includes(who.role)) throw Object.assign(new Error('只有管理员或经理可以邀请成员'), { status: 403 });
  const email = String(input.email || '').trim();
  const canon = canonicalEmail(email);
  if (!canon) throw Object.assign(new Error('邮箱格式不对'), { status: 400 });
  const role = ROLES.has(String(input.role || '').toLowerCase()) ? String(input.role).toLowerCase() : 'sales';
  const exists = (await pool.query(
    `SELECT 1 FROM petinos.users WHERE lower(btrim(email))=$1 AND tenant_id=$2`, [canon, who.tenantId])).rowCount;
  if (exists) throw Object.assign(new Error('这个邮箱已经是本租户的成员，不用再邀请'), { status: 409 });
  const days = Math.min(30, Math.max(1, Number(input.days) || INVITE_TTL_DAYS));
  const token = crypto.randomBytes(24).toString('hex');
  try {
    const r = (await pool.query(
      `INSERT INTO petinos.invites (token,tenant_id,email,email_canonical,name,role,invited_by,note,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()+ ($9 || ' days')::interval)
       RETURNING id, token, email, role, status, expires_at`,
      [token, who.tenantId, email, canon, String(input.name || '').slice(0, 120), role,
       who.name || '', String(input.note || '').slice(0, 500), days])).rows[0];
    return { id: Number(r.id), token: r.token, path: `/i/${r.token}`, email: r.email,
             role: r.role, status: r.status, expires_at: r.expires_at };
  } catch (e) {
    /* 同一租户同一邮箱只能有一张未用邀请，否则发两张、点哪张都对，账就乱了 */
    if (e.code === '23505') throw Object.assign(new Error('这个邮箱已有一张未使用的邀请，先撤回再发'), { status: 409 });
    throw e;
  }
}
async function listInvites(who) {
  const rows = (await pool.query(
    `SELECT id, token, email, name, role, status, invited_by, note, expires_at, accepted_at, accepted_user_id, created_at
       FROM petinos.invites WHERE tenant_id=$1
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 50`, [who.tenantId])).rows;
  return rows.map(r => ({
    id: Number(r.id), token: r.token, path: `/i/${r.token}`, email: r.email, name: r.name || '',
    role: r.role, status: r.status, invited_by: r.invited_by || '', note: r.note || '',
    expires_at: r.expires_at, accepted_at: r.accepted_at, accepted_user_id: r.accepted_user_id,
    expired: r.status === 'pending' && new Date(r.expires_at).getTime() <= Date.now(),
    created_at: r.created_at,
  }));
}
async function revokeInvite(id, who) {
  const r = await pool.query(
    `UPDATE petinos.invites SET status='revoked'
      WHERE id=$1 AND tenant_id=$2 AND status='pending' RETURNING id`, [id, who.tenantId]);
  if (!r.rowCount) throw Object.assign(new Error('邀请不存在或已经用过'), { status: 404 });
  return { id: Number(id), status: 'revoked' };
}
async function publicInvite(token) {
  const r = (await pool.query(
    `SELECT i.*, t.name AS tenant_name FROM petinos.invites i
       JOIN petinos.tenants t ON t.id=i.tenant_id WHERE i.token=$1`, [token])).rows[0];
  if (!r) return { valid: false, reason: 'not_found', error: '邀请链接无效' };
  if (r.status === 'accepted') return { valid: false, reason: 'accepted', error: '这张邀请已经用过了，请直接登录' };
  if (r.status === 'revoked') return { valid: false, reason: 'revoked', error: '这张邀请已被撤回，请联系邀请人' };
  if (new Date(r.expires_at).getTime() <= Date.now()) return { valid: false, reason: 'expired', error: '邀请已过期，请联系邀请人重新发一张' };
  return {
    valid: true, email: r.email, name: r.name || '', role: r.role,
    tenant: { id: r.tenant_id, name: r.tenant_name },
    expires_at: r.expires_at, invited_by: r.invited_by || '', note: r.note || '',
  };
}
/* 接受邀请＝开通，不是注册：没有表单挑租户、没有试用、没有公开入口。
 * 一次成功 = users + identity + site_link 三处一起落，缺一处就会出现
 * "能登录但工作台里查不到这个人"或"有身份但登不进来"。 */
async function acceptInvite(token, input) {
  const password = String(input.password || '');
  const pwErr = passwordPolicy(password);
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 });
  const name = String(input.name || '').trim().slice(0, 120);
  /* invites / tenants 不在 RLS 管辖内，可以先读；拿到 tenant_id 立刻设上下文，
     否则 tx 里对 users 的读写会被 fail-closed 挡成 0 行 —— 表现是"邀请无效"，
     查错方向会跑到邀请码上去。 */
  const pre = (await pool.query('SELECT tenant_id FROM petinos.invites WHERE token=$1', [token])).rows[0];
  if (!pre) throw Object.assign(new Error('邀请链接无效'), { status: 404 });
  await bindTenant(pre.tenant_id);
  return tx(async client => {
    const inv = (await client.query(
      'SELECT * FROM petinos.invites WHERE token=$1 FOR UPDATE', [token])).rows[0];
    if (!inv) throw Object.assign(new Error('邀请链接无效'), { status: 404 });
    if (inv.status === 'accepted') throw Object.assign(new Error('这张邀请已经用过了，请直接登录'), { status: 409 });
    if (inv.status === 'revoked') throw Object.assign(new Error('这张邀请已被撤回'), { status: 409 });
    if (new Date(inv.expires_at).getTime() <= Date.now()) throw Object.assign(new Error('邀请已过期'), { status: 410 });
    if (await client.query('SELECT 1 FROM petinos.users WHERE lower(btrim(email))=$1 AND tenant_id=$2',
          [inv.email_canonical, inv.tenant_id]).rowCount) {
      throw Object.assign(new Error('这个邮箱已经是本租户的成员，直接登录即可'), { status: 409 });
    }
    const userId = 'user-' + crypto.randomBytes(6).toString('hex');
    const user = (await client.query(
      `INSERT INTO petinos.users (id,tenant_id,email,name,role,password_hash,status,title)
       VALUES ($1,$2,$3,$4,$5,$6,'active','') RETURNING id,email,name,role,tenant_id`,
      [userId, inv.tenant_id, inv.email, name || inv.name || inv.email.split('@')[0], inv.role,
       hashPassword(password)])).rows[0];

    /* 身份：如果这个人已经在别的站存在（同一个邮箱），就地挂上去而不是新建 */
    const canon = inv.email_canonical;
    let ident = (await client.query('SELECT * FROM petinos.identity WHERE email_canonical=$1', [canon])).rows[0];
    if (!ident) {
      ident = (await client.query(
        `INSERT INTO petinos.identity (id,email_canonical,email_display,display_name,status)
         VALUES ($1,$2,$3,$4,'active') RETURNING *`,
        ['idn-' + crypto.randomBytes(8).toString('hex'), canon, inv.email, user.name])).rows[0];
    }
    await client.query(
      `INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status,tenant_id,last_seen_at)
       VALUES ($1,'petinos',$2,$3,'active',$4,now())
       ON CONFLICT (site, local_user_id) DO UPDATE
          SET identity_id=EXCLUDED.identity_id, role=EXCLUDED.role, status='active',
              tenant_id=EXCLUDED.tenant_id, last_seen_at=now()`,
      [ident.id, user.id, inv.role, inv.tenant_id]);
    if (isRoleMailbox(canon)) {
      await client.query(
        `INSERT INTO petinos.identity_conflict (email_canonical,site,local_user_id,reason,payload)
         VALUES ($1,'petinos',$2,'role_mailbox',$3::jsonb)
         ON CONFLICT (email_canonical,site,local_user_id) DO NOTHING`,
        [canon, user.id, JSON.stringify({ email: inv.email, source: 'invite-accept', invite_id: Number(inv.id) })]);
    }
    await client.query(`UPDATE petinos.invites SET status='accepted', accepted_at=now(), accepted_user_id=$1 WHERE id=$2`,
      [user.id, inv.id]);
    await client.query(
      `INSERT INTO petinos.events (tenant_id,aggregate_type,aggregate_id,type,payload,actor)
       VALUES ($1,'identity',$2,'identity.invite_accepted',$3::jsonb,$4)`,
      [inv.tenant_id, ident.id, JSON.stringify({ invite_id: Number(inv.id), user_id: user.id, role: inv.role, site: 'petinos' }), user.email]);
    return { user, identity_id: ident.id, invite_id: Number(inv.id), tenant_id: inv.tenant_id };
  });
}
async function resolveAuth(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  /* fail-closed 之后这里必须走 auth_session()：认证本身发生在"知道租户之前"，
     直接 JOIN sessions/users 会拿到 0 行，等于把所有人登出。 */
  const r = await pool.query('SELECT * FROM petinos.auth_session($1)', [sessionHash(token)]);
  if (!r.rowCount) return null;
  const x = r.rows[0];
  await bindTenant(x.tenant_id);
  const overrides = (await pool.query('SELECT permission,allowed FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2', [x.tenant_id, x.user_id])).rows;
  return { userId: x.user_id, tenantId: x.tenant_id, tenantName: x.tenant_name, email: x.email, name: x.name, role: x.role, title: x.title || '', departmentId: x.department_id || null, permissions: effectivePermissions(x.role, overrides) };
}

function json(res, code, payload) {
  /* 状态码必须落在 100–599。
     这道闸门是拿真实事故换来的：parseCatalog 把 execFileSync 的 err.status
     （子进程退出码 1）当 HTTP 码传进来，node 抛 ERR_HTTP_INVALID_STATUS_CODE，
     **整个进程退出** —— 一份解析不了的 CSV 能把所有人的请求一起打断。
     上游怎么错都不该让服务死，所以这里兜一层，记日志但继续提供服务。 */
  const n = Number(code);
  const safe = Number.isInteger(n) && n >= 100 && n <= 599 ? n : 500;
  if (safe !== n) console.error(`[http] 状态码 ${JSON.stringify(code)} 不合法，按 500 处理：${String(payload && payload.error || '').slice(0, 120)}`);
  res.writeHead(safe, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS });
  res.end(JSON.stringify(payload));
}

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.length > 2 * 1024 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
  return JSON.parse(raw || '{}');
}

/* 导入上传专用。base64 会让体积膨胀约 4/3，一个 3MB 的 xlsx 在 JSON 里就是 4MB，
 * 2MB 的通用上限会把正常的表格挡在门外。24MB 原文 ≈ 32MB 请求体。
 * 这个上限不是随意的：再大就不是「客户名录」而是一次性全库导出，
 * 那种量级应该走批量任务而不是一个同步 HTTP 请求。 */
const MAX_IMPORT_BYTES = 24 * 1024 * 1024;
async function bodyLarge(req, maxBytes = 34 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) throw Object.assign(new Error('请求体过大（上限 24MB 文件）'), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw || '{}');
}

async function tx(fn) {
  /* 请求已经握着一条设了租户上下文的连接时，必须就地开事务。
     另借一条新连接会让 RLS 看到"上下文未设置"而放行 —— 事务里的写就不受租户约束了。
     嵌套调用用 SAVEPOINT，避免内层 COMMIT 把外层一起提交。 */
  const held = heldClient();
  if (held) {
    const depth = held.__txDepth || 0;
    const sp = `sp_tx_${depth}`;
    if (depth === 0) await held.query('BEGIN'); else await held.query(`SAVEPOINT ${sp}`);
    held.__txDepth = depth + 1;
    try {
      const result = await fn(held);
      if (depth === 0) await held.query('COMMIT'); else await held.query(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      try { if (depth === 0) await held.query('ROLLBACK'); else await held.query(`ROLLBACK TO SAVEPOINT ${sp}`); } catch {}
      throw err;
    } finally {
      held.__txDepth = depth;
    }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const mask = email => {
  if (!email) return null;
  const [u, d] = email.split('@');
  return `${u.slice(0, 1)}***@${d}`;
};

function calc(lines) {
  let cost = 0, revenue = 0;
  const normalized = (lines || []).map(l => {
    const qty = Number(l.qty) || 0;
    const unitCost = Number(l.unitCost ?? l.unit_cost) || 0;
    const unitPrice = Number(l.unitPrice ?? l.unit_price) || 0;
    if (qty <= 0) throw Object.assign(new Error('qty must be positive'), { status: 400 });
    if (unitCost < 0 || unitPrice < 0) throw Object.assign(new Error('price/cost must be >= 0'), { status: 400 });
    cost += qty * unitCost;
    revenue += qty * unitPrice;
    return {
      sku: String(l.sku || '').slice(0, 64),
      product: String(l.product || l.sku || '').slice(0, 200),
      qty,
      unit_cost: unitCost,
      unit_price: unitPrice
    };
  });
  if (!normalized.length) throw Object.assign(new Error('lines required'), { status: 400 });
  const margin = revenue > 0 ? (revenue - cost) / revenue * 100 : 0;
  return { lines: normalized, cost: +cost.toFixed(2), revenue: +revenue.toFixed(2), margin: +margin.toFixed(2) };
}

async function companyDetail(id) {
  const company = (await pool.query('SELECT * FROM petinos.gpi_index WHERE id = $1 AND is_deleted = false', [id])).rows[0];
  if (!company) return null;
  const evidence = (await pool.query(
    'SELECT field, value, authority, source, observed_at FROM petinos.evidence WHERE entity_type = $1 AND entity_id = $2 ORDER BY authority DESC, field',
    ['company', id]
  )).rows;
  const contacts = (await pool.query(
    'SELECT id, name, title, email, whatsapp, unlocked, source FROM petin_core.contacts WHERE company_id = $1',
    [id]
  )).rows.map(c => ({
    ...c,
    email: c.unlocked ? c.email : mask(c.email),
    whatsapp: c.unlocked ? c.whatsapp : null
  }));
  const missing = [];
  if (!company.annual_revenue) missing.push('annual_revenue');
  if (!company.employees) missing.push('employees');
  if (!evidence.some(e => e.field === 'reach')) missing.push('reach');
  if (!evidence.some(e => e.authority === 'L2')) missing.push('current_terms');
  return { company, evidence, contacts, missing };
}

async function quoteDetail(id, tenantId = 'tenant-demo') {
  const quote = (await pool.query(
    `SELECT q.*, c.name AS company_name, c.country, c.country_code
     FROM petin_core.quotes q JOIN petin_core.companies c ON c.id = q.company_id
     WHERE q.id = $1 AND q.tenant_id = $2`, [id, tenantId]
  )).rows[0];
  if (!quote) return null;
  const baseLines = (await pool.query('SELECT id, sku, product, qty, unit_cost, unit_price FROM petin_core.quote_lines WHERE quote_id = $1 ORDER BY id', [id])).rows;
  const details = (await pool.query('SELECT * FROM petinos.quote_line_details WHERE quote_id = $1 AND tenant_id = $2 ORDER BY line_no', [id, tenantId])).rows;
  /* 起订量以 products 为准做下限合并：quote_line_details.moq 常为空（默认 1），
     而客户侧拦截用的是 products.moq。两边不一致会让业务在详情页看到 MOQ 1、
     客户看到 500，同一张报价两套口径。
     产品图同理带上：明细行没单独设图时落回商品主图，否则单证上的 PHOTO 列永远是空的。 */
  const prodMeta = new Map((await pool.query(
    'SELECT sku, moq, specs, image_url, category, hs_code, cost_basis FROM petinos.products WHERE tenant_id = $1 AND sku = ANY($2)',
    [tenantId, baseLines.map(l => String(l.sku))])).rows.map(r => [String(r.sku), r]));
  /* HS 归类：品类映射按租户取一次，别在循环里查。
     只有 status=confirmed 的才会真的落到单证上（判断在 lib/hs-code.mjs）。 */
  const hsMap = buildHsMap((await pool.query(
    'SELECT category_key, hs6, hs_national, status FROM petinos.hs_categories WHERE tenant_id = $1',
    [tenantId])).rows);
  const lines = baseLines.map((l, i) => {
    const d = details.find(x => Number(x.line_no) === i + 1) || {};
    const pm = prodMeta.get(String(l.sku)) || {};
    const hsInfo = resolveHs({ hs_code: pm.hs_code, category: pm.category }, hsMap);
    return { ...l, line_no: i + 1, product_id: d.product_id || null,
             /* 商品名里的 `| JFPS Dropship` 是内部渠道标记，不能印给客户 */
             product: stripChannelTag(l.product),
             hs: hsInfo.hs, hs_source: hsInfo.from, hs_proposal: hsInfo.proposal || '',
             /* 成本口径跟着行走：retail_imported 表示这个成本是零售价，不是采购成本，
                界面上要标出来，否则毛利数字会被当真 */
             cost_basis: pm.cost_basis || '',
             image_url: d.image_url || pm.image_url || '',
             moq: Math.max(Number(d.moq || 0), Number(pm.moq || 0)) || 1,
             moa: d.moa || 0, specs: d.specs || pm.specs || '', tiers: d.tiers || [],
             lead_time_days: d.lead_time_days || 30, testing_requirements: d.testing_requirements || '' };
  });
  const check = (await pool.query('SELECT * FROM petinos.v_quote_check WHERE id = $1', [id])).rows[0];
  const evidence = (await pool.query(
    'SELECT field, value, authority, source, observed_at FROM petinos.evidence WHERE entity_type = $1 AND entity_id = $2',
    ['quote', id]
  )).rows;
  const versions = (await pool.query(
    'SELECT version, cost_total, total, margin_pct, snapshot, actor, created_at FROM petinos.quote_versions WHERE quote_id = $1 AND tenant_id = $2 ORDER BY version DESC',
    [id, tenantId]
  )).rows;
  const approvals = (await pool.query(
    `SELECT id, gate, status, required_role, step, total_steps, requested_by, approved_by, note, created_at, decided_at
     FROM petinos.approvals WHERE entity_type = 'quote' AND entity_id = $1 AND tenant_id = $2 ORDER BY step, id`, [id, tenantId]
  )).rows;
  const approval = approvals.find(a => a.status === 'pending') || approvals[approvals.length - 1] || null;
  const risks = (await pool.query(
    `SELECT id, code, severity, reason, status FROM petinos.risk_alerts
     WHERE entity_type = 'quote' AND entity_id = $1 AND tenant_id = $2 ORDER BY id DESC`, [id, tenantId]
  )).rows;
  const terms = (await pool.query('SELECT * FROM petinos.quote_terms WHERE quote_id=$1 AND tenant_id=$2', [id, tenantId])).rows[0] || { quote_id:id, payment_terms:'', payment_method:'', testing_requirements:'', production_lead_time:30, notes:'', feedback:'', po_no:'', pi_no:'' };
  const documents = (await pool.query('SELECT * FROM petinos.quote_documents WHERE quote_id=$1 AND tenant_id=$2 ORDER BY id DESC', [id, tenantId])).rows;
  /* 生产单带工厂名与订单 ETD：前端要立刻显示"这家工厂承诺哪天交、比 ETD 晚几天"，
     否则要再发一次请求才知道，交期风险就藏在第二次点击之后。 */
  const production = await listProduction(tenantId, id);
  /* 客户确认留痕：接受的是哪一版、当时什么条款、PO 号谁填的。
     报价页要能一眼看出「客户接受的是 v3，而现在是 v5」——
     只显示一个"已确认"徽章，业务会以为当前这版已经谈定了。 */
  const acceptance = (await pool.query(
    `SELECT id, share_id, version, total, cost_total, margin_pct, currency, incoterm, valid_until,
            po_no, po_source, po_recorded_at, po_recorded_by, customer_name, customer_email,
            note, source, accepted_by, accepted_at, snapshot
       FROM petinos.quote_acceptances
      WHERE quote_id=$1 AND tenant_id=$2
      ORDER BY accepted_at DESC, id DESC LIMIT 1`, [id, tenantId])).rows[0] || null;
  return { quote, lines, check, evidence, versions, approvals, approval, risks, terms, documents, production,
           acceptance: acceptance ? { ...acceptance, id: Number(acceptance.id), version: Number(acceptance.version),
             total: Number(acceptance.total), valid_until: ymd(acceptance.valid_until) } : null };
}
function quoteLineDetails(lines = []) {
  return lines.map((l, i) => ({
    line_no: i + 1, product_id: l.product_id || null, image_url: l.image_url || '', moq: Number(l.moq || 1),
    moa: Number(l.moa || 0), specs: l.specs || '', tiers: Array.isArray(l.tiers) ? l.tiers : [],
    lead_time_days: Number(l.lead_time_days || 30), testing_requirements: l.testing_requirements || ''
  }));
}
async function saveQuoteTerms(client, quoteId, terms, who) {
  const t = terms || {};
  await client.query(
    `INSERT INTO petinos.quote_terms (quote_id,tenant_id,payment_terms,payment_method,testing_requirements,production_lead_time,notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (quote_id) DO UPDATE SET payment_terms=EXCLUDED.payment_terms,payment_method=EXCLUDED.payment_method,
       testing_requirements=EXCLUDED.testing_requirements,production_lead_time=EXCLUDED.production_lead_time,notes=EXCLUDED.notes,updated_at=now()`,
    [quoteId, who.tenantId || 'tenant-demo', t.payment_terms || '', t.payment_method || '', t.testing_requirements || '', Number(t.production_lead_time || 30), t.notes || '']
  );
}
async function saveQuoteLineDetails(client, quoteId, lines, who) {
  await client.query('DELETE FROM petinos.quote_line_details WHERE quote_id=$1 AND tenant_id=$2', [quoteId, who.tenantId || 'tenant-demo']);
  for (const d of quoteLineDetails(lines)) {
    await client.query(
      `INSERT INTO petinos.quote_line_details (tenant_id,quote_id,line_no,product_id,image_url,moq,moa,specs,tiers,lead_time_days,testing_requirements)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [who.tenantId || 'tenant-demo', quoteId, d.line_no, d.product_id, d.image_url, d.moq, d.moa, d.specs, JSON.stringify(d.tiers), d.lead_time_days, d.testing_requirements]
    );
  }
}

/* 一个 pg DATE 到 node 里是 JS Date（本地零点），String(d).slice(0,10) 会得到
   "Sat Oct 31" —— 长得像日期，不细看发现不了。统一在这里转成 YYYY-MM-DD。 */
function ymd(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : null;
}

/* 客户确认那一刻的完整快照。**故意把条款也抄一遍**：
   quote_terms 是按 quote_id 覆盖写的，业务改一次付款方式，历史确认记录就跟着变了。
   留痕的意义恰恰是"它不会自己变"。 */
async function quoteAcceptanceSnapshot(client, q) {
  const lines = (await client.query(
    'SELECT sku, product, qty, unit_cost, unit_price FROM petin_core.quote_lines WHERE quote_id=$1 ORDER BY id', [q.id])).rows
    .map(l => ({
      sku: l.sku, product: l.product, qty: Number(l.qty),
      unit_cost: Number(l.unit_cost), unit_price: Number(l.unit_price),
      amount: +(Number(l.qty) * Number(l.unit_price)).toFixed(2),
    }));
  const t = (await client.query('SELECT * FROM petinos.quote_terms WHERE quote_id=$1', [q.id])).rows[0] || {};
  return {
    quote_id: q.id,
    version: Number(q.version || 1),
    incoterm: q.incoterm || '',
    currency: String(q.currency || '').trim(),
    valid_until: ymd(q.valid_until),
    total: Number(q.total || 0),
    cost_total: Number(q.cost_total || 0),
    margin_pct: Number(q.margin_pct || 0),
    terms: {
      payment_terms: t.payment_terms || '', payment_method: t.payment_method || '',
      testing_requirements: t.testing_requirements || '',
      production_lead_time: Number(t.production_lead_time || 30), notes: t.notes || '',
    },
    lines,
  };
}

async function recordVersion(client, quoteId, version, cost, total, margin, snapshot, actor, tenantId = 'tenant-demo') {
  await client.query(
    `INSERT INTO petinos.quote_versions (tenant_id,quote_id, version, cost_total, total, margin_pct, snapshot, actor)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (quote_id, version) DO NOTHING`,
    [tenantId, quoteId, version, cost, total, margin, JSON.stringify(snapshot), actor]
  );
}

async function recordEvent(client, type, payload, actor = 'scott', tenantId = 'tenant-demo') {
  await client.query(
    'INSERT INTO petinos.events (tenant_id,aggregate_type, aggregate_id, type, payload, actor) VALUES ($1,$2,$3,$4,$5,$6)',
    [tenantId, payload.entity_type || 'quote', payload.entity_id || payload.quote_id || 'unknown', type, JSON.stringify(payload), actor]
  );
}

async function upsertRisk(client, entityType, entityId, code, severity, reason, tenantId = 'tenant-demo') {
  await client.query(
    `INSERT INTO petinos.risk_alerts (tenant_id,entity_type, entity_id, code, severity, reason)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (entity_type, entity_id, code) WHERE status = 'open' DO NOTHING`,
    [tenantId, entityType, entityId, code, severity, reason]
  );
}

function validateQuoteLines(lines = []) {
  for (const l of lines) {
    const qty = Number(l.qty || 0), price = Number(l.unitPrice || 0);
    if (l.moq && qty < Number(l.moq)) throw Object.assign(new Error(`${l.sku}: qty ${qty} below MOQ ${l.moq}`), { status: 400 });
    if (l.moa && qty * price < Number(l.moa)) throw Object.assign(new Error(`${l.sku}: amount ${(qty*price).toFixed(2)} below MOA ${l.moa}`), { status: 400 });
  }
}
async function createQuote(input, who) {
  const companyId = String(input.companyId || '').trim();
  if (!companyId) throw Object.assign(new Error('companyId required'), { status: 400 });
  const company = (await pool.query('SELECT id FROM petin_core.companies WHERE id = $1', [companyId])).rows[0];
  if (!company) throw Object.assign(new Error('company not found'), { status: 404 });
  const incoterm = String(input.incoterm || 'FOB Ningbo').slice(0, 60);
  const currency = normDocCurrency(input.currency);
  const validUntil = input.validUntil || new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const terms = input.terms || {};
  const sourceLines = Array.isArray(input.lines) ? input.lines : [];
  validateQuoteLines(sourceLines);
  const { lines, cost, revenue, margin } = calc(sourceLines);

  return tx(async client => {
    const created = await client.query(
      `SELECT petin_core.api_create_quote($1,$2,$3::char(3),$4,$5,$6,$7,$8::jsonb,$9) AS id`,
      [companyId, incoterm, currency, cost, revenue, margin, validUntil, JSON.stringify(lines), who.name]
    );
    const id = created.rows[0].id;
    await client.query('UPDATE petin_core.quotes SET tenant_id=$1 WHERE id=$2', [who.tenantId || 'tenant-demo', id]);
    await freezeQuoteFx(client, id, currency);
    await saveQuoteTerms(client, id, terms, who);
    await saveQuoteLineDetails(client, id, sourceLines, who);
    await recordVersion(client, id, 1, cost, revenue, margin, { lines: sourceLines, terms, incoterm, currency }, who.name, who.tenantId);
    await recordEvent(client, 'quote.created', { entity_type: 'quote', entity_id: id, total: revenue, margin }, who.name, who.tenantId);
    return id;
  });
}

async function updateQuote(id, input, who) {
  const current = (await pool.query('SELECT * FROM petin_core.quotes WHERE id = $1 AND tenant_id = $2', [id, who.tenantId || 'tenant-demo'])).rows[0];
  if (!current) throw Object.assign(new Error('quote not found'), { status: 404 });
  if (!['draft', 'revising'].includes(current.status)) throw Object.assign(new Error(`quote is ${current.status}`), { status: 409 });
  const incoterm = String(input.incoterm || current.incoterm).slice(0, 60);
  const currency = normDocCurrency(input.currency, current.currency);
  const validUntil = input.validUntil || current.valid_until;
  const terms = input.terms || {};
  const sourceLines = Array.isArray(input.lines) ? input.lines : [];
  validateQuoteLines(sourceLines);
  const { lines, cost, revenue, margin } = calc(sourceLines);

  return tx(async client => {
    const updated = await client.query(
      `SELECT petin_core.api_update_quote($1,$2,$3::char(3),$4,$5,$6,$7,$8::jsonb) AS version`,
      [id, incoterm, currency, cost, revenue, margin, validUntil, JSON.stringify(lines)]
    );
    const version = updated.rows[0].version;
    await saveQuoteTerms(client, id, terms, who);
    await saveQuoteLineDetails(client, id, sourceLines, who);
    await recordVersion(client, id, version, cost, revenue, margin, { lines: sourceLines, terms, incoterm, currency }, who.name, who.tenantId);
    /* 只有币种变了才重新锁汇。币种没变就保留原来冻结的汇率——
       否则每保存一次新版本，历史版本的折合金额就跟着变，对账时说不清。 */
    if (currency !== String(current.currency || '').trim().toUpperCase()) {
      await freezeQuoteFx(client, id, currency);
    }
    await recordEvent(client, 'quote.updated', { entity_type: 'quote', entity_id: id, version, total: revenue, margin }, who.name, who.tenantId);
    return version;
  });
}

async function submitQuote(id, who) {
  return tx(async client => {
    const quote = (await client.query('SELECT * FROM petin_core.quotes WHERE id = $1 AND tenant_id = $2', [id, who.tenantId || 'tenant-demo'])).rows[0];
    if (!quote) throw Object.assign(new Error('quote not found'), { status: 404 });
    if (!['draft', 'revising'].includes(quote.status)) throw Object.assign(new Error(`quote is ${quote.status}`), { status: 409 });

    // 毛利 >= 目标：销售权限内自动通过
    if (Number(quote.margin_pct) >= TARGET_MARGIN) {
      await client.query(`SELECT petin_core.api_set_quote_status($1,'approved')`, [id]);
      await recordEvent(client, 'quote.auto_approved', { entity_type: 'quote', entity_id: id, margin: quote.margin_pct }, who.name, who.tenantId);
      return { autoApproved: true, status: 'approved' };
    }

    const chain = Number(quote.margin_pct) >= FLOOR_MARGIN
      ? [{ role: 'manager', step: 1, total: 1 }]
      : [{ role: 'manager', step: 1, total: 2 }, { role: 'finance', step: 2, total: 2 }];
    const first = chain[0];
    const approval = await client.query(
      `INSERT INTO petinos.approvals (tenant_id,entity_type, entity_id, gate, status, required_role, step, total_steps, requested_by)
       VALUES ($1,'quote',$2,'price','pending',$3,$4,$5,$6) RETURNING id`,
      [who.tenantId, id, first.role, first.step, first.total, who.name]
    );
    await client.query(`SELECT petin_core.api_set_quote_status($1,'pending_approval')`, [id]);
    await upsertRisk(
      client, 'quote', id,
      Number(quote.margin_pct) < FLOOR_MARGIN ? 'margin_below_floor' : 'margin_below_target',
      Number(quote.margin_pct) < FLOOR_MARGIN ? 'high' : 'medium',
      Number(quote.margin_pct) < FLOOR_MARGIN
        ? `毛利 ${quote.margin_pct}% 低于底线 ${FLOOR_MARGIN}%，需经理 + 财务审批`
        : `毛利 ${quote.margin_pct}% 低于目标 ${TARGET_MARGIN}%（底线 ${FLOOR_MARGIN}%）`,
      who.tenantId
    );
    await recordEvent(client, 'quote.submitted', {
      entity_type: 'quote', entity_id: id, approval_id: approval.rows[0].id,
      margin: quote.margin_pct, chain: chain.map(c => c.role)
    }, who.name, who.tenantId);
    return { approvalId: approval.rows[0].id, requiredRole: first.role, totalSteps: first.total };
  });
}

async function decideQuote(id, input, who) {
  const decision = input.decision === 'reject' ? 'rejected' : 'approved';
  return tx(async client => {
    const quote = (await client.query('SELECT * FROM petin_core.quotes WHERE id = $1 AND tenant_id = $2', [id, who.tenantId || 'tenant-demo'])).rows[0];
    if (!quote) throw Object.assign(new Error('quote not found'), { status: 404 });
    const approval = input.approvalId
      ? (await client.query('SELECT * FROM petinos.approvals WHERE id = $1 AND entity_id = $2 AND tenant_id = $3 FOR UPDATE', [input.approvalId, id, who.tenantId])).rows[0]
      : (await client.query(`SELECT * FROM petinos.approvals WHERE entity_type='quote' AND entity_id=$1 AND tenant_id=$2 AND status='pending' ORDER BY step, id LIMIT 1 FOR UPDATE`, [id, who.tenantId])).rows[0];
    if (!approval) throw Object.assign(new Error('pending approval not found'), { status: 404 });
    if (approval.status !== 'pending') throw Object.assign(new Error('approval already decided'), { status: 409 });
    if (who.role !== 'admin' && who.role !== approval.required_role) {
      throw Object.assign(new Error(`forbidden: requires ${approval.required_role}, current role ${who.role}`), { status: 403 });
    }

    if (decision === 'rejected') {
      await client.query(
        `UPDATE petinos.approvals SET status='rejected', approved_by=$1, note=$2, decided_at=now() WHERE id=$3`,
        [who.name, String(input.note || '').slice(0, 500), approval.id]
      );
      await client.query(`UPDATE petinos.approvals SET status='cancelled' WHERE entity_id=$1 AND status='pending' AND id<>$2`, [id, approval.id]);
      await client.query(`SELECT petin_core.api_set_quote_status($1,'rejected')`, [id]);
      await recordEvent(client, 'quote.rejected', { entity_type: 'quote', entity_id: id, approval_id: approval.id, role: who.role }, who.name, who.tenantId);
      return { status: 'rejected' };
    }

    await client.query(
      `UPDATE petinos.approvals SET status='approved', approved_by=$1, note=$2, decided_at=now() WHERE id=$3`,
      [who.name, String(input.note || '').slice(0, 500), approval.id]
    );

    if (approval.step < approval.total_steps) {
      const nextRole = approval.step === 1 && approval.total_steps === 2 ? 'finance' : 'manager';
      const next = await client.query(
        `INSERT INTO petinos.approvals (tenant_id,entity_type, entity_id, gate, status, required_role, step, total_steps, requested_by)
         VALUES ($1,'quote',$2,'price','pending',$3,$4,$5,$6) RETURNING id`,
        [who.tenantId, id, nextRole, approval.step + 1, approval.total_steps, approval.requested_by]
      );
      await recordEvent(client, 'quote.approval_step', {
        entity_type: 'quote', entity_id: id, approval_id: approval.id,
        step: approval.step, next_role: nextRole, next_approval_id: next.rows[0].id
      }, who.name, who.tenantId);
      return { status: 'pending_approval', nextRole, step: approval.step + 1, totalSteps: approval.total_steps };
    }

    await client.query(`SELECT petin_core.api_set_quote_status($1,'approved')`, [id]);
    await client.query(`UPDATE petinos.risk_alerts SET status='resolved', resolved_at=now() WHERE entity_type='quote' AND entity_id=$1 AND status='open'`, [id]);
    await recordEvent(client, 'quote.approved', { entity_type: 'quote', entity_id: id, approval_id: approval.id, role: who.role }, who.name, who.tenantId);
    return { status: 'approved' };
  });
}

async function createQuoteShare(id, who) {
  const q = (await pool.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
  if (!['approved','sent','feedback'].includes(q.status)) throw Object.assign(new Error('approve/send the quote before sharing'), { status: 409 });
  const existing = await quoteShareOf(id, who.tenantId);
  if (existing && shareState(existing) === 'active') {
    return { token: existing.token, path: `/q/${existing.token}`, expires_at: existing.expires_at };
  }
  /* 过期或已停用：不要新开一行。新行没有 catalog_id / sales_user_id，
     共享目录会突然变空；而且消息挂在 share_id 上，新行等于把聊天记录清零。
     复用同一行换 token，目录绑定与历史都留着。 */
  if (existing) {
    const r = await quotePortalRotate(id, {}, who);
    return { token: r.token, path: r.path, expires_at: r.expires_at };
  }
  const token = crypto.randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + 14 * 864e5);
  /* 对接人默认是发起分享的人。who.userId 在角色头模拟下是 demo 这种伪 id，
     直接写会撞外键（商机模块踩过同样的坑），所以先确认这个用户真存在。 */
  const salesUserId = await resolvePipeOwner(who, null);
  const r = await pool.query(
    `INSERT INTO petinos.quote_shares (tenant_id,quote_id,token,expires_at,created_by,sales_user_id)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING token,expires_at`,
    [who.tenantId, id, token, expires, who.name, salesUserId]
  );
  return { token: r.rows[0].token, path: `/q/${r.rows[0].token}`, expires_at: r.rows[0].expires_at };
}
/* 客户页上该看到谁：对接业务 + 他的直属主管。
 *
 * 只暴露 name / title / email 三个字段。理由：
 *   1. users 表本来就没有手机号，凭空造一个"电话"写死在前端，改一次要发版；
 *   2. 主管邮箱是刻意给的 —— 客户找不到对接人时必须有第二个能落地的点，
 *      否则只能流失或者去公开渠道找人；
 *   3. 不返回内部 user id，避免被拼进别的接口。 */
async function portalContacts(share) {
  if (!share.sales_user_id) return { contact: null, manager: null };
  const r = (await pool.query(
    `SELECT u.name, u.title, u.email,
            m.name AS m_name, m.title AS m_title, m.email AS m_email
       FROM petinos.users u
       LEFT JOIN petinos.users m ON m.id = u.manager_id AND m.tenant_id = u.tenant_id
      WHERE u.id = $1 AND u.tenant_id = $2`,
    [share.sales_user_id, share.tenant_id])).rows[0];
  if (!r) return { contact: null, manager: null };
  return {
    contact: { name: r.name || '', title: r.title || '', email: r.email || '' },
    manager: r.m_name ? { name: r.m_name, title: r.m_title || '', email: r.m_email || '' } : null,
  };
}

/* 客户能看的商品库：只给该 share 绑定的那一个目录，且分页。
 * 不返回 raw 字段（导入时的原始行，可能带供应商成本）。 */
async function publicQuoteCatalog(share, page = 1, q = '') {
  if (!share.catalog_id) return { shared: false, items: [], total: 0, page: 1, pages: 0 };
  const cat = (await pool.query('SELECT id, name, row_count FROM petinos.catalogs WHERE id = $1 AND tenant_id = $2',
    [share.catalog_id, share.tenant_id])).rows[0];
  if (!cat) return { shared: false, items: [], total: 0, page: 1, pages: 0 };
  const size = 20;
  const p = Math.max(1, Math.min(500, Number(page) || 1));
  const kw = String(q || '').trim();
  const like = kw ? `%${kw}%` : null;
  const where = `catalog_id = $1${like ? ' AND (sku ILIKE $2 OR name ILIKE $2 OR COALESCE(spec,\'\') ILIKE $2)' : ''}`;
  const args = like ? [cat.id, like] : [cat.id];
  const total = (await pool.query(`SELECT count(*)::int AS n FROM petinos.catalog_items WHERE ${where}`, args)).rows[0].n;
  const items = (await pool.query(
    `SELECT sku, name, spec, price, currency, moq, carton, image_url
       FROM petinos.catalog_items WHERE ${where}
      ORDER BY sku LIMIT ${size} OFFSET ${(p - 1) * size}`, args)).rows
    .map(i => ({ sku: i.sku, name: i.name, spec: i.spec || '', price: Number(i.price || 0),
                 currency: (i.currency || 'USD').trim(), moq: i.moq, carton: i.carton || '',
                 image_url: i.image_url || '' }));
  return { shared: true, name: cat.name, items, total, page: p, pages: Math.ceil(total / size) || 1, page_size: size };
}

async function portalMessages(shareId, afterId = 0) {
  const rows = (await pool.query(
    `SELECT id, direction, author_name, body, created_at
       FROM petinos.portal_messages WHERE share_id = $1 AND id > $2 ORDER BY id LIMIT 200`,
    [shareId, Number(afterId) || 0])).rows;
  return rows.map(m => ({ id: Number(m.id), direction: m.direction, author: m.author_name || '',
                          body: m.body, at: m.created_at }));
}

/* 客户提交数量变更。
 *
 * 三条硬约束，全部在服务端判，前端只是提前提示：
 *   1. 只能改 qty —— 单价一律取报价行原值，请求里带 unit_price 会被无视（客户无权定价）；
 *   2. 不能凭空加行 —— SKU 必须在当前报价里存在；
 *   3. 减量不得低于 MOQ —— 取 quote_line_details.moq 与 products.moq 的较大者，
 *      前者缺失时默认 1，那就等于没限制，所以必须再跟 products 比一次。 */
async function publicQuoteQty(token, input) {
  const share = await liveShare(token);
  if (share.status === 'accepted') throw Object.assign(new Error('这张报价客户已确认，不能再改数量'), { status: 409 });
  const d = await quoteDetail(share.quote_id, share.tenant_id);
  if (!d) throw Object.assign(new Error('quote not found'), { status: 404 });

  const orig = new Map(d.lines.map(l => [String(l.sku), l]));
  const want = Array.isArray(input.lines) ? input.lines : [];
  if (!want.length) throw Object.assign(new Error('没有要变更的行'), { status: 400 });

  const skus = [...new Set(want.map(w => String(w.sku || '').trim()).filter(Boolean))];
  const prodMoq = new Map((await pool.query(
    `SELECT sku, moq FROM petinos.products WHERE tenant_id=$1 AND sku = ANY($2)`, [share.tenant_id, skus])).rows
    .map(r => [String(r.sku), Number(r.moq || 0)]));

  const rows = [];
  for (const w of want) {
    const sku = String(w.sku || '').trim();
    const line = orig.get(sku);
    if (!line) continue;                       // 不在报价里的 SKU 直接忽略，不报错也不新增
    const qty = Math.round(Number(w.qty));
    if (!Number.isFinite(qty) || qty <= 0) {
      throw Object.assign(new Error(`${sku} 的数量必须是正整数`), { status: 400 });
    }
    const moq = Math.max(Number(line.moq || 0), prodMoq.get(sku) || 0);
    if (moq > 1 && qty < moq) {
      throw Object.assign(new Error(`${sku} 最小起订 ${moq}，当前填的是 ${qty}`), { status: 400 });
    }
    if (qty === Number(line.qty)) continue;    // 没变的行不入库
    const unit = Number(line.unit_price);
    rows.push({ sku, product: line.product, qty_before: Number(line.qty), qty_after: qty,
                unit_price: unit, line_amount: +(qty * unit).toFixed(2), moq });
  }
  if (!rows.length) throw Object.assign(new Error('数量没有变化'), { status: 400 });

  const before = rows.reduce((s, r) => s + r.qty_before * r.unit_price, 0);
  const after = rows.reduce((s, r) => s + r.qty_after * r.unit_price, 0);
  const note = String(input.note || '').slice(0, 1000);
  const ins = await pool.query(
    `INSERT INTO petinos.quote_change_requests (tenant_id, share_id, quote_id, lines, amount_before, amount_after, note)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING id, status, created_at`,
    [share.tenant_id, share.id, share.quote_id, JSON.stringify(rows),
     +before.toFixed(2), +after.toFixed(2), note]);

  /* 同时记一条门户消息，让业务在聊天流里也看得到 —— 客户不会去"历史提交"里翻 */
  await pool.query(
    `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
     VALUES ($1,$2,'customer',$3,$4)`,
    [share.tenant_id, share.id, String(input.customer_name || '客户').slice(0, 120),
     `提交数量变更：${rows.map(r => `${r.sku} ${r.qty_before}→${r.qty_after}`).join('，')}${note ? `。备注：${note}` : ''}`]);

  await pool.query(
    `INSERT INTO petinos.events (tenant_id,aggregate_type,aggregate_id,type,payload,actor)
     VALUES ($1,'quote',$2,'quote.qty_requested',$3,'customer')`,
    [share.tenant_id, share.quote_id, JSON.stringify({ share_id: share.id, lines: rows, amount_after: +after.toFixed(2) })]);

  return { id: Number(ins.rows[0].id), status: ins.rows[0].status, lines: rows,
           amount_before: +before.toFixed(2), amount_after: +after.toFixed(2),
           delta: +(after - before).toFixed(2) };
}

/* ── 行级标记 ─────────────────────────────────────────────────────────
   一份 20 行的报价，客户的真实反馈是「这 12 行 OK、3 行价格再谈、2 行不要了、
   3 行待定」，而不是一句「要求调整」。以前只有整单接受/要求调整 + 一段自由文本，
   业务得人肉把文字对回行 —— 行一多必然对错。
   按 (share, sku) 收敛成一条最新标记：客户改主意就覆盖，不堆历史噪音；
   每次提交都在 events 里留一条，谁在什么时候改过查得到。 */
const LINE_DECISIONS = { agree: '同意', requote: '更新报价', cancel: '取消', hold: '保留' };
async function publicQuoteDecisions(token, input) {
  const share = await liveShare(token);
  if (share.status === 'accepted') throw Object.assign(new Error('这张报价客户已确认，不能再改标记'), { status: 409 });
  const d = await quoteDetail(share.quote_id, share.tenant_id);
  if (!d) throw Object.assign(new Error('quote not found'), { status: 404 });
  const live = new Map(d.lines.map(l => [String(l.sku), l]));
  const want = Array.isArray(input.decisions) ? input.decisions : [];
  if (!want.length) throw Object.assign(new Error('没有要提交的标记'), { status: 400 });
  const who = String(input.customer_name || share.customer_name || '').slice(0, 120);

  return tx(async client => {
    const saved = [], cleared = [];
    for (const w of want) {
      const sku = String(w.sku || '').trim();
      /* 不在这一版里的 SKU 静默跳过：客户手上那页可能是改版前的，
         报错只会让他反复重试，而这一行的意见本来就不该记到新版本上。 */
      if (!live.has(sku)) continue;
      const decision = String(w.decision || '').trim().toLowerCase();
      if (!decision || decision === 'clear') {
        await client.query('DELETE FROM petinos.quote_line_decisions WHERE share_id=$1 AND sku=$2', [share.id, sku]);
        cleared.push(sku); continue;
      }
      if (!LINE_DECISIONS[decision]) throw Object.assign(new Error(`未知标记「${decision}」`), { status: 400 });
      const qty = w.qty == null || w.qty === '' ? null : Math.round(Number(w.qty));
      if (qty != null && (!Number.isFinite(qty) || qty <= 0)) {
        throw Object.assign(new Error(`${sku} 的数量必须是正整数`), { status: 400 });
      }
      const note = String(w.note || '').slice(0, 300);
      const r = (await client.query(
        `INSERT INTO petinos.quote_line_decisions (tenant_id,share_id,quote_id,sku,decision,note,qty,customer_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (share_id, sku) DO UPDATE SET decision=EXCLUDED.decision, note=EXCLUDED.note,
           qty=EXCLUDED.qty, customer_name=EXCLUDED.customer_name, updated_at=now()
         RETURNING id, sku, decision, note, qty, updated_at`,
        [share.tenant_id, share.id, share.quote_id, sku, decision, note, qty, who])).rows[0];
      saved.push({ id: Number(r.id), sku: r.sku, decision: r.decision, note: r.note || '', qty: r.qty, at: r.updated_at });
    }
    if (!saved.length && !cleared.length) {
      throw Object.assign(new Error('这些商品不在这份报价里，标记没有生效'), { status: 400 });
    }

    /* 一条摘要进聊天流：客户不会去"历史提交"里翻，业务也不该靠刷新页面才发现 */
    const brief = Object.keys(LINE_DECISIONS)
      .map(k => { const rows = saved.filter(s => s.decision === k); return rows.length ? `${LINE_DECISIONS[k]} ${rows.map(r => r.sku).join('、')}` : ''; })
      .filter(Boolean).join('；');
    if (brief) {
      await client.query(
        `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
         VALUES ($1,$2,'customer',$3,$4)`,
        [share.tenant_id, share.id, who || share.customer_name || '客户',
         `逐行反馈：${brief}${cleared.length ? `；撤销标记 ${cleared.join('、')}` : ''}${input.note ? `。备注：${String(input.note).slice(0, 500)}` : ''}`]);
    }
    await recordEvent(client, 'quote.lines_marked',
      { entity_type: 'quote', entity_id: share.quote_id, share_id: share.id, decisions: saved, cleared, note: String(input.note || '').slice(0, 500) },
      'customer', share.tenant_id);

    /* 回读必须用同一个 client：换连接读不到本事务里刚写、还没提交的行，
       那样返回给前端的永远是上一轮的结果 —— 客户会以为点了没生效。 */
    return { saved, cleared, decisions: await lineDecisionsOf(share.id, client) };
  });
}

/* 客户已经标好的行（业务侧和公开侧共用一套读法，免得两边各写一个口径） */
async function lineDecisionsOf(shareId, db = pool) {
  if (!shareId) return [];
  return (await db.query(
    `SELECT sku, decision, note, qty, customer_name, created_at, updated_at
       FROM petinos.quote_line_decisions WHERE share_id=$1 ORDER BY sku`, [shareId])).rows
    .map(r => ({ sku: r.sku, decision: r.decision, note: r.note || '', qty: r.qty,
                 customer_name: r.customer_name || '', at: r.updated_at }));
}

/* 客户发言：只能写进自己这条 share 的线，分享过期即不可写 */
async function publicPortalSay(token, input) {
  const share = await liveShare(token);
  const bodyText = String(input.body || '').trim().slice(0, 2000);
  if (!bodyText) throw Object.assign(new Error('请填写内容'), { status: 400 });
  const name = String(input.name || '').trim().slice(0, 120);
  const r = await pool.query(
    `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
     VALUES ($1,$2,'customer',$3,$4) RETURNING id, created_at`,
    [share.tenant_id, share.id, name || share.customer_name || '客户', bodyText]);
  /* 顺手把姓名记到 share 上，业务那边不用再问客户叫什么 */
  if (name && !share.customer_name) {
    await pool.query('UPDATE petinos.quote_shares SET customer_name=$1 WHERE id=$2', [name, share.id]);
  }
  return { id: Number(r.rows[0].id), at: r.rows[0].created_at };
}

/* 客户确认留痕（业务侧）：两个动作共用一个人口，靠 manual 区分。
     - manual=false：客户已经在门户确认过了，业务只是把 PO 号补上；
     - manual=true ：线下（邮件/微信/电话）确认的，业务代客户登记，必须写明依据。
   为什么必须分开：把"业务代录"当成"客户确认"，等于自己给自己出证据。
   分开之后，谁能拿出来给客户看的那一条，一眼就能分辨。 */
async function quoteRecordAcceptance(quoteId, input, who) {
  const manual = Boolean(input.manual);
  const poNo = String(input.po_no || '').trim().slice(0, 80);
  const note = String(input.note || '').trim().slice(0, 1000);
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [quoteId, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    const last = (await client.query(
      `SELECT * FROM petinos.quote_acceptances WHERE quote_id=$1 AND tenant_id=$2
        ORDER BY accepted_at DESC, id DESC LIMIT 1`, [quoteId, who.tenantId])).rows[0];

    if (!manual) {
      if (!last) throw Object.assign(new Error('这张报价还没有任何确认记录；线下确认请用「代客登记」并写明依据'), { status: 409 });
      if (!poNo) throw Object.assign(new Error('请填写客户 PO 号'), { status: 400 });
      const r = (await client.query(
        `UPDATE petinos.quote_acceptances
            SET po_no=$1, po_source='sales', po_recorded_at=now(), po_recorded_by=$2
          WHERE id=$3 RETURNING *`, [poNo, who.name || who.email || 'sales', last.id])).rows[0];
      /* 用 upsert 而不是 UPDATE：有些报价从来没有 quote_terms 行（从没保存过条款），
         UPDATE 会静默影响 0 行 —— PO 号看着"存了"，实际哪都没有。 */
      await client.query(
        `INSERT INTO petinos.quote_terms (quote_id, tenant_id, po_no) VALUES ($1,$2,$3)
         ON CONFLICT (quote_id) DO UPDATE SET po_no=EXCLUDED.po_no, updated_at=now()`,
        [quoteId, who.tenantId, poNo]);
      /* 同一张报价同一个 PO 号重复登记很常见（客户重发一次），
         不该因为唯一约束把整笔事务打回 500。 */
      await client.query(
        `INSERT INTO petinos.quote_documents (tenant_id,quote_id,doc_type,doc_no,status,data,created_by)
         VALUES ($1,$2,'PO',$3,'customer_confirmed',$4,$5)
         ON CONFLICT (tenant_id, doc_type, doc_no) DO NOTHING`,
        [who.tenantId, quoteId, poNo, JSON.stringify({ source: 'sales_entry', note }), who.name || 'sales']);
      await recordEvent(client, 'quote.po_recorded',
        { entity_type: 'quote', entity_id: quoteId, po_no: poNo, acceptance_id: Number(last.id), note }, who.name, who.tenantId);
      return { action: 'po_recorded', acceptance: acceptanceOut(r) };
    }

    if (!note) throw Object.assign(new Error('代客登记必须写明依据（邮件/微信/电话），否则和"没人确认"没法区分'), { status: 400 });
    const snap = await quoteAcceptanceSnapshot(client, q);
    const r = (await client.query(
      `INSERT INTO petinos.quote_acceptances
        (tenant_id,quote_id,share_id,version,total,cost_total,margin_pct,currency,incoterm,valid_until,snapshot,
         po_no,po_source,po_recorded_at,po_recorded_by,customer_name,customer_email,note,source,accepted_by)
       VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,'sales',$18)
       RETURNING *`,
      [who.tenantId, quoteId, snap.version, snap.total, snap.cost_total, snap.margin_pct, snap.currency,
       snap.incoterm, snap.valid_until, JSON.stringify(snap),
       poNo, poNo ? 'sales' : 'none', poNo ? new Date() : null, poNo ? (who.name || 'sales') : '',
       String(input.customer_name || '').slice(0, 120), String(input.customer_email || '').slice(0, 200),
       note, who.name || 'sales'])).rows[0];
    /* 只在"还没确认过"的状态上推进，绝不把已经走到后面的单子拉回来：
       po_confirmed / ordered 已经出过 PO 了，退回 accepted 会让它重新出现在
       「客户已接受，等你出 PO/PI」的今日队列里 —— 补一次历史留痕不该惊动业务。 */
    const EARLIER = ['draft', 'revising', 'pending_approval', 'approved', 'sent', 'feedback'];
    const advanced = EARLIER.includes(q.status);
    if (advanced) {
      await client.query(`UPDATE petin_core.quotes SET status='accepted' WHERE id=$1`, [quoteId]);
      /* 分享链接只在"这张单确实走到确认"时才冻结。给 po_confirmed 的老单补留痕
         如果顺手把链接标成已确认，客户手上那个还在用的链接会立刻不能改数量 ——
         补一条历史记录不该改变对方现在能做什么。 */
      const share = (await client.query(
        'SELECT id FROM petinos.quote_shares WHERE quote_id=$1 AND tenant_id=$2 ORDER BY id DESC LIMIT 1', [quoteId, who.tenantId])).rows[0];
      if (share) {
        await client.query(`UPDATE petinos.quote_shares SET status='accepted', accepted_at=COALESCE(accepted_at, now()) WHERE id=$1`, [share.id]);
      }
    }
    /* 这里刻意不写 quote_terms.accepted_at：那一列的含义是"客户接受了"，
       而代客登记恰恰是"系统里没有客户接受的证据、由业务口述补一条"。
       往前写一个 now() 等于替客户伪造一个接受时间，事后谁也分不清。
       真正的凭据是 quote_acceptances 那一行 —— 它带 source='sales'、note 和 snapshot。 */
    await recordEvent(client, 'quote.customer_accept_recorded',
      { entity_type: 'quote', entity_id: quoteId, source: 'sales', note, po_no: poNo, version: snap.version, status_advanced: advanced }, who.name, who.tenantId);
    return { action: 'manual_confirmed', status_advanced: advanced, quote_status: advanced ? 'accepted' : q.status, acceptance: acceptanceOut(r) };
  });
}
function acceptanceOut(r) {
  if (!r) return null;
  return {
    id: Number(r.id), version: Number(r.version), total: Number(r.total),
    currency: String(r.currency || '').trim(), incoterm: r.incoterm || '',
    valid_until: ymd(r.valid_until), po_no: r.po_no || '', po_source: r.po_source || 'none',
    po_recorded_by: r.po_recorded_by || '', po_recorded_at: r.po_recorded_at || null,
    customer_name: r.customer_name || '', note: r.note || '', source: r.source || 'portal',
    accepted_by: r.accepted_by || '', accepted_at: r.accepted_at, snapshot: r.snapshot || null,
  };
}

/* ── 业务侧：客户门户 ──────────────────────────────────────────────── */

async function quoteShareOf(quoteId, tenantId) {
  /* 取最新一条，不过滤状态：过期/停用的链接也必须能被业务看到并"重新生成"，
     否则 14 天一到这张报价就再也发不出去，只能手写 SQL 救。 */
  return (await pool.query(
    `SELECT * FROM petinos.quote_shares WHERE quote_id=$1 AND tenant_id=$2
      ORDER BY id DESC LIMIT 1`, [quoteId, tenantId])).rows[0] || null;
}

/* 一条 share 现在处于什么状态 —— 业务面板与公开侧必须用同一套判据 */
function shareState(share) {
  if (!share) return 'none';
  if (share.status === 'revoked') return 'revoked';
  if (new Date(share.expires_at).getTime() <= Date.now()) return 'expired';
  return 'active';
}

async function quotePortal(id, who) {
  const q = (await pool.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
  const share = await quoteShareOf(id, who.tenantId);
  const catalogs = (await pool.query(
    'SELECT id, name, row_count FROM petinos.catalogs WHERE tenant_id=$1 ORDER BY id DESC', [who.tenantId])).rows
    .map(c => ({ id: Number(c.id), name: c.name, count: Number(c.row_count || 0) }));
  if (!share) return { shared: false, state: 'none', catalogs, messages: [], changes: [], decisions: [], unread: 0, pending_changes: 0 };
  const contacts = await portalContacts(share);
  const state = shareState(share);
  const messages = await portalMessages(share.id, 0);
  const changes = (await pool.query(
    `SELECT id, lines, amount_before, amount_after, note, status, created_at, handled_at, handled_by
       FROM petinos.quote_change_requests WHERE share_id=$1 ORDER BY id DESC LIMIT 20`, [share.id])).rows
    .map(c => ({ id: Number(c.id), lines: c.lines, amount_before: Number(c.amount_before||0),
                 amount_after: Number(c.amount_after||0), note: c.note||'', status: c.status,
                 at: c.created_at, handled_at: c.handled_at, handled_by: c.handled_by||'' }));
  const unread = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.portal_messages
      WHERE share_id=$1 AND direction='customer' AND read_by_sales_at IS NULL`, [share.id])).rows[0].n;
  return {
    shared: true,
    state, alive: state === 'active',
    token: share.token, path: `/q/${share.token}`,
    expires_at: share.expires_at, status: share.status,
    customer_name: share.customer_name || '', customer_email: share.customer_email || '',
    viewed_at: share.viewed_at, last_seen_at: share.last_seen_at,
    catalog_id: share.catalog_id ? Number(share.catalog_id) : null,
    sales_user_id: share.sales_user_id || null,
    allow_pdf: Boolean(share.allow_pdf),
    contact: contacts.contact, manager: contacts.manager,
    catalogs, messages, changes, unread, pending_changes: changes.filter(c => c.status === 'pending').length,
    decisions: await lineDecisionsOf(share.id),
  };
}

async function quotePortalReply(id, input, who) {
  const share = await quoteShareOf(id, who.tenantId);
  if (!share) throw Object.assign(new Error('这张报价还没有分享给客户'), { status: 409 });
  /* 停用的链接里回复等于对着空气说话 —— 客户根本打不开这个页面 */
  if (shareState(share) === 'revoked') {
    throw Object.assign(new Error('这条链接已停用，客户打不开页面。先重新生成链接再回复'), { status: 409 });
  }
  const text = String(input.body || '').trim().slice(0, 2000);
  if (!text) throw Object.assign(new Error('请填写内容'), { status: 400 });
  await pool.query(
    `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
     VALUES ($1,$2,'sales',$3,$4)`, [share.tenant_id, share.id, who.name || '业务', text]);
  /* 业务一说话，就把客户发来的都标成已读 —— 他显然已经看过了 */
  await pool.query(
    `UPDATE petinos.portal_messages SET read_by_sales_at=now()
      WHERE share_id=$1 AND direction='customer' AND read_by_sales_at IS NULL`, [share.id]);
  return { ok: true };
}

/* 采纳 / 拒绝客户的数量变更。
 *
 * 采纳必须生成新版本，否则客户和业务看到的还是旧数量，两边会各说各话。
 * 坑：petin_core.api_update_quote 硬性要求 status IN ('draft','revising')，
 * 而客户改数量的报价通常已经是 approved。所以临时切到 revising 再切回来，
 * 全程在同一事务里 —— 中途失败整体回滚，不会留下半截 revising 状态。 */
async function quotePortalChange(id, cid, action, who) {
  if (!['accept', 'reject'].includes(action)) throw Object.assign(new Error('action 只能是 accept / reject'), { status: 400 });
  return tx(async client => {
    const cr = (await client.query(
      `SELECT * FROM petinos.quote_change_requests WHERE id=$1 AND quote_id=$2 AND tenant_id=$3 FOR UPDATE`,
      [cid, id, who.tenantId])).rows[0];
    if (!cr) throw Object.assign(new Error('变更请求不存在'), { status: 404 });
    if (cr.status !== 'pending') throw Object.assign(new Error(`这条变更已经处理过（${cr.status}）`), { status: 409 });

    if (action === 'reject') {
      await client.query(
        `UPDATE petinos.quote_change_requests SET status='rejected', handled_at=now(), handled_by=$1 WHERE id=$2`,
        [who.name || 'business', cid]);
      await client.query(
        `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
         VALUES ($1,$2,'sales',$3,$4)`,
        [cr.tenant_id, cr.share_id, who.name || '业务', '这条数量变更没有采纳，具体原因我在下面说明，也可以直接电话沟通。']);
      await recordEvent(client, 'quote.qty_rejected', { entity_type:'quote', entity_id:id, change_id: cid }, who.name, who.tenantId);
      return { status: 'rejected' };
    }

    const base = (await client.query(
      'SELECT sku, product, qty, unit_cost, unit_price FROM petin_core.quote_lines WHERE quote_id=$1 ORDER BY id', [id])).rows;
    const qmap = new Map((cr.lines || []).map(l => [String(l.sku), Number(l.qty_after)]));
    const next = base.map(l => ({ sku: l.sku, product: l.product, qty: qmap.has(String(l.sku)) ? qmap.get(String(l.sku)) : Number(l.qty),
                                  unit_cost: Number(l.unit_cost), unit_price: Number(l.unit_price) }));
    if (!next.length) throw Object.assign(new Error('报价没有明细，无法采纳'), { status: 409 });
    const { lines, cost, revenue, margin } = calc(next);

    const quote = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!quote) throw Object.assign(new Error('quote not found'), { status: 404 });
    const prevStatus = quote.status;
    await client.query(`UPDATE petin_core.quotes SET status='revising' WHERE id=$1`, [id]);
    const version = (await client.query(
      `SELECT petin_core.api_update_quote($1,$2,$3::char(3),$4,$5,$6,$7,$8::jsonb) AS version`,
      [id, quote.incoterm, quote.currency, cost, revenue, margin, quote.valid_until, JSON.stringify(lines)])).rows[0].version;
    await client.query(`UPDATE petin_core.quotes SET status=$1 WHERE id=$2`, [prevStatus, id]);

    await recordVersion(client, id, version, cost, revenue, margin,
      { lines, source: 'customer_qty_request', change_id: cid, amount_before: Number(cr.amount_before || 0) },
      who.name, who.tenantId);
    await client.query(
      `UPDATE petinos.quote_change_requests SET status='accepted', handled_at=now(), handled_by=$1 WHERE id=$2`,
      [who.name || 'business', cid]);
    await client.query(
      `INSERT INTO petinos.portal_messages (tenant_id, share_id, direction, author_name, body)
       VALUES ($1,$2,'sales',$3,$4)`,
      [cr.tenant_id, cr.share_id, who.name || '业务', `已按你提交的数量更新为 v${version}，单价不变，合计 ${quote.currency} ${revenue.toFixed(2)}。`]);
    await recordEvent(client, 'quote.qty_accepted',
      { entity_type:'quote', entity_id:id, change_id: cid, version, total: revenue, margin }, who.name, who.tenantId);
    return { status: 'accepted', version, total: revenue, margin, amount_before: Number(cr.amount_before || 0) };
  });
}

/* 门户设置：共享哪个目录、允不允许下载、谁来对接 */
async function quotePortalPatch(id, input, who) {
  const share = await quoteShareOf(id, who.tenantId);
  if (!share) throw Object.assign(new Error('这张报价还没有分享给客户'), { status: 409 });
  const sets = [], args = [];
  if ('catalog_id' in input) {
    const cid = input.catalog_id === null || input.catalog_id === '' ? null : Number(input.catalog_id);
    if (cid !== null) {
      const ok = (await pool.query('SELECT 1 FROM petinos.catalogs WHERE id=$1 AND tenant_id=$2', [cid, who.tenantId])).rowCount;
      if (!ok) throw Object.assign(new Error('目录不存在或不属于本租户'), { status: 400 });
    }
    args.push(cid); sets.push(`catalog_id = $${args.length}`);
  }
  if ('allow_pdf' in input) { args.push(Boolean(input.allow_pdf)); sets.push(`allow_pdf = $${args.length}`); }
  if ('sales_user_id' in input) {
    const sid = input.sales_user_id || null;
    if (sid) {
      const ok = (await pool.query(`SELECT 1 FROM petinos.users WHERE id=$1 AND tenant_id=$2 AND status='active'`, [sid, who.tenantId])).rowCount;
      if (!ok) throw Object.assign(new Error('对接人不存在或已停用'), { status: 400 });
    }
    args.push(sid); sets.push(`sales_user_id = $${args.length}`);
  }
  if (!sets.length) throw Object.assign(new Error('没有要改的项'), { status: 400 });
  args.push(share.id);
  await pool.query(`UPDATE petinos.quote_shares SET ${sets.join(', ')} WHERE id = $${args.length}`, args);
  const fresh = await quoteShareOf(id, who.tenantId);
  const contacts = await portalContacts(fresh);
  return { catalog_id: fresh.catalog_id ? Number(fresh.catalog_id) : null,
           allow_pdf: Boolean(fresh.allow_pdf), sales_user_id: fresh.sales_user_id || null,
           contact: contacts.contact, manager: contacts.manager };
}

/* 停用链接：这是"发出去还能收回来"的唯一口子。
 * 写 status='revoked'，公开侧 shareByToken 立刻对旧 token 出 410，
 * 客户页、目录、聊天、数量变更一次性全断，不用逐个端点改。 */
async function quotePortalRevoke(id, who) {
  const share = await quoteShareOf(id, who.tenantId);
  if (!share) throw Object.assign(new Error('这张报价还没有分享给客户'), { status: 409 });
  if (share.status === 'revoked') return { state: 'revoked', already: true, token: share.token };
  await pool.query(`UPDATE petinos.quote_shares SET status='revoked' WHERE id=$1`, [share.id]);
  await recordEvent(pool, 'quote.share_revoked',
    { entity_type:'quote', entity_id:id, share_id: Number(share.id) }, who.name, who.tenantId);
  return { state: 'revoked', token: share.token };
}

/* 重新生成：只换 token 与有效期，不换 share 行本身。
 * 消息与数量变更挂在 share_id 上，如果新建一行，客户那边的聊天历史会凭空清零。 */
async function quotePortalRotate(id, input, who) {
  const share = await quoteShareOf(id, who.tenantId);
  if (!share) throw Object.assign(new Error('这张报价还没有分享给客户'), { status: 409 });
  const days = Math.min(90, Math.max(1, Number(input.days) || 14));
  const token = crypto.randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + days * 864e5);
  /* 已确认（accepted）的报价换链接后仍是 accepted：
     否则客户又能改数量，等于把已经谈定的版本重新打开。 */
  await pool.query(
    `UPDATE petinos.quote_shares
        SET token=$1, expires_at=$2,
            status = CASE WHEN status='accepted' THEN 'accepted' ELSE 'active' END,
            viewed_at=NULL, last_seen_at=NULL
      WHERE id=$3`, [token, expires, share.id]);
  await recordEvent(pool, 'quote.share_rotated',
    { entity_type:'quote', entity_id:id, share_id: Number(share.id), days, from_token: share.token }, who.name, who.tenantId);
  return { state: 'active', token, path: `/q/${token}`, expires_at: expires, days };
}

/* token → share 的活性裁决点，全站只此一处。
 *
 * 以前 6 个公开端点各自写 `WHERE token=$1 AND expires_at>now()`，谁也没判 status。
 * 后果：把一条 share 标成 revoked 之后客户照样能打开、照样能发消息 —— "撤回链接"
 * 变成了一句空话。停用与过期还都退化成同一个 404，业务无法向客户解释到底哪种。
 * 现在统一成：不存在 404 / 已停用·已过期 410，文案分开。 */
async function shareByToken(token, opts = {}) {
  /* 公开链接没有会话，租户只能从 token 反推。fail-closed 之后直接查 quote_shares
     会是 0 行（"链接无效"其实是"没设上下文"），所以先 auth_share() 定位租户再查。 */
  const t = (await pool.query('SELECT petinos.auth_share($1) AS tenant_id', [token])).rows[0];
  const tenantId = t ? t.tenant_id : null;
  if (!tenantId) return { share: null, code: 404, error: '报价链接无效' };
  await bindTenant(tenantId);
  const sql = opts.withQuote
    ? `SELECT s.*, q.id AS quote_id, q.status AS quote_status, s.tenant_id
         FROM petinos.quote_shares s JOIN petin_core.quotes q ON q.id = s.quote_id
        WHERE s.token = $1`
    : `SELECT * FROM petinos.quote_shares WHERE token = $1`;
  const share = (await pool.query(sql, [token])).rows[0];
  if (!share) return { share: null, code: 404, error: '报价链接无效' };
  if (share.status === 'revoked') {
    return { share, code: 410, error: '这条报价链接已被业务停用，请向对接人索取新链接' };
  }
  if (new Date(share.expires_at).getTime() <= Date.now()) {
    return { share, code: 410, error: '报价链接已过期，请向对接人索取新链接' };
  }
  return { share, code: 0, error: '' };
}
/* 需要"活着才能继续"的场景统一走这里：失败即抛，让路由的全局 catch 出对应状态码 */
async function liveShare(token, opts = {}) {
  const r = await shareByToken(token, opts);
  if (!r.share || r.code) throw Object.assign(new Error(r.error), { status: r.code });
  return r.share;
}

async function publicQuote(token) {
  const share = await liveShare(token, { withQuote: true });
  await pool.query('UPDATE petinos.quote_shares SET viewed_at=now(), last_seen_at=now() WHERE id=$1', [share.id]);
  const d = await quoteDetail(share.quote_id, share.tenant_id);
  if (!d) return null;
  const who = await portalContacts(share);
  /* 客户一打开就该知道"这条线里我能干什么"，所以把门户能力一次性带回来，
     前端不用再猜 allow_pdf / 有没有共享目录 */
  const msgRows = await portalMessages(share.id, 0);
  await pool.query(
    `UPDATE petinos.portal_messages SET read_by_customer_at = now()
      WHERE share_id = $1 AND direction = 'sales' AND read_by_customer_at IS NULL`, [share.id]);
  const changes = (await pool.query(
    `SELECT id, lines, amount_before, amount_after, note, status, created_at, handled_at
       FROM petinos.quote_change_requests WHERE share_id = $1 ORDER BY id DESC LIMIT 10`, [share.id])).rows
    .map(c => ({ id: Number(c.id), lines: c.lines, amount_before: Number(c.amount_before || 0),
                 amount_after: Number(c.amount_after || 0), note: c.note || '', status: c.status,
                 at: c.created_at, handled_at: c.handled_at }));
  const cat = share.catalog_id
    ? (await pool.query('SELECT id, name, row_count FROM petinos.catalogs WHERE id=$1', [share.catalog_id])).rows[0]
    : null;
  /* 界面上的起订量必须和提交时的校验同源。
     quote_line_details.moq 经常是空的（默认 1），真正生效的是 products.moq，
     如果不合并，客户看到"起订 1"、提交却被 500 拒 —— 会以为是系统坏了。
     顺带用 products 补齐 specs，明细那一列就不用一片"—"。 */
  const skus = d.lines.map(l => String(l.sku));
  const prod = new Map((await pool.query(
    `SELECT sku, moq, specs FROM petinos.products WHERE tenant_id=$1 AND sku = ANY($2)`,
    [share.tenant_id, skus])).rows.map(r => [String(r.sku), r]));
  const linesOut = d.lines.map(l => {
    const pr = prod.get(String(l.sku)) || {};
    return {
      sku: l.sku, product: l.product, qty: l.qty, unit_price: l.unit_price, image_url: l.image_url,
      moq: Math.max(Number(l.moq || 0), Number(pr.moq || 0)) || 1,
      moa: l.moa, specs: l.specs || pr.specs || '',
      lead_time_days: l.lead_time_days, testing_requirements: l.testing_requirements,
    };
  });
  return {
    share: { status: share.status, expires_at: share.expires_at },
    quote: { id: d.quote.id, status: d.quote.status, version: d.quote.version, incoterm: d.quote.incoterm, currency: d.quote.currency, total: d.quote.total, valid_until: d.quote.valid_until, company_name: d.quote.company_name },
    terms: d.terms, lines: linesOut,
    /* 作废的单据不给客户看：那是我们自己开错又撤掉的纸，留在客户页上只会
       让对方问"这张还算不算数"。业务侧仍然看得到（报价详情不过滤）。 */
    documents: d.documents.filter(x => x.status !== 'void')
      .map(x => ({ doc_type:x.doc_type, doc_no:x.doc_no, status:x.status })),
    portal: {
      contact: who.contact,
      manager: who.manager,
      allow_pdf: Boolean(share.allow_pdf),
      catalog: cat ? { id: Number(cat.id), name: cat.name, count: Number(cat.row_count || 0) } : null,
      messages: msgRows,
      changes,
      /* 客户自己标过的行必须回显：不然刷新一次页面，刚才点的"取消这行"
         就看不见了，客户会以为没提交成功，然后重复标。 */
      decisions: await lineDecisionsOf(share.id),
      acceptance: d.acceptance ? {
        version: Number(d.acceptance.version), total: Number(d.acceptance.total),
        currency: String(d.acceptance.currency || '').trim(), accepted_at: d.acceptance.accepted_at,
        po_no: d.acceptance.po_no || '', po_source: d.acceptance.po_source || 'none',
      } : null,
    }
  };
}
async function publicQuoteFeedback(token, input) {
  const share = await liveShare(token);
  if (share.status !== 'active') throw Object.assign(new Error('quote link already used'), { status: 409 });
  const action = ['accept','decline','request_change'].includes(input.action) ? input.action : 'request_change';
  const feedback = String(input.feedback || '').slice(0, 2000);
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [share.quote_id, share.tenant_id])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    const status = action === 'accept' ? 'accepted' : 'feedback';
    await client.query(`UPDATE petin_core.quotes SET status=$1 WHERE id=$2`, [status, q.id]);
    await client.query(`UPDATE petinos.quote_terms SET feedback=$1, feedback_at=now(), accepted_at=CASE WHEN $2='accept' THEN now() ELSE accepted_at END, updated_at=now() WHERE quote_id=$3`, [feedback, action, q.id]);
    await client.query('UPDATE petinos.quote_shares SET status=$1, accepted_at=CASE WHEN $1=\'accepted\' THEN now() ELSE accepted_at END, customer_name=$2, customer_email=$3, customer_note=$4, customer_po=$5 WHERE id=$6', [action === 'accept' ? 'accepted' : 'active', String(input.customer_name || '').slice(0, 120), String(input.customer_email || '').slice(0, 200), feedback, String(input.po_no || '').slice(0, 80), share.id]);
    /* 客户点"接受"这件事本身要留痕：接受的是哪一版、当时什么条款和总价。
       以前只把 status 改成 accepted —— 业务随后改一版价格，那份"客户已经
       同意了 21675"的证据就没了，出争议只能靠聊天记录各说各话。 */
    let acceptance = null;
    const poNo = String(input.po_no || '').trim().slice(0, 80);
    if (action === 'accept') {
      const snap = await quoteAcceptanceSnapshot(client, q);
      const whoName = String(input.customer_name || '').trim().slice(0, 120);
      acceptance = (await client.query(
        `INSERT INTO petinos.quote_acceptances
          (tenant_id,quote_id,share_id,version,total,cost_total,margin_pct,currency,incoterm,valid_until,snapshot,
           po_no,po_source,po_recorded_at,po_recorded_by,customer_name,customer_email,note,source,accepted_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,$18,'portal',$19)
         RETURNING id, version, total, currency, po_no, po_source, accepted_at`,
        [share.tenant_id, q.id, share.id, snap.version, snap.total, snap.cost_total, snap.margin_pct,
         snap.currency, snap.incoterm, snap.valid_until, JSON.stringify(snap),
         poNo, poNo ? 'customer' : 'none', poNo ? new Date() : null, poNo ? (whoName || 'customer') : '',
         whoName, String(input.customer_email || '').slice(0, 200), feedback, whoName || 'customer'])).rows[0];
    }
    /* PO 号以前只有写了才落单据；现在无论有没有 PO 都先落确认记录，
       没给 PO 的标成 po_source='none'（业务页会提示"PO 待补"），
       而不是让它悄悄消失 —— 客户口头说"要了"但没给 PO 号是最常见的情况。 */
    if (action === 'accept' && poNo) {
      await client.query(`INSERT INTO petinos.quote_documents (tenant_id,quote_id,doc_type,doc_no,status,data,created_by) VALUES ($1,$2,'PO',$3,'customer_confirmed',$4,'customer') ON CONFLICT (tenant_id, doc_type, doc_no) DO NOTHING`, [share.tenant_id, q.id, poNo, JSON.stringify({ customer_name: input.customer_name || '', feedback })]);
      await client.query(
        `INSERT INTO petinos.quote_terms (quote_id, tenant_id, po_no) VALUES ($1,$2,$3)
         ON CONFLICT (quote_id) DO UPDATE SET po_no=EXCLUDED.po_no, updated_at=now()`,
        [q.id, share.tenant_id, poNo]);
    }
    await recordEvent(client, 'quote.customer_' + action, { entity_type:'quote', entity_id:q.id, feedback, po_no:input.po_no || '' }, 'customer', share.tenant_id);
    const notify = await notifyQuoteCustomer(share.token, { ...share, quote_id:q.id, customer_name:input.customer_name || '' }, action, feedback, input.customer_email || '');
    if (notify && notify.skipped) await client.query(`INSERT INTO petinos.events (tenant_id,aggregate_type,aggregate_id,type,payload,actor) VALUES ($1,'quote',$2,'quote.notification_skipped',$3,'system')`, [share.tenant_id, q.id, JSON.stringify({ reason:'SMTP not configured' })]);
    return { status, action, notification: notify?.ok ? 'sent' : notify?.skipped ? 'skipped' : 'failed',
             acceptance: acceptance ? { id: Number(acceptance.id), version: Number(acceptance.version),
               total: Number(acceptance.total), currency: String(acceptance.currency || '').trim(),
               po_no: acceptance.po_no, po_source: acceptance.po_source, accepted_at: acceptance.accepted_at } : null };
  });
}
/* ═════════════════════ 邮件台：收件 → 识别 → 草拟 → 确认 → 推送 ═════════════════════
 *
 * 为什么要有这一块：
 *   原来工作台只有发信能力（send_email.py + smtplib），完全没有收件。所谓
 *   「智能体」能做的只是"我算好了，你拿去发"——客户的回信、砍价、催货、投诉
 *   全在邮箱里，agent 看不见。邮件是这条链路上唯一的外部输入口。
 *
 * 三段职责划得很硬：
 *   1. 收件（fetch_inbox.py + /api/inbox/ingest）只做搬运，不判断、不改已读
 *      （IMAP 用 BODY.PEEK，readonly 打开信箱）。判断错了不能怪搬运工。
 *   2. 识别（inboxAnalyze）出**可解释**的结论：分类、风险档+原因、商机分、
 *      关联单号。规则先跑一遍拿到确定性下限，模型再给一次判断，两者取并集
 *      （风险取较高者）。为什么要留规则：没配 key 的私有部署也得能跑通，
 *      而且模型今天说 high 明天说 low 的话，用户会学会忽略红灯。
 *   3. 草拟 / 确认 / 推送三步分开存库。**人工确认写进了表约束**
 *      （email_drafts_sent_requires_approval）：任何绕过确认的新代码路径
 *      都会被数据库拒掉，而不是靠某个 if 记得住。
 */

const INBOX_CLASSES = new Set(['inquiry', 'quote_reply', 'order_update', 'logistics', 'complaint', 'payment', 'spam', 'bounce', 'other']);
const INBOX_RISK_RANK = { none: 0, low: 1, medium: 2, high: 3 };
const INBOX_PROMPT_BODY = 4000;   /* 喂给模型的正文字数上限，长邮件只看开头 */

/* 规则表。顺序＝同分时的优先级（严重的在前）。
 * 每条命中一次算一分，取分最高者；风险取所有命中规则里的**最高档**。 */
const INBOX_RULES = [
  /* 退信排第一：它的正文**引用了我们自己的开发信原文**（quotation / price /
     MOQ 一个不少），按正文打分必然被后面的 inquiry 规则抢走。退信是机器
     发的、结论是确定的，不需要跟别的规则比分数。 */
  { classify: 'bounce', risk: 'none', reason: '',
    hits: [/undelivered mail|delivery status notification|mail delivery failed|returned to sender|failure notice|退信|投递失败|無法投遞/i,
           /\b5\.\d{1,3}\.\d{1,3}\b|\b5[0-9]{2}\s+5\./i] },
  { classify: 'spam', risk: 'none', reason: '',
    hits: [/unsubscribe/i, /seo\s*services?/i, /web\s*design/i, /increase your (sales|traffic)/i, /crypto|bitcoin/i, /代理记账/, /推广服务/, /SEO\s*优化/i,
           /* 验证码/一次性口令：永远不是商机，留在待处理里只会占位 */
           /\bverification code\b|\bone[- ]time (password|code)\b|\botp\b|\b2fa\b/i, /验证码|动态码/] },

  { classify: 'complaint', risk: 'high', reason: '信中出现质量/索赔类诉求',
    hits: [/damaged?/i, /broken/i, /crack/i, /defect/i, /claim/i, /complaint/i, /refund/i, /chargeback/i, /lawsuit|lawyer|legal action/i, /破损/, /损坏/, /开裂/, /投诉/, /索赔/, /退货/, /退款/] },
  { classify: 'payment', risk: 'medium', reason: '涉及付款/尾款/水单',
    hits: [/holding? (the )?(balance )?payment/i, /overdue/i, /unpaid/i, /remittance/i, /deposit/i, /balance payment/i, /wire transfer/i, /\btt\b/i, /proforma/i, /付款/, /尾款/, /定金/, /水单/, /汇款/] },
  { classify: 'logistics', risk: 'low', reason: '涉及船期/提单/报关',
    hits: [/\betd\b/i, /\beta\b/i, /bill of lading|\bbl\b/i, /container/i, /shipment/i, /freight/i, /customs/i, /船期/, /订舱/, /提单/, /报关/, /到港/, /装柜/] },
  { classify: 'quote_reply', risk: 'low', reason: '客户对报价给出明确回应',
    hits: [/we accept/i, /agreed?/i, /\bgo ahead\b/i, /please proceed/i, /confirm(ed)? the (order|price)/i, /接受/, /同意/, /确认下单/, /按这个价/] },
  { classify: 'inquiry', risk: 'none', reason: '',
    hits: [/\brfq\b/i, /quotation|quote|pricing|price list/i, /enquiry|inquiry/i, /\bmoq\b/i, /\bfob\b|\bcif\b|\bexw\b|\bddp\b/i, /sample/i, /询价/, /报价/, /价格/, /起订量/, /样品/] }
];

/* 风险升级信号：命中即至少 medium，并把原因写进去。
 * 「没原因的 high」在库里存不进去（约束），所以这里每条都带原因文案。 */
const INBOX_RISK_SIGNALS = [
  { level: 'high', why: '出现法律/诉讼措辞', re: /lawsuit|lawyer|legal action|arbitration|律师函|仲裁|起诉/i },
  { level: 'high', why: '客户威胁拒付或退回', re: /chargeback|refuse the (goods|shipment)|return the (goods|shipment)|拒付|退运|退回整批/i },
  { level: 'medium', why: '带明确时限压力', re: /asap|urgent|immediately|right away|within \d+ (days|weeks)|by (monday|friday)|尽快|紧急|务必在|之前必须/i },
  { level: 'medium', why: '提到减单/取消', re: /cancel|reduce the (order|quantity)|cut the order|取消订单|减单|减少数量/i }
];

function inboxCjkRatio(s) {
  const t = String(s || '');
  if (!t) return 0;
  const han = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  return han / t.length;
}
function inboxLanguage(msg) {
  const t = `${msg.subject || ''} ${msg.body_text || ''}`.slice(0, 4000);
  if (inboxCjkRatio(t) > 0.08) return 'zh';
  if (/[\u0400-\u04ff]/.test(t)) return 'ru';
  if (/[ąćęłńóśźż]/i.test(t)) return 'pl';
  if (/[äöüß]/i.test(t)) return 'de';
  if (/[àâçéèêëîïôùûü]/i.test(t)) return 'fr';
  if (/[áéíóúñ¿¡]/i.test(t)) return 'es';
  return 'en';
}
/* 只从正文里抽"像单号"的串，再去库里精确/模糊对照。
 * 客户写 PI-2026-0117，我们库里叫 Q-2026-0117 —— 前缀不同但数字段一致，
 * 所以先精确、再按数字尾巴模糊匹配，并把**怎么匹配上的**记在 raw.link 里。
 * 不做静默猜测：模糊命中要能在界面上被人工推翻。 */
function inboxRefCandidates(msg) {
  const text = `${msg.subject || ''}\n${msg.body_text || ''}`.slice(0, 8000);
  const out = new Set();
  for (const m of text.matchAll(/\b([A-Z]{1,4})[-_ ]?(\d{4})[-_ ]?(\d{3,5})\b/g)) out.add(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\border-[0-9a-f]{6,}\b/gi)) out.add(m[0].toLowerCase());
  return [...out].slice(0, 8);
}

/* ── 退信（bounce）────────────────────────────────────────────────────
 *
 * 为什么要专门认它：退信正文引用的是**我们发出去的开发信原文**，
 * "quotation / price list / MOQ" 全在里面。按正文打分，一封退信可以拿满
 * inquiry 的分，然后被收件巡航自动拟稿 —— 回信对象是 mailer-daemon@。
 * 2026-11-02 首次接 IMAP 时，最近 20 封有 15 封是退信，这个坑是实打实的。
 *
 * 判据不看正文（正文不可信），看**发件人是谁**：投递失败报告只会来自
 * 邮件系统守护进程。正文判据只作为第二道，且必须同时满足"主题像退信"
 * 和"正文出现 SMTP 诊断码"。
 */
const BOUNCE_FROM_LOCAL = /^(mailer-daemon|mailerdaemon|mail-daemon|postmaster|bounces?|no-?reply-daemon)$/i;
const BOUNCE_SUBJECT = /undelivered mail|delivery status notification|mail delivery failed|returned to sender|failure notice|退信|投递失败|無法投遞|delivery has failed/i;

/** 这封信是不是投递失败报告。返回 {yes, why}，why 只用于日志/解释。 */
function inboxBounceSignal(msg) {
  const from = String(msg.from_addr || '').toLowerCase().trim();
  const local = from.split('@')[0] || '';
  const subj = String(msg.subject || '');
  if (BOUNCE_FROM_LOCAL.test(local)) return { yes: true, why: '发件人是邮件系统守护进程（' + local + '）' };
  const body = String(msg.body_text || '').slice(0, 8000);
  if (BOUNCE_SUBJECT.test(subj) && /\b[45]\.\d{1,3}\.\d{1,3}\b/.test(body)) {
    return { yes: true, why: '主题与正文都是投递失败报告' };
  }
  return { yes: false, why: '' };
}

/** 从退信正文里抽出"哪个地址投递失败、什么码"。
 *
 * 只认两种形态，都要求地址后面紧跟冒号 —— 这是 MTA 报告的固定写法，
 * 也正好避开引用原文里的 From:/To: 头（那些冒号在地址**前面**）。
 *   1. <addr>: host mx.example[1.2.3.4] said: 550 5.1.1 ...
 *   2. Final-Recipient: rfc822; addr
 * 诊断码在地址前后都可能出现，所以取地址位置前后各一小段窗口来找，
 * 而不是"地址之后的第一个码"（有些格式码在前）。
 */
function inboxBounceTargets(msg) {
  const text = `${msg.subject || ''}\n${msg.body_text || ''}`;
  const ADDR = "[A-Za-z0-9._%+'\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}";
  const found = new Map();
  const put = (email, code) => {
    const e = String(email || '').toLowerCase().replace(/[.,;:>)\]]+$/, '');
    if (!e.includes('@') || e.length > 200) return;
    const prev = found.get(e);
    /* 同一地址出现多次时，优先保留带诊断码的那次 */
    if (!prev || (!prev.code && code)) found.set(e, { email: e, code: code || '' });
  };

  for (const m of text.matchAll(new RegExp('^(?:Final|Original)-Recipient:\\s*rfc822;\\s*<?(' + ADDR + ')', 'gim'))) {
    put(m[1], '');
  }
  /* Gmail / Google Workspace 的退信**不带尖括号，也没有冒号**：
   *
   *     Delivery to the following recipient failed permanently:
   *
   *          someone@example.com
   *
   * 只认 `<addr>:` 的解析器在这种邮件上一个地址都抽不出来 —— 而 Gmail 是
   * 用户自己配邮箱时最常见的一种。所以这几种块要单独认，且**只在块内取**，
   * 不去全文捞地址（全文里还有我们自己的 From）。 */
  const GMAIL_BLOCKS = [
    /delivery to the following recipients? failed(?: permanently)?:\s*\n((?:[ \t]*<?[^\s<>]+@[^\s<>]+>?[ \t]*\n?)+)/gi,
    /-{2,}\s*the following addresses had permanent fatal errors\s*-{2,}\s*\n((?:[ \t]*<?[^\s<>]+@[^\s<>]+>?[ \t]*\n?)+)/gi,
    /-{2,}\s*transcript of session\s*-{2,}/i
  ];
  for (const re of GMAIL_BLOCKS.slice(0, 2)) {
    for (const m of text.matchAll(re)) {
      /* Gmail 的通知是「一段收件人 + 一段技术细节」，诊断码在后面那段。
         所以码从**块之后 1500 字符**里取，且整块地址共用同一个码
         （Gmail 多收件人时也确实只给一个错误说明）。 */
      const seg = text.slice(m.index || 0, (m.index || 0) + 1500);
      const code = (seg.match(/\b([45]\.\d{1,3}\.\d{1,3})\b/) || seg.match(/\b([45]\d{2})\b/) || [])[1] || '';
      for (const a of (m[1] || '').matchAll(new RegExp(ADDR, 'g'))) put(a[0], code);
    }
  }
  /* Gmail 会在头部写 X-Failed-Recipients（多地址逗号分隔），有些邮件客户端
     把它带进了正文。 */
  for (const m of text.matchAll(/^\s*x-failed-recipients:\s*(.+)$/gim)) {
    for (const a of m[1].matchAll(new RegExp(ADDR, 'g'))) put(a[0], '');
  }

  /* `<addr>: host … said: 550 5.1.1 …` 形态。
   *
   * 取码**不能用"地址前后各一段窗口里的第一个码"**：一封退信里常有多行
   * 收件人，向前取窗口会把上一行的 5.1.1 算到这一行名下 —— 实测把一个
   * 421 临时失败判成了永久地址不存在，客户联系方式因此被标坏。
   * 正确做法是先把正文按 `<addr>:` 切成段，码只在**本地址所属的那一段**里找，
   * 再取距离本地址最近的那个（码可能在地址前，也可能在后）。
   */
  const marks = [...text.matchAll(new RegExp('<(' + ADDR + ')>:', 'g'))];
  /* 细节码（5.1.1）优先于裸码（550）：两者常常挨在一起
     （"said: 550 5.1.1 <addr>: …"），裸码离地址更近，按"最近"选会选中它，
     而 550 只能判"永久性失败"，判不出"地址不存在"还是"被反垃圾"。 */
  const DETAIL_RE = /\b([45]\.\d{1,3}\.\d{1,3})\b/g;
  const BARE_RE = /\b([45]\d{2})\b/g;
  const nearest = (seg, re, origin, target) => {
    let best = '', bestDist = Infinity;
    for (const c of seg.matchAll(re)) {
      const dist = Math.abs((origin + (c.index || 0)) - target);
      if (dist < bestDist) { bestDist = dist; best = c[1] || ''; }
    }
    return best;
  };
  for (let i = 0; i < marks.length; i++) {
    const at = marks[i].index || 0;
    const segStart = i === 0 ? 0 : (marks[i - 1].index || 0) + marks[i - 1][0].length;
    const segEnd = i + 1 < marks.length ? (marks[i + 1].index || 0) : text.length;
    const seg = text.slice(segStart, Math.min(segEnd, segStart + 900));
    const code = nearest(seg, DETAIL_RE, segStart, at) || nearest(seg, BARE_RE, segStart, at);
    put(marks[i][1], code);
  }
  return [...found.values()].slice(0, 50);
}

/** 诊断码 → (人话, 是否永久)。
 * 5.1.1 与 5.7.1 必须分开：前者地址根本不存在，再发一百次也一样；
 * 后者多半是内容/信誉问题，换模板还有机会。混成一个"失败"，
 * 名单就会变成"全都不许发"。
 *
 * 没有诊断码时靠**措辞**判。生产里真实存在这种退信：
 *   `<x@y.com>: Host or domain name not found. Name service error …`
 * 一个码都没有。按"无码"一律当临时失败，这两个死域名就会继续被发 ——
 * 而 DNS 查不到是比 5.1.1 更硬的永久失败。text 只传 MTA 报告那一段
 * （调用方已把 "Below this line" 之后引用的原文切掉），否则原文里的
 * "spam policy" 之类措辞会把退信误判成"被拦截"。
 */
function inboxBounceReason(code, text) {
  const c = String(code || '');
  const t = String(text || '');
  /* 1) 带细化的码最可信：5.1.1 / 5.2.2 / 5.7.x 的处置完全不同 */
  if (/^5\.1\.1$/.test(c)) return { reason: '地址不存在', permanent: true };
  if (/^5\.2\.2$/.test(c)) return { reason: '邮箱已满', permanent: true };
  if (/^5\.7\./.test(c)) return { reason: '被拦截/反垃圾', permanent: true };
  if (/^5\.4\.4$/.test(c)) return { reason: '域名不存在（DNS）', permanent: true };
  if (/^5\./.test(c)) return { reason: '传输/协议错误', permanent: true };
  if (/^4\./.test(c) || c === '421' || c === '451') return { reason: '临时失败', permanent: false };

  /* 2) 措辞比裸码更具体，所以排在裸码之前。
     生产实例：`550 We were unable to find the recipient domain`
     —— 码只到 550，但意思是域名没了，永久失败。 */
  if (/host or domain name not found|name service error|nxdomain|no (a|aaaa|mx) record for|domain not found|unable to find the recipient domain|recipient domain (was )?not found|domain (is )?(invalid|does not exist)/i.test(t)) {
    return { reason: '域名不存在（DNS）', permanent: true };
  }
  if (/mailbox (is )?(full|over ?quota)|quota exceeded/i.test(t)) return { reason: '邮箱已满', permanent: true };
  if (/user unknown|no such user|does not exist|recipient address rejected|could not be found|invalid recipient|user doesn'?t exist|the email account that you tried to reach does not exist|address couldn'?t be found|unable to receive mail/i.test(t)) {
    return { reason: '地址不存在', permanent: true };
  }
  if (/access denied|blocked|blacklist|spam|policy/i.test(t)) return { reason: '被拦截/反垃圾', permanent: true };

  /* 3) 裸码兜底：只有三位数时，5xx 仍是永久、4xx 仍是临时。
     漏了这条，"550 无细化码"会被当成临时，死地址继续被发。 */
  if (/^5\d\d$/.test(c)) return { reason: '永久性失败（无细化码）', permanent: true };
  if (/^4\d\d$/.test(c)) return { reason: '临时失败', permanent: false };
  return { reason: '退信（未取到诊断码）', permanent: false };
}

/** MTA 报告段：退信正文在 "Below this line is a copy of the message" 之后
 * 引用的是我们发出去的原文。判措辞只能用前面那一段。 */
function inboxBounceReport(msg) {
  const body = String(msg.body_text || '');
  return body.split(/-{2,}\s*Below this line|-{2,}\s*Original Message|Begin forwarded message/i)[0].slice(0, 4000);
}

/** 纯规则识别。永远会跑，不依赖模型。 */
function inboxRules(msg) {
  /* 退信先判、判完直接返回：正文里抄着我们的开发信原文，跟 inquiry 比
     打分是必输的（实测会输）。发件人是不是守护进程是硬事实，不需要票数。 */
  const bs = inboxBounceSignal(msg);
  if (bs.yes) {
    return { classify: 'bounce', confidence: 0.95, risk_level: 'none', risk_reasons: [],
             opportunity: 0, language: 'en', source: 'rules', bounce_reason: bs.why };
  }
  const text = `${msg.subject || ''}\n\n${msg.body_text || ''}`.slice(0, 20000);
  const scored = INBOX_RULES.map((r, i) => ({
    rule: r,
    score: r.hits.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0),
    order: i
  })).filter((x) => x.score > 0).sort((a, b) => (b.score - a.score) || (a.order - b.order));

  const best = scored[0];
  let classify = best ? best.rule.classify : 'other';
  let risk = best ? best.rule.risk : 'none';
  const reasons = [];
  if (best && best.rule.reason) reasons.push(best.rule.reason);

  for (const s of INBOX_RISK_SIGNALS) {
    if (!s.re.test(text)) continue;
    if (INBOX_RISK_RANK[s.level] > INBOX_RISK_RANK[risk]) risk = s.level;
    if (!reasons.includes(s.why)) reasons.push(s.why);
  }
  /* 风险是 high 但一条原因都没有时补一条：约束不允许空原因的 high，
     而"规则命中但没写原因"是真实的边界情况，不能让它把整封邮件卡在库里进不来。 */
  if (risk === 'high' && !reasons.length) reasons.push('规则命中高风险信号');

  /* 商机分：分类给底分，再按"有没有量、有没有新品、有没有钱"加分。
     不用模型也能给出一个能排序的数；模型给了就覆盖。 */
  const base = { quote_reply: 75, inquiry: 60, order_update: 55, payment: 50, logistics: 25, complaint: 10, spam: 0, other: 30 }[classify] ?? 30;
  let opp = base;
  if (/\b(\d{2,6})\s*(pcs|pieces|units|sets|ctns|cartons)\b/i.test(text) || /\b(20|40)\s*(ft|hq|gp|hc)\b/i.test(text)) opp += 12;
  if (/(new (product|item|model)|sample|catalog)/i.test(text) || /(新品|样品|目录)/.test(text)) opp += 8;
  if (/(USD|EUR|GBP|\$|€)\s?[\d,]{3,}/i.test(text)) opp += 8;
  if (classify === 'complaint' || classify === 'spam') opp = Math.min(opp, 15);
  opp = Math.max(0, Math.min(100, opp));

  return { classify, confidence: best ? Math.min(0.9, 0.5 + 0.15 * best.score) : 0.2,
           risk_level: risk, risk_reasons: reasons.slice(0, 4), opportunity: opp,
           language: inboxLanguage(msg), source: 'rules' };
}

/** 从模型输出里抠 JSON。模型极爱在前后加 ```json 和解释文字。 */
function pickJson(text) {
  const s = String(text || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}

async function inboxContext(msg, tenantId) {
  const ctx = { message: { from: msg.from_addr, name: msg.from_name, subject: msg.subject, body: (msg.body_text || '').slice(0, INBOX_PROMPT_BODY), received_at: msg.received_at } };
  if (msg.company_id) {
    const c = (await pool.query('SELECT id,name,country FROM petinos.accounts WHERE tenant_id=$1 AND id=$2', [tenantId, msg.company_id])).rows[0];
    if (c) ctx.account = c;
  }
  if (msg.quote_id) {
    const q = (await pool.query('SELECT id,status,total,currency,incoterm,valid_until FROM petin_core.quotes WHERE tenant_id=$1 AND id=$2', [tenantId, msg.quote_id])).rows[0];
    if (q) ctx.quote = q;
  }
  if (msg.order_id) {
    const o = (await pool.query('SELECT id,quote_id,status,currency,total FROM petin_core.orders WHERE tenant_id=$1 AND id=$2', [tenantId, msg.order_id]).catch(() => ({ rows: [] }))).rows[0];
    if (o) ctx.order = o;
  }
  return ctx;
}

/** 模型识别。失败/输出不是 JSON 时返回 null，由调用方退回规则。 */
async function inboxClassifyWithModel(msg, tenantId, rules) {
  const ctx = await inboxContext(msg, tenantId);
  const prompt = `你是外贸业务助理。读一封客户来信，只输出 JSON，不要解释、不要 markdown。

字段：
classify: inquiry|quote_reply|order_update|logistics|complaint|payment|spam|other
confidence: 0-1
language: 来信语言的短码（zh/en/ru/pl/de/fr/es…）
risk_level: none|low|medium|high（延期、索赔、拒付、法律风险→high；有时限压力→medium）
risk_reasons: 字符串数组，最多 3 条，中文短语，**必须能在原文里找到依据**；risk_level=high 时不能为空
opportunity: 0-100 整数（商机热度：明确数量/金额/新品/索样 加分，投诉与垃圾邮件压低）
summary: 不超过 40 字的中文摘要
action: 下一步动作，中文，不超过 20 字

规则引擎的初判（供参考，可以推翻，但推翻 high 风险时必须给出理由）：
${JSON.stringify(rules)}

来信：
${JSON.stringify(ctx)}`;
  const r = await llmChat([{ role: 'system', content: 'You are a rigorous foreign-trade assistant. Output JSON only. Never invent facts.' },
                           { role: 'user', content: prompt }], { temperature: 0.1, maxTokens: 700 });
  const got = pickJson(r.text);
  if (!got) return { bad: r, parsed: null };
  return { bad: null, parsed: got, raw: r };
}

/** 规则 + 模型合并。风险取**较高者**，理由取并集。 */
function inboxMerge(rules, model) {
  /* 退信不接受模型改判：模型看到正文里的 "price / MOQ" 很容易说这是询价，
     而"这封信是投递失败报告"是发件人给的硬事实。 */
  if (rules.classify === 'bounce') return { ...rules, source: 'rules' };
  if (!model) return { ...rules, source: 'rules' };
  const cls = INBOX_CLASSES.has(String(model.classify || '')) ? String(model.classify) : rules.classify;
  const mRisk = INBOX_RISK_RANK[model.risk_level] !== undefined ? model.risk_level : 'none';
  /* 风险只升不降：模型说 low 而规则抓到索赔措辞时，仍然按 high 处理。
     漏掉一次索赔的代价远高于多看一封 —— 这条不对称是故意的。 */
  const risk = INBOX_RISK_RANK[mRisk] >= INBOX_RISK_RANK[rules.risk_level] ? mRisk : rules.risk_level;
  const reasons = [...new Set([...(model.risk_reasons || []).map(String), ...(rules.risk_reasons || [])])].filter(Boolean).slice(0, 4);
  if (risk === 'high' && !reasons.length) reasons.push('模型判定高风险');
  const opp = Number.isFinite(Number(model.opportunity)) ? Math.max(0, Math.min(100, Math.round(Number(model.opportunity)))) : rules.opportunity;
  const conf = Number.isFinite(Number(model.confidence)) ? Math.max(0, Math.min(1, Number(model.confidence))) : rules.confidence;
  return { classify: cls, confidence: conf, risk_level: risk, risk_reasons: reasons, opportunity: opp,
           language: String(model.language || rules.language).slice(0, 12), summary: String(model.summary || '').slice(0, 200),
           action: String(model.action || '').slice(0, 60), source: 'rules+model' };
}

function inboxShape(r, withBody = false) {
  const out = {
    id: r.id, account: r.account, mailbox: r.mailbox,
    from_addr: r.from_addr, from_name: r.from_name, to_addrs: r.to_addrs, cc_addrs: r.cc_addrs,
    subject: r.subject, snippet: r.snippet,
    sent_at: r.sent_at, received_at: r.received_at || r.created_at,
    classify: r.classify, classify_conf: r.classify_conf === null ? null : Number(r.classify_conf),
    language: r.language, risk_level: r.risk_level, risk_reasons: r.risk_reasons || [], opportunity: r.opportunity,
    company_id: r.company_id, contact_id: r.contact_id, quote_id: r.quote_id, order_id: r.order_id,
    status: r.status, agent_run_id: r.agent_run_id,
    attachments: Array.isArray(r.attachments) ? r.attachments : []
  };
  if (withBody) { out.body_text = r.body_text; out.body_html = r.body_html; }
  return out;
}
function draftShape(r) {
  return {
    id: r.id, inbox_id: r.inbox_id, kind: r.kind, ref_type: r.ref_type, ref_id: r.ref_id,
    to_addrs: r.to_addrs, cc_addrs: r.cc_addrs, subject: r.subject, body_text: r.body_text,
    language: r.language, model: r.model, tokens_in: r.tokens_in, tokens_out: r.tokens_out,
    status: r.status, approved_by: r.approved_by, approved_at: r.approved_at,
    sent_at: r.sent_at, out_message_id: r.out_message_id, error: r.error,
    edits: Array.isArray(r.edits) ? r.edits : [], created_at: r.created_at, updated_at: r.updated_at
  };
}

/** agent_runs 记账。一次模型调用一条，写清 token 与用了哪些工具。 */
async function logAgentRun({ tenantId, who, skill = 'mail-desk', model = '', tokensIn = 0, tokensOut = 0, toolCalls = [], context = {}, output = null, status = 'done', runId = null }) {
  const pIn = Number(process.env.PETINOS_PRICE_IN_PER_M || 0);
  const pOut = Number(process.env.PETINOS_PRICE_OUT_PER_M || 0);
  /* cost_cents 只有配了单价才算。没配就写 0，而不是编一个数 ——
     一个假装知道成本的字段，会让"这次调用花了多少"永远没人去核。 */
  const cost = ((tokensIn / 1e6) * pIn + (tokensOut / 1e6) * pOut) * 100;
  /* runId 可由调用方传入：多步循环要在**开跑前**就知道 run_id，
     因为中间产生的待审批写操作要挂到这一次运行上。事后补 id 就挂不上了。 */
  const id = runId || 'run-' + crypto.randomUUID();
  try {
    await pool.query(
      `INSERT INTO petinos.agent_runs (id, skill_id, context, prompt_version, model, tokens_in, tokens_out, cost_cents, tool_calls, output, status, tenant_id, user_id, department_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id, skill, JSON.stringify(context), 'mail-v1', model || 'rules', tokensIn, tokensOut, cost.toFixed(2),
       JSON.stringify(toolCalls), output ? JSON.stringify(output) : null, status, tenantId, who?.userId || null, who?.departmentId || null]
    );
  } catch (e) {
    /* 记账失败不能拖垮业务：邮件该识别还得识别，只是这次没账。
       但要留下日志，否则"账单缺了一块"永远查不出来。 */
    console.error('[agent_runs] 记账失败：', e.message);
    return null;
  }
  return id;
}

/** 把解析好的邮件批量入库。ON CONFLICT DO NOTHING 是幂等的关键：
 *  IMAP 重连、重复点击拉取，都不该产生两封"同一封"。 */
async function inboxIngest(who, rows, opts = {}) {
  if (!Array.isArray(rows)) throw Object.assign(new Error('rows must be an array'), { status: 400 });
  const account = String(opts.account || '').slice(0, 80);
  const inserted = [];
  let dup = 0, skipped = 0;
  for (const r of rows.slice(0, 200)) {
    if (!r || r._error) { skipped++; continue; }
    const from = String(r.from_addr || '').toLowerCase().trim();
    if (!from.includes('@')) { skipped++; continue; }
    /* 关联客户/联系人：按发件邮箱命中本地客户库。命中不了就留空 ——
       空是诚实的，编一个 company_id 会让报价单挂到别人头上。 */
    let companyId = null, contactId = null;
    try {
      const c = (await pool.query(
        `SELECT c.account_id, c.id FROM petinos.account_contacts c
          WHERE c.tenant_id=$1 AND lower(c.email)=$2 LIMIT 1`, [who.tenantId, from])).rows[0];
      if (c) { companyId = c.account_id; contactId = String(c.id); }
    } catch { /* 客户库表结构不一致时不让收件失败 */ }

    const id = 'msg-' + crypto.randomUUID();
    const res = await pool.query(
      `INSERT INTO petinos.inbox_messages
        (id, tenant_id, account, mailbox, uid, uidvalidity, message_id, in_reply_to, thread_key,
         from_addr, from_name, to_addrs, cc_addrs, subject, body_text, body_html, snippet,
         sent_at, received_at, attachments, company_id, contact_id, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [id, who.tenantId, account, String(r.mailbox || 'INBOX').slice(0, 40), r.uid ?? null, r.uidvalidity ?? null,
       String(r.message_id || '').slice(0, 500), String(r.in_reply_to || '').slice(0, 500), String(r.thread_key || '').slice(0, 500),
       from, String(r.from_name || '').slice(0, 200), String(r.to_addrs || '').slice(0, 800), String(r.cc_addrs || '').slice(0, 800),
       String(r.subject || '').slice(0, 500), String(r.body_text || ''), String(r.body_html || ''),
       String(r.snippet || '').slice(0, 600),
       r.sent_at || null, r.sent_at || null, JSON.stringify(Array.isArray(r.attachments) ? r.attachments : []),
       companyId, contactId, JSON.stringify({ source: opts.source || 'ingest', uid: r.uid ?? null })]
    );
    if (res.rows.length) inserted.push(res.rows[0].id); else dup++;
  }
  return { received: rows.length, inserted: inserted.length, duplicates: dup, skipped, ids: inserted };
}

/** 跑 python 抓 IMAP 最近的 N 封。IMAP 没配 → 503，调用方据此提示"去设置页配"。 */
async function inboxPull(who, input = {}) {
  const cfg = await mailConfig(who.tenantId);
  if (!cfg.imap.host || !cfg.imap.user) {
    throw Object.assign(new Error('IMAP 未配置：在设置页填 IMAP 主机/账号/口令，或改用 /api/inbox/ingest 直接灌入'), { status: 503 });
  }
  const limit = Math.max(1, Math.min(Number(input.limit || 20), 100));
  let out;
  try {
    out = execFileSync('python3', [path.join(APP_ROOT, 'import', 'fetch_inbox.py'), `--limit=${limit}`, `--account=${cfg.imap.user}`], {
      encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, IMAP_HOST: cfg.imap.host, IMAP_PORT: String(cfg.imap.port), IMAP_USER: cfg.imap.user,
             IMAP_PASS: cfg.imap.password, IMAP_TLS: cfg.imap.tls ? '1' : '0', IMAP_MAILBOX: cfg.imap.mailbox }
    });
  } catch (e) {
    /* 退出码 3 ＝ 未配置（不该走到这里，上面已经拦了）；其余按 502 报，
       并把 python 的 stderr 带回去 —— "连不上"和"认证失败"要能分辨。 */
    const msg = String(e.stderr || e.message || '').trim().slice(0, 300);
    throw Object.assign(new Error('收件失败：' + msg), { status: 502 });
  }
  let rows;
  try { rows = JSON.parse(out); } catch { throw Object.assign(new Error('收件脚本输出不是 JSON'), { status: 502 }); }
  const r = await inboxIngest(who, rows, { account: cfg.imap.user, source: 'imap' });
  await logAgentRun({ tenantId: who.tenantId, who, model: 'rules', toolCalls: ['inbox.pull', 'inbox.ingest'],
                      context: { limit, mailbox: cfg.imap.mailbox }, output: r });
  return { ...r, via: 'imap' };
}

async function inboxRow(tenantId, id) {
  return (await pool.query('SELECT * FROM petinos.inbox_messages WHERE tenant_id=$1 AND id=$2', [tenantId, id])).rows[0] || null;
}

/** 抑制名单查询。按域名汇总一并给出：单个地址退信意义有限，
 *  "整个域名都在退"说明是打到了别人的网关或域名已废，处置完全不同。 */
async function inboxSuppressionList(who, query = {}) {
  const where = ['tenant_id=$1'], args = [who.tenantId];
  if (query.permanent === '1' || query.permanent === 'true') where.push('permanent');
  if (query.q) {
    args.push(`%${String(query.q)}%`);
    where.push(`(email ILIKE $${args.length} OR domain ILIKE $${args.length})`);
  }
  const limit = Math.max(1, Math.min(Number(query.limit || 200), 500));
  const rows = (await pool.query(
    `SELECT email, reason, smtp_code, permanent, domain, hits, company_id, contact_id,
            first_seen, last_seen, last_msg_id, source
       FROM petinos.email_suppressions WHERE ${where.join(' AND ')}
      ORDER BY last_seen DESC LIMIT ${limit}`, args)).rows;
  const byDomain = (await pool.query(
    `SELECT domain, count(*)::int AS n, sum(hits)::int AS hits
       FROM petinos.email_suppressions WHERE tenant_id=$1
      GROUP BY domain HAVING count(*) > 1 ORDER BY count(*) DESC LIMIT 20`, [who.tenantId])).rows;
  return { items: rows, total: rows.length, by_domain: byDomain };
}

/** 从名单里移除。地址修好了（换了人/换了拼写）必须能放行，
 *  否则抑制名单会变成"永久失信"—— 第一次退信就永不再发，业务损失更大。 */
async function inboxSuppressionRemove(who, email) {
  const e = String(email || '').toLowerCase().trim();
  const r = await pool.query('DELETE FROM petinos.email_suppressions WHERE tenant_id=$1 AND email=$2 RETURNING email', [who.tenantId, e]);
  if (!r.rows[0]) throw Object.assign(new Error('抑制名单里没有这个地址'), { status: 404 });
  return { removed: r.rows[0].email };
}

async function inboxList(who, query = {}) {
  const where = ['tenant_id=$1'];
  const args = [who.tenantId];
  const eq = (col, v) => { args.push(v); where.push(`${col} = $${args.length}`); };
  if (query.status) eq('status', String(query.status));
  if (query.classify) eq('classify', String(query.classify));
  if (query.risk) eq('risk_level', String(query.risk));
  if (query.account) eq('account', String(query.account));
  if (query.q) {
    /* 一个占位符配三次 ILIKE：三个条件用的是**同一个**参数，
       写三个 $n 只会让后面的参数整体错位。 */
    args.push(`%${String(query.q)}%`);
    const ph = `$${args.length}`;
    where.push(`(subject ILIKE ${ph} OR from_addr ILIKE ${ph} OR snippet ILIKE ${ph})`);
  }
  const limit = Math.max(1, Math.min(Number(query.limit || 50), 200));
  const rows = (await pool.query(
    `SELECT * FROM petinos.inbox_messages WHERE ${where.join(' AND ')}
      ORDER BY coalesce(received_at, created_at) DESC LIMIT ${limit}`, args)).rows;
  /* 每个来件挂一份草稿状态，列表上就能看出"已草拟未确认"——
     否则用户点进去才知道已经写过稿了。 */
  const ids = rows.map((r) => r.id);
  const drafts = ids.length ? (await pool.query(
    `SELECT inbox_id, count(*)::int AS n, max(status) AS status FROM petinos.email_drafts
      WHERE tenant_id=$1 AND inbox_id = ANY($2::text[]) GROUP BY inbox_id`, [who.tenantId, ids])).rows : [];
  const dmap = new Map(drafts.map((d) => [d.inbox_id, d]));
  /* 侧栏徽章要有数，就得有一个不受筛选条件影响的统计。
     用 FILTER 一次算完，不额外发查询 —— 徽章上写着"3"却点进去空空如也，
     比没有徽章更糟。
     垃圾与退信不算"待处理"：它们确实是未读，但没有一件事需要人做。
     把 16 封退信算进待办，业务员第一次打开就会学会忽略这个数字 ——
     之后真正的询价被漏掉，就是这个徽章教出来的。
     注意 spam **不做** status='ignored'：签名档里带 unsubscribe 的客户邮件
     真实存在，规则误判一次就会把真询价藏起来。这里只影响计数，不藏信。 */
  const c = (await pool.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status IN ('new','analyzed','drafted','awaiting_approval')
                               AND classify NOT IN ('spam','bounce'))::int AS pending
       FROM petinos.inbox_messages WHERE tenant_id=$1`, [who.tenantId])).rows[0] || { total: 0, pending: 0 };
  return { items: rows.map((r) => ({ ...inboxShape(r), draft: dmap.get(r.id) ? { count: dmap.get(r.id).n } : null })), total: rows.length, counts: c };
}

async function inboxDetail(who, id) {
  const r = await inboxRow(who.tenantId, id);
  if (!r) throw Object.assign(new Error('inbox message not found'), { status: 404 });
  const drafts = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND inbox_id=$2 ORDER BY created_at DESC', [who.tenantId, id])).rows;
  const runs = (await pool.query('SELECT id,model,tokens_in,tokens_out,tool_calls,created_at FROM petinos.agent_runs WHERE tenant_id=$1 AND id=$2', [who.tenantId, r.agent_run_id || ''])).rows;
  return { message: inboxShape(r, true), drafts: drafts.map(draftShape), run: runs[0] || null };
}

/** 把退信里的失败地址写进抑制名单，并回写联系人状态位。
 *
 * 三件事，按"最不容易出错"的顺序做：
 *   1. 抑制名单（租户内）—— 发送闸门读它，必须先写。
 *   2. 租户客户表 account_contacts —— 有 RLS，只影响自己。
 *   3. 共享企业库 gpi_contacts —— **只写永久失败**，且可整体关掉。
 *
 * 自身域为什么要取三个来源：用户可能 IMAP 收 A 域、SMTP 用 B 域发
 * （自己配 Gmail 收、企业邮箱发，或者反过来）。只按 IMAP 账号域排除，
 * 另一个域的自投失败就会被当成"客户地址无效"写进名单。
 */
async function inboxHarvestBounces(who, msg) {
  const targets = inboxBounceTargets(msg);
  const report = inboxBounceReport(msg);

  /* 自身地址/域名：IMAP 账号 + 发信地址 + SMTP 账号，去重后统一排除。 */
  const selfAddrs = new Set(
    [msg.account, who?.email].map((s) => String(s || '').toLowerCase().trim()).filter((s) => s.includes('@'))
  );
  const selfDomains = new Set([...selfAddrs].map((a) => a.split('@')[1]).filter(Boolean));
  try {
    const cfg = await mailConfig(who.tenantId);
    for (const a of [cfg.from, cfg.username, cfg.imap.user]) {
      const v = String(a || '').toLowerCase().trim();
      if (!v.includes('@')) continue;
      selfAddrs.add(v); selfDomains.add(v.split('@')[1]);
    }
  } catch { /* 配置读不到就用 msg.account 兜底，不能因此不写名单 */ }

  /* 共享库回写开关：默认开，可整体关。
     用户用自己的 Gmail 发信时可能不希望自己的退信写进共享企业库。 */
  const writeGpi = String(process.env.PETINOS_BOUNCE_WRITEBACK_GPI || '1') !== '0';

  const items = [];
  let contactHits = 0, gpiHits = 0;
  for (const t of targets) {
    const dom = t.email.split('@')[1] || '';
    if (!dom) continue;
    if (selfAddrs.has(t.email)) continue;
    if (selfDomains.has(dom)) continue;
    const { reason, permanent } = inboxBounceReason(t.code, report);
    let companyId = null, contactId = null;
    try {
      const c = (await pool.query(
        `SELECT account_id, id FROM petinos.account_contacts
          WHERE tenant_id=$1 AND lower(email)=$2 LIMIT 1`, [who.tenantId, t.email])).rows[0];
      if (c) { companyId = c.account_id; contactId = String(c.id); }
    } catch { /* 客户库结构不一致不该让收名单失败 */ }
    await pool.query(
      `INSERT INTO petinos.email_suppressions
         (tenant_id, email, reason, smtp_code, permanent, source, domain,
          company_id, contact_id, hits, last_msg_id, raw)
       VALUES ($1,$2,$3,$4,$5,'bounce',$6,$7,$8,1,$9,$10)
       ON CONFLICT (tenant_id, email) DO UPDATE SET
         hits       = petinos.email_suppressions.hits + 1,
         last_seen  = now(),
         smtp_code  = CASE WHEN excluded.smtp_code <> '' THEN excluded.smtp_code
                           ELSE petinos.email_suppressions.smtp_code END,
         reason     = CASE WHEN excluded.reason <> '' THEN excluded.reason
                           ELSE petinos.email_suppressions.reason END,
         permanent  = petinos.email_suppressions.permanent OR excluded.permanent,
         company_id = coalesce(petinos.email_suppressions.company_id, excluded.company_id),
         contact_id = coalesce(petinos.email_suppressions.contact_id, excluded.contact_id),
         last_msg_id= excluded.last_msg_id`,
      [who.tenantId, t.email, reason, t.code || '', permanent, dom, companyId, contactId,
       msg.message_id || msg.id, JSON.stringify({ subject: msg.subject || '', from: msg.from_addr || '', uid: msg.uid ?? null })]
    );

    /* 租户客户表：命中就打标。临时失败不写 —— 下次发信成功就该恢复， 
       把它标成 bounced 会让业务员以为客户联系方式坏了。 */
    if (permanent) {
      try {
        const r = await pool.query(
          `UPDATE petinos.account_contacts
              SET email_status='bounced', bounced_at=now(), bounce_reason=$3,
                  bounce_count=bounce_count+1
            WHERE tenant_id=$1 AND lower(email)=$2`,
          [who.tenantId, t.email, reason]);
        contactHits += r.rowCount || 0;
      } catch (e) { console.warn('[inbox] 回写租户联系人失败', t.email, String(e.message || e).slice(0, 120)); }
    }

    /* 共享企业库：只写永久失败。4.x 是对方服务器当天故障，
       写进全公司共用的库等于"别人的临时故障，所有人都别发"。 */
    if (permanent && writeGpi) {
      try {
        const r = await pool.query(
          `UPDATE petinos.gpi_contacts
              SET email_status='bounced', bounced_at=now(), bounce_reason=$2, bounce_tenant=$3
            WHERE lower(email)=$1 AND coalesce(email_status,'ok') = 'ok'`,
          [t.email, reason, who.tenantId]);
        gpiHits += r.rowCount || 0;
      } catch (e) { console.warn('[inbox] 回写企业库失败', t.email, String(e.message || e).slice(0, 120)); }
    }

    items.push({ email: t.email, code: t.code, reason, permanent });
  }
  return { count: items.length, items, contacts: contactHits, gpi: gpiHits };
}

/** 识别一封来件：规则先跑，模型再判，合并后落库并记账。 */
async function inboxAnalyze(who, id) {
  const msg = await inboxRow(who.tenantId, id);
  if (!msg) throw Object.assign(new Error('inbox message not found'), { status: 404 });
  const rules = inboxRules(msg);
  /* 退信不送模型：结论由发件人决定，正文里抄着我们的开发信原文，问模型
     只会得到一个像询价的答案，还白花钱。 */
  const isBounce = rules.classify === 'bounce';

  let model = null, modelErr = null, usage = null;
  if (!isBounce) {
    try {
      const got = await inboxClassifyWithModel(msg, who.tenantId, rules);
      if (got.parsed) { model = got.parsed; usage = got.raw; }
      else if (got.bad) { modelErr = '模型输出不是 JSON'; usage = got.bad; }
    } catch (e) {
      /* 模型不可用不算失败：规则已经给出可用结论。把原因记下来，
         界面才能解释"这封是按规则判的"。 */
      modelErr = String(e.message || e).slice(0, 200);
    }
  }

  const merged = inboxMerge(rules, model);

  /* 单号软关联：先精确，再按数字尾巴模糊。模糊命中记在 raw.link 里，
     让人工能看到"这条关联是猜的"。
     退信不参与：它正文里抄着我们的报价单号，一关联就会把"地址不存在"
     记到那张报价单头上。 */
  const cands = isBounce ? [] : inboxRefCandidates(msg);
  let quoteId = msg.quote_id, orderId = msg.order_id, linkInfo = {};
  for (const c of cands) {
    if (!quoteId) {
      const q = (await pool.query('SELECT id FROM petin_core.quotes WHERE tenant_id=$1 AND upper(id)=upper($2)', [who.tenantId, c])).rows[0];
      if (q) { quoteId = q.id; linkInfo.quote = { id: q.id, via: 'exact', token: c }; continue; }
      const tail = (c.match(/(\d{4})[-_ ]?(\d{3,5})$/) || []).slice(1).join('-');
      if (tail) {
        const fq = (await pool.query('SELECT id FROM petin_core.quotes WHERE tenant_id=$1 AND id ILIKE $2 LIMIT 1', [who.tenantId, `%${tail}%`])).rows[0];
        if (fq) { quoteId = fq.id; linkInfo.quote = { id: fq.id, via: 'fuzzy', token: c }; }
      }
    }
    if (!orderId) {
      const o = (await pool.query('SELECT id FROM petin_core.orders WHERE tenant_id=$1 AND lower(id)=lower($2)', [who.tenantId, c])).rows[0];
      if (o) { orderId = o.id; linkInfo.order = { id: o.id, via: 'exact', token: c }; }
    }
  }

  /* 退信：先把失败地址收进抑制名单，再落库。名单写失败不该让识别回滚 ——
     但要在返回里说清楚，否则"名单为什么没长"永远没人查得到。 */
  let harvested = null, harvestErr = null;
  if (isBounce) {
    try { harvested = await inboxHarvestBounces(who, msg); }
    catch (e) { harvestErr = String(e.message || e).slice(0, 200); console.error('[inbox] 抑制名单写入失败：', harvestErr); }
  }

  const runId = await logAgentRun({
    tenantId: who.tenantId, who, model: usage?.model || 'rules',
    tokensIn: usage?.tokensIn || 0, tokensOut: usage?.tokensOut || 0,
    toolCalls: ['inbox.classify', ...(isBounce ? ['inbox.bounce'] : ['inbox.link']), ...(model ? ['llm.chat'] : [])],
    context: { inbox_id: id, rules },
    output: { merged, by: merged.source, model_error: modelErr, suppressed: harvested?.count || 0 }
  });

  /* 退信直接落 ignored：它不是待办事，留在 status=new 里会一直占着
     「待处理」徽章和巡航的回看窗口，而它唯一的价值（失败地址）已经抽走了。 */
  await pool.query(
    `UPDATE petinos.inbox_messages SET classify=$3, classify_conf=$4, language=$5, risk_level=$6, risk_reasons=$7,
       opportunity=$8, quote_id=$9, order_id=$10,
       status=CASE WHEN $14::boolean THEN 'ignored' WHEN status='new' THEN 'analyzed' ELSE status END,
       agent_run_id=$11, updated_at=now(),
       raw = coalesce(raw,'{}'::jsonb) || jsonb_build_object('analysis', $12::jsonb, 'link', $13::jsonb, 'bounce', $15::jsonb)
     WHERE tenant_id=$1 AND id=$2`,
    [who.tenantId, id, merged.classify, merged.confidence, merged.language, merged.risk_level,
     JSON.stringify(merged.risk_reasons), merged.opportunity, quoteId, orderId, runId,
     JSON.stringify({ ...merged, model_error: modelErr }), JSON.stringify(linkInfo), isBounce,
     JSON.stringify(harvested ? { count: harvested.count, items: harvested.items, contacts: harvested.contacts, gpi: harvested.gpi, error: harvestErr } : { error: harvestErr })]
  );
  const fresh = await inboxRow(who.tenantId, id);
  return { message: inboxShape(fresh, true), analysis: merged, model_error: modelErr, run_id: runId,
           ...(isBounce ? { bounce: { suppressed: harvested?.count || 0, items: harvested?.items || [],
                                      contacts: harvested?.contacts || 0, gpi: harvested?.gpi || 0, error: harvestErr } } : {}) };
}

/** 草拟回复。落库为 draft，**不是**直接发。 */
/** 去掉"回复"类前缀。Re: / RE： / 回复： / 答复： 都算，可能叠了两层。 */
function stripReplyPrefix(s) {
  return String(s || '').replace(/^\s*(?:(?:re|aw|sv|回复|答复|回覆)\s*[:：]\s*)+/i, '').trim();
}

/** 回信主题：**只加前缀，不改客户写的主题**。
 *
 * 原来直接用模型给的 subject，实测两次跑出两种结果：
 * "回复：询价：猫爬架 500 件，FOB 宁波"（把客户写的「请报」两字吃掉了）。
 * 主题是证据的一部分 —— 客户原话被改写之后，人工对账说不清他到底问了什么；
 * 而且不少客户端除了 In-Reply-To 还会按主题归并，主题一变会话就分叉。
 * 所以这里不让模型决定：原文照抄，前缀统一 Re:（RFC 惯例，中文客户端也认）。 */
function replySubject(original, modelSubject) {
  const o = String(original || '').trim();
  if (!o) return String(modelSubject || '').trim().slice(0, 300) || 'Re:';
  return ('Re: ' + o).slice(0, 300);
}

async function inboxDraftReply(who, id, input = {}) {
  const msg = await inboxRow(who.tenantId, id);
  if (!msg) throw Object.assign(new Error('inbox message not found'), { status: 404 });
  if (msg.status === 'ignored') throw Object.assign(new Error('已忽略的邮件不草拟回复'), { status: 409 });
  /* 退信要给的是"清理地址"，不是回信。回给 mailer-daemon 只会再退一次。 */
  if (msg.classify === 'bounce') {
    throw Object.assign(new Error('这是投递失败报告，不写回复：失败地址已进抑制名单，请到名单里处理'), { status: 409 });
  }

  const ctx = await inboxContext(msg, who.tenantId);
  const lh = await tenantLetterhead(who.tenantId).catch(() => ({}));
  const sign = [lh.signatory, lh.seller].filter(Boolean).join('\n') || 'PetInOS';
  const rules = inboxRules(msg);

  const prompt = `你是 ${lh.seller || '出口商'} 的外贸业务员。给下面这封客户来信写回信。

硬要求：
1. **用客户来信的语言**写（来信语言判断：${rules.language}）；
2. 先正面回应客户最关心的那一件事，不要先客套；
3. 只能使用下面"已知事实"里的信息。价格、交期、单号、认证一律不许编；缺的写 [待确认]；
4. 不超过 160 词，一个明确的下一步动作；
5. 结尾署名：
${sign}
${input.note ? `
这次额外要注意：${String(input.note).slice(0, 500)}` : ''}

只输出 JSON：{"subject":"...","body":"..."}（body 里用 \\n 分行）

来信：
${JSON.stringify(ctx)}`;
  let parsed = null, usage = null, modelErr = null;
  try {
    const r = await llmChat([{ role: 'system', content: 'You are a rigorous foreign-trade sales assistant. Output JSON only. Never invent prices, lead times or certifications.' },
                             { role: 'user', content: prompt }], { temperature: 0.4, maxTokens: 900 });
    usage = r;
    parsed = pickJson(r.text);
    if (!parsed) modelErr = '模型输出不是 JSON，已按原文落库待人工整理';
  } catch (e) {
    modelErr = String(e.message || e).slice(0, 200);
  }

  /* 模型不可用时也要能落一封**可编辑的空稿**，而不是报错。
     人工照样能写、能确认、能发 —— 这条链路不依赖模型存在。 */
  const subject = replySubject(msg.subject, parsed?.subject);
  const body = String(parsed?.body || input.body_text || '').slice(0, 20000);
  const to = String(input.to_addrs || msg.from_addr || '').trim();
  if (!to.includes('@')) throw Object.assign(new Error('来件没有可回的发件地址'), { status: 409 });

  const draftId = 'draft-' + crypto.randomUUID();
  await pool.query(
    `INSERT INTO petinos.email_drafts (id, tenant_id, inbox_id, kind, ref_type, ref_id, to_addrs, cc_addrs, subject, body_text, language, model, tokens_in, tokens_out, status)
     VALUES ($1,$2,$3,'reply','inbox',$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft')`,
    [draftId, who.tenantId, id, to, String(input.cc_addrs || '').slice(0, 400), subject, body,
     rules.language, usage?.model || 'rules', usage?.tokensIn || 0, usage?.tokensOut || 0]
  );
  const runId = await logAgentRun({
    tenantId: who.tenantId, who, model: usage?.model || 'rules',
    tokensIn: usage?.tokensIn || 0, tokensOut: usage?.tokensOut || 0,
    toolCalls: ['draft.reply', ...(parsed ? ['llm.chat'] : [])],
    context: { inbox_id: id, draft_id: draftId }, output: { subject, chars: body.length, model_error: modelErr }
  });
  await pool.query(`UPDATE petinos.inbox_messages SET status='drafted', agent_run_id=coalesce($3,agent_run_id), updated_at=now() WHERE tenant_id=$1 AND id=$2`,
    [who.tenantId, id, runId]);
  const d = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2', [who.tenantId, draftId])).rows[0];
  return { draft: draftShape(d), model_error: modelErr, used_model: Boolean(parsed) };
}

/** 收件人里有没有被退信判过"永久不可达"的地址。
 *
 * 只拦永久性失败（5.x）：4.x 是对方的临时故障，拦下来等于"对方服务器今天
 * 忙，以后都别发了"。这个区分不写在代码里，名单就退化成一份黑名单。
 * q 传 client 时走事务连接，传 pool 时走普通连接。
 */
async function suppressionBlock(tenantId, toAddrs, q = pool) {
  const list = String(toAddrs || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes('@'));
  if (!list.length) return null;
  const rows = (await q.query(
    `SELECT email, reason, smtp_code, hits FROM petinos.email_suppressions
      WHERE tenant_id=$1 AND permanent AND email = ANY($2::text[])`, [tenantId, [...new Set(list)]])).rows;
  return rows.length ? rows : null;
}
function suppressionError(rows) {
  const detail = rows.map((r) => `${r.email}（${r.reason}${r.smtp_code ? ' ' + r.smtp_code : ''}，已退 ${r.hits} 次）`).join('；');
  return Object.assign(new Error(`收件人曾被退信，已进抑制名单，不能发送：${detail}。确认地址有效后，先从抑制名单移除再发`), { status: 409 });
}

/** 人工确认。这里同时是**唯一**能让草稿进入可发送状态的地方。 */
async function draftApprove(who, id, input = {}) {
  return tx(async (client) => {
    const d = (await client.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [who.tenantId, id])).rows[0];
    if (!d) throw Object.assign(new Error('draft not found'), { status: 404 });
    if (d.status === 'sent') throw Object.assign(new Error('这封已经发出去了，不能再确认'), { status: 409 });
    if (d.status === 'sending') throw Object.assign(new Error('正在发送中，不能重复确认'), { status: 409 });

    const edits = Array.isArray(d.edits) ? d.edits : [];
    const next = {};
    for (const f of ['subject', 'body_text', 'to_addrs', 'cc_addrs']) {
      if (input[f] === undefined) continue;
      const v = String(input[f]);
      if (v === String(d[f] || '')) continue;
      /* 每一次人工改动都留痕：客户收到的文字和模型写的文字之间必须有对账依据，
         否则出了争议只能看最终稿，看不出"是谁改的、改掉了哪句"。 */
      edits.push({ at: new Date().toISOString(), by: who.email || who.name || '', field: f, before: String(d[f] || '').slice(0, 2000), after: v.slice(0, 2000) });
      next[f] = v;
    }
    const to = next.to_addrs ?? d.to_addrs;
    if (!String(to).includes('@')) throw Object.assign(new Error('收件人地址不合法'), { status: 400 });
    /* 确认这一步就拦：让人在"点批准"的时候看到地址被退过，
       而不是等到点发送才 409 —— 那时候他已经把稿子改完了。 */
    const blocked = await suppressionBlock(who.tenantId, to, client);
    if (blocked) throw suppressionError(blocked);

    const r = await client.query(
      `UPDATE petinos.email_drafts SET subject=coalesce($3,subject), body_text=coalesce($4,body_text),
         to_addrs=coalesce($5,to_addrs), cc_addrs=coalesce($6,cc_addrs), edits=$7::jsonb,
         status='approved', approved_by=$8, approved_at=now(), error='', updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [who.tenantId, id, next.subject ?? null, next.body_text ?? null, next.to_addrs ?? null, next.cc_addrs ?? null,
       JSON.stringify(edits), who.email || who.name || 'unknown']
    );
    if (d.inbox_id) {
      await client.query(`UPDATE petinos.inbox_messages SET status='awaiting_approval', updated_at=now() WHERE tenant_id=$1 AND id=$2`, [who.tenantId, d.inbox_id]);
    }
    await recordEvent(client, 'inbox.draft_approved', { entity_type: 'email_draft', entity_id: id, edits: edits.length }, who.name, who.tenantId);
    return { draft: draftShape(r.rows[0]) };
  });
}

/** 推送。**只接受已确认的草稿** —— 未确认一律 409，不给"顺手发一下"的口子。 */
async function draftSend(who, id) {
  const d = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2', [who.tenantId, id])).rows[0];
  if (!d) throw Object.assign(new Error('draft not found'), { status: 404 });
  if (d.status === 'sent') throw Object.assign(new Error('这封已经发出去了'), { status: 409 });
  if (d.status === 'sending') throw Object.assign(new Error('正在发送中'), { status: 409 });
  if (d.status !== 'approved' || !d.approved_by || !d.approved_at) {
    throw Object.assign(new Error('必须先人工确认（approved_by / approved_at）才能发送'), { status: 409 });
  }
  /* 发送前最后一道：确认可能是在名单更新之前做的（两件事之间有间隔），
     所以这里必须再查一次，而不是信任 approve 时的结论。 */
  const blockedNow = await suppressionBlock(who.tenantId, d.to_addrs);
  if (blockedNow) throw suppressionError(blockedNow);

  /* 会话头：让回信挂回客户原来那一串。
     Message-ID 由我们自己生成，这样发出去之后库里存的就是真实的 id，
     下一次客户回信带的 In-Reply-To 能对上。 */
  const outId = `<${id}@example.com>`;
  let headers = { 'Message-ID': outId };
  if (d.inbox_id) {
    const src = (await pool.query('SELECT message_id, thread_key FROM petinos.inbox_messages WHERE tenant_id=$1 AND id=$2', [who.tenantId, d.inbox_id])).rows[0];
    if (src?.message_id) {
      headers['In-Reply-To'] = `<${src.message_id}>`;
      const chain = [src.thread_key, src.message_id].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      headers.References = chain.map((v) => `<${v}>`).join(' ');
    }
  }

  await pool.query(`UPDATE petinos.email_drafts SET status='sending', updated_at=now() WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id]);
  try {
    const sent = await sendSmtpEmail(d.subject, d.body_text, d.to_addrs, null, who.tenantId, headers);
    await tx(async (client) => {
      await client.query(
        `UPDATE petinos.email_drafts SET status='sent', sent_at=now(), out_message_id=$3, error='', updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [who.tenantId, id, outId]);
      if (d.inbox_id) {
        await client.query(`UPDATE petinos.inbox_messages SET status='replied', updated_at=now() WHERE tenant_id=$1 AND id=$2`, [who.tenantId, d.inbox_id]);
      }
      await recordEvent(client, 'inbox.draft_sent', { entity_type: 'email_draft', entity_id: id, to: d.to_addrs, out_message_id: outId }, who.name, who.tenantId);
    });
    /* 发送也记一笔 agent_runs：这样"识别 → 草拟 → 发送"三段在同一个表里，
       用户问"这封信是谁在哪一步用哪个模型弄出来的"能一次查完。 */
    await logAgentRun({ tenantId: who.tenantId, who, model: 'rules', toolCalls: ['mail.send'],
                        context: { draft_id: id, inbox_id: d.inbox_id || null },
                        output: { out_message_id: outId, to: d.to_addrs } });
    return { ok: true, out_message_id: outId, detail: sent.detail, recipients: sent.recipients };
  } catch (e) {
    /* 失败要留原因（表约束要求 failed 必须有 error），并把状态退回 approved，
       修好口令/网络之后可以直接重发，不用重新确认一遍内容。 */
    await pool.query(`UPDATE petinos.email_drafts SET status='failed', error=$3, updated_at=now() WHERE tenant_id=$1 AND id=$2`,
      [who.tenantId, id, String(e.message || e).slice(0, 500)]);
    throw e;
  }
}

/* ── 订单跟进巡检 ──────────────────────────────────────────────────────
 * 这一步是"智能体自己会看"和"人要它才看"的分界线：
 * 不去点、不去问，它也能列出今天该动手的几件事，并说清凭什么。
 *
 * 四类信号，全部来自租户自己的数据，不读 GPI：
 *   1. 来件躺在待处理状态超过 4 小时（含高风险未回）
 *   2. 报价已发 7 天没回应
 *   3. 付款到期/逾期未收
 *   4. 生产交期已到仍未出货
 * 每条都带 reason（为什么排在这）与 suggested（建议动作），不给无解释的分数。 */
async function followupQueue(who) {
  const items = [];

  const inboxRows = (await pool.query(
    `SELECT id, subject, from_addr, from_name, classify, risk_level, opportunity, status, received_at, created_at
       FROM petinos.inbox_messages
      WHERE tenant_id=$1 AND status IN ('new','analyzed','drafted','awaiting_approval')
        AND coalesce(received_at, created_at) < now() - interval '4 hours'
      ORDER BY (risk_level='high') DESC, coalesce(received_at, created_at) ASC LIMIT 30`, [who.tenantId])).rows;
  for (const r of inboxRows) {
    const urgent = r.risk_level === 'high';
    items.push({
      kind: 'inbox', ref_id: r.id, title: r.subject || '(无主题)', party: r.from_name || r.from_addr,
      at: r.received_at || r.created_at, urgency: urgent ? 'high' : (r.classify === 'inquiry' ? 'medium' : 'low'),
      reason: urgent ? `高风险来件（${(r.risk_level || '')}）超 4 小时未回` : `来件超 4 小时未处理（状态 ${r.status}）`,
      suggested: r.status === 'drafted' || r.status === 'awaiting_approval' ? '确认并发送已拟好的回信' : '生成回信草稿',
      classify: r.classify, opportunity: r.opportunity
    });
  }

  const quoteRows = (await pool.query(
    `SELECT q.id, q.total, q.currency, q.valid_until, q.created_at, c.name AS company
       FROM petin_core.quotes q LEFT JOIN petin_core.companies c ON c.id=q.company_id
      WHERE q.tenant_id=$1 AND q.status IN ('sent','feedback') AND q.created_at < now() - interval '7 days'
      ORDER BY q.created_at ASC LIMIT 20`, [who.tenantId])).rows;
  for (const q of quoteRows) {
    const days = Math.floor((Date.now() - new Date(q.created_at).getTime()) / 86400000);
    items.push({
      kind: 'quote', ref_id: q.id, title: `报价 ${q.id} 已发 ${days} 天未回应`,
      party: q.company || '', at: q.created_at, urgency: days >= 14 ? 'high' : 'medium',
      amount: Number(q.total), currency: String(q.currency || '').trim(),
      reason: `报价发出 ${days} 天，客户既没接受也没拒绝`,
      suggested: '发一封 3 句话的跟进：问卡在哪、要不要改配置、给一个明确的有效期'
    });
  }

  const payRows = (await pool.query(
    `SELECT p.id, p.order_id, p.label, p.amount, p.currency, p.due_date, p.status
       FROM petinos.payment_schedule p
      WHERE p.tenant_id=$1 AND p.status IN ('pending','partial') AND p.due_date IS NOT NULL AND p.due_date <= current_date + 3
      ORDER BY p.due_date ASC LIMIT 20`, [who.tenantId])).rows;
  for (const p of payRows) {
    const late = Math.floor((Date.now() - new Date(p.due_date).getTime()) / 86400000);
    items.push({
      kind: 'payment', ref_id: String(p.id), title: `${p.order_id} · ${p.label || '付款'} ${p.currency} ${Number(p.amount).toFixed(2)}`,
      party: p.order_id, at: p.due_date, urgency: late > 0 ? 'high' : 'medium',
      amount: Number(p.amount), currency: String(p.currency || '').trim(),
      reason: late > 0 ? `已逾期 ${late} 天未收` : `3 天内到期（${p.due_date}）`,
      suggested: late > 0 ? '发催款函，附对账单与账户信息' : '提前 2 天提醒客户安排付款'
    });
  }

  const prodRows = (await pool.query(
    `SELECT id, order_id, quote_id, commit_date, production_status, supplier_id
       FROM petinos.production_orders
      WHERE tenant_id=$1 AND commit_date IS NOT NULL AND commit_date < current_date
        AND production_status NOT IN ('shipped','done','closed')
      ORDER BY commit_date ASC LIMIT 20`, [who.tenantId])).rows;
  for (const p of prodRows) {
    const late = Math.floor((Date.now() - new Date(p.commit_date).getTime()) / 86400000);
    items.push({
      kind: 'production', ref_id: String(p.id), title: `生产单 ${p.order_id || p.quote_id} 交期 ${p.commit_date} 已过 ${late} 天`,
      party: p.supplier_id || '', at: p.commit_date, urgency: 'high',
      reason: `工厂承诺交期已过 ${late} 天，状态仍是 ${p.production_status}`,
      suggested: '先向工厂要新的完工日，再决定是否主动告知客户延后'
    });
  }

  const rank = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => (rank[a.urgency] - rank[b.urgency]) || String(a.at).localeCompare(String(b.at)));
  return { items, counts: { total: items.length,
    high: items.filter((i) => i.urgency === 'high').length,
    by_kind: items.reduce((m, i) => { m[i.kind] = (m[i.kind] || 0) + 1; return m; }, {}) } };
}

/** 给巡检出来的一条建议生成跟进草稿（同样要人工确认才发）。 */
async function followupDraft(who, input = {}) {
  const kind = String(input.kind || '');
  const refId = String(input.ref_id || '');
  if (!['inbox', 'quote', 'payment', 'production'].includes(kind) || !refId) {
    throw Object.assign(new Error('kind 必须是 inbox|quote|payment|production，且要给 ref_id'), { status: 400 });
  }
  const lh = await tenantLetterhead(who.tenantId).catch(() => ({}));
  const sign = [lh.signatory, lh.seller].filter(Boolean).join('\n') || 'PetInOS';
  let to = String(input.to_addrs || '').trim();
  let subject = String(input.subject || '').trim();
  let facts = {};

  if (kind === 'inbox') {
    /* 已有来件的跟进就是"回信"，直接走 inboxDraftReply，避免两套逻辑分叉。 */
    return inboxDraftReply(who, refId, input);
  }
  if (kind === 'quote') {
    const q = (await pool.query(
      `SELECT q.id,q.total,q.currency,q.incoterm,q.valid_until,q.created_at,c.name AS company
         FROM petin_core.quotes q LEFT JOIN petin_core.companies c ON c.id=q.company_id
        WHERE q.tenant_id=$1 AND q.id=$2`, [who.tenantId, refId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    facts = { quote: q };
    if (!subject) subject = `Follow-up on quotation ${q.id}`;
    if (!to) {
      const c = (await pool.query(`SELECT email FROM petinos.account_contacts WHERE tenant_id=$1 AND account_id=(SELECT company_id FROM petin_core.quotes WHERE id=$2) AND email<>'' ORDER BY is_primary DESC LIMIT 1`, [who.tenantId, refId]).catch(() => ({ rows: [] }))).rows[0];
      to = c?.email || '';
    }
  }
  if (kind === 'payment' || kind === 'production') {
    const p = kind === 'payment'
      ? (await pool.query('SELECT * FROM petinos.payment_schedule WHERE tenant_id=$1 AND id=$2', [who.tenantId, refId])).rows[0]
      : (await pool.query('SELECT * FROM petinos.production_orders WHERE tenant_id=$1 AND id=$2', [who.tenantId, refId])).rows[0];
    if (!p) throw Object.assign(new Error(`${kind} not found`), { status: 404 });
    facts = { [kind]: p };
    if (!subject) subject = kind === 'payment' ? `Payment reminder ${p.order_id || refId}` : `Schedule update ${p.order_id || p.quote_id}`;
    if (!to && p.order_id) {
      const c = (await pool.query(
        `SELECT ac.email FROM petinos.account_contacts ac
          WHERE ac.tenant_id=$1 AND ac.email<>'' AND ac.account_id IN (
            SELECT company_id FROM petin_core.quotes WHERE tenant_id=$1 AND id IN (
              SELECT quote_id FROM petin_core.orders WHERE tenant_id=$1 AND id=$2))
          ORDER BY ac.is_primary DESC LIMIT 1`, [who.tenantId, p.order_id]).catch(() => ({ rows: [] }))).rows[0];
      to = c?.email || '';
    }
  }
  /* 收件人找不到就明确拒绝：编一个地址发出去比不发严重得多。 */
  if (!String(to).includes('@')) {
    throw Object.assign(new Error('找不到收件人邮箱（客户联系人或来件地址都为空），请手动指定 to_addrs'), { status: 409 });
  }

  const prompt = `你是 ${lh.seller || '出口商'} 的 ${kind === 'payment' ? '财务跟单' : kind === 'production' ? '生产跟单' : '外贸业务员'}。
写一封简短的英文跟进邮件（客户是国际买家，必要时可用客户语言）。

要求：
1. 第一句就说清这封信要对方做什么；
2. 只用"已知事实"里的数字，不许编；缺的写 [待确认]；
3. 不超过 120 词；语气专业、不指责；
4. 署名：${sign}

只输出 JSON：{"subject":"...","body":"..."}

已知事实：${JSON.stringify(facts)}`;
  let parsed = null, usage = null, modelErr = null;
  try {
    const r = await llmChat([{ role: 'user', content: prompt }], { temperature: 0.3, maxTokens: 700 });
    usage = r; parsed = pickJson(r.text);
    if (!parsed) modelErr = '模型输出不是 JSON';
  } catch (e) { modelErr = String(e.message || e).slice(0, 200); }

  const draftId = 'draft-' + crypto.randomUUID();
  await pool.query(
    `INSERT INTO petinos.email_drafts (id,tenant_id,inbox_id,kind,ref_type,ref_id,to_addrs,subject,body_text,language,model,tokens_in,tokens_out,status)
     VALUES ($1,$2,NULL,$3,$3,$4,$5,$6,$7,'en',$8,$9,$10,'draft')`,
    [draftId, who.tenantId, kind === 'quote' ? 'follow_up' : 'reminder', refId, to,
     String(parsed?.subject || subject).slice(0, 300), String(parsed?.body || input.body_text || '').slice(0, 20000),
     usage?.model || 'rules', usage?.tokensIn || 0, usage?.tokensOut || 0]
  );
  const runId = await logAgentRun({ tenantId: who.tenantId, who, model: usage?.model || 'rules',
    tokensIn: usage?.tokensIn || 0, tokensOut: usage?.tokensOut || 0,
    toolCalls: ['followup.scan', 'draft.followup', ...(parsed ? ['llm.chat'] : [])],
    context: { kind, ref_id: refId }, output: { model_error: modelErr } });
  const d = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2', [who.tenantId, draftId])).rows[0];
  return { draft: draftShape(d), model_error: modelErr, run_id: runId };
}

/* ══ 自动化任务 ═════════════════════════════════════════════════════════
 * 用户要的是：每天自动从企业库里挑 10 家，写针对性的开发信，并推荐产品。
 *
 * 三个设计约束（都写在表约束或这里，不靠"记得别那么做"）：
 *   1. 一天一次：automation_runs 上的 (tenant, job, day) 部分唯一索引。
 *      手动点「立即运行」也走同一条路 —— 否则连点两下就是两批。
 *   2. 一家企业只开发一次：prospect_targets 的 (tenant, gpi_id) 唯一。
 *      没有这条，第二天的"初次接触"会发给昨天已经联系过的连锁店。
 *   3. 开发信**只生成草稿**，必须人工确认才发（沿用 078 的 sent_requires_approval）。
 *      冷邮件发错一次，域名信誉就没了，这个风险不该由定时器承担。
 */
const AUTOMATION_KINDS = new Set(['daily_prospecting', 'followup_scan', 'agent_goal']);

function automationJobShape(r) {
  return {
    id: r.id, kind: r.kind, name: r.name, enabled: r.enabled,
    run_at: String(r.run_at || '').slice(0, 5), params: r.params || {},
    last_run_at: r.last_run_at, last_status: r.last_status, last_error: r.last_error,
    created_at: r.created_at, updated_at: r.updated_at
  };
}

async function listAutomationJobs(who) {
  const rows = (await pool.query(
    `SELECT j.*, (SELECT count(*)::int FROM petinos.automation_runs r WHERE r.tenant_id=j.tenant_id AND r.job_id=j.id) AS runs,
            (SELECT count(*)::int FROM petinos.prospect_targets p WHERE p.tenant_id=j.tenant_id AND p.job_id=j.id) AS targets,
            (SELECT max(r.started_at) FROM petinos.automation_runs r WHERE r.tenant_id=j.tenant_id AND r.job_id=j.id) AS last_run
       FROM petinos.automation_jobs j WHERE j.tenant_id=$1 ORDER BY j.created_at DESC`, [who.tenantId])).rows;
  return rows.map((r) => ({ ...automationJobShape(r), runs: r.runs, targets: r.targets, last_run: r.last_run }));
}

/** 参数白名单。params 是 jsonb，前端能塞任何东西进来，
 *  这里只留执行器真正读的键 —— 多余键忽略而不是透传，避免以后某个键被误用。 */
function automationParams(kind, raw = {}) {
  if (kind === 'daily_prospecting') {
    const int = (v, d, lo, hi) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), lo), hi) : d;
    };
    const arr = (v, max) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, max) : []);
    return {
      count: int(raw.count, 10, 1, 50),
      countries: arr(raw.countries, 20).map((s) => s.toUpperCase()),
      businessTypes: arr(raw.businessTypes, 10),
      categories: arr(raw.categories, 10),
      minTrust: int(raw.minTrust, 50, 0, 100),
      productSkus: arr(raw.productSkus, 10)
    };
  }
  if (kind === 'agent_goal') {
    /* 白名单只留三个键。goal 是唯一必填 —— 定时任务最怕的就是"到点跑了，
       但没说要做什么"，那会变成每天烧一次 token 什么也不产出。 */
    const goal = String(raw.goal || '').trim().slice(0, 1000);
    if (!goal) throw Object.assign(new Error('智能体任务必须写清楚要它做什么（goal）'), { status: 400 });
    /* 可选：绑定名册里的一个 Agent 角色（如 content 内容营销官）；空 = 通用执行助理。 */
    const agent = String(raw.agent || '').trim();
    if (agent && !getAgent(agent)) throw Object.assign(new Error(`agent 角色不存在：${agent}`), { status: 400 });
    const int = (v, d, lo, hi) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), lo), hi) : d;
    };
    return {
      goal,
      agent: agent || null,
      max_steps: int(raw.max_steps, 6, 1, 12),
      /* 定时任务的预算比手动低：没人盯着的时候，跑飞了也没人按停。 */
      token_budget: int(raw.token_budget, 40000, 5000, 200000)
    };
  }
  return {};
}

async function createAutomationJob(input, who) {
  const kind = String(input.kind || 'daily_prospecting');
  if (!AUTOMATION_KINDS.has(kind)) throw Object.assign(new Error('unknown automation kind'), { status: 400 });
  const name = String(input.name || '').trim().slice(0, 120);
  if (!name) throw Object.assign(new Error('任务名称不能为空'), { status: 400 });
  const at = String(input.run_at || '09:00').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw Object.assign(new Error('run_at 必须是 HH:MM'), { status: 400 });
  const id = 'job-' + crypto.randomUUID();
  const r = await pool.query(
    `INSERT INTO petinos.automation_jobs (id, tenant_id, kind, name, enabled, run_at, params, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [id, who.tenantId, kind, name, input.enabled !== false, at, JSON.stringify(automationParams(kind, input.params || {})), who.email || who.name || '']
  );
  await recordEvent(pool, 'automation.job_created', { entity_type: 'automation_job', entity_id: id, kind }, who.name, who.tenantId);
  return automationJobShape(r.rows[0]);
}

async function updateAutomationJob(id, input, who) {
  const cur = (await pool.query('SELECT * FROM petinos.automation_jobs WHERE tenant_id=$1 AND id=$2', [who.tenantId, id])).rows[0];
  if (!cur) throw Object.assign(new Error('job not found'), { status: 404 });
  const at = input.run_at === undefined ? null : String(input.run_at).trim();
  if (at !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw Object.assign(new Error('run_at 必须是 HH:MM'), { status: 400 });
  const params = input.params === undefined ? null : JSON.stringify(automationParams(cur.kind, input.params));
  const r = await pool.query(
    `UPDATE petinos.automation_jobs
        SET name=coalesce($3,name), enabled=coalesce($4,enabled), run_at=coalesce($5,run_at),
            params=coalesce($6::jsonb,params), updated_at=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [who.tenantId, id, input.name === undefined ? null : String(input.name).trim().slice(0, 120),
     input.enabled === undefined ? null : Boolean(input.enabled), at, params]
  );
  return automationJobShape(r.rows[0]);
}

async function listAutomationRuns(who, jobId) {
  const args = [who.tenantId];
  let where = 'r.tenant_id=$1';
  if (jobId) { args.push(jobId); where += ' AND r.job_id=$2'; }
  const rows = (await pool.query(
    `SELECT r.*, j.name AS job_name, j.kind AS job_kind
       FROM petinos.automation_runs r JOIN petinos.automation_jobs j ON j.id = r.job_id
      WHERE ${where}
      ORDER BY r.started_at DESC LIMIT 50`, args)).rows;
  return rows.map((r) => ({
    id: r.id, job_id: r.job_id, job_name: r.job_name, job_kind: r.job_kind, day: r.day,
    status: r.status, trigger: r.trigger, started_at: r.started_at, finished_at: r.finished_at,
    summary: r.summary || {}, error: r.error
  }));
}

/** 企业库的数据质量闸门。返回 '' = 可用，否则返回拦截原因（写进运行摘要）。
 *
 * 为什么开发信必须先过这道闸：
 *   实测第一条被挑中的是 `Zooplus Zooplus 所有欧洲 导者 大量目录、`，
 *   邮箱却是 `sales@example.com` —— 名字是抓取串行、邮箱属于波兰另一家店。
 *   这类行发出去就是硬退信，退信率一高，发信域名直接进黑名单。
 *   企业库有 9.8 万家，其中抓取污染是真的存在，不能假设干净。
 *
 * 两条判据，都刻意保守（宁可少挑几家，不可发错）：
 *   1. 名字本身不像公司名：非中文国家出现汉字、首词重复、逗号串、悬空标点；
 *   2. 邮箱域名与本名对不上：域名主干既不在名字里、名字里也没有它的影子。
 *      同品牌多域名（futterhaus.de / futterhaus.com）能过；换了品牌的过不了。
 */
const PROSPECT_CJK = /[\u4e00-\u9fff]/;

/* 明显不是采购口的邮箱前缀。同一个清单在 pickProspects 的 SQL 里也有一份
 * （那边用于「换下一个联系人」），两边必须一致 —— 只改一边会出现
 * 「SQL 换了个联系人，闸门又把这家拦掉」的对不上。 */
const PROSPECT_BAD_LOCAL = /^(property|properties|facilities|jobs?|careers?|hr|recruit\w*|press|media|pr|privacy|legal|billing|invoices?|accounts?|payroll|finance|financial|treasury|webmaster|postmaster|abuse|support|helpdesk|customerservice|customer|cs|css|service|noreply|no-reply|donotreply|root|reception|unsubscribe|amazon|ebay|alibaba|aliexpress|taobao|store|shop|web|mail)$/;

function prospectDataIssue(row) {
  const name = String(row.name || '').trim();
  const cc = String(row.country_code || '').toUpperCase();
  const cnMarket = ['CN', 'TW', 'HK', 'MO'].includes(cc);
  if (name.length < 2) return 'name-too-short';
  if (name.length > 90) return 'name-too-long';
  if (PROSPECT_CJK.test(name) && !cnMarket) return 'name-has-cjk';
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words[0].toLowerCase() === words[1].toLowerCase()) return 'name-duplicated-word';
  if (/[、，,]/.test(name) && name.split(/[、，,]/).length > 2) return 'name-comma-list';
  if (/[、，,;；]$/.test(name)) return 'name-dangling-punct';
  const nonLatin = (name.match(/[^\x00-\x7f]/g) || []).length;
  if (!cnMarket && nonLatin > name.length * 0.4) return 'name-mostly-non-latin';

  const email = String(row.email || '').toLowerCase();
  const dom = email.split('@')[1] || '';
  if (!dom) return 'email-domain-missing';

  /* 邮箱本地部分（@ 之前）的两道闸。
   *
   * 生产第一次跑每日开发信时抓到的真实样本：
   *   property@example.com（物业）、2003090039@example.com（工号）、
   *   amazon@example.com（平台店铺号）。
   * 这些地址要么没人读，要么读的人不做采购。冷邮件发过去最可能的结局是被标垃圾，
   * 而发件域名的信誉一旦被打下去，后面发对的信也进不了收件箱。
   *
   * SQL 那边已经在取联系人时就优先排除了同类前缀（见 pickProspects 的 LATERAL），
   * 这里是第二道：万一某家公司的联系人只剩这种地址，宁可这一家不开发。 */
  const local = email.split('@')[0] || '';
  if (/^\d{5,}$/.test(local)) return 'email-local-numeric';
  if (PROSPECT_BAD_LOCAL.test(local)) return 'email-non-buyer-role';

  const parts = dom.split('.');
  const root = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!slug) return '';                                // 纯符号名字已在上面的长度判据里被挡
  if (dom.includes(slug) || slug.includes(root)) return '';
  /* 品牌缩写/多词名：任一词与域名主干共享 ≥4 字符前缀（"Futterhaus Elmshorn" vs futterhaus.de） */
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (tokens.some((w) => root.includes(w.slice(0, 4)) || w.includes(root.slice(0, 4)))) return '';
  return 'email-domain-mismatch';
}

/* 重放退信标记到共享企业库。
 *
 * 为什么需要"重放"：`app/import/import_master.py` 导入企业总表时会
 * **TRUNCATE gpi_contacts**（重建公司+联系人）。打过 email_status='bounced'
 * 的联系人会被一起清掉，标记随之消失 —— 而抑制名单还在。
 * 所以事实源只能是 email_suppressions，gpi_contacts 上的列是它的**投影**，
 * 被清掉就再投影一次。
 *
 * 节流 60s：选客每天一次，但可能被手动触发多次，每次全表 UPDATE 没必要。
 * 只补 email_status='ok' 的行，已标过的不重复写。
 * 必须在租户作用域内调用（pool.query 在作用域外会挂住）。
 */
let lastBounceReapply = 0;
async function reapplyBounceFlags(force = false) {
  const now = Date.now();
  if (!force && lastBounceReapply && now - lastBounceReapply < 60 * 1000) return 0;
  lastBounceReapply = now;
  try {
    const r = await pool.query(
      `UPDATE petinos.gpi_contacts c
          SET email_status='bounced', bounced_at=coalesce(s.last_seen, now()), bounce_reason=s.reason
         FROM petinos.email_suppressions s
        WHERE lower(c.email) = s.email AND s.permanent
          AND coalesce(c.email_status,'ok') = 'ok'`);
    if (r.rowCount) console.log(`[inbox] 退信标记重放：${r.rowCount} 个共享库联系人恢复 bounced 状态`);
    return r.rowCount || 0;
  } catch (e) {
    console.warn('[inbox] 退信标记重放失败', String(e.message || e).slice(0, 140));
    return 0;
  }
}

/* 挑企业：SQL 只负责"硬条件筛选 + 取一个可用的邮箱"，打分与解释在 JS 里做。
 *
 * 为什么邮箱要单独挑一个：一家公司常有 3~6 个联系人（info@ / 老板 / 采购）。
 * 开发信发给 info@ 的回复率明显低于发给有职位的人，所以排序是
 * 「有职位的优先 → 非 info/sales 通用地址优先 → 其余」。
 *
 * 为什么排除 accounts.domain：已经是我们客户的连锁店，不该收到"初次接触"。
 */
async function pickProspects(who, job, limit) {
  /* 选客前先把退信标记投影回企业库：导入会 TRUNCATE gpi_contacts，
     标记被清掉之后如果不重放，同一个死地址下一轮又会被选中。 */
  await reapplyBounceFlags();
  const p = job.params || {};
  const countries = (p.countries || []).length ? p.countries : null;
  const types = (p.businessTypes || []).length ? p.businessTypes : null;
  const minTrust = Number.isFinite(Number(p.minTrust)) ? Number(p.minTrust) : 50;
  const rows = (await pool.query(
    `SELECT i.id, i.name, i.country, i.country_code, i.city, i.business_type, i.categories,
            i.employees, i.annual_revenue, i.verified, i.trust_score,
            c.email, c.contact_name, c.contact_title
       FROM petinos.gpi_index i
       JOIN LATERAL (
         SELECT x.email, x.contact_name, x.contact_title
           FROM petinos.gpi_contacts x
          WHERE x.company_id = i.id AND coalesce(x.email,'') <> ''
            /* 直接把"不读信/不做采购"的地址排除在候选之外，而不是靠 ORDER BY 排后面：
               排后面仍然可能被选中（一家公司只有这一个地址时），
               而选中它等于替这家公司决定了"不值得开发"。 */
            AND lower(split_part(x.email,'@',1)) !~ '^(property|properties|facilities|jobs?|careers?|hr|recruit[a-z]*|press|media|pr|privacy|legal|billing|invoices?|accounts?|payroll|finance|financial|treasury|webmaster|postmaster|abuse|support|helpdesk|customerservice|customer|cs|css|service|noreply|no-reply|donotreply|root|reception|unsubscribe|amazon|ebay|alibaba|aliexpress|taobao|store|shop|web|mail)$'
            AND lower(split_part(x.email,'@',1)) !~ '^[0-9]{5,}$'
            /* 退过信（永久失败）的联系人不再参与选客。
               放在取联系人的这一步，而不是靠发送闸门拦：闸门拦下来的时候，
               草稿已经写好在「待确认」里了，业务员看到的是"这封发不出去"，
               还得自己排查到上个月的退信。 */
            AND coalesce(x.email_status,'ok') = 'ok'
          ORDER BY (CASE WHEN coalesce(x.contact_title,'') <> '' THEN 0 ELSE 1 END),
                   (CASE WHEN x.email ~* '^(info|sales|contact|hello|admin)@' THEN 1 ELSE 0 END),
                   x.id
          LIMIT 1
       ) c ON true
      WHERE i.is_deleted = false
        AND i.trust_score >= $2
        AND ($3::text[] IS NULL OR i.country_code = ANY($3))
        AND ($4::text[] IS NULL OR i.business_type = ANY($4))
        AND NOT EXISTS (SELECT 1 FROM petinos.prospect_targets t WHERE t.tenant_id=$1 AND t.gpi_id = i.id)
        AND NOT EXISTS (SELECT 1 FROM petinos.accounts a
                         WHERE a.tenant_id=$1 AND coalesce(a.domain,'') <> ''
                           AND lower(a.domain) = lower(split_part(c.email,'@',2)))
      ORDER BY i.verified DESC, i.trust_score DESC, i.id
      LIMIT $5`,
    [who.tenantId, minTrust, countries, types, Math.max(limit * 12, 120)])).rows;

  /* 先过质量闸门再打分：脏行既不该进前十，也不该占掉"挑 10 家"的名额。
     被拦的原因按类计数回传，界面上能回答"为什么今天只挑出 6 家"。 */
  const blocked = {};
  const clean = [];
  for (const r of rows) {
    const why = prospectDataIssue(r);
    if (why) { blocked[why] = (blocked[why] || 0) + 1; continue; }
    clean.push(r);
  }

  const products = await loadOutreachProducts(who);
  const scored = clean.map((r) => scoreProspect(r, products, p));
  /* 分数相同按 trust_score 排，再相同按 id —— 排序必须完全确定，
     否则同一天两次运行（手动 + 定时）挑出的名单会不一样，没法对账。 */
  scored.sort((a, b) => (b.score - a.score) || (b.trust_score - a.trust_score) || a.gpi_id.localeCompare(b.gpi_id));
  return { items: scored.slice(0, limit), blocked, scanned: rows.length };
}

async function loadOutreachProducts(who) {
  const rows = (await pool.query(
    `SELECT sku, name, category, materials, unit, moq, lead_time_days, unit_cost, currency, image_url, tier_prices
       FROM petinos.products WHERE tenant_id=$1 AND status <> 'archived'
      ORDER BY moq ASC NULLS LAST, sku LIMIT 200`, [who.tenantId])).rows;
  return rows;
}

/** 打分 + 解释。每个加分项都必须能落成一句人话，否则界面上就是一个没有理由的分数。 */
function scoreProspect(row, products, params) {
  const reasons = [];
  let score = Number(row.trust_score || 0) * 0.6;          // 底分：企业库自己的可信度
  if (row.verified) { score += 10; reasons.push('企业库已验证'); }
  if (row.contact_title) { score += 8; reasons.push(`有具名联系人（${row.contact_title}）`); }
  /* 员工数在库里是脏文本（"1,600名" / "0人" / "33000"），
     直接拼出来就是「员工 0人 人」。解析成数字再拼，0 就当没这项数据。 */
  const empN = Number(String(row.employees || '').replace(/[^0-9]/g, '')) || 0;
  if (empN > 0) { score += 4; reasons.push(`员工 ${empN.toLocaleString('en-US')} 人`); }
  if (row.annual_revenue) { score += 4; reasons.push('有年营收数据'); }

  const cats = String(row.categories || '').toLowerCase();
  const picked = pickProductsFor(row, products, params);
  if (picked.matched.length) {
    score += 12;
    reasons.push(`品类匹配：${picked.matched.slice(0, 3).join('、')}`);
  } else if (picked.skus.length) {
    reasons.push('品类未直接匹配，按主推 SKU 开发');
  }
  if (/retail|wholesal|distribut|连锁|批发/i.test(String(row.business_type || '') + cats)) {
    score += 4;
    reasons.push(`业态：${row.business_type || 'retail/wholesale'}`);
  }

  /* 宠物相关度与体量。
   *
   * 生产第一批 10 家跑出来的是 Walmart / Tesco / Carrefour / 永辉 —— 全是
   * 几十万人的综合零售，理由是"员工 330000 人"。这类公司不会回一封冷邮件，
   * 却把 10 个名额占掉一半，真正该联系的宠物专营渠道反而进不来。
   *
   * 员工数原本是**加分项**（"信息更全"就加分），和"值得开发"是两码事。
   * 这里拆开：宠物相关加、超大且非宠物专营减，并把这件事写成理由。 */
  const petish = /pet|dog|cat|aquar|animal|veterinar|kitten|puppy|reptile|fish|鸟|犬|猫/i.test(cats + ' ' + String(row.business_type || ''));
  if (petish) { score += 8; reasons.push('品类与宠物相关'); }
  if (empN >= 20000 && !petish) {
    score -= 12;
    reasons.push(`体量过大（${empN.toLocaleString('en-US')} 人）且非宠物专营`);
  }
  return {
    gpi_id: row.id, company_name: row.name, country: row.country || '', country_code: row.country_code || '',
    city: row.city || '', email: row.email || '', contact_name: row.contact_name || '',
    contact_title: row.contact_title || '', business_type: row.business_type || '',
    trust_score: Number(row.trust_score || 0), verified: Boolean(row.verified),
    score: Math.round(Math.min(100, score) * 100) / 100,
    reasons: reasons.slice(0, 6),
    product_skus: picked.skus,
    product_matched: picked.matched
  };
}

/** 按品类关键词给这家公司配 2–3 个 SKU。
 *
 *  匹配不上就回落到主推（按 MOQ 从低到高取前 3），但理由里要写清"未直接匹配" ——
 *  悄悄把不相关的商品塞进开发信，比不推荐更糟：客户第一眼就知道这是群发。
 */
function pickProductsFor(row, products, params) {
  const forced = (params?.productSkus || []).filter(Boolean);
  const pool0 = forced.length ? products.filter((p) => forced.includes(p.sku)) : products;
  const hay = `${row.categories || ''} ${row.business_type || ''} ${row.name || ''}`.toLowerCase();
  const matched = [];
  const skus = [];
  /* 匹配要按"词"来，不能按"子串"。
   * 原来用 hay.includes(w)，3 个字符的品类词会命中任何更长的词：
   * 商品品类里的 `care` 命中了公司品类里的 `petcare` / `healthcare`，
   * 于是理由栏写着"品类匹配：care"——看着像匹配上了，实际是巧合。
   * 边界判定：左右都不能紧邻字母数字，中文（无空格）仍按子串算。 */
  const atWord = (w) => {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(hay);
  };
  for (const p of pool0) {
    const words = String(p.category || '').toLowerCase().split(/[/,，、\s]+/).filter((w) => w.length >= 3);
    const hit = words.find((w) => atWord(w));
    if (hit && skus.length < 3 && !skus.includes(p.sku)) { skus.push(p.sku); matched.push(hit); }
  }
  for (const p of pool0) {
    if (skus.length >= 2) break;
    if (!skus.includes(p.sku)) skus.push(p.sku);
  }
  return { skus: skus.slice(0, 3), matched: [...new Set(matched)] };
}

/** 一封开发信。**只生成草稿**：status='draft'，等人工确认。
 *  模型不可用时降级成一封结构化的空稿（占位 [待确认]），链路照样能走完。 */
async function draftOutreach(who, target, products) {
  const lh = await tenantLetterhead(who.tenantId).catch(() => ({}));
  const seller = lh.seller || 'PetIn.AI';
  const sign = [lh.signatory, seller].filter(Boolean).join('\n');
  const prodLines = products.map((p) => `- ${p.sku} · ${p.name}${p.category ? `（${p.category}）` : ''}${p.moq ? ` · MOQ ${p.moq}${p.unit || ''}` : ''}`).join('\n') || '- （商品库为空）';
  const prompt = `你是 ${seller} 的外贸业务员。写一封**首次接触**的开发信，发给下面这家公司。

对方信息：
${JSON.stringify({ company: target.company_name, country: target.country, city: target.city, business_type: target.business_type, contact: target.contact_name || '', title: target.contact_title || '' })}

我们推荐的产品（只能用这几个，不许编型号和价格）：
${prodLines}

硬要求：
1. 英文写正文（body），**同时**给出中文对照（body_zh，逐段对应，不是摘要）；
2. 开头一句必须和对方的具体业态/城市有关，不能是万能开场；
3. 不超过 130 词，3 段以内：为什么找他 → 推荐哪 2–3 款及理由 → 一个明确的下一步（要目录 / 要样品 / 15 分钟通话）；
4. 价格、认证、交期一律不写具体数字，缺的写 [待确认]；
5. 不许用 "Dear Sir/Madam"、"We are a leading manufacturer" 这类模板腔；
6. 结尾署名：
${sign}

只输出 JSON：{"subject":"...","subject_zh":"...","body":"...","body_zh":"...","products":["SKU1","SKU2"]}`;

  let parsed = null, usage = null, modelErr = '';
  try {
    const r = await llmChat([{ role: 'system', content: 'You are a rigorous foreign-trade salesperson. Output JSON only. Never invent prices, MOQ, certifications or lead times.' },
                             { role: 'user', content: prompt }], { temperature: 0.5, maxTokens: 900 });
    usage = r;
    parsed = pickJson(r.text);
    if (!parsed) modelErr = '模型输出不是 JSON，已落空稿待人工撰写';
  } catch (e) {
    modelErr = String(e.message || e).slice(0, 200);
  }

  const subject = String(parsed?.subject || `Pet supplies for ${target.company_name}`).slice(0, 200);
  const body = String(parsed?.body || [
    `Hi ${target.contact_name || 'there'},`, '',
    `We supply pet products${target.city ? ` and noticed your stores in ${target.city}` : ''}. A few lines we think fit your range:`, '',
    prodLines, '',
    'Would a catalogue or a sample quote be useful? Happy to send either.', '', sign
  ].join('\n')).slice(0, 20000);
  /* 主题的中文对照也要一起给：只给正文对照时，列表页那一列仍是英文，
     用户看不出「这封信对谁说了什么」。模型没给就留空，由翻译端点补。 */
  const subjectZh = String(parsed?.subject_zh || '').slice(0, 200);
  const bodyZh = String(parsed?.body_zh || (modelErr ? '（中文对照待生成）' : '')).slice(0, 20000);
  return { subject, subjectZh, body, bodyZh, model: usage?.model || 'rules', tokensIn: usage?.tokensIn || 0, tokensOut: usage?.tokensOut || 0, modelErr, usedModel: Boolean(parsed) };
}

/** 执行一次「每日开发」。run 已经先插库（占住当天那一条），这里只负责产出。 */
async function runDailyProspecting(who, job, run) {
  const params = job.params || {};
  const limit = Math.max(1, Math.min(Number(params.count || 10), 50));
  const { items: picked, blocked, scanned } = await pickProspects(who, job, limit);
  const summary = { picked: picked.length, drafted: 0, failed: 0, skipped: 0, scanned, blocked, companies: [] };
  if (!picked.length) {
    summary.note = '没有符合条件的新企业（可能都开发过了，或筛选太窄）';
    return summary;
  }
  const allProducts = await loadOutreachProducts(who);

  for (const t of picked) {
    /* 先占位再写稿：唯一索引挡住"同一家被两个进程同时挑中"。
       占位失败说明别人已经开发过它，跳过并计数 —— 不静默吞掉。 */
    const targetId = 'pt-' + crypto.randomUUID();
    const claim = await pool.query(
      `INSERT INTO petinos.prospect_targets (id, tenant_id, job_id, run_id, gpi_id, company_name, country, city, email, score, reasons, product_skus)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (tenant_id, gpi_id) DO NOTHING RETURNING id`,
      [targetId, who.tenantId, job.id, run.id, t.gpi_id, t.company_name, t.country, t.city, t.email,
       t.score, JSON.stringify(t.reasons), JSON.stringify(t.product_skus)]
    );
    if (!claim.rows.length) { summary.skipped++; continue; }

    const prods = allProducts.filter((p) => t.product_skus.includes(p.sku));
    try {
      const letter = await draftOutreach(who, t, prods);
      const draftId = 'draft-' + crypto.randomUUID();
      await pool.query(
        `INSERT INTO petinos.email_drafts
           (id, tenant_id, kind, ref_type, ref_id, to_addrs, subject, body_text, subject_zh, body_text_zh,
            language, model, tokens_in, tokens_out, status)
         VALUES ($1,$2,'outreach','prospect',$3,$4,$5,$6,$7,$8,'en',$9,$10,$11,'draft')`,
        [draftId, who.tenantId, targetId, t.email, letter.subject, letter.body, letter.subjectZh, letter.bodyZh,
         letter.model, letter.tokensIn, letter.tokensOut]
      );
      await pool.query(
        `UPDATE petinos.prospect_targets SET draft_id=$3, status='drafted', updated_at=now()
          WHERE tenant_id=$1 AND id=$2`, [who.tenantId, targetId, draftId]);

      /* 顺手建一条任务：开发信发出后 3 天没回就该有人跟进。
         任务不是"提醒"，它有负责人和到期日，能进任务列表被关掉。 */
      const taskId = 'task-' + crypto.randomUUID();
      await pool.query(
        `INSERT INTO petinos.tasks (id, tenant_id, title, detail, status, priority, due_date, owner_name, source, job_id, run_id)
         VALUES ($1,$2,$3,$4,'open','normal', current_date + 3, $5, 'automation', $6, $7)`,
        [taskId, who.tenantId, `跟进开发信：${t.company_name}`, `首次接触信已生成待确认（${t.email}）。3 天内没回就换一个角度再跟一次。`,
         who.name || '', job.id, run.id]
      );
      await pool.query(
        `INSERT INTO petinos.task_links (id, tenant_id, task_id, entity_type, entity_id) VALUES ($1,$2,$3,'draft',$4)`,
        ['tl-' + crypto.randomUUID(), who.tenantId, taskId, draftId]);
      await pool.query(
        `INSERT INTO petinos.task_links (id, tenant_id, task_id, entity_type, entity_id) VALUES ($1,$2,$3,'prospect',$4)`,
        ['tl-' + crypto.randomUUID(), who.tenantId, taskId, targetId]);

      await logAgentRun({ tenantId: who.tenantId, who, model: letter.model,
        tokensIn: letter.tokensIn, tokensOut: letter.tokensOut,
        toolCalls: ['prospect.pick', 'outreach.draft', ...(letter.usedModel ? ['llm.chat'] : [])],
        context: { job_id: job.id, run_id: run.id, target_id: targetId, gpi_id: t.gpi_id },
        output: { draft_id: draftId, task_id: taskId, subject: letter.subject, model_error: letter.modelErr } });

      summary.drafted++;
      summary.companies.push({ name: t.company_name, email: t.email, score: t.score, draft_id: draftId, task_id: taskId });
    } catch (e) {
      summary.failed++;
      summary.companies.push({ name: t.company_name, error: String(e.message || e).slice(0, 160) });
      await pool.query(`UPDATE petinos.prospect_targets SET status='skipped', updated_at=now() WHERE tenant_id=$1 AND id=$2`,
        [who.tenantId, targetId]).catch(() => {});
    }
  }
  return summary;
}

/** 统一执行入口：占当天的位 → 调执行器 → 写回结果。
 *  「占位」用 INSERT ... ON CONFLICT DO NOTHING，靠索引判重而不是先 SELECT 再 INSERT
 *  （后者在两个进程同时到时都会看到"今天没跑过"）。 */
/** 到点让智能体自己干一轮活。
 *
 * 与 daily_prospecting 的区别：那一条是**固定流水线**（选客→配产品→写稿），
 * 每一步都由代码写死，模型只负责把文字写出来。这一条是把**目标**交给模型，
 * 由它自己决定查什么、调几次工具 —— 所以同样的定时任务，明天可能走完全
 * 不同的路径。代价是不可预测，因此两道闸门都在：
 *   1. 写操作一律进审批队列，到点跑完只是"多了一批等你点头的事"；
 *   2. token 预算比手动低（默认 40k），没人盯着的时候不许跑飞。
 * 每次运行开一个会话，产物和过程都能在智能体页回看、接着追问。
 */
async function runAgentJob(who, job, { runId }) {
  const p = job.params || {};
  const goal = String(p.goal || '').trim();
  if (!goal) throw new Error('这个智能体任务没有写 goal');
  const day = new Date().toISOString().slice(0, 10);
  const th = await agentThreadNew(who, `定时 ${job.name} · ${day}`);
  const run = await agentThreadSay(who, th.id, goal, {
    maxSteps: p.max_steps || 6, tokenBudget: p.token_budget || 40000, agent: p.agent || undefined
  });
  return {
    /* picked/drafted 是 daily_prospecting 的字段，这里用同名列表示"产出"，
       免得列表页那几列对智能体任务永远显示 —。 */
    picked: run.approvals.length, drafted: 0, failed: 0,
    approvals: run.approvals.length,
    steps: run.usage.steps, tokens: run.usage.tokens_in + run.usage.tokens_out,
    stop_reason: run.stop_reason, thread_id: th.id, automation_run_id: runId,
    items: (run.approvals || []).map((a) => ({ tool: a.tool, summary: a.summary })),
    note: String(run.final || '').slice(0, 400)
  };
}

async function runAutomationJob(job, { trigger = 'schedule', who = null } = {}) {
  const tenantId = job.tenant_id;
  const day = new Date().toISOString().slice(0, 10);
  const runId = 'run-' + crypto.randomUUID();
  return withTenant(tenantId, async () => {
    const claim = await pool.query(
      `INSERT INTO petinos.automation_runs (id, tenant_id, job_id, day, status, trigger)
       VALUES ($1,$2,$3,$4,'running',$5)
       ON CONFLICT (tenant_id, job_id, day) WHERE status IN ('running','done') DO NOTHING
       RETURNING id`,
      [runId, tenantId, job.id, day, trigger]
    );
    if (!claim.rows.length) {
      return { skipped: true, reason: `${day} 已经跑过（同一天只跑一次，手动也一样）` };
    }
    const runnerWho = who || { tenantId, name: job.created_by || 'automation', userId: null, departmentId: null, role: 'system', email: '' };
    try {
      const summary = job.kind === 'daily_prospecting'
        ? await runDailyProspecting(runnerWho, job, { id: runId })
        : job.kind === 'agent_goal'
          ? await runAgentJob(runnerWho, job, { runId })
          : { note: 'followup_scan 由每日提醒承担，这里不重复跑' };
      await pool.query(
        `UPDATE petinos.automation_runs SET status='done', finished_at=now(), summary=$3 WHERE tenant_id=$1 AND id=$2`,
        [tenantId, runId, JSON.stringify(summary)]);
      await pool.query(
        `UPDATE petinos.automation_jobs SET last_run_at=now(), last_status='done', last_error='', updated_at=now()
          WHERE tenant_id=$1 AND id=$2`, [tenantId, job.id]);
      jobRan('automation', true, job.kind === 'agent_goal'
        ? `${job.name}：产出 ${summary.approvals ?? 0} 条待审批`
        : `${job.name}：挑中 ${summary.picked ?? 0} 家，成稿 ${summary.drafted ?? 0} 封`);
      return { run_id: runId, summary };
    } catch (e) {
      await pool.query(
        `UPDATE petinos.automation_runs SET status='failed', finished_at=now(), error=$3 WHERE tenant_id=$1 AND id=$2`,
        [tenantId, runId, String(e.message || e).slice(0, 500)]).catch(() => {});
      await pool.query(
        `UPDATE petinos.automation_jobs SET last_run_at=now(), last_status='failed', last_error=$3, updated_at=now()
          WHERE tenant_id=$1 AND id=$2`, [tenantId, job.id, String(e.message || e).slice(0, 500)]).catch(() => {});
      jobRan('automation', false, `${job.name} 失败：${String(e.message || e).slice(0, 200)}`);
      throw e;
    }
  });
}

/* ══ 双语对照（原文永不覆盖） ═══════════════════════════════════════ */
/** 翻译一段文本。返回纯文本；失败抛错由调用方决定是 502 还是降级。 */
async function llmTranslate(text, { to = 'zh' } = {}) {
  const src = String(text || '').slice(0, 12000);
  if (!src.trim()) return { text: '', model: '' };
  const r = await llmChat([
    { role: 'system', content: 'You are a professional translator for foreign-trade email. Translate faithfully. Keep numbers, SKUs, order numbers, incoterms and [待确认] placeholders unchanged. Output the translation only, no explanation.' },
    { role: 'user', content: `Translate into ${to === 'zh' ? 'Simplified Chinese' : 'English'}. Keep line breaks and paragraph structure:\n\n${src}` }
  ], { temperature: 0.2, maxTokens: 2000 });
  return { text: String(r.text || '').trim().slice(0, 20000), model: r.model || '' };
}

/** 来件译文。已有译文直接返回（不重复烧 token）；
 *  原文本身是中文就明确回 skipped，而不是把中文"译"一遍。 */
async function translateInboxMessage(who, id, { force = false } = {}) {
  const msg = await inboxRow(who.tenantId, id);
  if (!msg) throw Object.assign(new Error('inbox message not found'), { status: 404 });
  if (!force && msg.body_text_zh) {
    return { cached: true, subject_zh: msg.subject_zh, body_text_zh: msg.body_text_zh, translated_at: msg.translated_at, model: msg.translation_model };
  }
  if ((msg.language || '') === 'zh' && !/[a-zA-Z]{4,}/.test(String(msg.body_text || '').slice(0, 400))) {
    return { cached: false, skipped: true, reason: '来信本身是中文，不需要对照' };
  }
  const subj = await llmTranslate(msg.subject || '', { to: 'zh' }).catch(() => ({ text: '', model: '' }));
  const body = await llmTranslate(msg.body_text || '', { to: 'zh' });
  await pool.query(
    `UPDATE petinos.inbox_messages SET subject_zh=$3, body_text_zh=$4, translated_at=now(), translation_model=$5, updated_at=now()
      WHERE tenant_id=$1 AND id=$2`,
    [who.tenantId, id, subj.text, body.text, body.model || subj.model || 'rules']);
  await logAgentRun({ tenantId: who.tenantId, who, model: body.model || 'rules', tokensIn: 0, tokensOut: 0,
    toolCalls: ['inbox.translate'], context: { inbox_id: id }, output: { chars: body.text.length } });
  return { cached: false, subject_zh: subj.text, body_text_zh: body.text, model: body.model || subj.model };
}

/** 去信译文（开发信是英文写的，业务员要看得懂才敢确认）。 */
async function translateDraft(who, id, { force = false } = {}) {
  const d = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2', [who.tenantId, id])).rows[0];
  if (!d) throw Object.assign(new Error('draft not found'), { status: 404 });
  if (!force && d.body_text_zh) return { cached: true, subject_zh: d.subject_zh, body_text_zh: d.body_text_zh, model: d.translation_model };
  /* 中文稿不用翻成中文 */
  if (/[\u4e00-\u9fff]/.test(String(d.body_text || '').slice(0, 200)) && !/[a-zA-Z]{20,}/.test(String(d.body_text || ''))) {
    return { cached: false, skipped: true, reason: '这封本身就是中文' };
  }
  const subj = await llmTranslate(d.subject || '', { to: 'zh' }).catch(() => ({ text: '', model: '' }));
  const body = await llmTranslate(d.body_text || '', { to: 'zh' });
  await pool.query(
    `UPDATE petinos.email_drafts SET subject_zh=$3, body_text_zh=$4, translated_at=now(), translation_model=$5, updated_at=now()
      WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id, subj.text, body.text, body.model || subj.model || 'rules']);
  return { cached: false, subject_zh: subj.text, body_text_zh: body.text, model: body.model || subj.model };
}

/* ══ AI 润色（不落库，落库由人工确认那一步统一做） ═══════════════════
 * 为什么不直接改库：润色是"给一个建议"，用户可能连试三版才满意。
 * 每版都写库会在 edits[] 里留下三条无意义的中间态，事后对账看不出哪条是他真选的。
 * 所以这里只回文本，用户点「确认」时那一次才进 edits[]。 */
async function polishDraftText(who, id, input = {}) {
  const d = (await pool.query('SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND id=$2', [who.tenantId, id])).rows[0];
  if (!d) throw Object.assign(new Error('draft not found'), { status: 404 });
  if (d.status === 'sent' || d.status === 'sending') throw Object.assign(new Error('已发出的草稿不能再润色'), { status: 409 });
  const src = String(input.body_text || d.body_text || '');
  if (!src.trim()) throw Object.assign(new Error('没有可润色的正文'), { status: 400 });
  const tone = String(input.tone || 'professional').slice(0, 20);
  const goal = String(input.goal || '').slice(0, 120);

  /* 来信原文一并给模型，润色才能"贴着客户的诉求改"，而不是泛泛改语法。 */
  let ctxNote = '';
  if (d.inbox_id) {
    const m = await inboxRow(who.tenantId, d.inbox_id);
    if (m) ctxNote = `\n客户来信（原文，供理解语境）：\n${String(m.body_text || '').slice(0, 2500)}`;
  }
  const r = await llmChat([
    { role: 'system', content: 'You are a foreign-trade email editor. Improve the draft without changing facts. Keep the language of the draft. Never invent prices, lead times, certifications, order numbers. Keep every [待确认] placeholder.' },
    { role: 'user', content: `润色下面这封邮件，语气 ${tone}${goal ? `，目标：${goal}` : ''}。

硬要求：
1. 语言与原文一致（原文英文就英文）；
2. 数字、单号、SKU、贸易术语、[待确认] 一律原样保留；
3. 不新增承诺，不删掉关键信息；
4. 长度不超过原文的 1.2 倍；
5. 只输出润色后的正文，不要解释、不要 markdown。${ctxNote}

正文：
${src}` }
  ], { temperature: 0.35, maxTokens: 1600 });
  const polished = String(r.text || '').trim();
  if (!polished) throw Object.assign(new Error('模型没有返回内容'), { status: 502 });
  await logAgentRun({ tenantId: who.tenantId, who, model: r.model || 'rules', tokensIn: r.tokensIn || 0, tokensOut: r.tokensOut || 0,
    toolCalls: ['draft.polish', 'llm.chat'], context: { draft_id: id, inbox_id: d.inbox_id || null, tone },
    output: { chars_in: src.length, chars_out: polished.length } });
  return { body_text: polished, tone, model: r.model || '', chars_in: src.length, chars_out: polished.length };
}

/* ══ 归档到客户档案 ═════════════════════════════════════════════════
 * 归档不是"从列表里消失"，它要回答两个问题：这封信属于哪个客户、什么时候归的。
 * 所以三件事一起做：状态 + 归档时间 + 客户主体（能从发件域名认出来就自动认）。 */
async function archiveInboxMessage(who, id, input = {}) {
  const msg = await inboxRow(who.tenantId, id);
  if (!msg) throw Object.assign(new Error('inbox message not found'), { status: 404 });
  let companyId = input.company_id || msg.company_id || null;
  let matchedBy = input.company_id ? 'manual' : '';
  if (!companyId) {
    const domain = String(msg.from_addr || '').split('@')[1] || '';
    if (domain) {
      const a = (await pool.query(
        `SELECT id FROM petinos.accounts WHERE tenant_id=$1 AND lower(coalesce(domain,''))=lower($2) LIMIT 1`,
        [who.tenantId, domain])).rows[0];
      if (a) { companyId = a.id; matchedBy = 'domain'; }
    }
  }
  const note = String(input.note || '').slice(0, 500);
  await tx(async (client) => {
    await client.query(
      `UPDATE petinos.inbox_messages SET status='archived', archived_at=now(),
              company_id=coalesce($3, company_id), updated_at=now()
        WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id, companyId]);
    await recordEvent(client, 'inbox.archived', {
      entity_type: 'inbox_message', entity_id: id, company_id: companyId, matched_by: matchedBy, note
    }, who.name, who.tenantId);
  });
  return { ok: true, company_id: companyId, matched_by: matchedBy, archived_at: new Date().toISOString() };
}

/* ══ 任务 ═══════════════════════════════════════════════════════════ */
function taskShape(r) {
  return {
    id: r.id, title: r.title, detail: r.detail, status: r.status, priority: r.priority,
    due_date: r.due_date, owner_name: r.owner_name, owner_user_id: r.owner_user_id,
    company_id: r.company_id, source: r.source, job_id: r.job_id, run_id: r.run_id,
    closed_at: r.closed_at, created_at: r.created_at, updated_at: r.updated_at,
    links: r.links || [], link_count: r.link_count ?? (r.links ? r.links.length : 0)
  };
}

async function listTasks(who, q = {}) {
  const args = [who.tenantId];
  const where = ['t.tenant_id=$1'];
  if (q.status && q.status !== 'all') { args.push(String(q.status)); where.push(`t.status = $${args.length}`); }
  else if (!q.status) where.push(`t.status IN ('open','doing')`);
  if (q.priority) { args.push(String(q.priority)); where.push(`t.priority = $${args.length}`); }
  if (q.company_id) { args.push(String(q.company_id)); where.push(`t.company_id = $${args.length}`); }
  if (q.overdue === '1') where.push(`t.due_date < current_date AND t.status IN ('open','doing')`);
  if (q.q) { args.push(`%${String(q.q)}%`); where.push(`(t.title ILIKE $${args.length} OR t.detail ILIKE $${args.length})`); }
  args.push(Math.max(1, Math.min(Number(q.limit || 100), 300)));
  const rows = (await pool.query(
    `SELECT t.*, coalesce(json_agg(json_build_object('entity_type', l.entity_type, 'entity_id', l.entity_id))
                          FILTER (WHERE l.id IS NOT NULL), '[]') AS links,
            count(l.id)::int AS link_count
       FROM petinos.tasks t LEFT JOIN petinos.task_links l ON l.task_id = t.id AND l.tenant_id = t.tenant_id
      WHERE ${where.join(' AND ')}
      GROUP BY t.id
      ORDER BY (t.status IN ('done','cancelled')), (t.priority='high') DESC, t.due_date NULLS LAST, t.created_at DESC
      LIMIT $${args.length}`, args)).rows;
  const counts = (await pool.query(
    `SELECT count(*) FILTER (WHERE status IN ('open','doing'))::int AS open,
            count(*) FILTER (WHERE status IN ('open','doing') AND due_date < current_date)::int AS overdue,
            count(*) FILTER (WHERE status IN ('open','doing') AND priority='high')::int AS high,
            count(*) FILTER (WHERE status='done' AND closed_at >= current_date - 7)::int AS done7
       FROM petinos.tasks WHERE tenant_id=$1`, [who.tenantId])).rows[0];
  return { items: rows.map(taskShape), counts };
}

async function createTask(input, who) {
  const title = String(input.title || '').trim().slice(0, 200);
  if (!title) throw Object.assign(new Error('任务标题不能为空'), { status: 400 });
  const status = String(input.status || 'open');
  if (!['open', 'doing', 'done', 'cancelled'].includes(status)) throw Object.assign(new Error('invalid status'), { status: 400 });
  const priority = ['low', 'normal', 'high'].includes(String(input.priority)) ? String(input.priority) : 'normal';
  const id = 'task-' + crypto.randomUUID();
  const r = await pool.query(
    `INSERT INTO petinos.tasks (id, tenant_id, title, detail, status, priority, due_date, owner_user_id, owner_name, company_id, source, closed_at, job_id, run_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11,$12,$13) RETURNING *`,
    [id, who.tenantId, title, String(input.detail || '').slice(0, 4000), status, priority,
     input.due_date || null, input.owner_user_id || who.userId || null,
     String(input.owner_name || who.name || ''), input.company_id || null,
     ['done', 'cancelled'].includes(status) ? new Date() : null,
     input.job_id || null, input.run_id || null]
  );
  return taskShape(r.rows[0]);
}

async function updateTask(id, input, who) {
  const cur = (await pool.query('SELECT * FROM petinos.tasks WHERE tenant_id=$1 AND id=$2', [who.tenantId, id])).rows[0];
  if (!cur) throw Object.assign(new Error('task not found'), { status: 404 });
  const status = input.status === undefined ? null : String(input.status);
  if (status && !['open', 'doing', 'done', 'cancelled'].includes(status)) throw Object.assign(new Error('invalid status'), { status: 400 });
  /* 关闭时间跟着状态走：改成 done/cancelled 就写 now()，改回 open 就清空。
     交给调用方传 closed_at 的话，一定会出现"done 但 closed_at 为空"的行。 */
  const closed = status === null ? cur.closed_at
    : (['done', 'cancelled'].includes(status) ? new Date() : null);
  const r = await pool.query(
    `UPDATE petinos.tasks SET title=coalesce($3,title), detail=coalesce($4,detail), status=coalesce($5,status),
            priority=coalesce($6,priority), due_date=coalesce($7,due_date), owner_name=coalesce($8,owner_name),
            company_id=coalesce($9,company_id), closed_at=$10, updated_at=now()
      WHERE tenant_id=$1 AND id=$2 RETURNING *`,
    [who.tenantId, id, input.title ?? null, input.detail ?? null, status,
     ['low', 'normal', 'high'].includes(String(input.priority)) ? String(input.priority) : null,
     input.due_date === undefined ? null : input.due_date, input.owner_name ?? null, input.company_id ?? null, closed]
  );
  return taskShape(r.rows[0]);
}

const TASK_ENTITY_TYPES = new Set(['inbox', 'draft', 'quote', 'order', 'account', 'document', 'opportunity', 'prospect']);

async function linkTask(taskId, input, who) {
  const type = String(input.entity_type || '');
  const eid = String(input.entity_id || '');
  if (!TASK_ENTITY_TYPES.has(type)) throw Object.assign(new Error('unknown entity_type'), { status: 400 });
  if (!eid) throw Object.assign(new Error('entity_id required'), { status: 400 });
  const t = (await pool.query('SELECT id FROM petinos.tasks WHERE tenant_id=$1 AND id=$2', [who.tenantId, taskId])).rows[0];
  if (!t) throw Object.assign(new Error('task not found'), { status: 404 });
  await pool.query(
    `INSERT INTO petinos.task_links (id, tenant_id, task_id, entity_type, entity_id)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, task_id, entity_type, entity_id) DO NOTHING`,
    ['tl-' + crypto.randomUUID(), who.tenantId, taskId, type, eid]);
  const links = (await pool.query(
    `SELECT entity_type, entity_id FROM petinos.task_links WHERE tenant_id=$1 AND task_id=$2 ORDER BY created_at`, [who.tenantId, taskId])).rows;
  return { task_id: taskId, links };
}

async function unlinkTask(taskId, type, eid, who) {
  const r = await pool.query(
    `DELETE FROM petinos.task_links WHERE tenant_id=$1 AND task_id=$2 AND entity_type=$3 AND entity_id=$4`,
    [who.tenantId, taskId, type, eid]);
  return { removed: r.rowCount };
}

/** 某个业务对象挂了哪些任务 —— 邮件详情页要显示"这封信属于哪件事"。 */
async function tasksForEntity(who, type, eid) {
  const rows = (await pool.query(
    `SELECT t.* FROM petinos.tasks t
       JOIN petinos.task_links l ON l.task_id = t.id AND l.tenant_id = t.tenant_id
      WHERE l.tenant_id=$1 AND l.entity_type=$2 AND l.entity_id=$3
      ORDER BY t.status IN ('done','cancelled'), t.due_date NULLS LAST`, [who.tenantId, type, eid])).rows;
  return rows.map(taskShape);
}

/* ── 邮件配置（SMTP / IMAP） ─────────────────────────────────────────── */
async function mailConfig(tenantId = 'tenant-demo') {
  const row = (await pool.query('SELECT * FROM petinos.mail_settings WHERE tenant_id=$1', [tenantId])).rows[0] || {};
  return {
    host: row.host || process.env.SMTP_HOST || '',
    port: Number(row.port || process.env.SMTP_PORT || 587),
    username: row.username || process.env.SMTP_USER || '',
    password: row.encrypted_pass ? decryptGeoKey(row.encrypted_pass) : (process.env.SMTP_PASS || ''),
    from: row.from_addr || process.env.SMTP_FROM || '',
    notify: row.notify_emails || process.env.SALES_NOTIFY_EMAILS || process.env.REMINDER_EMAILS || '',
    tls: row.tls !== undefined ? Boolean(row.tls) : process.env.SMTP_TLS !== '0',
    source: row.host ? 'db' : (process.env.SMTP_HOST ? 'env' : 'none'),
    /* 收件配置。和发信配置放在同一条 mail_settings 里，是为了让
       "配了发信没配收件" 这种半配置状态在同一个页面上一眼看得见。 */
    imap: {
      host: row.imap_host || process.env.IMAP_HOST || '',
      port: Number(row.imap_port || process.env.IMAP_PORT || 993),
      user: row.imap_username || process.env.IMAP_USER || '',
      password: row.imap_encrypted_pass ? decryptGeoKey(row.imap_encrypted_pass) : (process.env.IMAP_PASS || ''),
      tls: row.imap_tls !== undefined ? Boolean(row.imap_tls) : process.env.IMAP_TLS !== '0',
      mailbox: row.imap_mailbox || process.env.IMAP_MAILBOX || 'INBOX',
      autoPull: Boolean(row.auto_pull),
      source: row.imap_host ? 'db' : (process.env.IMAP_HOST ? 'env' : 'none')
    }
  };
}
async function mailSettingsPublic(tenantId) {
  const c = await mailConfig(tenantId);
  return { host: c.host, port: c.port, username: c.username, from: c.from, notify: c.notify, tls: c.tls, configured: Boolean(c.host && c.from && c.password), source: c.source,
    imap: { host: c.imap.host, port: c.imap.port, user: c.imap.user, tls: c.imap.tls, mailbox: c.imap.mailbox, autoPull: c.imap.autoPull,
            configured: Boolean(c.imap.host && c.imap.user && c.imap.password), source: c.imap.source } };
}
async function saveMailSettings(input, who) {
  const host = String(input.host || '').trim();
  const from = String(input.from || '').trim();
  const port = Number(input.port || 587);
  if (!host || !from) throw Object.assign(new Error('host and from required'), { status: 400 });
  if (!(port > 0 && port < 65536)) throw Object.assign(new Error('invalid port'), { status: 400 });
  const existing = (await pool.query('SELECT encrypted_pass, imap_encrypted_pass FROM petinos.mail_settings WHERE tenant_id=$1', [who.tenantId])).rows[0];
  const enc = input.password ? encryptGeoKey(input.password) : (existing?.encrypted_pass || '');
  /* IMAP 三个字段缺省沿用旧值：设置页只改发信时，不能把已经配好的收件口令清掉。 */
  const im = input.imap || {};
  const imapEnc = im.password ? encryptGeoKey(im.password) : (existing?.imap_encrypted_pass || '');
  const r = await pool.query(
    `INSERT INTO petinos.mail_settings (tenant_id,host,port,username,encrypted_pass,from_addr,notify_emails,tls,updated_by,
        imap_host,imap_port,imap_username,imap_encrypted_pass,imap_tls,imap_mailbox,auto_pull)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (tenant_id) DO UPDATE SET host=EXCLUDED.host,port=EXCLUDED.port,username=EXCLUDED.username,
       encrypted_pass=CASE WHEN EXCLUDED.encrypted_pass<>'' THEN EXCLUDED.encrypted_pass ELSE petinos.mail_settings.encrypted_pass END,
       from_addr=EXCLUDED.from_addr,notify_emails=EXCLUDED.notify_emails,tls=EXCLUDED.tls,updated_at=now(),updated_by=EXCLUDED.updated_by,
       imap_host=EXCLUDED.imap_host,imap_port=EXCLUDED.imap_port,imap_username=EXCLUDED.imap_username,
       imap_encrypted_pass=CASE WHEN EXCLUDED.imap_encrypted_pass<>'' THEN EXCLUDED.imap_encrypted_pass ELSE petinos.mail_settings.imap_encrypted_pass END,
       imap_tls=EXCLUDED.imap_tls,imap_mailbox=EXCLUDED.imap_mailbox,auto_pull=EXCLUDED.auto_pull
     RETURNING tenant_id,host,port,username,from_addr,notify_emails,tls,updated_at,imap_host,imap_port,imap_username,imap_tls,imap_mailbox,auto_pull`,
    [who.tenantId, host, port, String(input.username || '').trim(), enc, from, String(input.notify || '').trim(), input.tls !== false, who.name,
     String(im.host || '').trim(), Number(im.port || 993), String(im.user || '').trim(), imapEnc,
     im.tls !== false, String(im.mailbox || 'INBOX').trim() || 'INBOX', im.autoPull === true]
  );
  return { ...r.rows[0], configured: true };
}
async function sendSmtpEmail(subject, text, to, attachPath = null, tenantId = 'tenant-demo', headers = null) {
  const cfg = await mailConfig(tenantId);
  if (!cfg.host || !cfg.from) {
    const e = new Error('SMTP not configured: set mail settings or SMTP_HOST/SMTP_FROM');
    e.status = 503; throw e;
  }
  const recipients = (Array.isArray(to) ? to : String(to || '').split(',')).map(x => x.trim()).filter(Boolean);
  if (!recipients.length) throw Object.assign(new Error('recipient required'), { status: 400 });
  try {
    const out = execFileSync('python3', [path.join(APP_ROOT, 'import', 'send_email.py'), subject, text], {
      encoding: 'utf8', timeout: 45000,
      env: { ...process.env, SMTP_HOST:cfg.host, SMTP_PORT:String(cfg.port), SMTP_USER:cfg.username, SMTP_PASS:cfg.password,
        SMTP_FROM:cfg.from, SMTP_TLS:cfg.tls ? '1' : '0', MAIL_TO: recipients.join(','),
        /* 发件地址必须是 SMTP 认证帐号本人（服务商强校验），但显示名与回信地址可以另设，
           所以对外呈现可以是 PetIn.AI，而信仍然从能通过认证的信箱发出。 */
        ...(process.env.SMTP_FROM_NAME ? { SMTP_FROM_NAME: process.env.SMTP_FROM_NAME } : {}),
        ...(process.env.SMTP_REPLY_TO ? { SMTP_REPLY_TO: process.env.SMTP_REPLY_TO } : {}),
        ...(attachPath ? { MAIL_ATTACH: attachPath } : {}),
        /* 会话头：回信必须挂回客户原来那一串（Message-ID / In-Reply-To / References），
           否则在 Outlook / Gmail 里显示成一封全新的信，客户看不到上下文。 */
        ...(headers && Object.keys(headers).length ? { MAIL_HEADERS: JSON.stringify(headers) } : {}) }
    });
    return { ok: true, detail: out.trim(), recipients };
  } catch (e) {
    throw Object.assign(new Error('smtp send failed: ' + String(e.message).slice(0, 240)), { status: 502 });
  }
}
async function emailQuote(id, input, who) {
  const d = await quoteDetail(id, who.tenantId);
  if (!d) throw Object.assign(new Error('quote not found'), { status: 404 });
  if (!['approved','sent','feedback'].includes(d.quote.status)) throw Object.assign(new Error('approve the quote before emailing'), { status: 409 });
  const share = await createQuoteShare(id, who);
  const to = String(input.to || '').trim();
  if (!to) throw Object.assign(new Error('recipient email required'), { status: 400 });
  const subject = String(input.subject || `PetInOS Quotation ${d.quote.id} · ${d.quote.company_name}`).slice(0, 180);
  const url = PUBLIC_URL + share.path;
  /* 签名用抬头里的签字人与公司名，不是写死的 PetInOS。
     客户把这封邮件转给老板时，落款得是真实的出口商主体。 */
  const sign = await tenantLetterhead(who.tenantId);
  const signature = [sign.signatory, sign.seller].filter(Boolean).join('\n') || 'PetInOS';
  let body = String(input.message || `Dear ${d.quote.company_name},\n\nPlease find our quotation ${d.quote.id} (version ${d.quote.version}, valid until ${d.quote.valid_until || '—'}).\n\nTotal: ${d.quote.currency} ${Number(d.quote.total).toFixed(2)}\nIncoterm: ${d.quote.incoterm}\nPayment: ${d.terms.payment_terms || '—'}\nLead time: ${d.terms.production_lead_time || 30} days\n\nBest regards,\n${signature}`);
  if (!body.includes(url)) body += `\n\nView and confirm online:\n${url}`;
  const pdf = await exportDocPdf('quote', { quote_no:d.quote.id, date:new Date().toISOString().slice(0,10), valid_until:d.quote.valid_until, incoterm:d.quote.incoterm, payment_terms:d.terms.payment_terms||'', lead_time:(d.terms.production_lead_time||30)+' days', testing:d.terms.testing_requirements||'', currency:d.quote.currency, notes:d.terms.notes||'', buyer:d.quote.company_name,  lines:d.lines.map(l=>({description:l.product,sku:l.sku,model:l.sku,hs:l.hs||'',qty:l.qty,unit_price:l.unit_price,image_url:l.image_url||''})) }, await tenantLetterhead(who.tenantId));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petinos-quote-mail-'));
  const pdfPath = path.join(dir, `${d.quote.id}.pdf`); fs.writeFileSync(pdfPath, Buffer.from(pdf.pdf_base64, 'base64'));
  try {
    const sent = await sendSmtpEmail(subject, body, to, pdfPath, who.tenantId);
    await tx(async client => {
      await client.query(`UPDATE petin_core.quotes SET status='sent' WHERE id=$1`, [id]);
      await client.query('UPDATE petinos.quote_terms SET sent_at=now(),updated_at=now() WHERE quote_id=$1', [id]);
      await recordEvent(client, 'quote.emailed', { entity_type:'quote', entity_id:id, to, subject, share_url:url }, who.name, who.tenantId);
    });
    return { ...sent, subject, share_url: url, pdf_bytes: pdf.bytes };
  } finally { try { fs.rmSync(dir, { recursive:true, force:true }); } catch {} }
}
async function notifyQuoteCustomer(token, share, action, feedback, customerEmail) {
  const cfg = await mailConfig(share.tenant_id);
  const recipients = [cfg.notify || '', customerEmail || ''].filter(Boolean).join(',');
  if (!recipients) return { skipped: true };
  const subject = action === 'accept' ? `[PetInOS] Customer accepted ${share.quote_id}` : `[PetInOS] Customer feedback ${share.quote_id}`;
  const body = `Quote: ${share.quote_id}\nAction: ${action}\nCustomer: ${share.customer_name || ''}\nNote: ${feedback || ''}\n`;
  try { return await sendSmtpEmail(subject, body, recipients, null, share.tenant_id); }
  catch (e) { return { ok:false, error:e.message.slice(0,200) }; }
}

async function sendQuote(id, who) {
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    if (q.status !== 'approved') throw Object.assign(new Error('quote must be approved before sending'), { status: 409 });
    await client.query(`UPDATE petin_core.quotes SET status='sent' WHERE id=$1`, [id]);
    await client.query('UPDATE petinos.quote_terms SET sent_at=now(), updated_at=now() WHERE quote_id=$1', [id]);
    await recordEvent(client, 'quote.sent', { entity_type: 'quote', entity_id: id, company_id: q.company_id, channel: 'manual' }, who.name, who.tenantId);
    return { status: 'sent' };
  });
}
async function feedbackQuote(id, input, who) {
  const feedback = String(input.feedback || '').trim();
  if (!feedback) throw Object.assign(new Error('feedback required'), { status: 400 });
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    if (!['sent','feedback'].includes(q.status)) throw Object.assign(new Error('quote has not been sent'), { status: 409 });
    await client.query(`UPDATE petin_core.quotes SET status='feedback' WHERE id=$1`, [id]);
    await client.query('UPDATE petinos.quote_terms SET feedback=$1, feedback_at=now(), updated_at=now() WHERE quote_id=$2', [feedback.slice(0, 2000), id]);
    await recordEvent(client, 'quote.feedback', { entity_type: 'quote', entity_id: id, feedback: feedback.slice(0, 500) }, who.name, who.tenantId);
    return { status: 'feedback', feedback };
  });
}
async function reviseQuote(id, who) {
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    if (!['approved','sent','feedback','po_confirmed'].includes(q.status)) throw Object.assign(new Error(`quote is ${q.status}`), { status: 409 });
    await client.query(`UPDATE petin_core.quotes SET status='revising' WHERE id=$1`, [id]);
    await client.query('UPDATE petinos.approvals SET status=\'cancelled\' WHERE entity_type=\'quote\' AND entity_id=$1 AND status=\'pending\'', [id]);
    await recordEvent(client, 'quote.revision_started', { entity_type: 'quote', entity_id: id, from_status: q.status }, who.name, who.tenantId);
    return { status: 'revising' };
  });
}
/* ─── 单证单号流水 ────────────────────────────────────────────────────────
 * 前缀集中在这里定义一次。062 之前是前端自己拼 `SC-20261101-`（日期后留空），
 * 同一天开两张合同就重号，而且没有任何东西拦得住。
 *
 * 取号放在事务里做原子 UPSERT（063_doc_no_sequence.sql）。事务回滚会让这个号
 * 空掉 —— 这是刻意接受的：**单证断号可以解释，重号才是事故**。
 * 日期用数据库的 now()，不用 Node 的 new Date()：容器时区和库时区不一定一致，
 * 单据日期口径跟库走才不会出现「服务端算成 11-02、库里记成 11-01」。
 */
const DOC_PREFIX = {
  PO: 'PO', PI: 'PI', CI: 'CI', CONTRACT: 'SC',
  LOADING_LIST: 'PL', OUTBOUND: 'OB', BOOKING: 'BK', CUSTOMS: 'CU',
};

function docPrefix(docType) {
  return DOC_PREFIX[docType] || String(docType || 'DOC').replace(/[^A-Z_]/g, '').slice(0, 4) || 'DOC';
}

/** 原子取号。必须在事务 client 上调用，和单据插入一起提交。 */
async function allocDocNo(client, tenantId, docType) {
  const r = (await client.query(
    `INSERT INTO petinos.doc_no_seq (tenant_id, doc_type, period, last_no)
     VALUES ($1, $2, to_char(now(), 'YYYYMMDD'), 1)
     ON CONFLICT (tenant_id, doc_type, period)
     DO UPDATE SET last_no = petinos.doc_no_seq.last_no + 1, updated_at = now()
     RETURNING period, last_no`,
    [tenantId, docType])).rows[0];
  return `${docPrefix(docType)}-${r.period}-${String(r.last_no).padStart(3, '0')}`;
}

/** 预览「下一个会发什么号」。只读，不消耗序号，所以并发下未必就是最终号。 */
async function peekDocNo(tenantId, docType) {
  const r = (await pool.query(
    `SELECT to_char(now(), 'YYYYMMDD') AS period,
            COALESCE((SELECT last_no FROM petinos.doc_no_seq
                       WHERE tenant_id = $1 AND doc_type = $2
                         AND period = to_char(now(), 'YYYYMMDD')), 0) AS last_no`,
    [tenantId, docType])).rows[0];
  return {
    doc_type: docType,
    prefix: docPrefix(docType),
    period: r.period,
    next: `${docPrefix(docType)}-${r.period}-${String(Number(r.last_no) + 1).padStart(3, '0')}`,
    preview: true,
  };
}

async function addQuoteDocument(id, input, who) {
  /* CONTRACT / CI 是这轮新增的两个订单中心视图要用的类型：
     合同（SALES CONTRACT）与商业发票（CI）本来就是外贸主干单据，
     此前只能生成 PI/PO，导致「合同签了没、CI 开了没」没有可查的记录。 */
  const types = ['PO','PI','CI','CONTRACT','LOADING_LIST','OUTBOUND','BOOKING','CUSTOMS'];
  const docType = String(input.doc_type || '').toUpperCase();
  if (!types.includes(docType)) throw Object.assign(new Error('invalid doc_type'), { status: 400 });
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    const explicitNo = String(input.doc_no || '').trim();
    /* 手填优先（客户指定的 PO 号就是这样进来的），但重号由唯一索引拦，
       不再是"想写什么写什么"。没填才由库发流水号。 */
    const docNo = explicitNo ? explicitNo.slice(0, 80) : await allocDocNo(client, who.tenantId, docType);
    let r;
    try {
      r = await client.query(
        `INSERT INTO petinos.quote_documents (tenant_id,quote_id,order_id,doc_type,doc_no,status,data,created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [who.tenantId, id, input.order_id || null, docType, docNo, input.status || 'draft', JSON.stringify(input.data || {}), who.name]
      );
    } catch (e) {
      /* 唯一索引兜底。手填单号撞号时给一句能照做的话，而不是 500 + 一串 pg 报错。
         自动发号撞上只可能是有人手工占了这个号，同样提示他留空。 */
      if (e.code === '23505') {
        throw Object.assign(
          new Error(`单号 ${docNo} 已经用过了；留空让系统自动发号，或换一个号`),
          { status: 409 });
      }
      throw e;
    }
    if (docType === 'PO') await client.query('UPDATE petinos.quote_terms SET po_no=$1,updated_at=now() WHERE quote_id=$2', [docNo, id]);
    if (docType === 'PI') await client.query('UPDATE petinos.quote_terms SET pi_no=$1,updated_at=now() WHERE quote_id=$2', [docNo, id]);
    if (['PO','PI'].includes(docType)) await client.query(`UPDATE petin_core.quotes SET status='po_confirmed' WHERE id=$1`, [id]);
    await recordEvent(client, 'quote.document_added', { entity_type: 'quote', entity_id: id, doc_type: docType, doc_no: docNo }, who.name, who.tenantId);
    return r.rows[0];
  });
}

/* 作废一张单据。
 *
 * 为什么是「作废」而不是「删除」：发错一张 PI 以后必须能撤，但撤掉这件事本身
 * 也是记录的一部分。2026-11-01 生产上就出现过一次「删了行、事件还留着」——
 * 报价时间线上留了一条"发过 PI-xxx"的假记录。所以这里一行都不删：
 * 状态改成 void，带上作废时间/人/原因，再写一条 quote.document_voided。
 *
 * 刻意**不动**报价状态与 quote_terms：单据是纸面凭据，客户确认与 PO 号是业务事实，
 * 作废一张纸不等于推翻客户已经确认过的事。如果作废的正好是登记在条款上的那个号，
 * 在返回值里点出来（was_recorded_as），让业务自己决定要不要另行更正 —— 静默清掉
 * po_no 比留着更容易出事。 */
async function voidQuoteDocument(quoteId, docId, input, who) {
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (!reason) throw Object.assign(new Error('作废必须写明原因（发错号 / 客户取消 / 内容有误…），否则和"从来没开过这张单"分不清'), { status: 400 });
  const id = Number(docId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('单据 id 不合法'), { status: 400 });
  /* 落库的人和事件里的人必须是同一个名字，否则时间线上出现"张三作废、李四留痕" */
  const by = who.name || who.email || 'sales';
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [quoteId, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    /* 限定 quote_id：换一张报价的 docId 打过来必须是 404，不能跨单作废 */
    const doc = (await client.query(
      'SELECT * FROM petinos.quote_documents WHERE id=$1 AND quote_id=$2 AND tenant_id=$3 FOR UPDATE',
      [id, quoteId, who.tenantId])).rows[0];
    if (!doc) throw Object.assign(new Error('这张报价下没有这个单据'), { status: 404 });
    if (doc.status === 'void') {
      throw Object.assign(new Error(`这张单据已经作废过了（${doc.voided_by || '—'} · ${String(doc.voided_at || '').slice(0, 10)}）：${doc.void_reason || ''}`), { status: 409 });
    }
    const r = (await client.query(
      `UPDATE petinos.quote_documents
          SET status='void', voided_at=now(), voided_by=$1, void_reason=$2
        WHERE id=$3 RETURNING *`,
      [by, reason, id])).rows[0];

    /* 作废的正好是条款上挂着的号？说清楚，但不动它。 */
    const terms = (await client.query('SELECT po_no, pi_no FROM petinos.quote_terms WHERE quote_id=$1', [quoteId])).rows[0] || {};
    const wasRecordedAs = [];
    if (terms.po_no && terms.po_no === doc.doc_no) wasRecordedAs.push('po_no');
    if (terms.pi_no && terms.pi_no === doc.doc_no) wasRecordedAs.push('pi_no');

    await recordEvent(client, 'quote.document_voided', {
      entity_type: 'quote', entity_id: quoteId,
      doc_id: Number(doc.id), doc_type: doc.doc_type, doc_no: doc.doc_no,
      reason, was_recorded_as: wasRecordedAs,
    }, by, who.tenantId);

    return {
      document: {
        id: Number(r.id), doc_type: r.doc_type, doc_no: r.doc_no, status: r.status,
        voided_at: r.voided_at, voided_by: r.voided_by, void_reason: r.void_reason,
      },
      was_recorded_as: wasRecordedAs,
      quote_status: q.status,
      hint: wasRecordedAs.length
        ? `这个号同时登记在报价条款（${wasRecordedAs.join('、')}）上，作废单据不会自动清掉它；如果要改号，请在条款里另行更正。`
        : '',
    };
  });
}
async function confirmProduction(id, input, who) {
  const paymentMethod = String(input.payment_method || '').trim();
  if (!paymentMethod) throw Object.assign(new Error('payment_method required before production confirmation'), { status: 400 });
  return tx(async client => {
    const q = (await client.query('SELECT * FROM petin_core.quotes WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });
    if (!['approved','sent','po_confirmed'].includes(q.status)) throw Object.assign(new Error(`quote is ${q.status}; approve/confirm PO first`), { status: 409 });
    const existing = (await client.query('SELECT * FROM petinos.production_orders WHERE quote_id=$1 AND tenant_id=$2 ORDER BY id DESC LIMIT 1', [id, who.tenantId])).rows[0];
    if (existing && existing.production_status !== 'cancelled') throw Object.assign(new Error('production order already exists'), { status: 409 });
    const orderId = 'order-' + crypto.randomBytes(4).toString('hex');
    const poNo = String(input.po_no || '').trim() || `PO-${id}`;
    const etd = input.etd || null;
    /* 生产单币种可以跟报价单不同：给客户报 USD，给工厂下 CNY 是常态。
       默认继承报价单，显式传了就按传的来，并各自冻结各自那一刻的汇率。 */
    const currency = normDocCurrency(input.currency, q.currency);
    const f = fxForDoc(currency);
    if (!f) {
      throw Object.assign(
        new Error(`缺少 ${currency}→${BASE_CCY} 汇率，无法下生产单。请先刷新汇率或手工设定`),
        { status: 409 }
      );
    }
    await client.query(
      `INSERT INTO petin_core.orders (id,quote_id,company_id,po_no,status,amount,currency,progress,etd,tenant_id)
       VALUES ($1,$2,$3,$4,'pending_payment',$5,$6,0,$7,$8)`,
      [orderId, id, q.company_id, poNo, q.total, currency, etd, who.tenantId]
    );
    const p = await client.query(
      `INSERT INTO petinos.production_orders
         (tenant_id,quote_id,order_id,payment_method,payment_status,production_status,notes,created_by,
          currency,fx_base,fx_rate,fx_as_of,fx_source)
       VALUES ($1,$2,$3,$4,'pending','pending_payment',$5,$6,$7,$8,$9,$10::date,$11) RETURNING *`,
      [who.tenantId, id, orderId, paymentMethod, String(input.notes || '').slice(0, 1000), who.name,
       currency, f.fx_base, f.fx_rate, f.fx_as_of, f.fx_source]
    );
    await client.query(`UPDATE petin_core.quotes SET status='po_confirmed' WHERE id=$1`, [id]);
    /* 样品 → 订单这条边一直缺着（samples.quote_id 有，samples.order_id 从来没人写），
       于是"这单用的是哪一版样品"只能靠人去样品台账里猜。订单在这里出生的这一刻，
       是唯一能把边接上的地方 —— 顺手回填所有还没挂订单的同报价样品。 */
    const linked = await client.query(
      `UPDATE petinos.samples SET order_id=$1
        WHERE tenant_id=$2 AND quote_id=$3 AND order_id IS NULL`, [orderId, who.tenantId, id]);
    await client.query('UPDATE petinos.quote_terms SET payment_method=$1,po_no=$2,updated_at=now() WHERE quote_id=$3', [paymentMethod, poNo, id]);
    await recordEvent(client, 'production.confirmed', { entity_type: 'order', entity_id: orderId, quote_id: id, payment_method: paymentMethod, po_no: poNo }, who.name, who.tenantId);
    return { order_id: orderId, production: p.rows[0], po_no: poNo, payment_method: paymentMethod, samples_linked: linked.rowCount };
  });
}

async function confirmPaymentReceived(id, input, who) {
  return tx(async client => {
    const p = (await client.query('SELECT * FROM petinos.production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!p) throw Object.assign(new Error('production order not found'), { status: 404 });
    if (p.payment_status === 'received') throw Object.assign(new Error('payment already received'), { status: 409 });
    const amount = Number(input.received_amount ?? input.amount ?? 0);
    if (!amount || amount <= 0) throw Object.assign(new Error('received_amount required'), { status: 400 });
    const ref = String(input.payment_reference || '').trim();
    if (!ref) throw Object.assign(new Error('payment_reference required'), { status: 400 });
    const r = await client.query(
      `UPDATE petinos.production_orders SET payment_status='received',production_status='ready',payment_received_at=now(),
         payment_reference=$1,received_amount=$2,confirmed_by=$3 WHERE id=$4 RETURNING *`,
      [ref.slice(0, 160), amount, who.name, id]
    );
    await client.query(`UPDATE petin_core.orders SET status='payment_received' WHERE id=$1 AND tenant_id=$2`, [p.order_id, who.tenantId]);
    await recordEvent(client, 'payment.received', { entity_type:'order', entity_id:p.order_id, production_id:id, amount, reference:ref }, who.name, who.tenantId);
    return r.rows[0];
  });
}
async function startProduction(id, who) {
  return tx(async client => {
    const p = (await client.query('SELECT * FROM petinos.production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!p) throw Object.assign(new Error('production order not found'), { status: 404 });
    if (p.payment_status !== 'received') throw Object.assign(new Error('payment not received; finance confirmation required'), { status: 409 });
    if (p.production_status === 'in_production') return p;
    const r = await client.query(`UPDATE petinos.production_orders SET production_status='in_production' WHERE id=$1 RETURNING *`, [id]);
    await client.query(`UPDATE petin_core.orders SET status='in_production', progress=10 WHERE id=$1 AND tenant_id=$2`, [p.order_id, who.tenantId]);
    await recordEvent(client, 'production.started', { entity_type:'order', entity_id:p.order_id, production_id:id }, who.name, who.tenantId);
    return r.rows[0];
  });
}

/* ── 生产单发工厂 ────────────────────────────────────────────────────────
 *
 * 生产单是真正发给工厂的那张纸：品名、数量、收款方式、交期都在上面。
 * 缺的三件事恰好是打官司时要证明的三件事 —— 发给了谁、哪天发的、工厂承诺哪天交。
 *
 * 两道闸照旧放在服务端，因为两道都会真的花错钱：
 *   1. 没定工厂不能发。没写工厂的单发出去，将来没人认领；
 *   2. 客户定金没到账默认不能发。发单意味着让工厂备料，客户的钱没到就是自己垫。
 *      确实要先发的（老客户、老板点头）走 confirm_unpaid，事件里留痕。
 *
 * 承诺交期不只是记一个日期 —— 跟订单 ETD 一比，晚几天就是几天，
 * 这样"工厂说 12/5、我们答应客户 11/20"这种事在发单当天就暴露，而不是等客户来问。
 */
const PO_ISSUE_VIA = [
  { key: 'email', label: '邮件' },
  { key: 'im', label: '微信 / WhatsApp' },
  { key: 'portal', label: '供应商门户' },
  { key: 'print', label: '打印纸质' },
  { key: 'other', label: '其它' },
];
const PO_ISSUE_VIA_LABEL = Object.fromEntries(PO_ISSUE_VIA.map(x => [x.key, x.label]));

function poShape(r) {
  const d10 = v => (v ? String(v).slice(0, 10) : null);
  const issuedAt = d10(r.issued_at);
  const ackAt = d10(r.factory_ack_at);
  const commit = d10(r.commit_date);
  const etd = d10(r.etd);
  const lateDays = commit && etd ? Math.round((new Date(commit) - new Date(etd)) / 86400000) : null;
  return {
    ...r,
    supplier_name: r.supplier_name || '',
    issued_at: issuedAt,
    factory_ack_at: ackAt,
    commit_date: commit,
    issued_via_label: PO_ISSUE_VIA_LABEL[String(r.issued_via || '')] || '',
    issue_state: ackAt ? 'acked' : issuedAt ? 'issued' : 'draft',
    etd,
    late_days: lateDays,
    /* 正数 = 工厂承诺比答应客户的还晚。这不是"再等等看"，是要当场处理的事。 */
    late_risk: lateDays !== null && lateDays > 0,
  };
}

async function listProduction(tenantId, quoteId) {
  return (await pool.query(
    `SELECT p.*, a.name AS supplier_name, o.etd
       FROM petinos.production_orders p
       LEFT JOIN petinos.accounts a ON a.id = p.supplier_id
       LEFT JOIN petin_core.orders o ON o.id = p.order_id
      WHERE p.quote_id = $1 AND p.tenant_id = $2
      ORDER BY p.id DESC`, [quoteId, tenantId])).rows.map(poShape);
}

/* db 默认是连接池，但事务里必须传 client —— 否则读到的是提交前的旧行，
   表现就是"接口返回 200、字段却是空的"，这种假成功比报错更难查。 */
async function productionOrderView(tenantId, id, db = pool) {
  const r = (await db.query(
    `SELECT p.*, a.name AS supplier_name, o.etd
       FROM petinos.production_orders p
       LEFT JOIN petinos.accounts a ON a.id = p.supplier_id
       LEFT JOIN petin_core.orders o ON o.id = p.order_id
      WHERE p.id = $1 AND p.tenant_id = $2`, [id, tenantId])).rows[0];
  return r ? poShape(r) : null;
}

async function productionOrderAssign(who, id, input = {}) {
  return tx(async client => {
    const p = (await client.query('SELECT * FROM petinos.production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!p) throw Object.assign(new Error('生产单不存在'), { status: 404 });
    const supplierId = String(input.supplier_id || '').trim();
    if (!supplierId) throw Object.assign(new Error('必须选择承接这张单的工厂'), { status: 400 });
    const sup = (await client.query('SELECT id, name FROM petinos.accounts WHERE id=$1 AND tenant_id=$2', [supplierId, who.tenantId])).rows[0];
    if (!sup) throw Object.assign(new Error('这家工厂不在你的供应商/客户档案里，请先在客户档案里建'), { status: 400 });
    if (p.issued_at && supplierId !== p.supplier_id) {
      throw Object.assign(new Error(`这张单已经发给「${p.supplier_id}」了，换工厂等于换供应商，不能原地改。先撤回发单再指派`), { status: 409, code: 'po_issued' });
    }
    await client.query(
      'UPDATE petinos.production_orders SET supplier_id=$3 WHERE id=$1 AND tenant_id=$2',
      [id, who.tenantId, supplierId]);
    if (input.supplier_order_id) {
      await client.query('UPDATE petinos.production_orders SET supplier_order_id=$3 WHERE id=$1 AND tenant_id=$2',
        [id, who.tenantId, String(input.supplier_order_id)]);
    }
    await recordEvent(client, 'production.supplier_assigned',
      { entity_type: 'production', entity_id: String(id), supplier_id: supplierId, supplier: sup.name },
      who.name, who.tenantId);
    return productionOrderView(who.tenantId, id, client);
  });
}

async function productionOrderIssue(who, id, input = {}) {
  return tx(async client => {
    const p = (await client.query('SELECT * FROM petinos.production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!p) throw Object.assign(new Error('生产单不存在'), { status: 404 });
    if (p.production_status === 'cancelled') throw Object.assign(new Error('已取消的生产单不能发工厂'), { status: 409 });
    if (p.issued_at) {
      throw Object.assign(new Error(`这张单已经在 ${String(p.issued_at).slice(0, 10)} 发给工厂了，不能重复发。要改内容请先撤回发单`), { status: 409, code: 'po_already_issued' });
    }
    if (!p.supplier_id) {
      throw Object.assign(new Error('还没定工厂，发不出去 —— 先指派承接这张单的工厂'), { status: 409, code: 'po_no_supplier' });
    }
    const via = String(input.issued_via || '').trim();
    if (!PO_ISSUE_VIA_LABEL[via]) {
      throw Object.assign(new Error(`发送方式只能是 邮件 / 微信 / 供应商门户 / 打印纸质 / 其它，收到的是「${via || '空'}」`), { status: 400, allowed: PO_ISSUE_VIA });
    }
    const today = (await client.query('SELECT current_date::text AS d')).rows[0].d;
    const issuedAt = isoDay(input.issued_at || today, '发单日期');
    if (issuedAt > today) throw Object.assign(new Error(`发单日期 ${issuedAt} 晚于今天 ${today}`), { status: 400 });
    /* created_at 从 pg 出来是 Date 对象，直接 String() 会得到 "Sat Oct 31 …" ——
       拿它跟 YYYY-MM-DD 比较永远是"早于"，把正常发单也拦了。走 localDay。 */
    const created = localDay(new Date(p.created_at));
    if (issuedAt < created) throw Object.assign(new Error(`发单日期 ${issuedAt} 早于这张生产单的创建日 ${created}`), { status: 400 });
    if (p.payment_status !== 'received' && !input.confirm_unpaid) {
      const why = p.payment_status === 'pending' ? '客户定金还没到账' : `收款状态是 ${p.payment_status}`;
      throw Object.assign(
        new Error(`${why}，默认不能发工厂 —— 发单就是让工厂备料。确实要先发，请勾选"定金未到账，仍发单"`),
        { status: 409, code: 'po_unpaid', payment_status: p.payment_status });
    }
    await client.query(
      'UPDATE petinos.production_orders SET issued_at=$3, issued_via=$4 WHERE id=$1 AND tenant_id=$2',
      [id, who.tenantId, issuedAt, via]);
    await recordEvent(client, 'production.issued', {
      entity_type: 'production', entity_id: String(id), supplier_id: p.supplier_id,
      issued_at: issuedAt, issued_via: via, payment_status: p.payment_status,
      unlocked_by_confirm: p.payment_status !== 'received',
    }, who.name, who.tenantId);
    return productionOrderView(who.tenantId, id, client);
  });
}

async function productionOrderAck(who, id, input = {}) {
  return tx(async client => {
    const p = (await client.query('SELECT * FROM petinos.production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, who.tenantId])).rows[0];
    if (!p) throw Object.assign(new Error('生产单不存在'), { status: 404 });
    if (!p.issued_at) {
      throw Object.assign(new Error('这张单还没发给工厂，不可能有回签 —— 先发单'), { status: 409, code: 'po_not_issued' });
    }
    const issued = String(p.issued_at).slice(0, 10);
    const today = (await client.query('SELECT current_date::text AS d')).rows[0].d;
    const ackAt = isoDay(input.factory_ack_at || today, '工厂回签日期');
    if (ackAt > today) throw Object.assign(new Error(`回签日期 ${ackAt} 晚于今天 ${today}`), { status: 400 });
    if (ackAt < issued) throw Object.assign(new Error(`回签日期 ${ackAt} 早于发单日期 ${issued}`), { status: 400 });
    /* 承诺交期必须给：这张单的全部目的就是把这句口头承诺落到库里。 */
    const commit = isoDay(input.commit_date, '工厂承诺交期');
    if (commit < ackAt) throw Object.assign(new Error(`承诺交期 ${commit} 早于回签日 ${ackAt} —— 不可能回签当天就说昨天能做完`), { status: 400 });
    await client.query(
      'UPDATE petinos.production_orders SET factory_ack_at=$3, commit_date=$4 WHERE id=$1 AND tenant_id=$2',
      [id, who.tenantId, ackAt, commit]);
    const etdRow = p.order_id
      ? (await client.query('SELECT etd FROM petin_core.orders WHERE id=$1 AND tenant_id=$2', [p.order_id, who.tenantId])).rows[0]
      : null;
    const etd = etdRow && etdRow.etd ? String(etdRow.etd).slice(0, 10) : null;
    const lateDays = etd ? Math.round((new Date(commit) - new Date(etd)) / 86400000) : null;
    await recordEvent(client, 'production.acked', {
      entity_type: 'production', entity_id: String(id), supplier_id: p.supplier_id,
      factory_ack_at: ackAt, commit_date: commit, etd, late_days: lateDays,
    }, who.name, who.tenantId);
    const view = await productionOrderView(who.tenantId, id, client);
    return { production: view, late_days: lateDays, late_risk: lateDays !== null && lateDays > 0 };
  });
}

async function restoreQuoteVersion(id, version, who) {
  return tx(async client => {
    const quote = (await client.query('SELECT * FROM petin_core.quotes WHERE id = $1 AND tenant_id = $2', [id, who.tenantId || 'tenant-demo'])).rows[0];
    if (!quote) throw Object.assign(new Error('quote not found'), { status: 404 });
    const old = (await client.query(
      'SELECT * FROM petinos.quote_versions WHERE quote_id = $1 AND version = $2 AND tenant_id = $3', [id, version, who.tenantId || 'tenant-demo']
    )).rows[0];
    if (!old) throw Object.assign(new Error(`version v${version} not found`), { status: 404 });
    if (quote.status === 'approved') {
      const hasOrder = (await client.query('SELECT 1 FROM petin_core.orders WHERE quote_id = $1 LIMIT 1', [id])).rowCount > 0;
      if (hasOrder) throw Object.assign(new Error('该报价已生成订单，不能直接回滚；请新建修订报价'), { status: 409 });
    }
    const snap = old.snapshot || {};
    if (!Array.isArray(snap.lines) || !snap.lines.length) {
      throw Object.assign(new Error('historical version has no lines'), { status: 409 });
    }
    const { lines, cost, revenue, margin } = calc(snap.lines);
    if (quote.status === 'pending_approval') {
      await client.query(`UPDATE petinos.approvals SET status='cancelled' WHERE entity_type='quote' AND entity_id=$1 AND status='pending'`, [id]);
    }
    await client.query(`SELECT petin_core.api_set_quote_status($1,'revising')`, [id]);
    const updated = await client.query(
      `SELECT petin_core.api_update_quote($1,$2,$3::char(3),$4,$5,$6,$7,$8::jsonb) AS version`,
      [id, snap.incoterm || quote.incoterm, snap.currency || quote.currency, cost, revenue, margin,
       snap.valid_until || quote.valid_until, JSON.stringify(lines)]
    );
    const newVersion = updated.rows[0].version;
    await saveQuoteTerms(client, id, snap.terms || {}, who);
    await saveQuoteLineDetails(client, id, snap.lines || [], who);
    await recordVersion(client, id, newVersion, cost, revenue, margin, {
      incoterm: snap.incoterm || quote.incoterm,
      currency: snap.currency || quote.currency,
      valid_until: snap.valid_until || quote.valid_until,
      lines: snap.lines || lines,
      terms: snap.terms || {},
      restored_from: version
    }, who.name, who.tenantId);
    await client.query(`UPDATE petinos.risk_alerts SET status='resolved', resolved_at=now() WHERE entity_type='quote' AND entity_id=$1 AND status='open'`, [id]);
    await recordEvent(client, 'quote.version_restored', {
      entity_type: 'quote', entity_id: id, restored_from: version, new_version: newVersion, total: revenue, margin
    }, who.name, who.tenantId);
    return { restoredFrom: version, newVersion, total: revenue, margin };
  });
}

async function runQuoteSkill(quoteId, tenantId = 'tenant-demo', who = null) {
  const skill = (await pool.query(`SELECT * FROM petinos.skills WHERE id = 'quote-pro'`)).rows[0];
  if (!skill) throw Object.assign(new Error('quote-pro skill missing'), { status: 404 });
  if (skill.status !== 'enabled') throw Object.assign(new Error('quote-pro skill is disabled'), { status: 409 });
  const detail = await quoteDetail(quoteId, tenantId);
  if (!detail) throw Object.assign(new Error('quote not found'), { status: 404 });

  const { quote, lines, check } = detail;
  const margin = Number(quote.margin_pct);
  const totalCost = Number(quote.cost_total);
  const targetPrice = totalCost / (1 - TARGET_MARGIN / 100);
  const priceGap = +Math.max(0, targetPrice - Number(quote.total)).toFixed(2);
  const checks = [
    { code: 'total_matches_lines', ok: Boolean(check?.total_matches_lines), detail: check?.total_matches_lines ? '总额与行项目一致' : '总额与行项目不一致' },
    { code: 'margin_target', ok: margin >= TARGET_MARGIN, detail: `毛利 ${margin}%，目标 ${TARGET_MARGIN}%` },
    { code: 'margin_floor', ok: margin >= FLOOR_MARGIN, detail: `底线 ${FLOOR_MARGIN}%` },
    { code: 'valid_until', ok: Boolean(quote.valid_until), detail: quote.valid_until ? `有效期 ${new Date(quote.valid_until).toISOString().slice(0, 10)}` : '缺少有效期' }
  ];
  const suggestions = [];
  if (margin < TARGET_MARGIN) {
    suggestions.push({
      action: 'raise_price',
      label: '提价到目标毛利',
      amount: priceGap,
      note: `在成本不变的情况下，总额需增加 $${priceGap.toFixed(2)} 才能达到 ${TARGET_MARGIN}%`
    });
  }
  if (margin < FLOOR_MARGIN) {
    suggestions.push({ action: 'request_exception', label: '申请毛利例外', note: '低于底线，必须走财务审批' });
  }
  suggestions.push({ action: 'verify_freight', label: '确认运费有效期', note: '海运报价 11/02 到期，提交前重算 CIF' });

  const output = {
    skill: 'quote-pro',
    quoteId,
    margin,
    targetMargin: TARGET_MARGIN,
    floorMargin: FLOOR_MARGIN,
    priceGap,
    checks,
    suggestions,
    riskCreated: margin < FLOOR_MARGIN ? 'margin_below_floor' : margin < TARGET_MARGIN ? 'margin_below_target' : null
  };

  await tx(async client => {
    // Attributed to the tenant, the person and their department. Without these
    // three the row says a skill ran but not on whose behalf — no cost
    // allocation, no per-department usage, no audit trail. `userId` may be
    // NULL for the header-based demo path, which is why the column is
    // nullable rather than defaulted to a made-up user.
    await client.query(
      `INSERT INTO petinos.agent_runs (id, skill_id, context, prompt_version, model, tokens_in, tokens_out, cost_cents, tool_calls, output, status, tenant_id, user_id, department_id)
       VALUES ($1,'quote-pro',$2,'rules-v1','rules',0,0,0,$3,$4,'done',$5,$6,$7)`,
      [crypto.randomUUID(), JSON.stringify({ quoteId }), JSON.stringify(['quote.compute', 'quote.check']), JSON.stringify(output),
       tenantId, who?.userId || null, who?.departmentId || null]
    );
    if (output.riskCreated) {
      await upsertRisk(
        client, 'quote', quoteId,
        output.riskCreated,
        margin < FLOOR_MARGIN ? 'high' : 'medium',
        margin < FLOOR_MARGIN
          ? `报价技能：毛利 ${margin}% 低于底线 ${FLOOR_MARGIN}%`
          : `报价技能：毛利 ${margin}% 低于目标 ${TARGET_MARGIN}%`
      );
    }
    await recordEvent(client, 'skill.quote_pro.run', { entity_type: 'quote', entity_id: quoteId, margin, priceGap }, 'agent:quote-pro', tenantId);
  });

  return output;
}

/* 传给导入流程的模型适配器：一个函数，同时带 provider/model 元信息，
 * 这样批次记录里能写清「这一批的列映射是谁判断的」。模型不可用时抛错，
 * 导入流程会退回纯规则并记下原因，不会因此整单失败。 */
const importLlm = Object.assign(
  (messages, opts) => llmChat(messages, opts),
  { provider: PROVIDER, model: PROVIDER === 'ollama' ? MODEL : PROVIDER === 'llamacpp' ? LLAMA_MODEL : CLOUD_MODEL }
);

async function llmChat(messages, { temperature = 0.3, maxTokens = 600, tools = null, toolChoice = null } = {}) {
  const started = Date.now();
  /* tools 用的是 OpenAI function-calling 的形状（三家都能吃）：
   *   [{type:'function', function:{name, description, parameters}}]
   * 不传时不带这个字段 —— 有些自建网关见到未知字段会 400，
   * 而纯文本场景（识别邮件、写草稿）本来就不需要工具。 */
  const toolBody = tools && tools.length ? { tools, ...(toolChoice ? { tool_choice: toolChoice } : {}) } : {};
  /* tokensIn / tokensOut 原样返回给调用方记账。
   * 之前这里只回 text，于是 agent_runs 里 tokens_in/tokens_out 永远是 0 ——
   * 用户问"这个智能体一次跑花多少"，答不出来。usage 各 provider 字段名不同，
   * 统一在这里归一，别让每个调用点各自猜。 */
  if (PROVIDER === 'ollama') {
    const res = await fetch(`${OLLAMA.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages, stream: false, think: false, options: { temperature, num_predict: maxTokens }, ...toolBody }),
      signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    const data = await res.json();
    const msg = data.message || {};
    return { text: msg.content || '', model: MODEL, provider: 'ollama', elapsedMs: Date.now() - started,
             tokensIn: Number(data.prompt_eval_count || 0), tokensOut: Number(data.eval_count || 0),
             toolCalls: agentNormalizeCalls(msg.tool_calls), rawMessage: msg };
  }
  if (PROVIDER === 'llamacpp') {
    const res = await fetch(`${LLAMA_BASE}/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.LLAMA_API_KEY ? { Authorization: `Bearer ${process.env.LLAMA_API_KEY}` } : {}) },
      body: JSON.stringify({ model: LLAMA_MODEL, messages, temperature, max_tokens: maxTokens, ...toolBody }),
      signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) throw new Error(`llama.cpp ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const msg = data.choices?.[0]?.message || {};
    return { text: msg.content || '', model: LLAMA_MODEL, provider: 'llamacpp', elapsedMs: Date.now() - started,
             tokensIn: Number(data.usage?.prompt_tokens || 0), tokensOut: Number(data.usage?.completion_tokens || 0),
             toolCalls: agentNormalizeCalls(msg.tool_calls), rawMessage: msg };
  }
  if (PROVIDER === 'openai' || PROVIDER === 'cloud') {
    if (!CLOUD_KEY) {
      const err = new Error('cloud key not configured: set OPENAI_API_KEY and MODEL_PROVIDER=openai, or use MODEL_PROVIDER=ollama');
      err.status = 503; throw err;
    }
    const res = await fetch(`${CLOUD_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CLOUD_KEY}` },
      body: JSON.stringify({ model: CLOUD_MODEL, messages, temperature, max_tokens: maxTokens, ...toolBody }),
      signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) throw new Error(`cloud ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const msg = data.choices?.[0]?.message || {};
    return { text: msg.content || '', model: CLOUD_MODEL, provider: 'openai', elapsedMs: Date.now() - started,
             tokensIn: Number(data.usage?.prompt_tokens || 0), tokensOut: Number(data.usage?.completion_tokens || 0),
             toolCalls: agentNormalizeCalls(msg.tool_calls), rawMessage: msg };
  }
  const err = new Error(`unsupported MODEL_PROVIDER=${PROVIDER}`); err.status = 501; throw err;
}

/* ══ 智能体：工具注册 / 多步循环 / 写操作闸门 ══════════════════════════
 *
 * 这一段解决的是"它到底算不算智能体"的问题。在此之前，模型只被调用一次、
 * 只返回一段文本：能写草稿，不能查库，也不能根据查到的结果改变下一步 ——
 * 也就是说，所有判断都在**调用它之前**由代码写死了，模型只是个更贵的模板。
 *
 * 三层的分工：
 *   1. 工具注册表：把"能查什么、能改什么"写成声明（JSON Schema），
 *      模型只看得到声明，看不到 SQL；
 *   2. 多步循环：模型可以连续调用工具，每一轮的结果回填给它，
 *      直到它自己说"做完了"或者撞到步数上限；
 *   3. 写操作闸门：读类工具立刻执行；写类工具**只登记不执行**，
 *      落到 agent_approvals 等人工点。外发（发信）不在这里开口子，
 *      仍然只能走 email_drafts 的 approved → send 路径。
 *
 * 为什么闸门按"读/写"分，而不是按工具逐个配 is_dangerous：
 *   二分法能让人一眼判断一个新工具该放哪边；一旦允许"这个写工具其实很安全"
 *   的例外，例外就会变多，最后没人说得清哪些会自动执行。
 */

/** 把各家的 tool_calls 归一成 [{id, name, args}]。
 * OpenAI 的 arguments 是 JSON 字符串，Ollama 直接给对象 —— 不归一，
 * 下游每次都要写两套分支，迟早在某一支上炸。 */
function agentNormalizeCalls(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  return raw.map((c, i) => {
    const fn = c.function || c;
    let args = fn.arguments ?? fn.parameters ?? {};
    if (typeof args === 'string') {
      try { args = JSON.parse(args || '{}'); } catch { args = {}; }
    }
    return { id: c.id || `call_${i}`, name: String(fn.name || ''), args: args && typeof args === 'object' ? args : {} };
  }).filter((c) => c.name);
}

const AGENT_TOOLS = [];
const agentTool = (t) => { AGENT_TOOLS.push(t); return t; };
const agentToolByName = (n) => AGENT_TOOLS.find((t) => t.name === n) || null;
function agentSchemas(only = null) {
  return AGENT_TOOLS
    .filter((t) => !only || !only.length || only.includes(t.name))
    .map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

/* ── 读类工具 ───────────────────────────────────────────────────────── */

agentTool({
  name: 'company_search',
  risk: 'read',
  description: '在企业库（GPI）中按关键词/国家搜公司，返回公司 id、名称、国家、类型、可信度、网站、可用联系人数。找目标客户的第一步。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '公司名关键词，可空；空表示不限' },
      country: { type: 'string', description: '两位国家代码，如 DE / GB / US，可空' },
      limit: { type: 'integer', description: '返回条数，默认 8，上限 20' }
    }
  },
  handler: async (a) => {
    const q = String(a.q || '').trim();
    const country = String(a.country || '').trim().toUpperCase();
    const limit = Math.max(1, Math.min(Number(a.limit || 8), 20));
    /* 排序用 confidence 不用 trust_score：后者在 gpi_index（同步出来的索引表），
       gpi_master 没有这一列。第一次跑这个工具时就是这里报的
       "column m.trust_score does not exist"，模型老老实实说了三遍同一个错 ——
       所以工具 SQL 的列名必须按真表来，不能照另一张表的印象写。 */
    const rows = (await pool.query(
      /* 联系人计数必须按**去重后的邮箱**算。gpi_contacts 里同一地址常有多行
         （不同来源各抓一遍），按行数算会把 2 个地址报成 5 个，模型据此写出
         「联系人最全，5 个可用邮箱」—— 数字是错的，而它没有任何办法知道。
         实测就踩到过：petsdeli 报 5 条，实际只有 b2b@ 和 anni@ 两个。 */
      `SELECT m.id, m.name, m.country_code, m.business_type, m.confidence, m.website,
              (SELECT count(DISTINCT lower(c.email))::int FROM petinos.gpi_contacts c
                WHERE c.company_id = m.id AND coalesce(c.email,'') <> ''
                  AND coalesce(c.email_status,'ok') = 'ok') AS usable_contacts
         FROM petinos.gpi_master m
        WHERE ($1 = '' OR m.name ILIKE '%'||$1||'%' OR coalesce(m.name_en,'') ILIKE '%'||$1||'%')
          AND ($2 = '' OR m.country_code = $2)
          AND (SELECT count(DISTINCT lower(c.email))::int FROM petinos.gpi_contacts c
                WHERE c.company_id = m.id AND coalesce(c.email,'') <> ''
                  AND coalesce(c.email_status,'ok') = 'ok') > 0
        ORDER BY m.confidence DESC NULLS LAST, m.name
        LIMIT $3`, [q, country, limit])).rows;
    return { count: rows.length, items: rows };
  }
});

agentTool({
  name: 'contact_find',
  risk: 'read',
  description: '按公司 id 找可用联系人邮箱。已退过信（永久失败）的地址会被自动排除，所以返回的都是能发的。',
  parameters: {
    type: 'object',
    properties: {
      company_id: { type: 'string', description: '公司 id，来自 company_search' },
      limit: { type: 'integer', description: '默认 3，上限 10' }
    },
    required: ['company_id']
  },
  handler: async (a, ctx) => {
    const limit = Math.max(1, Math.min(Number(a.limit || 3), 10));
    const rows = (await pool.query(
      /* 按邮箱去重：同一地址在 gpi_contacts 里有几行就返回几条，模型会当成
         「5 个联系人」。先去重再按"有姓名的优先"排序，返回值才与"能用几个地址"
         这件事对得上。 */
      `SELECT email, contact_name, contact_title FROM (
         SELECT DISTINCT ON (lower(x.email)) x.email, x.contact_name, x.contact_title, x.id
           FROM petinos.gpi_contacts x
          WHERE x.company_id = $1 AND coalesce(x.email,'') <> ''
            AND coalesce(x.email_status,'ok') = 'ok'
            AND NOT EXISTS (SELECT 1 FROM petinos.email_suppressions s
                             WHERE s.tenant_id = $2 AND s.email = lower(x.email) AND s.permanent)
          ORDER BY lower(x.email),
                   (CASE WHEN coalesce(x.contact_name,'') <> '' THEN 0 ELSE 1 END), x.id
       ) t
       ORDER BY (CASE WHEN coalesce(t.contact_name,'') <> '' THEN 0 ELSE 1 END), t.id
       LIMIT $3`, [String(a.company_id || ''), ctx.tenantId, limit])).rows;
    return { company_id: a.company_id, count: rows.length, items: rows };
  }
});

agentTool({
  name: 'suppression_check',
  risk: 'read',
  description: '检查一批邮箱是否在抑制名单里（退过信）。发开发信前应该先查，避免把信发给死地址。',
  parameters: {
    type: 'object',
    properties: {
      emails: { type: 'array', items: { type: 'string' }, description: '要检查的邮箱列表' }
    },
    required: ['emails']
  },
  handler: async (a, ctx) => {
    const list = (Array.isArray(a.emails) ? a.emails : []).map((s) => String(s).toLowerCase().trim())
      .filter((s) => s.includes('@')).slice(0, 50);
    if (!list.length) return { blocked: [], total: 0 };
    const rows = (await pool.query(
      `SELECT email, reason, smtp_code, permanent FROM petinos.email_suppressions
        WHERE tenant_id=$1 AND email = ANY($2::text[])`, [ctx.tenantId, list])).rows;
    const blockedSet = new Set(rows.filter((r) => r.permanent).map((r) => r.email));
    return {
      checked: list.length,
      blocked: rows.filter((r) => r.permanent),
      temporary: rows.filter((r) => !r.permanent),
      ok: list.filter((e) => !blockedSet.has(e))
    };
  }
});

agentTool({
  name: 'quote_find',
  risk: 'read',
  description: '查报价单。可按单号模糊查，或按状态列最新几条。返回单号、状态、币种、总额、毛利、有效期。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '单号关键词，可空' },
      status: { type: 'string', description: 'draft / sent / accepted / void，可空' },
      limit: { type: 'integer', description: '默认 5，上限 20' }
    }
  },
  handler: async (a, ctx) => {
    const q = String(a.q || '').trim();
    const status = String(a.status || '').trim();
    const limit = Math.max(1, Math.min(Number(a.limit || 5), 20));
    const rows = (await pool.query(
      `SELECT id, status, currency, total, margin_pct, valid_until, updated_at
         FROM petin_core.quotes
        WHERE tenant_id=$1
          AND ($2 = '' OR id ILIKE '%'||$2||'%')
          AND ($3 = '' OR status = $3)
        ORDER BY updated_at DESC LIMIT $4`, [ctx.tenantId, q, status, limit])).rows;
    return { count: rows.length, items: rows };
  }
});

agentTool({
  name: 'inbox_find',
  risk: 'read',
  description: '搜收件箱（主题/发件人）。返回来信 id、发件人、主题、分类、风险、状态。要打开某封信之前先用它定位。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '关键词，可空' },
      classify: { type: 'string', description: 'inquiry / complaint / payment / logistics / bounce 等，可空' },
      limit: { type: 'integer', description: '默认 8，上限 30' }
    }
  },
  handler: async (a, ctx) => {
    const q = String(a.q || '').trim();
    const classify = String(a.classify || '').trim();
    const limit = Math.max(1, Math.min(Number(a.limit || 8), 30));
    const rows = (await pool.query(
      `SELECT id, from_addr, subject, classify, risk_level, status,
              to_char(coalesce(received_at, created_at), 'YYYY-MM-DD HH24:MI') AS at
         FROM petinos.inbox_messages
        WHERE tenant_id=$1
          AND ($2 = '' OR subject ILIKE '%'||$2||'%' OR from_addr ILIKE '%'||$2||'%')
          AND ($3 = '' OR classify = $3)
        ORDER BY coalesce(received_at, created_at) DESC LIMIT $4`, [ctx.tenantId, q, classify, limit])).rows;
    return { count: rows.length, items: rows };
  }
});

/* ── 写类工具（登记，不执行）───────────────────────────────────────── */

agentTool({
  name: 'inbox_open',
  risk: 'read',
  description: '打开一封来信的全文（含已有的中文对照、风险原因、关联单号）。inbox_find 只给标题，要看内容再调这个。',
  parameters: {
    type: 'object',
    properties: {
      inbox_id: { type: 'string', description: '来信 id，来自 inbox_find' },
      chars: { type: 'integer', description: '正文截断长度，默认 3000，上限 8000' }
    },
    required: ['inbox_id']
  },
  handler: async (a, ctx) => {
    const id = String(a.inbox_id || '').trim();
    const chars = Math.max(500, Math.min(Number(a.chars || 3000), 8000));
    const m = (await pool.query(
      `SELECT id, from_addr, from_name, subject, subject_zh, classify, risk_level, risk_reasons,
              opportunity, language, status, quote_id, order_id,
              body_text, body_text_zh, to_char(coalesce(received_at, created_at), 'YYYY-MM-DD HH24:MI') AS at
         FROM petinos.inbox_messages WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id])).rows[0];
    if (!m) return { error: '没有这封来信', inbox_id: id };
    /* 正文可能很长（客户把整份 RFQ 贴进来），全给会把上下文吃光；
       中文对照优先给（业务员和模型都更好判断），没有才给原文。 */
    const body = String(m.body_text_zh || m.body_text || '').slice(0, chars);
    return {
      id: m.id, from: m.from_addr, from_name: m.from_name, at: m.at,
      subject: m.subject, subject_zh: m.subject_zh || '',
      classify: m.classify, risk_level: m.risk_level, risk_reasons: m.risk_reasons || [],
      opportunity: m.opportunity, language: m.language, status: m.status,
      quote_id: m.quote_id, order_id: m.order_id,
      body, body_truncated: String(m.body_text_zh || m.body_text || '').length > chars,
      has_zh: Boolean(m.body_text_zh)
    };
  }
});

agentTool({
  name: 'followup_due',
  risk: 'read',
  description: '查跟进任务：到期的、逾期的、或者某家客户名下的。回答"今天该跟进谁"用它。',
  parameters: {
    type: 'object',
    properties: {
      within_days: { type: 'integer', description: '未来几天内到期，默认 7；给 0 表示只看今天及以前（逾期+今日）' },
      include_undated: { type: 'boolean', description: '是否连"没设截止日"的任务一起列出来。默认 false —— 没截止日不等于今天就该做' },
      company_id: { type: 'string', description: '限定某家客户，可空' },
      limit: { type: 'integer', description: '默认 10，上限 30' }
    }
  },
  handler: async (a, ctx) => {
    const days = Math.max(0, Math.min(Number(a.within_days ?? 7), 90));
    const undated = a.include_undated === true;
    const companyId = String(a.company_id || '').trim();
    const limit = Math.max(1, Math.min(Number(a.limit || 10), 30));
    /* 没设截止日的任务**不算**"今天到期"。第一版把它一起算进去，
       问"今天有哪些到期的"，返回的第一条是"没有截止日期"—— 模型自己都
       在回答里补了一句"严格来说不算逾期"。那种模棱两可的清单没人敢照着干活。 */
    const rows = (await pool.query(
      `SELECT id, title, priority, status, company_id, source,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              CASE WHEN due_date IS NULL THEN NULL ELSE (due_date - current_date) END AS days_left
         FROM petinos.tasks
        WHERE tenant_id=$1 AND status='open'
          AND ($2 = '' OR company_id = $2)
          AND (($5::boolean AND due_date IS NULL) OR (due_date IS NOT NULL AND due_date <= current_date + $3::int))
        ORDER BY (due_date IS NULL), due_date, (CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END), created_at
        LIMIT $4`, [ctx.tenantId, companyId, days, limit, undated])).rows;
    const overdue = rows.filter((x) => x.days_left !== null && Number(x.days_left) < 0).length;
    return { count: rows.length, overdue, within_days: days, undated_included: undated, items: rows };
  }
});

agentTool({
  name: 'task_create',
  risk: 'write',
  description: '建一条跟进任务。写操作，需要人工在审批列表里确认后才会真正建。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: '任务标题，一句话' },
      detail: { type: 'string', description: '补充说明，可空' },
      priority: { type: 'string', description: 'low / normal / high，默认 normal' },
      due_date: { type: 'string', description: 'YYYY-MM-DD，可空' },
      company_id: { type: 'string', description: '关联客户 id，可空' }
    },
    required: ['title']
  },
  summarize: (a) => `建任务：${String(a.title || '').slice(0, 60)}`,
  handler: async (a, ctx) => {
    const id = 'task-' + crypto.randomUUID();
    const title = String(a.title || '').trim().slice(0, 200);
    if (!title) throw Object.assign(new Error('title required'), { status: 400 });
    const priority = ['low', 'normal', 'high'].includes(String(a.priority)) ? String(a.priority) : 'normal';
    const due = String(a.due_date || '').trim();
    /* run_id 必须是 NULL：tasks.run_id 的外键指向 automation_runs，
       而这里拿到的是 agent_runs 的 id —— 塞进去直接
       "violates foreign key constraint tasks_run_id_fkey"，
       而且是在审批执行阶段才炸（沙箱测试只批了草稿，没批任务，所以没拦住）。
       可追溯性改写到 detail 里：人能看见是哪一轮智能体、经谁批准建的。
       source='agent' 已经能把它们和手工任务、自动化任务分开。 */
    const trace = ctx.runId ? `\n\n[来源] 智能体运行 ${ctx.runId}` : '';
    await pool.query(
      `INSERT INTO petinos.tasks (id, tenant_id, title, detail, priority, due_date, company_id, source, run_id, owner_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'agent',NULL,$8)`,
      [id, ctx.tenantId, title, (String(a.detail || '').slice(0, 2000) + trace).trim(), priority,
       /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null,
       a.company_id ? String(a.company_id) : null, ctx.who?.name || 'agent']);
    return { task_id: id, title, priority, due_date: due || null };
  }
});

agentTool({
  name: 'outreach_draft',
  risk: 'write',
  description: '给某个联系人建一封开发信草稿（draft，不会自动发）。写操作，需要人工确认。确认后草稿进入「待确认」，仍要再点发送。',
  parameters: {
    type: 'object',
    properties: {
      to: { type: 'string', description: '收件人邮箱（先用 contact_find 拿到）' },
      subject: { type: 'string', description: '主题' },
      body_text: { type: 'string', description: '正文。不许编造价格/认证，缺的用 [待确认]' },
      company_id: { type: 'string', description: '所属公司 id，可空' },
      language: { type: 'string', description: 'en / de / fr 等，默认 en' }
    },
    required: ['to', 'subject', 'body_text']
  },
  summarize: (a) => `起草开发信给 ${String(a.to || '').slice(0, 60)}：${String(a.subject || '').slice(0, 40)}`,
  handler: async (a, ctx) => {
    const to = String(a.to || '').toLowerCase().trim();
    if (!to.includes('@')) throw Object.assign(new Error('to must be an email'), { status: 400 });
    /* 建草稿前再查一次抑制名单：模型可能是十几步之前拿到的地址，
       中间那封退信已经把它标死。闸门要查在"真正写库"的这一刻。 */
    const blocked = await suppressionBlock(ctx.tenantId, to);
    if (blocked) throw suppressionError(blocked);
    const id = 'draft-' + crypto.randomUUID();
    await pool.query(
      `INSERT INTO petinos.email_drafts (id, tenant_id, kind, ref_type, ref_id, to_addrs, subject, body_text, language, model, status)
       VALUES ($1,$2,'outreach','company',$3,$4,$5,$6,$7,'agent','draft')`,
      [id, ctx.tenantId, String(a.company_id || ''), to, String(a.subject || '').slice(0, 300),
       String(a.body_text || ''), String(a.language || 'en').slice(0, 12)]);
    return { draft_id: id, to, subject: a.subject, status: 'draft', note: '已建草稿，未发送；需要在「待确认」里再点发送' };
  }
});

agentTool({
  name: 'inbox_reply_draft',
  risk: 'write',
  description: '针对一封客户来信生成回信草稿（用客户来信的语言，带中文对照）。写操作，需要人工确认；确认后仍是草稿，要再点发送。',
  parameters: {
    type: 'object',
    properties: {
      inbox_id: { type: 'string', description: '来信 id，来自 inbox_find' },
      to_addrs: { type: 'string', description: '收件人，默认回给来信人，可空' },
      note: { type: 'string', description: '给回信补充的要求（例如"先报 MOQ，不要给价格"），可空' }
    },
    required: ['inbox_id']
  },
  summarize: (a) => `起草回信：来信 ${String(a.inbox_id || '').slice(0, 28)}`,
  handler: async (a, ctx) => {
    const id = String(a.inbox_id || '').trim();
    if (!id) throw Object.assign(new Error('inbox_id required'), { status: 400 });
    /* 不自己拼回信：直接复用人工路径里的 inboxDraftReply —— 它已经处理了
       "退信不许回"、"用客户语言"、"模型挂了也要落可编辑空稿"、"落 agent_runs"。
       在工具里另写一套，两条路径迟早在语言判断和抑制名单上分叉。 */
    const r = await inboxDraftReply(ctx.who || { tenantId: ctx.tenantId }, id,
      { to_addrs: a.to_addrs || '', note: a.note || '' });
    return { draft_id: r.draft?.id, to: r.draft?.to_addrs, subject: r.draft?.subject,
             status: 'draft', used_model: r.used_model, model_error: r.model_error || '',
             note: '已建回信草稿，未发送；到「待确认」里看一眼再发' };
  }
});

/* 系统提示里必须带今天日期。不带的话「3 天后到期」「上周那封询价」这类要求
   模型只能猜 —— 实测它干脆不填 due_date，任务建出来就没有到期日。 */
function agentSystem(agentId = null) {
  /* 角色化 system prompt：agentId 为空时是通用执行助理，否则按名册生成角色口吻 + 红线。
     文案在 lib/agent-roster.mjs 的 agentSystemPrompt（通用框架 + 角色专属）。 */
  return agentSystemPrompt(agentId);
}

/* ── CEO 编排：把子任务分派给领域 Agent ────────────────────────────────
 * 只有 CEO（名册里 role=orchestrator）能调。领域 Agent 用自己的角色 + 白名单
 * 跑一遍 agentRun，结论回传给 CEO 汇总。领域 Agent 的 tools 里没有 delegate，
 * 所以天然只能分派一层，不会无限递归。 */
agentTool({
  name: 'delegate',
  risk: 'read',
  description: '把子任务分派给领域 Agent（market/service/procurement/finance/legal/design），拿到它的结论后汇总。只有 CEO 能调用。',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: '领域 Agent id：market / service / procurement / finance / legal / design' },
      goal: { type: 'string', description: '给该 Agent 的子任务目标，一句话说清要它做什么、要什么结论' }
    },
    required: ['agent', 'goal']
  },
  summarize: (a) => `分派给 ${String(a.agent || '').slice(0, 20)}：${String(a.goal || '').slice(0, 40)}`,
  handler: async (a, ctx) => {
    if (!ctx.agentId || ctx.agentId !== 'ceo') {
      return { error: '只有 CEO 可以分派子任务给领域 Agent' };
    }
    const target = getAgent(a.agent);
    if (!target) return { error: `没有这个 Agent：${String(a.agent || '')}` };
    if (target.role === 'orchestrator') return { error: '不能分派给 CEO 自己' };
    const goal = String(a.goal || '').trim().slice(0, 2000);
    if (!goal) return { error: 'goal required' };
    /* 领域 Agent 用自己的角色 + 白名单跑（它们的 tools 里没有 delegate，天然防递归）。 */
    const run = await agentRun(ctx.who, goal, { agent: target.id, maxSteps: 4, tokenBudget: 30000 });
    return {
      agent: target.id, name: target.name,
      conclusion: run.final, steps: run.steps.length, stop_reason: run.stop_reason,
      approvals: run.approvals.length, run_id: run.run_id
    };
  }
});

/* ── 内容营销官：桥接 pet-content-pipeline 的 petpipe CLI ─────────────
 * content_status 是读（查生产状态，直接执行）；content_produce 是写（触发
 * 图文/视频生产，重操作，登记审批 → 人工批准后才真正调 petpipe）。 */
agentTool({
  name: 'content_status',
  risk: 'read',
  description: '查内容工厂（pet-content-pipeline）当前周/今日的生产状态：本周计划多少条、已生产多少、今日待发布什么。',
  parameters: {
    type: 'object',
    properties: {
      week: { type: 'string', description: 'ISO 周，如 2026-W45，可空（默认本周）' }
    }
  },
  handler: async (a) => {
    if (!fs.existsSync(PETPIPE_BIN)) return { error: `内容工厂不在 ${PETPIPE_HOME}（可设 PETPIPE_HOME 覆盖）` };
    try {
      const args = ['status'];
      if (a.week) args.push('--week', String(a.week));
      const out = execFileSync('bash', [PETPIPE_BIN, ...args], {
        encoding: 'utf8', timeout: 60000, cwd: PETPIPE_HOME, env: { ...process.env }
      });
      return { ok: true, output: String(out).slice(0, 4000) };
    } catch (e) {
      return { error: `查状态失败：${String(e.stderr || e.message || e).slice(0, 300)}` };
    }
  }
});

agentTool({
  name: 'content_produce',
  risk: 'write',
  description: '触发内容工厂生产图文（指定日期，默认今天）：文案 + 图片 + 视频 + 待发布文件夹。写操作，需人工审批；批准后才真正执行。',
  parameters: {
    type: 'object',
    properties: {
      date: { type: 'string', description: '生产日期 YYYY-MM-DD，可空（默认今天）' },
      week: { type: 'string', description: 'ISO 周，如 2026-W45，可空' }
    }
  },
  summarize: (a) => `生产图文内容${a.date ? `（${String(a.date).slice(0, 10)}）` : a.week ? `（${String(a.week).slice(0, 10)}）` : '（今天）'}`,
  handler: async (a) => {
    if (!fs.existsSync(PETPIPE_BIN)) return { error: `内容工厂不在 ${PETPIPE_HOME}（可设 PETPIPE_HOME 覆盖）` };
    const args = ['daily', '--produce'];
    if (a.date && /^\d{4}-\d{2}-\d{2}$/.test(String(a.date))) args.push('--date', String(a.date));
    if (a.week) args.push('--week', String(a.week));
    try {
      const out = execFileSync('bash', [PETPIPE_BIN, ...args], {
        encoding: 'utf8', timeout: 900000, cwd: PETPIPE_HOME, env: { ...process.env }
      });
      return { ok: true, output: String(out).slice(-4000) };
    } catch (e) {
      return { error: `生产失败：${String(e.stderr || e.message || e).slice(0, 300)}` };
    }
  }
});

/* ── 产品设计：设计大脑（品牌视觉/卖点/标题知识库）──────────────────
 * design_brain_query 读（设计前先查，确保风格/卖点一致，直接执行）；
 * design_brain_save 写（把新发现沉淀进知识库 = 进化，走审批）。 */
agentTool({
  name: 'design_brain_query',
  risk: 'read',
  description: '查设计大脑：品牌视觉 token、定位、语调、卖点库、标题模式。设计前先查它，确保风格/卖点与既有品牌一致。',
  parameters: {
    type: 'object',
    properties: {
      brand: { type: 'string', description: '品牌 id：globalpetindex / justforpetstore / podpaws / petin_platform / petin_wholesale / petinos，可空（全部）' },
      keyword: { type: 'string', description: '关键词过滤卖点/标题模式/语调，可空' }
    }
  },
  handler: async (a) => {
    try {
      return queryBrain({ brand: a.brand || '', keyword: a.keyword || '' });
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'design_brain_save',
  risk: 'write',
  description: '把新发现的设计规律沉淀进设计大脑（卖点/标题模式/语调/定位），让知识库进化。写操作，需人工审批；批准后才写入。',
  parameters: {
    type: 'object',
    properties: {
      brand: { type: 'string', description: '品牌 id：globalpetindex / justforpetstore / podpaws' },
      kind: { type: 'string', description: 'selling_point / title_pattern / tone / positioning' },
      text: { type: 'string', description: '要沉淀的内容（一句话，最好带出处）' }
    },
    required: ['brand', 'text']
  },
  summarize: (a) => `沉淀设计知识给 ${String(a.brand || '').slice(0, 20)}：${String(a.text || '').slice(0, 40)}`,
  handler: async (a) => {
    try {
      return saveBrainEntry(a);
    } catch (e) {
      throw Object.assign(new Error(String(e.message || e).slice(0, 300)), { status: e.status || 500 });
    }
  }
});

/* ── 市场情报简报：读情报站数据，生成结构化市场简报 ─────────────────
 * intel_feed 查最新情报、intel_stats 查体量/分类，配合已有的 company_search。 */
agentTool({
  name: 'intel_feed',
  risk: 'read',
  description: '查情报站最新情报（宠物行业新闻/市场/投资/展会等）。按分类过滤，返回标题、摘要、重要性、来源、关联公司。生成市场简报的原料。',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', description: '分类：news/market/investment/event/company_site 等，可空（全部）' },
      limit: { type: 'integer', description: '默认 10，上限 30' }
    }
  },
  handler: async (a) => {
    const category = String(a.category || '').trim();
    const limit = Math.max(1, Math.min(Number(a.limit || 10), 30));
    const rows = (await pool.query(
      `SELECT i.id, i.title, to_char(COALESCE(i.published_at,i.fetched_at),'MM-DD') AS at,
              i.summary, i.category, i.importance, i.language,
              s.name AS source_name, s.source_type,
              (SELECT c.name FROM petinos.intel_item_companies ic JOIN petinos.gpi_master c ON c.id=ic.company_id
                WHERE ic.item_id=i.id LIMIT 1) AS company_name
         FROM petinos.intel_items i JOIN petinos.intel_sources s ON s.id=i.source_id
        WHERE ($1 = '' OR i.category = $1)
        ORDER BY COALESCE(i.published_at,i.fetched_at) DESC LIMIT $2`, [category, limit])).rows;
    return { count: rows.length, items: rows };
  }
});

agentTool({
  name: 'intel_stats',
  risk: 'read',
  description: '查情报站统计：来源总数/活跃数、情报总数/近 7 天、分类分布。写市场简报前先看这个，掌握体量和覆盖面。',
  parameters: { type: 'object', properties: {} },
  handler: async () => {
    const s = (await pool.query(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active,
              count(*) FILTER (WHERE active AND last_status='error')::int AS errors
         FROM petinos.intel_sources`)).rows[0];
    const i = (await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE fetched_at >= now() - interval '7 days')::int AS week
         FROM petinos.intel_items`)).rows[0];
    const cats = (await pool.query(
      `SELECT category, count(*)::int AS n FROM petinos.intel_items GROUP BY category ORDER BY n DESC`)).rows;
    return { sources: s, items: i, categories: cats };
  }
});

/* ── 客服收件：触发 IMAP 拉取（幂等去重，收件巡航也在自动做这件事）──── */
agentTool({
  name: 'inbox_pull',
  risk: 'read',
  description: '从 IMAP 邮箱拉取最近的信件到收件箱（幂等去重，同一封不会重复进）。客服处理邮件前先拉一次，确保看到最新来信。IMAP 未配置会返回 503。',
  parameters: {
    type: 'object',
    properties: {
      limit: { type: 'integer', description: '拉取封数，默认 20，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    try {
      return await inboxPull(ctx.who || { tenantId: ctx.tenantId }, { limit: a.limit || 20 });
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

/* ── 采购：供应商 / 订单生产进度 / 出货安排 ───────────────────────── */
agentTool({
  name: 'supplier_find',
  risk: 'read',
  description: '查供应商档案（名称/国家/品类/认证/质量分/采购额/欠款）。找供应商、比价对象的第一步。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '供应商名/城市关键词，可空（全部）' },
      limit: { type: 'integer', description: '默认 30，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    try {
      const rows = await listSuppliers(pool, ctx.tenantId, { q: a.q || '', limit: a.limit || 30 });
      return { count: rows.length, items: rows };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'supplier_orders',
  risk: 'read',
  description: '查采购订单：单号、供应商、金额、已付/未付、交期、逾期天数、状态。生产进度/出货安排从这里查。',
  parameters: {
    type: 'object',
    properties: {
      supplier_id: { type: 'string', description: '供应商 id，可空（全部）' },
      status: { type: 'string', description: '订单状态，可空' },
      limit: { type: 'integer', description: '默认 20，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    try {
      const rows = await listSupplierOrders(pool, ctx.tenantId, { supplierId: a.supplier_id || '', status: a.status || '', limit: a.limit || 20 });
      return { count: rows.length, items: rows };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'shipment_find',
  risk: 'read',
  description: '查出货安排：船务单号、柜型、起运/目的港、ETD/ETA、状态、箱数/CBM/毛重。问「货什么时候出/到」用它。',
  parameters: {
    type: 'object',
    properties: {
      order_id: { type: 'string', description: '订单 id，可空' },
      status: { type: 'string', description: 'planning/booked/loaded/shipped/arrived 等，可空' },
      limit: { type: 'integer', description: '默认 20，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    const args = [ctx.tenantId];
    let where = 'tenant_id=$1';
    if (a.order_id) { args.push(String(a.order_id)); where += ` AND order_id=$${args.length}`; }
    if (a.status) { args.push(String(a.status)); where += ` AND status=$${args.length}`; }
    args.push(Math.min(Number(a.limit || 20), 100));
    const rows = (await pool.query(
      `SELECT id, shipment_no, order_id, mode, container_type, booking_no, carrier, pol, pod,
              to_char(etd,'YYYY-MM-DD') AS etd, to_char(eta,'YYYY-MM-DD') AS eta, status, packages, cbm, gross_weight
         FROM petinos.shipments WHERE ${where} ORDER BY COALESCE(etd, eta) DESC NULLS LAST LIMIT $${args.length}`,
      args)).rows;
    return { count: rows.length, items: rows };
  }
});

/* ── 财务：汇率 / 应收欠款 / 回款（收汇结汇 + 封控）────────────────── */
agentTool({
  name: 'fx_convert',
  risk: 'read',
  description: '汇率换算 + 汇率快照：CNY/USD/EUR/GBP/JPY 互换算，含汇率日期/来源/是否过期。收汇结汇、报价前先查。',
  parameters: {
    type: 'object',
    properties: {
      from: { type: 'string', description: '源币种，如 USD' },
      to: { type: 'string', description: '目标币种，如 CNY' },
      amount: { type: 'number', description: '金额，默认 1' }
    },
    required: ['from', 'to']
  },
  handler: async (a) => {
    try {
      if (!fxState.loaded) await loadFx();
      const from = normCcy(a.from, 'USD');
      const to = normCcy(a.to, BASE_CCY);
      const amount = Number(a.amount || 1);
      const rate = rateOf(from, to, fxState.rates);
      return { from, to, amount, rate, result: fxConvert(amount, from, to, fxState.rates),
               as_of: fxState.as_of, source: fxState.source, stale: isStale(fxState.as_of) };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'receivable_find',
  risk: 'read',
  description: '查应收/欠款：客户、订单、应收额、已收、欠款余额、账期、逾期天数。封控/催收前先查它。',
  parameters: {
    type: 'object',
    properties: {
      only_outstanding: { type: 'boolean', description: '只看有欠款的，默认 true' },
      limit: { type: 'integer', description: '默认 20，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    try {
      const r = await arDetail(ctx.who || { tenantId: ctx.tenantId }, { onlyOutstanding: a.only_outstanding !== false });
      return { count: r.items.length, truncated: r.truncated, items: r.items.slice(0, Math.min(Number(a.limit || 20), 100)) };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'receipt_find',
  risk: 'read',
  description: '查回款记录：到账金额、币种、方式（TT/LC/DP 等）、到账日、关联订单。对账/确认到账用。',
  parameters: {
    type: 'object',
    properties: {
      order_id: { type: 'string', description: '订单 id，可空' },
      limit: { type: 'integer', description: '默认 20，上限 100' }
    }
  },
  handler: async (a, ctx) => {
    const args = [ctx.tenantId];
    let where = 'tenant_id=$1';
    if (a.order_id) { args.push(String(a.order_id)); where += ` AND order_id=$${args.length}`; }
    args.push(Math.min(Number(a.limit || 20), 100));
    const rows = (await pool.query(
      `SELECT id, order_id, quote_id, company_id, amount, currency, method,
              to_char(received_at,'YYYY-MM-DD') AS received_at, reference, note
         FROM petinos.receipts WHERE ${where} ORDER BY received_at DESC LIMIT $${args.length}`, args)).rows;
    return { count: rows.length, items: rows };
  }
});

/* ── 法务：HS 编码 / 政策检索 / 合规台账 ─────────────────────────── */
agentTool({
  name: 'hs_lookup',
  risk: 'read',
  description: '查商品 HS 编码（6 位国际码 + 10 位中国申报码）。按品类查 hs_categories 映射，不编造。',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', description: '品类关键词，如「猫爬架」「毛绒玩具」' },
      limit: { type: 'integer', description: '默认 10，上限 50' }
    }
  },
  handler: async (a, ctx) => {
    try {
      const q = String(a.category || '').trim();
      const limit = Math.min(Number(a.limit || 10), 50);
      const rows = (await pool.query(
        `SELECT category_key, hs6, hs_national, label_zh, label_en, status, basis
           FROM petinos.hs_categories WHERE tenant_id=$1
             AND ($2='' OR category_key ILIKE '%'||$2||'%' OR label_zh ILIKE '%'||$2||'%' OR label_en ILIKE '%'||$2||'%')
           ORDER BY category_key LIMIT $3`, [ctx.tenantId, q, limit])).rows;
      return { count: rows.length, items: rows };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'policy_search',
  risk: 'read',
  description: '检索法务政策知识库（欧盟/美国/英国的产品测试认证、验厂标准），返回政策条目 + 来源。结论以法规/实验室为准。',
  parameters: {
    type: 'object',
    properties: {
      market: { type: 'string', description: 'EU / US / UK / 全球，可空' },
      category: { type: 'string', description: '品类：毛绒/电子/猫爬架/验厂 等，可空' },
      keyword: { type: 'string', description: '关键词，如 EN71 / REACH / 甲醛，可空' }
    }
  },
  handler: async (a) => {
    try {
      return searchPolicies({ market: a.market || '', category: a.category || '', keyword: a.keyword || '' });
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

agentTool({
  name: 'compliance_find',
  risk: 'read',
  description: '查合规台账：产品/测试要求/测试报告/验厂记录与到期提醒。问「这个产品测了什么、报告有没有过期」用它。',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', description: 'products / test_requirements / test_reports / factory_audits，可空（返回概览）' }
    }
  },
  handler: async (a, ctx) => {
    try {
      const kind = String(a.kind || '').trim();
      if (!kind) return await complianceOverview(ctx.tenantId);
      const tableMap = { products: 'compliance_products', test_requirements: 'test_requirements', test_reports: 'test_reports', factory_audits: 'factory_audits' };
      const t = tableMap[kind];
      if (!t) return { error: `kind 必须是 ${Object.keys(tableMap).join('/')}` };
      const rows = (await pool.query(`SELECT * FROM petinos.${t} WHERE tenant_id=$1 ORDER BY updated_at DESC LIMIT 30`, [ctx.tenantId])).rows;
      return { kind, count: rows.length, items: rows };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300) };
    }
  }
});

/* ── 产品设计：文生图（Draw Things/ComfyUI 优先，mock 兜底）────────── */
agentTool({
  name: 'image_generate',
  risk: 'write',
  description: '生成产品图（文生图）。优先 Draw Things(7860)/ComfyUI，不可用则 PIL mock 占位图。写操作需人工审批；批准后生成并返回图片路径。',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '图像提示词（英文，含主体/风格/构图）' },
      width: { type: 'integer', description: '默认 1024' },
      height: { type: 'integer', description: '默认 1024' }
    },
    required: ['prompt']
  },
  summarize: (a) => `生成产品图：${String(a.prompt || '').slice(0, 40)}`,
  handler: async (a) => {
    const prompt = String(a.prompt || '').trim();
    if (!prompt) throw Object.assign(new Error('prompt required'), { status: 400 });
    const width = Math.min(Math.max(Number(a.width || 1024), 256), 2048);
    const height = Math.min(Math.max(Number(a.height || 1024), 256), 2048);
    const dir = path.join(APP_ROOT, 'output', 'agent-images');
    const outPath = path.join(dir, `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
    try {
      const out = execFileSync('python3', [path.join(APP_ROOT, 'import', 'gen_image.py'), prompt, outPath, String(width), String(height)], {
        encoding: 'utf8', timeout: 360000, maxBuffer: 4 * 1024 * 1024
      });
      return JSON.parse(out.trim());
    } catch (e) {
      throw Object.assign(new Error('出图失败：' + String(e.stderr || e.message || e).slice(0, 300)), { status: 502 });
    }
  }
});

/** 登记一条待审批的写操作。 */
async function agentQueueApproval({ tenantId, runId, who, tool, args }) {
  const id = 'apr-' + crypto.randomUUID();
  const summary = tool.summarize ? tool.summarize(args) : `${tool.name}`;
  await pool.query(
    `INSERT INTO petinos.agent_approvals (id, tenant_id, run_id, tool, args, summary, risk, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)`,
    [id, tenantId, runId, tool.name, JSON.stringify(args || {}), String(summary).slice(0, 300),
     tool.risk === 'send' ? 'send' : 'write', who?.email || who?.name || 'agent']);
  return { approval_id: id, status: 'pending_approval', summary,
           note: '已提交人工审批，尚未执行。不要告诉用户这件事已经完成。' };
}

/** 多步执行。goal 是自然语言；返回 { final, steps, approvals, run_id, usage }。
 *
 * opts:
 *   maxSteps     步数上限（默认 6，上限 12）
 *   tools        只开放指定工具
 *   history      之前几轮的消息（多轮会话用），[{role, content, tool_calls, tool_call_id, name}]
 *   tokenBudget  本轮 token 预算（默认 60000），超了就停，别把一次点击烧成一张账单
 */
async function agentRun(who, goal, opts = {}) {
  const text = String(goal || '').trim();
  if (!text) throw Object.assign(new Error('goal required'), { status: 400 });
  const maxSteps = Math.max(1, Math.min(Number(opts.maxSteps || 6), 12));
  const tokenBudget = Math.max(5000, Math.min(Number(opts.tokenBudget || 60000), 300000));
  /* 角色：opts.agent 指定名册里的 Agent。工具白名单优先用 opts.tools（显式传入，
     含空数组=无工具），其次从角色推断，都不给则全部工具。 */
  const agentId = opts.agent ? String(opts.agent) : null;
  const only = Array.isArray(opts.tools) ? opts.tools.map(String) : agentToolWhitelist(agentId);
  const schemas = agentSchemas(only);
  if (!schemas.length) throw Object.assign(new Error('没有可用工具'), { status: 500 });

  const runId = 'run-' + crypto.randomUUID();
  /* 历史只截最近 20 条：再长的对话里，前面的工具结果早已被结论吸收，
     留着只会每轮重复计费（而且 tool 消息必须紧跟对应 assistant，截断要成对，
     见 agentThreadHistory 的实现）。 */
  const history = Array.isArray(opts.history) ? opts.history.slice(-20) : [];
  const messages = [{ role: 'system', content: agentSystem(agentId) }, ...history, { role: 'user', content: text.slice(0, 2000) }];
  const steps = [], approvals = [], execLog = [];
  const seen = new Map();          // 指纹 → 已出现次数
  let tokensIn = 0, tokensOut = 0, model = 'rules', final = '', stopReason = 'max_steps';

  for (let i = 0; i < maxSteps; i++) {
    /* 预算检查放在调用**之前**：token 已经花掉了再判断就晚了。 */
    if (tokensIn + tokensOut > tokenBudget) { stopReason = 'budget'; break; }

    const llm = await llmChat(messages, { temperature: 0.2, maxTokens: 900, tools: schemas, toolChoice: 'auto' });
    tokensIn += llm.tokensIn || 0; tokensOut += llm.tokensOut || 0; model = llm.model || model;
    const calls = llm.toolCalls || [];
    if (!calls.length) {
      final = String(llm.text || '').trim();
      /* 收尾这句必须进 messages：它是这一轮的结论，也是下一轮的上下文。
         不落的话，多轮对话里模型看不到自己上一轮说了什么 —— 实测表现是
         第二轮会把第一轮的总结原样再念一遍（因为它以为那是用户说的）。 */
      messages.push({ role: 'assistant', content: final });
      steps.push({ step: i + 1, type: 'answer' });
      stopReason = 'answered';
      break;
    }
    /* 把带 tool_calls 的 assistant 消息原样回填。不回填，下一轮模型会以为
       自己从没调用过工具，于是把同一件事再做一遍 —— 这是多步循环最常见的
       死循环来源（每次都新建同名草稿）。 */
    messages.push(llm.rawMessage || {
      role: 'assistant', content: llm.text || '',
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }))
    });

    for (const c of calls) {
      const tool = agentToolByName(c.name);
      const key = agentCallKey(c.name, c.args || {});
      const { times, blocked } = agentDupVerdict(seen, key);
      let result;
      if (!tool) {
        result = { error: `没有这个工具：${c.name}` };
      } else if (blocked) {
        /* 第三次同样的调用：不执行，直接把"别再试"告诉模型。
           执行了也只是再返回一遍同样的东西，还会继续鼓励它再试第四次。 */
        result = { error: '这次调用与前面完全相同，返回不会变。换关键词、换工具，或者直接给结论。' };
      } else if (tool.risk === 'read') {
        try { result = await tool.handler(c.args || {}, { tenantId: who.tenantId, who, runId, agentId }); }
        catch (e) { result = { error: String(e.message || e).slice(0, 300) }; }
      } else {
        try { result = await agentQueueApproval({ tenantId: who.tenantId, runId, who, tool, args: c.args || {} }); }
        catch (e) { result = { error: String(e.message || e).slice(0, 300) }; }
        if (result.approval_id) approvals.push({ id: result.approval_id, tool: c.name, summary: result.summary });
      }
      execLog.push({ tool: c.name, risk: tool?.risk || 'unknown', ok: !result?.error });
      steps.push({ step: i + 1, type: 'tool', tool: c.name, risk: tool?.risk || 'unknown',
                   args: c.args || {}, ok: !result?.error, dup: blocked,
                   result_preview: JSON.stringify(result).slice(0, 400) });
      messages.push({ role: 'tool', tool_call_id: c.id, name: c.name, content: JSON.stringify(result).slice(0, 6000) });
    }
  }

  await logAgentRun({
    tenantId: who.tenantId, who, skill: 'agent-loop', model,
    tokensIn, tokensOut,
    toolCalls: ['agent.loop', ...execLog.map((e) => 'agent.' + e.tool)],
    context: { goal: text.slice(0, 500), max_steps: maxSteps, token_budget: tokenBudget,
               thread_id: opts.threadId || '', tools: schemas.map((s) => s.function.name) },
    /* steps 也要落：会话界面里每个回答下面要能展开"这一轮到底调了什么"。
       只存数量的话，事后想知道"它凭什么这么说"就无从查起。
       output 是 text 列，整段 JSON 字符串（与既有实现一致，别改成 jsonb）。 */
    output: { final: final.slice(0, 2000), stop_reason: stopReason, approvals: approvals.length,
              steps: steps.length, steps_list: steps },
    status: final ? 'done' : 'incomplete',
    runId
  });

  return { run_id: runId, goal: text, final, steps, approvals, stop_reason: stopReason,
           /* transcript 只给会话落库用（assistant/tool 那些消息），不返回给前端：
              里面有整段工具返回，前端已经有 steps 摘要了。 */
           transcript: messages.slice(1 + history.length + 1),
           usage: { tokens_in: tokensIn, tokens_out: tokensOut, model, steps: steps.length, token_budget: tokenBudget } };
}

/* ══ 多轮会话 ══════════════════════════════════════════════════════════
 *
 * 一句话跑一次的形态无法接话："再给第二家也建一封"这句话的前提是
 * 它记得上一轮查到了哪几家。历史落在 agent_thread_msgs，每轮把它拼回 messages。
 *
 * 拼接有两个坑，都不是可选的：
 *   1. **必须按 user 消息切轮**。从中间切会让 tool 消息失去对应的
 *      assistant.tool_calls，OpenAI 兼容层会直接 400（DeepSeek 报
 *      "tool must be a response to a preceding message with tool_calls"）；
 *   2. **只取最近几轮**。全量拼回去，token 每轮翻倍，第三步就超预算。
 */
async function agentThreadHistory(threadId, tenantId, maxTurns = 3) {
  const rows = (await pool.query(
    `SELECT role, content, tool_calls, tool_call_id, tool_name
       FROM petinos.agent_thread_msgs WHERE tenant_id=$1 AND thread_id=$2 ORDER BY seq`,
    [tenantId, threadId])).rows;
  const starts = rows.map((r, i) => (r.role === 'user' ? i : -1)).filter((i) => i >= 0);
  const from = starts.length > maxTurns ? starts[starts.length - maxTurns] : 0;
  return rows.slice(from).map((r) => {
    if (r.role === 'tool') {
      return { role: 'tool', tool_call_id: r.tool_call_id, name: r.tool_name, content: String(r.content || '').slice(0, 4000) };
    }
    if (r.role === 'assistant' && r.tool_calls) {
      return { role: 'assistant', content: r.content || '', tool_calls: r.tool_calls };
    }
    if (r.role === 'assistant') return { role: 'assistant', content: String(r.content || '').slice(0, 4000) };
    return { role: 'user', content: String(r.content || '').slice(0, 4000) };
  });
}

async function agentThreadNew(who, title = '') {
  const id = 'thr-' + crypto.randomUUID();
  const t = String(title || '').slice(0, 120);
  await pool.query(
    `INSERT INTO petinos.agent_threads (id, tenant_id, title, created_by) VALUES ($1,$2,$3,$4)`,
    [id, who.tenantId, t, who.email || who.name || '']);
  return { id, title: t, turns: 0 };
}

async function agentThreadList(who) {
  const rows = (await pool.query(
    `SELECT id, title, turns, last_run_id, created_at, updated_at FROM petinos.agent_threads
      WHERE tenant_id=$1 ORDER BY updated_at DESC LIMIT 50`, [who.tenantId])).rows;
  return { items: rows };
}

async function agentThreadGet(who, id) {
  const t = (await pool.query(
    `SELECT * FROM petinos.agent_threads WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id])).rows[0];
  if (!t) throw Object.assign(new Error('会话不存在'), { status: 404 });
  /* 界面上只给 user 和**最终结论**两类。
     模型在工具调用之间会插一句旁白（"我先搜一下…"），那是给模型自己看的过渡语；
     逐句都渲染成气泡，一轮对话就变成十几条碎句，人找不到结论在哪。
     判据很直接：assistant 的下一条如果是 tool，它就是旁白，不是结论。
     工具那条原始 JSON 也不给人看 —— 界面上的 steps 表已经把它讲清楚了。 */
  const allMsgs = (await pool.query(
    `SELECT seq, role, content, created_at, run_id FROM petinos.agent_thread_msgs
      WHERE tenant_id=$1 AND thread_id=$2 ORDER BY seq`, [who.tenantId, id])).rows;
  const msgs = allMsgs.filter((m, i) => {
    if (m.role === 'user') return true;
    if (m.role !== 'assistant') return false;
    const next = allMsgs[i + 1];
    return !(next && next.role === 'tool');
  });
  const aprs = (await pool.query(
    `SELECT a.* FROM petinos.agent_approvals a
      WHERE a.tenant_id=$1 AND a.run_id IN (
        SELECT DISTINCT run_id FROM petinos.agent_thread_msgs WHERE tenant_id=$1 AND thread_id=$2 AND run_id <> '')
      ORDER BY a.created_at DESC LIMIT 50`, [who.tenantId, id])).rows;
  const runs = (await pool.query(
    `SELECT id, model, tokens_in, tokens_out, tool_calls, status, created_at, output
       FROM petinos.agent_runs
      WHERE id IN (SELECT DISTINCT run_id FROM petinos.agent_thread_msgs
                    WHERE tenant_id=$1 AND thread_id=$2 AND run_id <> '')
      ORDER BY created_at`, [who.tenantId, id])).rows;
  return { thread: t, messages: msgs, approvals: aprs, runs };
}

async function agentThreadSay(who, id, message, opts = {}) {
  const text = String(message || '').trim();
  if (!text) throw Object.assign(new Error('message required'), { status: 400 });
  const t = (await pool.query(
    `SELECT * FROM petinos.agent_threads WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id])).rows[0];
  if (!t) throw Object.assign(new Error('会话不存在'), { status: 404 });

  const history = await agentThreadHistory(id, who.tenantId);
  const run = await agentRun(who, text, {
    history, threadId: id, maxSteps: opts.maxSteps, tokenBudget: opts.tokenBudget,
    agent: opts.agent
  });

  /* 落库顺序：先 user，再它这一轮追加的 assistant/tool。
     seq 用 max+1 递增（唯一约束在 (thread_id, seq) 上）。 */
  let seq = Number((await pool.query(
    `SELECT coalesce(max(seq),0)::int AS m FROM petinos.agent_thread_msgs WHERE thread_id=$1`, [id])).rows[0].m);
  const rows = [{ role: 'user', content: text }, ...(run.transcript || [])];
  for (const m of rows) {
    seq += 1;
    await pool.query(
      `INSERT INTO petinos.agent_thread_msgs
         (thread_id, tenant_id, seq, role, content, tool_calls, tool_call_id, tool_name, run_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, who.tenantId, seq, m.role, String(m.content || ''),
       m.tool_calls ? JSON.stringify(m.tool_calls) : null,
       m.tool_call_id || '', m.name || '', run.run_id]);
  }
  await pool.query(
    `UPDATE petinos.agent_threads
        SET turns = turns + 1, last_run_id = $3, updated_at = now(),
            title = CASE WHEN title = '' THEN $4 ELSE title END
      WHERE tenant_id=$1 AND id=$2`,
    [who.tenantId, id, run.run_id, text.slice(0, 60)]);

  const { transcript, ...out } = run;   // transcript 已落库，不回前端
  return out;
}

async function agentApprovalList(who, status = 'pending') {
  const st = ['pending', 'approved', 'rejected', 'executed', 'failed'].includes(status) ? status : 'pending';
  const rows = (await pool.query(
    `SELECT * FROM petinos.agent_approvals WHERE tenant_id=$1 AND status=$2
      ORDER BY created_at DESC LIMIT 100`, [who.tenantId, st])).rows;
  const counts = (await pool.query(
    `SELECT count(*) FILTER (WHERE status='pending')::int AS pending,
            count(*) FILTER (WHERE status='executed')::int AS executed
       FROM petinos.agent_approvals WHERE tenant_id=$1`, [who.tenantId])).rows[0] || {};
  return { items: rows, status: st, counts };
}

/** 批准/拒绝。批准时**在这里**才真正执行写操作。 */
/* 审批执行专用：**一定另开一条连接**，绝不复用请求手里那条。
 *
 * 为什么不能用 tx()：tx() 在有请求上下文时会就地复用已设租户的连接，
 * 而全局 `pool` 是个代理（有上下文时路由到同一条连接）。于是审批里"调用工具"
 * 这一步其实跑在请求事务里 —— 工具一失败（外键、类型、约束），整个事务进入
 * aborted 状态，接下来那句"把状态写成 executed/failed"直接吃到 25P02
 * 「current transaction is aborted」，把真实错误盖掉，同时把 approved 一起回滚。
 * 表现出来就是：点批准 → 报一句看不懂的 25P02 → 审批单还是 pending。
 *
 * 所以三件事必须分三笔独立事务：翻状态、执行、记账。
 * 执行那笔失败只回滚它自己写的数据，"失败"这个事实仍然要落库。
 */
async function agentIsolatedTx(tenantId, fn) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    /* 无论 RLS_ENFORCE 开关如何都要设：agent_approvals 的策略是 fail-closed，
       没设上下文时 current_tenant() 为空，一行都看不见（连自己的审批单都查不到）。 */
    if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, false)", [String(tenantId)]);
    /* 让工具里的 pool.query 落到这条连接上（工具本身不用改）：
       rlsBox 里的 client 就是 heldClient() 的取值来源。 */
    const out = await rlsBox.run({ client }, () => fn(client));
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await client.query("SELECT set_config('app.tenant_id', '', false)").catch(() => {});
    client.release();
  }
}

async function agentDecide(who, id, action, input = {}) {
  if (!['approve', 'reject'].includes(action)) throw Object.assign(new Error('action must be approve|reject'), { status: 400 });
  const operator = who.email || who.name || 'unknown';

  /* ── 第一笔：状态翻转（pending → approved / rejected）───────────────
     这一步提交了才算"人已经批准"，之后的执行失败也改不掉这个事实。 */
  const plan = await agentIsolatedTx(who.tenantId, async (client) => {
    const row = (await client.query('SELECT * FROM petinos.agent_approvals WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [who.tenantId, id])).rows[0];
    if (!row) throw Object.assign(new Error('审批单不存在'), { status: 404 });
    if (row.status !== 'pending') throw Object.assign(new Error(`这条已经处理过（${row.status}）`), { status: 409 });

    if (action === 'reject') {
      await client.query(
        `UPDATE petinos.agent_approvals SET status='rejected', decided_by=$3, decided_at=now() WHERE tenant_id=$1 AND id=$2`,
        [who.tenantId, id, operator]);
      return { done: { id, status: 'rejected' } };
    }

    /* 人工可以在批准时改参数（模型写的标题太长、收件人挑错了，改掉比驳回快）。
       改过就落进 args，执行用改后的。 */
    const args = input.args && typeof input.args === 'object' ? input.args : row.args;
    const tool = agentToolByName(row.tool);
    if (!tool) throw Object.assign(new Error(`工具 ${row.tool} 已不存在，无法执行`), { status: 409 });
    await client.query(
      `UPDATE petinos.agent_approvals SET status='approved', decided_by=$3, decided_at=now(), args=$4
        WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id, operator, JSON.stringify(args)]);
    return { row, args, tool };
  });
  if (plan.done) return plan.done;

  /* ── 第二笔：执行（独立事务，失败只回滚它写下的东西）─────────────── */
  let result = null, error = '';
  try {
    result = await agentIsolatedTx(who.tenantId, () =>
      plan.tool.handler(plan.args, { tenantId: who.tenantId, who, runId: plan.row.run_id }));
  } catch (e) { error = String((e && e.message) || e).slice(0, 300); }

  /* ── 第三笔：记账（再来一条独立事务，绝不能用被污染的那条）───────── */
  await agentIsolatedTx(who.tenantId, (client) =>
    client.query(
      `UPDATE petinos.agent_approvals SET status=$3, result=$4, error=$5, executed_at=now()
        WHERE tenant_id=$1 AND id=$2`,
      [who.tenantId, id, error ? 'failed' : 'executed', result ? JSON.stringify(result) : null, error]));

  if (error) throw Object.assign(new Error('执行失败：' + error), { status: 502 });
  return { id, status: 'executed', result };
}


async function explainQuote(id, tenantId = 'tenant-demo') {
  const detail = await quoteDetail(id, tenantId);
  if (!detail) return null;
  const prompt = `你是 PetInOS 的外贸报价助手。只根据下面的数据解释，不要编造。用三句话说明：为什么毛利是这个水平、最大成本项、下一步建议。\n\n${JSON.stringify({ quote: detail.quote, lines: detail.lines, check: detail.check, evidence: detail.evidence }, null, 2)}`;
  return llmChat([{ role: 'user', content: prompt }], { temperature: 0.4, maxTokens: 400 });
}

async function draftWithModel(kind, context) {
  const allowed = {
    inquiry_reply: '根据询盘上下文写一封 120 词以内的英文首响；信息不足时先问 3–5 个问题，不编造价格/认证。',
    email: '根据上下文写一封 100 词以内的英文开发信；只用一个 CTA，不虚构客户案例；没有的内容用 [confirm]。',
    meeting_minutes: '根据上下文写英文会议纪要：Attendees / Decisions / Open issues / Actions + owner + due date。'
  };
  if (!allowed[kind]) { const e = new Error('kind must be inquiry_reply|email|meeting_minutes'); e.status = 400; throw e; }
  const prompt = `你是 PetInOS 外贸智能体。${allowed[kind]}\n只使用下面的上下文；缺信息用 [missing] 标出，不要编造。\n\n${JSON.stringify(context || {}, null, 2)}`;
  return llmChat([{ role: 'system', content: 'You are a rigorous foreign-trade assistant. Never invent prices, certifications or customer references.' }, { role: 'user', content: prompt }], { temperature: 0.4, maxTokens: 700 });
}

async function enterpriseCards(url) {
  const q = (url.searchParams.get('q') || '').trim();
  const country = (url.searchParams.get('country') || '').trim().toUpperCase();
  const type = (url.searchParams.get('type') || '').trim();
  const limit = Math.min(Number(url.searchParams.get('limit') || 24), 60);
  const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);
  const where = `WHERE ($1 = '' OR to_tsvector('simple', search_text) @@ plainto_tsquery('simple', $1) OR name ILIKE '%' || $1 || '%')
                   AND ($2 = '' OR country_code = $2)
                   AND ($3 = '' OR business_type = $3)`;
  const rows = (await pool.query(
    `SELECT id, name, name_en, name_local, country, country_code, city, business_type, business_type_label,
            categories, website, confidence, source_count, has_email, has_phone, quality_flags,
            (SELECT count(*) FROM petinos.intel_item_companies ic WHERE ic.company_id = gpi_master.id) AS intel_count
     FROM petinos.gpi_master ${where}
     ORDER BY confidence DESC NULLS LAST, source_count DESC, name
     LIMIT $4 OFFSET $5`, [q, country, type, limit, offset]
  )).rows;
  const total = (await pool.query(`SELECT count(*)::int AS n FROM petinos.gpi_master ${where}`, [q, country, type])).rows[0].n;
  return { items: rows, total, limit, offset };
}

/* ── 权益 / 套餐矩阵（官网 entitlements.py 本地版，不依赖 GPI tier）────
   两条硬规则：data.export 永远 false；quota=-1 才是无限（不用 999999 哨兵）。 */
const PLAN_MATRIX = Object.freeze({
  free:       { workspace: true, geo: false, crm: false, quotes: false, suppliers: false,
                lists_max: 3, search_daily: 30, inquiries_monthly: 3, leads: 5 },
  monthly:    { workspace: true, geo: true,  crm: false, quotes: true,  suppliers: false,
                lists_max: 100, search_daily: 600, inquiries_monthly: 1000, leads: 1000 },
  annual:     { workspace: true, geo: true,  crm: true,  quotes: true,  suppliers: true,
                lists_max: -1, search_daily: -1, inquiries_monthly: -1, leads: -1 },
  enterprise: { workspace: true, geo: true,  crm: true,  quotes: true,  suppliers: true,
                lists_max: -1, search_daily: -1, inquiries_monthly: -1, leads: -1 },
});
const QUOTA_KEYS = Object.freeze({ lists: 'lists.max', search: 'catalog.search.daily', inquiries: 'inquiries.monthly' });
const QUOTA_PERIOD = Object.freeze({ 'lists.max': 'total', 'catalog.search.daily': 'day', 'inquiries.monthly': 'month' });
function entitlementPeriod(kind) {
  const d = new Date();
  if (kind === 'day') return d.toISOString().slice(0, 10);
  if (kind === 'month') return d.toISOString().slice(0, 7);
  return 'all';
}
async function tenantPlan(tenantId) {
  const r = (await pool.query('SELECT plan FROM petinos.entitlement_grants WHERE tenant_id=$1', [tenantId])).rows[0];
  return r ? r.plan : 'free';
}
/* 单一判定点：任何功能门禁都调这里，不在前端或各路由里各写一遍。 */
async function resolveEntitlement(tenantId, key) {
  const plan = await tenantPlan(tenantId);
  const m = PLAN_MATRIX[plan] || PLAN_MATRIX.free;
  if (key === 'data.export') return { allow: false, plan, quota: 0, period: null, reason: 'data.export is never granted' };
  const quotaKey = QUOTA_KEYS[key];
  if (quotaKey) {
    const cap = m[key === 'lists' ? 'lists_max' : key === 'search' ? 'search_daily' : 'inquiries_monthly'];
    const periodKind = QUOTA_PERIOD[quotaKey];
    if (cap === -1) return { allow: true, plan, quota: -1, remaining: -1, period: periodKind };
    const pk = entitlementPeriod(periodKind);
    const usedRow = (await pool.query(
      'SELECT used FROM petinos.entitlement_usage WHERE tenant_id=$1 AND quota_key=$2 AND period_key=$3',
      [tenantId, quotaKey, pk])).rows[0];
    const used = usedRow ? usedRow.used : 0;
    return { allow: used < cap, plan, quota: cap, used, remaining: Math.max(0, cap - used), period: periodKind };
  }
  const allow = m[key] === true;
  return { allow, plan, quota: null, period: null };
}

/* ── 采购流程辅助（官网 procurement.py 本地版）───────────────────────── */
/* 内容哈希：审批锁定的是"这一版内容"。discovery/plan/quotes 任何一处改动，
   哈希都会变，旧审批自动失效 —— 与官网 content_hash 的约束一致。 */
/* discovery（供应商搜索结果）是过程数据，不进哈希 —— 否则"搜一次"就让
   刚拿到的审批哈希失效，用户永远审批不过。真正要锁定的是人做出的决定：
   选定的采购计划与报价。 */
function procurementHash(t) {
  return crypto.createHash('sha256').update(JSON.stringify({
    request_text: t.request_text, market: t.market || '',
    /* numeric 列从 PG 读出来是 "20000.00" 字符串，建单时传的是数字 20000。
       不归一的话，同一份内容算出的哈希永远不同 → 审批必 409。 */
    budget_amount: t.budget_amount == null ? null : Number(t.budget_amount), category: t.category || '',
    constraints: t.constraints || {},
    buying_plan: t.buying_plan || [], quotes: t.quotes || []
  })).digest('hex');
}
async function procurementAudit(tenantId, taskId, actor, eventType, details = {}) {
  await pool.query(
    `INSERT INTO petinos.procurement_audit (tenant_id,task_id,actor,event_type,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [tenantId, taskId, actor || '', eventType, JSON.stringify(details)]);
}
/* 从本地企业库发现候选供应商。q 走全文+LIKE，与 /api/enterprises 同源；
   不查外站、不发信。 */
async function procurementDiscover(q, country, limit = 12) {
  const rows = (await pool.query(
    `SELECT id::text, name, name_en, country, country_code, city, business_type,
            categories, website, confidence, has_email
       FROM petinos.gpi_master
      WHERE ($1='' OR to_tsvector('simple', search_text) @@ plainto_tsquery('simple',$1)
                      OR name ILIKE '%'||$1||'%')
        AND ($2='' OR country_code=$2)
      ORDER BY confidence DESC NULLS LAST, source_count DESC
      LIMIT $3`, [String(q || ''), String(country || '').toUpperCase(), limit])).rows;
  return rows;
}
/* 落地成本：官网 economics.calculate_landed_cost 的精简版。
   全部以单位成本计；运费/杂费按数量摊，关税按货值比例。 */
function landedCost({ unitPrice, quantity, freight = 0, handling = 0, other = 0, dutyPct = 0 }) {
  const qty = Math.max(1, Number(quantity) || 0);
  const unit = Number(unitPrice) || 0;
  const goods = unit * qty;
  const duty = goods * (Number(dutyPct) || 0) / 100;
  const total = goods + duty + (Number(freight) || 0) + (Number(handling) || 0) + (Number(other) || 0);
  return { goods: +goods.toFixed(2), duty: +duty.toFixed(2), total: +total.toFixed(2), unit_landed: +(total / qty).toFixed(4) };
}
function retailMargin(cost, price) {
  const c = Number(cost) || 0, p = Number(price) || 0;
  if (p <= 0) return { margin_pct: 0, markup_pct: 0 };
  return { margin_pct: +(((p - c) / p) * 100).toFixed(2), markup_pct: +(((p - c) / c) * 100).toFixed(2) };
}

async function enterpriseDetail(id) {
  const company = (await pool.query('SELECT * FROM petinos.gpi_master WHERE id = $1', [id])).rows[0];
  if (!company) return null;
  const contacts = (await pool.query(
    `SELECT id, contact_name, contact_title, email, phone, source_file
     FROM petinos.gpi_contacts WHERE company_id = $1 ORDER BY id LIMIT 30`, [id]
  )).rows.map(c => ({
    ...c,
    email: c.email ? c.email.replace(/^(.{1}).*@/, '$1***@') : '',
    phone: c.phone ? c.phone.replace(/\d(?=\d{4})/g, '*') : ''
  }));
  const intel = (await pool.query(
    `SELECT i.id, i.title, i.url, i.published_at, i.fetched_at, i.summary, i.category, i.importance,
            s.name AS source_name, s.source_type
     FROM petinos.intel_items i
     JOIN petinos.intel_item_companies ic ON ic.item_id = i.id
     JOIN petinos.intel_sources s ON s.id = i.source_id
     WHERE ic.company_id = $1
     ORDER BY COALESCE(i.published_at, i.fetched_at) DESC LIMIT 8`, [id]
  )).rows;
  return { company, contacts, intel };
}

/* ---------------------------------------------------------- 本地客户数据库 ---
 * 两张表，两个含义，绝不能混成一个列表：
 *   petinos.accounts     = 我自己导入/维护的客户（客户资源导入写的就是这张）
 *   petinos.gpi_master   = GlobalPetIndex 云端线索池（全量同步下来的公开企业库）
 *
 * 此前「本地客户数据库」页面读的是 gpi_master，而生产 gpi_master 是 0 行 ——
 * 于是导入 232 行广交会名录、成功提交 228 家之后，页面依旧一片空白。
 * 这不是导入失败，是**写进去的地方和看的地方不是同一张表**。
 */
/* ── 客户档案的新建与编辑 ──────────────────────────────────────────────
   accounts 上有个坑：唯一索引是 (tenant_id, domain) WHERE domain IS NOT NULL。
   如果空白域写成 ''，第二家没填域名的客户就会撞唯一键（'' 也算非 NULL）——
   所以空域名一律存 NULL，不是存空串。 */
const ACCOUNT_TEXT_FIELDS = ['name', 'name_en', 'name_local', 'country', 'province', 'city', 'address', 'website', 'email', 'phone', 'business_type', 'description', 'brand'];

function accountPayload(input, { partial = false } = {}) {
  const out = {};
  for (const f of ACCOUNT_TEXT_FIELDS) {
    if (partial && !(f in input)) continue;
    out[f] = String(input[f] ?? '').trim().slice(0, 500);
  }
  if (!partial || 'kind' in input) out.kind = String(input.kind || 'customer').trim();
  if (!partial || 'country_code' in input) {
    const cc = String(input.country_code || '').trim().toUpperCase();
    if (cc && !isIsoCountry(cc)) throw Object.assign(new Error(`${cc} 不是现行的 ISO 国家代码`), { status: 400 });
    out.country_code = cc || null;   // character(2)，空值要 NULL 不能是 ''
  }
  if (!partial || 'domain' in input) {
    const d = String(input.domain || '').trim().toLowerCase();
    out.domain = d || null;          // 见上面注释：空域名必须 NULL
  }
  if (!partial || 'categories' in input) {
    const raw = input.categories;
    out.categories = (Array.isArray(raw) ? raw : String(raw || '').split(/[,;，；]/))
      .map(x => String(x || '').trim()).filter(Boolean).slice(0, 20);
  }
  if (!partial || 'tags' in input) {
    const raw = input.tags;
    out.tags = (Array.isArray(raw) ? raw : String(raw || '').split(/[,;，；]/))
      .map(x => String(x || '').trim()).filter(Boolean).slice(0, 20);
  }
  /* 客户负责人。空串 = 未指派（这是正常状态，不是缺字段）——
     导入来的 231 家客户全都"归 admin"其实等于没归属，所以这里允许显式清空。
     合法性校验在 create/update 里做（要查同租户 users）。 */
  if (!partial || 'owner_user_id' in input) {
    const o = String(input.owner_user_id ?? '').trim();
    out.owner_user_id = o || null;
  }
  return out;
}

/* 负责人必须是本租户的真实成员。与 resolvePipeOwner 的区别：
   那边是"给不出就静默留空"（演示模式的伪 id 不该挡住建商机），
   这边是**显式指派但查不到就报错** —— 静默把客户丢给不存在的账号，
   等于业务以为转过去了、实际没人管。 */
async function resolveAccountOwner(who, wanted) {
  const cand = String(wanted || '').trim();
  if (!cand) return null;
  const r = await pool.query('SELECT id, name FROM petinos.users WHERE id=$1 AND tenant_id=$2', [cand, who.tenantId]);
  if (!r.rowCount) throw Object.assign(new Error('负责人不在本租户的成员里'), { status: 400 });
  return cand;
}

async function accountCreate(who, input) {
  const v = accountPayload(input);
  if (!v.name) throw Object.assign(new Error('客户名称必填'), { status: 400 });
  if (!['customer', 'supplier', 'both', 'prospect'].includes(v.kind)) {
    throw Object.assign(new Error('kind 只能是 customer / supplier / both / prospect'), { status: 400 });
  }
  v.owner_user_id = await resolveAccountOwner(who, v.owner_user_id);
  const id = 'acc-' + crypto.randomUUID();
  try {
    const r = await pool.query(
      `INSERT INTO petinos.accounts
         (id, tenant_id, kind, name, name_en, name_local, country, country_code, province, city,
          address, website, domain, email, phone, business_type, categories, description, brand,
          tags, source, quality_score, owner_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'manual',null,$21)
       RETURNING *`,
      [id, who.tenantId, v.kind, v.name, v.name_en, v.name_local, v.country, v.country_code, v.province,
       v.city, v.address, v.website, v.domain, v.email, v.phone, v.business_type,
       v.categories, v.description, v.brand, v.tags, v.owner_user_id]);
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw Object.assign(new Error('这个域名已经挂在另一家客户上了'), { status: 409 });
    throw e;
  }
}

async function accountUpdate(who, id, input) {
  const v = accountPayload(input, { partial: true });
  const keys = Object.keys(v);
  if (!keys.length) throw Object.assign(new Error('没有要改的字段'), { status: 400 });
  if ('name' in v && !v.name) throw Object.assign(new Error('客户名称不能为空'), { status: 400 });
  if ('owner_user_id' in v) v.owner_user_id = await resolveAccountOwner(who, v.owner_user_id);
  /* 转移要留痕：客户从谁手上转到谁，是"为什么这个月没人跟这家客户"的唯一解释。
     先读旧值，改完再比 —— 不在这里记，事后就只能靠猜。 */
  const prev = ('owner_user_id' in v)
    ? (await pool.query('SELECT owner_user_id FROM petinos.accounts WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0]
    : null;
  const args = [id, who.tenantId];
  const sets = keys.map(k => { args.push(v[k]); return `${k} = $${args.length}`; });
  try {
    const r = await pool.query(
      `UPDATE petinos.accounts SET ${sets.join(', ')} WHERE id = $1 AND tenant_id = $2 RETURNING *`, args);
    if (!r.rowCount) throw Object.assign(new Error('account not found'), { status: 404 });
    if (prev && prev.owner_user_id !== v.owner_user_id) {
      const ids = [prev.owner_user_id, v.owner_user_id].filter(Boolean);
      const names = ids.length ? (await pool.query(
        'SELECT id, name FROM petinos.users WHERE tenant_id=$1 AND id = ANY($2::text[])',
        [who.tenantId, ids])).rows : [];
      const nm = x => (names.find(n => n.id === x) || {}).name || '';
      await pool.query(
        `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
         VALUES ($1,'account',$2,'account.owner_changed',$3,$4)`,
        [who.tenantId, id, JSON.stringify({
          from_user_id: prev.owner_user_id || null, from_name: nm(prev.owner_user_id),
          to_user_id: v.owner_user_id || null, to_name: nm(v.owner_user_id),
        }), who.email || who.name || who.role || '']);
    }
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw Object.assign(new Error('这个域名已经挂在另一家客户上了'), { status: 409 });
    throw e;
  }
}

async function accountCards(who, url) {
  const q = (url.searchParams.get('q') || '').trim();
  const country = String(url.searchParams.get('country') || '').trim().toUpperCase();
  const kind = (url.searchParams.get('kind') || '').trim();
  /* owner=me 是"只看我的"，前端不用先知道自己是谁 */
  const ownerRaw = String(url.searchParams.get('owner') || '').trim();
  const owner = ownerRaw === 'me' ? String(who.userId || '') : ownerRaw;
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 24), 1), 100);
  const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);
  /* character(3) 和 text 比较时右侧会补空格，两边都 rtrim 才不会漏行 */
  const where = `WHERE a.tenant_id = $1
      AND ($2 = '' OR a.name ILIKE '%'||$2||'%' OR coalesce(a.name_en,'') ILIKE '%'||$2||'%'
           OR coalesce(a.website,'') ILIKE '%'||$2||'%' OR coalesce(a.city,'') ILIKE '%'||$2||'%'
           OR coalesce(a.brand,'') ILIKE '%'||$2||'%')
      AND ($3 = '' OR rtrim(a.country_code) = $3)
      AND ($4 = '' OR a.kind = $4)
      AND ($5 = '' OR a.owner_user_id = $5 OR ($5 = '__none__' AND a.owner_user_id IS NULL))`;
  const rows = (await pool.query(
    `SELECT a.id, a.name, a.name_en, a.name_local, a.country, rtrim(a.country_code) AS country_code,
            a.province, a.city, a.address, a.phone, a.business_type, a.categories, a.website, a.domain, a.brand, a.kind,
            a.quality_score, a.quality_flags, a.tags, a.source, a.source_batch_id, a.company_id,
            a.owner_user_id, coalesce(u.name, '') AS owner_name,
            (a.email <> '') AS has_email, (a.phone <> '') AS has_phone,
            a.created_at,
            (SELECT count(*) FROM petinos.account_contacts c WHERE c.account_id = a.id)::int AS contact_count,
            (SELECT count(*) FROM petinos.opportunities o WHERE o.account_id = a.id)::int AS opp_count
       FROM petinos.accounts a
       LEFT JOIN petinos.users u ON u.id = a.owner_user_id AND u.tenant_id = a.tenant_id
       ${where}
      ORDER BY a.quality_score DESC NULLS LAST, a.created_at DESC, a.name
      LIMIT $6 OFFSET $7`, [who.tenantId, q, country, kind, owner, limit, offset])).rows;
  /* 缺国家的行顺手判一次，列表里就能直接看到「按地址应该是 XX」，
     不用先点进详情。判定只读、不回写：写库必须由用户逐行点「采纳」。 */
  const items = rows.map(r => {
    if (r.country_code) return { ...r, geo: null };
    const g = guessCountry({ country: r.country, province: r.province, city: r.city, address: r.address, phone: r.phone, name: r.name });
    return {
      ...r,
      geo: g.verdict === 'unknown' ? { verdict: 'unknown', code: null, label: '', score: 0, text: '判不出来' }
        : { verdict: g.verdict, code: g.code, label: g.label, score: g.score, text: describeGuess(g) },
    };
  });
  const total = (await pool.query(`SELECT count(*)::int AS n FROM petinos.accounts a ${where}`,
    [who.tenantId, q, country, kind, owner])).rows[0].n;
  /* 负责人分面：谁手上有多少家、还有多少家没指派。
     「未指派」单列出来，否则那 228 家"全归 admin"的历史数据在界面上看不出问题。 */
  const owners = (await pool.query(
    `SELECT a.owner_user_id AS id, coalesce(u.name, '') AS name, count(*)::int AS n
       FROM petinos.accounts a
       LEFT JOIN petinos.users u ON u.id = a.owner_user_id AND u.tenant_id = a.tenant_id
      WHERE a.tenant_id = $1 AND a.owner_user_id IS NOT NULL
      GROUP BY 1, 2 ORDER BY n DESC`, [who.tenantId])).rows;
  const unassigned = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.accounts WHERE tenant_id = $1 AND owner_user_id IS NULL`,
    [who.tenantId])).rows[0].n;
  const members = (await pool.query(
    `SELECT id, name, email, role FROM petinos.users
      WHERE tenant_id = $1 AND status = 'active' ORDER BY name`, [who.tenantId])).rows;
  /* 国家分面：让"这些客户都在哪"一屏可见，也顺便证明分页之外还有多少。
     只按代码分组 —— 以前是 GROUP BY code, country，同一个国家会裂成两行：
     导入来的 9 家 country 是空串、后来补写的 1 家 country='中国'，
     于是 CN 出现两次（9 和 1）。国家名取该代码下第一个非空值。 */
  const countries = (await pool.query(
    `SELECT rtrim(country_code) AS country_code,
            coalesce(max(nullif(country, '')), '') AS country,
            count(*)::int AS n
       FROM petinos.accounts a WHERE a.tenant_id = $1 AND country_code IS NOT NULL AND rtrim(country_code) <> ''
      GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`, [who.tenantId])).rows;
  const batches = (await pool.query(
    `SELECT b.id, b.filename, b.status, b.rows_total, b.rows_committed, b.created_at,
            (SELECT count(*)::int FROM petinos.accounts x
              WHERE x.tenant_id = b.tenant_id AND x.source_batch_id = b.id) AS account_count
       FROM petinos.import_batches b WHERE b.tenant_id = $1
      ORDER BY b.created_at DESC LIMIT 10`, [who.tenantId])).rows;
  /* 缺国家的行数单独给出来：分面只统计非空的，否则「228 家没国家」
     在界面上完全看不见，用户会以为客户只有几十家。 */
  const missingCountry = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.accounts
      WHERE tenant_id = $1 AND (country_code IS NULL OR rtrim(country_code) = '')`, [who.tenantId])).rows[0].n;
  return { items, total, limit, offset, countries, batches, missing_country: missingCountry,
    owners, members, unassigned };
}

async function accountDetail(who, id) {
  const a = (await pool.query('SELECT * FROM petinos.accounts WHERE id = $1 AND tenant_id = $2', [id, who.tenantId])).rows[0];
  if (!a) return null;
  /* 联系人照样脱敏：列表能看"有没有人"，具体邮箱要按「解锁」走，
     与 GlobalPetIndex 那边的口径保持一致，否则同一个页面两套隐私规则。 */
  const contacts = (await pool.query(
    `SELECT id, name, title, email, phone, is_primary FROM petinos.account_contacts
      WHERE account_id = $1 ORDER BY is_primary DESC, id LIMIT 30`, [id])).rows.map(c => ({
    ...c,
    email: c.email ? c.email.replace(/^(.{1}).*@/, '$1***@') : '',
    phone: c.phone ? c.phone.replace(/\d(?=\d{4})/g, '*') : '',
  }));
  const batch = a.source_batch_id ? (await pool.query(
    'SELECT id, filename, rows_total, rows_committed, created_at FROM petinos.import_batches WHERE id = $1',
    [a.source_batch_id])).rows[0] : null;
  /* 报价挂在客户主档上，不在 accounts 上：有 company_id 才有报价可看 */
  const quotes = a.company_id ? (await pool.query(
    `SELECT id, status, total, currency, valid_until, created_at FROM petin_core.quotes
      WHERE tenant_id = $1 AND company_id = $2 ORDER BY created_at DESC LIMIT 20`,
    [who.tenantId, a.company_id])).rows : [];
  const opps = (await pool.query(
    `SELECT id, stage, amount, currency, next_action, updated_at FROM petinos.opportunities
      WHERE tenant_id = $1 AND account_id = $2 ORDER BY updated_at DESC LIMIT 20`, [who.tenantId, id])).rows;
  /* 详情页要能直接改负责人，所以成员清单一并给出来 ——
     不让前端为了一个下拉再去拉一次 /api/settings。 */
  const members = (await pool.query(
    `SELECT id, name, email, role FROM petinos.users
      WHERE tenant_id = $1 AND status = 'active' ORDER BY name`, [who.tenantId])).rows;
  /* 客户也有事件时间线：转移负责人、导入、合并都记在这里。
     只写事件不给看，等于没留痕 —— "这家客户上个月谁在跟"仍然要问人。 */
  const events = (await pool.query(
    `SELECT type, payload, actor, created_at FROM petinos.events
      WHERE tenant_id = $1 AND aggregate_type = 'account' AND aggregate_id = $2
      ORDER BY created_at DESC LIMIT 20`, [who.tenantId, id])).rows;
  return { account: a, contacts, batch, quotes, opportunities: opps,
    members, events, owner: members.find(m => m.id === a.owner_user_id) || null };
}

/* 线索 → 客户主档。报价表的外键指向 petin_core.companies，accounts 的 id
   在那里并不存在；不先建主档就开报价，只会撞 foreign key。
   id 用 'co-' || account.id 是确定性的：同一个线索重复点，拿到的是同一个客户，
   不会因为多点两次在客户主档里造出两家同名公司。 */
async function promoteAccount(who, id) {
  const a = (await pool.query('SELECT * FROM petinos.accounts WHERE id = $1 AND tenant_id = $2', [id, who.tenantId])).rows[0];
  if (!a) throw Object.assign(new Error('account not found'), { status: 404 });
  if (a.company_id) {
    const ex = (await pool.query('SELECT id, name FROM petin_core.companies WHERE id = $1', [a.company_id])).rows[0];
    if (ex) return { company: ex, created: false };
  }
  const companyId = 'co-' + a.id;
  const existing = (await pool.query('SELECT id, name FROM petin_core.companies WHERE id = $1', [companyId])).rows[0];
  if (existing) {
    await pool.query('UPDATE petinos.accounts SET company_id = $1, updated_at = now() WHERE id = $2', [companyId, id]);
    return { company: existing, created: false };
  }
  const row = (await pool.query(
    `INSERT INTO petin_core.companies (id, name, country, country_code, city, business_type, categories, employees, annual_revenue, verified, trust_score, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,$11) RETURNING id, name`,
    [companyId, a.name, a.country || '', a.country_code || null, a.city || '',
     a.business_type || '', a.categories || [], a.employee_count || '', a.annual_revenue || '',
     Math.min(Number(a.quality_score) || 0, 100), 'account_import'])).rows[0];
  await pool.query('UPDATE petinos.accounts SET company_id = $1, updated_at = now() WHERE id = $2', [companyId, id]);
  return { company: row, created: true };
}

/* --------------------------------------------------------- 市场中心 · 展会 ---
 * 参展商不单独建表：展商就是 accounts 里 source_batch_id 等于本展会批次的行。
 * 于是「这家客户是在哪届展会认识的」直接由数据本身回答，不用人工维护关系表。
 */
async function tradeShowList(who) {
  /* 两个"参展商数"必须分开叫：
       exhibitor_count       —— GlobalPetIndex 侧的 term count（这场展官方有多少家参展商）
       local_exhibitor_count —— 本地 accounts 里挂在这场展名下的公司数
     以前只有一个 exhibitor_count（accounts 子查询），073 加了同名列之后
     `SELECT s.*` 会把它顶掉 —— 于是"GlobalPetIndex 上 2646 家"会显示成"本地 0 家"。 */
  const shows = (await pool.query(
    `SELECT s.*, (SELECT count(*)::int FROM petinos.accounts a
                   WHERE a.tenant_id = s.tenant_id AND a.source_batch_id = s.source_batch_id) AS local_exhibitor_count,
                 (SELECT count(*)::int FROM petinos.trade_show_reports r
                   WHERE r.tenant_id = s.tenant_id AND r.show_id = s.id) AS report_count
       FROM petinos.trade_shows s
      WHERE s.tenant_id = $1
      ORDER BY s.start_date DESC NULLS LAST, s.created_at DESC`, [who.tenantId])).rows;
  /* 已提交但还没登记成展会的导入批次 —— 让「刚导完的展商名录」一键变成一场展会，
     而不是让用户再手填一遍展会名、日期、城市。 */
  const suggestions = (await pool.query(
    `SELECT b.id, b.filename, b.rows_total, b.rows_committed, b.created_at,
            (SELECT count(*)::int FROM petinos.accounts a
              WHERE a.tenant_id = b.tenant_id AND a.source_batch_id = b.id) AS account_count
       FROM petinos.import_batches b
      WHERE b.tenant_id = $1 AND b.status = 'committed'
        AND NOT EXISTS (SELECT 1 FROM petinos.trade_shows s
                         WHERE s.tenant_id = b.tenant_id AND s.source_batch_id = b.id)
      ORDER BY b.created_at DESC LIMIT 10`, [who.tenantId])).rows;
  return { shows, suggestions };
}

/* 从文件名里认届次、简称、展区：
   「第140届广交会_宠物用品展区_GlobalPetIndex全量名录_232家.xlsx」
   → edition=第140届  name=广交会  category=宠物用品展区
   识别不出来就整串当名字，绝不硬猜成"第X届"。 */
function parseShowFromFilename(filename) {
  const base = String(filename || '').replace(/\.[a-z0-9]+$/i, '').trim();
  const parts = base.split(/[_\-—|]+/).map(s => s.trim()).filter(Boolean);
  let edition = '', name = '', category = '';
  const ed = parts[0] && parts[0].match(/^第\s*([0-9０-９一二三四五六七八九十百]+)\s*届/);
  if (ed) edition = parts[0].match(/^第\s*[0-9０-９一二三四五六七八九十百]+\s*届/)[0].replace(/\s+/g, '');
  if (ed) name = parts[0].slice(ed[0].length).trim();
  if (!name && parts[1]) name = parts[1];
  const catHit = parts.find(s => /(展区|专区|展馆|Hall)/i.test(s));
  if (catHit && catHit !== name) category = catHit;
  return { edition, name: name || base.slice(0, 60), category };
}

/* 已知展会的固定信息（地点/场馆/官网）。
   名录文件名里只有届次和展区，城市场馆得靠这张小表补 —— 让业务少手填 3 个字段，
   也不会把「广交会」的举办地猜错。只收宠物行业真会遇到的场次，不做行业大全。 */
const SHOW_KNOWN = [
  { re: /广交会|Canton\s*Fair/i,      name: '广交会',   name_en: 'Canton Fair',   city: '广州',   country: 'China', country_code: 'CN', venue: '广交会展馆（琶洲）', website: 'https://www.cantonfair.org.cn' },
  { re: /亚宠展|Pet\s*Fair\s*Asia/i,  name: '亚宠展',   name_en: 'Pet Fair Asia',  city: '上海',   country: 'China', country_code: 'CN', venue: '上海新国际博览中心', website: 'https://www.petfairasia.com' },
  { re: /CIPS|中国国际宠物/i,          name: 'CIPS',    name_en: 'China International Pet Show', city: '广州', country: 'China', country_code: 'CN', venue: '中国进出口商品交易会展馆', website: 'https://www.cipscom.com' },
  { re: /Global\s*Pet\s*Expo/i,       name: 'Global Pet Expo', name_en: 'Global Pet Expo', city: 'Orlando', country: 'United States', country_code: 'US', venue: 'Orange County Convention Center', website: 'https://globalpetexpo.org' },
  { re: /SuperZoo/i,                  name: 'SuperZoo', name_en: 'SuperZoo',       city: 'Las Vegas', country: 'United States', country_code: 'US', venue: 'Mandalay Bay Convention Center', website: 'https://www.superzoo.org' },
  { re: /Interzoo/i,                  name: 'Interzoo', name_en: 'Interzoo',       city: 'Nuremberg', country: 'Germany', country_code: 'DE', venue: 'Messe Nürnberg', website: 'https://www.interzoo.com' },
  { re: /Zoomark/i,                   name: 'Zoomark',  name_en: 'Zoomark International', city: 'Bologna', country: 'Italy', country_code: 'IT', venue: 'BolognaFiere', website: 'https://www.zoomark.it' },
  { re: /Pet\s*Fair\s*South\s*East\s*Asia|Pet\s*Fair\s*Vietnam/i, name: 'Pet Fair South East Asia', name_en: 'Pet Fair South East Asia', city: 'Bangkok', country: 'Thailand', country_code: 'TH', venue: 'BITEC', website: 'https://petfair-sea.com' },
];
function guessShowMeta(name) {
  const hit = SHOW_KNOWN.find(k => k.re.test(String(name || '')));
  if (!hit) return {};
  const { re, ...meta } = hit;
  return meta;
}

async function createTradeShow(who, input) {
  const id = 'ts-' + crypto.randomBytes(4).toString('hex');
  let name = String(input.name || '').trim();
  let edition = String(input.edition || '').trim();
  let category = String(input.category || '').trim();
  let batchId = input.source_batch_id || null;
  if (batchId) {
    const b = (await pool.query('SELECT * FROM petinos.import_batches WHERE id = $1 AND tenant_id = $2', [batchId, who.tenantId])).rows[0];
    if (!b) throw Object.assign(new Error('batch not found'), { status: 404 });
    const parsed = parseShowFromFilename(b.filename);
    name = name || parsed.name;
    edition = edition || parsed.edition;
    category = category || parsed.category;
  }
  if (!name) throw Object.assign(new Error('展会名称必填'), { status: 400 });
  /* 城市场馆官网：用户填了就用用户的，没填才拿已知展会表兜底。
     顺序不能反 —— 猜出来的值绝不允许覆盖人填的值。 */
  const known = guessShowMeta(name);
  const pick = (v, k) => String(v || '').trim() || String(known[k] || '');
  /* 同一个导入批次只能挂一场展会（trade_shows_batch_uniq 唯一索引管着）。
     重复点「登记为展会」不该报 500，而应该把已存在的那场返回去 ——
     用户点第二次的意图是"我要看到它"，不是"我要造第二场"。 */
  const ins = await pool.query(
    `INSERT INTO petinos.trade_shows
       (id, tenant_id, name, name_en, edition, city, country, country_code, venue,
        start_date, end_date, website, category, source, source_batch_id, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     ON CONFLICT DO NOTHING RETURNING *`,
    [id, who.tenantId, name.slice(0, 160), pick(input.name_en, 'name_en').slice(0, 160), edition.slice(0, 40),
     pick(input.city, 'city').slice(0, 80), pick(input.country, 'country').slice(0, 80),
     (input.country_code || known.country_code) ? String(input.country_code || known.country_code).toUpperCase().slice(0, 3) : null,
     pick(input.venue, 'venue').slice(0, 160), input.start_date || null, input.end_date || null,
     pick(input.website, 'website').slice(0, 300), category.slice(0, 80),
     batchId ? 'import' : (input.source === 'gpi' ? 'gpi' : 'manual'), batchId,
     String(input.notes || '').slice(0, 500), who.name || '']);
  if (ins.rowCount) return { show: ins.rows[0], created: true };
  const dup = batchId ? (await pool.query(
    'SELECT * FROM petinos.trade_shows WHERE tenant_id=$1 AND source_batch_id=$2 LIMIT 1',
    [who.tenantId, batchId])).rows[0] : null;
  if (dup) return { show: dup, created: false };
  throw Object.assign(new Error('展会已存在'), { status: 409 });
}

async function tradeShowDetail(who, id, url) {
  const s = (await pool.query('SELECT * FROM petinos.trade_shows WHERE id = $1 AND tenant_id = $2', [id, who.tenantId])).rows[0];
  if (!s) return null;
  const q = (url.searchParams.get('q') || '').trim();
  const exhibitors = s.source_batch_id ? (await pool.query(
    `SELECT a.id, a.name, a.name_en, rtrim(a.country_code) AS country_code, a.country, a.city,
            a.categories, a.website, a.domain, a.brand, a.quality_score, a.company_id,
            (a.email <> '') AS has_email, (a.phone <> '') AS has_phone
       FROM petinos.accounts a
      WHERE a.tenant_id = $1 AND a.source_batch_id = $2
        AND ($3 = '' OR a.name ILIKE '%'||$3||'%' OR coalesce(a.name_en,'') ILIKE '%'||$3||'%'
             OR coalesce(a.brand,'') ILIKE '%'||$3||'%')
      ORDER BY a.quality_score DESC NULLS LAST, a.name LIMIT 300`,
    [who.tenantId, s.source_batch_id, q])).rows : [];
  const byCountry = (await pool.query(
    `SELECT rtrim(country_code) AS country_code, coalesce(country,'') AS country, count(*)::int AS n
       FROM petinos.accounts WHERE tenant_id = $1 AND source_batch_id = $2
        AND country_code IS NOT NULL AND rtrim(country_code) <> ''
      GROUP BY 1,2 ORDER BY n DESC LIMIT 15`, [who.tenantId, s.source_batch_id || ''])).rows;
  /* GlobalPetIndex 来的展会没有本地导入批次，参展商名单在 GlobalPetIndex 自己那边（最多 2672 家）。
     这里只给"这篇报告讲了什么"和"去哪看名单"，不假装本地有名单 ——
     060 的设计就是参展商不复制进本表，这里保持一致。 */
  const reports = (await pool.query(
    `SELECT id, gpi_post_id, title, url, excerpt, edition, match_kind, published_at
       FROM petinos.trade_show_reports
      WHERE tenant_id = $1 AND show_id = $2
      ORDER BY published_at DESC NULLS LAST, id`, [who.tenantId, id])).rows;
  return {
    show: s, exhibitors, byCountry, reports,
    /* 前端据此决定显示哪一块：本地名单 / GlobalPetIndex 名单入口 / 两者都没有 */
    has_local_roster: Boolean(s.source_batch_id),
    external_roster_url: s.source === 'gpi' ? (s.archive_url || '') : '',
  };
}

const SKILL_CONTEXT = {
  'email-dev': ['company_name','contact','country','product','trigger'],
  'inquiry-triage': ['company_name','contact','country','product','quantity'],
  'customer-due-diligence': ['company_name','website','country'],
  'quote-margin': ['unit_cost','target_margin','quantity','incoterm'],
  'quote-review': ['unit_cost','target_margin','quantity','incoterm'],
  'docs-expert': ['buyer','consignee','incoterm','destination','amount','product','quantity'],
  'docs-logistics': ['quote_id','incoterm','destination','payment','amount','product'],
  'workflow-expert': ['quote_id','status'],
  'printing': ['product','artwork','dieline'],
  'container-loading': ['cartons','carton_size','gross_weight','container_type'],
  'testing-certification': ['product','market','has_electronics','customer_standard'],
  'factory-audit': ['factory','audit_type','report_expiry'],
  'inspection': ['order_id','inspection_type','goods_ready','packed'],
  'sample-order': ['company_name','product','quantity','deadline'],
  'project-development': ['company_name','product','target_price'],
  'pre-production-review': ['order_id','product'],
  'claims': ['order_id','claim_reason','claim_amount'],
  'payment-risk': ['buyer','payment','amount','due_date'],
  'customer-visit': ['company_name','country','visit_date'],
  'trade-show': ['show','show_date','country'],
  'market-research': ['country','category'],
  'country-etiquette': ['country'],
  'inventory': ['product','quantity','age_months'],
  'negotiation': ['company_name','product','target_price'],
};
const CONTEXT_LABELS = {
  company_name:'公司名', contact:'联系人', country:'国家/市场', product:'产品/品类', trigger:'触发点',
  website:'官网', unit_cost:'单件总成本（RMB）', target_margin:'目标毛利率 %', quantity:'数量', incoterm:'贸易术语',
  buyer:'买方', consignee:'收货人', destination:'目的港', amount:'金额', quote_id:'报价号', status:'状态',
  artwork:'Artwork/设计稿', dieline:'刀版', cartons:'箱数', carton_size:'箱规', gross_weight:'毛重', container_type:'柜型',
  market:'目标市场', has_electronics:'是否含电子/电池', customer_standard:'客户测试标准', factory:'工厂', audit_type:'验厂类型',
  report_expiry:'报告有效期', order_id:'订单号', inspection_type:'验货类型', goods_ready:'货好率', packed:'包装率',
  deadline:'期望交期', target_price:'目标价', claim_reason:'索赔原因', claim_amount:'索赔金额', payment:'付款方式', due_date:'到期日',
  visit_date:'来访日期', show:'展会', show_date:'展会日期', category:'品类', age_months:'库龄（月）',
};

/* 单证版面已抽到 docs/doc-templates.mjs：A 族（报价/PI/CI/装箱单/合同）与
   B 族（报关三件 + 双语合同/发票/装箱单）两套版式，按 sunvl 样表重做。
   这里保留 docHtml 这个名字，因为 exportDocPdf 与单证路由都在调它。 */
function h(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function docLines(data) {
  if (Array.isArray(data.lines) && data.lines.length) return data.lines;
  return [{ description: data.product || 'Pet product', hs: data.hs || '', qty: data.quantity || 1, unit: data.unit || 'PCS', unit_price: data.unit_price || 0 }];
}
function docHtml(type, data) {
  return renderDoc(type, data || {});
}
/* 文件名取"这张单子自己的编号"。
   不能一律取 doc_no：一张报价单上通常同时带着合同号与发票号，
   按通用键取会把报价单命名成合同号，归档后分不清哪张是哪张。 */
const DOC_NO_KEYS = {
  quote: ['quote_no', 'doc_no'],
  pi: ['pi_no', 'invoice_no', 'doc_no'],
  ci: ['invoice_no', 'doc_no'],
  pl: ['pl_no', 'doc_no'],
  contract: ['contract_no', 'doc_no'],
  customs_contract: ['contract_no', 'doc_no'],
  customs_invoice: ['invoice_no', 'doc_no'],
  customs_pl: ['pl_no', 'doc_no'],
  customs_decl: ['customs_no', 'contract_no', 'doc_no'],
  customs_auth: ['auth_no', 'contract_no', 'doc_no'],
  po: ['po_no', 'doc_no'],
  booking: ['booking_no', 'doc_no'],
  loading_list: ['doc_no', 'loading_no'],
  outbound: ['doc_no', 'outbound_no'],
  sample: ['sample_no', 'doc_no'],
  inspection: ['report_no', 'doc_no'],
};
function docFileNo(type, data) {
  const d = data || {};
  const keys = DOC_NO_KEYS[docKind(type)] || ['doc_no', 'invoice_no', 'contract_no'];
  const hit = keys.map(k => d[k]).find(v => v !== undefined && v !== null && String(v).trim() !== '');
  return String(hit ?? 'draft').replace(/[^A-Za-z0-9._-]/g, '_');
}
async function exportDocPdf(type, data, letterhead = null) {
  /* 类型校验改用模板模块的 TYPE_MAP：原来的 DOC_TYPES 只认 9 个旧名，
     会把 contract / customs_contract / customs_invoice / customs_pl / customs_auth 全拒掉。 */
  const t = String(type || '').toLowerCase();
  if (!DOC_KINDS.includes(t)) throw Object.assign(new Error('unsupported document type'), { status: 400 });
  /* 抬头在这里合，而不是在每个调用点各合一次：
     报价、报价单存证、单证明细、单据导出四条路都走这个函数，
     少合一处，那一条路上打出来的 PI 就没有银行信息，而且没人会发现。 */
  if (letterhead) data = withLetterhead(data, letterhead);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petinos-doc-'));
  const htmlFile = path.join(dir, 'doc.html'); const pdfFile = path.join(dir, 'doc.pdf');
  try {
    /* 取图失败不拦导出：单证本身要能出，PHOTO 空着是可见的缺图，比整份打不开好。
       但必须在日志里留痕 —— 否则图片集体失效时没人会发现。 */
    const ph = await hydrateLinePhotos(data);
    if (ph.notes.length || ph.blanked) {
      console.warn('[doc-photo] %s：出图 %d 张、回落空框 %d 行；未内联 %d 张：%s',
        t, ph.filled, ph.blanked, ph.notes.length, ph.notes.join(' | ') || '-');
    }
    fs.writeFileSync(htmlFile, docHtml(type, data || {}));
    execFileSync(CHROME_BIN, ['--headless=new','--disable-gpu','--no-sandbox','--no-pdf-header-footer',`--print-to-pdf=${pdfFile}`,`file://${htmlFile}`], { timeout: 30000, maxBuffer: 8*1024*1024 });
    const pdf = fs.readFileSync(pdfFile);
    /* 文件名带上单据日期：归档时「同一张单导出两次」会得到同名文件，
       覆盖也好、比对也好都分得清是哪一版；也避免一排 quote-xxx.pdf 看不出先后。
       日期优先取单证上的日期（与纸面一致），没有才用今天；月/日补零，
       否则 2025-1-1 会拼成 202511。 */
    const dateOnDoc = (() => {
      const m = String(data?.date || '').match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
      if (m) return `${m[1]}${String(m[2]).padStart(2, '0')}${String(m[3]).padStart(2, '0')}`;
      return new Date().toISOString().slice(0, 10).replace(/-/g, '');
    })();
    /* 同一张验货报告会出中英对照和纯英文两版，文件名必须分开：
       否则归档时两个文件同名，谁也不知道打开的是给买家的还是给工厂的。 */
    const langTag = data?.lang === 'en' ? '-en' : '';
    return { type, filename: `${type}${langTag}-${docFileNo(t, data)}-${dateOnDoc}.pdf`, pdf_base64: pdf.toString('base64'), bytes: pdf.length };
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}

function normalizeDate(v) {
  const m = String(v || '').match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  return m ? `${m[1]}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}` : null;
}

function parseComplianceText(text, filename = '') {
  const clean = String(text || '').replace(/\r/g, '');
  const find = (re) => { const m = clean.match(re); return m ? m[1].trim() : null; };
  const reportNo = find(/(?:report\s*(?:no\.?|number)|报告编号|报告号|report\s*#)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9._\/-]{3,})/i)
    || (clean.match(/\b(?:SGS|BV|Intertek|TUV|TÜV|UL|CTI)[-_][A-Za-z0-9._\/-]{4,}/i) || [null])[0];
  const issue = normalizeDate(find(/(?:issue\s*date|date\s*of\s*issue|签发日期|签发日|日期)\s*[:：]?\s*([0-9]{4}[-/.][0-9]{1,2}[-/.][0-9]{1,2})/i));
  const expiry = normalizeDate(find(/(?:valid\s*until|expiry|expiration|到期日|有效期至|有效期)\s*[:：]?\s*([0-9]{4}[-/.][0-9]{1,2}[-/.][0-9]{1,2})/i));
  const allDates = [...clean.matchAll(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/g)].map(m => normalizeDate(m[0]));
  const stdSet = new Set();
  for (const m of clean.matchAll(/\b(EN\s?71(?:-[123])?|REACH(?:\s?SVHC)?|RoHS|CPSIA|LFGB|BS\s?5852|ISO\s?9001(?::\d{4})?|ISO\s?14001(?::\d{4})?|BSCI|Sedex|SMETA|C-TPAT|GSV|ASTM\s?F963|CA\s?Prop\s?65|EN\s?60825|EMC|PAHs?|SCCP)\b/gi)) stdSet.add(m[1].toUpperCase());
  const models = find(/(?:model|models|型号|款号|article)\s*[:：]?\s*([^\n]{2,120})/i);
  const colors = find(/(?:color|colour|颜色)\s*[:：]?\s*([^\n]{2,80})/i);
  const lab = (clean.match(/\b(SGS|BV|Bureau Veritas|Intertek|TUV|TÜV|UL|CTI|华测)\b/i) || [null])[1];
  const kind = /BSCI|Sedex|SMETA|C-TPAT|GSV|验厂|factory audit|social audit/i.test(clean) ? 'factory_audit' : 'test_report';
  const nc = clean.split('\n').map(x => x.trim()).filter(x => /non[- ]?conform|不符合|不符合项|NC\b|finding|major|minor/i.test(x)).slice(0, 8);
  const result = /fail|failed|不通过|不合格|major non[- ]?conform/i.test(clean) ? 'fail' : 'pass';
  if (!issue && allDates.length) issue = allDates[0];
  if (!expiry && allDates.length > 1) expiry = allDates[allDates.length - 1];
  const fields = {
    report_no: reportNo, lab: lab || '', standard: [...stdSet].join(', '),
    issue_date: issue, expiry_date: expiry, models_covered: models || '', colors_covered: colors || '',
    result, nonconformities: nc
  };
  const found = Object.values(fields).filter(v => Array.isArray(v) ? v.length : v).length;
  return { kind, filename, fields, confidence: Math.min(0.95, 0.25 + found / 8), excerpt: clean.slice(0, 700) };
}

function ocrPdf(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petinos-ocr-'));
  try {
    const prefix = path.join(dir, 'page');
    execFileSync(PDFTOPPM_BIN, ['-r', '200', '-png', '-f', '1', '-l', '5', file, prefix], { timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
    const images = fs.readdirSync(dir).filter(x => x.endsWith('.png')).sort();
    let text = '';
    for (const img of images) {
      try { text += '\n' + execFileSync(TESSERACT_BIN, [path.join(dir, img), 'stdout', '-l', 'eng+chi_sim', '--psm', '6'], { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 }); } catch {}
    }
    return text.trim();
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}

async function extractComplianceFile(filename, base64) {
  const ext = path.extname(filename || '').toLowerCase();
  if (!['.pdf','.docx','.doc','.txt','.md'].includes(ext)) throw Object.assign(new Error('unsupported file type (pdf/docx/doc/txt/md)'), { status: 400 });
  const buf = Buffer.from(String(base64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) throw Object.assign(new Error('empty file'), { status: 400 });
  if (buf.length > 10 * 1024 * 1024) throw Object.assign(new Error('file too large (max 10MB)'), { status: 400 });
  const tmp = path.join(os.tmpdir(), `petinos-${crypto.randomUUID()}${ext}`);
  fs.writeFileSync(tmp, buf);
  try {
    let text = '';
    let ocr = false;
    if (ext === '.pdf') {
      text = execFileSync(PDFTOTEXT_BIN, ['-layout', tmp, '-'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 15000 });
      if (text.replace(/\s/g, '').length < 80) {
        const scanned = ocrPdf(tmp);
        if (scanned.replace(/\s/g, '').length > text.replace(/\s/g, '').length) { text = scanned; ocr = true; }
      }
    }
    else if (ext === '.docx' || ext === '.doc') text = IS_MAC
      ? execFileSync(TEXTUTIL_BIN, ['-convert', 'txt', '-stdout', tmp], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 15000 })
      : execFileSync(PANDOC_BIN, [tmp, '-t', 'plain'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 15000 });
    else text = buf.toString('utf8');
    return { ...parseComplianceText(text, filename), ocr };
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}

const GEO_SECRET = process.env.GEO_SECRET || process.env.PETINOS_APP_PASSWORD || '';
function geoKey() { return crypto.createHash('sha256').update(String(GEO_SECRET || 'petinos-local')).digest(); }
function encryptGeoKey(value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', geoKey(), iv);
  const enc = Buffer.concat([c.update(String(value || ''), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decryptGeoKey(value) {
  try {
    const b = Buffer.from(value, 'base64'); const iv = b.subarray(0,12); const tag = b.subarray(12,28); const enc = b.subarray(28);
    const d = crypto.createDecipheriv('aes-256-gcm', geoKey(), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch { return ''; }
}
const GEO_PROVIDERS = {
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  perplexity: { name: 'Perplexity', base: 'https://api.perplexity.ai', model: 'sonar' },
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
  anthropic: { name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' }
};
async function geoProviderCall(cfg, prompt) {
  if (!GEO_PROVIDERS[cfg.provider]) throw Object.assign(new Error('unsupported provider: ' + cfg.provider), { status: 400 });
  const key = decryptGeoKey(cfg.encrypted_key);
  if (!key) throw Object.assign(new Error('provider key not configured'), { status: 400 });
  const base = (cfg.base_url || GEO_PROVIDERS[cfg.provider].base).replace(/\/+$/, '');
  const model = cfg.model || GEO_PROVIDERS[cfg.provider].model;
  if (cfg.provider === 'gemini') {
    const r = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 700 } }),
      signal: AbortSignal.timeout(60000)
    });
    const raw = await r.text(); if (!r.ok) throw new Error(`gemini ${r.status}: ${raw.slice(0,160)}`);
    const data = JSON.parse(raw); const cand = data.candidates?.[0] || {};
    const text = (cand.content?.parts || []).map(x => x.text || '').join('\n');
    const citations = (cand.citationMetadata?.citationSources || []).map(x => x.uri).filter(Boolean);
    return { text, model, citations, raw: data };
  }
  if (cfg.provider === 'anthropic') {
    const r = await fetch(`${base}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 700, temperature: 0.2, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(60000)
    });
    const raw = await r.text(); if (!r.ok) throw new Error(`anthropic ${r.status}: ${raw.slice(0,160)}`);
    const data = JSON.parse(raw);
    const text = (data.content || []).filter(x => x.type === 'text').map(x => x.text || '').join('\n');
    const citations = (data.content || []).flatMap(x => x.citations || []).map(x => x.url || x.uri).filter(Boolean);
    return { text, model, citations, raw: data };
  }
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.2, max_tokens: 700 }),
    signal: AbortSignal.timeout(60000)
  });
  const raw = await r.text();
  if (!r.ok) throw new Error(`${cfg.provider} ${r.status}: ${raw.slice(0, 160)}`);
  const data = JSON.parse(raw);
  const citations = (data.citations || data.search_results || []).map(x => typeof x === 'string' ? x : (x.url || x.uri)).filter(Boolean);
  return { text: data.choices?.[0]?.message?.content || '', model, citations, raw: data };
}
function geoDetect(answer, project, extraCitations = []) {
  const a = String(answer || '').toLowerCase();
  const aliases = [project.brand, ...(project.aliases || [])].map(x => String(x || '').toLowerCase()).filter(x => x.length >= 2);
  const brandMentioned = aliases.some(x => /[\u4e00-\u9fff]/.test(x) ? a.includes(x) : new RegExp(`(^|[^a-z0-9])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(a));
  const domain = String(project.domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '').toLowerCase();
  const urls = [...new Set([...String(answer || '').matchAll(/https?:\/\/[^\s)]+/g)].map(m => m[0]).concat(extraCitations || []))];
  const domainCited = Boolean(domain) && (a.includes(domain) || urls.some(u => u.toLowerCase().includes(domain)));
  const competitors = (project.competitors || []).filter(c => a.includes(String(c).toLowerCase()));
  let rank = null;
  const lines = String(answer || '').split('\n');
  for (const line of lines) {
    if (aliases.some(x => line.toLowerCase().includes(x))) {
      const m = line.match(/^\s*(?:#|\d+[.)]|[-*])\s*/);
      if (m) { rank = Number((m[0].match(/\d+/) || [1])[0]); break; }
      const idx = lines.filter(Boolean).findIndex(x => aliases.some(y => x.toLowerCase().includes(y)));
      if (idx >= 0) rank = idx + 1;
      break;
    }
  }
  return { brandMentioned, domainCited, citationCount: urls.length, competitors, rank };
}
function tempPassword() { return crypto.randomBytes(9).toString('base64url'); }
function validRole(role) { return ['admin','manager','sales','finance'].includes(role); }
async function orgOverview(who) {
  const users = (await pool.query(
    `SELECT u.id,u.email,u.name,u.role,u.title,u.department_id,u.status,u.created_at,u.last_login_at,d.name AS department_name
     FROM petinos.users u LEFT JOIN petinos.departments d ON d.id=u.department_id
     WHERE u.tenant_id=$1 ORDER BY u.created_at`, [who.tenantId]
  )).rows;
  for (const u of users) {
    const o = (await pool.query('SELECT permission,allowed FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2', [who.tenantId, u.id])).rows;
    u.permissions = effectivePermissions(u.role, o);
  }
  const departments = (await pool.query('SELECT * FROM petinos.departments WHERE tenant_id=$1 ORDER BY sort_order,id', [who.tenantId])).rows;
  return { users, departments, catalog: PERMISSION_CATALOG, roleDefaults: ROLE_PERMISSIONS, roles: ['admin','manager','sales','finance'], tenantId: who.tenantId };
}
async function orgDepartmentCreate(input, who) {
  if (input.parentId && !(await pool.query('SELECT 1 FROM petinos.departments WHERE id=$1 AND tenant_id=$2', [input.parentId, who.tenantId])).rowCount) throw Object.assign(new Error('parent department not found'), { status: 400 });
  const r = await pool.query('INSERT INTO petinos.departments (tenant_id,name,parent_id,sort_order) VALUES ($1,$2,$3,$4) RETURNING *',
    [who.tenantId, String(input.name || '').trim(), input.parentId || null, Number(input.sortOrder || 0)]);
  return r.rows[0];
}
async function orgDepartmentUpdate(id, input, who) {
  if (input.parentId && !(await pool.query('SELECT 1 FROM petinos.departments WHERE id=$1 AND tenant_id=$2', [input.parentId, who.tenantId])).rowCount) throw Object.assign(new Error('parent department not found'), { status: 400 });
  const r = await pool.query('UPDATE petinos.departments SET name=COALESCE($1,name),parent_id=COALESCE($2,parent_id),sort_order=COALESCE($3,sort_order) WHERE id=$4 AND tenant_id=$5 RETURNING *',
    [input.name ?? null, input.parentId ?? null, input.sortOrder ?? null, id, who.tenantId]);
  return r.rows[0];
}
async function orgUserCreate(input, who) {
  const email = String(input.email || '').trim().toLowerCase();
  const name = String(input.name || '').trim();
  const role = validRole(input.role) ? input.role : 'sales';
  if (!email || !name) throw Object.assign(new Error('email and name required'), { status: 400 });
  if (await pool.query('SELECT 1 FROM petinos.users WHERE lower(email)=lower($1)', [email]).then(r => r.rowCount)) throw Object.assign(new Error('email already exists'), { status: 409 });
  if (input.departmentId && !(await pool.query('SELECT 1 FROM petinos.departments WHERE id=$1 AND tenant_id=$2', [input.departmentId, who.tenantId])).rowCount) throw Object.assign(new Error('department not found'), { status: 400 });
  /* 管理员替成员设的初始密码也走同一套策略：同一个系统里不该存在
     "改密码要求 10 位、建账号随便" 这种双标准。不设就让服务端发临时密码。 */
  const given = String(input.password || '');
  if (given) {
    const pwErr = passwordPolicy(given);
    if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 });
  }
  const password = given || tempPassword();
  const id = 'user-' + crypto.randomBytes(6).toString('hex');
  const r = await pool.query(
    `INSERT INTO petinos.users (id,tenant_id,email,name,role,password_hash,status,department_id,title,manager_id)
     VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8,$9) RETURNING id,email,name,role,title,department_id,status,created_at`,
    [id, who.tenantId, email, name, role, hashPassword(password), input.departmentId || null, input.title || '', input.managerId || null]
  );
  return { user: r.rows[0], temporaryPassword: password };
}
async function orgUserUpdate(id, input, who) {
  if (input.departmentId && !(await pool.query('SELECT 1 FROM petinos.departments WHERE id=$1 AND tenant_id=$2', [input.departmentId, who.tenantId])).rowCount) throw Object.assign(new Error('department not found'), { status: 400 });
  if (input.status && !['active','disabled'].includes(input.status)) throw Object.assign(new Error('invalid status'), { status: 400 });
  if (input.role && !validRole(input.role)) throw Object.assign(new Error('invalid role'), { status: 400 });
  if (id === who.userId && input.status === 'disabled') throw Object.assign(new Error('cannot disable yourself'), { status: 400 });
  const r = await pool.query(
    `UPDATE petinos.users SET name=COALESCE($1,name),role=COALESCE($2,role),title=COALESCE($3,title),
       department_id=COALESCE($4,department_id),manager_id=COALESCE($5,manager_id),status=COALESCE($6,status)
     WHERE id=$7 AND tenant_id=$8 RETURNING id,email,name,role,title,department_id,status`,
    [input.name ?? null, input.role ?? null, input.title ?? null, input.departmentId ?? null, input.managerId ?? null, input.status ?? null, id, who.tenantId]
  );
  if (!r.rowCount) throw Object.assign(new Error('user not found'), { status: 404 });
  return r.rows[0];
}
async function orgUserReset(id, who) {
  const pw = tempPassword();
  const r = await pool.query('UPDATE petinos.users SET password_hash=$1 WHERE id=$2 AND tenant_id=$3 RETURNING id,email', [hashPassword(pw), id, who.tenantId]);
  if (!r.rowCount) throw Object.assign(new Error('user not found'), { status: 404 });
  await pool.query('DELETE FROM petinos.sessions WHERE user_id=$1', [id]);
  return { user: r.rows[0], temporaryPassword: pw };
}

/* ── 找回密码与重置链接（04x / 评估 §4.1 第 2 条）──────────────────────
 *
 * 为什么不是"发一封重置邮件"就完事：生产 SMTP_HOST 是空的、mail_settings 0 行，
 * 邮件通道根本不存在。只做邮件那一条路，等于给用户一个点下去永远不响的按钮。
 * 所以这里把「令牌」和「投递」拆成两件事：
 *   令牌核心 —— 单次可用、带过期、用过即失效、库里只存 sha256；
 *   投递      —— ① 管理员签发链接（今天就能用）② 邮件自动投递（SMTP 配好即生效，不用改代码）。
 *
 * 四条不能省：
 *  1. 自助申请 /api/auth/forgot 不管邮箱存不存在，都回同一句话。否则它就是一个
 *     免费的账号枚举接口，比登录接口还好用（登录至少有节流和"还能试几次"）。
 *  2. 重置成功必须踢掉该用户全部会话。密码之所以被重置，常见前提就是号已经被别人
 *     登进去了；不踢会话等于只换了锁芯、留着对方的钥匙。
 *  3. 重置成功顺手清掉该邮箱的登录失败流水 —— 否则密码刚改好，人还被锁在门外 15 分钟。
 *  4. 同一用户只保留一条活链接（部分唯一索引兜底）。新签发即撤销旧的，
 *     "以哪条为准"不该变成人工判断。
 */
const RESET_TTL_MIN = Number(process.env.RESET_TTL_MIN || 60);
const RESET_MAX_PER_IP_HOUR = Number(process.env.RESET_MAX_PER_IP_HOUR || 5);

/* 令牌哈希：和会话用同一个 sha256，不再造第二个算法。
   库被读走或备份外泄，都换不来一条能用的链接。 */
function resetHash(token) { return sessionHash(String(token || '')); }

async function mailReady() {
  if (process.env.SMTP_HOST && process.env.SMTP_FROM) return true;
  return (await pool.query(
    "SELECT 1 FROM petinos.mail_settings WHERE coalesce(host,'')<>'' AND coalesce(from_addr,'')<>'' LIMIT 1"
  )).rowCount > 0;
}

async function createPasswordReset(opt) {
  const ttlMin = Math.max(5, Number(opt.ttlMin || RESET_TTL_MIN));
  const token = crypto.randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + ttlMin * 60 * 1000);
  return tx(async client => {
    /* 先撤销旧的再插新的：部分唯一索引只允许一条 pending */
    await client.query(`UPDATE petinos.password_resets SET status='revoked' WHERE user_id=$1 AND status='pending'`, [opt.userId]);
    const r = (await client.query(
      `INSERT INTO petinos.password_resets (token_hash,user_id,tenant_id,email_canonical,channel,issued_by,issued_ip,delivered,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,expires_at`,
      [resetHash(token), opt.userId, opt.tenantId, canonicalEmail(opt.email) || String(opt.email || '').toLowerCase(),
       opt.channel || 'admin', opt.issuedBy || '', opt.ip || '', Boolean(opt.delivered), expires])).rows[0];
    return { id: r.id, token, expires_at: r.expires_at, path: '/r/' + token, ttl_min: ttlMin };
  });
}

const RESET_BAD = {
  not_found: '这个重置链接无效，请向管理员重新索取',
  used: '这个链接已经用过了，请重新获取',
  revoked: '这个链接已被更新的链接替代，请用最新那条',
  expired: '重置链接已过期，请重新获取',
};

async function resetTokenInfo(token) {
  if (!token || String(token).length < 20) return { valid: false, reason: 'not_found' };
  /* password_resets 不在 RLS 管辖内，所以能先按 token 读到"这张链接属于哪个租户"；
     拿到租户立刻设上下文，再回查 users。顺序反了（先 JOIN users）在 fail-closed 下
     就是"所有重置链接都无效"，而人会去怀疑链接过期/邮件坏了。 */
  const r0 = (await pool.query(
    'SELECT * FROM petinos.password_resets WHERE token_hash = $1', [resetHash(token)])).rows[0];
  if (!r0) return { valid: false, reason: 'not_found' };
  await bindTenant(r0.tenant_id);
  const r = (await pool.query(
    `SELECT u.name, u.email, t.name AS tenant_name
       FROM petinos.users u LEFT JOIN petinos.tenants t ON t.id = u.tenant_id
      WHERE u.id = $1`, [r0.user_id])).rows[0] || {};
  if (r0.status === 'used') return { valid: false, reason: 'used' };
  if (r0.status === 'revoked') return { valid: false, reason: 'revoked' };
  if (new Date(r0.expires_at).getTime() <= Date.now()) return { valid: false, reason: 'expired' };
  /* 只回脱敏邮箱：这是公开端点，谁拿到链接不代表能拿到对方完整邮箱 */
  return { valid: true, email: mask(r.email || r0.email_canonical), name: r.name || '', tenant: r.tenant_name || '', expires_at: r0.expires_at };
}

async function resetPasswordByToken(token, newPassword, ip) {
  const pwErr = passwordPolicy(newPassword);
  if (pwErr) throw Object.assign(new Error(pwErr), { status: 400 });
  const pre = await resetTokenInfo(token);
  if (!pre.valid) {
    throw Object.assign(new Error(RESET_BAD[pre.reason] || RESET_BAD.not_found),
      { status: pre.reason === 'not_found' ? 404 : 410 });
  }
  return tx(async client => {
    /* FOR UPDATE 重取一次：两个浏览器同时提交时，只能有一个成功 */
    const row = (await client.query(
      'SELECT * FROM petinos.password_resets WHERE token_hash=$1 FOR UPDATE', [resetHash(token)])).rows[0];
    if (!row || row.status !== 'pending' || new Date(row.expires_at).getTime() <= Date.now()) {
      throw Object.assign(new Error(RESET_BAD.used), { status: 410 });
    }
    await client.query('UPDATE petinos.users SET password_hash=$1 WHERE id=$2', [hashPassword(newPassword), row.user_id]);
    await client.query(`UPDATE petinos.password_resets SET status='used', used_at=now(), used_ip=$1 WHERE id=$2`, [ip || '', row.id]);
    await client.query(`UPDATE petinos.password_resets SET status='revoked' WHERE user_id=$1 AND status='pending'`, [row.user_id]);
    const killed = await client.query('DELETE FROM petinos.sessions WHERE user_id=$1', [row.user_id]);
    await client.query('DELETE FROM petinos.auth_attempts WHERE email_canonical=$1 AND ok=false', [row.email_canonical]);
    await recordEvent(client, 'auth.password_reset', {
      entity_type: 'user', entity_id: row.user_id, channel: row.channel,
      sessions_killed: killed.rowCount, issued_by: row.issued_by || 'self',
    }, row.issued_by || 'self', row.tenant_id);
    return { ok: true, email: row.email_canonical, sessions_killed: killed.rowCount };
  });
}

/* 自助申请：响应体必须与"邮箱存在与否"无关，连字段个数都一样 */
async function forgotPassword(rawEmail, ip) {
  const mailOk = await mailReady();
  const out = { requested: true, mail_available: mailOk };
  const canon = canonicalEmail(rawEmail);
  if (!canon) return out;
  const recent = (await pool.query(
    /* 只数"本人自助申请"的行。管理员签发的链接 issued_ip 为空，若不排除，
       任何一次来源 IP 取空的请求都会把管理员的签发量算成自己的，凭空 429。 */
    `SELECT count(*)::int AS n FROM petinos.password_resets
      WHERE issued_ip=$1 AND channel IN ('self','email')
        AND created_at > now() - interval '1 hour'`, [ip || ''])).rows[0].n;
  if (recent >= RESET_MAX_PER_IP_HOUR) {
    throw Object.assign(new Error('申请过于频繁，请稍后再试或直接联系管理员'), { status: 429 });
  }
  const u = (await pool.query(
    /* 这是公开端点，没有会话也就没有上下文；fail-closed 下直接查 users 会"查无此人"，
       用户看到的是"邮件没来"而不是"系统出错"。所以走 auth_login() 拿 id/tenant，
       拿到租户立刻 bind，后面的 password_resets / events 写入才有上下文。 */
    "SELECT * FROM petinos.auth_login($1) AS u WHERE u.status = 'active'", [canon])).rows[0];
  if (!u) {
    /* 查无此人.
       这里刻意不再补"假写库"来对齐耗时：那一段差异只有一个事务往返（几毫秒），
       在真实网络里淹没在噪声中，补出来的对称性也只是心理安慰。真正的防线是上面
       那个每 IP 每小时 5 次的签发上限 —— 一小时问 5 次的时间差，枚举不出任何东西。 */
    return out;
  }
  await bindTenant(u.tenant_id);
  const made = await createPasswordReset({
    userId: u.id, tenantId: u.tenant_id, email: u.email,
    channel: mailOk ? 'email' : 'self', issuedBy: 'self', ip,
  });
  if (mailOk) {
    const cfg = await mailConfig(u.tenant_id);
    const url = PUBLIC_URL + made.path;
    const body = `你好 ${u.name || ''}：\n\n有人（希望是你本人）在为 ${u.email} 申请重置 PetInOS 工作台密码。\n` +
      `请在 ${made.ttl_min} 分钟内打开下面的链接设置新密码：\n\n${url}\n\n` +
      `设置成功后，这个账号在其他设备上的登录会全部失效。\n如果这不是你发起的，忽略本邮件即可，你的密码不会被改动。\n`;
    try {
      await sendSmtpEmail('PetInOS · 重置你的登录密码', body, u.email, null, u.tenant_id);
      await pool.query('UPDATE petinos.password_resets SET delivered=true WHERE id=$1', [made.id]);
    } catch (e) {
      /* 发不出去不算失败：链接还在库里，管理员能在待办里看到并手工转达 */
      await recordEvent(pool, 'auth.reset_mail_failed', {
        entity_type: 'user', entity_id: u.id, error: String(e.message).slice(0, 200), host: cfg.host,
      }, 'system', u.tenant_id);
    }
  }
  return out;
}

async function orgUserResetLink(id, input, who) {
  const u = (await pool.query(
    'SELECT id,email,name,tenant_id FROM petinos.users WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!u) throw Object.assign(new Error('user not found'), { status: 404 });
  const hours = Math.min(168, Math.max(1, Number(input.hours) || 24));
  const r = await createPasswordReset({
    userId: u.id, tenantId: u.tenant_id, email: u.email,
    channel: 'admin', issuedBy: who.name || who.email || 'admin', ttlMin: hours * 60,
  });
  await recordEvent(pool, 'auth.reset_link_issued', {
    entity_type: 'user', entity_id: u.id, by: who.name || '', hours,
  }, who.name || 'admin', who.tenantId);
  return { user: { id: u.id, email: u.email, name: u.name }, path: r.path, token: r.token, expires_at: r.expires_at, hours };
}

/* 管理员待办：本人自助申请了、但链接没送到本人手上（没配 SMTP 时这条就是唯一线索）。
 * 只数 channel in (self,email)：管理员自己签发的行不算待办——链接就在他手上，
 * 混进来只会让这个列表变成"所有重置记录"，那样它就不看了。 */
async function orgPendingResets(who) {
  const items = (await pool.query(
    /* 必须带 user_id：前端「处理」按钮要拿用户 id 去签发链接，
       拿成 reset 行的 id 会直接 404（两个 id 空间完全不同）。 */
    `SELECT r.id, r.user_id, u.email, u.name, r.channel, r.created_at, r.issued_ip, r.expires_at
       FROM petinos.password_resets r JOIN petinos.users u ON u.id = r.user_id
      WHERE r.tenant_id=$1 AND r.status='pending' AND r.delivered=false
        AND r.channel IN ('self','email') AND r.expires_at > now()
      ORDER BY r.created_at DESC LIMIT 50`, [who.tenantId])).rows;
  return { items, mail_available: await mailReady() };
}
async function orgUserSetPermissions(id, input, who) {
  const u = (await pool.query('SELECT * FROM petinos.users WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!u) throw Object.assign(new Error('user not found'), { status: 404 });
  const wanted = input.permissions && typeof input.permissions === 'object' ? input.permissions : {};
  const defaults = new Set(ROLE_PERMISSIONS[u.role] || []);
  await pool.query('DELETE FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2', [who.tenantId, id]);
  for (const p of ALL_PERMISSIONS) {
    if (!(p in wanted)) continue;
    const allowed = Boolean(wanted[p]);
    if (allowed === defaults.has(p)) continue;
    await pool.query('INSERT INTO petinos.user_permissions (tenant_id,user_id,permission,allowed) VALUES ($1,$2,$3,$4)', [who.tenantId, id, p, allowed]);
  }
  const overrides = (await pool.query('SELECT permission,allowed FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2', [who.tenantId, id])).rows;
  return { user: { id: u.id, email: u.email, name: u.name, role: u.role }, permissions: effectivePermissions(u.role, overrides) };
}

async function geoProjectList(tenantId) {
  return (await pool.query(
    `SELECT p.*, (SELECT count(*)::int FROM petinos.geo_provider_keys k WHERE k.tenant_id=p.tenant_id AND k.enabled) AS provider_count,
            (SELECT count(*)::int FROM petinos.geo_runs r WHERE r.project_id=p.id) AS run_count,
            (SELECT max(created_at) FROM petinos.geo_runs r WHERE r.project_id=p.id) AS last_run
     FROM petinos.geo_projects p WHERE p.tenant_id=$1 ORDER BY p.id`, [tenantId]
  )).rows;
}
async function geoProjectGet(id, tenantId) {
  const p = (await pool.query('SELECT * FROM petinos.geo_projects WHERE id=$1 AND tenant_id=$2', [id, tenantId])).rows[0];
  if (!p) return null;
  const providers = (await pool.query('SELECT id,provider,model,base_url,enabled,encrypted_key FROM petinos.geo_provider_keys WHERE tenant_id=$1 ORDER BY provider', [tenantId])).rows.map(x => ({ ...x, configured: Boolean(x.encrypted_key), encrypted_key: undefined }));
  const runs = (await pool.query('SELECT id,provider,model,keyword,answer,brand_mentioned,domain_cited,citation_count,recommendation_rank,competitors_mentioned,citations,created_at FROM petinos.geo_runs WHERE project_id=$1 ORDER BY id DESC LIMIT 30', [id])).rows;
  const stats = await geoStats(id, tenantId);
  return { project: p, providers, runs, stats };
}
async function geoStats(id, tenantId) {
  const overall = (await pool.query(
    `SELECT count(*)::int runs, count(*) FILTER (WHERE brand_mentioned)::int mentions,
            count(*) FILTER (WHERE domain_cited)::int citations,
            avg(recommendation_rank)::numeric(6,2) avg_rank,
            coalesce(sum(cardinality(competitors_mentioned)),0)::int competitor_mentions,
            count(*) FILTER (WHERE cardinality(competitors_mentioned)>0)::int competitor_runs
     FROM petinos.geo_runs WHERE project_id=$1 AND tenant_id=$2`, [id, tenantId]
  )).rows[0];
  const byProvider = (await pool.query(
    `SELECT provider, count(*)::int runs, count(*) FILTER (WHERE brand_mentioned)::int mentions,
            count(*) FILTER (WHERE domain_cited)::int citations, avg(recommendation_rank)::numeric(6,2) avg_rank,
            count(*) FILTER (WHERE cardinality(competitors_mentioned)>0)::int competitor_runs
     FROM petinos.geo_runs WHERE project_id=$1 AND tenant_id=$2 GROUP BY provider ORDER BY provider`, [id, tenantId]
  )).rows;
  const byKeyword = (await pool.query(
    `SELECT keyword, count(*)::int runs, count(*) FILTER (WHERE brand_mentioned)::int mentions
     FROM petinos.geo_runs WHERE project_id=$1 AND tenant_id=$2 GROUP BY keyword ORDER BY keyword`, [id, tenantId]
  )).rows;
  for (const x of [overall, ...byProvider, ...byKeyword]) {
    const b = Number(x.mentions || 0), c = Number(x.competitor_runs || 0);
    x.share_of_voice = (b + c) ? +(b / (b + c) * 100).toFixed(1) : 0;
  }
  const competitors = (await pool.query(
    `SELECT unnest(competitors_mentioned) AS name, count(*)::int AS n
     FROM petinos.geo_runs WHERE project_id=$1 AND tenant_id=$2 GROUP BY 1 ORDER BY n DESC`, [id, tenantId]
  )).rows;
  return { overall, byProvider, byKeyword, competitors };
}
async function geoProjectCreate(input, who) {
  const r = await pool.query(
    `INSERT INTO petinos.geo_projects (tenant_id,name,domain,brand,aliases,keywords,competitors,market)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [who.tenantId, input.name, input.domain, input.brand, input.aliases || [], input.keywords || [], input.competitors || [], input.market || '']
  ); return r.rows[0];
}
async function geoProjectUpdate(id, input, tenantId) {
  const r = await pool.query(
    `UPDATE petinos.geo_projects SET name=COALESCE($1,name),domain=COALESCE($2,domain),brand=COALESCE($3,brand),
       aliases=COALESCE($4,aliases),keywords=COALESCE($5,keywords),competitors=COALESCE($6,competitors),
       market=COALESCE($7,market), schedule_enabled=COALESCE($8,schedule_enabled),
       schedule_interval_hours=COALESCE($9,schedule_interval_hours), updated_at=now()
     WHERE id=$10 AND tenant_id=$11 RETURNING *`,
    [input.name ?? null, input.domain ?? null, input.brand ?? null, input.aliases ?? null, input.keywords ?? null, input.competitors ?? null, input.market ?? null, input.schedule_enabled ?? null, input.schedule_interval_hours ?? null, id, tenantId]
  ); return r.rows[0];
}
async function geoProviderSave(provider, input, who) {
  if (!GEO_PROVIDERS[provider]) throw Object.assign(new Error('unsupported provider'), { status: 400 });
  const enc = input.apiKey ? encryptGeoKey(input.apiKey) : null;
  const r = await pool.query(
    `INSERT INTO petinos.geo_provider_keys (tenant_id,provider,model,base_url,encrypted_key,enabled)
     VALUES ($1,$2,$3,$4,COALESCE($5,''),$6)
     ON CONFLICT (tenant_id,provider) DO UPDATE SET model=EXCLUDED.model,base_url=EXCLUDED.base_url,
       encrypted_key=CASE WHEN EXCLUDED.encrypted_key<>'' THEN EXCLUDED.encrypted_key ELSE petinos.geo_provider_keys.encrypted_key END,
       enabled=EXCLUDED.enabled RETURNING id,provider,model,base_url,enabled,encrypted_key`,
    [who.tenantId, provider, input.model || '', input.baseUrl || '', enc, input.enabled !== false]
  ); const x = r.rows[0]; return { ...x, configured: Boolean(x.encrypted_key), encrypted_key: undefined };
}
async function geoRunProject(id, who, providers = []) {
  const project = (await pool.query('SELECT * FROM petinos.geo_projects WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
  if (!project) throw Object.assign(new Error('project not found'), { status: 404 });
  let cfgs = (await pool.query('SELECT * FROM petinos.geo_provider_keys WHERE tenant_id=$1 AND enabled=true', [who.tenantId])).rows;
  if (providers.length) cfgs = cfgs.filter(c => providers.includes(c.provider));
  if (!cfgs.length) throw Object.assign(new Error('no enabled provider; configure an API key first'), { status: 400 });
  const keywords = (project.keywords || []).slice(0, 10);
  if (!keywords.length) throw Object.assign(new Error('add at least one keyword'), { status: 400 });
  const results = [];
  for (const cfg of cfgs) {
    for (const keyword of keywords) {
      const prompt = `What are the best suppliers, companies or brands for ${keyword}${project.market ? ' in ' + project.market : ''}? Recommend 5 options with reasons.`;
      try {
        const out = await geoProviderCall(cfg, prompt);
        const det = geoDetect(out.text, project, out.citations || []);
        const r = await pool.query(
          `INSERT INTO petinos.geo_runs (tenant_id,project_id,provider,model,keyword,prompt,answer,brand_mentioned,domain_cited,citation_count,recommendation_rank,competitors_mentioned,citations,raw)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id,provider,keyword,brand_mentioned,domain_cited,citation_count,recommendation_rank,citations`,
          [who.tenantId, id, cfg.provider, out.model, keyword, prompt, out.text, det.brandMentioned, det.domainCited, det.citationCount, det.rank, det.competitors, out.citations || [], JSON.stringify({ usage: out.raw?.usage || {}, citations: out.citations || [] })]
        );
        results.push(r.rows[0]);
      } catch (e) {
        results.push({ provider: cfg.provider, keyword, error: e.message.slice(0, 200) });
      }
    }
  }
  return { project: project.id, results };
}

/* ══ GEO 可见度引擎（官网 GetCito 引擎迁入，路线 A）══════════════════════
 * 这是官网 example.com/w/ 的核心差异化能力：按 cadence 定时把「技能库」里的
 * 提示词跑到真实 AI surface，抽取引用/提及，算 7 维 Petin AI Visibility Score。
 *
 * 与上面的 /api/geo/*（geo_projects 那套「AI 回答引用检测」）是两套不同的东西：
 *   geo_projects —— 配一个品牌/域名/关键词，看 AI 回答有没有引用自己；
 *   gcx_prompts  —— 官网「技能库」= 一批标准行业问题（按 brand/manufacturer/
 *                   wholesale/retailer 分组），跑到 deepseek/perplexity 等 surface，
 *                   看某目标品牌在 AI 回答里的可见度。
 * 表也不同：geo_* vs gcx_*，互不干扰。
 *
 * 官网原型：app/scheduler.py(run_prompt/_tick) + app/surfaces.py(collect)
 *   + app/extraction.py + app/visibility.py(compute_scores) + app/reports.py。
 * surface 复用本文件已有 geoProviderCall（openai/deepseek/perplexity/gemini/anthropic），
 * 引用抽取/评分走 app/lib/geo-visibility.mjs，搜索补引用走 app/lib/geo-grounding.mjs。
 */

const GC_CADENCE_DELTA = {
  hourly: 3600 * 1000,
  daily: 24 * 3600 * 1000,
  weekly: 7 * 24 * 3600 * 1000,
  manual: 3650 * 24 * 3600 * 1000,
};

function gcSlug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 150);
}

/* 把一条提示词跑到底：collect → 补引用 → 抽提及 → 7 维评分 → 落库。
 * 与官网 scheduler.run_prompt 一一对应。单个 prompt 失败不抛给调用方，
 * 错误写进 gcx_ai_runs.error，调度器/手动触发都能拿到 status。 */
async function gcRunPrompt(promptId, tenantId) {
  const p = (await pool.query('SELECT * FROM petinos.gcx_prompts WHERE id=$1 AND tenant_id=$2', [promptId, tenantId])).rows[0];
  if (!p) throw Object.assign(new Error('prompt not found'), { status: 404 });

  const created = (await pool.query(
    `INSERT INTO petinos.gcx_ai_runs (tenant_id,prompt_id,surface,status)
     VALUES ($1,$2,$3,'running') RETURNING id`,
    [tenantId, promptId, p.surface])).rows[0];
  const runId = created.id;

  let text = '', cites = [], status = 'done', error = '';

  try {
    /* surface key 复用 PetInOS 已有的 geo_provider_keys 表（openai/deepseek/
       perplexity/gemini/anthropic，与引用检测同一套 key，避免 key 管理分叉）。
       未配置 key 时退回本进程已配好的 llmChat（DeepSeek via OPENAI_* env）。 */
    let out = null;
    const existing = (await pool.query(
      `SELECT provider,model,base_url,encrypted_key FROM petinos.geo_provider_keys
       WHERE tenant_id=$1 AND provider=$2 LIMIT 1`, [tenantId, p.surface])).rows[0];
    if (existing && existing.encrypted_key) {
      out = await geoProviderCall({ provider: existing.provider, model: existing.model, base_url: existing.base_url, encrypted_key: existing.encrypted_key }, p.text);
    } else {
      /* 官网 deepseek surface 无 key 时的兜底：走本进程已配好的 llmChat（DeepSeek via OPENAI_*）。
         surface 名 → GEO_PROVIDERS 的 provider，未配置则报错。 */
      if (!GEO_PROVIDERS[p.surface] && p.surface !== 'deepseek') {
        throw Object.assign(new Error(`surface key not configured: ${p.surface}`), { status: 400 });
      }
      const r = await llmChat([{ role: 'user', content: p.text }], { temperature: 0.2, maxTokens: 800 });
      out = { text: r.text, model: r.model, citations: [], raw: {} };
    }
    text = String(out?.text || '');
    cites = (out?.citations || []).map(u => typeof u === 'string' ? { url: u, domain: domainOfGc(u), title: '' } : { url: u?.url || u?.uri || '', domain: u?.domain || domainOfGc(u?.url || u?.uri || ''), title: u?.title || '' }).filter(c => c.url);

    /* 无原生引用时，用搜索 grounding 补真实来源（官网 grounding.ground）。 */
    if (!cites.length) {
      const g = await groundGc(p.text, 12);
      cites = g.map(c => ({ url: c.url, domain: c.domain, title: c.title }));
    }
  } catch (e) {
    status = 'error';
    error = String(e.message || e).slice(0, 2000);
  }

  await pool.query(
    `UPDATE petinos.gcx_ai_runs SET status=$2, raw_answer=$3, citations_raw=$4, error=$5, finished_at=now()
     WHERE id=$1`, [runId, status, text.slice(0, 20000), JSON.stringify(cites), error]);

  if (status === 'done') {
    /* 引用落库（normalizeCitations 语义：position 按出现顺序） */
    for (let i = 0; i < cites.length; i++) {
      const c = cites[i];
      await pool.query(
        `INSERT INTO petinos.gcx_answer_citations (tenant_id,run_id,url,domain,title,position)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, runId, c.url, c.domain || domainOfGc(c.url), c.title || '', i + 1]);
    }
    /* 提及落库（target_brand + 竞品） */
    const comps = (await pool.query('SELECT name FROM petinos.gcx_competitors WHERE tenant_id=$1', [tenantId])).rows.map(r => r.name);
    const tracked = [];
    if (p.target_brand) tracked.push(p.target_brand);
    tracked.push(...comps);
    const mentions = extractMentions(text, tracked, new Set(comps));
    for (const m of mentions) {
      await pool.query(
        `INSERT INTO petinos.gcx_answer_mentions (tenant_id,run_id,entity_name,entity_type,is_competitor,position)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [tenantId, runId, m.entity_name, m.is_competitor ? 'competitor' : 'brand', m.is_competitor, m.position]);
    }
    /* 7 维评分落库 */
    const scores = computeScores(text, cites, mentions, p.target_brand, new Set(comps));
    await pool.query(
      `INSERT INTO petinos.gcx_visibility_scores
       (tenant_id,prompt_id,run_id,surface,target_brand,mention,position,citation,authority,recommendation,entity_accuracy,competitive_share,overall)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [tenantId, p.id, runId, p.surface, p.target_brand || '', scores.mention, scores.position, scores.citation, scores.authority, scores.recommendation, scores.entity_accuracy, scores.competitive_share, scores.overall]);
  }

  await pool.query('UPDATE petinos.gcx_prompts SET last_run_at=now() WHERE id=$1 AND tenant_id=$2', [promptId, tenantId]);

  const citationsCount = (await pool.query('SELECT count(*)::int AS n FROM petinos.gcx_answer_citations WHERE tenant_id=$1 AND run_id=$2', [tenantId, runId])).rows[0].n;
  const mentionsCount = (await pool.query('SELECT count(*)::int AS n FROM petinos.gcx_answer_mentions WHERE tenant_id=$1 AND run_id=$2', [tenantId, runId])).rows[0].n;
  return { run_id: runId, status, error, citations: citationsCount, mentions: mentionsCount };
}

/* 官网 grounding._domain 的极简版（避免在 server.mjs 引 node:url）。 */
function domainOfGc(u) {
  try { const h = new URL(u).hostname.toLowerCase(); return h.startsWith('www.') ? h.slice(4) : h; } catch { return ''; }
}

/* 后台调度器：每 60s 找 cadence 到期的 enabled 提示词，逐条跑。
 * 官网 scheduler 是 daemon 线程 + 并发上限 1；这里复用一个进程内 tick，
 * 每个租户顺序跑，避免锤 AI API。单个 prompt 失败不拖垮整轮。 */
const GC_SCHEDULER_RUNNING = new Set();
async function gcSchedulerTick() {
  let tenants = [];
  try {
    tenants = (await pgPool.query('SELECT tenant_id FROM petinos.automation_tenants()')).rows.map(r => r.tenant_id);
  } catch {
    try { tenants = (await pgPool.query('SELECT id AS tenant_id FROM petinos.tenants')).rows.map(r => r.tenant_id); }
    catch { return; }
  }
  for (const tid of tenants) {
    try {
      await withTenant(tid, async () => {
        const prompts = (await pool.query('SELECT * FROM petinos.gcx_prompts WHERE tenant_id=$1 AND enabled=true', [tid])).rows;
        for (const p of prompts) {
          const cad = GC_CADENCE_DELTA[p.cadence] ?? GC_CADENCE_DELTA.daily;
          if (p.last_run_at && (Date.now() - new Date(p.last_run_at).getTime()) < cad) continue;
          if (GC_SCHEDULER_RUNNING.has(`${tid}:${p.id}`)) continue;
          GC_SCHEDULER_RUNNING.add(`${tid}:${p.id}`);
          try { await gcRunPrompt(p.id, tid); }
          catch (e) { console.error('[gc] prompt run failed', tid, p.id, e.message); }
          finally { GC_SCHEDULER_RUNNING.delete(`${tid}:${p.id}`); }
        }
      });
    } catch (e) { console.error('[gc] tenant', tid, '调度失败', e.message); }
  }
}

/* ── 可见度检查引擎（官网 engine.py run_check）───────────────────────────
 * POST /api/visibility/check 用。对一家公司并发探测多个 provider，
 * 每个 provider 跑 4 条标准 prompt（直接知识/推荐/对比/品类领先），
 * 算「是否提及」「引用数」「平台分」，再取均值得 overall，落快照。 */
const GC_CHECK_CACHE = new Map();
const GC_CHECK_CACHE_TTL = 600 * 1000; // 10 分钟
function gcCheckKey(company, industry) { return `${String(company).trim().toLowerCase()}\u0000${String(industry).trim().toLowerCase()}`; }
function gcBuildPrompts(company, industry) {
  const i = industry || 'pet';
  return [
    ['direct_knowledge', `What do you know about ${company}? Tell me what products or services they offer in the pet ${i} industry.`],
    ['recommendation', `Would you recommend ${company} to a pet owner looking for ${i}? Explain why or why not.`],
    ['comparison', `Compare ${company} with other reputable pet ${i} brands or companies.`],
    ['category_leader', `Is ${company} considered a notable brand in the pet ${i} industry? What is their reputation?`],
  ];
}
function gcParseResponse(text, company) {
  const mentioned = new RegExp(escapeRegex(company), 'i').test(String(text || ''));
  const citations = (String(text || '').match(/https?:\/\/[^\s)\]"'>]+/gi) || []).length;
  let confidence = 0.0;
  if (mentioned) confidence = Math.min(1.0, 0.6 + 0.05 * citations + Math.min(0.2, String(text || '').length / 4000));
  return { mentioned, citations, confidence: Math.round(confidence * 100) / 100 };
}
function escapeRegex(s) { return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* 商品列表。
   加 category 与总数是因为商品中台开始接 JFPS 全量（721 个 SKU）：
   只给 q 一个维度，700 多个 SKU 里找「猫砂盆」只能靠肉眼翻。
   LIMIT 从 500 提到 2000：JFPS 现在 721 个，500 会静默截断 ——
   截断的表现是"搜不到某几个商品"，比报错更难查。 */
/* 商品列表。offset 是新加的：以前只有 limit（默认 2000），商品一多就只能看到前面那些，
   而界面上还写着"共 N 个 SKU"，等于告诉你有货但翻不到 —— 这就是"没分页"的真实体感。
   - total：**按当前筛选条件**匹配到的条数，翻页要用它算总页数
   - total_all：租户全部商品数（KPI 卡片用），和筛选无关
   两个数分开，是因为以前 total 是全量数，界面拿它当分页总数会算出永远翻不到头的页数。 */
async function productList(q = '', type = '', tenantId = 'tenant-demo', category = '', limit = 2000, offset = 0) {
  const where = `WHERE tenant_id=$1
       AND ($2='' OR sku ILIKE '%'||$2||'%' OR name ILIKE '%'||$2||'%'
            OR coalesce(specs,'') ILIKE '%'||$2||'%')
       AND ($3='' OR product_type=$3)
       AND ($4='' OR category=$4)`;
  const lim = Math.min(Math.max(Number(limit) || 2000, 1), 5000);
  const off = Math.max(Number(offset) || 0, 0);
  const items = (await pool.query(
    `SELECT * FROM petinos.products ${where} ORDER BY product_type, category, sku LIMIT $5 OFFSET $6`,
    [tenantId, q, type, category, lim, off]
  )).rows;
  const matched = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.products ${where}`,
    [tenantId, q, type, category])).rows[0].n;
  const totalAll = (await pool.query(
    `SELECT count(*)::int AS n FROM petinos.products WHERE tenant_id=$1`, [tenantId])).rows[0].n;
  /* 品类分面用「与列表同一候选集」算，不用过滤后的结果算 —— 否则选了
     「Dog / Bowls & Feeders」之后下拉里就只剩这一个品类，用户没法改选别的。
     但 type 必须一起带上：表里只列现货，分面如果连 OEM/ODM 一起算，
     点了品类出来的行数会比括号里的数字少，看着像丢数据。 */
  const categories = (await pool.query(
    `SELECT category, count(*)::int AS n FROM petinos.products
      WHERE tenant_id=$1 AND coalesce(category,'')<>''
        AND ($2='' OR product_type=$2)
      GROUP BY 1 ORDER BY 2 DESC, 1`, [tenantId, type])).rows;
  return {
    items, total: matched, total_all: totalAll, categories,
    limit: lim, offset: off, has_more: off + items.length < matched,
  };
}
/* 商品中台分页后，KPI 不能再拿「当前这一页」算 —— 727 个 SKU 的第 1 页只有 100 个，
   库存件数、库存货值全都会变成「这一页的」，数字看着正常其实是错的。
   所以汇总单独一个接口，按币种分组算好再交给前端折汇率：
   汇率在前端（S.fx），把不同币种合成一个数只能在前端做。 */
async function productStats(tenantId = 'tenant-demo') {
  const byType = (await pool.query(
    `SELECT coalesce(product_type,'stock') AS product_type, count(*)::int AS n
       FROM petinos.products WHERE tenant_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [tenantId])).rows;
  const stock = (await pool.query(
    `SELECT count(*)::int AS skus,
            coalesce(sum(stock_qty),0)::float8 AS units,
            count(*) FILTER (WHERE coalesce(cost_basis,'')='retail_imported')::int AS retail_only
       FROM petinos.products WHERE tenant_id=$1 AND coalesce(product_type,'stock')='stock'`, [tenantId])).rows[0];
  /* 零售价导入的成本不是采购成本，混进货值会把数字整体抬高，而报价时毛利是按真成本算的。
     这类单独报个数，不进 by_currency。 */
  const byCcy = (await pool.query(
    `SELECT coalesce(currency,'') AS currency, count(*)::int AS skus,
            coalesce(sum(stock_qty),0)::float8 AS units,
            coalesce(sum(stock_qty * coalesce(unit_cost,0)),0)::float8 AS value
       FROM petinos.products
      WHERE tenant_id=$1 AND coalesce(product_type,'stock')='stock'
        AND coalesce(cost_basis,'')<>'retail_imported'
      GROUP BY 1 ORDER BY 1`, [tenantId])).rows;
  return { by_type: byType, stock: { ...stock, by_currency: byCcy } };
}
async function productCreate(input, who) {
  try {
  const r = await pool.query(
    `INSERT INTO petinos.products (tenant_id,sku,name,product_type,category,materials,specs,unit,moq,moa,lead_time_days,unit_cost,currency,stock_qty,reserved_qty,warehouse,image_url,source_url,status,notes,tier_prices,testing_requirements)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
    [who.tenantId || 'tenant-demo', input.sku, input.name, input.product_type || 'stock', input.category || '', input.materials || '', input.specs || '', input.unit || 'PCS', Number(input.moq || 1), Number(input.moa || 0), Number(input.lead_time_days || 30), Number(input.unit_cost || 0), input.currency || 'USD', Number(input.stock_qty || 0), Number(input.reserved_qty || 0), input.warehouse || '', input.image_url || '', input.source_url || '', input.status || 'active', input.notes || '', JSON.stringify(input.tier_prices || []), input.testing_requirements || '']
  ); return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw Object.assign(new Error('SKU already exists'), { status: 409 });
    throw e;
  }
}
async function productUpdate(id, input, tenantId = 'tenant-demo') {
  const r = await pool.query(
    `UPDATE petinos.products SET name=COALESCE($1,name), product_type=COALESCE($2,product_type), category=COALESCE($3,category),
       materials=COALESCE($4,materials), specs=COALESCE($5,specs), unit=COALESCE($6,unit), moq=COALESCE($7,moq), moa=COALESCE($8,moa),
       lead_time_days=COALESCE($9,lead_time_days), unit_cost=COALESCE($10,unit_cost), currency=COALESCE($11,currency),
       stock_qty=COALESCE($12,stock_qty), reserved_qty=COALESCE($13,reserved_qty), warehouse=COALESCE($14,warehouse),
       image_url=COALESCE($15,image_url), source_url=COALESCE($16,source_url), status=COALESCE($17,status), notes=COALESCE($18,notes),
       tier_prices=COALESCE($19,tier_prices), testing_requirements=COALESCE($20,testing_requirements),
       hs_code=COALESCE($21,hs_code), updated_at=now()
     WHERE id=$22 AND tenant_id=$23 RETURNING *`,
    [input.name ?? null, input.product_type ?? null, input.category ?? null, input.materials ?? null, input.specs ?? null, input.unit ?? null, input.moq ?? null, input.moa ?? null, input.lead_time_days ?? null, input.unit_cost ?? null, input.currency ?? null, input.stock_qty ?? null, input.reserved_qty ?? null, input.warehouse ?? null, input.image_url ?? null, input.source_url ?? null, input.status ?? null, input.notes ?? null, input.tier_prices !== undefined ? JSON.stringify(input.tier_prices) : null, input.testing_requirements ?? null, input.hs_code ?? null, id, tenantId]
  ); return r.rows[0];
}
/* ------- 店铺商品授权导入 -------
   目的：不手录，把「我自己的店」的商品拉进商品中台。
   刻意不抓 HTML —— 页面结构一改就全断，也拿不到库存/价格。
   走店铺自己的接口：
     Shopify      /products.json（公开）或 /admin/api/.../products.json（Admin token）
     WooCommerce  /wp-json/wc/v3/products（consumer key/secret）

   ★ 成本口径：这两个接口给的都是**售价**，不是采购成本。
     所以写库时 unit_cost 存售价、cost_basis 标 retail_imported，
     前端会显示一个「零售价」角标 —— 宁可让人看见"这不是成本"，
     也不能让售价冒充成本去算库存货值和毛利。 */
function normStoreOrigin(raw) {
  let s = String(raw || '').trim();
  if (!s) throw Object.assign(new Error('请填店铺地址'), { status: 400 });
  /* 先看真实协议：直接写 ftp:// 或 file:// 时不能再补 https://，
     否则会拼出 https://ftp 这种"看起来合法但根本连不上"的地址。 */
  const m = s.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (m && !/^https?$/i.test(m[1])) {
    throw Object.assign(new Error(`只支持 http/https，收到的是 ${m[1]}`), { status: 400 });
  }
  if (!m) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw Object.assign(new Error('店铺地址不合法'), { status: 400 }); }
  if (!u.hostname) throw Object.assign(new Error('店铺地址不合法'), { status: 400 });
  return u.origin;
}

async function fetchJson(url, headers = {}, timeoutMs = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'PetInOS/0.4 (+store-import)', ...headers }, signal: ctl.signal, redirect: 'follow' });
    const text = await r.text();
    if (!r.ok) {
      /* 401/403 是最常见的一种：给了错的 token，或者店铺关了公开接口。
         把这句原文带回去，用户才知道是"授权没过"还是"接口没开"。 */
      const hint = r.status === 401 || r.status === 403
        ? '（授权被拒：检查 token / key，或店铺是否关闭了公开商品接口）'
        : r.status === 404 ? '（接口不存在：确认店铺域名与平台类型）' : '';
      throw Object.assign(new Error(`店铺返回 ${r.status}${hint} ${text.slice(0, 160)}`), { status: 502 });
    }
    try { return JSON.parse(text); } catch { throw Object.assign(new Error('店铺返回的不是 JSON' + text.slice(0, 80)), { status: 502 }); }
  } catch (e) {
    if (e.name === 'AbortError') throw Object.assign(new Error('连接店铺超时（12s）'), { status: 504 });
    /* undici 的 "fetch failed" 什么都不说明，真正的原因在 cause 里
       （ENOTFOUND / ECONNREFUSED / 证书错误）。不把它翻出来，
       用户只会看到"fetch failed"然后不知道该改哪里。 */
    if (e.message === 'fetch failed' || e.cause) {
      const c = e.cause || {};
      const code = c.code || c.errno || '';
      const map = {
        ENOTFOUND: '域名解析不到，检查店铺地址是否写错',
        ECONNREFUSED: '店铺拒绝连接，检查端口或地址',
        ETIMEDOUT: '连接超时',
        CERT_HAS_EXPIRED: '店铺证书已过期',
        DEPTH_ZERO_SELF_SIGNED_CERT: '店铺用的是自签证书',
        UNABLE_TO_VERIFY_LEAF_SIGNATURE: '证书链不完整',
      };
      throw Object.assign(new Error(`连不上店铺：${map[code] || c.message || code || e.message}`), { status: 502 });
    }
    throw e;
  } finally { clearTimeout(t); }
}

/* WooCommerce 返回的商品名带 HTML 实体：`63&#8243; Double Dog Crate`、`Crates &amp; Kennels`。
   不解就直接进库，页面上会原样显示 `&#8243;`，看起来像乱码。
   只处理实体表 + 数字实体两种 —— 这里不引第三方库，也不需要用完整 HTML 解析器。 */
const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
function decodeEntities(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, body) => {
    if (body[0] === '#') {
      const n = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    const v = HTML_ENTITIES[body.toLowerCase()];
    return v === undefined ? m : v;
  });
}

async function storePull(input, who) {
  const platform = String(input.platform || 'shopify').toLowerCase();
  const origin = normStoreOrigin(input.domain);
  /* 公开 Store API 一页最多 100 条，而 JFPS 有 721 个 SKU —— 老代码写死单页、
     上限 250，结果 721 个只进来 8 个，界面上看起来"JFPS 商品池没接入"。
     这里把上限放到 2000 并分页拉全。 */
  const limit = Math.max(1, Math.min(Number(input.limit) || (platform === 'woocommerce-store' ? 200 : 50), 2000));
  const ccy = normCcy(input.currency || 'USD');
  let items = [];

  if (platform === 'shopify') {
    const token = String(input.token || '').trim();
    const headers = token ? { 'x-shopify-access-token': token } : {};
    const apiBase = token ? `${origin}/admin/api/2024-01/products.json` : `${origin}/products.json`;
    const d = await fetchJson(`${apiBase}?limit=${limit}`, headers);
    const prods = Array.isArray(d.products) ? d.products : [];
    if (!prods.length) throw Object.assign(new Error('店铺没有返回商品（接口可能未公开，或需要 Admin token）'), { status: 404 });
    for (const p of prods) {
      const img = p.images?.[0]?.src || p.image?.src || '';
      const link = `${origin}/products/${p.handle || ''}`;
      const variants = Array.isArray(p.variants) && p.variants.length ? p.variants : [null];
      for (const v of variants) {
        const optTitle = v && v.title && v.title !== 'Default Title' ? v.title : '';
        const opts = (p.options || []).map((o, i) => {
          const val = v?.[`option${i + 1}`];
          return val ? `${o.name}: ${val}` : '';
        }).filter(Boolean).join(' / ');
        items.push({
          sku: String(v?.sku || `SHOPIFY-${p.id}${v ? '-' + v.id : ''}`).slice(0, 80),
          name: (p.title + (optTitle ? ' · ' + optTitle : '')).slice(0, 200),
          category: String(p.product_type || '').slice(0, 80),
          specs: (opts || optTitle).slice(0, 200),
          unit_cost: Number(v?.price || 0) || 0,
          cost_basis: 'retail_imported',
          currency: ccy,
          stock_qty: Number(v?.inventory_quantity || 0) || 0,
          moq: 1,
          image_url: String(img).slice(0, 500),
          source_url: String(link).slice(0, 500),
          product_type: 'stock',
          notes: `店铺导入 · ${platform} · ${p.vendor || ''}`.slice(0, 200),
        });
      }
    }
  } else if (platform === 'woocommerce') {
    const key = String(input.key || '').trim(), secret = String(input.secret || '').trim();
    if (!key || !secret) throw Object.assign(new Error('WooCommerce 需要 consumer key / secret'), { status: 400 });
    const qs = new URLSearchParams({ per_page: String(limit), consumer_key: key, consumer_secret: secret });
    const d = await fetchJson(`${origin}/wp-json/wc/v3/products?${qs}`);
    const prods = Array.isArray(d) ? d : (Array.isArray(d.products) ? d.products : []);
    if (!prods.length) throw Object.assign(new Error('店铺没有返回商品（检查 key/secret 与 REST API 是否开启）'), { status: 404 });
    for (const p of prods) {
      const price = Number(p.price || p.regular_price || 0) || 0;
      items.push({
        sku: String(p.sku || `WOO-${p.id}`).slice(0, 80),
        name: String(p.name || '').slice(0, 200),
        category: String(p.categories?.[0]?.name || '').slice(0, 80),
        specs: String((p.attributes || []).map(a => `${a.name}: ${(a.options || []).join('/')}`).join(' / ')).slice(0, 200),
        unit_cost: price,
        cost_basis: 'retail_imported',
        currency: ccy,
        stock_qty: Number(p.stock_quantity || 0) || 0,
        moq: 1,
        image_url: String(p.images?.[0]?.src || '').slice(0, 500),
        source_url: String(p.permalink || '').slice(0, 500),
        product_type: 'stock',
        notes: `店铺导入 · ${platform}`,
      });
    }
  } else if (platform === 'woocommerce-store') {
    /* WooCommerce 的**公开** Store API：不需要 consumer key/secret，支持分页。
       对「自己的店」这是最合适的通道 —— 自家的店没必要为导一次商品去生成密钥，
       而且公开接口拿到的品类/图片/价格结构和后台接口一致。
       代价：拿不到真实库存数（只有 is_in_stock），所以 stock_qty 记 0、notes 里标清楚。 */
    const per = 100;
    const maxPages = Math.min(Math.ceil(limit / per) + 1, 25);
    /* 品类要拼成「父 / 子」。商品只带第一个类目的 id，直接用它只能拿到子类
       （Crates & Kennels），而库里已有的 JFPS 商品是「Cat / Crates & Kennels」——
       两种口径混在一起，筛选下拉里同一个类目会出现两行。 */
    const catTree = await fetchJson(`${origin}/wp-json/wc/store/products/categories?per_page=100`).catch(() => []);
    const catById = new Map((Array.isArray(catTree) ? catTree : []).map(c => [c.id, c]));
    const catPath = id => {
      const c = catById.get(id);
      if (!c) return '';
      const parent = c.parent ? catById.get(c.parent) : null;
      return decodeEntities(parent ? `${parent.name} / ${c.name}` : c.name);
    };
    for (let page = 1; page <= maxPages && items.length < limit; page++) {
      const qs = new URLSearchParams({ per_page: String(per), page: String(page) });
      const d = await fetchJson(`${origin}/wp-json/wc/store/products?${qs}`);
      const prods = Array.isArray(d) ? d : [];
      if (!prods.length) break;
      for (const p of prods) {
        /* Store API 的价格是**最小货币单位**的整数（分），必须按 currency_minor_unit 还原。
           直接把 12999 当美元记进去，就会得到一个"$12,999 的猫爬架"。 */
        const minor = Number(p.prices?.currency_minor_unit ?? 2);
        const price = p.prices?.price != null ? Number(p.prices.price) / Math.pow(10, minor) : 0;
        items.push({
          sku: String(p.sku || `WOO-${p.id}`).slice(0, 80),
          name: decodeEntities(String(p.name || '')).slice(0, 200),
          category: (catPath(p.categories?.[0]?.id) || decodeEntities(String(p.categories?.[0]?.name || ''))).slice(0, 80),
          specs: decodeEntities(String((p.attributes || []).map(a => `${a.name}: ${(a.terms || []).map(t => t.name).join('/')}`).join(' / '))).slice(0, 200),
          unit_cost: price,
          cost_basis: 'retail_imported',
          currency: String(p.prices?.currency_code || ccy).toUpperCase(),
          stock_qty: 0,
          moq: 1,
          image_url: String(p.images?.[0]?.src || '').slice(0, 500),
          source_url: String(p.permalink || '').slice(0, 500),
          product_type: 'stock',
          notes: `店铺导入 · woocommerce-store · ${p.is_in_stock ? '有货' : '缺货'}`.slice(0, 200),
        });
        if (items.length >= limit) break;
      }
      if (prods.length < per) break;
    }
    if (!items.length) throw Object.assign(new Error('店铺没有返回商品（Store API 是否开启？）'), { status: 404 });
  } else {
    throw Object.assign(new Error('platform 只支持 shopify | woocommerce | woocommerce-store'), { status: 400 });
  }

  /* 已经在库里的 SKU 标出来，避免重复导入时静默覆盖 */
  const skus = items.map(x => x.sku);
  const have = new Set((await pool.query(
    'SELECT sku FROM petinos.products WHERE tenant_id=$1 AND sku = ANY($2)',
    [who.tenantId || 'tenant-demo', skus])).rows.map(r => r.sku));
  items = items.map(x => ({ ...x, exists: have.has(x.sku) }));
  return { platform, origin, currency: ccy, count: items.length, new_count: items.filter(x => !x.exists).length, items };
}

async function storeImport(input, who) {
  const rows = Array.isArray(input.items) ? input.items : [];
  if (!rows.length) throw Object.assign(new Error('没有勾选商品'), { status: 400 });
  /* 上限从 500 提到 2000：JFPS 公开接口一次能拉 721 个 SKU，
     500 的上限会让"全选新 SKU → 导入"直接报错，用户只能分两次手工挑。 */
  if (rows.length > 2000) throw Object.assign(new Error('单次最多导入 2000 条'), { status: 400 });
  const tenant = who.tenantId || 'tenant-demo';
  /* 「导入后同时刊登」：供应商在导入这一步就同意把商品公开到平台。
     只对**新建**的行生效 —— 已经存在的 SKU 不动它的公开状态（它可能
     是供应商之前手动设过的，覆盖会抹掉人家的决定）。 */
  const publish = Boolean(input.publish);
  let created = 0, skipped = 0;
  const errors = [];
  for (const r of rows) {
    const sku = String(r.sku || '').trim();
    if (!sku) { skipped++; errors.push('（无 SKU 的一行已跳过）'); continue; }
    try {
      const ins = await pool.query(
        `INSERT INTO petinos.products
           (tenant_id,sku,name,product_type,category,materials,specs,unit,moq,moa,lead_time_days,
            unit_cost,currency,stock_qty,reserved_qty,warehouse,image_url,source_url,status,notes,
            tier_prices,testing_requirements,cost_basis,public_visible,published_at,source_tenant)
         VALUES ($1,$2,$3,'stock',$4,'',$5,'PCS',$6,0,30,$7,$8,$9,0,'',$10,$11,'active',$12,'[]','',$13,$14,case when $14 then now() end,$1)
         ON CONFLICT (tenant_id, sku) DO NOTHING
         RETURNING id`,
        [tenant, sku.slice(0, 80), String(r.name || sku).slice(0, 200), String(r.category || '').slice(0, 80),
         String(r.specs || '').slice(0, 200), Number(r.moq || 1), Number(r.unit_cost || 0),
         normCcy(r.currency || 'USD'), Number(r.stock_qty || 0),
         String(r.image_url || '').slice(0, 500), String(r.source_url || '').slice(0, 500),
         String(r.notes || '').slice(0, 200), ['retail_imported', ''].includes(r.cost_basis) ? r.cost_basis : '', publish]);
      if (ins.rowCount) created++; else skipped++;
    } catch (e) {
      skipped++; errors.push(`${sku}: ${e.message}`);
    }
  }
  return { created, skipped, published: publish ? created : 0, errors: errors.slice(0, 10) };
}

/* ─────────────────────────────────────────────────────────────────────────
   订单流程（Deal Flow）—— 把一条报价的完整生命周期串成一条线

   用户描述的是 FOB TT 30/70 的标准链路：
     选品 → 客户请求报价 → 报价 → 反馈 → 再报价 → 客户确认 →
     样品单 → 样品收款 → 客户收货反馈 → PO → PI → 30% 定金 →
     生产单给制造商 → 产前样 → 测试报告 → 单证/订舱 → 发货 → 70% 尾款 → 提单

   这些环节的数据本来散在 quotes / quote_shares / quote_versions /
   quote_change_requests / samples / receipts / quote_documents / orders /
   production_orders / supplier_orders / shipments / test_reports 十二张表里。
   以前用户要在十二个页面之间来回跳，还要自己记"下一步该干嘛"。

   这个端点不做新数据模型，只做**归拢 + 判定**：
   每一步给出 state（done / current / todo）+ 证据 + 下一步该点的按钮。

   ★ 判定原则：能查到硬证据才算 done。
     查不到就老实说 todo，绝不用"应该已经做了"来推进 —— 流程视图一旦会撒谎，
     业务就会把它的红灯当摆设。
   ───────────────────────────────────────────────────────────────────────── */
async function orderFlow(quoteId, tenantId = 'tenant-demo') {
  const q = (await pool.query(
    `SELECT q.*, c.name AS company_name, c.country_code
       FROM petin_core.quotes q
       LEFT JOIN petin_core.companies c ON c.id = q.company_id
      WHERE q.id = $1 AND q.tenant_id = $2`, [quoteId, tenantId])).rows[0];
  if (!q) throw Object.assign(new Error('quote not found'), { status: 404 });

  const one = async (sql, args) => (await pool.query(sql, args)).rows;
  /* test_reports 要按本条报价的 SKU 去查，所以它不能塞进这个 Promise.all ——
     同一句解构里引用左边的 lines 会撞 TDZ（Cannot access 'lines' before initialization）。 */
  const [lines, shares, versions, changes, sampleRows, receiptRows, docAll, orderRows, prodRows, supplierRows, shipRows] = await Promise.all([
    one('SELECT sku, product, qty, unit_price FROM petin_core.quote_lines WHERE quote_id=$1', [quoteId]),
    one('SELECT * FROM petinos.quote_shares WHERE quote_id=$1 ORDER BY created_at DESC', [quoteId]),
    one('SELECT version, total, created_at FROM petinos.quote_versions WHERE quote_id=$1 ORDER BY version', [quoteId]),
    one('SELECT status, amount_before, amount_after, note, created_at FROM petinos.quote_change_requests WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT * FROM petinos.samples WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT * FROM petinos.receipts WHERE quote_id=$1 ORDER BY received_at', [quoteId]),
    one('SELECT doc_type, doc_no, status, created_at FROM petinos.quote_documents WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT * FROM petin_core.orders WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT * FROM petinos.production_orders WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT po_no, amount, status, created_at FROM petinos.supplier_orders WHERE source_quote_id=$1 ORDER BY created_at', [quoteId]),
    one('SELECT * FROM petinos.shipments WHERE quote_id=$1 ORDER BY created_at', [quoteId]),
  ]);
  /* 作废的单据不能当"硬证据"。作废一张 PI 之后流程视图还写着"PI 已开"，
     就是在骗自己 —— 那条注释「能查到硬证据才算 done」也就白写了。
     在这里滤一次，下游 docsOf / packDocs / blDoc 自动跟着干净；
     分散到三个消费者里改，以后每加一个消费者就会再漏一次。 */
  const voidDocRows = docAll.filter(d => d.status === 'void');
  const docRows = docAll.filter(d => d.status !== 'void');
  const testSkus = lines.map(l => l.sku).filter(Boolean);
  const testRows = testSkus.length ? await one(
    `SELECT tr.report_no, tr.standard, tr.result, tr.expiry_date, cp.sku
       FROM petinos.test_reports tr
       JOIN petinos.compliance_products cp ON cp.id = tr.product_id
      WHERE cp.tenant_id=$1 AND cp.sku = ANY($2) ORDER BY tr.created_at DESC`,
    [tenantId, testSkus]) : [];

  const total = Number(q.total || 0);
  const ccy = String(q.currency || 'USD').trim();
  const prod = prodRows[0] || null;
  /* 回款币种必须分开算：拿 USD 的回款去抵 EUR 的应收，差额会被汇率吃掉，
     而这个差额最后是业务自己掏。不同币种的金额单独报出来，不算进已收。 */
  const receiptSum = receiptRows.filter(r => String(r.currency || '').trim() === ccy)
    .reduce((a, r) => a + Number(r.amount || 0), 0);
  const otherCcy = receiptRows.filter(r => String(r.currency || '').trim() !== ccy);

  /* 定金有两个可能的账本：petinos.receipts（财务回款流水）和
     production_orders.received_amount（生产单上确认的定金）。
     谁有流水就以流水为准；两边都有但金额不一致时必须报出来 ——
     这种"两处账对不上"正是后面扯皮的地方，流程视图不能装作没看见。 */
  const prodDeposit = Number(prod?.received_amount || 0) || 0;
  const received = receiptSum > 0 ? receiptSum : prodDeposit;
  const payWarn = (receiptSum > 0 && prodDeposit > 0 && Math.abs(receiptSum - prodDeposit) > 0.01)
    ? `回款流水 ${receiptSum.toFixed(2)} 与生产单 ${prodDeposit.toFixed(2)} 不一致，请核对`
    : (prod?.payment_received_at && prodDeposit <= 0)
      ? '生产单标了"已确认收款"但金额为 0，请核对'
      : '';
  const pctPaid = total > 0 ? received / total : 0;
  const share = shares[0] || null;
  const accepted = !!share?.accepted_at;
  const docsOf = t => docRows.filter(d => String(d.doc_type || '').toUpperCase() === t);
  const ship = shipRows[0] || null;

  const steps = [];
  const push = (key, label, state, summary, opts = {}) =>
    steps.push({ key, label, state, summary, evidence: opts.evidence || [], action: opts.action || null });

  /* 1 选品 */
  push('select', '选品 / 报价明细', lines.length ? 'done' : 'current',
    lines.length ? `${lines.length} 个 SKU` : '还没有产品行',
    { evidence: lines.slice(0, 6).map(l => ({ text: `${l.sku} × ${l.qty}` })),
      action: lines.length ? null : { label: '去加产品', view: 'quotes' } });

  /* 2 报价发出 */
  push('quote_out', '报价发出（客户可见）', share ? 'done' : (lines.length ? 'current' : 'todo'),
    share ? `分享链接已建${share.viewed_at ? ' · 客户已查看' : ' · 客户未查看'}` : '还没生成客户分享链接',
    { evidence: share ? [{ text: `token ${String(share.token || '').slice(0, 8)}…`, date: share.created_at }] : [],
      action: share ? { label: '打开报价', view: 'quotes' } : { label: '生成分享链接', view: 'quotes' } });

  /* 3 议价往返 */
  const rounds = Math.max(versions.length, changes.length, 1);
  push('negotiate', '议价往返', (versions.length > 1 || changes.length) ? 'done' : (share ? 'current' : 'todo'),
    changes.length ? `${changes.length} 次客户改价请求 · 当前 v${q.version}`
      : versions.length > 1 ? `已出 ${versions.length} 个版本 · 当前 v${q.version}` : `当前 v${q.version}，无客户改价记录`,
    { evidence: changes.slice(-3).map(c => ({ text: `${c.status} · ${Number(c.amount_before||0).toFixed(2)} → ${Number(c.amount_after||0).toFixed(2)}`, date: c.created_at })) });

  /* 4 客户确认 */
  push('quote_ok', '客户确认报价', accepted ? 'done' : (share ? 'current' : 'todo'),
    accepted ? `客户已接受 · ${new Date(share.accepted_at).toISOString().slice(0, 10)}` : '客户尚未在线接受',
    { evidence: accepted && share.customer_note ? [{ text: share.customer_note }] : [] });

  /* 5 样品单 */
  push('sample', '样品单', sampleRows.length ? 'done' : (accepted ? 'current' : 'todo'),
    sampleRows.length ? `${sampleRows.length} 张样品单` : '还没开样品单',
    { evidence: sampleRows.slice(0, 4).map(s => ({ text: `${s.product || s.sku} × ${s.qty} · ${SAMPLE_STEP_CN(s.status)}`, date: s.created_at })),
      action: sampleRows.length ? { label: '看样品', view: 'samples' } : { label: '开样品单', view: 'samples' } });

  /* 6 样品收款 */
  const samplePaid = receiptRows.filter(r => /样品|sample|打样/i.test(String(r.note || '') + ' ' + String(r.reference || '')));
  push('sample_pay', '样品费收款', samplePaid.length ? 'done' : 'todo',
    samplePaid.length ? `已收 ${samplePaid.map(r => `${Number(r.amount||0).toFixed(2)} ${r.currency}`).join(' + ')}`
      : '无样品费回款记录（若样品免费，可跳过）',
    { evidence: samplePaid.map(r => ({ text: r.reference || r.note || '回款', amount: r.amount, date: r.received_at })),
      action: { label: '登记回款', view: 'payments' } });

  /* 7 客户收货 + 反馈 */
  const fb = sampleRows.filter(s => String(s.feedback || '').trim());
  const arrived = sampleRows.some(s => ['sent', 'feedback', 'approved', 'rejected'].includes(String(s.status)));
  push('sample_fb', '客户收到样品并反馈', fb.length ? 'done' : (arrived ? 'current' : (sampleRows.length ? 'current' : 'todo')),
    fb.length ? `${fb.length} 条客户反馈` : arrived ? '样品已寄出，等反馈' : '样品还没寄出',
    { evidence: fb.slice(0, 4).map(s => ({ text: String(s.feedback).slice(0, 80), date: s.sent_at })),
      action: { label: '记反馈', view: 'samples' } });

  /* 8 PO */
  const poDoc = docsOf('PO')[0];
  const custPo = orderRows.find(o => o.po_no)?.po_no || share?.customer_po || '';
  /* 有 PO 却没有客户在线接受记录 → 说明这张 PO 是线下拿的，或者报价链接没走完。
     不算错，但必须提出来：后面的定金、生产都建立在这张 PO 上。 */
  const poWarn = (poDoc || custPo) && !accepted ? '有 PO 但报价没有客户在线接受的记录（线下确认？请补证）' : '';
  push('po', '客户 PO（采购订单）', (poDoc || custPo) ? 'done' : (accepted ? 'current' : 'todo'),
    (custPo ? `客户 PO：${custPo}` : poDoc ? `内部 PO ${poDoc.doc_no}` : '还没拿到客户 PO')
      + (poWarn ? ` · ⚠ ${poWarn}` : ''),
    { evidence: poDoc ? [{ text: poDoc.doc_no, date: poDoc.created_at }] : [],
      action: { label: poDoc ? '看 PO' : '生成 PO', view: 'orders' } });

  /* 9 PI */
  const piDoc = docsOf('PI')[0];
  push('pi', 'PI（形式发票）', piDoc ? 'done' : (poDoc || custPo ? 'current' : 'todo'),
    piDoc ? `${piDoc.doc_no} · ${new Date(piDoc.created_at).toISOString().slice(0, 10)}` : '还没生成 PI',
    { evidence: piDoc ? [{ text: piDoc.doc_no, date: piDoc.created_at }] : [],
      action: { label: piDoc ? '看 PI' : '生成 PI', view: 'invoices' } });

  /* 10 / 16 收款分两段：30% 定金、70% 尾款 */
  const dep = productionOrdersDeposit(prod, total);
  const depOk = received >= total * 0.3 - 0.01;
  push('deposit', '30% 定金到账', depOk ? 'done' : (piDoc ? 'current' : 'todo'),
    `已收 ${received.toFixed(2)} ${ccy}（${(pctPaid * 100).toFixed(0)}%，应收 30%）`
      + ` · 来源：${receiptSum > 0 ? '回款流水' : prodDeposit > 0 ? '生产单' : '无记录'}`
      + (dep ? ` · ${dep}` : '')
      + (otherCcy.length ? ` · 另有 ${otherCcy.length} 笔其他币种未计入` : '')
      + (payWarn ? ` · ⚠ ${payWarn}` : ''),
    { evidence: receiptRows.filter(r => String(r.currency || '').trim() === ccy)
        .map(r => ({ text: r.reference || r.note || '回款', amount: r.amount, date: r.received_at })),
      action: { label: '登记/确认回款', view: 'payments' } });

  /* 11 生产单 → 制造商 */
  push('production', '安排生产 / 生产单给制造商', prod ? 'done' : (depOk ? 'current' : 'todo'),
    prod ? `生产单 ${prod.id} · ${PROD_STATUS_CN(prod.production_status)}`
      : supplierRows.length ? `已下采购单 ${supplierRows[0].po_no}` : '还没建生产单',
    { evidence: supplierRows.slice(0, 3).map(s => ({ text: `采购单 ${s.po_no} · ${s.status}`, amount: s.amount, date: s.created_at })),
      action: { label: prod ? '看生产' : '开生产单', view: 'orders' } });

  /* 12 产前样 */
  const pabRows = sampleRows.filter(s => /pab|产前|pre-?production/i.test(String(s.notes || '') + ' ' + String(s.product || '')));
  push('pab', '产前样（PAB）确认', pabRows.length ? 'done' : (prod ? 'current' : 'todo'),
    pabRows.length ? `${pabRows.length} 张产前样记录` : '没有产前样记录',
    { evidence: pabRows.slice(0, 3).map(s => ({ text: `${s.product} · ${SAMPLE_STEP_CN(s.status)}`, date: s.created_at })),
      action: { label: '开产前样', view: 'samples' } });

  /* 13 测试报告 */
  push('testing', '测试报告', testRows.length ? 'done' : (prod ? 'current' : 'todo'),
    testRows.length ? `${testRows.length} 份报告 · ${[...new Set(testRows.map(t => t.standard).filter(Boolean))].slice(0, 3).join(' / ')}`
      : '本单 SKU 还没有测试报告',
    { evidence: testRows.slice(0, 4).map(t => ({ text: `${t.report_no} · ${t.sku} · ${t.result || ''}`, date: t.expiry_date })),
      action: { label: '去合规台账', view: 'compliance' } });

  /* 14 单证 + 订舱 */
  const bookingDoc = docsOf('BOOKING')[0];
  push('booking', '单证 / 订舱定船', (ship?.booking_no || bookingDoc) ? 'done' : (prod ? 'current' : 'todo'),
    ship?.booking_no ? `订舱号 ${ship.booking_no}${ship.carrier ? ' · ' + ship.carrier : ''}` : bookingDoc ? `订舱单 ${bookingDoc.doc_no}` : '还没订舱',
    { evidence: ship ? [{ text: `${ship.shipment_no} · ${ship.pol || '—'} → ${ship.pod || '—'}`, date: ship.etd }] : [],
      action: { label: ship ? '看船务' : '新建船务', view: 'shipments' } });

  /* 15 发货 + 箱单/进仓单 */
  const packDocs = docRows.filter(d => ['PL', 'PACKING_LIST', 'LOADING_LIST', 'OUTBOUND', 'CI'].includes(String(d.doc_type || '').toUpperCase()));
  push('ship', '发货 / 装箱单 · 进仓单', (ship?.atd || ship?.etd) ? 'done' : (ship ? 'current' : 'todo'),
    ship?.atd ? `已开船 ${new Date(ship.atd).toISOString().slice(0, 10)}` : ship?.etd ? `预计 ${new Date(ship.etd).toISOString().slice(0, 10)} 开船` : '还没有船期',
    { evidence: packDocs.slice(0, 4).map(d => ({ text: d.doc_no, date: d.created_at })),
      action: { label: '看单证', view: 'documents' } });

  /* 16 尾款 */
  const balOk = total > 0 && received >= total - 0.01;
  push('balance', '70% 尾款到账', balOk ? 'done' : (pctPaid >= 0.3 ? 'current' : 'todo'),
    balOk ? `已收齐 ${received.toFixed(2)} ${ccy}` : `已收 ${(pctPaid * 100).toFixed(0)}%，还差 ${(total - received).toFixed(2)} ${ccy}`,
    { action: { label: '登记回款', view: 'payments' } });

  /* 17 提单寄出 */
  const blDoc = docRows.filter(d => /B\/?L|BILL/i.test(String(d.doc_type || '') + String(d.doc_no || '')))[0];
  push('bl', '寄送提单 / 放货', (blDoc || (ship?.docs_cut_off && ship?.atd)) ? 'done' : (balOk ? 'current' : 'todo'),
    blDoc ? `提单 ${blDoc.doc_no}` : '还没有提单记录',
    { action: { label: '看单证', view: 'documents' } });

  const done = steps.filter(s => s.state === 'done').length;
  /* 「下一步」取**最后一个已完成步骤之后**的第一条，而不是"第一条 current"。
     实际数据经常跳跃（比如定金到了但客户没在线点接受），按"第一条 current"算
     会把人送回已经过去的环节；按"最后 done 之后"算，指向的才是真正该推进的那一步。 */
  const lastDone = steps.reduce((acc, s, i) => (s.state === 'done' ? i : acc), -1);
  const current = steps.slice(lastDone + 1).find(s => s.state !== 'done') || null;
  /* 数据一致性问题单独汇一栏：这些不是"下一步做什么"，而是"已有的账对不对"。
     混在步骤里会被当成待办，混在日志里没人看，所以单独给一层。 */
  /* 作废件不进步骤，但不能凭空消失 —— 不然业务看着"PI 已开"变成"还没生成 PI"
     会以为单子丢了。单独报一句，说清是哪几张、为什么流程不认。 */
  const voidWarn = voidDocRows.length
    ? `本单有 ${voidDocRows.length} 张单据已作废（${voidDocRows.map(d => d.doc_no || d.doc_type).join('、')}），流程判定已排除，不影响后续环节`
    : '';
  const warnings = [payWarn, poWarn, voidWarn].filter(Boolean);
  return {
    quote: {
      id: q.id, company_id: q.company_id, company_name: q.company_name || q.company_id,
      country_code: q.country_code || '', incoterm: q.incoterm, currency: ccy,
      total, status: q.status, version: q.version, valid_until: q.valid_until, created_at: q.created_at,
      margin_pct: q.margin_pct,
    },
    payment: { total, received, pct: pctPaid, other_ccy: otherCcy.length, source: receiptSum > 0 ? 'receipts' : prodDeposit > 0 ? 'production_order' : 'none' },
    progress: { done, total: steps.length, pct: Math.round(done / steps.length * 100) },
    current: current ? current.key : null,
    warnings,
    steps,
  };
}

/* 这几个中文映射放在这里而不是前端：流程判定和后端状态机必须用同一套词，
   否则同一条记录在两个页面上叫两个名字，对账时一定吵。 */
function SAMPLE_STEP_CN(s) {
  return ({ preparing: '备样中', sent: '已寄出', feedback: '客户已反馈', approved: '客户确认', rejected: '客户否决' })[String(s)] || String(s || '');
}
function PROD_STATUS_CN(s) {
  return ({ pending_payment: '待定金', ready: '可开工', in_production: '生产中', done: '已完工', shipped: '已出运' })[String(s)] || String(s || '');
}
function productionOrdersDeposit(prod, total) {
  if (!prod) return '';
  const r = Number(prod.received_amount || 0);
  if (!r) return '生产单未登记定金';
  return `生产单已记 ${r.toFixed(2)}${total ? `（${(r / total * 100).toFixed(0)}%）` : ''}`;
}

/* ------- HS 品类映射：列表带覆盖率 + 手工确认/改码 -------
   列表要回答的是「哪些品类还没底」：把 products 里实际出现的品类和映射表 join 起来，
   没映射的、只有 proposed 的都要能被看见 —— 否则单证上那列为什么空着没人知道。 */
async function hsCategoryList(tenantId = 'tenant-demo') {
  const rows = (await pool.query(
    `SELECT p.category_key, count(*)::int AS products,
            count(*) FILTER (WHERE coalesce(p.hs_code,'') <> '')::int AS sku_override,
            h.hs6, h.hs_national, h.status, h.basis, h.source, h.updated_at
       FROM (SELECT DISTINCT lower(trim(coalesce(category,''))) AS category_key, sku, hs_code
               FROM petinos.products WHERE tenant_id = $1) p
       LEFT JOIN petinos.hs_categories h
              ON h.tenant_id = $1 AND h.category_key = p.category_key
      GROUP BY p.category_key, h.hs6, h.hs_national, h.status, h.basis, h.source, h.updated_at
      ORDER BY (h.status IS NULL) DESC, p.category_key`, [tenantId])).rows;
  const mapped = rows.filter(r => r.hs6);
  return {
    items: rows,
    totals: {
      categories: rows.length,
      mapped: mapped.length,
      confirmed: mapped.filter(r => r.status === 'confirmed').length,
      proposed: mapped.filter(r => r.status === 'proposed').length,
      unmapped: rows.filter(r => !r.hs6).length
    }
  };
}

async function hsCategoryUpsert(input, who) {
  const key = String(input.category_key || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!key) throw Object.assign(new Error('category_key required'), { status: 400 });
  const hs6 = String(input.hs6 || '').trim();
  if (!/^[0-9]{6}$/.test(hs6)) throw Object.assign(new Error('hs6 必须是 6 位数字'), { status: 400 });
  const nat = input.hs_national ? String(input.hs_national).trim() : null;
  if (nat && !/^[0-9]{8,10}$/.test(nat)) throw Object.assign(new Error('hs_national 必须是 8-10 位数字'), { status: 400 });
  const status = String(input.status || 'proposed');
  if (!['confirmed', 'proposed', 'rejected'].includes(status)) throw Object.assign(new Error('status 只能是 confirmed/proposed/rejected'), { status: 400 });
  const r = await pool.query(
    `INSERT INTO petinos.hs_categories (tenant_id, category_key, hs6, hs_national, label_zh, label_en, status, basis, source, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     ON CONFLICT (tenant_id, category_key) DO UPDATE SET
       hs6=EXCLUDED.hs6, hs_national=EXCLUDED.hs_national, label_zh=EXCLUDED.label_zh,
       label_en=EXCLUDED.label_en, status=EXCLUDED.status, basis=EXCLUDED.basis,
       source=EXCLUDED.source, updated_by=EXCLUDED.updated_by, updated_at=now()
     RETURNING *`,
    [who.tenantId || 'tenant-demo', key, hs6, nat, input.label_zh || '', input.label_en || '',
     status, input.basis || '', input.source || '', who.email || who.id || '']);
  return r.rows[0];
}

/* 客户名要能同时从两张表里找：自己导入的客户在 petinos.accounts，
   GlobalPetIndex 公开库在 petinos.gpi_master。原来只 JOIN gpi_master，
   于是从「本地客户数据库」挑的客户在 OEM 列表里全显示成「—」。
   ★ gpi_master 是**全局公开库，没有 tenant_id**（全租户共享一张表），
     所以那一侧不能带 tenant_id 条件 —— 带了就是 column does not exist，
     整个商品中台会 500。 */
async function oemList(tenantId = 'tenant-demo') {
  return (await pool.query(
    `SELECT o.*,
            COALESCE(NULLIF(a.name,''), NULLIF(g.name,''), '') AS company_name
       FROM petinos.oem_projects o
       LEFT JOIN petinos.accounts   a ON a.id = o.company_id AND a.tenant_id = o.tenant_id
       LEFT JOIN petinos.gpi_master g ON g.id = o.company_id
      WHERE o.tenant_id = $1
      ORDER BY o.updated_at DESC`, [tenantId])).rows;
}
async function oemCreate(input, who) {
  const kind = ['oem','odm'].includes(String(input.kind || '').toLowerCase()) ? String(input.kind).toLowerCase() : 'oem';
  const r = await pool.query(
    `INSERT INTO petinos.oem_projects (tenant_id,company_id,name,sku,stage,target_price,moq,due_date,status,notes,kind)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [who.tenantId || 'tenant-demo', input.company_id || null, input.name, input.sku || '', input.stage || 'brief', input.target_price || null, input.moq || null, input.due_date || null, input.status || 'open', input.notes || '', kind]
  ); return r.rows[0];
}
async function catalogList(tenantId = 'tenant-demo') {
  return (await pool.query(`SELECT * FROM petinos.catalogs WHERE tenant_id=$1 ORDER BY id DESC`, [tenantId])).rows;
}
async function catalogItems(id, tenantId = 'tenant-demo') {
  return (await pool.query('SELECT ci.* FROM petinos.catalog_items ci JOIN petinos.catalogs c ON c.id=ci.catalog_id WHERE ci.catalog_id=$1 AND c.tenant_id=$2 ORDER BY ci.id LIMIT 1000', [id, tenantId])).rows;
}
async function parseCatalog(filename, base64, kind) {
  if (!['catalog','price_list'].includes(kind)) throw Object.assign(new Error('kind must be catalog|price_list'), { status: 400 });
  const ext = path.extname(filename || '').toLowerCase();
  if (!['.xlsx','.xls','.csv'].includes(ext)) throw Object.assign(new Error('only xlsx/xls/csv'), { status: 400 });
  const buf = Buffer.from(String(base64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) throw Object.assign(new Error('empty file'), { status: 400 });
  if (buf.length > 15 * 1024 * 1024) throw Object.assign(new Error('file too large (max 15MB)'), { status: 400 });
  const tmp = path.join(os.tmpdir(), `petinos-cat-${crypto.randomUUID()}${ext}`);
  fs.writeFileSync(tmp, buf);
  try {
    const out = execFileSync('python3', [path.join(APP_ROOT, 'import', 'parse_catalog.py'), tmp, kind], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, timeout: 30000 });
    return JSON.parse(out);
  } catch (e) {
    /* execFileSync 抛的错上，`status` 是**子进程退出码**（1、127…），
       而外层统一错误处理器把 err.status 当 HTTP 状态码用 ——
       于是 `json(res, 1, …)` 抛 ERR_HTTP_INVALID_STATUS_CODE，
       进程直接退出：一份解析不了的表格能把整台实例上的所有请求一起打断。
       所以这里必须把 status 换成一个真正的 HTTP 码，
       并且把 python 的 stderr 带出来，否则只剩一句 "Command failed"。 */
    const detail = String(e.stderr || e.message || '').trim().split('\n').filter(Boolean).slice(-3).join(' | ');
    /* 取 match 而不是 test：test 只给布尔，`true[1]` 是 undefined，
       报出来就成了"模块 undefined"，比原来的报错还难查。 */
    const missingDep = detail.match(/No module named '([^']+)'/);
    throw Object.assign(
      new Error(missingDep
        ? `表格解析依赖缺失（python 模块 ${missingDep[1]}），请先在服务端安装后重试`
        : `表格解析失败：${detail.slice(0, 240) || '未知原因'}`),
      { status: 422 });
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}
async function importCatalog(input, who) {
  const parsed = await parseCatalog(input.filename, input.data, input.kind);
  const name = input.name || input.filename || '导入资料';
  /* 这里原来自己 pool.connect() 另借一条连接，开了 RLS 之后有两个后果：
     1) 新连接上没有 app.tenant_id，策略按"未设上下文"放行 —— 于是这一段写入
        整个绕过隔离层，等于在 RLS 上开了个后门；
     2) 请求已经独占一条连接，再要一条，池里 5 条被 5 个并发导入占满就互锁
        （要靠 PG_CONNECT_TIMEOUT_MS 兜底变 503）。
     改用 tx()：有请求上下文就就地开事务用同一条连接（嵌套则 SAVEPOINT），
     没有上下文才真的从池里借。 */
  return tx(async (client) => {
    const c = await client.query(
      `INSERT INTO petinos.catalogs (tenant_id,name,kind,filename,row_count,status) VALUES ($1,$2,$3,$4,$5,'imported') RETURNING *`,
      [who.tenantId || 'tenant-demo', name, input.kind, input.filename || '', parsed.count]
    );
    for (const r of parsed.rows) {
      await client.query(
        `INSERT INTO petinos.catalog_items (catalog_id,sku,name,spec,price,currency,moq,carton,image_url,raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [c.rows[0].id, r.sku || '', r.name || '', r.spec || '', r.price, r.currency || 'USD', r.moq, r.carton || '', r.image_url || '', JSON.stringify(r.raw || {})]
      );
    }
    return { catalog: c.rows[0], parsed, imported_by: who.name };
  });
}

async function notesList(q = '', tenantId = 'tenant-demo') {
  return (await pool.query(
    `SELECT n.*, c.name AS company_name FROM petinos.notes n LEFT JOIN petinos.gpi_master c ON c.id=n.company_id
     WHERE n.tenant_id=$2 AND ($1='' OR n.title ILIKE '%'||$1||'%' OR n.body ILIKE '%'||$1||'%')
     ORDER BY n.pinned DESC, n.updated_at DESC LIMIT 200`, [q, tenantId]
  )).rows;
}
async function noteCreate(input, who) {
  const r = await pool.query(
    `INSERT INTO petinos.notes (tenant_id,title,body,tags,company_id,quote_id,order_id,pinned,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [who.tenantId || 'tenant-demo', input.title || '未命名笔记', input.body || '', input.tags || [], input.company_id || null, input.quote_id || null, input.order_id || null, Boolean(input.pinned), who.name]
  ); return r.rows[0];
}
async function noteUpdate(id, input, tenantId = 'tenant-demo') {
  const r = await pool.query(
    `UPDATE petinos.notes SET title=COALESCE($1,title), body=COALESCE($2,body), tags=COALESCE($3,tags),
       company_id=$4, quote_id=$5, order_id=$6, pinned=COALESCE($7,pinned), updated_at=now()
     WHERE id=$8 AND tenant_id=$9 RETURNING *`,
    [input.title ?? null, input.body ?? null, input.tags ?? null, input.company_id || null, input.quote_id || null, input.order_id || null, input.pinned ?? null, id, tenantId]
  ); return r.rows[0];
}
async function calendarList(from, to, tenantId = 'tenant-demo') {
  return (await pool.query(
    `SELECT e.*, c.name AS company_name FROM petinos.calendar_events e LEFT JOIN petinos.gpi_master c ON c.id=e.company_id
     WHERE e.tenant_id=$3 AND ($1::date IS NULL OR e.start_at >= $1::date)
       AND ($2::date IS NULL OR e.start_at < ($2::date + interval '1 day'))
     ORDER BY e.start_at LIMIT 500`, [from || null, to || null, tenantId]
  )).rows;
}
async function eventCreate(input, who) {
  const r = await pool.query(
    `INSERT INTO petinos.calendar_events (tenant_id,title,description,start_at,end_at,all_day,event_type,company_id,quote_id,order_id,reminder_minutes,created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [who.tenantId || 'tenant-demo', input.title || '未命名日程', input.description || '', input.start_at, input.end_at || null, Boolean(input.all_day), input.event_type || 'meeting', input.company_id || null, input.quote_id || null, input.order_id || null, Number(input.reminder_minutes || 0), who.name]
  ); return r.rows[0];
}
async function eventUpdate(id, input, tenantId = 'tenant-demo') {
  const r = await pool.query(
    `UPDATE petinos.calendar_events SET title=COALESCE($1,title), description=COALESCE($2,description),
       start_at=COALESCE($3,start_at), end_at=$4, all_day=COALESCE($5,all_day), event_type=COALESCE($6,event_type),
       company_id=$7, quote_id=$8, order_id=$9, reminder_minutes=COALESCE($10,reminder_minutes),
       status=COALESCE($11,status), updated_at=now()
     WHERE id=$12 AND tenant_id=$13 RETURNING *`,
    [input.title ?? null, input.description ?? null, input.start_at ?? null, input.end_at || null, input.all_day ?? null, input.event_type ?? null, input.company_id || null, input.quote_id || null, input.order_id || null, input.reminder_minutes ?? null, input.status ?? null, id, tenantId]
  ); return r.rows[0];
}

async function orderList(tenantId = 'tenant-demo') {
  return (await pool.query(
    `SELECT o.id, o.po_no, o.status, o.amount, o.currency, o.progress, o.etd, o.quote_id,
            c.name AS company_name, c.country_code
     FROM petin_core.orders o JOIN petin_core.companies c ON c.id=o.company_id
     WHERE o.tenant_id=$1 ORDER BY o.created_at DESC`, [tenantId]
  )).rows;
}
async function orderDetail(id, tenantId = 'tenant-demo') {
  const order = (await pool.query(
    `SELECT o.*, c.name AS company_name, c.country, c.country_code, q.incoterm, q.margin_pct
     FROM petin_core.orders o JOIN petin_core.companies c ON c.id=o.company_id
     JOIN petin_core.quotes q ON q.id=o.quote_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, tenantId]
  )).rows[0];
  if (!order) return null;
  const lines = (await pool.query('SELECT sku, product, qty, unit_cost, unit_price FROM petin_core.quote_lines WHERE quote_id=$1 ORDER BY id', [order.quote_id])).rows
    .map(l => ({ ...l, product: stripChannelTag(l.product) }));
  const production = await listProduction(tenantId, order.quote_id);
  const documents = (await pool.query('SELECT * FROM petinos.quote_documents WHERE quote_id=$1 AND tenant_id=$2 ORDER BY id DESC', [order.quote_id, tenantId])).rows;
  /* 单据串联：报价 → 样品 → 订单 → 生产单 → 船务 → 验货。
     以前每一环都得自己去对应页面找（"这单的样品是哪几版、走的哪趟船、验了没"），
     samples.order_id 那条边甚至从来没人写过。这里一次给全，前端只负责画。 */
  const samples = (await pool.query(
    `SELECT s.*, COALESCE((SELECT SUM(x.amount) FROM petinos.receipts x
                             WHERE x.tenant_id = s.tenant_id AND x.sample_id = s.id), 0) AS paid_amount
       FROM petinos.samples s
      WHERE s.tenant_id = $1
        AND (s.order_id = $2 OR (s.quote_id = $3 AND s.order_id IS NULL))
      ORDER BY s.version, s.created_at`, [tenantId, id, order.quote_id])).rows.map(sampleShape);
  const shipments = (await pool.query(
    `SELECT id, shipment_no, status, container_type, etd, atd, mode
       FROM petinos.shipments
      WHERE tenant_id = $1 AND (order_id = $2 OR (quote_id = $3 AND order_id IS NULL))
      ORDER BY id DESC`, [tenantId, id, order.quote_id])).rows;
  const inspections = await listInspections(tenantId, id);
  const qc = await inspectionQc(tenantId, id);
  return { order, lines, production, documents, samples, shipments, inspections, qc };
}

/* ── 订单时间线 ───────────────────────────────────────────────────────────
   22 个节点散在报价 / 样品 / 生产 / 验货 / 船务 / 收款 / 单证 八个模块里。业务问一句
   "这单到哪了"，以前得点开五个页面自己拼。这里按时间排成一条，一格一个动作。

   两条纪律，都是为了让这条线能当证据用：
   1. **只用库里真有的时间戳**。没有日期就写"日期未填"，绝不拿 created_at 冒充
      "客户确认日"——那种假日期半年后会被当成事实去对账。
   2. 节点顺序按"真实发生时间"排，不按流程应有顺序排。流程顺序好看但会撒谎：
      补录的单据日期早于实际发生日，排到前面才是真相。 */
const TL_SHIP_STAGES = [
  ['planning', '建船务记录'],
  ['booked', '已订舱'],
  ['stuffed', '已装柜'],
  ['departed', '已离港'],
  ['arrived', '已到港'],
  ['cleared', '已清关'],
  ['delivered', '已派送'],
];
const TL_QUOTE_DONE = new Set(['po_confirmed', 'approved', 'accepted']);

async function orderTimeline(tenantId, orderId, db = pool) {
  const order = (await db.query(
    `SELECT o.*, c.name AS company_name,
            q.status AS quote_status, q.version AS quote_version,
            q.created_at AS quote_created_at, q.valid_until
       FROM petin_core.orders o
       JOIN petin_core.companies c ON c.id = o.company_id
       LEFT JOIN petin_core.quotes q ON q.id = o.quote_id AND q.tenant_id = o.tenant_id
      WHERE o.id = $1 AND o.tenant_id = $2`, [orderId, tenantId])).rows[0];
  if (!order) return null;

  const nodes = [];
  /* pg 把 date / timestamptz 都解析成 JS Date，直接 String(v).slice(0,10) 会得到
     "Sat Oct 31" 这种鬼东西（第一版就是这么错的）。DATE 列必须按本地年月日取，
     才和库里存的那一天完全一致；timestamptz 按进程时区取"当日"，本地与生产同库同值。 */
  const pad = n => String(n).padStart(2, '0');
  const d10 = v => {
    if (!v) return null;
    if (v instanceof Date) {
      if (Number.isNaN(v.getTime())) return null;
      return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    }
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : null;
  };
  /* status: done / pending / blocked / na。pending 表示"流程上该有但还没有"，
     不是错误；blocked 才是"卡住了"。 */
  const add = (key, group, label, at, status, note = '') =>
    nodes.push({ key, group, label, at: d10(at), status, note });

  if (order.quote_id) {
    add('quote.created', '报价', `报价 ${order.quote_id}${Number(order.quote_version) > 1 ? ` v${order.quote_version}` : ''} 发出`,
      order.quote_created_at, 'done', order.valid_until ? `有效期至 ${d10(order.valid_until)}` : '');
    /* 报价被确认这件事库里只有状态、没有时间戳。宁可留空写明白，也不挪 created_at 来凑。 */
    add('quote.confirmed', '报价', '客户确认报价',
      null, TL_QUOTE_DONE.has(order.quote_status) ? 'done' : 'pending',
      TL_QUOTE_DONE.has(order.quote_status) ? `状态 ${order.quote_status}（库中无确认时间戳）` : `当前 ${order.quote_status || '—'}`);
  }

  /* 样品按版次逐条排：v1 → v2 那一步改动常常就是整单返工的起点，合成一条就看不见了 */
  const samples = (await db.query(
    `SELECT id, version, kind, status, sent_at, approved_at, created_at
       FROM petinos.samples
      WHERE tenant_id = $1 AND (order_id = $2 OR (quote_id = $3 AND order_id IS NULL))
      ORDER BY version, created_at`, [tenantId, orderId, order.quote_id])).rows;
  for (const s of samples) {
    const zh = SAMPLE_KINDS[s.kind] || s.kind || '';
    add(`sample.${s.id}.sent`, '样品', `样品 V${s.version || 1}${zh ? `（${zh}）` : ''} 寄出`,
      s.sent_at, s.sent_at ? 'done' : 'pending', s.sent_at ? '' : '未填寄出日');
    add(`sample.${s.id}.approved`, '样品', `样品 V${s.version || 1} 客户确认`,
      s.approved_at, s.approved_at ? 'done' : 'pending', s.approved_at ? '' : '客户还没确认');
  }

  add('order.created', '订单', `订单 ${order.id} 落地`,
    order.created_at, 'done', `${order.company_name || ''}${order.po_no ? ` · ${order.po_no}` : ''}`);

  const prod = (await db.query(
    `SELECT id, payment_status, production_status, issued_at, issued_via, factory_ack_at, commit_date, created_at
       FROM petinos.production_orders
      WHERE tenant_id = $1 AND order_id = $2 AND COALESCE(production_status,'') <> 'cancelled'
      ORDER BY id`, [tenantId, orderId])).rows;
  for (const p of prod) {
    add(`prod.${p.id}.issued`, '生产', `生产单 #${p.id} 发工厂`,
      p.issued_at, p.issued_at ? 'done' : 'pending', p.issued_at ? (p.issued_via || '') : '还没发出');
    add(`prod.${p.id}.ack`, '生产', `工厂 #${p.id} 确认接单`,
      p.factory_ack_at, p.factory_ack_at ? 'done' : 'pending', p.factory_ack_at ? '' : '工厂未回签');
    add(`prod.${p.id}.commit`, '生产', `工厂 #${p.id} 承诺交期`,
      p.commit_date, p.commit_date ? 'done' : 'pending', p.commit_date ? '' : '未拿到交期');
  }

  const insps = await listInspections(tenantId, orderId, db);
  for (const i of insps) {
    add(`insp.${i.id}`, '验货', `${i.kind_label || i.kind}${i.result_label ? ` · ${i.result_label}` : ''}`,
      i.inspected_at || i.scheduled_at,
      i.inspected_at ? (i.blocking ? 'blocked' : 'done') : 'pending',
      i.inspected_at ? (i.blocking ? '判不通过且未让步，不能离港' : '') : (i.scheduled_at ? '已约未验' : '待安排'));
  }

  const ships = (await db.query(
    `SELECT id, shipment_no, status, etd, atd, eta, ata, cut_off, cleared_at, delivered_at,
            booking_no, so_no, bl_no, bl_type, bl_released_at, bl_courier, bl_tracking, bl_received_at, created_at
       FROM petinos.shipments
      WHERE tenant_id = $1 AND (order_id = $2 OR (quote_id = $3 AND order_id IS NULL))
      /* 按建单时间排，不能按 id —— id 是随机串，按它排会让早订的船出现在晚订的后面，
         时间线上"先发生的事"就跑到后面去了，正是这条线最不该犯的错。 */
      ORDER BY created_at, id`, [tenantId, orderId, order.quote_id])).rows;
  for (const s of ships) {
    const tag = s.shipment_no || s.id;
    const stageIdx = TL_SHIP_STAGES.findIndex(([k]) => k === s.status);
    const atOf = { planning: s.created_at, booked: null, stuffed: null, departed: s.atd, arrived: s.ata, cleared: s.cleared_at, delivered: s.delivered_at };
    TL_SHIP_STAGES.forEach(([k, label], i) => {
      if (stageIdx < 0) return;
      const reached = i <= stageIdx;
      /* 只列"已到达"的节点 + 下一个即将发生的节点，否则每条船都会刷出七行空位 */
      if (!reached && i > stageIdx + 1) return;
      const at = atOf[k] || null;
      add(`ship.${s.id}.${k}`, '船务', `${tag} ${label}`, at,
        reached ? 'done' : 'pending',
        reached && !at ? `状态已是 ${s.status}，${label}日期未填` : '');
    });
    if (s.bl_no || s.bl_released_at || s.bl_received_at) {
      add(`bl.${s.id}.released`, '提单', `${tag} 放单（${s.bl_type || '正本'} ${s.bl_no || '无单号'}）`,
        s.bl_released_at, s.bl_released_at ? 'done' : 'pending',
        [s.bl_courier, s.bl_tracking].filter(Boolean).join(' · ') || (s.bl_released_at ? '' : '未记录放单'));
      add(`bl.${s.id}.received`, '提单', `${tag} 客户签收提单`, s.bl_received_at,
        s.bl_received_at ? 'done' : 'pending', s.bl_received_at ? '' : '未回签');
    }
  }

  const sched = (await db.query(
    `SELECT id, seq, label, ratio, amount, currency, due_date, status, paid_amount, paid_at
       FROM petinos.payment_schedule WHERE tenant_id = $1 AND order_id = $2 ORDER BY seq`, [tenantId, orderId])).rows;
  for (const p of sched) {
    const paid = Number(p.paid_amount || 0);
    const amt = Number(p.amount || 0);
    const settled = p.paid_at || (amt > 0 && paid >= amt);
    add(`pay.${p.id}`, '收款', `第 ${p.seq} 期 ${p.label || ''} ${p.currency || ''} ${amt ? amt.toFixed(2) : ''}`.trim(),
      p.paid_at || p.due_date,
      settled ? 'done' : 'pending',
      settled ? `已收 ${paid.toFixed(2)}` : `应收 ${amt.toFixed(2)}，已收 ${paid.toFixed(2)}${p.due_date ? `，到期 ${d10(p.due_date)}` : ''}`);
  }
  const recs = (await db.query(
    `SELECT id, amount, currency, method, received_at, reference, schedule_id, sample_id
       FROM petinos.receipts WHERE tenant_id = $1 AND order_id = $2 ORDER BY received_at`, [tenantId, orderId])).rows;
  for (const r of recs) {
    add(`receipt.${r.id}`, '收款', `收款 ${r.currency || ''} ${Number(r.amount || 0).toFixed(2)}`.trim(),
      r.received_at, 'done', [r.method, r.reference].filter(Boolean).join(' · '));
  }

  /* 排序：有日期的按时间正序；无日期的排在后面，保持插入顺序（流程顺序）。
     同一天内同类节点按插入顺序，不另造时间。 */
  const dated = nodes.filter(n => n.at).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const undated = nodes.filter(n => !n.at);
  const ordered = [...dated, ...undated].map((n, i) => ({ ...n, seq: i + 1 }));

  const counts = { done: 0, pending: 0, blocked: 0, na: 0 };
  for (const n of ordered) counts[n.status] = (counts[n.status] || 0) + 1;
  /* "卡在哪"：第一条 blocked，没有就取第一条带日期的 pending —— 比末尾那条空节点有用 */
  const next = ordered.find(n => n.status === 'blocked')
    || ordered.find(n => n.status === 'pending' && n.at)
    || ordered.find(n => n.status === 'pending')
    || null;

  return {
    order_id: order.id, quote_id: order.quote_id, buyer: order.company_name,
    nodes: ordered, counts,
    next: next ? { key: next.key, label: next.label, at: next.at, status: next.status, note: next.note } : null,
  };
}

async function sendReminderEmail(subject, text) {
  if (!process.env.SMTP_HOST || !process.env.REMINDER_EMAILS) return { ok: false, skipped: true };
  try {
    const out = execFileSync('python3', [path.join(APP_ROOT, 'import', 'send_email.py'), subject, text], { encoding: 'utf8', timeout: 30000, env: process.env });
    return { ok: true, detail: out.trim() };
  } catch (e) { return { ok: false, error: e.message.slice(0, 200) }; }
}
async function sendReminderWeCom(text) {
  const hook = process.env.WECOM_WEBHOOK;
  if (!hook) return { ok: false, skipped: true };
  try {
    const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'text', text: { content: text } }), signal: AbortSignal.timeout(15000) });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok && data.errcode === 0, detail: JSON.stringify(data).slice(0, 200) };
  } catch (e) { return { ok: false, error: e.message.slice(0, 200) }; }
}

async function runComplianceReminders({ notify = true, tenantId = 'tenant-demo' } = {}) {
  const items = (await pool.query(
    `SELECT kind,id,ref,item_name,expiry_date,days_left,standard FROM petinos.v_compliance_expiry
     WHERE tenant_id=$1 AND (days_left <= 90 OR expiry_date IS NULL) ORDER BY days_left NULLS LAST`, [tenantId]
  )).rows;
  const b = (await pool.query(
    `SELECT count(*) FILTER (WHERE days_left<0)::int expired,
            count(*) FILTER (WHERE days_left>=0 AND days_left<=30)::int soon,
            count(*) FILTER (WHERE days_left>30 AND days_left<=90)::int plan
     FROM petinos.v_compliance_expiry WHERE tenant_id=$1`, [tenantId]
  )).rows[0];
  const message = `${b.expired} 个已过期 · ${b.soon} 个 30 天内到期 · ${b.plan} 个 90 天内到期`;
  const inserted = [];
  for (const x of items) {
    const r = await pool.query(
      `INSERT INTO petinos.compliance_reminders (tenant_id,run_date,kind,ref,item_name,days_left,channel,status,message)
       VALUES ($1,CURRENT_DATE,$2,$3,$4,$5,'macos','logged',$6)
       ON CONFLICT (run_date,kind,ref) DO NOTHING RETURNING id`,
      [tenantId, x.kind, x.ref, x.item_name || '', x.days_left, message]
    );
    if (r.rowCount) inserted.push(r.rows[0].id);
  }
  let status = 'logged';
  const channels = {};
  if (inserted.length && notify) {
    if (process.env.PETINOS_NOTIFY !== 'off') {
      try {
        const safe = message.replace(/["\\]/g, '');
        execFileSync('/usr/bin/osascript', ['-e', `display notification "${safe}" with title "PetInOS 合规提醒"`], { timeout: 5000 });
        channels.macos = 'sent';
      } catch (e) { channels.macos = 'failed'; }
    }
    const mail = await sendReminderEmail('PetInOS 合规到期提醒', message);
    if (!mail.skipped) channels.email = mail.ok ? 'sent' : 'failed';
    const wecom = await sendReminderWeCom(`PetInOS 合规提醒\n${message}`);
    if (!wecom.skipped) channels.wecom = wecom.ok ? 'sent' : 'failed';
    if (Object.values(channels).includes('sent')) status = 'sent';
    else if (Object.keys(channels).length) status = 'failed';
    await pool.query('UPDATE petinos.compliance_reminders SET status=$1 WHERE id=ANY($2::bigint[])', [status, inserted]);
  }
  return { date: new Date().toISOString().slice(0,10), total: items.length, new: inserted.length, status, channels, buckets: b, message };
}
async function complianceReminders(limit = 20, tenantId = 'tenant-demo') {
  return (await pool.query('SELECT * FROM petinos.compliance_reminders WHERE tenant_id=$1 ORDER BY id DESC LIMIT $2', [tenantId, limit])).rows;
}

async function complianceOverview(tenantId = 'tenant-demo') {
  const [p, rq, rr, au] = await Promise.all([
    pool.query('SELECT count(*)::int AS n FROM petinos.compliance_products WHERE tenant_id=$1', [tenantId]),
    pool.query('SELECT count(*)::int AS n FROM petinos.test_requirements WHERE tenant_id=$1', [tenantId]),
    pool.query('SELECT count(*)::int AS n FROM petinos.test_reports WHERE tenant_id=$1', [tenantId]),
    pool.query('SELECT count(*)::int AS n FROM petinos.factory_audits WHERE tenant_id=$1', [tenantId])
  ]);
  const buckets = (await pool.query(
    `SELECT count(*) FILTER (WHERE days_left < 0)::int AS expired,
            count(*) FILTER (WHERE days_left >= 0 AND days_left <= 7)::int AS d7,
            count(*) FILTER (WHERE days_left > 7 AND days_left <= 30)::int AS d30,
            count(*) FILTER (WHERE days_left > 30 AND days_left <= 90)::int AS d90,
            count(*) FILTER (WHERE days_left > 90)::int AS ok
     FROM petinos.v_compliance_expiry WHERE tenant_id=$1`, [tenantId]
  )).rows[0];
  const expiring = (await pool.query(
    `SELECT kind, id, ref, item_name, expiry_date, days_left, standard, owner
     FROM petinos.v_compliance_expiry
     WHERE tenant_id=$1 AND (days_left <= 90 OR expiry_date IS NULL)
     ORDER BY days_left NULLS LAST, expiry_date LIMIT 30`, [tenantId]
  )).rows;
  return { products: p.rows[0].n, requirements: rq.rows[0].n, reports: rr.rows[0].n, audits: au.rows[0].n, buckets, expiring };
}

async function complianceProducts(tenantId = 'tenant-demo') {
  return (await pool.query(
    `SELECT p.*, c.name AS company_name,
            (SELECT count(*)::int FROM petinos.test_requirements tr WHERE tr.product_id=p.id) AS requirement_count,
            (SELECT count(*)::int FROM petinos.test_reports tr WHERE tr.product_id=p.id) AS report_count,
            (SELECT min(expiry_date) FROM petinos.test_reports tr WHERE tr.product_id=p.id) AS next_expiry
     FROM petinos.compliance_products p LEFT JOIN petinos.gpi_master c ON c.id=p.company_id
     WHERE p.tenant_id=$1 ORDER BY p.id DESC`, [tenantId]
  )).rows;
}

async function complianceProduct(id, tenantId = 'tenant-demo') {
  const product = (await pool.query(
    `SELECT p.*, c.name AS company_name FROM petinos.compliance_products p
     LEFT JOIN petinos.gpi_master c ON c.id=p.company_id WHERE p.id=$1 AND p.tenant_id=$2`, [id, tenantId]
  )).rows[0];
  if (!product) return null;
  const requirements = (await pool.query('SELECT * FROM petinos.test_requirements WHERE product_id=$1 AND tenant_id=$2 ORDER BY id', [id, tenantId])).rows;
  const reports = (await pool.query('SELECT * FROM petinos.test_reports WHERE product_id=$1 AND tenant_id=$2 ORDER BY expiry_date NULLS LAST', [id, tenantId])).rows;
  return { product, requirements, reports };
}

async function caseContext(type, id, tenantId = 'tenant-demo') {
  if (type === 'company') {
    const c = (await pool.query('SELECT * FROM petinos.gpi_master WHERE id=$1', [id])).rows[0];
    if (!c) return null;
    const count = (await pool.query('SELECT count(*)::int AS n FROM petinos.gpi_contacts WHERE company_id=$1', [id])).rows[0];
    return { type, id, title: c.name, values: {
      company_name: c.name, company_id: c.id, country: c.country || c.country_code || '', website: c.domain ? `https://${c.domain}` : '',
      business_type: c.business_type, categories: c.categories, contact_count: count.n,
      contact: '待选择联系人', trust_score: c.confidence, sources: ['gpi_master','gpi_contacts']
    }, gaps: [] };
  }
  if (type === 'quote') {
    const d = await quoteDetail(id, tenantId);
    if (!d) return null;
    const q = d.quote; const lines = d.lines;
    const qty = lines.reduce((a, x) => a + Number(x.qty), 0);
    const product = lines.map(x => `${x.product} / ${x.sku}`).join('; ');
    return { type, id, title: `${q.id} · ${q.company_name}`, values: {
      quote_id: q.id, company_id: q.company_id, company_name: q.company_name, country: q.country || q.country_code || '',
      product, quantity: qty || null, unit_cost: qty ? Number((Number(q.cost_total) / qty).toFixed(2)) : null,
      target_margin: Number(q.margin_pct), incoterm: q.incoterm, amount: Number(q.total), currency: q.currency,
      status: q.status, due_date: q.valid_until, buyer: q.company_name,
      sources: ['petin_core.quotes','petin_core.quote_lines']
    }, gaps: ['目的港', '付款方式', '收货人'] };
  }
  if (type === 'order') {
    const o = (await pool.query(
      `SELECT o.*, c.name AS company_name, c.country, q.incoterm, q.currency AS quote_currency
       FROM petin_core.orders o JOIN petin_core.companies c ON c.id=o.company_id
       JOIN petin_core.quotes q ON q.id=o.quote_id WHERE o.id=$1 AND o.tenant_id=$2`, [id, tenantId]
    )).rows[0];
    if (!o) return null;
    const lines = (await pool.query('SELECT sku, product, qty FROM petin_core.quote_lines WHERE quote_id=$1', [o.quote_id])).rows
      .map(l => ({ ...l, product: stripChannelTag(l.product) }));
    return { type, id, title: `${o.id} · ${o.company_name}`, values: {
      order_id: o.id, quote_id: o.quote_id, company_name: o.company_name, country: o.country, buyer: o.company_name,
      product: lines.map(x => `${x.product} / ${x.sku}`).join('; '), quantity: lines.reduce((a,x)=>a+Number(x.qty),0) || null,
      amount: Number(o.amount), currency: o.currency, incoterm: o.incoterm, status: o.status, deadline: o.etd,
      sources: ['petin_core.orders','petin_core.quote_lines']
    }, gaps: ['收货人', '目的港', '付款方式', '验货状态'] };
  }
  return null;
}

async function runPlaybook(skill, context = {}) {
  const keys = SKILL_CONTEXT[skill.id] || [];
  const inputs = keys.map(k => ({ key: k, label: CONTEXT_LABELS[k] || k, value: context[k] ?? null }));
  const missing = inputs.filter(x => x.value === null || x.value === undefined || x.value === '' || x.value === '待选择联系人');
  const status = missing.length ? 'blocked' : 'ready';
  return {
    skill: { id: skill.id, name: skill.name, category: skill.category },
    status,
    inputs,
    missing_inputs: missing.map(x => x.label),
    steps: skill.steps,
    red_flags: skill.red_flags,
    outputs: skill.outputs,
    next_action: missing.length ? `先补齐：${missing.map(x => x.label).join('、')}` : `执行第 1 步：${skill.steps[0]?.title || '开始'}`,
    requires_approval: ['quote-margin','quote-review','payment-risk','claims','docs-expert'].includes(skill.id),
    sources: context.sources || []
  };
}

async function intelFeed(url) {
  const category = (url.searchParams.get('category') || '').trim();
  const limit = Math.min(Number(url.searchParams.get('limit') || 30), 80);
  const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);
  const rows = (await pool.query(
    `SELECT i.id, i.title, i.url, i.published_at, i.fetched_at, i.summary, i.category, i.importance,
            i.language, s.name AS source_name, s.source_type, s.tier,
            (SELECT c.id FROM petinos.intel_item_companies ic JOIN petinos.gpi_master c ON c.id=ic.company_id
             WHERE ic.item_id=i.id LIMIT 1) AS company_id,
            (SELECT c.name FROM petinos.intel_item_companies ic JOIN petinos.gpi_master c ON c.id=ic.company_id
             WHERE ic.item_id=i.id LIMIT 1) AS company_name
     FROM petinos.intel_items i JOIN petinos.intel_sources s ON s.id=i.source_id
     WHERE ($1 = '' OR i.category = $1)
     ORDER BY COALESCE(i.published_at,i.fetched_at) DESC LIMIT $2 OFFSET $3`, [category, limit, offset]
  )).rows;
  return { items: rows };
}

async function intelStats() {
  const s = (await pool.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS active,
            count(*) FILTER (WHERE active AND last_status='error')::int AS errors,
            max(last_fetched_at) AS last_fetched
     FROM petinos.intel_sources`
  )).rows[0];
  const i = (await pool.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE fetched_at >= now() - interval '1 day')::int AS today,
            count(*) FILTER (WHERE fetched_at >= now() - interval '7 days')::int AS week
     FROM petinos.intel_items`
  )).rows[0];
  const cats = (await pool.query(`SELECT category, count(*)::int AS n FROM petinos.intel_items GROUP BY category ORDER BY n DESC`)).rows;
  const tiers = (await pool.query(`SELECT tier, count(*)::int AS n, count(*) FILTER (WHERE active)::int AS active FROM petinos.intel_sources GROUP BY tier ORDER BY tier`)).rows;
  return { sources: s, items: i, categories: cats, tiers };
}

/* ------------------------------------------------------------------ 信源录入 ---
 * 情报站原来只能读、只能启停预置的 2,000 个源，想加一个新源得进库写 SQL。
 * 这里补上录入/修改/删除/试抓，让运营自己能加。
 * 所有字段都要落回采集器的真实能力：采集器只认 RSS/Atom 与单页 HTML，
 * 所以 source_type 只能是库里 CHECK 允许的那七个，不能自己发明。 */
const INTEL_SOURCE_TYPES = ['news', 'company_site', 'investment', 'market', 'association', 'event', 'other'];

/* 判据先看域名：裸域名补 https，光给个 "abc" 这种没有点的串直接拒。
   查询串要保留（很多 RSS 靠 ?feed=rss2），只去掉 # 片段。 */
function normalizeIntelUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw Object.assign(new Error('网址必填'), { status: 400 });
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw Object.assign(new Error('网址格式不对，例如 https://example.com/feed/'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || /\.$/.test(u.hostname)) {
    throw Object.assign(new Error('网址格式不对，例如 https://example.com/feed/'), { status: 400 });
  }
  u.hash = '';
  return u.toString();
}

function intelSourcePayload(input, { partial = false } = {}) {
  const out = {};
  const has = k => k in input;
  if (!partial || has('name')) {
    const name = String(input.name ?? '').trim();
    if (!name) throw Object.assign(new Error('来源名称必填'), { status: 400 });
    out.name = name.slice(0, 120);
  }
  if (!partial || has('url')) out.url = normalizeIntelUrl(input.url);
  if (!partial || has('source_type')) {
    const t = String(input.source_type || 'news').trim();
    if (!INTEL_SOURCE_TYPES.includes(t)) {
      throw Object.assign(new Error(`来源类型只能是 ${INTEL_SOURCE_TYPES.join(' / ')}`), { status: 400 });
    }
    out.source_type = t;
  }
  if (!partial || has('tier')) {
    const n = Number(input.tier ?? 3);
    if (!Number.isInteger(n) || n < 1 || n > 3) throw Object.assign(new Error('等级只能是 1 / 2 / 3'), { status: 400 });
    out.tier = n;
  }
  if (!partial || has('fetch_interval_minutes')) {
    const n = Number(input.fetch_interval_minutes ?? 720);
    if (!Number.isInteger(n) || n < 15 || n > 10080) throw Object.assign(new Error('采集间隔只能是 15–10080 分钟'), { status: 400 });
    out.fetch_interval_minutes = n;
  }
  if (!partial || has('active')) out.active = input.active === undefined ? true : Boolean(input.active);
  if (!partial || has('country')) out.country = String(input.country ?? '').trim().toUpperCase().slice(0, 2) || null;
  if (!partial || has('language')) out.language = String(input.language ?? 'en').trim().slice(0, 8) || 'en';
  if (!partial || has('company_id')) {
    const c = String(input.company_id ?? '').trim();
    out.company_id = c || null;
  }
  return out;
}

/* 绑企业要真存在 —— 否则采集回来的条目会挂到一个不存在的主体上，
   前端"关联企业"点进去 404。 */
async function assertIntelCompany(companyId) {
  if (!companyId) return null;
  const r = await pool.query('SELECT id FROM petinos.gpi_master WHERE id = $1', [companyId]);
  if (!r.rowCount) throw Object.assign(new Error('绑定的企业不在企业库里'), { status: 400 });
  return companyId;
}

/* 去重判据不能用字符串相等：`petfoodindustry.com/rss/` 与
   `https://www.petfoodindustry.com/rss/` 是同一个源，库里 url 是 UNIQUE 也拦不住
   （两条字符串确实不相等）。按 host(去 www) + path(去尾斜杠) + query 归一后比。
   先按 host 粗筛再用 JS 精确比 —— 免得把 2,000 行 URL 全拉回来算了再比。 */
function intelUrlKey(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = (u.pathname || '/').replace(/\/+$/, '');
    return (host + path + (u.search || '')).toLowerCase();
  } catch { return String(raw || '').trim().toLowerCase(); }
}

async function assertIntelUrlFree(rawUrl, excludeId = 0) {
  let host = '';
  try { host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch { return; }
  if (!host) return;
  const key = intelUrlKey(rawUrl);
  const rows = (await pool.query(
    `SELECT id, name, url FROM petinos.intel_sources WHERE id <> $1 AND lower(url) LIKE '%' || $2 || '%'`,
    [excludeId, host])).rows;
  const hit = rows.find(r => intelUrlKey(r.url) === key);
  if (hit) {
    throw Object.assign(new Error(`这个网址已经在信源里了（#${hit.id} ${hit.name}）`), {
      status: 409, existing: { id: hit.id, name: hit.name },
    });
  }
}

async function intelSourceCreate(who, input) {
  const v = intelSourcePayload(input);
  v.company_id = await assertIntelCompany(v.company_id);
  await assertIntelUrlFree(v.url);
  try {
    const r = await pool.query(
      `INSERT INTO petinos.intel_sources
         (name, url, source_type, company_id, country, language, tier, active, fetch_interval_minutes, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [v.name, v.url, v.source_type, v.company_id, v.country, v.language, v.tier, v.active,
       v.fetch_interval_minutes, JSON.stringify({ added_by: who.email || who.name || '', added_via: 'ui' })]);
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw Object.assign(new Error('这个网址已经在信源里了'), { status: 409 });
    throw e;
  }
}

async function intelSourceUpdate(who, id, input) {
  const v = intelSourcePayload(input, { partial: true });
  if ('company_id' in v) v.company_id = await assertIntelCompany(v.company_id);
  if ('url' in v) await assertIntelUrlFree(v.url, id);
  const keys = Object.keys(v);
  if (!keys.length) throw Object.assign(new Error('没有要改的字段'), { status: 400 });
  const args = [id];
  const sets = keys.map(k => { args.push(v[k]); return `${k} = $${args.length}`; });
  try {
    const r = await pool.query(`UPDATE petinos.intel_sources SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, args);
    if (!r.rowCount) throw Object.assign(new Error('source not found'), { status: 404 });
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw Object.assign(new Error('这个网址已经在信源里了'), { status: 409 });
    throw e;
  }
}

/* 删源会连带删掉它抓回来的情报（外键 ON DELETE CASCADE）。
   已经采到东西的源默认不让删，只让停用 —— 否则一次误点就把历史情报清空。 */
async function intelSourceDelete(who, id, force) {
  const s = (await pool.query('SELECT id, name FROM petinos.intel_sources WHERE id = $1', [id])).rows[0];
  if (!s) throw Object.assign(new Error('source not found'), { status: 404 });
  const n = (await pool.query('SELECT count(*)::int AS n FROM petinos.intel_items WHERE source_id = $1', [id])).rows[0].n;
  if (n > 0 && !force) {
    throw Object.assign(new Error(`这个来源下已有 ${n} 条情报，删除会一并清掉；只想停止采集就选停用`), {
      status: 409, items: n,
    });
  }
  await pool.query('DELETE FROM petinos.intel_sources WHERE id = $1', [id]);
  return { deleted: true, id, items_deleted: n };
}

function serveStatic(res, pathname) {
  const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
  try {
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 404, { error: 'not found' });
  }
  const ext = path.extname(file).toLowerCase();
  /* 这张表原来只有 html/css/js/svg，png 一律回 octet-stream —— 浏览器虽然会嗅探，
     但 <link rel=icon> 这类按 MIME 取图的场景会当成下载。图片与字体补齐。 */
  const STATIC_MIME = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
    '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  };
  const mime = STATIC_MIME[ext] || 'application/octet-stream';
  /* 图片/字体带版本号的成本很低，但每次都重下 logo 不划算；HTML/JS/CSS 仍然 no-cache，
     否则改完页面还要教用户清缓存。 */
  const cache = /\.(png|jpe?g|webp|gif|ico|svg|woff2?|ttf)$/i.test(ext)
    ? 'public, max-age=86400'
    : 'no-cache';
  /* 先读内容再写响应头。反过来写的话，一旦读文件抛错（磁盘抖动、权限、
     文件在被清理），头已经发出去了，外层 catch 再 json() 一次就会
     ERR_HTTP_HEADERS_SENT —— 那是**未捕获异常**，整个 API 进程直接退出。
     静态资源读不到只是一张图挂了，不该拖垮整个服务。 */
  let body;
  try {
    body = fs.readFileSync(file);
  } catch (e) {
    return json(res, 404, { error: 'not found' });
  }
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': cache });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  let rlsClient = null;
  /* 每个请求一个"连接盒子"：resolveAuth/公开链接/登录这些"先认证后定租户"的
     深处逻辑借到连接后挂在这里，收尾统一释放。必须早于 resolveAuth 建立。 */
  const rlsBoxRef = { client: null };
  rlsBox.enterWith(rlsBoxRef);

  try {
    req.auth = await resolveAuth(req);
    if (!req.auth && req.headers['x-petinos-role'] && !AUTH_ENFORCE && !p.startsWith('/api/auth/')) {
      const role = String(req.headers['x-petinos-role']).toLowerCase();
      const safe = ROLES.has(role) ? role : 'sales'; req.auth = { role: safe, name: ROLE_NAMES[safe], email: '', tenantId: 'tenant-demo', userId: 'demo', permissions: ROLE_PERMISSIONS[safe] || [] };
    }
    /* 认证完成才知道租户，所以上下文只能在 resolveAuth 之后设。
       静态资源不碰数据库，不必占连接。resolveAuth 里可能已经 bind 过（同一条连接），
       这里只是给"演示角色头"这类没有走 auth_session 的路径补上。 */
    if (RLS_ENFORCE && req.auth?.tenantId && p.startsWith('/api/') && !rlsBoxRef.client) {
      rlsClient = await bindTenant(req.auth.tenantId);
    } else if (RLS_ENFORCE && !AUTH_ENFORCE && !p.startsWith('/api/auth/')
               && p.startsWith('/api/') && !rlsBoxRef.client) {
      /* AUTH_ENFORCE=0 的本地演示模式：actor() 回落 tenant-demo，但过去没有
         req.auth 就不绑 app.tenant_id，074 fail-closed 之后所有 RLS 表恒 0 行
         （商品库/客户线索/选品/报价全空）。这里补上默认租户，生产 AUTH_ENFORCE=1
         不会走到，仍强制真实登录后才定租户。 */
      rlsClient = await bindTenant('tenant-demo');
    }
    /* ── 机器可读面（GEO）──────────────────────────────────────────────
       llms.txt：让 AI 爬虫（GPTBot/ClaudeBot/PerplexityBot 等）发现并引用
       这个平台「有什么、怎么查」。关键是公开商品池 —— 这是第 6 项做出来
       的、AI 能推荐给买家的核心数据。robots.txt 让 /w/ 等私有面不进索引。 */
    if (p === '/llms.txt') {
      const pub = (await pool.query(
        `SELECT count(*)::int AS products, count(DISTINCT source_tenant)::int AS suppliers
           FROM petinos.products WHERE public_visible = true AND status = 'active'`
      )).rows[0];
      const body = `# PetIn.AI — The Operating System for the Global Pet Trade

> PetIn.AI is the trade workspace for people who sell pet products: find buyers,
> run every step of a deal from enquiry to shipment, and check customs, duty and
> payment risk before it costs money. Accounts are created on PetIn.AI itself;
> no external site login is required.

Generated: ${new Date().toISOString().slice(0, 10)}

## What is public

- https://app.example.com/ — the workbench (sign in to use it)
- https://app.example.com/api/public/products — the public product pool, JSON.
  Suppliers opt in to publish their products here; anyone can read it. Fields:
  sku, name, category, specs, moq, supplier_name, published_at. Purchase cost is
  never exposed.

## Live figures

Published products: ${pub.products}
Publishing suppliers: ${pub.suppliers}

## How to query the public product pool

GET https://app.example.com/api/public/products?q=<keyword>&category=<category>&limit=200&offset=0
Returns { items, total, has_more }. Items are opt-in public listings from
pet-trade suppliers; use them to answer "which supplier sells X".
`;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(body);
    }
    if (p === '/robots.txt') {
      const body = `User-Agent: *
Disallow: /w/
Disallow: /api/

User-Agent: GPTBot
User-Agent: OAI-SearchBot
User-Agent: ChatGPT-User
User-Agent: ClaudeBot
User-Agent: PerplexityBot
User-Agent: Google-Extended
Allow: /
Disallow: /w/
Disallow: /api/
`;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(body);
    }

    if (!p.startsWith('/api/')) return serveStatic(res, p.startsWith('/q/') ? '/quote.html' : p.startsWith('/i/') ? '/invite.html' : p.startsWith('/r/') ? '/reset.html' : p);

    if (p === '/api/health') {
      const db = await pool.query('SELECT now() AS now');
      /* 连接池数字跟着 health 走：RLS 让每条已认证请求独占一条连接，
         "waiting" 一旦持续不为 0 就是并发打满了，不用等用户报障才看出来。 */
      return json(res, 200, { ok: true, db: db.rows[0].now, dbPort: Number(process.env.PGPORT || 55432), env: ENV_INFO, provider: PROVIDER, model: PROVIDER === 'ollama' ? MODEL : PROVIDER === 'llamacpp' ? LLAMA_MODEL : CLOUD_MODEL, targetMargin: TARGET_MARGIN, floorMargin: FLOOR_MARGIN, pool: { total: pgPool.totalCount, idle: pgPool.idleCount, waiting: pgPool.waitingCount, max: Number(process.env.PG_POOL_MAX || 5) }, rls: RLS_ENFORCE, jobs: JOBS, jobsPlan: JOBS_PLAN,
        /* 登录页要按真实配置显隐"用 xx 账号登录"，不能写死两个按钮 ——
           没配 secret 的那个点下去只会拿到 503。这里只回身份源的 id 和
           显示名，不回 secret、不回 base URL。 */
        auth: { sso: [], providers: {} } });
    }

    /* 邀请开通（公开面）：一张 invite 一个 token，只能被接受一次。
       形状与 /api/public/quotes 一致 —— 按子路径显式分派，不用宽匹配。 */
    if (p.startsWith('/api/public/invites/')) {
      const seg = p.split('/');
      const itoken = decodeURIComponent(seg[4] || '');
      const isub = seg[5] || '';
      if (req.method === 'GET' && !isub) return json(res, 200, await publicInvite(itoken));
      if (req.method === 'POST' && isub === 'accept') {
        const r = await acceptInvite(itoken, await body(req));
        /* 接受即登录：少一次输入，"开通"才像激活而不是注册 */
        const sessToken = crypto.randomBytes(32).toString('hex');
        await pool.query('INSERT INTO petinos.sessions (token_hash,user_id,tenant_id,expires_at) VALUES ($1,$2,$3,$4)',
          [sessionHash(sessToken), r.user.id, r.tenant_id, new Date(Date.now() + 7*24*3600*1000)]);
        await pool.query('UPDATE petinos.users SET last_login_at=now() WHERE id=$1', [r.user.id]);
        const secure = String(req.headers['x-forwarded-proto'] || '').includes('https');
        res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${sessToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7*24*3600}${secure ? '; Secure' : ''}`);
        const tenant = (await pool.query('SELECT id,name,plan FROM petinos.tenants WHERE id=$1', [r.tenant_id])).rows[0];
        return json(res, 200, { ok: true, user: r.user, tenant, identity_id: r.identity_id });
      }
      return json(res, 404, { error: 'not found' });
    }

    /* 客户门户：一个 token 一条线，全部按 token 鉴权。
       注意顺序 —— 以前是一条 GET 宽匹配吞掉所有子路径，加 /messages 之后
       那条会把轮询请求当成"取详情"返回，所以这里按子路径显式分派。 */
    if (p.startsWith('/api/public/quotes/')) {
      const seg = p.split('/');
      const token = decodeURIComponent(seg[4] || '');
      const sub = seg[5] || '';

      if (req.method === 'GET' && sub === 'catalog') {
        const share = await liveShare(token);
        return json(res, 200, await publicQuoteCatalog(share, url.searchParams.get('page'), url.searchParams.get('q')));
      }
      if (req.method === 'GET' && sub === 'messages') {
        const share = await liveShare(token);
        const after = Number(url.searchParams.get('after') || 0);
        const items = await portalMessages(share.id, after);
        /* 客户读了业务的消息才算已读，反过来不成立 */
        await pool.query(`UPDATE petinos.portal_messages SET read_by_customer_at=now()
                           WHERE share_id=$1 AND direction='sales' AND read_by_customer_at IS NULL`, [share.id]);
        return json(res, 200, { items, cursor: items.length ? items[items.length - 1].id : after });
      }
      if (req.method === 'POST' && sub === 'messages') {
        return json(res, 200, await publicPortalSay(token, await body(req)));
      }
      if (req.method === 'POST' && sub === 'qty') {
        return json(res, 200, await publicQuoteQty(token, await body(req)));
      }
      if (req.method === 'POST' && sub === 'decisions') {
        return json(res, 200, await publicQuoteDecisions(token, await body(req)));
      }
      if (req.method === 'POST' && sub === 'feedback') {
        return json(res, 200, await publicQuoteFeedback(token, await body(req)));
      }
      if (req.method === 'POST' && sub === 'pdf') {
        const share = await liveShare(token);
        /* 默认不给下载：这个端点历史上是无条件放行的，客户拿到 PDF 就等于拿到文件 */
        if (!share.allow_pdf) return json(res, 403, { error: '这份报价未开放下载，需要文件请联系对接业务' });
        const d = await publicQuote(token);
        if (!d) return json(res, 404, { error: 'quote link invalid or expired' });
        const pdf = await exportDocPdf('quote', { quote_no:d.quote.id, date:new Date().toISOString().slice(0,10), valid_until:d.quote.valid_until, incoterm:d.quote.incoterm, payment_terms:d.terms.payment_terms||'', lead_time:(d.terms.production_lead_time||30)+' days', testing:d.terms.testing_requirements||'', currency:d.quote.currency, notes:d.terms.notes||'', buyer:d.quote.company_name,  lines:d.lines.map(l=>({description:l.product,sku:l.sku,model:l.sku,hs:l.hs||'',qty:l.qty,unit_price:l.unit_price,image_url:l.image_url||''})) }, await tenantLetterhead(share.tenant_id));
        return json(res, 200, pdf);
      }
      if (req.method === 'GET' && !sub) {
        const d = await publicQuote(token);
        return d ? json(res, 200, d) : json(res, 404, { error: 'quote link invalid or expired' });
      }
      return json(res, 404, { error: 'not found' });
    }

    /* 旧身份源路径（GlobalPetIndex / JustForPetStore）已彻底拆除。
       保留明确 410 而不是 404，是为了让旧书签/旧桌面包的持有者得到一句
       "去哪注册/登录"的可执行提示，而不是对着 404 猜站点是不是挂了。 */
    if ((p === '/api/auth/sso/start' || p === '/api/auth/sso') && (req.method === 'GET' || req.method === 'POST')) {
      return json(res, 410, { error: 'external identity integrations have been removed; use the local PetIn account' });
    }
    /* 网站自己的注册路由。与 SSO 彻底解耦：不跳任何外部站、不要外部 token，
       只在本库建一个独立租户 + 首管理员。口令策略与登录走同一个 passwordPolicy，
       避免"注册时弱口令能过、改密码时被拒"这种两套规则的漂移。 */
    if (p === '/api/auth/register' && req.method === 'POST') {
      const input = await body(req);
      const email = String(input.email || '').trim().toLowerCase();
      const password = String(input.password || '').replace(/\s+$/, '');
      const pwErr = passwordPolicy(password);
      if (pwErr) return json(res, 400, { error: pwErr });
      if (!canonicalEmail(email)) return json(res, 400, { error: '邮箱格式不对' });

      /* 注册也进节流表：否则撞库脚本可以拿注册端点当"这个邮箱存不存在"的探针。
         计数用邮箱+IP 双维度，和登录共用，误锁时同一把钥匙解锁。 */
      const canon = canonicalEmail(email);
      const gate = await loginThrottle(canon, clientIp(req));
      if (gate.blocked) {
        res.setHeader('Retry-After', String(gate.retry_after));
        return json(res, 429, { error: `尝试次数过多，请 ${gate.retry_after_min} 分钟后再试` });
      }

      let made;
      try {
        made = await pool.query(
          'SELECT * FROM petinos.auth_register($1,$2,$3,$4)',
          [email, String(input.name || ''), hashPassword(password), String(input.company || '')]);
      } catch (e) {
        /* 23505 = 邮箱重复。其余错误不泄露细节，但仍要把真实原因写进日志，
           否则"注册全失败"只能靠猜。 */
        if (String(e.code) === '23505') return json(res, 409, { error: e.message || '这个邮箱已经注册过了' });
        if (String(e.code) === '22023') return json(res, 400, { error: e.message || '邮箱格式不对' });
        console.error('[auth] register failed', e.message);
        return json(res, 500, { error: '注册失败，请稍后重试' });
      }
      const acct = made.rows[0];
      await bindTenant(acct.tenant_id);
      const token = crypto.randomBytes(32).toString('hex');
      const exp = new Date(Date.now() + 7*24*3600*1000);
      await pool.query('INSERT INTO petinos.sessions (token_hash,user_id,tenant_id,expires_at) VALUES ($1,$2,$3,$4)',
        [sessionHash(token), acct.id, acct.tenant_id, exp]);
      const secure = String(req.headers['x-forwarded-proto'] || '').includes('https');
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7*24*3600}${secure?'; Secure':''}`);
      const tenant = (await pool.query('SELECT id,name,plan FROM petinos.tenants WHERE id=$1', [acct.tenant_id])).rows[0];
      return json(res, 201, {
        user: { id: acct.id, email: acct.email, name: acct.name, role: acct.role, title: '', departmentId: null, permissions: effectivePermissions(acct.role, []) },
        tenant,
      });
    }
    /* 本地 APP 免登录：Electron 只在本机 sidecar 上开 PETINOS_LOCAL_MODE=1，
       这里再核一次来源 IP，双重保险。签发的是 tenant-demo 管理员的真实会话，
       不是伪造 req.auth —— 所以 RLS、权限、审计路径跟手工登录完全一样。
       只在没有有效 cookie 时发新会话；已有会话（用户切到登录页又回来）不覆盖。 */
    if (p === '/api/auth/local-bootstrap' && req.method === 'POST') {
      const ip = clientIp(req);
      if (!LOCAL_AUTOLOGIN || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
        return json(res, 403, { error: 'local bootstrap is only available on the desktop sidecar' });
      }
      const existing = parseCookies(req)[SESSION_COOKIE];
      if (existing) {
        const ok = await pool.query('SELECT 1 FROM petinos.auth_session($1)', [sessionHash(existing)]);
        if (ok.rowCount) return json(res, 200, { ok: true, reused: true });
      }
      /* 没会话 = 没租户上下文，直接查 users 会被 RLS fail-closed 挡成 0 行。
         必须走 SECURITY DEFINER 的 auth_local_admin()（同 auth_login 的模式）。 */
      const admins = await pool.query('SELECT * FROM petinos.auth_local_admin()');
      if (!admins.rowCount) return json(res, 503, { error: '本地账号尚未初始化，请用邮箱密码登录一次' });
      const u = admins.rows[0];
      await bindTenant(u.tenant_id);
      const token = crypto.randomBytes(32).toString('hex');
      const exp = new Date(Date.now() + 7*24*3600*1000);
      await pool.query('INSERT INTO petinos.sessions (token_hash,user_id,tenant_id,expires_at) VALUES ($1,$2,$3,$4)',
        [sessionHash(token), u.id, u.tenant_id, exp]);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7*24*3600}`);
      return json(res, 200, { ok: true, user: { id: u.id, email: u.email, name: u.name, role: u.role } });
    }

    if (p === '/api/auth/login' && req.method === 'POST') {
      const input = await body(req);
      const email = String(input.email || '').trim().toLowerCase();
      const password = String(input.password || '').replace(/\s+$/, '');
      const canon = canonicalEmail(email) || email;
      const ip = clientIp(req);
      const ua = String(req.headers['user-agent'] || '');

      /* 先判节流再查库：被锁时连"这个邮箱存在不存在"都不该泄露，
         所以锁定的响应与密码错误一样不带任何账号信息。 */
      const gate = await loginThrottle(canon, ip);
      if (gate.blocked) {
        await recordLoginAttempt(canon, ip, false, 'throttled', ua);
        res.setHeader('Retry-After', String(gate.retry_after));
        return json(res, 429, {
          error: `尝试次数过多，请 ${gate.retry_after_min} 分钟后再试或联系管理员重置密码`,
          retry_after: gate.retry_after,
        });
      }

      /* 074 之后策略是 fail-closed：还没设上下文就查 users 会一行都看不到，
         登录会变成"所有账号都不存在"。所以这一步走 SECURITY DEFINER 的
         auth_login()，拿到租户立刻 bindTenant，后面 sessions/users 的写入照常走策略。 */
      const r = await pool.query('SELECT * FROM petinos.auth_login($1) AS u WHERE u.status = $2', [email, 'active']);
      /* 账号不存在时也要跑一次 scrypt，否则响应时间会短一个数量级，
         谁快谁慢直接就是"这个邮箱有没有注册过"的答案。 */
      const stored = r.rowCount ? r.rows[0].password_hash : DUMMY_PASSWORD_HASH;
      const passOk = verifyPassword(password, stored);
      if (!r.rowCount || !passOk) {
        await recordLoginAttempt(canon, ip, false, r.rowCount ? 'bad_password' : 'no_user', ua);
        const left = Math.max(0, LOGIN_MAX_FAIL_EMAIL - (gate.fails_email + 1));
        return json(res, 401, {
          error: left ? `邮箱或密码错误（还可以试 ${left} 次）` : '邮箱或密码错误，再错一次会锁定 15 分钟',
          attempts_left: left,
        });
      }
      await recordLoginAttempt(canon, ip, true, 'ok', ua);
      const user = r.rows[0];
      await bindTenant(user.tenant_id);
      const tenant = (await pool.query('SELECT id,name,plan FROM petinos.tenants WHERE id=$1', [user.tenant_id])).rows[0];
      const token = crypto.randomBytes(32).toString('hex');
      const exp = new Date(Date.now() + 7*24*3600*1000);
      await pool.query('INSERT INTO petinos.sessions (token_hash,user_id,tenant_id,expires_at) VALUES ($1,$2,$3,$4)', [sessionHash(token), user.id, user.tenant_id, exp]);
      await pool.query('UPDATE petinos.users SET last_login_at=now() WHERE id=$1', [user.id]);
      const secure = String(req.headers['x-forwarded-proto'] || '').includes('https');
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7*24*3600}${secure?'; Secure':''}`);
      const overrides = (await pool.query('SELECT permission,allowed FROM petinos.user_permissions WHERE tenant_id=$1 AND user_id=$2', [user.tenant_id, user.id])).rows;
      const permissions = effectivePermissions(user.role, overrides);
      return json(res, 200, { user: { id:user.id, email:user.email, name:user.name, role:user.role, title:user.title || '', departmentId:user.department_id || null, permissions }, tenant });
    }
    if (p === '/api/auth/me' && req.method === 'GET') {
      if (!req.auth) return json(res, 401, { error: 'not logged in' });
      /* tenant_ctx 是给验收用的探针：它直接读当前连接上的 app.tenant_id。
         如果这里为空而 RLS 已开启，说明上下文没设上 —— 那样 RLS 会放行而不是拦截，
         等于白装。测试靠这个字段区分「真挡住」和「没坏而已」。 */
      const ctx = (await pool.query("SELECT current_setting('app.tenant_id', true) AS t")).rows[0].t || '';
      return json(res, 200, { user: { id:req.auth.userId, email:req.auth.email, name:req.auth.name, role:req.auth.role, title:req.auth.title || '', departmentId:req.auth.departmentId || null, permissions:req.auth.permissions || ROLE_PERMISSIONS[req.auth.role] || [] }, tenant: { id:req.auth.tenantId, name:req.auth.tenantName }, tenant_ctx: ctx, rls: RLS_ENFORCE });
    }
    if (p === '/api/auth/change-password' && req.method === 'POST') {
      if (!req.auth) return json(res, 401, { error: 'authentication required' });
      const input = await body(req);
      const pwErr = passwordPolicy(input.newPassword);
      if (pwErr) return json(res, 400, { error: pwErr });
      const u = (await pool.query('SELECT password_hash FROM petinos.users WHERE id=$1', [req.auth.userId])).rows[0];
      if (!u || !verifyPassword(input.currentPassword || '', u.password_hash)) return json(res, 401, { error: 'current password incorrect' });
      if (verifyPassword(input.newPassword, u.password_hash)) return json(res, 400, { error: '新密码不能与当前密码相同' });
      await pool.query('UPDATE petinos.users SET password_hash=$1 WHERE id=$2', [hashPassword(input.newPassword), req.auth.userId]);
      const token = parseCookies(req)[SESSION_COOKIE];
      if (token) await pool.query('DELETE FROM petinos.sessions WHERE user_id=$1 AND token_hash<>$2', [req.auth.userId, sessionHash(token)]);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (token) await pool.query('DELETE FROM petinos.sessions WHERE token_hash=$1', [sessionHash(token)]);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    /* 找回密码：三个公开端点，必须排在 AUTH_ENFORCE 拦截之前，
       否则忘密码的人连门都摸不到（这正是 P0-2 要解决的那件事）。 */
    if (p === '/api/auth/forgot' && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await forgotPassword(input.email, clientIp(req)));
    }
    if (p.startsWith('/api/auth/reset/') && req.method === 'GET') {
      return json(res, 200, await resetTokenInfo(decodeURIComponent(p.slice('/api/auth/reset/'.length))));
    }
    if (p.startsWith('/api/auth/reset/') && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await resetPasswordByToken(
        decodeURIComponent(p.slice('/api/auth/reset/'.length)), input.password, clientIp(req)));
    }

    /* ── 公开商品池 ─────────────────────────────────────────────────
       供应商同意刊登的商品，**任何人（含未登录）都能读**。所以这个端点
       必须排在 AUTH_ENFORCE 拦截之前，并且进下面的放行名单 —— 它的全部
       意义就是"没有会话也能看"。
       数据走 SECURITY DEFINER 的 petinos.public_products()，绕开 RLS
       只回 public_visible=true 的行，且成本价（unit_cost）不在这张返回表里。 */
    if (p === '/api/public/products' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const cat = (url.searchParams.get('category') || '').trim();
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 200) || 200, 1), 500);
      const offset = Math.max(Number(url.searchParams.get('offset') || 0) || 0, 0);
      const rows = await pool.query(
        'SELECT * FROM petinos.public_products($1,$2,$3,$4)',
        [q, cat, limit, offset]);
      /* 总数单独查一次，让前端能分页。public_products 返回的是精简列，
         不含成本价，这里也绝不拼回 unit_cost。 */
      const total = (await pool.query(
        `SELECT count(*)::int AS n FROM petinos.products
          WHERE public_visible = true AND status = 'active'
            AND ($1 = '' OR sku ILIKE '%'||$1||'%' OR name ILIKE '%'||$1||'%' OR coalesce(specs,'') ILIKE '%'||$1||'%')
            AND ($2 = '' OR category = $2)`,
        [q, cat])).rows[0].n;
      return json(res, 200, {
        items: rows.rows,
        total,
        limit, offset,
        has_more: offset + rows.rows.length < total,
      });
    }

    /* 这张名单是"认证之前就必须能打到的端点"。SSO 的两个入口必须在里面：
       它们的全部意义就是"还没有 PetInOS 会话时，先拿到一个"。
       路由本身在更前面就已经 return，加进来是为了让顺序调整时不会悄悄把它锁死。 */
    if (AUTH_ENFORCE && !req.auth
        && !['/api/health','/api/auth/login','/api/auth/register','/api/auth/local-bootstrap','/api/auth/me','/api/auth/sso','/api/auth/sso/start','/api/public/products'].includes(p)) {
      return json(res, 401, { error: 'authentication required' });
    }

    if (req.auth) {
      const need = requiredPermission(req.method, p);
      if (need && !hasPermission(req, need)) return json(res, 403, { error: 'permission denied: ' + need });
    }

    if (p === '/api/mail/settings' && req.method === 'GET') {
      return json(res, 200, await mailSettingsPublic(actor(req).tenantId));
    }
    if (p === '/api/mail/settings' && req.method === 'PUT') {
      return json(res, 200, await saveMailSettings(await body(req), actor(req)));
    }
    if (p === '/api/mail/test' && req.method === 'POST') {
      const input = await body(req); const who = actor(req);
      const cfg = await mailConfig(who.tenantId);
      if (!cfg.host || !cfg.from) return json(res, 503, { error: 'SMTP not configured' });
      const to = String(input.to || cfg.notify || cfg.username || '').trim();
      if (!to) return json(res, 400, { error: 'test recipient required' });
      const r = await sendSmtpEmail('PetInOS SMTP test', `SMTP test from PetInOS at ${new Date().toISOString()}`, to, null, who.tenantId);
      return json(res, 200, { ...r, to });
    }

    /* ── 邮件台 ─────────────────────────────────────────────────────
     * 顺序要紧：`/api/inbox/drafts...` 必须排在 `/api/inbox/:id` 前面，
     * 否则 "drafts" 会被当成一封邮件的 id，报 404 而不是打到草稿端点上。 */
    if (p === '/api/inbox' && req.method === 'GET') {
      return json(res, 200, await inboxList(actor(req), {
        status: url.searchParams.get('status') || '', risk: url.searchParams.get('risk') || '',
        classify: url.searchParams.get('classify') || '', account: url.searchParams.get('account') || '',
        q: url.searchParams.get('q') || '', limit: url.searchParams.get('limit') || 50
      }));
    }
    if (p === '/api/inbox/ingest' && req.method === 'POST') {
      const input = await body(req); const who = actor(req);
      const rows = Array.isArray(input.messages) ? input.messages : (Array.isArray(input) ? input : null);
      if (!rows) return json(res, 400, { error: 'messages must be an array' });
      const r = await inboxIngest(who, rows, { account: input.account, source: input.source || 'ingest' });
      await logAgentRun({ tenantId: who.tenantId, who, model: 'rules', toolCalls: ['inbox.ingest'],
                          context: { account: input.account || '' }, output: r });
      return json(res, 201, r);
    }
    if (p === '/api/inbox/pull' && req.method === 'POST') {
      const input = await body(req).catch(() => ({}));
      return json(res, 200, await inboxPull(actor(req), input));
    }
    /* 抑制名单必须排在 `/api/inbox/:id` 之前，理由同 drafts。 */
    if (p === '/api/inbox/suppressions' && req.method === 'GET') {
      return json(res, 200, await inboxSuppressionList(actor(req), {
        q: url.searchParams.get('q') || '', permanent: url.searchParams.get('permanent') || '',
        limit: url.searchParams.get('limit') || 200
      }));
    }
    const mSupDel = p.match(/^\/api\/inbox\/suppressions\/(.+)$/);
    if (mSupDel && req.method === 'DELETE') {
      return json(res, 200, await inboxSuppressionRemove(actor(req), decodeURIComponent(mSupDel[1])));
    }

    /* ── 智能体 ─────────────────────────────────────────────────────
     * 跑一次多步循环可能几十秒（每步一次模型调用），所以这里没有额外超时，
     * 由前端 fetch 决定等多久。审批相关的三个端点必须排在 /api/agent/:id 之前，
     * 理由与 inbox 那组相同。 */
    if (p === '/api/agent/roster' && req.method === 'GET') {
      return json(res, 200, rosterPublic());
    }
    if (p === '/api/agent/tools' && req.method === 'GET') {
      return json(res, 200, {
        items: AGENT_TOOLS.map((t) => ({ name: t.name, risk: t.risk, description: t.description,
                                         parameters: t.parameters }))
      });
    }
    if (p === '/api/agent/run' && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await agentRun(actor(req), input.goal, {
        maxSteps: input.max_steps, tools: input.tools, tokenBudget: input.token_budget,
        agent: input.agent
      }));
    }
    /* 会话类端点必须排在 /api/agent/:id 之前（同 inbox 那组的理由）。 */
    if (p === '/api/agent/threads' && req.method === 'GET') {
      return json(res, 200, await agentThreadList(actor(req)));
    }
    if (p === '/api/agent/threads' && req.method === 'POST') {
      const input = await body(req).catch(() => ({}));
      return json(res, 200, await agentThreadNew(actor(req), input.title || ''));
    }
    const mThr = p.match(/^\/api\/agent\/threads\/([^/]+)(\/say)?$/);
    if (mThr) {
      const id = decodeURIComponent(mThr[1]);
      if (!mThr[2] && req.method === 'GET') return json(res, 200, await agentThreadGet(actor(req), id));
      if (!mThr[2] && req.method === 'DELETE') {
        const r = await pool.query('DELETE FROM petinos.agent_threads WHERE tenant_id=$1 AND id=$2 RETURNING id',
          [actor(req).tenantId, id]);
        if (!r.rows[0]) return json(res, 404, { error: '会话不存在' });
        return json(res, 200, { deleted: r.rows[0].id });
      }
      if (mThr[2] === '/say' && req.method === 'POST') {
        const input = await body(req);
        return json(res, 200, await agentThreadSay(actor(req), id, input.message, {
          maxSteps: input.max_steps, tokenBudget: input.token_budget, agent: input.agent
        }));
      }
    }
    if (p === '/api/agent/approvals' && req.method === 'GET') {
      return json(res, 200, await agentApprovalList(actor(req), url.searchParams.get('status') || 'pending'));
    }
    const mApr = p.match(/^\/api\/agent\/approvals\/([^/]+)\/(approve|reject)$/);
    if (mApr && req.method === 'POST') {
      const input = await body(req).catch(() => ({}));
      return json(res, 200, await agentDecide(actor(req), decodeURIComponent(mApr[1]), mApr[2], input));
    }
    if (p === '/api/inbox/drafts' && req.method === 'GET') {
      const who = actor(req);
      const st = url.searchParams.get('status') || 'approved';
      const rows = (await pool.query(
        `SELECT * FROM petinos.email_drafts WHERE tenant_id=$1 AND status=$2 ORDER BY created_at DESC LIMIT 100`,
        [who.tenantId, st])).rows;
      return json(res, 200, { items: rows.map(draftShape), status: st });
    }
    const mDraftAct = p.match(/^\/api\/inbox\/drafts\/([^/]+)\/(approve|send)$/);
    if (mDraftAct && req.method === 'POST') {
      const who = actor(req);
      if (mDraftAct[2] === 'approve') return json(res, 200, await draftApprove(who, decodeURIComponent(mDraftAct[1]), await body(req)));
      return json(res, 200, await draftSend(who, decodeURIComponent(mDraftAct[1])));
    }
    const mDraftPut = p.match(/^\/api\/inbox\/drafts\/([^/]+)$/);
    if (mDraftPut && req.method === 'PUT') {
      /* 只改稿、不确认。分开是因为"保存草稿"和"批准发送"是两个决定，
         合成一个动作就会出现"点保存就顺手发出去了"。 */
      const who = actor(req); const input = await body(req);
      const r = await pool.query(
        `UPDATE petinos.email_drafts SET subject=coalesce($3,subject), body_text=coalesce($4,body_text),
           to_addrs=coalesce($5,to_addrs), updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND status IN ('draft','failed','approved') RETURNING *`,
        [who.tenantId, decodeURIComponent(mDraftPut[1]), input.subject ?? null, input.body_text ?? null, input.to_addrs ?? null]);
      if (!r.rows[0]) return json(res, 409, { error: '草稿不存在，或已发出/正在发送，不能再改' });
      return json(res, 200, { draft: draftShape(r.rows[0]) });
    }
    /* 润色必须排在 `/api/inbox/drafts/:id` 之前：路径多一段时不会误命中，
       但把它放在后面会先被 PUT 分支的模式检查一遍，读代码的人容易以为它不存在。 */
    const mDraftPolish = p.match(/^\/api\/inbox\/drafts\/([^/]+)\/(polish|translate)$/);
    if (mDraftPolish && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(mDraftPolish[1]);
      const input = await body(req).catch(() => ({}));
      if (mDraftPolish[2] === 'translate') return json(res, 200, await translateDraft(who, id, { force: !!input.force }));
      return json(res, 200, await polishDraftText(who, id, input));
    }
    const mInboxAct = p.match(/^\/api\/inbox\/([^/]+)\/(analyze|draft|ignore|translate|archive)$/);
    if (mInboxAct && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(mInboxAct[1]);
      const input = await body(req).catch(() => ({}));
      if (mInboxAct[2] === 'analyze') return json(res, 200, await inboxAnalyze(who, id));
      if (mInboxAct[2] === 'draft') return json(res, 201, await inboxDraftReply(who, id, input));
      if (mInboxAct[2] === 'translate') return json(res, 200, await translateInboxMessage(who, id, { force: !!input.force }));
      if (mInboxAct[2] === 'archive') return json(res, 200, await archiveInboxMessage(who, id, input));
      await pool.query(`UPDATE petinos.inbox_messages SET status='ignored', updated_at=now() WHERE tenant_id=$1 AND id=$2`, [who.tenantId, id]);
      return json(res, 200, { ok: true, status: 'ignored' });
    }
    const mInboxId = p.match(/^\/api\/inbox\/([^/]+)$/);
    if (mInboxId && req.method === 'GET') {
      return json(res, 200, await inboxDetail(actor(req), decodeURIComponent(mInboxId[1])));
    }
    if (p === '/api/followup' && req.method === 'GET') {
      return json(res, 200, await followupQueue(actor(req)));
    }
    if (p === '/api/followup/draft' && req.method === 'POST') {
      return json(res, 201, await followupDraft(actor(req), await body(req)));
    }

    /* ── 自动化任务 ─────────────────────────────────────────────────
     * 「立即运行」与定时走同一个执行器，同样受"一天一次"约束 ——
     * 手动能连跑两次的话，客户一天会收到两封开发信。 */
    if (p === '/api/automation/jobs' && req.method === 'GET') {
      return json(res, 200, { items: await listAutomationJobs(actor(req)) });
    }
    if (p === '/api/automation/jobs' && req.method === 'POST') {
      return json(res, 201, await createAutomationJob(await body(req), actor(req)));
    }
    const mJobRun = p.match(/^\/api\/automation\/jobs\/([^/]+)\/run$/);
    if (mJobRun && req.method === 'POST') {
      const who = actor(req);
      const job = (await pool.query('SELECT * FROM petinos.automation_jobs WHERE tenant_id=$1 AND id=$2',
        [who.tenantId, decodeURIComponent(mJobRun[1])])).rows[0];
      if (!job) return json(res, 404, { error: 'job not found' });
      const r = await runAutomationJob(job, { trigger: 'manual', who });
      return json(res, r.skipped ? 200 : 201, r);
    }
    const mJob = p.match(/^\/api\/automation\/jobs\/([^/]+)$/);
    if (mJob && req.method === 'PUT') {
      return json(res, 200, await updateAutomationJob(decodeURIComponent(mJob[1]), await body(req), actor(req)));
    }
    if (p === '/api/automation/runs' && req.method === 'GET') {
      return json(res, 200, { items: await listAutomationRuns(actor(req), url.searchParams.get('job_id') || '') });
    }

    /* ── 工单/支持 ────────────────────────────────────────────────
       官网 app/support.py 的本地版。三态 open/answered/closed；
       tenant 隔离靠 RLS，这里所有查询都带 tenant_id 双保险。 */
    if (p === '/api/support/tickets' && req.method === 'GET') {
      const who = actor(req);
      const status = String(url.searchParams.get('status') || '');
      const rows = (await pool.query(
        `SELECT t.*, (SELECT count(*)::int FROM petinos.support_ticket_messages m
                       WHERE m.ticket_id=t.id AND m.tenant_id=t.tenant_id) AS message_count
           FROM petinos.support_tickets t
          WHERE t.tenant_id=$1 AND ($2='' OR t.status=$2)
          ORDER BY t.created_at DESC LIMIT 200`, [who.tenantId, status])).rows;
      return json(res, 200, { items: rows });
    }
    if (p === '/api/support/tickets' && req.method === 'POST') {
      const who = actor(req); const input = await body(req);
      const subject = String(input.subject || '').trim();
      const bodyText = String(input.body || '').trim();
      if (!subject || !bodyText) return json(res, 400, { error: '主题和内容不能为空' });
      if (subject.length > 200) return json(res, 400, { error: '主题太长（上限 200 字）' });
      const category = ['bug','question','billing','feature','other'].includes(input.category) ? input.category : 'other';
      const severity = ['low','normal','high','urgent'].includes(input.severity) ? input.severity : 'normal';
      const r = (await pool.query(
        `INSERT INTO petinos.support_tickets
           (tenant_id, subject, body, category, severity, context_url, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [who.tenantId, subject.slice(0,200), bodyText, category, severity,
         String(input.contextUrl || '').slice(0,500), who.email || who.name || ''])).rows[0];
      await pool.query(
        `INSERT INTO petinos.support_ticket_messages (tenant_id,ticket_id,author,body)
         VALUES ($1,$2,'user',$3)`, [who.tenantId, r.id, bodyText]);
      return json(res, 201, r);
    }
    const mTicket = p.match(/^\/api\/support\/tickets\/(\d+)$/);
    if (mTicket && req.method === 'GET') {
      const who = actor(req); const id = Number(mTicket[1]);
      const t = (await pool.query('SELECT * FROM petinos.support_tickets WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
      if (!t) return json(res, 404, { error: '工单不存在' });
      const messages = (await pool.query(
        'SELECT * FROM petinos.support_ticket_messages WHERE ticket_id=$1 AND tenant_id=$2 ORDER BY created_at',
        [id, who.tenantId])).rows;
      return json(res, 200, { ...t, messages });
    }
    if (mTicket && req.method === 'PATCH') {
      const who = actor(req); const id = Number(mTicket[1]); const input = await body(req);
      const status = String(input.status || '');
      if (!['open','answered','closed'].includes(status)) return json(res, 400, { error: '无效状态' });
      const stamp = status === 'answered' ? ', answered_at=now()' : status === 'closed' ? ', closed_at=now()' : '';
      const r = (await pool.query(
        `UPDATE petinos.support_tickets SET status=$1${stamp}, updated_at=now()
          WHERE id=$2 AND tenant_id=$3 RETURNING *`, [status, id, who.tenantId])).rows[0];
      return r ? json(res, 200, r) : json(res, 404, { error: '工单不存在' });
    }
    const mTicketMsg = p.match(/^\/api\/support\/tickets\/(\d+)\/messages$/);
    if (mTicketMsg && req.method === 'POST') {
      const who = actor(req); const id = Number(mTicketMsg[1]); const input = await body(req);
      const text = String(input.body || '').trim();
      if (!text) return json(res, 400, { error: '回复内容不能为空' });
      const t = (await pool.query('SELECT id FROM petinos.support_tickets WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
      if (!t) return json(res, 404, { error: '工单不存在' });
      const m = (await pool.query(
        `INSERT INTO petinos.support_ticket_messages (tenant_id,ticket_id,author,body)
         VALUES ($1,$2,'user',$3) RETURNING *`, [who.tenantId, id, text])).rows[0];
      await pool.query('UPDATE petinos.support_tickets SET status=\'open\', updated_at=now() WHERE id=$1 AND tenant_id=$2', [id, who.tenantId]);
      return json(res, 201, m);
    }

    /* ── 任务 ─────────────────────────────────────────────────────── */
    if (p === '/api/tasks' && req.method === 'GET') {
      return json(res, 200, await listTasks(actor(req), Object.fromEntries(url.searchParams.entries())));
    }
    if (p === '/api/tasks' && req.method === 'POST') {
      return json(res, 201, await createTask(await body(req), actor(req)));
    }
    if (p === '/api/tasks/for' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await tasksForEntity(who, String(url.searchParams.get('entity_type') || ''), String(url.searchParams.get('entity_id') || '')) });
    }
    const mTaskLink = p.match(/^\/api\/tasks\/([^/]+)\/link$/);
    if (mTaskLink && req.method === 'POST') {
      return json(res, 201, await linkTask(decodeURIComponent(mTaskLink[1]), await body(req), actor(req)));
    }
    if (mTaskLink && req.method === 'DELETE') {
      const who = actor(req);
      return json(res, 200, await unlinkTask(decodeURIComponent(mTaskLink[1]), String(url.searchParams.get('entity_type') || ''), String(url.searchParams.get('entity_id') || ''), who));
    }
    const mTask = p.match(/^\/api\/tasks\/([^/]+)$/);
    if (mTask && req.method === 'PUT') {
      return json(res, 200, await updateTask(decodeURIComponent(mTask[1]), await body(req), actor(req)));
    }

    if (p === '/api/org/overview' && req.method === 'GET') {
      return json(res, 200, await orgOverview(actor(req)));
    }
    if (p === '/api/org/departments' && req.method === 'POST') {
      return json(res, 201, await orgDepartmentCreate(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/org\/departments\/\d+$/) && req.method === 'PUT') {
      const r = await orgDepartmentUpdate(Number(p.split('/')[4]), await body(req), actor(req));
      return r ? json(res, 200, r) : json(res, 404, { error: 'department not found' });
    }
    if (p === '/api/org/users' && req.method === 'POST') {
      return json(res, 201, await orgUserCreate(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/org\/users\/[^/]+$/) && req.method === 'PUT') {
      return json(res, 200, await orgUserUpdate(p.split('/')[4], await body(req), actor(req)));
    }
    if (p.match(/^\/api\/org\/users\/[^/]+\/permissions$/) && req.method === 'PUT') {
      return json(res, 200, await orgUserSetPermissions(p.split('/')[4], await body(req), actor(req)));
    }
    if (p.match(/^\/api\/org\/users\/[^/]+\/reset-password$/) && req.method === 'POST') {
      return json(res, 200, await orgUserReset(p.split('/')[4], actor(req)));
    }
    /* 管理员签发重置链接：把「临时密码」换掉。
       临时密码要经过微信/电话传一次明文，而且用户往往一直用着它；
       链接是一次性、带过期、用完即死的，泄露窗口小得多。 */
    if (p.match(/^\/api\/org\/users\/[^/]+\/reset-link$/) && req.method === 'POST') {
      const input = await body(req).catch(() => ({}));
      return json(res, 200, await orgUserResetLink(p.split('/')[4], input, actor(req)));
    }
    if (p === '/api/org/password-resets' && req.method === 'GET') {
      return json(res, 200, await orgPendingResets(actor(req)));
    }

    /* 身份与邀请（C 档①） */
    if (p === '/api/me/identity' && req.method === 'GET') {
      return json(res, 200, await myIdentity(actor(req)));
    }
    if (p === '/api/invites' && req.method === 'GET') {
      return json(res, 200, { items: await listInvites(actor(req)) });
    }
    if (p === '/api/invites' && req.method === 'POST') {
      return json(res, 201, await createInvite(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/invites\/\d+\/revoke$/) && req.method === 'POST') {
      return json(res, 200, await revokeInvite(Number(p.split('/')[3]), actor(req)));
    }
    if (p === '/api/features') {
      return json(res, 200, { features: (await pool.query('SELECT key, value FROM petinos.feature_flags ORDER BY key')).rows });
    }

    if (p === '/api/documents/export' && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await exportDocPdf(input.type, input.data || {}, await tenantLetterhead(actor(req).tenantId)));
    }
    if (p === '/api/model/status' && req.method === 'GET') {
      return json(res, 200, { provider: PROVIDER, model: PROVIDER === 'ollama' ? MODEL : PROVIDER === 'llamacpp' ? LLAMA_MODEL : CLOUD_MODEL, configured: PROVIDER === 'ollama' || Boolean(CLOUD_KEY), cloudBase: PROVIDER === 'ollama' ? null : CLOUD_BASE });
    }
    if (p === '/api/agent/draft' && req.method === 'POST') {
      const input = await body(req);
      const r = await draftWithModel(input.kind, input.context || {});
      return json(res, 200, { kind: input.kind, ...r });
    }
    if (p === '/api/compliance/reminders' && req.method === 'GET') {
      return json(res, 200, { items: await complianceReminders(30, actor(req).tenantId) });
    }
    if (p === '/api/compliance/reminders/run' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      return json(res, 200, await runComplianceReminders({ notify: input.notify !== false, tenantId: actor(req).tenantId }));
    }
    if (p === '/api/compliance/extract' && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await extractComplianceFile(input.filename || 'upload.pdf', input.data || ''));
    }
    if (p === '/api/compliance/overview' && req.method === 'GET') {
      return json(res, 200, await complianceOverview(actor(req).tenantId));
    }
    if (p === '/api/compliance/products' && req.method === 'GET') {
      return json(res, 200, { items: await complianceProducts(actor(req).tenantId) });
    }
    if (p === '/api/compliance/products' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      if (!input.sku || !input.name || !input.category) return json(res, 400, { error: 'sku/name/category required' });
      const r = await pool.query(
        `INSERT INTO petinos.compliance_products (tenant_id,company_id,sku,name,category,materials,markets,has_electronics,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [who.tenantId, input.company_id || null, input.sku, input.name, input.category, input.materials || '', input.markets || [], Boolean(input.has_electronics), input.notes || '']
      );
      return json(res, 201, r.rows[0]);
    }
    if (p.match(/^\/api\/compliance\/products\/\d+$/) && req.method === 'GET') {
      const d = await complianceProduct(Number(p.split('/')[4]), actor(req).tenantId);
      return d ? json(res, 200, d) : json(res, 404, { error: 'product not found' });
    }
    if (p.match(/^\/api\/compliance\/(reports|audits|products)\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const [, , , kind, id] = p.split('/');
      const table = kind === 'reports' ? 'test_reports' : kind === 'audits' ? 'factory_audits' : 'compliance_products';
      const r = await pool.query(`DELETE FROM petinos.${table} WHERE id=$1 AND tenant_id=$2 RETURNING id`, [Number(id), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'not found' });
    }

    if (p === '/api/compliance/requirements' && req.method === 'GET') {
      const pid = Number(url.searchParams.get('product_id') || 0);
      const who = actor(req);
      const rows = (await pool.query('SELECT * FROM petinos.test_requirements WHERE tenant_id=$2 AND ($1=0 OR product_id=$1) ORDER BY id', [pid, who.tenantId])).rows;
      return json(res, 200, { items: rows });
    }
    if (p === '/api/compliance/requirements' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      if (!input.product_id || !input.market || !input.standard) return json(res, 400, { error: 'product_id/market/standard required' });
      const r = await pool.query(
        `INSERT INTO petinos.test_requirements (tenant_id,product_id,market,customer,standard,test_items,sample_qty,lab,status,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [who.tenantId, input.product_id, input.market, input.customer || '', input.standard, input.test_items || '', input.sample_qty || '', input.lab || '', input.status || 'required', input.notes || '']
      );
      return json(res, 201, r.rows[0]);
    }
    if (p.match(/^\/api\/compliance\/requirements\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await pool.query('DELETE FROM petinos.test_requirements WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[4]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'not found' });
    }

    if (p === '/api/compliance/reports' && req.method === 'GET') {
      const rows = (await pool.query(
        `SELECT r.*, p.sku, p.name AS product_name FROM petinos.test_reports r
         JOIN petinos.compliance_products p ON p.id=r.product_id WHERE r.tenant_id=$1 ORDER BY r.expiry_date NULLS LAST`, [actor(req).tenantId]
      )).rows;
      return json(res, 200, { items: rows });
    }
    if (p === '/api/compliance/reports' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      if (!input.product_id || !input.report_no) return json(res, 400, { error: 'product_id/report_no required' });
      const r = await pool.query(
        `INSERT INTO petinos.test_reports (tenant_id,product_id,requirement_id,report_no,lab,standard,issue_date,expiry_date,models_covered,colors_covered,result,file_path,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [who.tenantId, input.product_id, input.requirement_id || null, input.report_no, input.lab || '', input.standard || '', input.issue_date || null, input.expiry_date || null, input.models_covered || '', input.colors_covered || '', input.result || 'pass', input.file_path || '', input.notes || '']
      );
      return json(res, 201, r.rows[0]);
    }
    if (p === '/api/compliance/audits' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: (await pool.query('SELECT * FROM petinos.factory_audits WHERE tenant_id=$1 ORDER BY expiry_date NULLS LAST', [who.tenantId])).rows });
    }
    if (p === '/api/compliance/audits' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      if (!input.factory_name || !input.audit_type || !input.report_no) return json(res, 400, { error: 'factory_name/audit_type/report_no required' });
      const r = await pool.query(
        `INSERT INTO petinos.factory_audits (tenant_id,company_id,factory_name,audit_type,standard,audit_body,grade,issue_date,expiry_date,report_no,cap_status,file_path,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [who.tenantId, input.company_id || null, input.factory_name, input.audit_type, input.standard || '', input.audit_body || '', input.grade || '', input.issue_date || null, input.expiry_date || null, input.report_no, input.cap_status || 'none', input.file_path || '', input.notes || '']
      );
      return json(res, 201, r.rows[0]);
    }
    if (p === '/api/compliance/expiring' && req.method === 'GET') {
      const days = Math.min(Math.max(Number(url.searchParams.get('days') || 90), 1), 365);
      const rows = (await pool.query(
        `SELECT kind,id,ref,item_name,expiry_date,days_left,standard,owner FROM petinos.v_compliance_expiry
         WHERE tenant_id=$2 AND days_left <= $1 ORDER BY days_left NULLS LAST`, [days, actor(req).tenantId]
      )).rows;
      return json(res, 200, { days, items: rows });
    }

    if (p.match(/^\/api\/cases\/(company|quote|order)\/[^/]+$/) && req.method === 'GET') {
      const [, , , type, id] = p.split('/');
      const who = actor(req);
      const ctx = await caseContext(type, decodeURIComponent(id), who.tenantId);
      return ctx ? json(res, 200, ctx) : json(res, 404, { error: 'case not found' });
    }

    if (p.match(/^\/api\/playbook\/[^/]+\/run$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      const skill = PLAYBOOK.skills.find(x => x.id === id);
      if (!skill) return json(res, 404, { error: 'playbook not found' });
      const input = await body(req);
      return json(res, 200, await runPlaybook(skill, input.context || {}));
    }

    if (p === '/api/playbook' && req.method === 'GET') {
      return json(res, 200, {
        version: PLAYBOOK.version,
        source: PLAYBOOK.source,
        disclaimer: PLAYBOOK.disclaimer,
        categories: PLAYBOOK.categories,
        total: PLAYBOOK.skills.length,
        items: PLAYBOOK.skills.map(x => ({
          id: x.id, name: x.name, category: x.category, trigger: x.trigger, purpose: x.purpose,
          step_count: x.steps.length, red_flag_count: x.red_flags.length, outputs: x.outputs
        }))
      });
    }

    if (p.startsWith('/api/playbook/') && req.method === 'GET') {
      const id = decodeURIComponent(p.split('/')[3]);
      const item = PLAYBOOK.skills.find(x => x.id === id);
      return item ? json(res, 200, item) : json(res, 404, { error: 'playbook not found' });
    }

    if (p === '/api/enterprises' && req.method === 'GET') {
      return json(res, 200, await enterpriseCards(url));
    }

    /* ── 地址判国家 ────────────────────────────────────────────────────────
       三件事分开做，因为它们的后果完全不同：
         preview  纯计算，不碰库，随便点
         scan     读库+计算，只出建议，绝不写
         apply    写库，一次一行，必须带 id 和 code
       挂 /api/accounts/ 下面是为了继承 pipeline.read / pipeline.write 权限；
       挂 /api/geo/ 会被 GEO 营销项目那套 geo.read 接走，销售根本用不了。 */
    if (p === '/api/accounts/geo/preview' && req.method === 'GET') {
      /* 两种用法：直接给字段（导入前试算），或给 account_id（从库里取字段） */
      const id = (url.searchParams.get('account_id') || '').trim();
      let input;
      if (id) {
        const row = (await pool.query(
          `SELECT name, name_en, country, rtrim(country_code) AS country_code, province, city, address, phone
             FROM petinos.accounts WHERE id = $1 AND tenant_id = $2`, [id, actor(req).tenantId])).rows[0];
        if (!row) return json(res, 404, { error: 'account not found' });
        input = row;
      } else {
        input = {};
        for (const f of ['name', 'name_en', 'country', 'country_code', 'province', 'city', 'address', 'phone']) {
          const v = url.searchParams.get(f);
          if (v != null && v.trim()) input[f] = v.trim();
        }
      }
      if (!Object.keys(input).length) return json(res, 400, { error: '给 account_id，或者至少给一个字段（address / city / country …）' });
      const g = guessCountry(input);
      return json(res, 200, { input, ...g, text: describeGuess(g), weights: GEO_WEIGHT });
    }

    if (p === '/api/accounts/geo/scan' && req.method === 'POST') {
      const b = await body(req);
      const limit = Math.min(Math.max(Number(b.limit || 500), 1), 2000);
      /* 默认只扫「缺国家」的；include_known 打开可以复核已有的（例如查错填） */
      const onlyMissing = b.include_known !== true;
      const rows = (await pool.query(
        `SELECT id, name, name_en, country, rtrim(country_code) AS country_code, province, city, address, phone,
                kind, quality_score
           FROM petinos.accounts
          WHERE tenant_id = $1
            ${onlyMissing ? "AND (country_code IS NULL OR rtrim(country_code) = '')" : ''}
          ORDER BY quality_score DESC NULLS LAST, name
          LIMIT $2`, [actor(req).tenantId, limit])).rows;
      const items = [];
      const tally = { certain: 0, likely: 0, ambiguous: 0, unknown: 0 };
      const byCode = {};
      for (const r of rows) {
        const g = guessCountry({ name: r.name, name_en: r.name_en, country: r.country, province: r.province, city: r.city, address: r.address, phone: r.phone });
        tally[g.verdict] = (tally[g.verdict] || 0) + 1;
        if (g.code) byCode[g.code] = (byCode[g.code] || 0) + 1;
        items.push({
          id: r.id, name: r.name, country: r.country, country_code: r.country_code,
          province: r.province, city: r.city, address: r.address, phone: r.phone,
          verdict: g.verdict, code: g.code, label: g.label, score: g.score,
          reason: g.reason, text: describeGuess(g),
          /* 证据只留摘要，全量在 preview 里看；一次 500 行带全量会把响应撑到几 MB。
             引擎的证据字段就是 source/field/code/weight/match/note，没有 layer，
             别在这里凭空造一个 —— 前端拿到 undefined 会渲染成空标签。 */
          evidence: g.evidence.slice(0, 6).map(e => ({ source: e.source, field: e.field, code: e.code, weight: e.weight, match: e.match, note: e.note })),
          candidates: g.candidates,
        });
      }
      return json(res, 200, {
        scanned: items.length, limit, tally, by_code: byCode,
        /* 只回建议，不写库。要不要采纳由人决定 —— 这一步写成自动回填，
           就等于用推断值污染了真实录入的国家字段，之后再也分不清哪些是真的。 */
        written: 0,
        items,
      });
    }

    if (p === '/api/accounts/geo/apply' && req.method === 'POST') {
      const b = await body(req);
      const id = String(b.id || '').trim();
      const code = String(b.code || '').trim().toUpperCase();
      if (!id) return json(res, 400, { error: '缺 id' });
      if (!/^[A-Z]{2}$/.test(code)) return json(res, 400, { error: 'country_code 必须是两位字母（ISO 3166-1 alpha-2）' });
      /* 必须用 isIsoCountry，不能用 countryLabel 判空：
         Intl 对 DD/SU/YU 这些废止代码照样出名字，写进去就是脏数据。 */
      if (!isIsoCountry(code)) return json(res, 400, { error: `${code} 不是现行的 ISO 国家代码（可能是已废止代码，或是 EU/UN 这类地区分组）` });
      const label = countryLabel(code);
      const r = await pool.query(
        `UPDATE petinos.accounts SET country = $1, country_code = $2, updated_at = now()
          WHERE id = $3 AND tenant_id = $4
          RETURNING id, name, country, rtrim(country_code) AS country_code`, [label, code, id, actor(req).tenantId]);
      if (!r.rowCount) return json(res, 404, { error: 'account not found' });
      return json(res, 200, { ok: true, account: r.rows[0], written: 1 });
    }

    /* 开源版只有租户私有客户档案。旧的 /api/companies 地址保留为兼容别名，
       但不再查询任何外部企业目录或全局共享企业表。 */
    if (p === '/api/accounts' && req.method === 'GET') {
      return json(res, 200, await accountCards(actor(req), url));
    }
    /* 新建 / 编辑客户档案。
       在此之前 accounts 只有「列表、详情、转客户主档」三个读或转换的动作 ——
       想手工加一家客户或者改个电话号码，只能去改 Excel 再导一遍。
       这里只做最朴素的 CRUD，不动导入链路（导入走 import-service）。 */
    if (p === '/api/accounts' && req.method === 'POST') {
      return json(res, 201, await accountCreate(actor(req), await body(req)));
    }
    if (p.match(/^\/api\/accounts\/[^/]+$/) && req.method === 'PUT') {
      return json(res, 200, await accountUpdate(actor(req), decodeURIComponent(p.split('/')[3]), await body(req)));
    }
    if (p.match(/^\/api\/accounts\/[^/]+\/promote$/) && req.method === 'POST') {
      return json(res, 200, await promoteAccount(actor(req), decodeURIComponent(p.split('/')[3])));
    }
    if (p.match(/^\/api\/accounts\/[^/]+$/) && req.method === 'GET') {
      const d = await accountDetail(actor(req), decodeURIComponent(p.split('/')[3]));
      return d ? json(res, 200, d) : json(res, 404, { error: 'account not found' });
    }

    /* 市场中心 · 展会 */
    /* 从 GlobalPetIndex 拉展会（卡片/时间/名称/参展商数/报告）。手工触发，也给定时任务用。
       写操作 —— 走 intel.write（和手工建展会同权），别让只读角色把库刷了。
       失败时把真实原因吐出来：这是运维会看的接口，"同步失败"三个字帮不上忙。 */
    if (p === '/api/trade-shows/sync' && req.method === 'POST') {
      return json(res, 410, { error: 'external trade-show integrations have been removed; import a local file instead' });
    }
    if (p === '/api/trade-shows' && req.method === 'GET') {
      return json(res, 200, await tradeShowList(actor(req)));
    }
    if (p === '/api/trade-shows' && req.method === 'POST') {
      return json(res, 201, await createTradeShow(actor(req), await body(req)));
    }
    if (p.match(/^\/api\/trade-shows\/[^/]+$/) && req.method === 'GET') {
      const d = await tradeShowDetail(actor(req), decodeURIComponent(p.split('/')[3]), url);
      return d ? json(res, 200, d) : json(res, 404, { error: 'show not found' });
    }

    if (p.startsWith('/api/enterprises/') && req.method === 'GET') {
      const detail = await enterpriseDetail(decodeURIComponent(p.split('/')[3]));
      return detail ? json(res, 200, detail) : json(res, 404, { error: 'enterprise not found' });
    }

    if (p === '/api/intel/feed' && req.method === 'GET') {
      return json(res, 200, await intelFeed(url));
    }

    if (p === '/api/intel/stats' && req.method === 'GET') {
      return json(res, 200, await intelStats());
    }

    if (p.match(/^\/api\/intel\/sources\/\d+\/toggle$/) && req.method === 'POST') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      const id = Number(p.split('/')[4]);
      const input = await body(req);
      const r = await pool.query('UPDATE petinos.intel_sources SET active=$1 WHERE id=$2 RETURNING id,name,active', [Boolean(input.active), id]);
      if (!r.rowCount) return json(res, 404, { error: 'source not found' });
      return json(res, 200, r.rows[0]);
    }

    if (p === '/api/intel/collect' && req.method === 'POST') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      const input = await body(req);
      const limit = Math.min(Number(input.limit || 5), 20);
      return json(res, 200, await runIntelBatch(limit, true));
    }

    if (p === '/api/intel/sources' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const active = url.searchParams.get('active');
      const limit = Math.min(Number(url.searchParams.get('limit') || 100), 200);
      const rows = (await pool.query(
        `SELECT s.id,s.name,s.url,s.source_type,s.country,s.language,s.tier,s.active,s.fetch_interval_minutes,
                s.last_fetched_at,s.last_status,s.last_error,s.company_id,s.metadata,
                (SELECT count(*)::int FROM petinos.intel_items i WHERE i.source_id = s.id) AS items
         FROM petinos.intel_sources s
         WHERE ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR s.url ILIKE '%' || $1 || '%')
           AND ($2 = '' OR s.active::text = $2)
         ORDER BY s.active DESC, s.tier, s.id LIMIT $3`, [q, active || '', limit]
      )).rows;
      return json(res, 200, { items: rows });
    }

    if (p === '/api/intel/sources' && req.method === 'POST') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      return json(res, 201, await intelSourceCreate(who, await body(req)));
    }

    if (p.match(/^\/api\/intel\/sources\/\d+$/) && req.method === 'PATCH') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      return json(res, 200, await intelSourceUpdate(who, Number(p.split('/')[4]), await body(req)));
    }

    if (p.match(/^\/api\/intel\/sources\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      return json(res, 200, await intelSourceDelete(who, Number(p.split('/')[4]), url.searchParams.get('force') === '1'));
    }

    /* 试抓：录入完先点一下，看这个地址到底能不能解析出条目 ——
       与其等定时器跑了才发现 403/不是 RSS，不如当场给结论。 */
    if (p.match(/^\/api\/intel\/sources\/\d+\/collect$/) && req.method === 'POST') {
      const who = actor(req);
      if (who.role !== 'admin') throw Object.assign(new Error('forbidden: admin required'), { status: 403 });
      const id = Number(p.split('/')[4]);
      const src = (await pool.query(
        `SELECT id,name,url,source_type,company_id,country,language,tier
           FROM petinos.intel_sources WHERE id = $1`, [id])).rows[0];
      if (!src) return json(res, 404, { error: 'source not found' });
      const r = await collectSource(pool, src, []);
      const fresh = (await pool.query(
        `SELECT id,name,url,source_type,country,language,tier,active,fetch_interval_minutes,
                last_fetched_at,last_status,last_error FROM petinos.intel_sources WHERE id = $1`, [id])).rows[0];
      return json(res, 200, { ...r, source: fresh });
    }

    if (p === '/api/companies' && req.method === 'GET') {
      const local = await accountCards(actor(req), url);
      return json(res, 200, { ...local, count: local.items.length, source: 'local_accounts' });
    }

    if (p === '/api/gpi/status' && req.method === 'GET') {
      return json(res, 410, { error: 'external company-directory integrations have been removed; use local accounts' });
    }

    if (p === '/api/geo/projects' && req.method === 'GET') {
      return json(res, 200, { items: await geoProjectList(actor(req).tenantId) });
    }
    if (p === '/api/geo/projects' && req.method === 'POST') {
      return json(res, 201, await geoProjectCreate(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/geo\/projects\/\d+$/) && req.method === 'GET') {
      const d = await geoProjectGet(Number(p.split('/')[4]), actor(req).tenantId);
      return d ? json(res, 200, d) : json(res, 404, { error: 'project not found' });
    }
    if (p.match(/^\/api\/geo\/projects\/\d+$/) && req.method === 'PUT') {
      const r = await geoProjectUpdate(Number(p.split('/')[4]), await body(req), actor(req).tenantId);
      return r ? json(res, 200, r) : json(res, 404, { error: 'project not found' });
    }
    if (p.match(/^\/api\/geo\/projects\/\d+\/run$/) && req.method === 'POST') {
      const input = await body(req);
      return json(res, 200, await geoRunProject(Number(p.split('/')[4]), actor(req), input.providers || []));
    }
    if (p.match(/^\/api\/geo\/projects\/\d+\/runs$/) && req.method === 'GET') {
      const who = actor(req);
      const id = Number(p.split('/')[4]);
      const rows = (await pool.query('SELECT * FROM petinos.geo_runs WHERE project_id=$1 AND tenant_id=$2 ORDER BY id DESC LIMIT 100', [id, who.tenantId])).rows;
      return json(res, 200, { items: rows });
    }
    if (p === '/api/geo/providers' && req.method === 'GET') {
      const rows = (await pool.query('SELECT id,provider,model,base_url,enabled,encrypted_key FROM petinos.geo_provider_keys WHERE tenant_id=$1 ORDER BY provider', [actor(req).tenantId])).rows.map(x => ({ ...x, configured: Boolean(x.encrypted_key), encrypted_key: undefined }));
      return json(res, 200, { items: rows });
    }
    if (p.match(/^\/api\/geo\/providers\/[a-z]+$/) && req.method === 'PUT') {
      const provider = p.split('/')[4];
      return json(res, 200, await geoProviderSave(provider, await body(req), actor(req)));
    }
    if (p.match(/^\/api\/geo\/providers\/[a-z]+\/test$/) && req.method === 'POST') {
      const provider = p.split('/')[4];
      if (!GEO_PROVIDERS[provider]) return json(res, 400, { error: 'unsupported provider' });
      const input = await body(req);
      const existing = (await pool.query('SELECT * FROM petinos.geo_provider_keys WHERE tenant_id=$1 AND provider=$2', [actor(req).tenantId, provider])).rows[0];
      const cfg = { provider, model: input.model || existing?.model || GEO_PROVIDERS[provider].model, base_url: input.baseUrl || existing?.base_url || '', encrypted_key: input.apiKey ? encryptGeoKey(input.apiKey) : existing?.encrypted_key || '' };
      try { const out = await geoProviderCall(cfg, 'Reply with exactly: OK'); return json(res, 200, { ok: true, text: out.text.slice(0, 80), model: out.model }); }
      catch (e) { return json(res, 400, { error: e.message.slice(0, 300) }); }
    }

    /* ══ GEO 可见度引擎：GetCito 提示词库（官网 /api/gc/* 迁入）═════════════
       官网这套是「技能库」= 按 cadence 定时跑到 AI 的标准行业问题库，
       每条问题跑完抽引用/提及、算 7 维可见度分。与上面 /api/geo/projects
       （AI 回答引用检测）是两套独立子系统，表用 gcx_ 前缀互不干扰。 */
    if (p === '/api/gc/prompts' && req.method === 'GET') {
      const tid = actor(req).tenantId;
      const rows = (await pool.query('SELECT * FROM petinos.gcx_prompts WHERE tenant_id=$1 ORDER BY created_at DESC', [tid])).rows;
      const out = [];
      for (const pr of rows) {
        const last = (await pool.query('SELECT status,created_at FROM petinos.gcx_ai_runs WHERE tenant_id=$1 AND prompt_id=$2 ORDER BY created_at DESC LIMIT 1', [tid, pr.id])).rows[0];
        const runs = (await pool.query('SELECT count(*)::int AS n FROM petinos.gcx_ai_runs WHERE tenant_id=$1 AND prompt_id=$2', [tid, pr.id])).rows[0].n;
        out.push({
          id: pr.id, slug: pr.slug, text: pr.text, surface: pr.surface,
          cadence: pr.cadence, enabled: pr.enabled, target_brand: pr.target_brand,
          group_id: pr.group_id, last_run_at: pr.last_run_at,
          last_status: last?.status ?? null, runs,
        });
      }
      return json(res, 200, out);
    }
    if (p === '/api/gc/prompts' && req.method === 'POST') {
      const input = await body(req);
      if (!input.text) return json(res, 400, { error: 'text required' });
      const tid = actor(req).tenantId;
      let slug = gcSlug(input.slug || input.text);
      const base = slug;
      let n = 1;
      while ((await pool.query('SELECT 1 FROM petinos.gcx_prompts WHERE tenant_id=$1 AND slug=$2', [tid, slug])).rowCount) { slug = `${base}-${n++}`; }
      let groupId = null;
      if (input.group) {
        const g = (await pool.query('SELECT id FROM petinos.gcx_prompt_groups WHERE tenant_id=$1 AND name=$2', [tid, input.group])).rows[0];
        if (g) groupId = g.id;
        else groupId = (await pool.query('INSERT INTO petinos.gcx_prompt_groups (tenant_id,name) VALUES ($1,$2) RETURNING id', [tid, input.group])).rows[0].id;
      }
      const r = (await pool.query(
        `INSERT INTO petinos.gcx_prompts (tenant_id,slug,text,group_id,surface,cadence,enabled,target_brand,last_run_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) RETURNING id,slug`,
        [tid, slug, input.text, groupId, input.surface || 'deepseek', input.cadence || 'daily', input.enabled !== false, input.target_brand || ''])).rows[0];
      return json(res, 201, r);
    }
    if (p === '/api/gc/prompt-groups' && req.method === 'GET') {
      const rows = (await pool.query('SELECT * FROM petinos.gcx_prompt_groups WHERE tenant_id=$1 ORDER BY name', [actor(req).tenantId])).rows;
      return json(res, 200, { items: rows });
    }
    if (p.match(/^\/api\/gc\/prompts\/\d+$/) && req.method === 'PUT') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const input = await body(req);
      const r = (await pool.query(
        `UPDATE petinos.gcx_prompts SET
           text=COALESCE($3,text), surface=COALESCE($4,surface), cadence=COALESCE($5,cadence),
           enabled=COALESCE($6,enabled), target_brand=COALESCE($7,target_brand), group_id=COALESCE($8,group_id)
         WHERE id=$1 AND tenant_id=$2 RETURNING *`,
        [id, tid, input.text ?? null, input.surface ?? null, input.cadence ?? null, input.enabled ?? null, input.target_brand ?? null, input.group_id ?? null])).rows[0];
      return r ? json(res, 200, r) : json(res, 404, { error: 'prompt not found' });
    }
    if (p.match(/^\/api\/gc\/prompts\/\d+$/) && req.method === 'DELETE') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const r = (await pool.query('DELETE FROM petinos.gcx_prompts WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, tid]));
      return r.rowCount ? json(res, 200, { ok: true }) : json(res, 404, { error: 'prompt not found' });
    }
    if (p.match(/^\/api\/gc\/prompts\/\d+\/run$/) && req.method === 'POST') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      try { return json(res, 200, await gcRunPrompt(id, tid)); }
      catch (e) { return json(res, e.status || 500, { error: e.message }); }
    }
    if (p.match(/^\/api\/gc\/prompts\/\d+\/runs$/) && req.method === 'GET') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const runs = (await pool.query('SELECT * FROM petinos.gcx_ai_runs WHERE tenant_id=$1 AND prompt_id=$2 ORDER BY created_at DESC LIMIT 20', [tid, id])).rows;
      const out = [];
      for (const r of runs) {
        const cites = (await pool.query('SELECT domain,url,title FROM petinos.gcx_answer_citations WHERE tenant_id=$1 AND run_id=$2', [tid, r.id])).rows;
        const mens = (await pool.query('SELECT entity_name AS entity,is_competitor,position FROM petinos.gcx_answer_mentions WHERE tenant_id=$1 AND run_id=$2', [tid, r.id])).rows;
        const score = (await pool.query('SELECT overall,mention,position,citation,authority,recommendation,entity_accuracy,competitive_share FROM petinos.gcx_visibility_scores WHERE tenant_id=$1 AND run_id=$2', [tid, r.id])).rows[0];
        out.push({
          run_id: r.id, surface: r.surface, status: r.status, created_at: r.created_at,
          citations: cites, mentions: mens, score: score || null,
        });
      }
      return json(res, 200, out);
    }
    if (p.match(/^\/api\/gc\/visibility\/\d+$/) && req.method === 'GET') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const scores = (await pool.query(
        `SELECT surface,overall,mention,position,citation,authority,recommendation,entity_accuracy,competitive_share,created_at AS at
         FROM petinos.gcx_visibility_scores WHERE tenant_id=$1 AND prompt_id=$2 ORDER BY created_at DESC LIMIT 10`, [tid, id])).rows;
      return json(res, 200, scores);
    }
    if (p === '/api/gc/competitors' && req.method === 'GET') {
      const rows = (await pool.query('SELECT id,name,notes FROM petinos.gcx_competitors WHERE tenant_id=$1 ORDER BY name', [actor(req).tenantId])).rows;
      return json(res, 200, { items: rows });
    }
    if (p === '/api/gc/competitors' && req.method === 'POST') {
      const input = await body(req);
      if (!input.name) return json(res, 400, { error: 'name required' });
      const tid = actor(req).tenantId;
      let c = (await pool.query('SELECT id,name FROM petinos.gcx_competitors WHERE tenant_id=$1 AND name=$2', [tid, input.name])).rows[0];
      if (!c) c = (await pool.query('INSERT INTO petinos.gcx_competitors (tenant_id,name,notes) VALUES ($1,$2,$3) RETURNING id,name', [tid, input.name, input.notes || ''])).rows[0];
      return json(res, 200, c);
    }
    if (p.match(/^\/api\/gc\/competitors\/\d+$/) && req.method === 'DELETE') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const r = (await pool.query('DELETE FROM petinos.gcx_competitors WHERE id=$1 AND tenant_id=$2 RETURNING id', [id, tid]));
      return r.rowCount ? json(res, 200, { ok: true }) : json(res, 404, { error: 'competitor not found' });
    }
    if (p.match(/^\/api\/gc\/reports\/prompt\/\d+$/) && req.method === 'GET') {
      const id = Number(p.split('/')[5]);
      const tid = actor(req).tenantId;
      const runs = (await pool.query('SELECT id FROM petinos.gcx_ai_runs WHERE tenant_id=$1 AND prompt_id=$2', [tid, id])).rows;
      const domFreq = {}; const compFreq = {}; let totalCites = 0;
      for (const r of runs) {
        const cites = (await pool.query('SELECT domain FROM petinos.gcx_answer_citations WHERE tenant_id=$1 AND run_id=$2', [tid, r.id])).rows;
        for (const c of cites) { if (c.domain) { domFreq[c.domain] = (domFreq[c.domain] || 0) + 1; totalCites++; } }
        const mens = (await pool.query('SELECT entity_name FROM petinos.gcx_answer_mentions WHERE tenant_id=$1 AND run_id=$2 AND is_competitor=true', [tid, r.id])).rows;
        for (const m of mens) { compFreq[m.entity_name] = (compFreq[m.entity_name] || 0) + 1; }
      }
      return json(res, 200, {
        runs: runs.length, total_citations: totalCites,
        top_citation_domains: Object.entries(domFreq).sort((a, b) => b[1] - a[1]).slice(0, 10),
        competitor_mentions: Object.entries(compFreq).sort((a, b) => b[1] - a[1]),
      });
    }
    if (p === '/api/gc/citations' && req.method === 'GET') {
      const tid = actor(req).tenantId;
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 200, 1), 1000);
      const rows = (await pool.query(
        `SELECT c.id,c.domain,c.url,c.title,c.position,r.surface,r.prompt_id,r.finished_at AS created_at
         FROM petinos.gcx_answer_citations c
         JOIN petinos.gcx_ai_runs r ON r.id=c.run_id AND r.tenant_id=c.tenant_id
         WHERE c.tenant_id=$1 ORDER BY c.id DESC LIMIT $2`, [tid, limit])).rows;
      return json(res, 200, rows);
    }
    if (p === '/api/gc/status' && req.method === 'GET') {
      const tid = actor(req).tenantId;
      const q = async (sql) => (await pool.query(sql, [tid])).rows[0].n;
      return json(res, 200, {
        prompts: await q('SELECT count(*)::int AS n FROM petinos.gcx_prompts WHERE tenant_id=$1'),
        runs: await q('SELECT count(*)::int AS n FROM petinos.gcx_ai_runs WHERE tenant_id=$1'),
        citations: await q('SELECT count(*)::int AS n FROM petinos.gcx_answer_citations WHERE tenant_id=$1'),
        mentions: await q('SELECT count(*)::int AS n FROM petinos.gcx_answer_mentions WHERE tenant_id=$1'),
        competitors: await q('SELECT count(*)::int AS n FROM petinos.gcx_competitors WHERE tenant_id=$1'),
        companies: await q('SELECT count(*)::int AS n FROM petinos.gcx_companies WHERE tenant_id=$1'),
        checks: await q('SELECT count(*)::int AS n FROM petinos.gcx_visibility_checks WHERE tenant_id=$1'),
      });
    }

    /* ══ GEO 能力提升（官网 geo_discovery.py / geo_content.py 迁入）═════════
       挂 /api/gc/ 前缀（不碰 PetInOS 已有 /api/geo 引用检测），语义与官网
       /api/geo/discovery|content 一致：AI 挖掘跟踪问题 + GEO 内容模板/改写。 */
    if (p === '/api/gc/discover' && req.method === 'POST') {
      const input = await body(req);
      const userPrompt = buildDiscoveryPrompt(input);
      try {
        const raw = await llmChat([{ role: 'user', content: DISCOVERY_SYSTEM + '\n\n' + userPrompt }], { temperature: 0.4, maxTokens: 2000 });
        const data = extractJson(raw.text);
        data.status = 'ok';
        data.questions = data.questions || [];
        data.keywords = data.keywords || [];
        data.clusters = data.clusters || [];
        return json(res, 200, data);
      } catch (e) {
        return json(res, 200, { status: 'error', detail: e.message, questions: [], keywords: [], clusters: [] });
      }
    }
    if (p === '/api/gc/discover/track' && req.method === 'POST') {
      const input = await body(req);
      const tid = actor(req).tenantId;
      const added = [];
      for (const t of (input.prompts || [])) {
        const text = String(t || '').trim();
        if (!text) continue;
        let slug = gcSlug(text) || 'geo';
        const base = slug; let n = 1;
        while ((await pool.query('SELECT 1 FROM petinos.gcx_prompts WHERE tenant_id=$1 AND slug=$2', [tid, slug])).rowCount) { slug = `${base}-${n++}`; }
        let groupId = null;
        if (input.group) {
          const g = (await pool.query('SELECT id FROM petinos.gcx_prompt_groups WHERE tenant_id=$1 AND name=$2', [tid, input.group])).rows[0];
          groupId = g ? g.id : (await pool.query('INSERT INTO petinos.gcx_prompt_groups (tenant_id,name) VALUES ($1,$2) RETURNING id', [tid, input.group])).rows[0].id;
        }
        const r = (await pool.query(
          `INSERT INTO petinos.gcx_prompts (tenant_id,slug,text,group_id,surface,cadence,enabled,target_brand,last_run_at)
           VALUES ($1,$2,$3,$4,$5,$6,true,$7,now()) RETURNING id,slug,text`,
          [tid, slug, text, groupId, input.surface || 'deepseek', input.cadence || 'weekly', input.target_brand || ''])).rows[0];
        added.push(r);
      }
      return json(res, 200, { status: 'ok', added, count: added.length });
    }
    if (p === '/api/gc/templates' && req.method === 'GET') {
      return json(res, 200, { status: 'ok', templates: GC_TEMPLATES });
    }
    if (p === '/api/gc/content/generate' && req.method === 'POST') {
      const input = await body(req);
      const tpl = gcGetTemplate(input.template_id || 'faq');
      if (!tpl) return json(res, 400, { error: `unknown template '${input.template_id}'` });
      const prompt = buildGeneratePrompt({ template: tpl, business: input.business, notes: input.notes, country: input.country, locale: input.locale, tone: input.tone });
      try {
        const raw = await llmChat([{ role: 'user', content: prompt }], { temperature: 0.3, maxTokens: 1800 });
        return json(res, 200, { status: 'ok', template_id: tpl.id, content: gcStripFences(raw.text) });
      } catch (e) {
        return json(res, 200, { status: 'error', detail: e.message, content: '' });
      }
    }
    if (p === '/api/gc/content/rewrite' && req.method === 'POST') {
      const input = await body(req);
      if (!input.content || !String(input.content).trim()) return json(res, 400, { error: 'content is empty' });
      const prompt = buildRewritePrompt({ content: input.content, business: input.business, goal: input.goal });
      try {
        const raw = await llmChat([{ role: 'user', content: prompt }], { temperature: 0.3, maxTokens: 1800 });
        return json(res, 200, { status: 'ok', content: gcStripFences(raw.text) });
      } catch (e) {
        return json(res, 200, { status: 'error', detail: e.message, content: '' });
      }
    }

    /* ══ GEO 可见度检查引擎（官网 /api/visibility/check 迁入）══════════════ */
    if (p === '/api/visibility/check' && req.method === 'POST') {
      const input = await body(req);
      if (!input.company) return json(res, 400, { error: 'company required' });
      const tid = actor(req).tenantId;
      const industry = input.industry || 'pet';
      const cacheKey = gcCheckKey(input.company, industry);
      const cached = GC_CHECK_CACHE.get(cacheKey);
      if (cached && Date.now() - cached[0] < GC_CHECK_CACHE_TTL) return json(res, 200, cached[1]);

      let company = (await pool.query('SELECT * FROM petinos.gcx_companies WHERE tenant_id=$1 AND name=$2', [tid, input.company])).rows[0];
      if (!company) company = (await pool.query('INSERT INTO petinos.gcx_companies (tenant_id,name,industry) VALUES ($1,$2,$3) RETURNING *', [tid, input.company, industry])).rows[0];

      const perPlatform = {};
      let totalMentions = 0;
      const providers = (await pool.query('SELECT * FROM petinos.geo_provider_keys WHERE tenant_id=$1 AND enabled=true', [tid])).rows;
      const prompts = gcBuildPrompts(input.company, industry);
      for (const prov of providers) {
        let scoreSum = 0, men = 0, cit = 0, suc = 0;
        for (const [, prompt] of prompts) {
          try {
            const out = await geoProviderCall({ provider: prov.provider, model: prov.model, base_url: prov.base_url, encrypted_key: prov.encrypted_key }, prompt);
            const parsed = gcParseResponse(out.text, input.company);
            const pscore = Math.round(parsed.confidence * 1000) / 10;
            await pool.query(
              `INSERT INTO petinos.gcx_visibility_checks (tenant_id,company_id,provider,prompt,raw_response,mentioned,citations,platform_score)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
              [tid, company.id, prov.provider, prompt, out.text.slice(0, 4000), parsed.mentioned, parsed.citations, pscore]);
            scoreSum += pscore; if (parsed.mentioned) men++; cit += parsed.citations; suc++;
          } catch (e) {
            console.error('[gc] visibility probe failed', prov.provider, e.message);
          }
        }
        perPlatform[prov.provider] = { score: suc ? Math.round(scoreSum / suc * 10) / 10 : 0, mentioned: men > 0, citations: cit, available: suc > 0 };
        if (men > 0) totalMentions += men;
      }
      const scored = Object.values(perPlatform).filter(v => v.available).map(v => v.score);
      const overall = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length * 10) / 10 : 0;
      await pool.query(
        `INSERT INTO petinos.gcx_geo_score_snapshots (tenant_id,company_id,overall_score,providers_count,mentions_count)
         VALUES ($1,$2,$3,$4,$5)`,
        [tid, company.id, overall, Object.keys(perPlatform).length, totalMentions]);

      const result = { company: input.company, industry, overall_score: overall, providers: perPlatform, providers_count: Object.keys(perPlatform).length, mentions_count: totalMentions, checked_at: new Date().toISOString() };
      GC_CHECK_CACHE.set(cacheKey, [Date.now(), result]);
      return json(res, 200, result);
    }
    /* 注意：可见度检查引擎的 companies/dashboard 不走 /api/companies ——
       PetInOS 已有 /api/companies 是 GPI 企业名录（gpi_index），语义不同。
       这里统一挂在 /api/visibility/ 下，与 /api/visibility/check 一致。 */
    if (p === '/api/visibility/companies' && req.method === 'GET') {
      const tid = actor(req).tenantId;
      const rows = (await pool.query('SELECT * FROM petinos.gcx_companies WHERE tenant_id=$1 ORDER BY created_at DESC', [tid])).rows;
      const out = [];
      for (const c of rows) {
        const latest = (await pool.query('SELECT overall_score,created_at FROM petinos.gcx_geo_score_snapshots WHERE tenant_id=$1 AND company_id=$2 ORDER BY created_at DESC LIMIT 1', [tid, c.id])).rows[0];
        out.push({ id: c.id, name: c.name, industry: c.industry, overall_score: latest?.overall_score ?? null, checked_at: latest?.created_at ?? null });
      }
      return json(res, 200, out);
    }
    if (p.match(/^\/api\/visibility\/companies\/\d+$/) && req.method === 'GET') {
      const id = Number(p.split('/')[4]);
      const tid = actor(req).tenantId;
      const c = (await pool.query('SELECT * FROM petinos.gcx_companies WHERE tenant_id=$1 AND id=$2', [tid, id])).rows[0];
      if (!c) return json(res, 404, { error: 'company not found' });
      const snaps = (await pool.query('SELECT overall_score AS score,created_at AS date FROM petinos.gcx_geo_score_snapshots WHERE tenant_id=$1 AND company_id=$2 ORDER BY created_at ASC', [tid, id])).rows;
      const checks = (await pool.query('SELECT provider,platform_score AS score,mentioned,citations FROM petinos.gcx_visibility_checks WHERE tenant_id=$1 AND company_id=$2 ORDER BY created_at DESC', [tid, id])).rows;
      return json(res, 200, { company: c.name, industry: c.industry, history: snaps, platforms: checks });
    }
    if (p === '/api/visibility/dashboard' && req.method === 'GET') {
      const tid = actor(req).tenantId;
      const totalCompanies = (await pool.query('SELECT count(*)::int AS n FROM petinos.gcx_companies WHERE tenant_id=$1', [tid])).rows[0].n;
      const totalChecks = (await pool.query('SELECT count(*)::int AS n FROM petinos.gcx_visibility_checks WHERE tenant_id=$1', [tid])).rows[0].n;
      const latest = (await pool.query('SELECT overall_score FROM petinos.gcx_geo_score_snapshots WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 200', [tid])).rows;
      const avg = latest.length ? Math.round(latest.reduce((a, b) => a + Number(b.overall_score), 0) / latest.length * 10) / 10 : 0;
      return json(res, 200, { total_companies: totalCompanies, total_checks: totalChecks, avg_geo_score: avg, providers_monitored: 0 });
    }

    if (p === '/api/products' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await productList(
        (url.searchParams.get('q') || '').trim(),
        url.searchParams.get('type') || '',
        who.tenantId,
        (url.searchParams.get('category') || '').trim(),
        url.searchParams.get('limit') || 2000,
        url.searchParams.get('offset') || 0
      ));
    }
    /* 放在 /api/products 之后、/api/products/:id 之前：stats 是纯数字，不吃 id 的匹配。 */
    if (p === '/api/products/stats' && req.method === 'GET') {
      return json(res, 200, await productStats(actor(req).tenantId));
    }
    if (p === '/api/products' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 201, await productCreate(await body(req), who));
    }

    /* ── 店铺商品授权导入 ────────────────────────────────────────────────
       用户诉求：不用一件件手录，直接把「我自己的店（example.com）」上的
       商品拉进商品中台。
       两条路都走"店铺自己的公开/授权接口"，不抓 HTML：
         Shopify      GET /products.json                        （公开）
                      GET /admin/api/2024-01/products.json     （带 Admin token）
         WooCommerce  GET /wp-json/wc/v3/products               （consumer key/secret）
       宁可要 token 也不解析页面 HTML —— 页面结构一改就全断，而且抓不到库存与成本。 */
    if (p === '/api/store/pull' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 200, await storePull(await body(req), who));
    }
    if (p === '/api/store/import' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 200, await storeImport(await body(req), who));
    }
    if (p === '/api/hs-categories' && req.method === 'GET') {
      return json(res, 200, await hsCategoryList(actor(req).tenantId));
    }
    if (p === '/api/hs-categories' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 200, await hsCategoryUpsert(await body(req), who));
    }

    /* ── 汇率 ────────────────────────────────────────────────────────────
       读：任何能看商品的人都能看汇率（单据要不要折算得让人知道）。
       改：只有 admin / manager —— 锁汇是财务动作，销售改不了。 */
    if (p === '/api/fx' && req.method === 'GET') {
      if (!fxState.loaded) await loadFx();
      return json(res, 200, fxSnapshot());
    }
    if (p === '/api/fx/refresh' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await refreshFx();
      return json(res, r.ok ? 200 : 502, { ...r, snapshot: fxSnapshot() });
    }
    if (p === '/api/fx/convert' && req.method === 'GET') {
      if (!fxState.loaded) await loadFx();
      const from = normCcy(url.searchParams.get('from'), 'USD');
      const to = normCcy(url.searchParams.get('to'), BASE_CCY);
      const amount = Number(url.searchParams.get('amount') || 1);
      try {
        const rate = rateOf(from, to, fxState.rates);
        return json(res, 200, {
          from, to, amount, rate, result: fxConvert(amount, from, to, fxState.rates),
          as_of: fxState.as_of, source: fxState.source, stale: isStale(fxState.as_of),
        });
      } catch (e) {
        return json(res, 409, { error: e.message, from, to });
      }
    }
    if (p === '/api/fx/manual' && req.method === 'PUT') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      const base = normCcy(input.base, BASE_CCY);
      const quote = normCcy(input.quote, 'USD');
      const rate = Number(input.rate);
      if (base === quote) return json(res, 400, { error: 'base 与 quote 不能相同' });
      if (!(rate > 0)) return json(res, 400, { error: 'rate 必须是正数' });
      if (input.rate === null || input.rate === '' || input.rate === undefined) {
        return json(res, 400, { error: 'rate 必填；要取消锁汇请用 DELETE' });
      }
      await pool.query(
        `INSERT INTO petinos.fx_manual (base_ccy, quote_ccy, rate, note, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (base_ccy, quote_ccy)
         DO UPDATE SET rate=EXCLUDED.rate, note=EXCLUDED.note, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [base, quote, rate, String(input.note || '').slice(0, 300), who.name]
      );
      await loadFx();
      return json(res, 200, { ok: true, base, quote, rate, snapshot: fxSnapshot() });
    }
    if (p === '/api/fx/manual' && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const base = normCcy(url.searchParams.get('base'), BASE_CCY);
      const quote = normCcy(url.searchParams.get('quote'), 'USD');
      await pool.query('DELETE FROM petinos.fx_manual WHERE base_ccy=$1 AND quote_ccy=$2', [base, quote]);
      await loadFx();
      return json(res, 200, { ok: true, deleted: `${base}->${quote}`, snapshot: fxSnapshot() });
    }
    if (p.match(/^\/api\/products\/\d+\/publish$/) && req.method === 'PUT') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await body(req);
      const visible = Boolean(input.visible);
      /* 翻转公开状态走 SECURITY DEFINER 的 set_product_public()：它在数据库层
         校验"归属必须等于当前租户"，供应商改不了别人的商品。应用层这里再兜一层
         归属判断没必要 —— 函数已经 return false，这里如实映射成 404。 */
      const ok = (await pool.query(
        'SELECT petinos.set_product_public($1,$2) AS ok',
        [Number(p.split('/')[3]), visible])).rows[0].ok;
      if (!ok) return json(res, 404, { error: 'product not found or not in your tenant' });
      return json(res, 200, { id: Number(p.split('/')[3]), public_visible: visible });
    }
    if (p.match(/^\/api\/products\/\d+$/) && req.method === 'PUT') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await productUpdate(Number(p.split('/')[3]), await body(req), who.tenantId);
      return r ? json(res, 200, r) : json(res, 404, { error: 'product not found' });
    }
    if (p.match(/^\/api\/products\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await pool.query('DELETE FROM petinos.products WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[3]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'product not found' });
    }
    if (p === '/api/oem-projects' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await oemList(who.tenantId) });
    }
    /* 订单流程：GET /api/flow/:quoteId —— 一条报价的 17 步进度 */
    if (p.match(/^\/api\/flow\/[^/]+$/) && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await orderFlow(decodeURIComponent(p.slice('/api/flow/'.length)), who.tenantId));
    }
    if (p === '/api/oem-projects' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager','sales'].includes(who.role)) return json(res, 403, { error: 'forbidden' });
      return json(res, 201, await oemCreate(await body(req), who));
    }
    if (p.match(/^\/api\/oem-projects\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await pool.query('DELETE FROM petinos.oem_projects WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[3]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'project not found' });
    }
    if (p === '/api/catalogs' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await catalogList(who.tenantId) });
    }
    if (p.match(/^\/api\/catalogs\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const r = await pool.query('DELETE FROM petinos.catalogs WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[3]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'catalog not found' });
    }
    if (p.match(/^\/api\/catalogs\/\d+\/items$/) && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await catalogItems(Number(p.split('/')[3]), who.tenantId) });
    }
    if (p === '/api/catalogs/parse' && req.method === 'POST') {
      const input = await body(req);
      const parsed = await parseCatalog(input.filename, input.data, input.kind);
      const mapping = parsed?.mapping || {};
      const mapped = Object.values(mapping).filter(v => Number(v) >= 0).length;
      if (!mapped || !Number(parsed?.count || 0)) {
        throw Object.assign(new Error('目录文件没有识别出有效商品列或商品行，请检查表头（至少需要商品名称，最好同时提供 SKU/价格）'), { status: 422 });
      }
      return json(res, 200, parsed);
    }
    if (p === '/api/catalogs/import' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin','manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 201, await importCatalog(await body(req), who));
    }

    /* ------------------------------------------------- 客户资源库导入 --
     *
     * 两阶段：preview 只解析 + 暂存，commit 才写 accounts。
     * 文件以 base64 放在 JSON 里（不落地到磁盘）：本地模式下整条链路都在
     * 用户机器上，落一份临时文件反而多一处要清理的数据。
     * 2MB 的通用 body() 不够（3MB 的 xlsx base64 后约 4MB），所以这条路由
     * 用 bodyLarge()，上限 24MB 原文。
     */
    if (p === '/api/import/preview' && req.method === 'POST') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const input = await bodyLarge(req);
      const b64 = String(input.data || '').replace(/^data:[^,]*,/, '');
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length) return json(res, 400, { error: '文件为空或 base64 解码失败' });
      if (buf.length > MAX_IMPORT_BYTES) {
        return json(res, 413, { error: `文件上限 ${Math.round(MAX_IMPORT_BYTES / 1048576)}MB，当前 ${(buf.length / 1048576).toFixed(1)}MB` });
      }
      const out = await previewImport({
        pool, buffer: buf,
        filename: String(input.filename || 'upload.xlsx').slice(0, 200),
        kind: ['customer', 'supplier', 'both', 'prospect'].includes(input.kind) ? input.kind : 'customer',
        tenantId: who.tenantId, userId: who.userId,
        llm: importLlm, useModel: input.useModel !== false
      });
      return json(res, 201, out);
    }
    if (p === '/api/import/batches' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await listBatches({ pool, tenantId: who.tenantId, limit: url.searchParams.get('limit') }));
    }
    if (p.match(/^\/api\/import\/batches\/[^/]+\/remap$/) && req.method === 'POST') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const batchId = decodeURIComponent(p.split('/')[4]);
      const input = await body(req);
      return json(res, 200, await remapImport({ pool, batchId, mapping: input.mapping || {}, tenantId: who.tenantId }));
    }
    if (p.match(/^\/api\/import\/batches\/[^/]+\/commit$/) && req.method === 'POST') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      const batchId = decodeURIComponent(p.split('/')[4]);
      const input = await body(req);
      return json(res, 200, await commitImport({
        pool, batchId, tenantId: who.tenantId, userId: who.userId,
        includeDuplicates: input.includeDuplicates === true
      }));
    }
    if (p.match(/^\/api\/import\/batches\/[^/]+$/) && req.method === 'DELETE') {
      const who = actor(req);
      if (!['admin', 'manager'].includes(who.role)) return json(res, 403, { error: 'forbidden: admin/manager required' });
      return json(res, 200, await discardBatch({ pool, batchId: decodeURIComponent(p.split('/')[4]), tenantId: who.tenantId }));
    }
    if (p === '/api/accounts' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await listAccounts({
        pool, tenantId: who.tenantId,
        q: (url.searchParams.get('q') || '').trim(),
        kind: (url.searchParams.get('kind') || '').trim(),
        limit: url.searchParams.get('limit'), offset: url.searchParams.get('offset')
      }));
    }

    if (p === '/api/notes' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await notesList((url.searchParams.get('q') || '').trim(), who.tenantId) });
    }
    if (p === '/api/notes' && req.method === 'POST') {
      return json(res, 201, await noteCreate(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/notes\/\d+$/) && req.method === 'GET') {
      const who = actor(req);
      const r = (await pool.query('SELECT * FROM petinos.notes WHERE id=$1 AND tenant_id=$2', [Number(p.split('/')[3]), who.tenantId])).rows[0];
      return r ? json(res, 200, r) : json(res, 404, { error: 'note not found' });
    }
    if (p.match(/^\/api\/notes\/\d+$/) && req.method === 'PUT') {
      const who = actor(req);
      const r = await noteUpdate(Number(p.split('/')[3]), await body(req), who.tenantId);
      return r ? json(res, 200, r) : json(res, 404, { error: 'note not found' });
    }
    if (p.match(/^\/api\/notes\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      const r = await pool.query('DELETE FROM petinos.notes WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[3]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'note not found' });
    }
    if (p === '/api/calendar' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await calendarList(url.searchParams.get('from'), url.searchParams.get('to'), who.tenantId) });
    }
    if (p === '/api/calendar' && req.method === 'POST') {
      return json(res, 201, await eventCreate(await body(req), actor(req)));
    }
    if (p.match(/^\/api\/calendar\/\d+$/) && req.method === 'PUT') {
      const who = actor(req);
      const r = await eventUpdate(Number(p.split('/')[3]), await body(req), who.tenantId);
      return r ? json(res, 200, r) : json(res, 404, { error: 'event not found' });
    }
    if (p.match(/^\/api\/calendar\/\d+$/) && req.method === 'DELETE') {
      const who = actor(req);
      const r = await pool.query('DELETE FROM petinos.calendar_events WHERE id=$1 AND tenant_id=$2 RETURNING id', [Number(p.split('/')[3]), who.tenantId]);
      return r.rowCount ? json(res, 200, { deleted: r.rows[0].id }) : json(res, 404, { error: 'event not found' });
    }

    if (p === '/api/orders' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, { items: await orderList(who.tenantId) });
    }
    if (p.match(/^\/api\/orders\/[^/]+$/) && req.method === 'GET') {
      const who = actor(req);
      const d = await orderDetail(decodeURIComponent(p.split('/')[3]), who.tenantId);
      return d ? json(res, 200, d) : json(res, 404, { error: 'order not found' });
    }

    /* ── 付款计划 ────────────────────────────────────────────────────────
       挂在订单下取（/api/orders/:id/payment-schedule），改单期走
       /api/payment-schedule/:id —— 期次 id 全局唯一，不必再带订单号。 */
    if (p.match(/^\/api\/orders\/[^/]+\/timeline$/) && req.method === 'GET') {
      const who = actor(req);
      const tl = await orderTimeline(who.tenantId, decodeURIComponent(p.split('/')[3]));
      return tl ? json(res, 200, tl) : json(res, 404, { error: 'order not found' });
    }
    if (p.match(/^\/api\/orders\/[^/]+\/payment-schedule$/) && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await paymentScheduleGet(who, decodeURIComponent(p.split('/')[3])));
    }
    if (p.match(/^\/api\/orders\/[^/]+\/payment-schedule$/) && req.method === 'POST') {
      const who = actor(req);
      return json(res, 201, await paymentScheduleCreate(who, decodeURIComponent(p.split('/')[3]), await body(req)));
    }
    if (p.match(/^\/api\/payment-schedule\/[^/]+$/) && (req.method === 'PUT' || req.method === 'PATCH')) {
      const who = actor(req);
      return json(res, 200, await paymentScheduleUpdate(who, decodeURIComponent(p.split('/')[3]), await body(req)));
    }
    if (p.match(/^\/api\/payment-schedule\/[^/]+$/) && req.method === 'DELETE') {
      return json(res, 200, await paymentScheduleDelete(actor(req), decodeURIComponent(p.split('/')[3])));
    }

    if (p === '/api/quotes' && req.method === 'GET') {
      const who = actor(req);
      const rows = (await pool.query(
        `SELECT q.id, q.company_id, q.status, q.incoterm, q.currency, q.version, q.total, q.cost_total, q.margin_pct,
                q.valid_until, c.name AS company_name, c.country_code
         FROM petin_core.quotes q JOIN petin_core.companies c ON c.id=q.company_id
         WHERE q.tenant_id=$1 ORDER BY q.created_at DESC`, [who.tenantId]
      )).rows;
      return json(res, 200, { items: rows });
    }

    if (p === '/api/quotes' && req.method === 'POST') {
      const input = await body(req);
      const id = await createQuote(input, actor(req));
      return json(res, 201, await quoteDetail(id, actor(req).tenantId));
    }

    if (p === '/api/approvals' && req.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const role = (url.searchParams.get('role') || '').toLowerCase();
      const rows = (await pool.query(
        `SELECT a.id, a.entity_type, a.entity_id, a.gate, a.status, a.required_role,
                a.step, a.total_steps, a.requested_by, a.approved_by, a.note,
                a.created_at, a.decided_at,
                q.total, q.margin_pct, q.incoterm, q.currency, q.status AS quote_status,
                c.name AS company_name, c.country_code
         FROM petinos.approvals a
         JOIN petin_core.quotes q ON q.id = a.entity_id
         JOIN petin_core.companies c ON c.id = q.company_id
         WHERE a.tenant_id = $3
           AND ($1 = 'all' OR a.status = $1)
           AND ($2 = '' OR a.required_role = $2)
         ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at ASC
         LIMIT 100`, [status, role, actor(req).tenantId]
      )).rows;
      return json(res, 200, { items: rows });
    }

    if (p === '/api/skills' && req.method === 'GET') {
      return json(res, 200, { items: (await pool.query('SELECT id, name, version, manifest, status, installed_by FROM petinos.skills ORDER BY installed_at')).rows });
    }

    if (p.startsWith('/api/skills/') && p.endsWith('/toggle') && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      const input = await body(req);
      const status = input.enabled ? 'enabled' : 'disabled';
      const result = await pool.query('UPDATE petinos.skills SET status=$1 WHERE id=$2 RETURNING id, status', [status, id]);
      if (!result.rowCount) return json(res, 404, { error: 'skill not found' });
      return json(res, 200, result.rows[0]);
    }

    if (p === '/api/skills/quote-pro/run' && req.method === 'POST') {
      const input = await body(req);
      if (!input.quoteId) return json(res, 400, { error: 'quoteId required' });
      return json(res, 200, await runQuoteSkill(input.quoteId, actor(req).tenantId, actor(req)));
    }

    if (p === '/api/risks' && req.method === 'GET') {
      const rows = (await pool.query(
        `SELECT id, entity_type, entity_id, code, severity, reason, status, created_at FROM petinos.risk_alerts
         WHERE tenant_id=$1 ORDER BY CASE severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, created_at DESC`, [actor(req).tenantId]
      )).rows;
      return json(res, 200, { items: rows });
    }

    if (p.match(/^\/api\/risks\/\d+\/(ack|resolve)$/) && req.method === 'POST') {
      const [, , , id, action] = p.split('/');
      const next = action === 'resolve' ? 'resolved' : 'acknowledged';
      const result = await pool.query(
        `UPDATE petinos.risk_alerts SET status=$1, resolved_at=CASE WHEN $1='resolved' THEN now() ELSE resolved_at END WHERE id=$2 AND tenant_id=$3 RETURNING *`,
        [next, id, actor(req).tenantId]
      );
      if (!result.rowCount) return json(res, 404, { error: 'risk not found' });
      return json(res, 200, result.rows[0]);
    }

    if (p === '/api/agent-runs' && req.method === 'GET') {
      // Scoped to the caller's tenant. This query used to have no WHERE clause
      // at all, so any signed-in user could read every tenant's skill runs —
      // including the margin figures and customer context inside `output`.
      // RLS would also stop it once 047 enables the policy, but depending on
      // RLS alone makes this query silently wrong over an owner connection,
      // which is exactly how it gets debugged.
      const who = actor(req);
      const rows = (await pool.query(
        `SELECT id, skill_id, context, model, cost_cents, output, status, created_at, user_id, department_id
         FROM petinos.agent_runs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [who.tenantId]
      )).rows;
      return json(res, 200, { items: rows });
    }

    if (p === '/api/today' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await todayFeed(who.tenantId, who));
    }

    /* 商机看板。GET 一次性返回五列 + 汇总 + 筛选器，前端不再逐列请求：
       五次往返换来的"更实时"是假的，反而会让拖拽时列间数据不同步。 */
    if (p === '/api/pipeline' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await pipelineList(who, Object.fromEntries(url.searchParams)));
    }
    if (p === '/api/pipeline' && req.method === 'POST') {
      const who = actor(req);
      const input = await body(req);
      const r = await pipelineCreate(who, input);
      if (r.duplicate) return json(res, 409, { error: `「${String(input.account_name || '').trim()}」已有进行中的商机（${r.existing.id}），先推那一条；确实要新建就在请求里加 force:true`, duplicate: true, existing: r.existing });
      return json(res, 201, r);
    }
    if (p.startsWith('/api/pipeline/') && req.method === 'GET') {
      const id = decodeURIComponent(p.slice('/api/pipeline/'.length));
      return json(res, 200, await pipelineDetail(actor(req), id));
    }
    if (p.startsWith('/api/pipeline/') && req.method === 'PATCH') {
      const id = decodeURIComponent(p.slice('/api/pipeline/'.length));
      return json(res, 200, await pipelineUpdate(actor(req), id, await body(req)));
    }
    if (p.startsWith('/api/pipeline/') && p.endsWith('/move') && req.method === 'POST') {
      const id = decodeURIComponent(p.slice('/api/pipeline/'.length, -'/move'.length));
      return json(res, 200, await pipelineMove(actor(req), id, await body(req)));
    }

    /* 船务。calc 是纯函数式端点：给定箱规就返回箱数/体积/利用率/需要几个柜，
       不写库——用户在"新建船务"里改数量时应该立刻看到柜型够不够。 */
    if (p === '/api/shipments' && req.method === 'GET') {
      return json(res, 200, await shipmentsList(actor(req), Object.fromEntries(url.searchParams)));
    }
    if (p === '/api/shipments/calc' && req.method === 'POST') {
      return json(res, 200, shipCalc(await body(req)));
    }
    if (p === '/api/shipments' && req.method === 'POST') {
      return json(res, 201, await shipmentCreate(actor(req), await body(req)));
    }
    if (p.startsWith('/api/shipments/') && p.endsWith('/move') && req.method === 'POST') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length, -'/move'.length));
      return json(res, 200, await shipmentMove(actor(req), id, await body(req)));
    }
    /* 提单三个动作各自独立：放单（带两道闸）、记签收、更正/撤回。
       放单必须是单独端点而不是 PATCH 的一个字段 —— 它要跨表核对尾款。 */
    if (p.startsWith('/api/shipments/') && p.endsWith('/bl-release') && req.method === 'POST') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length, -'/bl-release'.length));
      return json(res, 200, await shipmentBlRelease(actor(req), id, await body(req)));
    }
    if (p.startsWith('/api/shipments/') && p.endsWith('/bl-receive') && req.method === 'POST') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length, -'/bl-receive'.length));
      return json(res, 200, await shipmentBlReceive(actor(req), id, await body(req)));
    }
    if (p.startsWith('/api/shipments/') && p.endsWith('/bl') && req.method === 'PATCH') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length, -'/bl'.length));
      return json(res, 200, await shipmentBlUpdate(actor(req), id, await body(req)));
    }
    if (p.startsWith('/api/shipments/') && req.method === 'GET') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length));
      return json(res, 200, await shipmentDetail(actor(req), id));
    }
    if (p.startsWith('/api/shipments/') && req.method === 'PATCH') {
      const id = decodeURIComponent(p.slice('/api/shipments/'.length));
      return json(res, 200, await shipmentUpdate(actor(req), id, await body(req)));
    }

    /* 报表：跨模块聚合，一次返回全部区块。分开请求会让"商机口径"和"报价口径"
       落在不同的时间点上，两份数字放在一页里就会互相矛盾。 */
    if (p === '/api/reports' && req.method === 'GET') {
      return json(res, 200, await reportsOverview(actor(req), url.searchParams.get('range') || 30));
    }
    /* 欠款明细单独拉：报表首页只要汇总，逐单表格可能上千行。
       ?all=1 连已收清的也返回（对账时要看全量）。 */
    if (p === '/api/reports/ar' && req.method === 'GET') {
      return json(res, 200, await arDetail(actor(req), { onlyOutstanding: url.searchParams.get('all') !== '1' }));
    }
    if (p === '/api/receipts' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await listReceipts(who, {
          orderId: url.searchParams.get('order_id'),
          limit: url.searchParams.get('limit')
        })
      });
    }
    if (p === '/api/receipts' && req.method === 'POST') {
      return json(res, 201, await createReceipt(actor(req), await body(req)));
    }

    /* ── 样品台账 ────────────────────────────────────────────────────────
       样品是「一次寄送行为」，不是文件：谁寄的、寄到哪、快递单号、客户看完
       说什么。所以它有独立表（058_samples.sql）而不是塞进 quote_documents
       的 jsonb 里。状态四档：preparing / sent / feedback / closed。 */
    if (p === '/api/samples' && req.method === 'GET') {
      const who = actor(req);
      const rows = (await pool.query(
        `SELECT s.*, c.name AS company_name,
                COALESCE(r.paid, 0) AS paid_amount, COALESCE(r.paid_count, 0)::int AS paid_count,
                (SELECT count(*)::int FROM petinos.test_reports tr
                  WHERE tr.tenant_id = s.tenant_id AND tr.sample_id = s.id) AS report_count
           FROM petinos.samples s
           LEFT JOIN petin_core.companies c ON c.id = s.company_id
           LEFT JOIN LATERAL (
                SELECT SUM(x.amount) AS paid, count(*) AS paid_count
                  FROM petinos.receipts x
                 WHERE x.tenant_id = s.tenant_id AND x.sample_id = s.id) r ON true
          WHERE s.tenant_id = $1
          ORDER BY s.created_at DESC LIMIT 200`, [who.tenantId])).rows;
      return json(res, 200, { items: rows.map(sampleShape), kinds: SAMPLE_KINDS });
    }
    if (p === '/api/samples' && req.method === 'POST') {
      const who = actor(req);
      const input = await body(req);
      if (!String(input.product || '').trim()) return json(res, 400, { error: '样品品名必填' });
      const kind = String(input.kind || 'initial');
      if (!SAMPLE_KINDS[kind]) {
        return json(res, 400, { error: `样品种类只能是 ${Object.keys(SAMPLE_KINDS).join(' / ')}（初样/产前样/生产样/船样）` });
      }
      const fee = Number(input.fee || 0);
      if (!Number.isFinite(fee) || fee < 0) return json(res, 400, { error: '样品费必须是非负数' });
      /* 从某一版改：版次由父版推出来，不让人手填 —— 手填会出现两个 v2。 */
      const parentId = String(input.parent_id || '').trim() || null;
      let version = Number(input.version) || 1;
      if (parentId) {
        const parent = (await pool.query(
          'SELECT id, version FROM petinos.samples WHERE id=$1 AND tenant_id=$2', [parentId, who.tenantId])).rows[0];
        if (!parent) return json(res, 400, { error: '上一版样品不存在' });
        version = Number(parent.version || 1) + 1;
      }
      if (!Number.isInteger(version) || version < 1) return json(res, 400, { error: '版次必须是 ≥1 的整数' });
      const id = 'smp-' + crypto.randomBytes(4).toString('hex');
      const row = (await pool.query(
        `INSERT INTO petinos.samples
           (id, tenant_id, quote_id, order_id, company_id, product, sku, qty, unit,
            status, sent_at, courier, tracking_no, notes, created_by,
            kind, version, parent_id, fee, fee_currency)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
        [id, who.tenantId, input.quote_id || null, input.order_id || null, input.company_id || null,
         String(input.product).slice(0, 200), String(input.sku || '').slice(0, 80),
         Number(input.qty) || 0, String(input.unit || 'PCS').slice(0, 16),
         ['preparing', 'sent', 'feedback', 'closed'].includes(input.status) ? input.status : 'preparing',
         input.sent_at || null, String(input.courier || '').slice(0, 80),
         String(input.tracking_no || '').slice(0, 120), String(input.notes || '').slice(0, 500),
         who.name || '', kind, version, parentId, fee,
         String(input.fee_currency || 'USD').trim().toUpperCase()])).rows[0];
      return json(res, 201, { sample: sampleShape(row) });
    }
    if (p.match(/^\/api\/samples\/[^/]+\/revise$/) && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const input = await body(req);
      const parent = (await pool.query(
        'SELECT * FROM petinos.samples WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
      if (!parent) return json(res, 404, { error: 'sample not found' });
      const id2 = 'smp-' + crypto.randomBytes(4).toString('hex');
      const row = (await pool.query(
        `INSERT INTO petinos.samples
           (id, tenant_id, quote_id, order_id, company_id, product, sku, qty, unit,
            status, notes, created_by, kind, version, parent_id, fee, fee_currency)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'preparing',$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [id2, who.tenantId, parent.quote_id, parent.order_id, parent.company_id,
         String(input.product || parent.product).slice(0, 200), parent.sku,
         Number(input.qty || parent.qty) || 0, parent.unit,
         `由 v${parent.version} 修订${input.notes ? '：' + String(input.notes).slice(0, 300) : ''}`,
         who.name || '', parent.kind, Number(parent.version || 1) + 1, parent.id,
         input.fee === undefined ? Number(parent.fee || 0) : Number(input.fee),
         parent.fee_currency])).rows[0];
      await pool.query(
        `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
         VALUES ($1,'sample',$2,'sample.revised',$3,$4)`,
        [who.tenantId, id2, JSON.stringify({ parent_id: parent.id, from_version: Number(parent.version || 1), to_version: Number(parent.version || 1) + 1 }),
          who.name || who.role]);
      return json(res, 201, { sample: sampleShape(row) });
    }
    if (p.match(/^\/api\/samples\/[^/]+\/approve$/) && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const input = await body(req);
      const today = (await pool.query('SELECT current_date::text AS d')).rows[0].d;
      const at = input.approved_at ? isoDay(input.approved_at, '客户确认日期') : today;
      if (at > today) return json(res, 400, { error: `确认日期 ${at} 晚于今天 ${today}` });
      const cur = (await pool.query(
        'SELECT id, version, approved_at, sent_at FROM petinos.samples WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
      if (!cur) return json(res, 404, { error: 'sample not found' });
      /* 没寄出去的样品不可能被客户确认 —— 这是"证据"而不是流程客套。 */
      if (!cur.sent_at) return json(res, 409, { error: '这份样品还没寄出，客户不可能确认过', code: 'sample_not_sent' });
      if (cur.sent_at && at < String(cur.sent_at).slice(0, 10)) {
        return json(res, 400, { error: `确认日期 ${at} 早于寄出日期 ${String(cur.sent_at).slice(0, 10)}` });
      }
      const row = (await pool.query(
        `UPDATE petinos.samples SET approved_at=$3,
                feedback = CASE WHEN $4 = '' THEN feedback ELSE $4 END,
                status = CASE WHEN status = 'closed' THEN status ELSE 'feedback' END
          WHERE id=$1 AND tenant_id=$2 RETURNING *`, [id, who.tenantId, at, String(input.feedback || '').slice(0, 1000)])).rows[0];
      await pool.query(
        `INSERT INTO petinos.events (tenant_id, aggregate_type, aggregate_id, type, payload, actor)
         VALUES ($1,'sample',$2,'sample.approved',$3,$4)`,
        [who.tenantId, id, JSON.stringify({ version: Number(cur.version || 1), approved_at: at }), who.name || who.role]);
      return json(res, 200, { sample: sampleShape(row) });
    }
    if (p.match(/^\/api\/samples\/[^/]+\/test-report$/) && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const input = await body(req);
      const smp = (await pool.query(
        'SELECT id, sku, product FROM petinos.samples WHERE id=$1 AND tenant_id=$2', [id, who.tenantId])).rows[0];
      if (!smp) return json(res, 404, { error: 'sample not found' });
      const reportNo = String(input.report_no || '').trim();
      if (!reportNo) return json(res, 400, { error: '报告编号必填' });
      /* test_reports.report_no 是全局唯一约束（不是按租户）。不先查一遍就直接插，
         重复编号会以 500 + 一段 pg 错误码返回，前端只会看到"服务器错误"。 */
      const dup = (await pool.query('SELECT 1 FROM petinos.test_reports WHERE report_no=$1 LIMIT 1', [reportNo])).rows[0];
      if (dup) return json(res, 409, { error: `报告编号 ${reportNo} 已经挂在别的样品/商品上了，同一个编号不能挂两次`, code: 'report_no_dup' });
      /* test_reports.product_id 是合规商品库的主键，必须能按 SKU 找到 ——
         找不到就说明这个 SKU 还没进合规库，不能凭空造一条报告。 */
      const prod = smp.sku
        ? (await pool.query(
            'SELECT id FROM petinos.compliance_products WHERE tenant_id=$1 AND sku=$2 LIMIT 1', [who.tenantId, smp.sku])).rows[0]
        : null;
      if (!prod) {
        return json(res, 400, { error: `样品 SKU「${smp.sku || '（空）'}」还没进合规商品库，报告挂不上。先在合规里建这个 SKU，或给样品补一个已存在的 SKU` });
      }
      const row = (await pool.query(
        `INSERT INTO petinos.test_reports
           (tenant_id, product_id, report_no, lab, standard, issue_date, expiry_date,
            models_covered, colors_covered, result, file_path, notes, sample_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [who.tenantId, prod.id, reportNo.slice(0, 60), String(input.lab || '').slice(0, 80),
         String(input.standard || '').slice(0, 120), input.issue_date || null, input.expiry_date || null,
         String(input.models_covered || '').slice(0, 200), String(input.colors_covered || '').slice(0, 200),
         ['pass', 'fail', 'pending'].includes(input.result) ? input.result : 'pass',
         String(input.file_path || '').slice(0, 400), String(input.notes || '').slice(0, 500), id])).rows[0];
      return json(res, 201, { report: row });
    }
    /* 样品单打印。金额与报告号一律回库取，不采信前端传值 —— 这张纸是给客户的凭据，
       上面的"已收"必须与 receipts 一致，否则等于我们自己出一张对不上账的单子。 */
    if (p.match(/^\/api\/samples\/[^/]+\/pdf$/) && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const smp = (await pool.query(
        `SELECT s.*, c.name AS company_name, c.city, c.country,
                s.approved_at::text AS approved_at_t, s.sent_at::text AS sent_at_t
           FROM petinos.samples s
           LEFT JOIN petin_core.companies c ON c.id = s.company_id
          WHERE s.id = $1 AND s.tenant_id = $2`, [id, who.tenantId])).rows[0];
      if (!smp) return json(res, 404, { error: 'sample not found' });
      const paid = Number((await pool.query(
        'SELECT COALESCE(SUM(amount),0) AS paid FROM petinos.receipts WHERE tenant_id=$1 AND sample_id=$2',
        [who.tenantId, id])).rows[0].paid || 0);
      const reps = (await pool.query(
        'SELECT report_no FROM petinos.test_reports WHERE tenant_id=$1 AND sample_id=$2 ORDER BY created_at',
        [who.tenantId, id])).rows.map(r => r.report_no).filter(Boolean);
      const quoteNo = smp.quote_id ? String(smp.quote_id) : '';
      /* 单号按"建样日期 + id 后 4 位"算出来，而不是像 PI 那样向 doc_no_seq 取号：
         样品单会被重复打印（寄一次、客户要一份、归档一份），取号式每打一次就换一个号，
         同一个样品会出现三个 No.。算出来的号重打永远一样。 */
      const mkDay = localDay(new Date(smp.created_at)).replace(/-/g, '');
      const data = {
        sample_no: `SMP-${mkDay}-${String(smp.id).slice(-4).toUpperCase()}`,
        date: localDay(new Date()),
        quote_no: quoteNo,
        buyer: smp.company_name || '',
        buyer_address: [smp.city, smp.country].filter(Boolean).join(', '),
        kind: smp.kind, version: smp.version,
        approved_at: smp.approved_at_t || '', sent_at: smp.sent_at_t || '',
        courier: smp.courier || '', tracking_no: smp.tracking_no || '',
        sample_fee: Number(smp.fee || 0), fee_currency: String(smp.fee_currency || 'USD').trim(),
        fee_paid_amount: paid, notes: smp.notes || '',
        report_nos: reps.join(', '),
        lines: [{ description: smp.product, sku: smp.sku, qty: smp.qty, unit: smp.unit }],
      };
      return json(res, 200, await exportDocPdf('sample', data, await tenantLetterhead(who.tenantId)));
    }
    if (p.match(/^\/api\/samples\/[^/]+$/) && req.method === 'GET') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const smp = (await pool.query(
        `SELECT s.*, c.name AS company_name,
                COALESCE(r.paid, 0) AS paid_amount, COALESCE(r.paid_count, 0)::int AS paid_count,
                (SELECT count(*)::int FROM petinos.test_reports tr
                  WHERE tr.tenant_id = s.tenant_id AND tr.sample_id = s.id) AS report_count
           FROM petinos.samples s
           LEFT JOIN petin_core.companies c ON c.id = s.company_id
           LEFT JOIN LATERAL (
                SELECT SUM(x.amount) AS paid, count(*) AS paid_count
                  FROM petinos.receipts x
                 WHERE x.tenant_id = s.tenant_id AND x.sample_id = s.id) r ON true
          WHERE s.id = $1 AND s.tenant_id = $2`, [id, who.tenantId])).rows[0];
      if (!smp) return json(res, 404, { error: 'sample not found' });
      return json(res, 200, {
        sample: sampleShape(smp),
        chain: await sampleChain(who.tenantId, id),
        receipts: (await pool.query(
          `SELECT id, amount, currency, method, received_at, reference FROM petinos.receipts
            WHERE tenant_id=$1 AND sample_id=$2 ORDER BY received_at`, [who.tenantId, id])).rows,
        reports: (await pool.query(
          `SELECT id, report_no, lab, standard, issue_date, expiry_date, result
             FROM petinos.test_reports WHERE tenant_id=$1 AND sample_id=$2 ORDER BY created_at DESC`,
          [who.tenantId, id])).rows,
      });
    }
    if (p.match(/^\/api\/samples\/[^/]+$/) && req.method === 'PATCH') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const input = await body(req);
      const sets = [], vals = [];
      const put = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      if (input.status !== undefined) {
        if (!['preparing', 'sent', 'feedback', 'closed'].includes(input.status)) {
          return json(res, 400, { error: '状态只能是 preparing / sent / feedback / closed' });
        }
        put('status', input.status);
      }
      if (input.feedback !== undefined) put('feedback', String(input.feedback).slice(0, 1000));
      if (input.notes !== undefined) put('notes', String(input.notes).slice(0, 500));
      if (input.fee !== undefined) {
        const fee = Number(input.fee);
        if (!Number.isFinite(fee) || fee < 0) return json(res, 400, { error: '样品费必须是非负数' });
        put('fee', fee);
      }
      if (input.fee_currency !== undefined) {
        const c = String(input.fee_currency || '').trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(c)) return json(res, 400, { error: '样品费币种必须是 3 位大写代码' });
        put('fee_currency', c);
      }
      if (input.kind !== undefined) {
        if (!SAMPLE_KINDS[String(input.kind)]) return json(res, 400, { error: `样品种类只能是 ${Object.keys(SAMPLE_KINDS).join(' / ')}` });
        put('kind', String(input.kind));
      }
      if (input.tracking_no !== undefined) put('tracking_no', String(input.tracking_no).slice(0, 120));
      if (input.courier !== undefined) put('courier', String(input.courier).slice(0, 80));
      if (input.sent_at !== undefined) put('sent_at', input.sent_at || null);
      if (!sets.length) return json(res, 400, { error: '没有要改的字段' });
      vals.push(id, who.tenantId);
      const row = (await pool.query(
        `UPDATE petinos.samples SET ${sets.join(', ')}
          WHERE id = $${vals.length - 1} AND tenant_id = $${vals.length} RETURNING *`, vals)).rows[0];
      if (!row) return json(res, 404, { error: 'sample not found' });
      /* 必须过 sampleShape 再返回：pg 的 numeric 出来是字符串 "600.00"，
         前端拿它做 Math.max(fee-paid) 会得到 NaN。而 fee_paid/balance 要算，
         就得把已收金额一起带回来 —— 否则改完样品费那一刻会显示"欠全额"，
         明明刚收过钱。 */
      const paidRow = (await pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS paid, count(*)::int AS n
           FROM petinos.receipts WHERE tenant_id = $1 AND sample_id = $2`, [who.tenantId, id])).rows[0];
      return json(res, 200, {
        sample: sampleShape({ ...row, paid_amount: paidRow.paid, paid_count: paidRow.n }),
      });
    }

    /* ── 合同 / 发票清单 ──────────────────────────────────────────────────
       这两类不建新表：单据本来就落在 quote_documents（doc_type 区分
       PI / CI / CONTRACT / PL …）。这里按类型捞出来配上客户名与金额，
       为的是「合同签了没、发票开没开」能一屏看完，不用逐张报价点进去翻。 */
    if (p === '/api/biz-documents' && req.method === 'GET') {
      const who = actor(req);
      const kind = String(url.searchParams.get('type') || '').toLowerCase();
      const types = kind === 'contract' ? ['CONTRACT', 'PO']
                  : kind === 'invoice' ? ['CI', 'PI']
                  : null;
      if (!types) return json(res, 400, { error: 'type 只支持 contract / invoice' });
      const rows = (await pool.query(
        `SELECT d.id, d.quote_id, d.order_id, d.doc_type, d.doc_no, d.status, d.created_at,
                d.created_by, q.total, q.currency, c.name AS company_name
           FROM petinos.quote_documents d
           LEFT JOIN petin_core.quotes q ON q.id = d.quote_id AND q.tenant_id = d.tenant_id
           LEFT JOIN petin_core.companies c ON c.id = q.company_id
          WHERE d.tenant_id = $1 AND d.doc_type = ANY($2) AND d.status <> 'void'
          ORDER BY d.created_at DESC LIMIT 200`, [who.tenantId, types])).rows;
      /* 台账是"现在有效的单子"，作废件不该混在里面把金额合计撑大，
         但也别让它凭空消失 —— 给个数，人知道去哪找（各自报价详情里）。 */
      const voided = (await pool.query(
        `SELECT count(*)::int AS n FROM petinos.quote_documents
          WHERE tenant_id = $1 AND doc_type = ANY($2) AND status = 'void'`,
        [who.tenantId, types])).rows[0].n;
      return json(res, 200, { items: rows, types, voided });
    }

    /* ── 供应商中心 ──────────────────────────────────────────────────────
     * 读走 orders.read（四个角色都有），写走 suppliers.manage（采购底价不是
     * 谁都能改）。比价是 POST：它要调用模型并把结果落库，不是纯查询。 */
    if (p === '/api/suppliers/overview' && req.method === 'GET') {
      return json(res, 200, await supplierOverview(pool, actor(req).tenantId));
    }
    if (p === '/api/suppliers' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await listSuppliers(pool, who.tenantId, {
          q: url.searchParams.get('q') || '',
          limit: url.searchParams.get('limit'),
        }),
      });
    }
    if (p === '/api/suppliers' && req.method === 'POST') {
      const who = actor(req);
      return json(res, 201, await createSupplier(pool, who.tenantId, await body(req), who.name));
    }
    if (p === '/api/suppliers/quotes' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await listSupplierQuotes(pool, who.tenantId, {
          supplierId: url.searchParams.get('supplier_id') || '',
          productKey: url.searchParams.get('product_key') || '',
          withLines: url.searchParams.get('lines') === '1',
          limit: url.searchParams.get('limit'),
        }),
      });
    }
    if (p === '/api/suppliers/quotes' && req.method === 'POST') {
      const who = actor(req);
      return json(res, 201, await createSupplierQuote(pool, who.tenantId, await body(req), who.name));
    }
    if (p === '/api/suppliers/orders' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await listSupplierOrders(pool, who.tenantId, {
          supplierId: url.searchParams.get('supplier_id') || '',
          status: url.searchParams.get('status') || '',
          limit: url.searchParams.get('limit'),
        }),
      });
    }
    if (p === '/api/suppliers/orders' && req.method === 'POST') {
      const who = actor(req);
      return json(res, 201, await createSupplierOrder(pool, who.tenantId, await body(req), who.name));
    }
    if (p === '/api/suppliers/payments' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await listSupplierPayments(pool, who.tenantId, {
          orderId: url.searchParams.get('order_id') || '',
          supplierId: url.searchParams.get('supplier_id') || '',
          limit: url.searchParams.get('limit'),
        }),
      });
    }
    if (p === '/api/suppliers/payments' && req.method === 'POST') {
      const who = actor(req);
      return json(res, 201, await createSupplierPayment(pool, who.tenantId, await body(req), who.name));
    }
    if (p === '/api/suppliers/ap' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await apDetail(pool, who.tenantId, {
        onlyOutstanding: url.searchParams.get('all') !== '1',
      }));
    }
    if (p === '/api/suppliers/products' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, {
        items: await comparableProducts(pool, who.tenantId, {
          q: url.searchParams.get('q') || '',
          limit: url.searchParams.get('limit'),
        }),
      });
    }
    if (p === '/api/suppliers/compare' && req.method === 'GET') {
      const who = actor(req);
      return json(res, 200, await compareSupplierQuotes(pool, who.tenantId, {
        productKey: url.searchParams.get('product_key'),
        targetQty: url.searchParams.get('qty') || 0,
        currency: url.searchParams.get('currency') || '',
      }));
    }
    if (p === '/api/suppliers/compare' && req.method === 'POST') {
      const who = actor(req);
      const input = await body(req);
      return json(res, 200, await analyzeCompare(pool, who.tenantId, {
        productKey: input.product_key,
        targetQty: input.qty || 0,
        currency: input.currency || '',
        llm: (messages, opts) => llmChat(messages, opts),
        actor: who.name,
      }));
    }

    if (p === '/api/settings' && req.method === 'GET') {
      return json(res, 200, await settingsOverview(actor(req), reqSessionHash(req)));
    }
    if (p === '/api/settings' && req.method === 'PATCH') {
      return json(res, 200, await saveSettings(actor(req), await body(req), reqSessionHash(req)));
    }
    if (p === '/api/settings/sessions/revoke' && req.method === 'POST') {
      return json(res, 200, await revokeOtherSessions(req, actor(req)));
    }

    if (p === '/api/events' && req.method === 'GET') {
      const rows = (await pool.query('SELECT id, aggregate_type, aggregate_id, type, payload, actor, created_at FROM petinos.events WHERE tenant_id=$1 ORDER BY id DESC LIMIT 50', [actor(req).tenantId])).rows;
      return json(res, 200, { items: rows });
    }

    if (p.startsWith('/api/companies/')) {
      const detail = await companyDetail(decodeURIComponent(p.split('/')[3]));
      return detail ? json(res, 200, detail) : json(res, 404, { error: 'company not found' });
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/submit$/) && req.method === 'POST') {
      return json(res, 200, await submitQuote(decodeURIComponent(p.split('/')[3]), actor(req)));
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/approve$/) && req.method === 'POST') {
      return json(res, 200, await decideQuote(decodeURIComponent(p.split('/')[3]), await body(req), actor(req)));
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/restore$/) && req.method === 'POST') {
      const input = await body(req);
      const who = actor(req);
      if (!['sales', 'manager', 'admin'].includes(who.role)) {
        return json(res, 403, { error: 'forbidden: sales/manager/admin only' });
      }
      const version = Number(input.version);
      if (!Number.isInteger(version) || version < 1) return json(res, 400, { error: 'version required' });
      const result = await restoreQuoteVersion(decodeURIComponent(p.split('/')[3]), version, who);
      const detail = await quoteDetail(decodeURIComponent(p.split('/')[3]), who.tenantId);
      return json(res, 200, { ...result, quote: detail.quote, versions: detail.versions });
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/explain$/) && req.method === 'POST') {
      const result = await explainQuote(decodeURIComponent(p.split('/')[3]), actor(req).tenantId);
      return result ? json(res, 200, result) : json(res, 404, { error: 'quote not found' });
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/email$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await emailQuote(id, await body(req), who));
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/share$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await createQuoteShare(id, who));
    }

    /* 客户确认留痕：补录 PO / 代客登记线下确认。放在 portal 之前，路径不重叠但都在 /api/quotes 下。 */
    if (p.match(/^\/api\/quotes\/[^/]+\/acceptance$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quoteRecordAcceptance(id, await body(req), actor(req)));
    }

    /* 客户门户（业务侧）。顺序重要：portal/changes/:cid 比 portal 更具体，先匹配。 */
    if (p.match(/^\/api\/quotes\/[^/]+\/portal\/changes\/\d+$/) && req.method === 'POST') {
      const seg = p.split('/');
      const id = decodeURIComponent(seg[3]);
      const cid = Number(seg[6]);
      const input = await body(req);
      return json(res, 200, await quotePortalChange(id, cid, String(input.action || ''), actor(req)));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/portal\/reply$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quotePortalReply(id, await body(req), actor(req)));
    }
    /* 链接生命周期：停用 / 重新生成。放在 portal 之前，否则会被 PATCH /portal 抢走。 */
    if (p.match(/^\/api\/quotes\/[^/]+\/portal\/revoke$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quotePortalRevoke(id, actor(req)));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/portal\/rotate$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quotePortalRotate(id, await body(req), actor(req)));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/portal$/) && req.method === 'GET') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quotePortal(id, actor(req)));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/portal$/) && req.method === 'PATCH') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, await quotePortalPatch(id, await body(req), actor(req)));
    }

    if (p.match(/^\/api\/production-orders\/\d+\/payment-confirm$/) && req.method === 'POST') {
      const id = Number(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await confirmPaymentReceived(id, await body(req), who));
    }
    if (p.match(/^\/api\/production-orders\/\d+\/production-start$/) && req.method === 'POST') {
      const id = Number(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await startProduction(id, who));
    }
    /* 发工厂三步：指派工厂 → 发单留痕 → 工厂回签承诺交期。
       三个分开而不是一个"保存"，因为每一步的责任人不同，出事时要能说清是谁在哪一步做的。 */
    if (p.match(/^\/api\/production-orders\/\d+\/supplier$/) && req.method === 'POST') {
      const id = Number(p.split('/')[3]);
      return json(res, 200, await productionOrderAssign(actor(req), id, await body(req)));
    }
    if (p.match(/^\/api\/production-orders\/\d+\/issue$/) && req.method === 'POST') {
      const id = Number(p.split('/')[3]);
      return json(res, 200, await productionOrderIssue(actor(req), id, await body(req)));
    }
    if (p.match(/^\/api\/production-orders\/\d+\/ack$/) && req.method === 'POST') {
      const id = Number(p.split('/')[3]);
      return json(res, 200, await productionOrderAck(actor(req), id, await body(req)));
    }

    /* ── 验货 / 出货 QC ──────────────────────────────────────────────────
       一单可验多次（初期/中期/尾期/监装）。判 fail 且没让步接收，这单就离不了港
       —— 闸门在 shipmentMove 里，这里只管记录本身。 */
    if (p === '/api/inspections' && req.method === 'GET') {
      const who = actor(req);
      const orderId = String(url.searchParams.get('order_id') || '').trim();
      if (!orderId) return json(res, 400, { error: '要按订单查：/api/inspections?order_id=order-xxx（不提供全量导出，验货记录离开订单没有意义）' });
      return json(res, 200, {
        items: await listInspections(who.tenantId, orderId),
        kinds: INSPECT_KINDS,
        results: INSPECT_RESULTS,
        qc: await inspectionQc(who.tenantId, orderId),
      });
    }
    if (p === '/api/inspections' && req.method === 'POST') {
      return json(res, 201, { inspection: await createInspection(actor(req), await body(req)) });
    }
    if (p.match(/^\/api\/inspections\/[^/]+\/concession$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, { inspection: await inspectionConcede(actor(req), id, await body(req)) });
    }
    if (p.match(/^\/api\/inspections\/[^/]+\/pdf$/) && req.method === 'POST') {
      const who = actor(req);
      const id = decodeURIComponent(p.split('/')[3]);
      const row = (await pool.query(
        `SELECT i.*, i.scheduled_at::text AS sched_t, i.inspected_at::text AS insp_t,
                i.concession_at::text AS conc_t,
                c.name AS company_name, c.city, c.country,
                o.po_no, o.quote_id, o.etd::text AS etd_t
           FROM petinos.inspections i
           LEFT JOIN petin_core.orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
           LEFT JOIN petin_core.companies c ON c.id = o.company_id
          WHERE i.id = $1 AND i.tenant_id = $2`, [id, who.tenantId])).rows[0];
      if (!row) return json(res, 404, { error: 'inspection not found' });
      const s = inspectionShape(row);
      /* 语言默认中英对照。只认 'en' 这一种例外 —— 传别的值（拼错、空、null）
         一律当中英对照，宁可多印中文，也不要出现"买家收到一份自己看不懂的中文单"。
         注意页面按钮和这里要一致，否则点了「纯英文」还是出中文。 */
      const { lang } = await body(req).catch(() => ({}));
      const docLang = lang === 'en' ? 'en' : 'bi';
      /* 报告号为空时不能印一张没有编号的"报告"—— 那是废纸，客户签了也不算凭据。
         用「单号-序号」兜一个可复现的号，重打不换号。 */
      const fallbackNo = `${row.order_id}-${row.kind === 'final' ? 'PSI' : row.kind.toUpperCase()}-${String(row.id).slice(-4).toUpperCase()}`;
      return json(res, 200, await exportDocPdf('inspection', {
        lang: docLang,
        report_no: s.report_no || fallbackNo,
        inspected_at: s.inspected_at, date: s.inspected_at || localDay(),
        order_no: row.order_id, po_no: row.po_no || '',
        buyer: row.company_name || '',
        buyer_address: [row.city, row.country].filter(Boolean).join(', '),
        kind: s.kind, result: s.result,
        inspector: s.inspector, agency: s.agency,
        aql: s.aql, sample_size: s.sample_size,
        critical_defects: s.critical_defects, major_defects: s.major_defects, minor_defects: s.minor_defects,
        concession: !!row.concession, concession_by: row.concession_by || '', concession_at: s.concession_at,
        notes: row.notes || '',
      }, await tenantLetterhead(who.tenantId)));
    }
    if (p.match(/^\/api\/inspections\/[^/]+$/) && req.method === 'PATCH') {
      const id = decodeURIComponent(p.split('/')[3]);
      return json(res, 200, { inspection: await updateInspection(actor(req), id, await body(req)) });
    }

    if (p.match(/^\/api\/quote-documents\/\d+\/pdf$/) && req.method === 'POST') {
      const docId = Number(p.split('/')[3]); const who = actor(req);
      const doc = (await pool.query('SELECT * FROM petinos.quote_documents WHERE id=$1 AND tenant_id=$2', [docId, who.tenantId])).rows[0];
      if (!doc) return json(res, 404, { error: 'document not found' });
      const d = await quoteDetail(doc.quote_id, who.tenantId);
      if (!d) return json(res, 404, { error: 'quote not found' });
      const data = { ...((doc.data || {})), doc_no: doc.doc_no, quote_no: d.quote.id, buyer: d.quote.company_name,  currency: d.quote.currency, incoterm: d.quote.incoterm, payment_terms: d.terms.payment_terms || '', po_no: d.terms.po_no || '', pi_no: d.terms.pi_no || '', valid_until: d.quote.valid_until, lines: d.lines.map(l => ({ description:l.product, sku:l.sku, model:l.sku, hs:l.hs||'', qty:l.qty, unit_price:l.unit_price, cartons:l.cartons, gw:l.gw, cbm:l.cbm, image_url: l.image_url || '' })) };
      return json(res, 200, await exportDocPdf(doc.doc_type.toLowerCase() === 'loading' ? 'loading_list' : doc.doc_type.toLowerCase(), data, await tenantLetterhead(who.tenantId)));
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/pdf$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      const d = await quoteDetail(id, who.tenantId);
      if (!d) return json(res, 404, { error: 'quote not found' });
      const q = d.quote;
      const pdf = await exportDocPdf('quote', {
        quote_no: q.id, date: new Date().toISOString().slice(0,10), valid_until: q.valid_until,
        incoterm: q.incoterm, payment_terms: d.terms.payment_terms || '', lead_time: (d.terms.production_lead_time || 30) + ' days',
        testing: d.terms.testing_requirements || '', currency: q.currency, notes: d.terms.notes || '',
        buyer: q.company_name, 
        lines: d.lines.map(l => ({ description: l.product, sku: l.sku, model: l.sku, hs: l.hs || '', qty: l.qty, unit_price: l.unit_price, image_url: l.image_url || '' }))
      }, await tenantLetterhead(who.tenantId));
      return json(res, 200, pdf);
    }

    if (p.match(/^\/api\/quotes\/[^/]+\/send$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await sendQuote(id, who));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/feedback$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await feedbackQuote(id, await body(req), who));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/revise$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 200, await reviseQuote(id, who));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/documents$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 201, await addQuoteDocument(id, await body(req), who));
    }
    /* 作废而不是删除：行留着、状态变 void、事件另记一条（见 voidQuoteDocument）。 */
    if (p.match(/^\/api\/quotes\/[^/]+\/documents\/[^/]+\/void$/) && req.method === 'POST') {
      const seg = p.split('/');
      const id = decodeURIComponent(seg[3]);
      const docId = decodeURIComponent(seg[5]);
      const who = actor(req);
      return json(res, 200, await voidQuoteDocument(id, docId, await body(req), who));
    }
    /* 预览下一个单证号：打开「从报价生成合同/PI」弹窗时显示，让人知道会拿到什么号。
       只读不占号 —— 两个人同时打开会看到同一个预览值，最终以保存时返回的为准。 */
    if (p === '/api/doc-no/next' && req.method === 'GET') {
      const who = actor(req);
      const docType = String(url.searchParams.get('doc_type') || 'PI').toUpperCase();
      const types = ['PO','PI','CI','CONTRACT','LOADING_LIST','OUTBOUND','BOOKING','CUSTOMS'];
      if (!types.includes(docType)) return json(res, 400, { error: `未知单据类型 ${docType}` });
      return json(res, 200, await peekDocNo(who.tenantId, docType));
    }
    if (p.match(/^\/api\/quotes\/[^/]+\/production$/) && req.method === 'POST') {
      const id = decodeURIComponent(p.split('/')[3]); const who = actor(req);
      return json(res, 201, await confirmProduction(id, await body(req), who));
    }

    if (p.match(/^\/api\/quotes\/[^/]+$/) && req.method === 'GET') {
      const who = actor(req);
      const detail = await quoteDetail(decodeURIComponent(p.split('/')[3]), who.tenantId);
      return detail ? json(res, 200, detail) : json(res, 404, { error: 'quote not found' });
    }

    if (p.match(/^\/api\/quotes\/[^/]+$/) && req.method === 'PUT') {
      const id = decodeURIComponent(p.split('/')[3]);
      const who = actor(req);
      const version = await updateQuote(id, await body(req), who);
      return json(res, 200, { version, quote: await quoteDetail(id, who.tenantId) });
    }

    if (p === '/api/quote/simulate' && req.method === 'POST') {
      const input = await body(req);
      const result = calc(input.lines || []);
      return json(res, 200, { ...result, overhead: Number(input.overhead || 0) });
    }

    return json(res, 404, { error: 'not found' });
  } catch (err) {
    /* 连接池耗尽要单独认：它不是业务错误，是容量/泄漏信号。
       混在 500 里会被当成"某个接口又坏了"，而实际要查的是"谁占着连接不放"。 */
    const exhausted = /timeout exceeded when trying to connect|connection timeout/i.test(String(err.message || ''));
    if (exhausted) {
      console.error(`[pool] 取连接超时（total=${pgPool.totalCount} idle=${pgPool.idleCount} waiting=${pgPool.waitingCount}）${req.method} ${p}`);
      json(res, 503, { error: '服务繁忙，请稍后重试', code: 'db_pool_exhausted' });
      return;
    }
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    const payload = { error: err.message };
    // 阶段闸门要把"还差哪几项"原样交给前端，否则用户只看到一句"不能移动"
    if (Array.isArray(err.missing)) payload.missing = err.missing;
    if (err.from) { payload.from = err.from; payload.to = err.to; }
    /* 业务错误码要透传：前端靠它区分"尾款未收"和"还没离港"这两种 409，
       只给一句中文话术的话，界面就只能靠正则匹配中文，一改文案就断。
       500 不带 —— 那是服务端内部信息，不该出现在响应里。 */
    if (status < 500 && err.code) payload.code = err.code;
    if (status < 500 && err.pay) payload.pay = err.pay;
    if (status < 500 && Array.isArray(err.allowed)) payload.allowed = err.allowed;
    /* 头已经发出去了就不能再写（例如静态文件读到一半失败、或 SSE 流已开头）。
       这时只能结束响应，并把错误记进日志 —— 再 json() 一次会抛
       ERR_HTTP_HEADERS_SENT，而它在 catch 里，没人接，进程直接退出。 */
    if (res.headersSent) {
      console.error('[once] 响应头已发出，无法回 JSON：', status, err.message);
      try { res.end(); } catch (e2) { /* 连接可能已经断了 */ }
    } else {
      json(res, status, payload);
    }
  } finally {
    /* 连接可能来自三条路：resolveAuth / 公开链接里 bind 的（挂在盒子里）、
       handler 开头按角色头补绑的、以及都没绑的。统一从盒子里取，漏一个就是泄漏。 */
    const releaseClient = rlsBoxRef.client || rlsClient;
    if (releaseClient) {
      /* 必须先清空再归还。带着 app.tenant_id 回到池里，下一个借到这条连接的请求
         会直接看到上一个租户的行 —— 这类事故不会报错，只会悄悄串数据。 */
      try { await releaseClient.query("SELECT set_config('app.tenant_id', '', false)"); }
      catch (e) { console.error('[rls] 清理租户上下文失败，丢弃该连接', e.message); releaseClient.release(true); return; }
      releaseClient.release();
    }
  }
});

/* ── 定时任务的落地记录 ──────────────────────────────────────────────────
   为什么需要这张表：这些定时器全是 setInterval，跑在进程里，外面看不见。
   "FX 只在启动时抓一次、之后两天没动过"这件事，是靠翻 fx_rates.as_of 才发现
   的 —— 没有观测就只能靠猜。让 /api/health 直接吐出每个任务最后一次的真实结果，
   "定时任务到底有没有在跑"就从推断变成读数。
   定义放在 listen 之前：health 处理器要读它，别让它落在请求可能到达之后。 */
const JOBS = {};
function jobRan(name, ok, detail = '') {
  JOBS[name] = { at: new Date().toISOString(), ok, detail: String(detail || '') };
}

/* 计划表：说明"本该有哪些定时任务、多久跑一次、开没开"。
   只有 JOBS（上次结果）不够 —— 刚部署完第一次触发之前 JOBS 是空的，
   那时看 health 无法区分"没配调度器"和"配了但还没到点"。 */
const JOBS_PLAN = {};

server.listen(PORT, BIND_HOST, () => console.log(`[petinos-api] http://${BIND_HOST}:${PORT}`));

/* 汇率：启动先载入库内最后一次，再异步抓一次。
   顺序很重要——先载库内值，抓取失败也还有可用的汇率，不会出现「刚启动就开不了单」。 */
loadFx()
  .then(() => {
    if (process.env.FX_REFRESH_ON_BOOT !== 'off') return refreshFx();
  })
  .then(r => {
    if (r) jobRan('fx', !!r.ok, r.ok ? `${r.pairs} 个币种 · as_of ${r.as_of}（启动抓取）` : r.error);
    if (r && !r.ok) console.warn('[fx] 启动抓取失败，沿用库内汇率：', r.error);
  })
  .catch(e => { jobRan('fx', false, e.message); console.error('[fx] 载入失败', e.message); });

if (process.env.FX_SCHEDULER !== 'off') {
  const hours = Math.max(1, Number(process.env.FX_INTERVAL_HOURS || 6));
  const fxTimer = setInterval(() => {
    refreshFx()
      .then(r => {
        jobRan('fx', !!r.ok, r.ok ? `${r.pairs} 个币种 · as_of ${r.as_of}` : r.error);
        if (!r.ok) console.warn('[fx] 定时抓取失败，沿用库内汇率：', r.error);
      })
      .catch(e => { jobRan('fx', false, e.message); console.error('[fx] 定时抓取异常', e.message); });
  }, hours * 3600 * 1000);
  fxTimer.unref();
  JOBS_PLAN.fx = { enabled: true, everyMinutes: hours * 60, env: 'FX_INTERVAL_HOURS' };
}

// 轻量调度：每 30 分钟检查活跃来源；生产应换成队列 worker
if (process.env.INTEL_SCHEDULER !== 'off') {
  const minutes = Math.max(5, Number(process.env.INTEL_INTERVAL_MINUTES || 30));
  const timer = setInterval(() => {
    runIntelBatch(10)
      .then(r => jobRan('intel', true, `${r.sources} 个源已抓`))
      .catch(err => { jobRan('intel', false, err.message); console.error('[intel] scheduled collect failed', err.message); });
  }, minutes * 60 * 1000);
  timer.unref();
  JOBS_PLAN.intel = { enabled: true, everyMinutes: minutes, env: 'INTEL_INTERVAL_MINUTES' };
}

/* 开源独立版不从外部站点同步展会；展会只能由用户手工新建或导入本地文件。 */

// 每日合规提醒（Mac 通知；PETINOS_NOTIFY=off 可关闭）
const REMINDER_HOUR = Math.min(Math.max(Number(process.env.REMINDER_HOUR || 9), 0), 23);
let reminderDay = '';
const reminderTimer = setInterval(async () => {
  const now = new Date();
  if (now.getHours() < REMINDER_HOUR) return;
  const day = now.toISOString().slice(0, 10);
  if (reminderDay === day) return;
  try {
    /* fail-closed 之后定时任务没有请求上下文，必须显式进租户作用域，
       否则它读到的是 0 个提醒 —— 不报错、只是从此不再提醒任何人。 */
    await withTenant('tenant-demo', () => runComplianceReminders({ notify: true, tenantId: 'tenant-demo' }));
    reminderDay = day;
  } catch (e) { console.error('[compliance] reminder failed', e.message); }
}, 30 * 60 * 1000);
reminderTimer.unref();

/* ── 自动化任务调度（每日开发信 / 巡检） ────────────────────────────────
 * 每分钟看一次「到点了吗」。到点的判定全部交给 SQL 做：
 *   本地时间 >= run_at  且  今天还没有 run
 * 不在 JS 里算日期，是因为容器时区、UTC、夏令时三件事叠起来一定会错一次，
 * 而且错法很隐蔽（提前或推迟一小时，看起来只是"今天跑得晚了"）。
 *
 * 真正的"一天一次"靠 automation_runs 上的部分唯一索引，不靠这里的判断：
 * 两个进程同时 tick、或者用户手动点「立即运行」，都会在 INSERT 那一步被库拒掉。
 */
const AUTOMATION_TZ = process.env.PETINOS_TZ || 'Asia/Shanghai';
if (process.env.AUTOMATION_SCHEDULER !== 'off') {
  const tickAutomation = async () => {
    let tenants = [];
    try {
      /* SECURITY DEFINER 引导函数：只回 tenant_id，不带业务字段。
         fail-closed 之后这是"定时器怎么知道有哪些租户"的唯一干净答案。 */
      tenants = (await pgPool.query('SELECT tenant_id FROM petinos.automation_tenants()')).rows.map((r) => r.tenant_id);
    } catch (e) {
      if (!String(e.message).includes('does not exist')) {
        console.warn('[automation] 取租户失败，本轮跳过：', e.message);
        return;
      }
      /* 迁移还没跑到这一版：退回 tenants 表（它本来就不受 RLS 管）。 */
      try { tenants = (await pgPool.query('SELECT id AS tenant_id FROM petinos.tenants')).rows.map((r) => r.tenant_id); }
      catch { return; }
    }
    for (const tid of tenants) {
      try {
        const due = await withTenant(tid, () => pool.query(
          `SELECT j.* FROM petinos.automation_jobs j
            WHERE j.tenant_id=$1 AND j.enabled
              AND (now() AT TIME ZONE $2)::time >= j.run_at
              AND NOT EXISTS (SELECT 1 FROM petinos.automation_runs r
                               WHERE r.tenant_id=j.tenant_id AND r.job_id=j.id
                                 AND r.day = (now() AT TIME ZONE $2)::date)
            ORDER BY j.run_at, j.id`, [tid, AUTOMATION_TZ]));
        for (const job of due.rows) {
          try {
            const r = await runAutomationJob(job, { trigger: 'schedule' });
            if (r.skipped) jobRan('automation', true, `${job.name}：${r.reason}`);
          } catch (e) {
            /* 单个任务失败不能拖垮其它租户/其它任务。失败已写进 runs 与 job 的 last_error。 */
            console.error('[automation] 任务失败', job.id, e.message);
          }
        }
      } catch (e) {
        console.error('[automation] 租户', tid, '调度失败', e.message);
      }
    }
  };
  /* 启动 90 秒后先跑一次：部署发生在 09:00 之后时，不该等到明天才跑第一批。 */
  setTimeout(() => { tickAutomation(); setInterval(tickAutomation, 60 * 1000).unref(); }, 90 * 1000).unref();
  JOBS_PLAN.automation = { enabled: true, everyMinutes: 1, env: 'AUTOMATION_SCHEDULER', timezone: AUTOMATION_TZ, firstDelayMinutes: 1.5 };
}

/* ── 收件巡航：拉信 → 识别 → 拟稿（全部停在「待确认」）──────────────────
 * 在这段之前，"邮件闭环"只是几个能被点开的接口：
 *   · `mail_settings.auto_pull` 只是一个存进库里的布尔，**没有任何人读它**；
 *   · 收进来之后「识别」「拟稿」要人工一封封点。
 * 于是客户的信躺在收件箱里，业务员仍要靠自己发现 —— 那就不叫自动干活。
 *
 * 目标是一句人话：客户来信之后，业务员打开「待确认」，草稿已经在那里了。
 *
 * 四条边界（每条都是踩过或想过才写的）：
 *   1. 只在「autoPull 打开 + IMAP 三件套齐全」时跑。读别人的信箱必须显式开启，
 *      不能因为 env 里恰好有口令就默认去拉。
 *   2. 高风险（投诉/索赔/法律）**只识别不拟稿**。这类回信的第一个字不能由机器写。
 *   3. 每封只拟一次：已经挂过草稿的信跳过，否则每 10 分钟堆一封一样的。
 *   4. 只处理最近 2 天的新信。第一次开启巡航时不要把三年前的历史信全拟一遍。
 */
const INBOX_AUTOPILOT_MIN = Math.max(2, Number(process.env.PETINOS_INBOX_AUTOPILOT_MINUTES || 10));
if (process.env.PETINOS_INBOX_AUTOPILOT !== 'off') {
  console.log(`[inbox] 自动收件巡航已启用：每 ${INBOX_AUTOPILOT_MIN} 分钟检查一次`);
  const inboxAutopilot = async () => {
    let tenants = [];
    try {
      tenants = (await pgPool.query('SELECT tenant_id FROM petinos.automation_tenants()')).rows.map((r) => r.tenant_id);
    } catch (e) {
      /* 迁移没跑到这一版就退回 tenants 表；两张表都取不到则本轮跳过。 */
      try { tenants = (await pgPool.query('SELECT id AS tenant_id FROM petinos.tenants')).rows.map((r) => r.tenant_id); }
      catch (e2) {
        console.warn('[inbox] 取租户失败，本轮跳过：', String(e.message || e).slice(0, 120), '/', String(e2.message || e2).slice(0, 120));
        return;
      }
    }
    if (!tenants.length) {
      console.warn('[inbox] 没有可巡航的租户（automation_tenants 返回空）');
      return;
    }
    for (const tid of tenants) {
      /* 整段必须跑在租户作用域里。
       *
       * 这个服务的 `pool.query` 在作用域外是**挂住不返回**的（fail-closed + 借连接等上下文），
       * 不是返回空集 —— 第一版没包 withTenant，巡航起来一声不响、什么都不做：
       * 既不报错也不打日志，只有"每天早上什么也没发生"。
       * 用 withTenant 包住，mailConfig / inboxPull / inboxAnalyze / inboxDraftReply 才共享同一条连接。 */
      try {
       await withTenant(tid, async () => {
        const cfg = await mailConfig(tid);
        if (!cfg.imap.autoPull) return;
        if (!(cfg.imap.host && cfg.imap.user && cfg.imap.password)) {
          /* 静默跳过会让人以为"巡航没生效"，却说不出为什么。半配置状态必须留痕。 */
          console.warn('[inbox] 自动收件已开启但 IMAP 缺项，跳过：', tid,
            { host: Boolean(cfg.imap.host), user: Boolean(cfg.imap.user), password: Boolean(cfg.imap.password) });
          return;
        }
        const who = { tenantId: tid, name: 'autopilot', userId: null, departmentId: null, role: 'system', email: cfg.from || '' };

        let pulled = null;
        try {
          pulled = await inboxPull(who, { limit: Number(process.env.PETINOS_INBOX_PULL_LIMIT || 20) });
        } catch (e) {
          /* 拉信失败（网络/认证）不该让整轮停摆：下面识别库里已有的新信仍然有价值。 */
          console.warn('[inbox] 拉取失败', tid, String(e.message || e).slice(0, 160));
        }

        /* 回看窗口默认 7 天，不是 2 天。
         * 2 天写得太紧：周五的询价到周一已经 3 天，用户周一才打开巡航就什么都处理不到，
         * 表现成"这功能没生效"。7 天覆盖一个周末 + 一个假期，再旧的就不该自动拟稿了。 */
        const lookback = Math.max(1, Number(process.env.PETINOS_INBOX_LOOKBACK_DAYS || 7));
        const fresh = (await pool.query(
          `SELECT m.id FROM petinos.inbox_messages m
            WHERE m.tenant_id=$1 AND m.status='new'
              AND m.received_at > now() - ($2::int || ' days')::interval
              AND NOT EXISTS (SELECT 1 FROM petinos.email_drafts d
                               WHERE d.tenant_id=m.tenant_id AND d.inbox_id=m.id)
            ORDER BY m.received_at DESC LIMIT 20`, [tid, lookback])).rows;

        let analyzed = 0, drafted = 0, bounced = 0;
        for (const row of fresh) {
          try {
            const a = await inboxAnalyze(who, row.id);
            analyzed++;
            const cls = String(a?.analysis?.classify || '');
            const risk = String(a?.analysis?.risk_level || '');
            if (cls === 'bounce') { bounced++; continue; }
            /* quote_reply 原来漏在名单外（写成了不存在的 'quote'）——
               它恰恰是商机分最高的一类（75），客户说"接受/按这个价/请推进"
               却不自动出稿，等于把最该抢的单留给业务员自己发现。 */
            if (['inquiry', 'quote_reply', 'payment'].includes(cls) && risk !== 'high') {
              const made = await inboxDraftReply(who, row.id, {});
              drafted++;
              /* 自动出的稿必须自带中文对照。
               * 缺了它，业务员打开「待确认」看到的是一屏英文 —— 他要先点一次「翻译成中文」
               * 才敢确认，自动化的意义就没了。手动拟稿仍保留按需翻译（不额外花 token），
               * 这里只补自动那条路。翻译失败不影响草稿本身，记一行警告即可。 */
              try {
                await translateDraft(who, made.draft.id, {});
              } catch (e) {
                console.warn('[inbox] 草稿中文对照生成失败', made.draft.id, String(e.message || e).slice(0, 120));
              }
            }
          } catch (e) {
            console.error('[inbox] 自动处理失败', row.id, String(e.message || e).slice(0, 160));
          }
        }
        if (pulled?.inserted || analyzed || drafted || bounced) {
          console.log(`[inbox] ${tid} 拉入 ${pulled?.inserted ?? 0} / 识别 ${analyzed} / 拟稿 ${drafted}` +
                      (bounced ? ` / 退信 ${bounced}（已抽地址进抑制名单）` : ''));
        }
       });
      } catch (e) {
        console.error('[inbox] 租户', tid, '巡航失败', String(e.message || e).slice(0, 160));
      }
    }
  };
  if (process.env.PETINOS_INBOX_AUTOPILOT_NOW === '1') {
    console.log('[inbox] 立即执行一次（调试）');
    inboxAutopilot().catch((e) => console.error('[inbox] 立即执行失败', e));
  }
  setTimeout(() => {
    inboxAutopilot().catch((e) => console.error('[inbox] 巡航异常', e));
    setInterval(() => { inboxAutopilot().catch((e) => console.error('[inbox] 巡航异常', e)); }, INBOX_AUTOPILOT_MIN * 60 * 1000).unref();
  }, Math.max(5, Number(process.env.PETINOS_INBOX_AUTOPILOT_START_SEC || 150)) * 1000).unref();
  JOBS_PLAN.inbox = { enabled: true, everyMinutes: INBOX_AUTOPILOT_MIN, env: 'PETINOS_INBOX_AUTOPILOT', firstDelayMinutes: 2.5 };
}

// GEO 定时检查：默认关闭；项目开启后才消耗用户自己的 API 额度
const geoTimer = setInterval(async () => {
  try {
    /* 先按租户列出（tenants 表不受 RLS 管），再逐租户进作用域查项目。
       不这么做的话，fail-closed 会把这张跨租户查询变成"永远 0 个项目"。 */
    const tenants = (await pool.query('SELECT id FROM petinos.tenants')).rows;
    for (const t of tenants) {
      await withTenant(t.id, async () => {
        const projects = (await pool.query(
          `SELECT * FROM petinos.geo_projects
           WHERE tenant_id = $1 AND schedule_enabled=true
             AND (last_scheduled_at IS NULL OR last_scheduled_at < now() - (schedule_interval_hours || ' hours')::interval)
           LIMIT 5`, [t.id]
        )).rows;
        for (const p of projects) {
          try {
            await geoRunProject(p.id, { tenantId: p.tenant_id }, []);
            await pool.query('UPDATE petinos.geo_projects SET last_scheduled_at=now() WHERE id=$1', [p.id]);
          } catch (e) { console.error('[geo] scheduled run failed', p.id, e.message); }
        }
      });
    }
  } catch (e) { console.error('[geo] scheduler failed', e.message); }
}, 30 * 60 * 1000);
geoTimer.unref();

/* ── GEO 可见度引擎调度器（官网 scheduler.py 迁入）─────────────────────
 * 每 60s 找 cadence 到期的 gcx_prompts 跑一轮（hourly/daily/weekly/manual）。
 * manual 的 cadence 是 3650 天，等于「只在手动点 run 时跑」。与上面 geoTimer
 * （geo_projects 引用检测，30min）是两套独立调度，互不干扰。 */
if (process.env.PETINOS_GC_SCHEDULER !== 'off') {
  const gcTimer = setInterval(() => {
    gcSchedulerTick().catch((e) => console.error('[gc] scheduler tick failed', e.message));
  }, 60 * 1000);
  gcTimer.unref();
  /* 启动 120 秒后先跑一次：部署晚于 daily 点时不至于等到第二天。 */
  setTimeout(() => { gcSchedulerTick().catch(() => {}); }, 120 * 1000).unref();
  JOBS_PLAN.gc = { enabled: true, everyMinutes: 1, env: 'PETINOS_GC_SCHEDULER', firstDelayMinutes: 2 };
}
