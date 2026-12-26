#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
wait_db
steps="${1:-1}"
if ! [[ "$steps" =~ ^[0-9]+$ ]]; then echo "usage: rollback.sh [steps]" >&2; exit 1; fi

for _ in $(seq 1 "$steps"); do
  name="$(psql_super -tA -c "SELECT filename FROM public.schema_migrations ORDER BY applied_at DESC LIMIT 1")"
  if [[ -z "$name" ]]; then echo "no migrations to roll back"; exit 0; fi
  prefix="${name%%_*}"
  down="$ROOT/sql/rollback/${prefix}_down.sql"
  if [[ ! -f "$down" ]]; then echo "missing rollback for $name" >&2; exit 1; fi
  echo "revert $name"
  {
    cat "$down"
    printf "\nDELETE FROM public.schema_migrations WHERE filename = '%s';\n" "$name"
  } | psql_super -1 -v ON_ERROR_STOP=1 -q
done
echo "rollback complete"
