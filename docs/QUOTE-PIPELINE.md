# 报价到生产单流程

## 流程

```
商品中台选品
  → 报价草稿（含图片/MOQ/MOA/阶梯价/交期/测试/价格术语）
  → 提交审批（毛利规则）
  → 审批通过
  → 发送报价（状态 sent）
  → 客户反馈（状态 feedback）
  → 再次选品 / 发起修订（状态 revising）
  → 保存新版本（v2, v3…）
  → 重新提交审批 / 发送
  → 客户 PO / PI（关联单证）
  → 确认生产单（必须填收款方式）
  → 装柜单 / 出仓单 / Booking 托书 / 报关单
```

## 数据

- `petin_core.quotes`：报价主表（version/status/total/margin）；
- `petin_core.quote_lines`：报价行；
- `petinos.quote_versions`：每次保存的完整快照（含首次/第二次报价）；
- `petinos.quote_terms`：付款方式、测试、生产周期、发送/反馈、PO/PI；
- `petinos.quote_line_details`：图片、MOQ、MOA、规格、阶梯价、交期、测试；
- `petinos.quote_documents`：PO / PI / Booking / 装柜单 / 出仓单 / 报关单；
- `petinos.production_orders`：生产单 + 收款方式；
- `petin_core.orders`：生产单关联订单。

## 版本与证据

- 每次保存报价生成新 `version`；
- `quote_versions.snapshot` 保存行项目、条款、价格和产品元数据；
- 首次报价、第二次报价、后续修订都保留；
- `petinos.events` 记录发送、反馈、修订、单证、生产确认等事件；
- 报价 PDF 通过 `/api/quotes/:id/pdf` 生成；
- **客户确认链接**：`/q/<token>`，14 天有效；客户可查看、下载 PDF、接受并填写 PO、或提交修改反馈；
- 客户接受后报价状态 `accepted`，自动生成关联 PO 记录。

## 付款门槛

`POST /api/quotes/:id/production` 必须带：

```json
{
  "payment_method": "T/T 30% deposit, 70% before shipment",
  "po_no": "PO-2026-001"
}
```

没有 `payment_method` 返回 `400`，不会创建生产单。

## 当前限制

- “发送报价”只改状态并记录发送时间，不真正发邮件（T17 SMTP 暂停）；客户确认链接可手动发给客户；
- PO/PI/托书是关联记录，不是货代/单一窗口直连；
- 审批仍是现有毛利规则（≥24% 自动通过，20–24% 经理，<20% 经理+财务）；
- 报价 PDF 可下载，但未做签名/水印；
- 再次选品在报价详情里点“从商品中台添加”，保存后生成新版本。
