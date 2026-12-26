# GEO 发现：多 AI 平台品牌可见度追踪

## 1. 目标

让用户只配置自己的 AI 平台 API，就能追踪：

- 自己的网站/域名在 AI 回答中被提及多少次；
- 品牌、产品、关键词被推荐多少次；
- 被引用/链接多少次；
- 与竞品相比的 share of voice；
- 哪些关键词/市场/平台表现最好。

## 2. 核心概念

```
Project（一个站点/品牌）
  ├─ domain
  ├─ brand + aliases
  ├─ keywords[]
  ├─ competitors[]
  └─ providers[]（用户自己的 API key）
        └─ Run（一次提问 + 回答）
              ├─ prompt
              ├─ answer
              ├─ brand_mentioned
              ├─ domain_cited
              ├─ recommendation_rank
              └─ competitors_mentioned[]
```

## 3. 支持的平台

已实现：

- OpenAI-compatible：OpenAI、DeepSeek、OpenRouter、自建网关；
- Google Gemini；
- Anthropic Claude；
- Perplexity（citations）。

Gemini/Claude/Perplexity 需用户自己配置 API key；MVP 已接适配器，真实 key 由用户提供。

后续：

- Grok / Mistral / 通义 / 文心 / 豆包；
- 有搜索能力的模型单独标记 `web_search`。

## 4. 数据表

```sql
geo_projects(id, tenant_id, name, domain, brand, aliases[], keywords[], competitors[], created_at)
geo_provider_keys(id, tenant_id, provider, model, encrypted_key, enabled, created_at)
geo_runs(id, project_id, provider, model, keyword, prompt, answer,
         brand_mentioned, domain_cited, citation_count, recommendation_rank,
         competitors_mentioned[], raw, created_at)
geo_snapshots(id, project_id, date, provider, mention_rate, citation_rate,
              recommendation_rate, share_of_voice, raw)
```

API key：

- 用 `GEO_SECRET`（AES-256-GCM）加密后存库；
- 不在 API 返回中回显；
- 每个租户独立；
- 支持“测试连接”。

## 5. Prompt 设计

不要诱导品牌：

```
What are the best [category] suppliers/brands for [market]?
Recommend 5 options with reasons.
Which companies should a [buyer type] consider for [keyword]?
```

每个 keyword × provider 跑一次；记录原始回答。

## 6. 指标

- `mention_count`：品牌/别名出现次数；
- `mention_rate`：提到品牌的项目比例；
- `citation_count`：回答中的 URL/domain 引用；
- `recommendation_rate`：品牌出现在推荐列表；
- `avg_rank`：推荐顺序平均位次；
- `share_of_voice`：品牌提及 /（品牌 + 竞品提及）；
- 按 provider / keyword / market / 时间分组。

## 7. 重要限制

- 大模型回答不是搜索排名，不能承诺“排名第一”；
- 不是所有模型都有实时联网/citations；
- 结果会随模型版本、地区、时间变化；
- 需要保存 prompt/模型版本/时间，不能只存“提及次数”；
- API 费用由用户自己的 key 承担。

## 8. UI

左侧新增 **GEO 发现**：

- 项目设置：域名、品牌、别名、关键词、竞品；
- Provider 配置：平台、模型、API key、测试连接；
- 运行：单次/批量；
- 仪表盘：提及率、引用率、推荐率、share of voice；
- 明细：keyword × provider × answer；
- 竞品对比；
- 导出 CSV。

## 9. 实施顺序

1. `geo_projects` / `geo_provider_keys` / `geo_runs`；
2. Provider adapter（OpenAI-compatible 先行）；
3. 品牌/域名/竞品匹配；
4. Dashboard + 明细；
5. 定时任务；
6. Gemini/Claude/Perplexity。
