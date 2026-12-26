#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
echo "1) real model status"
curl -fsS "$BASE/api/model/status" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['provider']=='openai' and d['configured'] is True; print('   ',d['provider'],d['model'])"
echo "2) real email draft"
curl -fsS --max-time 120 -X POST "$BASE/api/agent/draft" -H 'Content-Type: application/json' -d '{"kind":"email","context":{"company":"Acceptance Co","country":"France","product":"cat tree","trigger":"new line"}}' | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['provider']=='openai' and d['model']=='deepseek-chat'; assert len(d['text'])>100; print('   chars',len(d['text']))"
echo "CLOUD REAL OK"
