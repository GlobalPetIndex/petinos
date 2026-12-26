# 一人公司 Agent 集群 · 扫描报告 + 架构规划 + 实施路线

> 目标：把 Scott 的五个站点（example.com / example.com / example.com / petinwholesale.com / podpaws.com）跑成「一人公司」，由 7 个 AI Agent 组成的集群协同运转。
> 落地载体：**PetInOS**（`~/Documents/Harness/petinos`）。
> 生成：2026-11-06（Asia/Shanghai）。

---

## 第一部分 · 电脑 AI 资产扫描报告

### 1.1 本地大模型（Ollama，`ollama list`）

| 模型 | 大小 | 定位建议（按 Agent 集群） |
|---|---|---|
| `qwen3.5:122b-a10b` | 81 GB | 旗舰：CEO 统筹 / 复杂推理 / 法务长文 |
| `gpt-oss:120b` | 65 GB | 备选旗舰，长上下文 |
| `deepseek-r1:70b` | 42 GB | 深度推理（报价/风控/索赔责任判断） |
| `qwen2.5vl:72b-q4_K_M` | 48 GB | 视觉理解：验货图、包装图、单证扫描 |
| `qwen3.5:35b-a3b` | 22 GB | 主力：客服/采购/市场日常（当前 PetInOS 默认） |
| `qwen3.6:35b-a3b` | 23 GB | 主力备选 |
| `qwen3.8:27b-mlx` | 18 GB | 轻量主力（MLX 加速） |
| `qwen3-coder-next` | 51 GB | 代码：产品设计/脚本生成 |
| `qwen3-local` / `gpt-4o` | 51 GB | 通用强模型 |
| `hy-mt2:30b` / `hy-mt2:7b` | 18/4.6 GB | 混元翻译：多语言询盘/回信翻译 |
| `junquan2k/Qwen2.5-VL-7B` | 16 GB | 轻量视觉 |
| `qwen2.5:7b` | 4.7 GB | 兜底/快速分类 |
| `bge-m3` | 1.2 GB | 嵌入检索（知识库 RAG） |
| `nomic-embed-text` | 274 MB | 轻量嵌入 |
| `gemini-3-flash-preview` | — | 未完成，忽略 |

### 1.2 AI 应用 / 工具

| 工具 | 位置/端口 | 在集群里的角色 |
|---|---|---|
| Ollama | `/Applications/Ollama.app`（serve 运行中） | 本地模型网关 |
| Comfy Desktop + `~/Documents/ComfyUI` | Python :7860 | **产品设计 Agent 的图像生成后端** |
| Open WebUI | Docker :3000 | 人用聊天面板（可选） |
| AnythingLLM / Chatbox | `/Applications` | 人用 RAG / 聊天客户端 |
| Qdrant | Docker :6333 | **向量库**（法务/市场知识库 RAG） |
| n8n | Docker（旧版 :5678 已停） | 工作流自动化（可选替代/补充） |
| Paperless-ngx | Docker :8000 | 单证/报告文档归档 |
| Apache Tika | Docker :9998 | 文档解析（报告/PDF 抽取） |
| DeepSeek Harness | 本 GUI :60853 | 开发/编排环境 |
| PetIn.app | `/Applications/PetIn.app` | example.com 桌面客户端 |
| Draw Things | `/Applications` | 本地 Stable Diffusion（轻量设计） |
| ego lite / WorkBuddy | `/Applications` | 浏览器自动化（市场/客服抓取） |
| ChatGPT / Claude / Grok Bot | `/Applications` | 云端强模型（按需，付费） |

### 1.3 运行态 / 数据服务（Docker）

| 服务 | 端口 | 用途 |
|---|---|---|
| petinos-sandbox-db (Postgres 16) | 127.0.0.1:55432 | PetInOS 沙箱主库 |
| ztm-zhaoming-db (Postgres) | 127.0.0.1:55433 | 其他项目库 |
| qdrant | 6333/6334 | 向量检索 |
| open-webui | 3000 | 聊天面板 |
| tika | 9998 | 文档解析 |
| paperless + postgres + redis | 8000 | 文档归档 |
| n8n | 5678 | 自动化（当前旧实例已停） |
| openstock-mongo | 27018 | ScottStock 库（非本集群） |
| 企业自托管组（gitea/vaultwarden/uptime-kuma/bookstack） | 3005-3007/8222 | 自托管基础设施 |

### 1.4 Python / 系统能力

- `torch 2.12 / transformers 4.57 / diffusers / comfyui-*` —— ComfyUI 图像生成可用
- `fastapi / openai / sentencepiece` —— 服务与模型接入
- `ffmpeg` —— 视频/语音（产品设计 Agent 的短视频）

### 1.5 结论：本地即可支撑整个集群，无需新增外部付费模型

- **推理**：Ollama 已有 122b/120b/70b/35b 多档，可按 Agent 分级路由。
- **视觉**：`qwen2.5vl:72b` + ComfyUI 出图，产品设计 Agent 有完整后端。
- **翻译**：`hy-mt2:30b` 覆盖客服多语言。
- **检索**：`bge-m3` + Qdrant 覆盖法务/市场知识库。
- **文档**：Tika + Paperless + 现有 OCR（pdftoppm+tesseract）。

---

## 第二部分 · PetInOS 现有 Agent 能力盘点（已具备，可直接复用）

PetInOS 的 `app/server.mjs` 已有一套**生产级单 Agent + 工具**基础设施：

- **工具注册表** `AGENT_TOOLS` + `agentTool()`：已注册 10 个工具
  - 读：`company_search` / `contact_find` / `suppression_check` / `quote_find` / `inbox_find` / `inbox_open` / `followup_due`
  - 写（登记→审批→执行）：`task_create` / `outreach_draft` / `inbox_reply_draft`
- **多步循环** `agentRun(who, goal, {tools, maxSteps, tokenBudget, history})`：模型连续调工具直到给结论；`opts.tools` 已支持**工具白名单**。
- **多轮会话** `agentThreadNew/List/Get/Say` + `agent_threads` / `agent_thread_msgs` 表。
- **写操作闸门**：写类工具只登记到 `agent_approvals`，人工 `approve/reject` 后才真正执行（`agentDecide`，三笔独立事务防污染）。
- **记账** `agent_runs`：每次调用记 token/tool_calls/cost。
- **邮件收件巡航**（客服 Agent 的现成底座）：`inbox` 分类（inquiry/quote_reply/complaint/payment/logistics/spam/bounce）→ 风险评分 → `inbox_reply_draft` 草拟 → 退信抑制名单 → 发送闸门。
- **自动化任务** `automation_jobs`：`daily_prospecting` / `followup_scan` / `agent_goal` 定时执行。
- **供应商服务** `suppliers/supplier-service.mjs`（44KB）：供应商/采购单/订单/付款。
- **情报采集** `intel/collector.mjs`：2,000 源池、采集、预检、隔离。
- **汇率** `lib/fx.mjs` + `frankfurter`（财务 Agent 底座）。
- **HS 编码** `lib/hs-code.mjs` + **GEO 可见度** `lib/geo-*.mjs`。
- **外贸 24 技能** `knowledge/foreign-trade/playbook.json`：询盘/背调/报价/测试认证/验厂/单证/付款风控/索赔/展会等，每个都是可执行 SOP + 检查表 + 红线。

**关键缺口**：现有 Agent 是「一个通用执行助理」，没有**角色名册**（7 个 Agent 各司其职的元数据）、没有**角色化 system prompt**、没有**CEO 编排器**（把一个目标拆给多个领域 Agent 再汇总）。这正是第一刀要补的。

---

## 第三部分 · 一人公司 Agent 集群架构

### 3.1 七个 Agent 与五个站点

```
                        ┌─────────────────────────────┐
                        │   CEO Agent（统筹全局）       │
                        │  拆目标 → 分派 → 汇总 → 决策  │
                        └──────────────┬──────────────┘
          ┌────────────┬────────────┬───┴───┬────────────┬────────────┐
          ▼            ▼            ▼       ▼            ▼            ▼
      市场 Agent    客服 Agent   采购 Agent  财务 Agent   法务 Agent   产品设计 Agent
     情报/调研      邮箱/询盘    供应商/生产  成本/收汇     海外公司/    产品/视觉
                                /出货        结汇/风控     进出口政策
```

| Agent | id | 职责 | 现有底座 | 主要工具/数据 |
|---|---|---|---|---|
| CEO 统筹 | `ceo` | 拆解目标、分派、汇总、拍板 | `agentRun` + `automation agent_goal` | `delegate` + 全量读工具 + 审批收件箱 |
| 市场情报 | `market` | 全球宠物市场情报收集 | `intel/collector.mjs` + 98k GPI 企业库 | `company_search`/`contact_find` + 情报流 + GEO |
| 客服 | `service` | 邮箱、网站咨询、询盘回复 | 收件巡航 + `inbox_*` | `inbox_find`/`inbox_open`/`inbox_reply_draft` |
| 采购 | `procurement` | 供应商联系/开发、生产进度、出货安排 | `supplier-service.mjs` + orders/shipments | 供应商/采购单/生产/出货 + `task_create` |
| 财务 | `finance` | 成本、出口、收汇结汇、封控 | `lib/fx.mjs` + receivables + 中信保 skill | `quote_find`(毛利) + 汇率 + 应收/结汇/风控 |
| 法务 | `legal` | 海外公司、进出口政策 | `hs-code.mjs` + 合规台账 | HS/政策 RAG + 合规红线 |
| 产品设计 | `design` | 产品设计、视觉风格 | ComfyUI + 品牌资产 + pet-content-pipeline | 图像生成 + 设计知识 + 视觉规范 |

### 3.2 五站点归属

| 站点 | 定位 | 主责 Agent |
|---|---|---|
| **example.com** | 宠物行业企业/情报索引（媒体+数据） | 市场 + CEO |
| **example.com** | PetInOS 平台/操作系统本体（SaaS+中台） | CEO（所有 Agent 在此运行） |
| **example.com** | 零售/品牌店 | 客服 + 市场 + 产品设计 |
| **petinwholesale.com** | 批发 B2B | 采购 + 财务 + 客服 |
| **podpaws.com** | 独立品牌线 | 产品设计 + 市场 + 客服 |

### 3.3 核心机制（复用 + 新增）

1. **角色名册 `AGENT_ROSTER`**（新增）：7 个 Agent 的 `id/name/description/tools/system/model`。
2. **角色化 system prompt**（新增）：`agentSystem()` 按角色生成，各自的口吻、红线、SLA。
3. **工具白名单**（已有能力，接上名册）：`agentSchemas(only)` 按 Agent 只暴露它的工具。
4. **CEO 编排 `delegate`**（新增工具）：CEO 把子目标分派给领域 Agent，领域 Agent 用自己的角色 + 白名单跑，结论回传，CEO 汇总。**递归深度=1**，领域 Agent 不能再 delegate（防环、防账单爆炸）。
5. **写操作闸门**（已有）：所有 Agent 的写操作一律登记 → 人工审批 → 执行。CEO 也不例外。
6. **证据闸门**（已有 + 强化）：不编价格/认证/政策，缺的标 `[待确认]`。

### 3.4 模型分级路由（按本地 Ollama 资产）

| Agent | 默认模型 | 说明 |
|---|---|---|
| CEO | `qwen3.5:122b-a10b` 或云端 `deepseek-chat` | 复杂编排，偶尔用 |
| 市场/客服/采购 | `qwen3.5:35b-a3b` | 日常主力（现默认） |
| 财务/法务 | `deepseek-r1:70b` 或 35b | 推理/合规长文 |
| 产品设计（文生图） | ComfyUI（zimage/Flux 类）+ `qwen3-coder-next` 出提示词 | 本地图像 |
| 翻译 | `hy-mt2:30b` | 客服多语言 |
| 嵌入 | `bge-m3` | 知识库 RAG |

---

## 第四部分 · 实施路线（切片，一次一个可验收）

| 切片 | 内容 | 验收 |
|---|---|---|
| **S1（本次）** | Agent 名册 `roster.json` + `lib/agent-roster.mjs` + `/api/agent/roster` + `agentRun` 角色化 + CEO `delegate` 编排器 + 前端名册切换 | 终端里 7 个 Agent 可见、可切换；CEO 能把任务分派给领域 Agent 并汇总；写操作仍走审批 |
| S2 | 市场 Agent：情报流/市场简报工具 + 定时市场晨报 | 一句「今早宠物市场有什么」→ 结构化简报 |
| S3 | 客服 Agent：接真实邮箱 IMAP/SMTP + 网站咨询表单 | 询盘 24h 首响草稿 + 人工发送闸门 |
| S4 | 采购 Agent：供应商/生产进度/出货工具（把 supplier-service 暴露为 agent 工具） | 「查 XX 订单生产进度」→ 结构化进度 + 出货安排 |
| S5 | 财务 Agent：成本/收汇结汇/中信保风控工具（接 fx + receivables） | 「本月收汇/逾期/风控」→ 结构化报表 |
| S6 | 法务 Agent：海外公司/进出口政策知识库（RAG，Qdrant + bge-m3）+ HS 工具 | 「XX 产品出口德国要什么」→ 带来源的政策/HS 结论 |
| S7 | 产品设计 Agent：接 ComfyUI 文生图 + 视觉规范知识库 | 「给 podpaws 出一张 XX 主图」→ 本地出图 + 风格一致 |
| S8 | CEO 日常自动巡航：晨会目标 → 各 Agent 并行出简报 → CEO 汇总成「今日一页」 | 每天早上一页公司日报 |

> 原则（沿用 PetInOS 既有纪律）：一次只交付一个可验收切片；写操作一律闸门；证据不足不承诺；Agent 只依据工具返回说话。

---

## 第五部分 · 第一刀（S1）实施细节

### 5.1 新增文件

```
petinos/
├── knowledge/agents/roster.json      # 7 个 Agent 名册定义
├── app/lib/agent-roster.mjs          # 加载/角色化 prompt/白名单/公开视图
└── app/tests/agent-roster.sh         # 验收脚本
```

### 5.2 改动文件

- `app/server.mjs`：
  - import `agent-roster.mjs`
  - `agentSystem()` 支持按角色生成（加 `agentId` 参数）
  - `agentRun()` 支持 `opts.agent`（角色 → system prompt + 工具白名单）
  - 注册 `delegate` 工具（CEO 编排，递归深度=1）
  - 新增 `GET /api/agent/roster`
  - `agentThreadSay/agentThreadNew` 支持绑定 Agent 角色
- `app/public/app.js` + `index.html`：Agent 终端加名册选择（7 个 Agent 头像/名称切换）

### 5.3 验收标准

1. `GET /api/agent/roster` 返回 7 个 Agent（id/name/description/tools）。
2. 指定 `agent: "market"` 跑 `agentRun`，模型只见市场工具、用市场口吻回答。
3. CEO `delegate` 到领域 Agent：`/api/agent/run` 传 `agent: "ceo"` + 目标，返回 `final` 汇总 + `steps` 含 delegate 轨迹。
4. 写操作（如 `task_create`/`outreach_draft`）仍进入 `agent_approvals` 待审批，不会自动执行。
5. `./tests/agent-roster.sh` 输出 `AGENT ROSTER OK`。
