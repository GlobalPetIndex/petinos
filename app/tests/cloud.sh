#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MOCK_PORT="${MOCK_PORT:-7199}"
CLOUD_API_PORT="${CLOUD_API_PORT:-7082}"
ENV_FILE="$HERE/../../sandbox/.env"; [ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }
node "$HERE/mock-openai.mjs" "$MOCK_PORT" >/tmp/petinos-mock-cloud.log 2>&1 & MOCK_PID=$!
PETINOS_API_PORT="$CLOUD_API_PORT" MODEL_PROVIDER=openai OPENAI_API_KEY=test \
  OPENAI_BASE_URL="http://127.0.0.1:$MOCK_PORT/v1" CLOUD_MODEL=mock-cloud \
  node "$HERE/../server.mjs" >/tmp/petinos-cloud-api.log 2>&1 & API_PID=$!
cleanup(){ kill "$API_PID" "$MOCK_PID" 2>/dev/null || true; }
trap cleanup EXIT
for _ in $(seq 1 40); do curl -fsS "http://127.0.0.1:$CLOUD_API_PORT/api/health" >/dev/null 2>&1 && break; sleep .25; done
echo "1) cloud status"
curl -fsS "http://127.0.0.1:$CLOUD_API_PORT/api/model/status" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['provider']=='openai' and d['configured'] is True and d['model']=='mock-cloud', d; print('   ',d['provider'],d['model'])"
echo "2) cloud draft"
curl -fsS -X POST "http://127.0.0.1:$CLOUD_API_PORT/api/agent/draft" -H 'Content-Type: application/json' -d '{"kind":"email","context":{"company":"Mock Co","product":"harness"}}' | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['provider']=='openai' and d['model']=='mock-cloud' and 'mock-cloud-ok' in d['text'], d; print('   ',d['text'][:40])"
echo "CLOUD OK"
