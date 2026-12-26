#!/usr/bin/env bash
set -euo pipefail
BASE=http://127.0.0.1:7083
ENV_FILE="$(dirname "$0")/../../sandbox/.env"; [ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }
PETINOS_API_PORT=7083 AUTH_ENFORCE=1 node server.mjs >/tmp/petinos-auth-enforce.log 2>&1 & PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break; sleep .25; done
echo "1) unauthenticated API blocked"
CODE=$(curl -s -o /tmp/ae.json -w '%{http_code}' "$BASE/api/quotes")
[[ "$CODE" == "401" || "$CODE" == "403" ]] || { echo "expected 401/403, got $CODE"; exit 1; }
echo "2) login then API"
curl -fsS -c /tmp/ae.cookie -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d '{"email":"admin@example.com","password":"PetInOS!2026"}' >/dev/null
curl -fsS -b /tmp/ae.cookie "$BASE/api/quotes" | python3 -c "import json,sys; d=json.load(sys.stdin); assert 'items' in d; print('   quotes',len(d['items']))"
echo "AUTH ENFORCE OK"
