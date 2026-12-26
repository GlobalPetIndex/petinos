#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
echo "1) model status"
curl -fsS "$BASE/api/model/status" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['provider'] in ('ollama','openai','cloud'); assert d['configured'] is True; print('   provider',d['provider'],'model',d['model'],'configured',d['configured'])"
echo "2) cloud env documented"
test -f .env.example
grep -q OPENAI_API_KEY .env.example
echo "MODEL OK"
