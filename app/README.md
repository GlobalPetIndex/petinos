# PetInOS Sandbox API + Console (v0.2)

本地可跑：**98,289 家企业库 + 企业卡片 + 2,000 源情报站 + 报价/审批/风险/技能闭环**。

数据在 `petinos/sandbox`；核心写操作走模拟 PetIn API，不直接写 `petin_core` 表。

## v0.2 新增

- **企业库**：98,289 家去重公司，支持搜索/国家/类型/分页；
- **企业卡片**：公司档案、置信度、来源文件、脱敏联系人、相关情报、新建报价；
- **情报站**：2,000 个来源池（133 条 GPI 信源库 + 1,867 个 Tier2 公司站点，Tier1 87 / Tier2 1,913）、330 个活跃源、223 条真实情报、分类/重要度/关联公司、来源启停、按需采集；
- **笔记 / 日程**：本地笔记、月历、关联客户/报价/订单；
- **商品中台**：现货库存、OEM 项目、目录册/报价单 Excel/CSV 导入；
- **外贸手册**：24 个可执行 skill（询盘、背调、样品、报价、项目、测试认证、验厂、产前评审、验货、单证、风控、索赔、来访、展会、走访、礼仪、库存、谈判）；
- **自动调度**：服务端每 30 分钟检查活跃源（`INTEL_SCHEDULER=off` 可关）。

导入 98k：

```bash
# 先跑 data-pipeline
cd ../data-pipeline && python3 pipeline.py
# 再导入沙箱（会重建 gpi_master/contacts/sources）
cd ../app && python3 import/import_master.py
# 重建本地搜索索引
node sync/gpi-sync.mjs --mode full
# 导入 144 条 GPI 信源库 + Tier2 watchlist -> 2,000 源
python3 import/import_source_library.py
```

- UI：<http://127.0.0.1:7081>
- API：`127.0.0.1:7081`
- 数据库：`petinos/sandbox`（Postgres 55432）
- 账号：`petinos_app`（读写 `petinos`，只读 `petin_core`）
- 模型：默认 `ollama` / `qwen3.5:35b-a3b`；云模型 key 未配置

![Quotes](../screenshots/sandbox-quotes.png)

## 启动

```bash
cd ~/Documents/Harness/petinos/sandbox && ./scripts/up.sh && ./scripts/migrate.sh
cd ../app && ./bin/start.sh
```

打开 <http://127.0.0.1:7081>。

## v0.1 已实现

| 能力 | 说明 |
|---|---|
| 新建报价 | 选 GPI 公司、Incoterm、币种、有效期、明细；服务端确定性计算成本/总额/毛利 |
| 保存版本 | `api_update_quote` 递增版本；每次写 `quote_versions` 快照 |
| 提交审批 | 生成 `approvals`（价格闸门）；状态 `pending_approval` |
| 毛利风险 | <24% 自动 medium `margin_below_target`；<20% 自动 high `margin_below_floor` |
| 审批角色 | `sales` / `manager` / `finance` / `admin`；毛利 ≥24% 自动通过，20–24% 销售总监，<20% 销售总监 + 财务两步 |
| 版本对比 | v2/v3 逐行 diff：数量、单价、小计、总额/成本/毛利变化 |
| 版本恢复 | 历史版本一键另存为新版本；状态改为修订中，需重新提交审批；已有订单的报价拒绝回滚 |
| 审批 | 通过/拒绝；最后一步通过后关闭该报价的 open 风险；写事件 |
| 审批收件箱 | 按角色过滤「我的待办/全部待办/最近已处理」；行内通过/拒绝；显示步骤、等待时长、金额/毛利 |
| 报价技能 | `quote-pro` 检查总额/毛利/底线/有效期，给出提价差额；写 `agent_runs` |
| 技能启停 | 停用后运行返回 409 |
| 风险处理 | 确认 / 解决 |
| 事件日志 | 报价创建/修改/提交/审批/技能运行全部追加写 |
| GPI 索引 | 只读源 → `gpi_index`；全量/增量同步、软删除、checksum、游标、同步审计 |
| 索引搜索 | 报价选客户/公司 360 读本地索引，不再直连源库 |

种子数据：1 个待审批报价 `Q-2026-0148`（v2/v3 两版）、4 个技能、3 条风险（2 高 1 中）。

## GPI 索引同步

启动 `bin/start.sh` 时，如果索引为空会自动做一次全量同步。也可以在「GPI 索引」页手动全量/增量。

- 源：`petin_ro` 只读账号读 `petin_core.companies`（真实环境是 GPI 只读副本）；
- 目标：`petinos_app` 写 `petinos.gpi_index`；
- 全量：按 `gpi_id` upsert，源中不存在 → `is_deleted=true`；
- 增量：按 `updated_at` 游标，checksum 相同跳过；
- 每次运行写 `sync_runs`，游标写 `sync_state`；
- 搜索走 `search_text` ILIKE + FTS，离线可用。

```bash
./tests/gpi-sync.sh
```

```
GPI SYNC OK
```

企业库/情报站测试：

```bash
./tests/enterprises.sh
./tests/intel.sh
./tests/notes-calendar.sh
./tests/product-hub.sh
./tests/auth.sh
./tests/auth-enforce.sh
./tests/tenant.sh
```

部署配置在 `../deploy/`：Caddy `app.example.com` + Postgres + MinIO。

```
ENTERPRISES OK
INTEL OK
PLAYBOOK OK
```

## 外贸手册 / Skills

把实际外贸业务操作手册（匿名化）整理成 24 个可执行 skill：

- 询盘分级、客户背调、样品单、报价审核、客需项目、测试认证、验厂、产前评审、验货、单证船务、付款/中信保、索赔、来访/视频会议、展会、市场走访、国家礼仪、库存、谈判。
- 每个 skill 有：输入、步骤、输出/SLA、红线、模板、来源章节。
- 页面：左侧 **外贸手册**；企业卡片「客户背调」、报价页「报价体检」直达。
- 文件：`../knowledge/foreign-trade/playbook.json`、`skills/<id>/SKILL.md`、`../docs/FOREIGN-TRADE-AGENT.md`。
- API：`GET /api/playbook`、`GET /api/playbook/:id`。

## 合规台账与报告抽取

- 四张表：`compliance_products`、`test_requirements`、`test_reports`、`factory_audits`；
- 页面：左侧 **合规台账**，显示产品/要求/报告/验厂和 90/30/7 天到期提醒；
- 报告导入：支持 PDF/DOCX/TXT；扫描 PDF 自动 `pdftoppm + tesseract` OCR；规则抽报告号/标准/型号/有效期/不符合项；人工确认后入库；
- 单证 PDF：CI / PL / Booking / 报关单 4 类，可下载；
- 每日 09:00 到期提醒，写 `compliance_reminders` 并发 macOS 通知；
- 测试：`./tests/compliance.sh`、`./tests/documents.sh`、`./tests/reminders.sh`。

## 模型

登录页已上线，种子账号 `admin@example.com` / `PetInOS!2026`；生产请改密码并设置 `AUTH_ENFORCE=1`。
真实登录 API：`POST /api/auth/login`、`GET /api/auth/me`、`POST /api/auth/logout`。
租户隔离：notes/calendar/products/OEM/catalogs 按 session 租户过滤；旧 quotes/orders/compliance 待迁移。
部署：`../deploy/Caddyfile` + `docker-compose.yml`（app.example.com / Postgres / MinIO），`docker compose config` 已校验。

默认本地 Ollama。要接云端，在 `sandbox/.env` 配置：

```bash
MODEL_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_BASE_URL=https://api.deepseek.com/v1
CLOUD_MODEL=deepseek-chat
```

无 key 时继续本地；`/api/model/status` 可查配置状态。
接入层已用 mock OpenAI-compatible 服务验证：`./tests/cloud.sh`。

## 角色与审批规则

| 毛利 | 审批链 |
|---|---|
| ≥24% | 自动通过（销售权限内） |
| 20–24% | 销售总监 1 步 |
| <20% | 销售总监 → 财务 2 步 |

顶部右上角可切换角色；API 用 `X-PetInOS-Role` / `X-PetInOS-User` 传身份。销售不能审批，财务不能跳步。

## 重启

```bash
./bin/restart.sh
```

沙箱 `reset.sh` 重建数据库后，API 连接池会失效，需要重启一次。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | DB + provider + margin 阈值 |
| GET | `/api/quotes` | 报价列表 |
| POST | `/api/quotes` | 创建报价 |
| GET | `/api/quotes/:id` | 报价 + 行 + 校验 + 版本 + 审批 + 风险 |
| PUT | `/api/quotes/:id` | 更新草稿，生成新版本 |
| POST | `/api/quotes/:id/restore` | `{version}`：历史版本恢复为新版本；sales/manager/admin |
| POST | `/api/quotes/:id/submit` | 提交审批，自动建风险 |
| POST | `/api/quotes/:id/approve` | `{decision:"approved"\|"rejected", approvalId}`；需 `X-PetInOS-Role` |
| GET | `/api/approvals?status=all\|pending&role=` | 审批收件箱数据（含客户/金额/毛利/步骤） |
| POST | `/api/quotes/:id/explain` | 本地模型解释（42s 左右，开发兜底） |
| GET | `/api/risks` | 风险列表 |
| POST | `/api/risks/:id/ack` | 确认 |
| POST | `/api/risks/:id/resolve` | 解决 |
| GET | `/api/skills` | 技能列表 |
| POST | `/api/skills/:id/toggle` | 启停 |
| POST | `/api/skills/quote-pro/run` | 运行报价技能 `{quoteId}` |
| GET | `/api/agent-runs` | 最近技能运行 |
| GET | `/api/events` | 事件日志 |
| GET | `/api/approvals` | 审批列表 |
| GET | `/api/enterprises?q=&country=&type=&limit=&offset=` | 98k 企业库搜索/分页 |
| GET | `/api/enterprises/:id` | 企业卡片（档案 + 脱敏联系人 + 相关情报） |
| GET | `/api/intel/feed?category=&limit=&offset=` | 情报流 |
| GET | `/api/intel/stats` | 来源/情报/分类统计 |
| GET | `/api/intel/sources?q=&active=&limit=` | 来源池 |
| GET | `/api/playbook` | 外贸手册 skill 列表 |
| GET | `/api/playbook/:id` | 单个 skill 的步骤/红线/模板/测试矩阵 |
| POST | `/api/playbook/:id/run` | Skill Runner：传入 case context，返回结构化缺口/步骤/下一步 |
| GET | `/api/cases/:type/:id` | Case Context：company/quote/order 自动填充 |
| GET | `/api/compliance/overview` | 合规台账概览 + 到期提醒 |
| GET/POST | `/api/compliance/products`、`/reports`、`/audits` | 产品/测试报告/验厂台账 |
| POST | `/api/compliance/extract` | 上传 PDF/DOCX/TXT 抽取报告字段（扫描 PDF 自动 OCR） |
| POST | `/api/documents/export` | 生成 CI/PL/Booking/报关单 PDF |
| GET/POST | `/api/compliance/reminders`、`/run` | 到期提醒记录 / 手动触发 |
| POST | `/api/auth/login`、`/api/auth/logout` | 登录/退出；session cookie |
| GET | `/api/auth/me` | 当前用户/租户 |
| GET/POST | `/api/notes`、`/api/notes/:id` | 笔记 CRUD |
| GET/POST | `/api/calendar`、`/api/calendar/:id` | 日程 CRUD |
| GET/POST | `/api/products`、`/api/products/:id` | 现货商品 |
| GET/POST | `/api/oem-projects`、`/api/oem-projects/:id` | OEM 项目 |
| GET/POST | `/api/catalogs`、`/parse`、`/import` | 目录册/报价单解析与导入 |
| GET | `/api/model/status` | 当前模型 provider/是否配置 |
| POST | `/api/agent/draft` | 询盘回复/开发信/会议纪要草稿（云或本地） |
| POST | `/api/intel/sources/:id/toggle` | 启用/关闭来源，仅 admin |
| POST | `/api/intel/collect` | 采集活跃源，仅 admin |
| GET | `/api/companies` | 本地 GPI 索引搜索（`source=gpi_index`） |
| GET | `/api/gpi/status` | 索引数、源数、游标、最近同步 |
| POST | `/api/gpi/sync` | `{mode:"full"\|"incremental"}`；仅 admin |
| GET | `/api/companies/:id` | 公司 360（未解锁联系人脱敏） |
| POST | `/api/quote/simulate` | 纯计算，不写库 |

## 版本回滚

种子里的 `Q-2026-0149` 是 draft，有 v1（毛利 24.25%）和 v2（21.44%）。

- 打开报价 → 版本区点 v1 的 **恢复**；
- 确认后生成 v3，状态 `revising`，明细/价格/Incoterm 来自 v1；
- 旧版本和审批历史保留，新版本写 `restored_from: 1` 和 `quote.version_restored` 事件；
- 已有订单的报价（如 `Q-2026-0148`）会返回 409，不能直接回滚。

```bash
./tests/rollback.sh
```

```
ROLLBACK OK
```

## 闭环测试

```bash
cd ~/Documents/Harness/petinos/app
./tests/flow.sh
```

输出：

```
1) create low-margin quote (sales)
2) submit -> manager approval + high risk
3) sales cannot approve
4) manager approves step 1 -> finance step 2
5) finance approves step 2 -> approved + risk resolved
6) auto-approval >=24%
7) skill toggle
FLOW OK: Q-2026-XXXX
```

## 目录

```
app/
├── server.mjs          # BFF：核心只读 + PetInOS 扩展 + 模拟 PetIn 写 API
├── public/             # 功能控制台
├── tests/flow.sh       # 闭环测试
└── bin/start.sh
```

## 边界（重要）

- `petin_core` 仍然是唯一事实源；应用只通过 `petin_core.api_*` 函数写，真实环境替换为 PetIn REST。
- 只有 `quote-pro` 真正实现；看板/周报/风险技能是占位，不能运行。
- 角色切换是本地模拟（header + localStorage），不是认证；生产接 PetIn SSO。
- `explain` 是一次性本地模型调用，不是生产 Agent；生产要走 Model Gateway + 流式 + 成本记录。
- 云模型 key 未配置：`MODEL_PROVIDER=openai|anthropic` 返回 501。
- GPI 同步目前是 mock 源；真实接入后把源查询换成只读副本/API，增量换成 CDC。
- 没有删除报价接口；审批拒绝后状态为 `rejected`，不物理删除。

## 下一步

- 情报站 2,000 源的队列化采集（当前是服务内定时器 + 按需批次）。
- 把报价模拟接到完整 PetInOS 原型。
- 用 `quote_versions` 做版本 diff。
- 把审批角色接到真实 SSO/RBAC，而不是本地模拟切换。
- 接 GPI 只读副本同步 worker。
