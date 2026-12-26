#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) enterprise library"
curl -fsS "$BASE/api/enterprises?limit=3" | jqpy "assert d['total'] >= 98000, d['total']; print('   total', d['total'], 'first', d['items'][0]['name'])"
echo "2) search"
curl -fsS "$BASE/api/enterprises?q=Royal%20Canin&limit=5" | jqpy "assert d['total'] >= 1; assert any('Acme Pet Nutrition' in x['name'] for x in d['items']); print('  ', d['items'][0]['name'], d['items'][0]['country'])"
echo "3) card detail + masked contacts"
CID=$(curl -fsS "$BASE/api/enterprises?q=Royal%20Canin&limit=1" | jqpy "print(d['items'][0]['id'])")
curl -fsS "$BASE/api/enterprises/$CID" | jqpy "assert d['company']['name']; assert len(d['contacts']) >= 1; assert all((not c['email']) or ('***@' in c['email']) for c in d['contacts']); print('   contacts', len(d['contacts']), 'masked ok')"
echo "4) companies index"
curl -fsS "$BASE/api/companies?q=Royal%20Canin&limit=3" | jqpy "assert d['source']=='local_accounts'; assert 'items' in d and 'count' in d; print('   local account hits', d['count'])"
echo "ENTERPRISES OK"
