#!/usr/bin/env sh
set -eu
if [ "${RUN_MIGRATIONS:-0}" = "1" ]; then
  echo "waiting for database..."
  until pg_isready -h "${PGHOST:-db}" -p "${PGPORT:-5432}" -U "${PGUSER:-petinos}" >/dev/null 2>&1; do sleep 2; done
  export PGPASSWORD="${PETINOS_APP_PASSWORD:?PETINOS_APP_PASSWORD required}"
  for f in /petinos/sandbox/sql/*.sql; do
    case "$(basename "$f")" in *down*) continue;; esac
    echo "apply $(basename "$f")"
    psql -h "${PGHOST:-db}" -p "${PGPORT:-5432}" -U "${PGUSER:-petinos}" -d "${PGDATABASE:-petinos}" -1 -v ON_ERROR_STOP=1 -v ro_password="${PETIN_RO_PASSWORD:-$PETINOS_APP_PASSWORD}" -v app_password="${PETINOS_APP_PASSWORD}" -f "$f"
  done
fi
if [ "${MIGRATE_ONLY:-0}" = "1" ]; then exit 0; fi
exec node /petinos/app/server.mjs
