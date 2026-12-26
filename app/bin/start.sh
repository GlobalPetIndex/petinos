#!/usr/bin/env bash
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="$(cd "$APP/../sandbox" && pwd)"
if [ ! -f "$SANDBOX/.env" ]; then
  echo "缺少 sandbox/.env。首次运行请先执行：cp sandbox/.env.example sandbox/.env，并设置 POSTGRES_PASSWORD。" >&2
  exit 2
fi
set -a
source "$SANDBOX/.env"
set +a
# The public/local build is deterministic by default. Scheduled collectors,
# inbox polling and outbound notifications are opt-in, never a side effect of
# opening the demo app. Operators can override these in their environment.
: "${FX_SCHEDULER:=off}"
: "${FX_REFRESH_ON_BOOT:=off}"
: "${INTEL_SCHEDULER:=off}"
: "${AUTOMATION_SCHEDULER:=off}"
: "${PETINOS_INBOX_AUTOPILOT:=off}"
: "${PETINOS_GC_SCHEDULER:=off}"
: "${PETINOS_NOTIFY:=off}"
export FX_SCHEDULER FX_REFRESH_ON_BOOT INTEL_SCHEDULER AUTOMATION_SCHEDULER PETINOS_INBOX_AUTOPILOT PETINOS_GC_SCHEDULER PETINOS_NOTIFY
cd "$APP"
if [ -f "$APP/api.pid" ] && kill -0 "$(cat "$APP/api.pid")" 2>/dev/null; then
  echo "PetInOS API 已在运行（pid $(cat "$APP/api.pid")）"
  exit 0
fi
# 开源版不连接外部企业库或第三方站点；数据由本地合成种子/用户导入提供。
PETINOS_API_PORT="${PETINOS_API_PORT:-7081}" nohup node server.mjs >> "$APP/api.log" 2>&1 &
echo $! > "$APP/api.pid"
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${PETINOS_API_PORT:-7081}/api/health" >/dev/null 2>&1; then
    echo "PetInOS sandbox API: http://127.0.0.1:${PETINOS_API_PORT:-7081} (pid $(cat "$APP/api.pid"))"
    exit 0
  fi
  sleep 0.5
done
echo "API failed; see api.log" >&2
exit 1
