# PetInOS 情报站：2,000 个网站追踪与行业情报中心

> 目标：把“公司新闻、投资并购、市场热点、产品/新品、政策监管、展会活动”汇成一条可行动的情报流，并自动挂到企业卡片上。

## 1. 产品形态

- 左侧导航 **情报站**：信息流 + 分类筛选 + 来源状态；
- 企业卡片 **相关情报**：某家公司/品牌的最新动态；
- 来源池 **2,000 个网站**：新闻/协会/展会/投资/公司站点；
- 采集 **活跃源**：RSS/Atom 优先，HTML 兜底；
- 每条情报带：分类、来源、时间、重要度、关联公司；
- 可扩展到：关注公司、关键词订阅、每日简报、邮件/IM 推送、舆情预警。

## 2. 当前 MVP（已落地）

| 能力 | 实现 |
|---|---|
| 来源池 | 2,000 条：133 条 GPI 信源库 + 1,867 个 Tier2 公司站点 |
| 分级 | 87 个 Tier1（S+/S/A+/A）+ 1,913 个 Tier2（B/B+/C+ + 公司站点） |
| 活跃源 | 330 个（2 个新闻源 + 第一批 200 + 第二批预检通过 128），其余默认关闭 |
| 采集 | RSS/Atom 解析 + HTML title/meta 兜底；`intel/collector.mjs` |
| 去重 | `content_hash` 唯一 |
| 分类 | investment / product / market / regulation / company / event / other |
| 重要度 | 来源 tier + 关键词 + 新鲜度 |
| 实体关联 | 公司站点直接绑定 `company_id`；新闻按公司名/别名匹配 |
| UI | 情报流、分类、来源覆盖、来源管理、按需采集 |
| API | `/api/intel/feed`、`/stats`、`/sources`、`/collect`、`/sources/:id/toggle` |
| 调度 | 服务端每 30 分钟检查活跃源（可关） |

当前数据：223 条真实情报（20 条新闻 + 203 条公司站点页面），2,000 个来源池，330 个活跃源。

### 首批 200 个 Tier2 站点实测

- 可抓取：99 个（49.5%）
- 失败：101 个（域名不可达/Cloudflare/超时/JS 壳）
- 产出：99 条公司站点情报
- 结论：启用前要先做 URL 存活 + 可抓取性预检；公司站点应优先找 Newsroom/博客/RSS，而不是只抓首页。

### 第二批 200 个：先预检再启用

- 预检通过 128/200（64%）
- 发现 RSS 23 个、Newsroom/博客 66 个
- 只启用通过项 128 个
- 采集成功 108/128，新增 104 条
- 累计：330 活跃源、223 条情报

### 信源库来源

借鉴 `GPI-News-Source-Library-Plan.md`：

- 原始 144 条平台，7 级 S+/S/A+/A/B+/B/C+；
- 6 条缺官网、5 条 URL 重复，实际导入 133 条；
- 87 条映射 Tier1（政府/监管/协会/财经/垂直媒体）；
- 46 条映射 Tier2（公司库/目录/零售媒体）；
- Tier2 企业名单来自 `tier2_watchlist.json`（11,428 家有官网实体），按制造商/品牌/连锁/零售/分销/批发轮询选取 1,867 家，排除小红书/1688/Facebook 等社媒与商城深链；
- 1,384 个企业站点通过域名/名称匹配到 98k 企业库的 `company_id`。

原始文件已复制到 `data-pipeline/raw/gpi/`。

## 3. 数据模型

```sql
intel_sources (
  id, name, url, source_type, company_id, country, language,
  tier, active, fetch_interval_minutes,
  last_fetched_at, last_status, etag, last_modified, last_error
)

intel_items (
  id, source_id, title, url, canonical_url,
  published_at, fetched_at, summary, content,
  category, importance, language, content_hash
)

intel_item_companies (item_id, company_id, confidence)

intel_runs (source_id, started_at, finished_at, status, fetched, new_items, error)
```

## 4. 2,000 网站采集架构（生产）

```
Source Registry (2,000)
   │  scheduler / cron
   ▼
Queue (Redis / SQS / BullMQ)
   │  rate limit per domain, retry/backoff
   ▼
Fetch Workers (concurrency 8–20)
   ├─ RSS/Atom parser
   ├─ HTML: title/meta/JSON-LD
   └─ conditional GET (ETag/Last-Modified)
   ▼
Normalize + Dedupe (canonical URL + content hash)
   ▼
Enrich
   ├─ category rules
   ├─ importance score
   ├─ entity resolution (company aliases/domains)
   └─ language
   ▼
Postgres (intel_items / intel_item_companies)
   ▼
Feed / Alerts / Daily Brief / Enterprise card
```

### 4.1 调度

- 新闻/协会：15–60 分钟；
- 投资/市场媒体：2–6 小时；
- 公司站点：12–24 小时；
- 展会：每日；
- 失败退避：5m → 30m → 2h → 12h；
- 单域名并发 ≤2，遵守 robots.txt 与站点条款。

### 4.2 抓取

- 优先 RSS/Atom；
- 无 RSS 的站点抓 HTML，提取 `<title>`、`meta description`、`og:title`、JSON-LD；
- 记录 ETag/Last-Modified，减少重复请求；
- 超时 15s，最大响应 2MB；
- User-Agent 明确标识，附联系方式；
- 不绕过登录/付费墙/验证码。

### 4.3 去重

- `canonical_url` 去掉 utm/跟踪参数；
- `content_hash = sha1(source_id + canonical_url + title)`；
- 同一新闻被多家转载时，按标题相似度聚合“事件”，保留主来源。

### 4.4 分类与重要度

```
importance = 20
  + tier1 25 / tier2 12
  + 投资并购 20
  + 产品发布 10
  + 市场报告 8
  + 关联到关注公司 15
  + 24h 内 5
```

分类关键词：

| 分类 | 关键词示例 |
|---|---|
| investment | funding, raises, acquisition, merger, IPO, 融资, 收购, 并购 |
| product | launch, new product, unveil, 新品, 上市 |
| market | market, growth, forecast, report, 市场, 报告 |
| regulation | FDA, recall, ban, law, 法规, 召回 |
| company | CEO, partnership, expansion, factory, 合作, 扩产 |
| event | Interzoo, Pet Fair, show, expo, 展会 |

### 4.5 实体关联

1. 公司站点：`intel_sources.company_id` 直接绑定；
2. 新闻：公司名/别名 + 域名；
3. 别名：`Diana Pet Food (Symrise)` → `Symrise`；`Acme Pet Nutrition SAS` → `Acme Pet Nutrition`；
4. 过滤通用词（company、pet brands、animal health、food），避免把所有新闻都挂到同一家；
5. 关联置信度：精确名 1.0，别名 0.8，域名 0.9；
6. 高价值新闻人工确认。

## 5. UI

### 情报站

- KPI：来源池 2,000 / 活跃 / 今日新增 / 情报总数 / 最后采集；
- 分类 tabs：全部、公司新闻、投资并购、市场热点、产品/新品、政策/监管、展会/活动、其他；
- Feed：分类图标、标题、摘要、来源、时间、关联公司 chip；
- 右栏：来源覆盖、分类分布、关注建议；
- 来源管理：前 100 个来源、启用/关闭、状态/错误；
- 采集：Admin 可手动触发活跃源（强制刷新）。

### 企业卡片

- 相关情报列表：按公司关联；
- 来源文件、联系人、置信度、质量标记；
- 一键新建报价（带入公司）；
- 后续：关注公司、订阅关键词、竞品对比。

## 6. 生产化清单

- [ ] 队列 + worker 进程（当前是服务内定时器）
- [ ] Redis 去重/锁、每域名限速
- [ ] 2,000 源的批量导入/校验（URL 存活、RSS 自动发现）
- [ ] 全文抽取（readability）与摘要
- [ ] 事件聚合（同一新闻多源）
- [ ] 实体解析服务（别名表、域名、人工确认）
- [ ] 关注列表/关键词订阅/每日简报
- [ ] 邮件/企业微信/Slack 推送
- [ ] 版权与 robots 合规、只存摘要+链接
- [ ] 监控：抓取成功率、延迟、错误源、重复率、实体误挂率

## 7. 里程碑

| 阶段 | 内容 |
|---|---|
| M0（当前） | 2,000 源池、RSS 采集、情报流、企业卡片关联 |
| M1 | 队列 worker、来源批量启用、每日简报、关注公司 |
| M2 | 投资/市场源扩展到 200+、事件聚合、重要性排序 |
| M3 | 2,000 源全量调度、实体解析、预警与推送 |

## 8. 合规

- 只抓公开页面；遵守 robots.txt 与站点条款；
- 不绕过登录/付费墙/验证码；
- 只存标题、摘要、链接，不复制全文；
- 来源标注，点击跳原站；
- 支持来源下架/删除请求。
