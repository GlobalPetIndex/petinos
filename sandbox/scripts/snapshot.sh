#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
wait_db
stamp="$(date +%Y%m%d-%H%M%S)"
file="petinos-$stamp.dump"
dc exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "/tmp/$file"
dc cp "db:/tmp/$file" "$ROOT/snapshots/$file" >/dev/null
dc exec -T db rm -f "/tmp/$file"
echo "snapshot: sandbox/snapshots/$file"
