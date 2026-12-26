# 合规台账 + 报告抽取（Mac 版）

## 1. 四张表

| 表 | 作用 | 关键字段 |
|---|---|---|
| `compliance_products` | 产品/SKU | `sku, name, category, materials, markets[], has_electronics, company_id` |
| `test_requirements` | 产品 × 市场 × 客户的测试要求 | `product_id, market, customer, standard, test_items, status` |
| `test_reports` | 测试报告 | `report_no, product_id, lab, standard, issue_date, expiry_date, models_covered, colors_covered, result` |
| `factory_audits` | 验厂报告 | `factory_name, audit_type, standard, audit_body, grade, issue_date, expiry_date, report_no, cap_status` |

视图 `v_compliance_expiry` 把报告/验厂统一成：

```
kind | ref | item_name | expiry_date | days_left | standard | owner
```

## 2. 到期策略

- 已过期：红色；
- 0–7 天：红色，立即处理；
- 8–30 天：橙色，安排续证/补测；
- 31–90 天：橙色，进入计划；
- >90 天：正常。

UI 在「合规台账」顶部显示：`2 个已过期 · 2 个 30 天内到期`。
API：`GET /api/compliance/overview`、`GET /api/compliance/expiring?days=90`。

## 3. 报告抽取

支持 PDF / DOCX / TXT / MD，最大 10MB：

```
POST /api/compliance/extract
{ "filename": "SGS-2026-001.pdf", "data": "<base64>" }
```

Mac 工具链：

- PDF：`/opt/homebrew/bin/pdftotext -layout`
- DOCX/DOC：`/usr/bin/textutil -convert txt -stdout`
- TXT/MD：直接读

规则抽取：

- 报告号：`Report No / 报告编号 / 报告号`，或 `SGS/BV/Intertek/TUV/UL/CTI` 前缀；
- 签发日/到期日：`Issue Date / Valid Until / 签发日 / 有效期至`；
- 标准：EN71、REACH、RoHS、CPSIA、LFGB、BS5852、ISO9001/14001、BSCI、Sedex、SMETA、C-TPAT、GSV、ASTM F963、CA Prop 65、EN60825、EMC、PAHs、SCCP；
- 型号/颜色：`Model/型号/款号`、`Color/颜色`；
- 不符合项：含 `non-conform/不符合/NC/finding` 的行；
- 类型：含 BSCI/Sedex/验厂/audit 判为 `factory_audit`，否则 `test_report`；
- 返回 `confidence` + `excerpt`，前端人工确认后才写库。

**扫描版 PDF**：若 `pdftotext` 抽出的文本少于 80 字符，自动转 `pdftoppm` 渲染前 5 页 + `tesseract -l eng+chi_sim` OCR；返回 `ocr: true`。

**限制**：OCR 对低清扫描/手写/复杂表格仍可能出错，必须人工确认。

## 4. API

```
GET    /api/compliance/overview
GET    /api/compliance/products
POST   /api/compliance/products          admin/manager
GET    /api/compliance/products/:id
GET    /api/compliance/reports
POST   /api/compliance/reports           admin/manager
DELETE /api/compliance/reports/:id       admin/manager
GET    /api/compliance/audits
POST   /api/compliance/audits             admin/manager
DELETE /api/compliance/audits/:id         admin/manager
POST   /api/compliance/extract            all roles（只预览）
```

## 5. 每日到期提醒

- 服务端每天 09:00（`REMINDER_HOUR`）检查一次；
- 过期 / 30 天 / 90 天分组；
- 写入 `compliance_reminders`（日期 + 报告号唯一，防重复）；
- macOS 通知：`osascript display notification`；
- 邮件：`SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM/REMINDER_EMAILS`；
- 企业微信：`WECOM_WEBHOOK`；
- `PETINOS_NOTIFY=off` 可关闭 macOS 通知，仅留记录；
- 管理端「发送今日提醒」可手动触发；
- API：`GET /api/compliance/reminders`、`POST /api/compliance/reminders/run`。

## 6. 验收

```bash
cd app && ./tests/compliance.sh
```

覆盖：概览、到期、PDF 抽取、Sales 禁写、创建/清理测试报告与验厂。
