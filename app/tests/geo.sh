#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) GEO projects"
curl -fsS "$BASE/api/geo/projects" | jqpy "assert len(d['items'])>=1; print('   projects',len(d['items']))"
echo "2) GEO detail/stats"
curl -fsS "$BASE/api/geo/projects/1" | jqpy "assert d['stats']['overall']['runs']>=1; print('   runs',d['stats']['overall']['runs'],'mentions',d['stats']['overall']['mentions'])"
echo "3) providers"
curl -fsS "$BASE/api/geo/providers" | jqpy "assert isinstance(d['items'],list); print('   providers',len(d['items']))"
echo "GEO OK"
