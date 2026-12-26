#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
file="${1:-}"
if [[ -z "$file" || ! -f "$file" ]]; then
  echo "usage: restore.sh snapshots/<file>.dump" >&2
  exit 1
fi
if [[ "${CONFIRM:-}" != "RESTORE" ]]; then
  echo "This replaces the sandbox database. Re-run with CONFIRM=RESTORE." >&2
  exit 1
fi
wait_db
name="$(basename "$file")"
dc cp "$file" "db:/tmp/$name" >/dev/null
dc exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner "/tmp/$name"
dc exec -T db rm -f "/tmp/$name"
echo "restored: $name"
