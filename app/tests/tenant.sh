#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) acme starts empty"
curl -fsS -c /tmp/acme.cookie -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d '{"email":"acme@example.com","password":"PetInOS!2026"}' >/dev/null
curl -fsS -b /tmp/acme.cookie "$BASE/api/notes" | jqpy "assert len(d['items'])==0; print('   notes 0')"
curl -fsS -b /tmp/acme.cookie "$BASE/api/products" | jqpy "assert len(d['items'])==0; print('   products 0')"
echo "2) acme quotes/orders empty"
curl -fsS -b /tmp/acme.cookie "$BASE/api/quotes" | jqpy "assert len(d['items'])==0; print('   quotes 0')"
curl -fsS -b /tmp/acme.cookie "$BASE/api/orders" | jqpy "assert len(d['items'])==0; print('   orders 0')"
curl -fsS -b /tmp/acme.cookie "$BASE/api/compliance/overview" | jqpy "assert d['products']==0; print('   compliance 0')"
echo "3) acme creates note"
NID=$(curl -fsS -b /tmp/acme.cookie -X POST "$BASE/api/notes" -H 'Content-Type: application/json' -d '{"title":"ACME PRIVATE"}' | jqpy "print(d['id'])")
curl -fsS -b /tmp/acme.cookie "$BASE/api/notes" | jqpy "assert len(d['items'])==1 and d['items'][0]['title']=='ACME PRIVATE'; print('   acme notes 1')"
echo "4) demo cannot see acme"
curl -fsS -c /tmp/demo.cookie -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d '{"email":"admin@example.com","password":"PetInOS!2026"}' >/dev/null
curl -fsS -b /tmp/demo.cookie "$BASE/api/notes" | jqpy "assert not any(x['title']=='ACME PRIVATE' for x in d['items']); print('   demo notes',len(d['items']))"
curl -fsS -b /tmp/acme.cookie -X DELETE "$BASE/api/notes/$NID" >/dev/null
echo "TENANT OK"
echo "5) acme creates a quote"
QID=$(curl -fsS -b /tmp/acme.cookie -X POST "$BASE/api/quotes" -H 'Content-Type: application/json' -d '{"companyId":"company-195285","incoterm":"FOB Ningbo","currency":"USD","lines":[{"sku":"ACME-001","product":"Acme test","qty":100,"unitCost":1.00,"unitPrice":1.10}]}' | jqpy "print(d['quote']['id'])")
curl -fsS -b /tmp/acme.cookie "$BASE/api/quotes" | jqpy "assert any(x['id']=='$QID' for x in d['items']); print('   acme quote', '$QID')"
curl -fsS -b /tmp/demo.cookie "$BASE/api/quotes" | jqpy "assert not any(x['id']=='$QID' for x in d['items']); print('   demo cannot see quote')"
# cleanup test quote
ENV_FILE="$(dirname "$0")/../../sandbox/.env"; [ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }; export PGPASSWORD="${POSTGRES_PASSWORD:-}"
psql -h 127.0.0.1 -p 55432 -U petinos -d petinos -q -c "DELETE FROM petinos.approvals WHERE entity_id='$QID'; DELETE FROM petinos.risk_alerts WHERE entity_id='$QID'; DELETE FROM petinos.events WHERE aggregate_id='$QID'; DELETE FROM petinos.quote_versions WHERE quote_id='$QID'; DELETE FROM petin_core.quote_lines WHERE quote_id='$QID'; DELETE FROM petin_core.quotes WHERE id='$QID';"
echo "TENANT WRITE OK"
