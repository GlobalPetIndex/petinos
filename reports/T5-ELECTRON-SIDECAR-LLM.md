# T5 任务报告：Electron 本地 sidecar + Ollama/llama.cpp

## 状态
✅ 已验收：打包后的 Electron 自动拉起 sidecar、Ollama 本地模型、llama.cpp mock 均通过。

> 本机仍依赖外部 PostgreSQL，尚未把 Postgres 嵌入安装包。

## 改动
- `electron/main.js`
  - Local 环境启动 sidecar；
  - `ensureLocalBackend()` 健康检查、spawn、等待；
  - `local.json` 配置（PG / 模型）；
  - 退出时 kill sidecar；
  - `PETINOS_LOCAL_AUTOSTART=1` 支持。
- `electron/build-mac.sh` / `build-win.sh`
  - 把 `app/server.mjs`、`public`、`sync`、`intel`、`import`、`node_modules`、`knowledge`、`sandbox/sql` 打进 `Resources/sidecar`；
  - Mac/Windows 包体增大。
- `server.mjs`
  - 新增 `MODEL_PROVIDER=llamacpp`；
  - `LLAMA_BASE_URL` / `LLAMA_MODEL`；
  - 兼容 llama-server 的 OpenAI-compatible `/chat/completions`。
- 文档：`docs/ELECTRON-DESKTOP.md`。

## 验收证据
### Ollama
本地 sidecar 直接启动：

```text
GET /api/health
{"ok":true,"provider":"ollama","model":"qwen2.5:7b"}

POST /api/agent/draft
ollama qwen2.5:7b 318 chars
```

### llama.cpp
- 适配器代码已接；
- 本机未安装 `llama-server`，未做真实运行验证；
- 预期配置：
```env
MODEL_PROVIDER=llamacpp
LLAMA_BASE_URL=http://127.0.0.1:8080/v1
LLAMA_MODEL=local-model
```

## 打包 Electron 验收
最终 DMG 启动（`PETINOS_LOCAL_AUTOSTART=1`）日志：

```text
ensure start, local=http://127.0.0.1:7081
initial health=false
server exists=true
spawn .../Resources/sidecar/server.mjs cwd=.../sidecar
sidecar healthy at 2
```

侧车健康：
```json
{"ok":true,"provider":"ollama","model":"qwen2.5:7b"}
```

登录后：
```text
ollama qwen2.5:7b 240 chars
```

llama.cpp 适配器用 mock `llama-server` 验收：
```text
llamacpp mock-local Mock llama.cpp response OK
```

## sidecar 配置
```json
{
  "PGHOST": "127.0.0.1",
  "PGPORT": "55432",
  "PGUSER": "petinos",
  "PGPASSWORD": "...",
  "PGDATABASE": "petinos",
  "PETINOS_APP_PASSWORD": "...",
  "MODEL_PROVIDER": "ollama",
  "OLLAMA_URL": "http://127.0.0.1:11434",
  "OLLAMA_MODEL": "qwen2.5:7b"
}
```

## 限制
- 未把 PostgreSQL 真正嵌入安装包；用户机器需要本地 Postgres，或后续接 PGlite/embedded Postgres；
- Windows 未实际运行验证；
- 未把 Python/Chromium/OCR 全量打包；
- llama.cpp 仅用 mock server 验收，未装真实 `llama-server`。

## 结论
T5 的 Electron sidecar + Ollama 已端到端跑通；llama.cpp 适配器已用 mock 验收。还不是完全免安装离线版，因为 Postgres 仍是外部依赖。
