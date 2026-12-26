#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
echo "resetting PetInOS sandbox (data will be lost)..."
dc down -v
bash "$ROOT/scripts/up.sh"
bash "$ROOT/scripts/migrate.sh"
echo "reset complete"
