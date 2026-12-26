#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
set -a
# shellcheck disable=SC1091
source "$ROOT/.env"
set +a

DC=(docker compose -f "$ROOT/docker-compose.yml" --env-file "$ROOT/.env")

dc() { "${DC[@]}" "$@"; }

psql_super() {
  dc exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"
}

wait_db() {
  for _ in $(seq 1 40); do
    if dc exec -T db pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "database not ready" >&2
  return 1
}
