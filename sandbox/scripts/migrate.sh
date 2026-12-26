#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
wait_db

psql_super -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename   text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL

apply() {
  local file="$1"
  local name checksum applied
  name="$(basename "$file")"
  checksum="$(shasum -a 256 "$file" | awk '{print $1}')"
  applied="$(psql_super -tA -c "SELECT checksum FROM public.schema_migrations WHERE filename = '$name'")"
  if [[ -n "$applied" ]]; then
    if [[ "$applied" != "$checksum" ]]; then
      echo "checksum changed for applied migration: $name" >&2
      exit 1
    fi
    echo "skip   $name"
    return 0
  fi
  echo "apply  $name"
  {
    cat "$file"
    printf "\nINSERT INTO public.schema_migrations(filename, checksum) VALUES ('%s','%s');\n" "$name" "$checksum"
  } | psql_super -1 -v ON_ERROR_STOP=1 -v ro_password="$PETIN_RO_PASSWORD" -v app_password="$PETINOS_APP_PASSWORD" -q
}

for file in "$ROOT"/sql/0*.sql; do
  [[ -e "$file" ]] || continue
  apply "$file"
done
echo "migrations complete"
