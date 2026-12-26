#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
curl -fsS "$BASE/api/health" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d.get('ok') is True; print('   health ok, env', d.get('env',{}).get('name'))"
curl -fsS "$BASE/api/intel/stats" | python3 -c "import json,sys; d=json.load(sys.stdin); print('   intel endpoint ok, sources', d.get('sources',{}).get('total', 0))"
echo "PRECHECK OK (open-source local baseline)"
