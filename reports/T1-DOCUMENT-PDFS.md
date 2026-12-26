# T1 任务报告：PO / PI / Booking / 装柜单 / 出仓单独立 PDF

## 状态
✅ 已完成并通过本地 API 验收；生产已部署代码。

## 改动
- `server.mjs`
  - 新增 `po`、`pi`、`loading_list`、`outbound` 文档类型；
  - 各自独立 HTML/PDF 模板；
  - 新增 `POST /api/quote-documents/:id/pdf`；
  - 文件名按单号生成。
- `public/app.js`
  - 报价详情单证列表增加 PDF 按钮；
  - `downloadQuoteDocPdf()`。
- 报价单证仍保存在 `petinos.quote_documents`，`doc_type` / `doc_no` / `data` 关联报价。

## 验收证据
用一个测试报价分别创建 5 种单证并生成 PDF：

| 类型 | 文件 | 大小 |
|---|---|---|
| PO | `po-PO-T1.pdf` | 90,250 B |
| PI | `pi-PI-T1.pdf` | 92,315 B |
| Booking | `booking-BK-T1.pdf` | 69,914 B |
| 装柜单 | `loading_list-LD-T1.pdf` | 68,066 B |
| 出仓单 | `outbound-OB-T1.pdf` | 68,601 B |

全部以 `%PDF-` 开头。测试数据已清理。

## 限制
- 模板是标准贸易版式，未接银行/货代/单一窗口字段校验；
- 装柜单/出仓单的 cartons、G.W.、CBM 需要单证备注或数据补全；
- 没有 PDF 数字签名。

## 复验
```bash
# 报价详情 → 单证列表 → PDF
# 或 POST /api/quote-documents/:id/pdf
```
