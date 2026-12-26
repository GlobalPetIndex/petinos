#!/usr/bin/env bash
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$APP/api.pid" ]]; then
  kill "$(cat "$APP/api.pid")" 2>/dev/null || true
  rm -f "$APP/api.pid"
  sleep 0.4
fi
exec "$APP/bin/start.sh"
