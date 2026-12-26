# PetInOS Electron 桌面版

## 现状（0.4.0，2026-11-01）

- Electron 44.4.3
- 默认仍是在线薄客户端：加载 `https://app.example.com`
- **本地模式已可用**：`--local` 启动包内 sidecar（`127.0.0.1:7081`）+ 内置 PostgreSQL，
  数据全部留在本机，不依赖云端
- macOS arm64：**Developer ID 签名 + hardened runtime + 已公证 + 票已 staple**
  （`spctl` = `accepted / Notarized Developer ID`）
- Windows x64：便携 ZIP，仍停在 0.2.0，**未签名**
- 无 Intel（x64）Mac 产物；Electron 版不内置本地大模型
- `nodeIntegration=false`，`contextIsolation=true`，`sandbox=true`
- 外链默认浏览器打开；下载走 Electron 默认下载

## 包内结构

```
PetInOS.app/Contents/Resources/
  ├─ app/          main.js / preload.js / updates.js（Electron 壳）
  ├─ sidecar/      server.mjs + public/ + lib/ + docs/ + suppliers/
  │                + sandbox/sql/ + node_modules（完整的本地服务端）
  ├─ pg/           裁剪过的嵌入式 PostgreSQL（aarch64，约 103 MB，可重定位）
  └─ knowledge/    外贸手册 / skill 知识库
```

打包自检会把 `sidecar/` 里所有相对 `import` 逐个解析一遍，缺文件就中止。
这条检查不是洁癖：缺模块的包**照样能签名、能公证、能上传**，只有装上的人
第一次启动才会崩在 `ERR_MODULE_NOT_FOUND`，云端完全看不出来。
（0.4.0 就是被它拦下的 —— `server.mjs` 新增的 `./lib/*.mjs` 没进复制清单。）

## 构建

```bash
cd electron

# 发布版（签名 + 公证 + staple + 生成更新源）
VERSION=0.4.0 RELEASE_NOTES=$'第一条\n第二条' bash build-mac-release.sh

# 只签名不公证（不想等苹果排队时）
VERSION=0.4.0 SKIP_NOTARY=1 bash build-mac-release.sh

# 开发用 ad-hoc 包（本地 sidecar 测试）
bash build-mac.sh

# Windows 便携 ZIP
bash build-win.sh
```

产物在 `dist-electron/`：`PetInOS-<ver>-mac-arm64.dmg`、`.dmg.sha256`、
`updates/petinos-latest-mac-arm64.json`。

> **批量删除的坑**：`build-mac-release.sh` 开头会 `rm -rf` 三个中间目录
> （`PetInOS.app` / `mac-unpacked` / `dmg`，合计 3000+ 文件）。在带批量删除
> 保护的沙箱里这一步会被拦。先把它们 `mv` 到 `/tmp` 再跑即可 —— 反正每次构建都重建。

## 发布

```bash
scp dist-electron/PetInOS-<ver>-mac-arm64.dmg \
    dist-electron/PetInOS-<ver>-mac-arm64.dmg.sha256 \
    dist-electron/updates/*.json \
    your-host:/opt/petinos/downloads/
```

dmg 与 feed 必须**同一批**上传：app 每 6 小时拉一次
`https://example.com/downloads/petinos-latest-mac-arm64.json`，feed 里的
`bytes` / `sha256` 是脚本从刚公证完的那个 dmg 算出来的，手改 JSON 就是在制造
「下载下来的文件和校验值对不上」的工单。

## 更新策略

刻意**不用** Electron 自带的 `autoUpdater`（Squirrel.Mac）：那会在用户机器上
就地替换 `.app`，而本地模式里躺着一个 100+ MB 的嵌入式 PostgreSQL 集群，卖出去
的许可是「你可以一直跑你下载的那个版本」。所以只轮询一个普通 JSON feed、
比版本号、弹一条横幅，下载是用户自己点的一次显式动作。

## 平台差异

| 项 | macOS | Windows |
|---|---|---|
| 包 | `.dmg` | `.zip` 便携版 |
| 签名 | Developer ID + runtime | 未签名 |
| 公证 | 已做 + 已 staple | 不适用 |
| 安装 | 拖入 Applications | 解压运行 `PetInOS.exe` |
| 版本 | 0.4.0 | 0.2.0（待更新） |
| Icon | `electron.icns` | 窗口 icon；exe 图标待用 rcedit 替换 |

## 本地模式细节

- 数据目录：`~/Library/Application Support/PetInOS`
  （QA 可用 `PETINOS_USER_DATA` 指向隔离目录，不动真实档案）
- sidecar 只监听 `127.0.0.1:7081`（`PETINOS_LOCAL_PORT` 可改）
- PostgreSQL：首次启动 `initdb` → `pg_ctl start` → `CREATE DATABASE petinos`；
  端口**是探测出来的不是写死的**（默认 55432），所以第二次启动会复用同一实例；
  认证是 scram，initdb 时生成密码写进 `local.json`，不用 trust
- 云端/同步不是默认行为；离线优先

## 开发

```bash
cd electron
ELECTRON_RUN_AS_NODE= npm install   # 如网络可用
npm start
```

如果本机设置了 `ELECTRON_RUN_AS_NODE=1`，启动前要 unset：

```bash
env -u ELECTRON_RUN_AS_NODE open dist-electron/PetInOS.app
```

## 待办

- Windows 包更新到 0.4.0 并签名
- Intel（x64）/ Universal Mac 产物
- 本地模型（Ollama / llama.cpp）接入 —— 服务端已支持 `MODEL_PROVIDER=ollama`，
  但版不随包分发模型权重
- T16 云 Postgres/对象存储、T17 SMTP/企微按用户要求暂停
