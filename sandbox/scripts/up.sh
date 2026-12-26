#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
dc up -d
wait_db
echo "sandbox db: postgres://petinos@127.0.0.1:55432/$POSTGRES_DB"
