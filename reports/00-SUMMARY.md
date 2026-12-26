# PetInOS 五项任务汇总

| 任务 | 状态 | 报告 |
|---|---|---|
| T1 PO/PI/Booking/装柜单/出仓单 PDF | ✅ 完成，5 种 PDF 已验证 | [T1](T1-DOCUMENT-PDFS.md) |
| T2 财务确认到账 | ✅ 完成，付款门槛已验收 | [T2](T2-FINANCE-PAYMENT.md) |
| T3 SMTP 报价邮件 + 客户链接 | ✅ 代码完成，mock SMTP 验收；真实 SMTP 凭证待配 | [T3](T3-SMTP-QUOTE-EMAIL.md) |
| T4 客户确认页邮件通知 | ✅ 代码完成，mock SMTP 验收；真实 SMTP 凭证待配 | [T4](T4-CUSTOMER-NOTIFICATION.md) |
| T5 Electron sidecar + Ollama/llama.cpp | ✅ 打包自动拉起、Ollama 实测、llama.cpp mock 验收；Postgres 仍为外部依赖 | [T5](T5-ELECTRON-SIDECAR-LLM.md) |

## 生产
- https://app.example.com
- 报价、客户确认链接、PO/PI/托书、到账确认、PDF 已部署。
- 生产 SMTP 尚未配置；已新增「报价 → 邮件设置」界面，管理员可填 Hostinger SMTP；未配置时返回 `503`。T3/T4 真实发送仍被邮箱凭证阻塞。

## 交付
- 五份报告在本目录。
- 压缩包：`PetInOS-5-task-reports.zip`。
