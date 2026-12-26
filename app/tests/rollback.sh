#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
H_JSON=(-H 'Content-Type: application/json')
H_SALES=(-H 'X-PetInOS-Role: sales')
H_MANAGER=(-H 'X-PetInOS-Role: manager')

echo "1) draft quote Q-2026-0149 starts at v2"
curl -fsS "$BASE/api/quotes/Q-2026-0149" | jqpy "assert d['quote']['status']=='draft'; assert d['quote']['version']==2; assert len(d['versions'])==2; print('   v2 total', d['quote']['total'], 'margin', d['quote']['margin_pct'])"

echo "2) restore v1 -> new v3"
OUT=$(curl -fsS -X POST "$BASE/api/quotes/Q-2026-0149/restore" "${H_JSON[@]}" "${H_SALES[@]}" -d '{"version":1}')
echo "$OUT" | jqpy "assert d['restoredFrom']==1; assert d['newVersion']==3; assert d['quote']['status']=='revising'; assert float(d['quote']['total'])==8040.0; assert float(d['quote']['margin_pct'])==24.25; print('   v3', d['quote']['total'], d['quote']['margin_pct'], d['quote']['status'])"

echo "3) new version keeps restored_from and history"
curl -fsS "$BASE/api/quotes/Q-2026-0149" | jqpy "v=[x for x in d['versions'] if x['version']==3][0]; assert v['snapshot']['restored_from']==1; assert len(d['versions'])==3; assert all(x['version'] in (1,2,3) for x in d['versions']); print('   versions', [x['version'] for x in d['versions']])"

echo "4) approved quote with order cannot roll back"
curl -fsS -X POST "$BASE/api/quotes/Q-2026-0148/approve" "${H_JSON[@]}" "${H_MANAGER[@]}" -d '{"decision":"approved"}' >/dev/null
CODE=$(curl -s -o /tmp/petinos-rollback-denied.json -w '%{http_code}' -X POST "$BASE/api/quotes/Q-2026-0148/restore" "${H_JSON[@]}" "${H_SALES[@]}" -d '{"version":2}')
[[ "$CODE" == "409" ]] || { echo "expected 409, got $CODE"; cat /tmp/petinos-rollback-denied.json; exit 1; }
echo "   order-protected -> 409"

echo "ROLLBACK OK"
