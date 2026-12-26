# PetInOS 外贸智能体 · 任务清单（Mac 版）

> 原则：一次只交付一个可验收的切片；每项必须有接口、页面/文件、测试或截图。
> 当前状态：T1–T28 完成（T3/T4 真实 SMTP 凭证待配；T5 Postgres 仍为外部依赖）；T16/T17 按要求暂停。

| # | 任务 | 交付物 | 验收标准 | 状态 |
|---|---|---|---|---|
| T1 | 9 类外贸技能 | 24 个 playbook/skill（新增 6 + 已有 18） | `/api/playbook` 返回 24；邮件模板 ≥10；报价/装柜计算器可用；单证/流程/印刷有检查表；页面可打开 | ✅ 已完成 |
| T2 | Case Context | 客户/报价/订单上下文 → skill inputs | 企业卡片/报价页/订单页可一键运行 skill，自动填充；缺什么显示什么 | ✅ 已完成 |
| T3 | Skill Runner | `POST /api/playbook/:id/run` | 返回结构化 JSON：status/missing_inputs/steps/red_flags/next_action；前端渲染检查表 | ✅ 已完成 |
| T4 | 合规台账 | product/test_requirement/test_report/factory_audit 四表 + 到期提醒 | 可增删改查；到期 30/7/过期分组；首页/合规页可见 | ✅ 已完成 |
| T5 | 报告抽取 | 上传测试/验厂报告 → 结构化字段 | 抽取报告号/标准/型号/有效期/不符合项；人工确认后入台账 | ✅ 已完成 |
| T6 | Tier2 预检 | URL 存活 + RSS/Newsroom 发现 | 下一批 200 个先预检；通过率报告；只启用 pass | ✅ 128/200，已启用 |
| T7 | 云端模型 | OpenAI-compatible / Claude 网关 | 无 key 时本地 Ollama；有 key 时询盘/邮件/纪要走云；数据和规则仍本地 | ✅ DeepSeek 真实云端已验收 |
| T8 | 扫描版 PDF OCR | pdftoppm + Tesseract 兜底 | 扫描 PDF 可抽报告号/标准/有效期；返回 ocr 标记 | ✅ 已完成 |
| T9 | 单证正式 PDF | CI/PL/Booking/报关单 PDF | 4 类 PDF 可下载；字段来自 case context；人工核对 | ✅ 已完成 |
| T10 | 到期提醒每日推送 | 每日 09:00 + macOS 通知 | 提醒记录入库；管理端可手动触发；`PETINOS_NOTIFY=off` 可关 | ✅ 已完成 |
| T11 | Mac App 封装 | 策略与技术方案 | 当前不封装；网站优先；后续 Tauri + Developer ID DMG | 📋 策略已定 |
| T12 | 笔记 + 日程 | notes/calendar 表 + UI | 笔记 CRUD、搜索、关联客户/报价/订单；月历/接下来；`NOTES CALENDAR OK` | ✅ 已完成 |
| T13 | 商品中台 | 现货/OEM + 目录册/报价单导入 | 3 个现货 SKU、OEM 项目、CSV 解析 3 行并导入；`PRODUCT HUB OK` | ✅ 已完成 |
| T14 | 真实登录/租户 | 用户/租户/会话 + 登录页 | 替换 demo 角色；租户隔离；生产 `AUTH_ENFORCE=1` | ✅ 登录/session/AUTH_ENFORCE/notes/calendar/products/quotes/orders/compliance 租户隔离；`TENANT OK` |
| T15 | example.com 部署 | 域名/HTTPS/网站 | 保留现有 landing；app 子域 + 反向代理 | ✅ https://app.example.com 已上线；证书有效 |
| T16 | 云端 Postgres/对象存储 | 托管数据库 + S3/MinIO | 迁移/备份/文件上传 | ⏸ 暂停（用户要求先不做）；当前用 VPS 独立 Postgres |
| T17 | 提醒邮件/企业微信 | SMTP + WeCom webhook | 每日推送、失败重试 | ⏸ 暂停（用户要求先不做）；代码已接 |
| T18 | Electron 桌面版 | macOS DMG + Windows ZIP | 在线薄客户端 + 本地模式可选 | ✅ 0.4.0（2026-11-01）：macOS Developer ID 签名 + hardened runtime + 已公证 + 已 staple（`spctl` accepted）；包内带 sidecar 与 103MB 嵌入式 PostgreSQL，`--local` 可完全离线跑；Windows 仍 0.2.0 未签名；无 Intel 产物 |
| T19 | 样式移植 | 商品中台/报价单/单证样式对齐现有 PetIn | 视觉/交互与现有 w-app 风格一致 | ✅ 主题 + 单证中心 + 报价详情已上线；`DOCUMENTS OK` |
| T20 | GEO 发现 | 多 AI 平台可见度追踪 | 用户配置 API；统计域名/品牌/关键词提及与推荐 | ✅ MVP：项目/Provider/运行/统计/SOV/定时/citations/UI；四适配器 mock 验收，真实第三方 key 待配 |
| T21 | 组织/账号/权限 | 租户内成员、部门、角色、细粒度权限 | 创建成员/分配权限/组织树/租户隔离 | ✅ 已上线；`ORG OK`、`TENANT` 验证通过 |
| T22 | 商品媒体/导入 | 缩略图/规格/MOQ/MOA/JFP 导入 | 商品列表展示缩略图；MOA；可重复导入 | ✅ 8 个 JFP SKU 已导入生产；本地 8 个；`products-jfp.png` |
| T23 | 报价到生产单 | 选品/阶梯价/审批/发送/反馈/改版/PO/PI/托书/收款门槛 | 报价版本可查；生产单无收款方式不能确认 | ✅ MVP 上线；报价 PDF、客户确认链接、单证关联、生产单收款门槛通过 |
| T24 | 五类单证 PDF | PO/PI/Booking/装柜单/出仓单独立模板 | 5 种 PDF 可生成 | ✅ 已验收；报告 T1 |
| T25 | 财务到账 | 收款确认与生产开始门槛 | 未到账不能开始生产 | ✅ 已验收；报告 T2 |
| T26 | SMTP 报价邮件 | 附件 PDF + 客户链接 | 真实 SMTP 可发送 | ✅ 代码/mock 验收；生产凭证待配；报告 T3 |
| T27 | 客户确认通知 | 客户接受/反馈后通知 | SMTP 或记录 skipped | ✅ 代码/mock 验收；报告 T4 |
| T28 | Electron 本地 sidecar | Ollama/llama.cpp | 本地模型可调用 | ✅ 打包自动拉起 + Ollama 实测 + llama.cpp mock；Postgres 外部依赖；报告 T5 |

## T1 范围

新增：
- `email-dev` 邮件开发信（10 个模板 + 跟进节奏 + 红线）
- `quote-margin` 报价利润（成本公式 + 换汇 + 毛利/报价计算器）
- `docs-expert` 单证专家（CI/PL/Booking/报关单字段 + 校验）
- `workflow-expert` 流程专家（10 站状态机 + 闸门/RACI）
- `printing` 印刷品（artwork/dieline/色稿/条码/警告语）
- `container-loading` 装柜专家（CBM/重量/柜型/装柜图/VGM）

已有：
- `negotiation` 谈判专家
- `trade-show` 展会专家
- `market-research` 市场专家

## 验收记录

- T1：`/api/playbook` 24 个；`email-dev` 10 模板；`quote-margin`/`container-loading` 计算器；`docs-expert` 4 表；`PLAYBOOK OK`
- T2：`/api/cases/quote/Q-2026-0148` 自动填 unit_cost/quantity/margin；企业卡片/报价页可运行；`CASE CONTEXT OK`
- T3：`/api/playbook/quote-review/run` 返回 ready/missing/next_action；docs-expert 缺项 blocked；`CASE CONTEXT OK`
- T4：3 产品/4 要求/3 报告/3 验厂；2 过期/2 30 天内；`COMPLIANCE OK`
- T5：PDF 抽取报告号/标准/年月日/型号；UI 导入预览；`COMPLIANCE OK`
- T6：200 预检 128 pass/72 fail；RSS 23；启用 128；`PRECHECK OK`
- T7：DeepSeek `deepseek-chat` 真实调用通过；`email / inquiry_reply / meeting_minutes` 三类草稿均返回；`CLOUD REAL OK`；key 存于 `sandbox/.env`（chmod 600）
- T8：扫描版 PDF 走 `pdftoppm + tesseract`，`ocr: true`，`SGS-2026-SCAN-001` 抽取成功
- T9：CI/PL/Booking/报关单 4 类 PDF 生成成功，`DOCUMENTS OK`
- T10：提醒记录入库，`REMINDERS OK`；每日 09:00 调度
- T11：暂无 `.app`/DMG；策略见 `docs/MAC-APP-STRATEGY.md`
- T12：笔记 2 条/日程 3 条种子；CRUD 测试通过
- T13：现货 3 个、OEM 1 个、报价单 3 行导入；CSV 解析测试通过
- T14：登录页/session cookie 已完成；`AUTH OK`、`AUTH ENFORCE OK`；notes/calendar/products/quotes/orders/compliance 读写按租户隔离，`TENANT OK`、`TENANT WRITE OK`
- T15：`app.example.com` 已上线，HTTPS 证书有效；`/api/health`、登录、商品、DeepSeek、CI PDF、OCR 冒烟通过；example.com landing 未改；生产 admin 已轮换，demo 用户已禁用
- T20：GEO 项目/Provider key/Run/统计/SOV/定时/citations/UI 上线；DeepSeek 生产实测 3 次；Perplexity/Gemini/Claude 适配器 mock 验收通过；`GEO OK`、`GEO ADAPTERS OK`
- T19：PetIn 主题 + 单证中心 + 报价详情已上线；单证 PDF 下载通过
- T17：SMTP/WeCom 通道代码已接；`REMINDERS OK`（当前无凭证，走记录模式）
- T21（A+B+C①）：身份枢纽落第二代。`043_identity.sql` 四表（identity / identity_site_link / identity_conflict / invites），`email_canonical` 唯一，唯一键为 `(site, local_user_id)`；`canonicalEmail()` 单一归一化、角色邮箱只入队不合并；`resolve(capability, identity, site)` 唯一裁决点，返回 sources 依据链，钱不进身份库。跨代回填：第一代 15 用户 + 16 条 user_identities → `gpi:14 / jfps:2 / petin:15 / petinos:5`，20 条身份里 15 条已是多站（`maintainer@example.com` = gpi:34 + jfps:11 + petin:31）。邀请制：签发/撤回/公开读取/接受（users+identity+site_link 同事务，接受即登录），`/i/<token>` 公开页 + 组织页「邀请成员」。`IDENTITY OK`（13 项）。B① 的 nginx 补丁已生成并 `nginx -t` 通过（`/etc/nginx/sites-available/example.com.landing-only`），**未 reload** —— 第一代 15 个账号在第二代还没有账号，现在 302 等于把人送到登不进的域名。
