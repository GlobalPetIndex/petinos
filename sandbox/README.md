# PetInOS Sandbox

本地可回滚的 PetInOS 数据沙箱：Postgres 16 + 模拟 PetIn 核心库 + PetInOS 扩展域 + 迁移/回滚/快照/恢复。

> 这是**模拟核心库**，不是真实 PetIn 数据。生产接入用只读副本 + service token，见 [`../docs/INTEGRATION-SANDBOX.md`](../docs/INTEGRATION-SANDBOX.md)。

## 快速开始

```bash
cd ~/Documents/Harness/petinos/sandbox

./scripts/up.sh          # 启动 db（127.0.0.1:55432）
./scripts/migrate.sh     # 001 core mock / 002 petinos / 003 views / 004 grants
./scripts/smoke.sh       # 数据 + 只读权限 + 报价校验
```

预期：

```
companies: 6
quotes:    1
evidence:  6
skills:    4
risks:     3
quote check: Q-2026-0148 total=18420.00 margin=22.40 matches=true
ro can read: 6
ro write denied: ok
```

## 结构

| schema | 归属 | 说明 |
|---|---|---|
| `petin_core` | PetIn | 模拟核心表：companies/contacts/quotes/orders；生产中是只读副本 |
| `petinos` | PetInOS | 扩展表：evidence/events/approvals/skills/agent_runs/risk_alerts/feature_flags/sync_state |
| `petinos.gpi_index` | PetInOS | GPI 本地索引（源只读副本同步） |
| `public.schema_migrations` | 运维 | 迁移记录 + checksum |

角色：

- `petinos`：超级用户（本地运维）。
- `petinos_app`：读写 `petinos`，只读 `petin_core`（生产由服务账号替代）。
- `petin_ro`：只读视图（模拟 GPI 只读副本），写 core 会被拒绝。

## 迁移与回滚

```bash
./scripts/migrate.sh        # 幂等：已应用且 checksum 一致则跳过
./scripts/rollback.sh 1     # 回滚最后 1 个迁移（执行 sql/rollback/NNN_down.sql）
./scripts/reset.sh          # 删卷重建 + 迁移
```

规则：

- 已应用的迁移文件不可改；改了 checksum 会报错。
- 沙箱允许 down；生产用 expand/contract + feature flag + PITR，不直接删列。
- 每次迁移在单事务里执行；失败自动回滚该迁移。

## 快照 / 恢复

```bash
./scripts/snapshot.sh
CONFIRM=RESTORE ./scripts/restore.sh snapshots/petinos-20261030-121905.dump
```

快照是 `pg_dump -Fc`，包含数据和迁移记录。恢复会 `--clean --if-exists` 覆盖沙箱库。

## 只读副本模拟

```bash
docker compose exec -T db psql -U petin_ro -d petinos -c \
  "SELECT count(*) FROM petinos.v_company_search;"
```

写 `petin_core` 应失败：

```bash
docker compose exec -T db psql -U petin_ro -d petinos -c \
  "CREATE TABLE petin_core.should_fail(id int);"
-- ERROR: permission denied for schema petin_core
```

## 连接串

```
postgres://petinos:<password>@127.0.0.1:55432/petinos
```

密码在 `.env`（已 gitignore）。不要提交 `.env` 或快照。

## 下一步

- 把 mock 扩到 1,000 家公司 + 20 个订单，用于报价/单证/风险回归。
- 加 `staging` 脱敏克隆脚本（需要 PetIn DB 访问方式）。
- 把 Agent 工具接到沙箱：`search_companies` / `quote.compute` / `docs.validate`。
