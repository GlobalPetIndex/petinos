# PetInOS Mac App 封装策略

> 结论：**现在还没有封装成 Mac App**。
> 当前是「本地 Node BFF + 浏览器 Web 控制台」，运行在 `http://127.0.0.1:7081`。
> 按你的策略：先网站，流程稳定后再做 App；首版不走 App Store，走 Developer ID 签名 + 公证的 DMG 外部分发。

## 1. 当前状态

| 项 | 状态 |
|---|---|
| Mac `.app` / `.dmg` | ❌ 还没有 |
| Tauri / Electron 壳 | ❌ 没有 |
| 代码签名 / 公证 | ❌ 尚未对 PetInOS 执行 |
| Website | 本地 Web 控制台，未部署公网域名/登录 |
| 本机证书 | ✅ 有 `Developer ID Application: PetInOS Contributors`，可做外部分发签名 |

所以现在不是「App 已封装但没上架」，而是**还没进入封装阶段**。

## 2. 为什么先不封装

1. 认证/租户/权限/计费还没定；
2. 云端 API、数据同步、离线策略未稳定；
3. 现在每改一个页面都要发版，网站迭代更快；
4. 一旦封装，要同时维护 Web、Mac、签名、公证、自动更新五套流程；
5. App Store 审核对 B2B 工具/数据展示/支付有额外要求。

## 3. 推荐路线

### Phase 0：网站优先（现在）

```
Browser → HTTPS Website → PetInOS BFF → Postgres / GPI / 云端模型
```

- 先做域名、HTTPS、登录、租户、权限；
- 网站和 Mac App 共用同一套前端；
- 所有核心流程（询盘/报价/单证/合规/情报）在网站稳定 4–8 周。

### Phase 1：Mac 薄客户端（不绑本地数据）

- Tauri 2 / WKWebView 包一层；
- 打开托管网站，登录态用系统 Keychain；
- 支持深链、通知、文件下载/打印；
- 不做本地数据库，不做离线；
- 分发：Developer ID 签名 + notarization + DMG。

适合：先让销售装一个桌面入口，不改变网站架构。

### Phase 2：本地能力

- 本地 BFF sidecar（Node）或 Tauri Rust command；
- 本地 OCR（Vision/Tesseract）、PDF 生成、文件监听；
- 离线报价/合规模板；
- 与云端同步，冲突合并。

适合：需要扫描件、离线、批量文件的场景。

### Phase 3：App Store（可选）

- 流程稳定、Sandbox 权限/支付/隐私都清楚后再评估；
- App Store 版与 Developer ID 版可并存，但功能/更新通道要设计。

## 4. 技术选型

| 方案 | 优点 | 缺点 | 建议 |
|---|---|---|---|
| **Tauri 2** | 体积小、WKWebView、Rust 安全、支持 sidecar/自动更新 | Rust 学习成本 | **推荐** |
| Electron | Node 生态、开发快 | 包大、内存高 | 备选 |
| Swift + WKWebView | 最原汁原味、系统集成好 | 要自己写 BFF/更新 | 后期 |
| PWA | 零封装、网站即入口 | 无 Dock/文件关联/系统通知弱 | 现在可先做 |

## 5. 外部分发（不上架 App Store）

需要：

1. Apple Developer Program；
2. `Developer ID Application` 证书；
3. Hardened Runtime；
4. `codesign --deep --options runtime`；
5. `notarytool submit` + `stapler staple`；
6. DMG 打包；
7. Sparkle/Tauri updater 自动更新；
8. 崩溃日志/版本检查。

> 不上架 ≠ 不审核。macOS Gatekeeper 仍要求签名+公证，否则用户首次打开会被拦。

## 6. 建议时间线

| 阶段 | 时间 | 交付 |
|---|---|---|
| 网站公网版 | 2–4 周 | 域名/HTTPS/登录/租户 |
| Mac 薄客户端 | 1–2 周 | 签名/公证 DMG，打开网站 |
| 本地能力 | 3–4 周 | OCR/PDF/离线 |
| App Store 评估 | 流程稳定后 | 可选 |

## 7. 现在就能做的准备

- 把前端 API base 做成可配置，不硬编码 `127.0.0.1:7081`；
- 登录态改成 Bearer/OIDC，不用本地 header 角色；
- 所有文件下载走统一 `Content-Disposition`；
- 把 macOS 通知/OCR/PDF 封装成可替换的 `platform` 接口；
- 统一版本号与 `/api/health` 版本字段；
- 申请/确认 Developer ID 证书与 Apple 账号权限。

## 8. 结论

- **当前不封装**，继续网站优先；
- 等核心流程稳定，先做 **Tauri 薄客户端 + Developer ID 签名/公证 DMG**，不上 App Store；
- App Store 作为后续可选通道，不影响外部分发。

## 评估结论（T18）

当前不建议立即封装：

- 网站尚未公网部署，认证/租户还未经历真实并发；
- 云端 Postgres/对象存储未接；
- 本地 OCR/PDF 依赖 Chrome/poppler/tesseract，sidecar 打包成本高；
- 先以网站验证，再做 Tauri 薄客户端。
