#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) quote context"
curl -fsS "$BASE/api/cases/quote/Q-2026-0148" | jqpy "assert d['values']['unit_cost']>0; assert d['values']['quantity']>0; print('   ',d['title'],'qty',d['values']['quantity'])"
echo "2) run quote skill"
curl -fsS -X POST "$BASE/api/playbook/quote-review/run" -H 'Content-Type: application/json' -d '{"context":{"unit_cost":1.64,"target_margin":22.4,"quantity":8700,"incoterm":"FOB Ningbo"}}' | jqpy "assert d['status']=='ready'; assert d['requires_approval'] is True; print('   ',d['next_action'])"
echo "3) docs skill blocks on missing"
curl -fsS -X POST "$BASE/api/playbook/docs-expert/run" -H 'Content-Type: application/json' -d '{"context":{"buyer":"Test","incoterm":"FOB"}}' | jqpy "assert d['status']=='blocked'; assert '收货人' in d['missing_inputs']; print('   missing',d['missing_inputs'])"
echo "4) order context"
curl -fsS "$BASE/api/cases/order/SO-2025-0110" | jqpy "assert d['values']['order_id']=='SO-2025-0110'; assert d['values']['amount']>0; print('   ',d['title'])"
echo "5) company context"
curl -fsS "$BASE/api/cases/company/PC-52EF76D291" | jqpy "assert d['values']['website']; print('   ',d['title'])"
echo "CASE CONTEXT OK"
