#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
echo "1) reminder history"
curl -fsS "$BASE/api/compliance/reminders" | python3 -c "import json,sys; d=json.load(sys.stdin); assert len(d['items'])>=1; print('   records',len(d['items']))"
echo "2) sales cannot send"
CODE=$(curl -s -o /tmp/rem-denied.json -w '%{http_code}' -X POST "$BASE/api/compliance/reminders/run" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: sales' -d '{"notify":false}')
[[ "$CODE" == "403" ]] || { echo "expected 403, got $CODE"; exit 1; }
echo "3) admin dry-run"
curl -fsS -X POST "$BASE/api/compliance/reminders/run" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: admin' -d '{"notify":false}' | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['total']>=1; print('   ',d['message'],'new',d['new'])"
echo "REMINDERS OK"
