#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
node "$ROOT/scripts/open-source-audit.mjs"
node --check "$ROOT/app/server.mjs"
node --check "$ROOT/electron/main.js"
node --check "$ROOT/electron/preload.js"
echo "PASS: public-release syntax and secret scan"
