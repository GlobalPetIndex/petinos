# T3 任务报告：SMTP 真实发送报价邮件 + 客户链接

## 状态
✅ SMTP 发送链路、数据库邮件设置 UI/API、mock SMTP 已验收；
⛔ 生产真实发送未验收：目前没有 `example.com` 邮箱密码/授权码。

## 改动
- `import/send_email.py`
  - 支持 `MAIL_TO` 覆盖收件人；
  - 支持 `MAIL_ATTACH` PDF 附件；
  - 支持 `SMTP_TLS=0` 本地测试。
- `server.mjs`
  - `sendSmtpEmail()`；
  - `POST /api/quotes/:id/email`；
  - 自动创建 14 天客户确认链接；
  - 自动生成报价 PDF 并作为附件；
  - 发送成功后报价状态改为 `sent`。
- 前端报价详情新增「发送报价邮件」表单；
- 新增邮件设置 UI/API：`GET/PUT /api/mail/settings`、`POST /api/mail/test`；
- SMTP 密码加密存放于 `petinos.mail_settings`，按租户隔离。

## 验收证据
本地 mock SMTP + 独立 API；并通过数据库 SMTP 设置（非环境变量）发送：

```json
{
  "ok": true,
  "recipients": ["buyer@example.com"],
  "pdf_bytes": 90224,
  "share_url": "http://127.0.0.1:7081/q/..."
}
```

数据库设置接口返回 `sent 1`，SMTP 日志中出现：
- `To: buyer@example.com`
- `Subject: Test quote`
- `Content-Type: application/pdf`
- 客户确认链接

## 生产配置
入口：`报价 → 邮件设置`，密码加密保存。

也可用环境变量：
```env
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
SMTP_TLS=1
```
未配置时 API 返回 `503 SMTP not configured`，不会伪报成功。

## 限制
- 生产已提供「报价 → 邮件设置」入口；管理员可填 Hostinger SMTP，未填前不会真实发送；
- 当前邮件模板为纯文本 + PDF 附件；
- 没有退信/打开/点击追踪。
