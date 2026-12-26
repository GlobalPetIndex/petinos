#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
H=(-H 'Content-Type: application/json')
echo "1) stats"
curl -fsS "$BASE/api/intel/stats" | jqpy "assert d['sources']['total']==2000; assert d['sources']['active']>=2; assert d['items']['total']>=20; print('   sources',d['sources']['total'],'active',d['sources']['active'],'items',d['items']['total'])"
echo "2) feed"
curl -fsS "$BASE/api/intel/feed?limit=5" | jqpy "assert len(d['items'])>=1; print('   first', d['items'][0]['title'][:60])"
echo "3) sales cannot collect"
CODE=$(curl -s -o /tmp/intel-denied.json -w '%{http_code}' -X POST "$BASE/api/intel/collect" "${H[@]}" -H 'X-PetInOS-Role: sales' -d '{"limit":1}')
[[ "$CODE" == "403" ]] || { echo "expected 403, got $CODE"; exit 1; }
echo "4) admin collect"
curl -fsS -X POST "$BASE/api/intel/collect" "${H[@]}" -H 'X-PetInOS-Role: admin' -d '{"limit":2}' | jqpy "assert d['sources']>=1; print('   sources',d['sources'],'results',[(r['source'],r['status']) for r in d['results']])"
echo "5) toggle a company source"
SID=$(curl -fsS "$BASE/api/intel/sources?active=false&limit=1" | jqpy "print(d['items'][0]['id'])")
curl -fsS -X POST "$BASE/api/intel/sources/$SID/toggle" "${H[@]}" -H 'X-PetInOS-Role: admin' -d '{"active":true}' | jqpy "assert d['active'] is True; print('   enabled', d['name'])"
curl -fsS -X POST "$BASE/api/intel/sources/$SID/toggle" "${H[@]}" -H 'X-PetInOS-Role: admin' -d '{"active":false}' >/dev/null
echo "INTEL OK"
