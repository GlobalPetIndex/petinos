#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
echo "== container =="
dc ps
echo "== migrations =="
wait_db
psql_super -c "SELECT filename, applied_at FROM public.schema_migrations ORDER BY applied_at"
