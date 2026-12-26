# Case Context + Skill Runner

## 1. 目标

打开客户/报价/订单时，把真实上下文自动填进 skill，Agent 先输出：

- 哪些输入已齐；
- 缺什么；
- 下一步；
- 是否要审批；
- 红线。

不是让用户从空白聊天框开始。

## 2. API

```
GET  /api/cases/company/:id
GET  /api/cases/quote/:id
GET  /api/cases/order/:id

POST /api/playbook/:id/run
{ "context": { ... } }
```

返回：

```json
{
  "skill": {"id":"quote-review","name":"报价审核与技巧"},
  "status": "ready|blocked",
  "inputs": [{"key":"unit_cost","label":"单件总成本（RMB）","value":1.64}],
  "missing_inputs": ["收货人","目的港"],
  "steps": [...],
  "red_flags": [...],
  "outputs": [...],
  "next_action": "先补齐：...",
  "requires_approval": true,
  "sources": ["petin_core.quotes","petin_core.quote_lines"]
}
```

## 3. 映射

| Case | 自动值 |
|---|---|
| company | 公司名、官网、国家、类型、品类、联系人数量、信任度 |
| quote | 客户、产品、数量、单件成本、毛利率、贸易术语、金额、币种、有效期 |
| order | 订单号、PO、客户、产品、数量、金额、币种、ETD、进度 |

## 4. UI

- 企业卡片 → 客户背调；
- 报价详情 → 报价体检；
- 订单详情 → 验货/单证/装柜 skill；
- skill 详情顶部显示 “Case Context · … / 信息齐备 / 待补齐 / 缺…”。

## 5. 验收

```bash
cd app && ./tests/case-context.sh
```
