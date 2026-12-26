# 嵌入式 PostgreSQL（本地模式）

> 0.3.1 解决的问题：0.2.0 的本地模式要求用户**自己先装一个 PostgreSQL**。
> 一个下载安装包的人做不到这件事，所以本地模式实际上从没真正可用过 ——
> 用户点「Local」看到的是「请检查本地 Postgres 是否运行」。
> 0.3.1 把数据库打进安装包：下载 → 打开 → 选「本地模式」→ 可用。

---

## 1. 位置

| 东西 | 路径 |
|---|---|
| PostgreSQL 二进制 | `PetInOS.app/Contents/Resources/pg/`（103 MB） |
| 数据目录 | `~/Library/Application Support/PetInOS/pgdata/` |
| 超级用户口令 | `~/Library/Application Support/PetInOS/pg-secret.json`（0600） |
| 运行日志 | `~/Library/Application Support/PetInOS/pg.log` |
| 用户配置 | `~/Library/Application Support/PetInOS/local.json` |
| 启动诊断日志 | `/tmp/petinos-sidecar-debug.log` |
| 迁移脚本 | `PetInOS.app/Contents/Resources/sidecar/sandbox/sql/*.sql` |

`app.setName('PetInOS')` 决定了上面这些目录名。不设它，Electron 会用
`package.json` 的 `name`（`petinos-desktop`），用户永远猜不到自己的数据在哪。

## 2. 首次启动做了什么

`electron/pg.js` + `app/migrate.mjs` 依次执行：

```
initdb           2.1 s   建集群，superuser=petinos，scram-sha-256，UTF8，locale=C
pg_ctl start     0.2 s   起在 127.0.0.1，端口从 55432 起找第一个空闲
CREATE DATABASE  0.3 s   建 petinos（UTF8 / template0）
migrate          1.3 s   47 个迁移，逐文件一个事务
sidecar spawn    0.5 s   app/server.mjs，API 端口 7081
```

实测 4.1 s（首次）/ 1.5 s（之后每次，含 47 个迁移的"已是最新"检查）。
初始化期间窗口显示品牌化 splash，不会白屏。

## 3. 端口

- 数据库：**55432** 起，被占用就顺序试到 55462。命中哪个由
  `postmaster.pid` 第 4 行决定，**重启会复用同一个**，不会每次漂移。
  开发机上 55432 常被 docker-compose 占了，所以这一步不是可选项。
- API：7081（`PETINOS_LOCAL_PORT` 可覆盖）。

## 4. 口令

`pg-secret.json` 里是 32 字节随机串，首次启动生成。三个角色共用它：

- `petinos` 超级用户 — sidecar 用它连，与生产 `docker-compose.prod.yml` 一致
- `petinos_app` — 迁移 001 建，应用账号
- `petin_ro` — 迁移 001 建，只读账号

`petinos_app` / `petin_ro` 的口令在**每次启动时**用 `ALTER ROLE` 对齐
（`syncRolePasswords`）。原因：如果曾经用一个口令建了库、后来口令变了，
集群里保留的是旧哈希，应用会一直 `password authentication failed`，
而用户唯一的自救方式是删掉整个 pgdata。对齐是 2 ms 的事，比让人丢数据好。

> `app/server.mjs` 的连接池读的是 `PETINOS_APP_PASSWORD`，**不是** `PGPASSWORD`。
> 本地模式下这两个都必须是 `pg-secret.json` 里的口令 —— 让 `local.json` 里的旧值
> 赢过一次，症状就是健康检查 500、30 秒后回落云端模式。已在 `bootLocal()` 里固定。

## 5. 用自己的 PostgreSQL

```json
// ~/Library/Application Support/PetInOS/local.json
{ "USE_SYSTEM_PG": true, "PGHOST": "10.0.0.5", "PGPORT": "5432",
  "PGUSER": "petinos", "PGPASSWORD": "...", "PGDATABASE": "petinos" }
```
或 `PETINOS_SKIP_EMBEDDED_PG=1`。此时迁移**不会**自动执行，需自己跑：
```bash
cd PetInOS.app/Contents/Resources/sidecar
PGHOST=... PGPASSWORD=... PETINOS_APP_PASSWORD=... node migrate.mjs
```
默认（不写这两个开关）永远用嵌入式集群 —— 一台机器上残留的 `local.json`
（本机就有一份写着 `PGPORT=5432, PGUSER=maintainer`）不能悄悄把应用指到别的库。

## 6. 重置

```bash
# 停应用，然后
rm -rf ~/Library/Application\ Support/PetInOS/pgdata
```
下次启动会重新 initdb + 跑迁移（4 秒）。数据全丢，这是设计如此。
`pg-secret.json` 不用删 —— 删了也会重新生成，且 `syncRolePasswords` 会跟上。

## 7. 重新生成 pg 目录

二叉不进 git（103 MB）。重建：
```bash
bash electron/prepare-pg.sh          # 下载 → lipo -thin arm64 → ICU 去重 → initdb 自检
PG_DIR=/tmp/pgverify bash electron/prepare-pg.sh   # 生成到别处
```
源码包 `@embedded-postgres/darwin-arm64@18.6.0-beta.19`，原生 325 MB，处理后 103 MB：

- `lipo -thin arm64`：上游是 x86_64+arm64 胖二进制，我们只出 arm64
- ICU 去重：`libicudata` 以三个名字各存一份 21 MB，两份改成 symlink
- **不重链接**：上游 LC_RPATH 就是 `@loader_path/../lib`，整个目录可搬到
  `/Applications` 照跑。这个性质是验证过的，不是假设。

## 8. 已知边界

| 项 | 现状 |
|---|---|
| 架构 | 只有 **arm64**（Apple Silicon）。Intel Mac 需要另做一份 `darwin-x64` |
| PG 版本 | 二进制是 **18.6**，生产 docker 是 **16**。47 个迁移在 18.6 上全部通过 |
| 扩展 | 不需要任何 `CREATE EXTENSION`（schema 里零引用），所以没打包扩展 |
| psql | **没有**。包里只有 initdb / pg_ctl / postgres，迁移用 `app/migrate.mjs` 跑 |
| 崩溃残留 | 应用被 `kill -9` 时 postmaster 会活着；下次启动靠 `postmaster.pid` 复用，不报错。正常退出（Cmd+Q / SIGTERM / SIGHUP）会 `pg_ctl stop -m fast` |
| RLS | 本地与生产一样，sidecar 以 `petinos` 超级用户连接，RLS 策略存在但不生效 |

## 9. 验收脚本

无头跑（不需要 GUI），直接打产物里的副本：

```bash
node /tmp/qa-embedded-pg.js "$PWD/dist-electron/PetInOS.app" /tmp/petinos-qa2
```

覆盖：二进制定位 → initdb → 端口扫描 → 建库 → 迁移（47/47）→ 表 58 / RLS 36 →
二次 `ensure()` 不重复起 → `pg_ctl stop`。跨进程复用另测一次（同一 profile
连开两个进程，第二个日志必须是 `reusing running cluster on port NNNNN`）。

真实 App 冒烟（macOS 上需在沙箱外执行）：
```bash
open -n -a "$PWD/dist-electron/PetInOS.app"
curl -s http://127.0.0.1:7081/api/health
```
