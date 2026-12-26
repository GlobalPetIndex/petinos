# T2 任务报告：财务确认到账状态

## 状态
✅ 已完成并通过本地 API 验收；生产已部署代码与迁移 033。

## 改动
- `petinos.production_orders` 新增：
  - `payment_received_at`
  - `payment_reference`
  - `received_amount`
  - `confirmed_by`
- 选完收款方式后，生产单状态改为：
  - `payment_status = pending`
  - `production_status = pending_payment`
- 新增 API：
  - `POST /api/production-orders/:id/payment-confirm`
  - `POST /api/production-orders/:id/production-start`
- 新增权限 `payments.confirm`，默认 finance/admin。
- 财务确认前点击开始生产返回 `409`。

## 验收证据
```text
prod status pending pending_payment
start gate 409 payment not received; finance confirmation required
pay received
start in_production
```

确认到账需要：
- `received_amount > 0`
- `payment_reference` 非空

## 限制
- 到账是人工确认，不是银行流水自动对账；
- 尚无退款/部分到账/多笔收款拆分；
- 生产订单页面暂未单独做财务列表，入口在报价详情。

## 复验
```bash
# 报价 → 确认生产单（选 T/T）
# → 财务确认到账 → 开始生产
```
