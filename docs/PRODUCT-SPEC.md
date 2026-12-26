# PetInOS 产品设计说明书 v0.9

> 一句话：**PetInOS 是宠物外贸企业的"操作系统"——把 GPI 的企业数据、十站外贸流程、Agent 和可安装技能，装进同一个端云同权的记录系统。**
>
> 配套原型：`../prototype/index.html`（本地静态原型，非真实数据）
> 接入/沙箱/回滚：`../docs/INTEGRATION-SANDBOX.md`（GPI 三种接入方式对比、PetIn 复用、沙箱已落地）

---

## 1. 产品定位

### 1.1 不是什么

- 不是"又一个 AI 聊天框"。
- 不是"把 CRM、报价、单证、船务拼在一起的菜单"。
- 不是"云端 SaaS + 一个弱桌面壳"。

### 1.2 是什么

PetInOS 由四层组成：

```
┌─────────────────────────────────────────────────────┐
│ 工作台 UI：Today / 商机 / 客户 / 报价 / 订单 / 单证 / 技能 │
├─────────────────────────────────────────────────────┤
│ Agent 终端：一个入口，按上下文调技能、查证据、执行动作     │
├─────────────────────────────────────────────────────┤
│ 领域引擎：Trade Graph + 状态机 + 报价/单证/CBM/评分规则  │
├─────────────────────────────────────────────────────┤
│ 数据底座：GPI 企业库（内嵌）+ PetIn 业务库 + 本地索引     │
└─────────────────────────────────────────────────────┘
```

### 1.3 三个不可妥协的原则

1. **端 & 云同权**：桌面端和云端是同一套能力、同一份数据、同一套权限；云端不是"阉割版"，桌面端也不是"缓存壳"。
2. **GPI 内嵌**：111k 企业库不是外链，而是 PetInOS 的本地索引；离线也能搜、能筛、能评分。
3. **证据优先**：每个数字带来源等级（L0–L3），每个 Agent 结论能展开证据，每个写动作有审批。

---

## 2. 用户与角色

### 2.1 目标客户

| 客户类型 | 规模 | 核心痛点 | PetInOS 的价值 |
|---|---|---|---|
| 小型宠物工厂 | 10–50 人 | 没有海外销售团队，靠展会/平台 | GPI 找买家 + 报价 + 单证一条龙 |
| 贸易公司 | 5–30 人 | 多供应商、多币种、Excel 满天飞 | 统一 Trade Graph，报价/订单/单证同源 |
| SOHO 外贸 | 1–5 人 | 一个人干所有事 | Today 告诉今天做什么，Agent 代劳 |
| 小型零售商 | 1–20 人 | 找货、比价、算落地成本 | GPI 供应商 + 商品推荐 + 报价对比 |

### 2.2 角色与权限

| 能力 | Owner | Sales | Merchandiser | Docs | Finance | Admin | Agent |
|---|---|---|---|---|---|---|---|
| 查看 GPI 企业库 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓（只读） |
| 解锁联系人 | ✓ | ✓ | — | — | — | ✓ | 需审批 |
| 建线索/商机 | ✓ | ✓ | — | — | — | ✓ | ✓（草稿） |
| 编辑报价 | ✓ | ✓ | 只读 | 只读 | 只读 | — | 草稿 |
| 审批报价/折扣 | ✓ | 限额内 | — | — | ✓（毛利例外） | — | — |
| 外发邮件 | ✓ | ✓ | — | — | — | — | 草稿，需人发 |
| 订单/生产 | ✓ | 只读 | ✓ | 只读 | 只读 | — | 草稿 |
| 单证签发 | ✓ | — | 校验 | ✓ | — | — | 生成，需人签 |
| 技能安装/权限 | ✓ | — | — | — | — | ✓ | — |
| 审计日志 | ✓ | 本人 | 本人 | 本人 | 本人 | ✓ | 全量 |

> Agent 永远是"有边界的服务账号"：它能读什么、写什么、能不能外发，由租户策略和技能 manifest 双重限制。

### 2.3 关键用户旅程

**Sales · 从 GPI 到首版报价（目标 < 10 分钟）**

1. 在 Today 点"找新买家"，Agent 用 GPI 搜索 + 评分给出 10 家。
2. 选 3 家转线索，自动生成 Account brief（带证据）。
3. 打开一家，点"新建报价"，选 4 个 SKU，填数量/目标价。
4. 报价引擎算成本/毛利/版本；低于底线时提示审批。
5. 生成英文报价邮件草稿，Sales 改两句，审批后发出。

**Merchandiser · 订单到出运（目标 0 张手工表）**

1. 报价赢单 → 一键转 PO/PI，订单行 = 报价行。
2. 生产里程碑在看板上推进；延期自动进入风险中心。
3. 单证从订单快照生成；PL 出现价格直接拦截。
4. 装柜方案自动算 CBM/柜型；订舱信息回填船务。
5. 客户/老板在 Today 看到"本周哪些单会晚"。

**Owner · 每天 10 分钟**

1. Today 只显示 5–7 个动作，按金额×紧迫度×风险排序。
2. Agent 简报用三句话讲清"今天最该做什么、为什么"。
3. 风险中心按红/黄/绿分级，点开就是证据和责任人。
4. 报表看 pipeline、毛利、准时交付、单证错误率。

---

## 3. 核心概念

| 概念 | 定义 |
|---|---|
| **Trade Graph** | 以 `opportunity` 为聚合根，串起 company/contact/inquiry/quote/sample/order/production/document/shipment/event 的图 |
| **Case** | 一次完整的贸易机会（= opportunity），所有产物挂在 Case 下 |
| **Evidence** | 证据记录：字段、值、来源、来源等级、观察时间、置信度 |
| **Event** | 追加写的事件日志：谁在什么时候改了什么 |
| **Approval** | 审批闸门：外发 / 价格 / 承诺 / 单证 |
| **Skill** | 可安装的能力包：提示词 + 工具 + 权限 + UI 插槽 + 触发器 |
| **Agent Run** | 一次 Agent 执行：prompt 版本、工具调用、证据、token、成本、结果 |

### 3.1 证据等级

| 等级 | 来源 | 可用于 |
|---|---|---|
| L0 | GPI 目录/公开网页 | 线索发现、参考，不可用于报价承诺 |
| L1 | 平台验证（verified/audit） | 初筛、风险参考 |
| L2 | 供应商当前确认（邮件/聊天/报价单） | 报价成本、交期 |
| L3 | 订单/单据/提单 | 单证、财务、索赔 |

**硬规则**：报价成本、交期必须 L2+；单证必须 L3 或人工确认；没有证据显示"待确认"。

### 3.2 状态机（摘要）

```
lead: new → qualified → contacted → replied → opportunity → lost
opportunity: discovery → quoting → sampling → negotiating → won/lost
quote: draft → review → sent → revised → accepted/expired
sample: requested → approved → producing → shipped → received → feedback
order: draft → confirmed → deposit_paid → in_production → qc → shipped → delivered
shipment: planning → booked → stuffed → departed → arrived → cleared → delivered
document: draft → generated → checked → approved → sent → archived
```

---

## 4. 信息架构

### 4.1 主导航

```
今天（Today）
商机（Pipeline）
客户（Accounts）
报价（Quotes）
订单与生产（Orders & Production）
单证（Documents）
船务（Shipments）
报表（Reports）
风险（Risk）
技能（Skills）
设置（Settings）
```

### 4.2 全局元素

- **顶部全局搜索**：公司 / 商机 / 报价 / 订单 / 单证；`⌘K` 命令面板。
- **Ask PetIn**：右侧 Agent 抽屉，永远带着当前实体上下文。
- **同步状态**：端/云最后同步时间、冲突数。
- **通知**：审批、风险、客户动作。
- **工作区切换**：GPI / JustForPetStore / 多公司。

### 4.3 页面清单（原型已覆盖）

| 页面 | 原型 | 说明 |
|---|---|---|
| Today | ✓ | 动作队列、Agent 简报、风险雷达、漏斗、动态 |
| Pipeline | ✓ | 五列看板、筛选、金额、评分、下一步 |
| Account 360 | ✓ | 公司概览、证据、缺失字段、时间线、联系人、推荐 SKU |
| Quote Studio | ✓ | 明细、成本拆解、毛利、版本、审批链 |
| Orders | ✓ | 生产进度、里程碑、风险、单证状态 |
| Documents | ✓ | 单证列表、PI 预览、校验规则 |
| Skills | ✓ | 已安装/市场、权限模型、安装 |
| Agent drawer | ✓ | 上下文、对话、工具轨迹、建议 |
| 船务/报表/风险中心 | 待展开 | 见路线图 |

---

## 5. 功能规格

### 5.1 今天（Today）

**目标**：让用户每天打开就知道"现在做什么"。

组成：

1. **KPI 条**：待跟进、报价中、生产中、本月回款。
2. **动作队列**：5–7 张卡，每张包含：动作、对象、金额、截止、理由、按钮。
3. **Agent 简报**：三句话总结 + 证据 chips + 展开。
4. **风险雷达**：红/黄，按影响金额×时间排序。
5. **漏斗 + 动态**：本月转化、客户/供应商最新动作。

**排序算法**：

```
priority = 0.35 * urgency + 0.25 * amount_norm + 0.20 * risk + 0.20 * win_probability
```

- `urgency`：距离截止小时数、是否超 SLA。
- `amount_norm`：金额分位。
- `risk`：延期/单证阻塞/毛利/付款。
- `win_probability`：阶段 + 历史 + 客户行为。

**规则**：

- 同一对象最多 1 张卡；避免"报价审批"和"报价跟进"重复。
- 完成/忽略后当天不再出现，除非状态变化。
- 每条动作必须能一键跳到对象页。

### 5.2 GPI 商机雷达（内嵌企业库）

**目标**：把 111k 企业库变成可执行的线索，而不是一个搜索框。

功能：

- 全文搜索 + 结构化筛选：品类、国家/地区、business type、规模、认证、private label、trust score、是否 verified。
- 保存搜索（"美国狗绳零售商，11–50 人，未联系"）。
- 结果表：公司、国家、类目、规模、评分、证据等级、最近更新、动作。
- 批量：加入线索池、分配给销售、导出（受 entitlement 限制）。
- 公司 360：GPI 字段 + 证据 + 缺失字段 + 联系人解锁。
- **线索评分**：fit / intent / reachability / risk 四维，输出分数 + 理由 + 证据。
- **联系人解锁**：显示成本/额度；解锁写审计；未解锁只显示脱敏信息。

数据规则：

- 公司/产品/品牌以 `gpi_id` 为主键；本地缓存增量同步。
- 目录字段标 L0/L1；供应商确认后才升 L2。
- 每个结果带 `observed_at` 和 `freshness`（30/90/180 天）。
- 不提供"全库导出"；按租户权益限流。

### 5.3 客户 360（Account）

模块：

1. **头部**：公司名、国家、类型、规模、GPI verified、评分、负责人。
2. **概览**：GPI ID、业务类型、主营品类、年营收、出口市场、认证；每项带证据等级。
3. **缺失字段**：明确列出"不知道什么"，一键让 Agent 去问。
4. **联系人**：姓名/职位/邮箱/WhatsApp/解锁状态；决策人标记。
5. **时间线**：询盘/报价/样品/订单/邮件/打开行为。
6. **推荐 SKU**：按品类、MOQ、价格带、认证匹配；带理由和缺口。
7. **下一步最佳动作**：Agent 给出 1–2 个动作 + 依据。

### 5.4 商机 / Pipeline

- 五阶段看板 + 列表视图。
- 卡片：公司、国家、金额、阶段、评分、下一步、风险、负责人。
- 阶段迁移规则：报价前必须有询盘/需求；样品前必须有报价；赢单前必须有 PO/PI。
- 停滞检测：7/14/30 天无动作 → 风险中心。
- 赢单/丢单原因必填（价格/交期/认证/付款/关系/其他）。
- 金额加权：`amount × stage_probability`。

### 5.5 询盘 Inbox

- 渠道：邮箱（IMAP/Gmail/Outlook）、WhatsApp、网站表单、GPI RFQ。
- 邮件 → 询盘：抽取产品、数量、目标价、Incoterm、目的国、认证、交期。
- 自动去重：同一客户/线程合并；同一公司多联系人合并。
- 生成 `requirement`，缺失字段标红，Agent 生成澄清邮件。
- 一键转商机/报价。

### 5.6 报价 Studio

**布局**：左明细、右成本/版本/审批。

功能：

- 行项目：SKU、数量、单位成本、单价、小计、毛利。
- 成本拆解：EXW、包装、国内运输、报关、海运、保险、关税、银行费、汇率缓冲、毛利。
- Incoterm 切换：EXW/FOB/CFR/CIF/DDP；DDP 缺关税数据时禁止。
- 多币种：报价币种 + 结算币种 + 汇率快照。
- 版本：每次修改生成新版本；记录成本/汇率/运费/规则快照。
- 毛利护栏：低于底线/目标触发审批；折扣超限升级。
- 审批链：Sales → Manager → Finance（例外）。
- 输出：PDF 报价单、邮件草稿、PI 草稿。
- Agent：解释成本、模拟降价、比较版本、生成英文说明。

**报价公式**：

```
unit_price = (EXW + packaging + inland + export + freight_alloc + insurance + duty + bank + fx_buffer) / (1 - margin)
```

所有输入带有效期；过期自动标黄。

### 5.7 样品

- 样品单：SKU、数量、寄送地址、快递、单号、费用、是否收费。
- 状态：申请 → 批准 → 生产 → 寄出 → 签收 → 反馈 → 通过/拒绝。
- 照片/视频挂到 SKU；客户反馈结构化（质量/颜色/尺寸/包装/交期）。
- 超时未反馈 → 提醒；样品转订单 → 关联报价。

### 5.8 订单与生产

- 报价赢单 → 一键转订单：行项目、价格、条款、单证全部继承。
- PO/PI 双向：客户 PO 上传/解析，PI 从订单生成。
- 生产里程碑：合同、定金、原料、染色/加工、缝制、QC、订舱、ETD。
- 每个里程碑：计划/实际/负责人/证据（照片、报告）。
- 延期：自动算影响（ETD、客户承诺、空运成本），进风险中心。
- QC：AQL、验货报告、照片、整改项。
- 产能/排产：工厂/产线/工位（v1 可先不做）。

### 5.9 单证

类型：PI、CI、PL、Booking、CO、报关单、提单确认。

规则：

- 所有字段来自订单快照；不允许手改金额（除审批）。
- 校验器：总价=Σ行、PL 无价格、CI HS 完整、Incoterm 一致、毛净重关系、箱数=数量/每箱。
- 版本 + 审批 + 归档（PDF + 字段 JSON + 校验结果）。
- 模板：按国家/客户/Incoterm；支持中英双语。
- 与船务联动：Booking 柜型/港口/ETD 必须与 PL/CI 一致。

### 5.10 船务

- 装柜：箱规、CBM、毛重、柜型（20GP/40GP/40HQ）、利用率、方案对比。
- 订舱：货代、船司、SO、截关/截港、ETD/ETA。
- 跟踪：离港/到港/清关/派送；异常（甩柜、延误、查验）进风险。
- 单证：Booking、提单确认、报关资料。
- 成本：海运费、附加费、保险、目的港费用；回填报价实际成本。

### 5.11 风险中心

| 风险 | 规则 | 级别 |
|---|---|---|
| 交付延期 | 里程碑晚于计划 ≥1 天；ETD 距今天 ≤7 天且未订舱 | 高/中 |
| 单证阻塞 | PL/CI 校验失败；REACH/认证缺失 | 高 |
| 毛利 | 报价/订单毛利 < 底线 | 高 |
| 运费/汇率 | 报价依赖的运费/汇率过期 | 中 |
| 付款 | 定金/尾款逾期；客户信用异常 | 高 |
| 数据新鲜度 | GPI/供应商字段 >180 天未更新 | 低 |
| 合规 | 目的国认证/制裁/出口管制 | 高 |

每条风险：对象、原因、影响金额/交期、责任人、建议动作、SLA、状态。

### 5.12 报表

- Pipeline：阶段、金额、加权、转化率、停滞。
- 报价：数量、赢率、平均折扣、毛利分布、版本修改率。
- 订单：在产、延期、OTD、产能。
- 单证：错误率、退单、签发时长。
- 客户：复购、RFQ 响应、流失。
- 技能报表：订单进度周报、风险周报、销售日报（由技能生成）。

### 5.13 技能平台

**技能类型**：

| 类型 | 例子 | 形态 |
|---|---|---|
| Action Skill | 报价助手、单证校验 | 按钮/命令，执行一个任务 |
| Board Skill | 看板管家 | 改变看板视图/排序/分组 |
| Report Skill | 订单进度周报 | 定时生成报表/邮件 |
| Alert Skill | 交付风险预警 | 监听事件，触发通知 |
| Connector Skill | 汇率、货代、邮箱 | 接外部系统 |
| Agent Skill | GPI 商机雷达 | 给 Agent 增加工具与提示 |

**Manifest 示例**：

```json
{
  "id": "quote-pro",
  "name": "报价助手",
  "version": "2.3.0",
  "runtime": "hybrid",
  "permissions": {
    "read": ["company", "product", "quote"],
    "write": ["quote.draft"],
    "external": []
  },
  "triggers": [
    { "type": "command", "value": "/quote" },
    { "type": "event", "value": "inquiry.created" }
  ],
  "tools": ["quote.compute", "catalog.match", "fx.snapshot"],
  "ui": [{ "slot": "quote.sidebar", "component": "quote-breakdown" }],
  "model": { "tier": "reasoning", "maxCostCents": 40 }
}
```

**生命周期**：

```
草稿 → 审核/签名 → 安装 → 授权（读/写/外发）→ 配置 → 试运行 → 启用 → 升级/回滚
```

**治理**：

- 技能必须声明权限；安装时逐项授权。
- 写操作默认走审批；外发默认关闭。
- 试运行在沙箱数据上跑，输出 diff。
- 版本锁定 + 签名；企业可只允许官方/私有市场。
- 所有技能调用写审计（谁、何时、输入、输出、成本）。

**首批技能**：

1. 报价助手（成本/毛利/版本/解释）
2. 看板管家（阶段/停滞/下一步）
3. 订单进度周报（自动生成 + 邮件）
4. 交付风险预警（里程碑/订舱/单证）
5. GPI 商机雷达（搜索/评分/转线索）
6. 单证校验官（PI/CI/PL/Booking）
7. 汇率对冲提醒
8. 展会线索扫描

### 5.14 Agent 终端

**入口**：

- 顶部 Ask PetIn（全局）。
- 每个对象页右侧抽屉（带上下文）。
- `⌘K` 命令面板（搜索 + 命令 + Agent）。
- 技能按钮（"让 Agent 解释"）。

**能力**：

- 读当前对象 + 关联证据。
- 调技能工具（报价、GPI 搜索、单证校验、生产查询）。
- 生成草稿（邮件、brief、报价说明、周报）。
- 发起审批，而不是直接执行高风险动作。

**交互**：

- 回答必须带证据 chips；点开看来源。
- 工具调用显示步骤/耗时/结果摘要。
- 写操作显示 diff + 审批按钮。
- 失败时给出原因和下一步，不假装成功。

### 5.15 设置 / 团队 / 权益

- 公司信息、品牌、Logo、默认币种/语言/时区。
- 团队与角色、坐席、邀请。
- 权益：GPI 套餐、PetIn 功能、技能市场、AI 额度。
- 数据源：GPI 同步、邮箱、WhatsApp、货代、汇率。
- 安全：设备、会话、审计、导出限制。
- 端云同步：设备列表、冲突、离线策略。

---

## 6. 端 & 云同权架构

### 6.1 拓扑

```
┌──────────────── Cloud ────────────────┐      ┌──────── Edge / Desktop ────────┐
│ Auth / Tenancy / Entitlements         │      │ PetInOS Desktop (Tauri/Electron)│
│ Sync service (event log)              │◄────►│ Local service (Node)            │
│ GPI snapshot + delta                  │ sync │ SQLite + FTS5 + vector index    │
│ Model gateway (cloud LLM)             │      │ Agent runtime + MCP tools       │
│ Skill registry / signing              │      │ Local OCR / local model         │
│ Audit / approvals                     │      │ Offline queue                   │
└───────────────────────────────────────┘      └─────────────────────────────────┘
```

### 6.2 "同权"的定义

| 能力 | 云端 Web | 桌面端 | 说明 |
|---|---|---|---|
| 全部业务模块 | ✓ | ✓ | 同一套前端代码 + feature flags |
| GPI 搜索 | ✓ | ✓（本地索引，离线） | 桌面更快 |
| 报价计算 | ✓ | ✓（本地确定性引擎） | 离线可算 |
| 单证生成/校验 | ✓ | ✓ | 模板本地缓存 |
| Agent | ✓（云模型） | ✓（云模型 + 本地模型降级） | 同一套 skill |
| 技能安装 | ✓ | ✓ | 同步安装 |
| 审批 | ✓ | ✓（在线）/ 离线待提交 | 高风险必须在线 |
| 审计 | ✓ | 本地队列 → 云 | 不丢 |

### 6.3 同步协议

- **操作日志**：每次写产生 `op`（entity, field, value, actor, base_version, timestamp）。
- **版本**：每实体 `version`；字段级 LWW，文档/金额/审批服务端权威。
- **冲突**：金额、单证、审批冲突不自动合并 → 冲突收件箱，人工选。
- **离线**：读全量缓存；写排队；报价可离线算，但发送/审批需在线。
- **加密**：本地 SQLCipher；设备密钥；远程擦除。

### 6.4 数据驻留

- 中国租户：云模型走境内网关；GPI 数据本地优先。
- 海外租户：可选区域。
- 桌面端可完全离线使用 GPI 索引与本地模型。

---

## 7. GPI 企业库内嵌

### 7.1 数据面

- 111k 公司、产品、品牌、国家/地区、认证、RFQ/leads。
- 主键：`gpi_id`；公司/产品/品牌/国家分表。
- 字段：名称、国家、城市、类型、类目、规模、营收、主营、出口市场、认证、trust score、verified、联系人（gated）。
- 增量：`updated_at` 游标；每日快照 + 每小时 delta。

### 7.2 本地索引

- SQLite FTS5：名称/主营/类目/国家。
- 向量：bge-m3（本地）用于语义搜索/推荐。
- 体积：公司文本索引约 1–2 GB；可按租户裁剪国家/类目。
- 性能：搜索 P95 < 50ms（本地）。

### 7.3 权益与合规

- 联系人解锁按 GPI entitlement 扣减；审计。
- 禁止全库导出；批量导出需企业版授权 + 水印。
- 数据版本/日期展示；过期标记。
- 目录数据不得当作供应商报盘（L0）。

---

## 8. 数据模型（核心表）

```sql
organization(id, name, plan, seats, currency, locale)
user(id, org_id, email, name, role, status)
company(id, org_id, gpi_id, name, country, city, type, categories, employees,
        revenue, verified, trust_score, freshness_at)
contact(id, company_id, name, title, email, whatsapp, source, unlocked_at)
lead(id, org_id, company_id, contact_id, score, reason, status, owner_id)
opportunity(id, org_id, company_id, stage, amount, currency, owner_id, next_action_at)
inquiry(id, opportunity_id, channel, raw_text, requirements_json, received_at)
quote(id, opportunity_id, version, incoterm, currency, status, margin_pct,
      valid_until, cost_snapshot_json, created_by)
quote_line(id, quote_id, sku, qty, unit_cost, unit_price, breakdown_json)
sample(id, opportunity_id, sku, status, courier, tracking_no, feedback_json)
order(id, opportunity_id, po_no, pi_no, status, amount, currency, payment_terms)
order_line(id, order_id, sku, qty, unit_price)
production(id, order_id, factory, start_at, due_at, progress, milestones_json)
shipment(id, order_id, mode, container_type, booking_no, etd, eta, status)
document(id, order_id, type, version, status, file_key, fields_json, checks_json)
evidence(id, entity_type, entity_id, field, value, source, source_url,
         authority, observed_at)
event(id, org_id, aggregate_type, aggregate_id, type, payload, actor, created_at)
approval(id, entity_type, entity_id, gate, status, requested_by, approved_by)
skill(id, org_id, name, version, manifest_json, status, installed_by)
agent_run(id, org_id, skill_id, context_json, prompt_version, tokens, cost,
          tool_calls_json, output, status)
```

索引：`company(gpi_id)`, `company(country, categories)`, `opportunity(stage, owner)`, `document(order_id, type)`, `event(aggregate_id, created_at)`.

---

## 9. 关键流程

### 9.1 GPI → 线索 → 报价

```
用户：找美国狗绳零售商
  → Agent: gpi.search_companies(query, country, type)
  → 结果 + 评分 + 证据
  → 用户选 3 家 → crm.upsert_lead
  → Agent 生成 Account brief（读 company + 历史 + 品类）
  → 用户：新建报价 → 选 SKU/数量
  → quote.compute（成本/运费/汇率/毛利）
  → 低于底线 → approval.request
  → 审批 → email.draft → 人工发送
  → quote.status=sent，写 event
```

### 9.2 报价 → 订单 → 单证

```
quote accepted
  → order.create_from_quote（行项目/条款/单证继承）
  → PI 生成（L3 快照）
  → 定金 → production.start
  → 里程碑更新 → 风险监控
  → PL/CI 生成 → docs.validate
  → 阻塞项（REACH/HS）→ 风险中心
  → 审批 → 签发 → 归档
  → container.plan → booking → shipment
```

### 9.3 技能安装

```
市场/上传 → 解析 manifest → 展示权限 → 管理员授权
  → 沙箱试运行（sample data）→ diff
  → 启用 → 记录版本/签名 → 审计
```

---

## 10. 界面设计

### 10.1 品牌与设计语言

- 名称：**PetInOS**；副标 `TRADE OPERATING SYSTEM`。
- 气质：贸易台、纸张、数据密度；不是"赛博聊天"。
- 主色：深绿 `#0F6B57`（PetIn 绿）、沙色背景 `#F4F1E9`、琥珀 `#C98A2E`、警示红 `#B4453C`、墨色 `#15211C`。
- 字体：系统字体；数字用 tabular-nums；代码/编号用 SF Mono。
- 圆角：8–13px；阴影很轻；边框 1px 暖灰。
- 图标：线性 1.7px；不用大面积插画。

### 10.2 布局

- 左侧 248px 深色导航；顶部 62px；内容 12 列栅格；右侧 Agent 抽屉 400px。
- 页面最大宽度 1400px；数据表优先，卡片只用于 Today/看板。
- 关键数字大、说明小；每屏只允许一个主 CTA。

### 10.3 组件

| 组件 | 用途 |
|---|---|
| KPI 卡 | 4 个一组，带趋势/风险角标 |
| 动作卡 | Today 的待办，含理由/截止/按钮 |
| 证据徽章 | L0/L1/L2/L3 + 来源 tooltip |
| 风险条 | 红/黄/绿，对象+影响+SLA |
| 审批条 | 审批人/状态/差异 |
| 数据表 | 报价/订单/单证；右对齐数字 |
| 看板卡 | 商机；金额/评分/下一步 |
| 技能卡 | 安装/启停/权限 |
| Agent 抽屉 | 上下文/对话/工具轨迹/审批 |
| 命令面板 | ⌘K 搜索+命令+Agent |

### 10.4 原型

打开 `../prototype/index.html`，可交互：

- 左侧切换 Today / 商机 / 客户 / 报价 / 订单 / 单证 / 技能。
- 报价数量/单价修改，实时重算总额/毛利。
- 点"请求审批"改变状态。
- 点 Ask PetIn / 快捷按钮，打开 Agent 并生成回复。
- ⌘K 打开命令面板。
- 技能可启停/安装。

原型截图：`../screenshots/`。

---

## 11. 非功能要求

| 维度 | 要求 |
|---|---|
| 性能 | 首屏 < 1.5s；本地 GPI 搜索 P95 < 50ms；报价重算 < 100ms |
| 可用性 | 云端 99.9%；桌面离线可用；同步冲突可恢复 |
| 安全 | 租户隔离、RBAC、字段级权限、审计、设备加密 |
| 合规 | GDPR/CCPA（如适用）、出口管制、数据驻留、DPA |
| 可观测 | Agent run 全链路 trace；token/成本；工具失败率 |
| 国际化 | 中/英；多币种；时区；单位 |
| 可扩展 | 技能 API 版本化；MCP 兼容；Webhook/API |

---

## 12. 指标与验收

### 12.1 北极星

**每周完成的"报价→订单"闭环数**（不是 DAU，不是消息数）。

### 12.2 产品指标

| 指标 | 目标 |
|---|---|
| 首个 GPI 搜索→线索 < 24h | 70% 新用户 |
| 询盘→首版报价 | < 10 分钟 |
| 报价人工修改率 | < 15% |
| 跟进 SLA 达成 | > 80% |
| 样品周期 | 缩短 20% |
| 单证错误率 | < 1% |
| OTD（准时交付） | +10pt |
| 技能周活 | > 40% 租户 |

### 12.3 验收底线

- 报价金额/毛利 100% 可复现，误差 0。
- PL 价格泄漏 0。
- 未经审批外发 0。
- Agent 编造供应商/认证/HS 0。

---

## 13. 路线图

### v0.1（4 周）· 可演示

- Today、GPI 搜索、Account 360、Quote Studio。
- 报价引擎（FOB/CIF、版本、毛利护栏）。
- 审批（报价）、邮件草稿。
- 技能壳（安装/启停/权限展示）。
- 桌面 + Web 同一套原型。

### v0.5（8 周）· 可用

- 询盘 Inbox（一个邮箱）。
- 样品单、订单/生产里程碑。
- PI/CI/PL 生成 + 校验。
- 风险中心（交付/单证/毛利）。
- 云端模型接入 + 本地降级。
- 端云同步 v1（离线读、在线写）。

### v1.0（12 周）· 可卖

- 船务（装柜/订舱/跟踪）。
- 报表 + 技能市场（官方 6 个）。
- 多租户/权益/坐席。
- 审计/合规/数据驻留。
- 移动 PWA。

---

## 14. 待决策

1. 云端模型供应商与数据区域。
2. GPI 数据接入方式（只读 DB / service API / MCP）。
3. PetIn 现有后端复用还是新库同步（禁止双写）。
4. 桌面技术栈：Tauri vs Electron（建议 Tauri，体积小、系统集成好）。
5. 首发市场与品类（建议美国狗绳/胸背）。
6. 单证模板与 HS 数据源。
7. 技能市场是否开放第三方（建议先官方 + 企业私有）。

---

## 15. 一句话

> **PetInOS 的壁垒不是模型，而是：GPI 数据内嵌 + 十站同一张图 + 端云同权 + 可安装技能 + 证据与审批。**
> 让外贸企业把"一个人的经验"变成"一套可复制、可审计、可安装的系统"。
