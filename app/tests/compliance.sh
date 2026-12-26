#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
ENV_FILE="$(dirname "$0")/../../sandbox/.env"; [ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }; export PGPASSWORD="${POSTGRES_PASSWORD:-}"
PSQL=(psql -h 127.0.0.1 -p 55432 -U petinos -d petinos -tAc)
echo "1) overview"
curl -fsS "$BASE/api/compliance/overview" | jqpy "assert d['products']>=3; assert d['reports']>=3; assert d['buckets']['expired']>=1; print('   products',d['products'],'reports',d['reports'],'expired',d['buckets']['expired'])"
echo "2) expiry"
curl -fsS "$BASE/api/compliance/expiring?days=90" | jqpy "assert any(x['days_left']<0 for x in d['items']); print('   due',len(d['items']))"
FIXTURE_DIR="$(dirname "$0")/fixtures"
echo "3) extract PDF"
FIXTURE_DIR="$FIXTURE_DIR" BASE="$BASE" python3 - <<'PY'
import base64,json,os,urllib.request
f=os.path.join(os.environ['FIXTURE_DIR'],'test-report.pdf'); data=base64.b64encode(open(f,'rb').read()).decode()
r=json.load(urllib.request.urlopen(urllib.request.Request(os.environ['BASE']+'/api/compliance/extract',data=json.dumps({'filename':os.path.basename(f),'data':data}).encode(),headers={'Content-Type':'application/json'})))
assert r['fields']['report_no']=='SGS-2026-TEST-001', r
assert r['fields']['expiry_date']=='2027-01-14', r
assert 'EN71-1' in r['fields']['standard'], r
print('   extracted',r['fields']['report_no'],r['confidence'])
PY
echo "3b) OCR scanned PDF"
FIXTURE_DIR="$FIXTURE_DIR" BASE="$BASE" python3 - <<'PY2'
import base64,json,os,urllib.request
f=os.path.join(os.environ['FIXTURE_DIR'],'scanned-report.pdf'); data=base64.b64encode(open(f,'rb').read()).decode()
r=json.load(urllib.request.urlopen(urllib.request.Request(os.environ['BASE']+'/api/compliance/extract',data=json.dumps({'filename':os.path.basename(f),'data':data}).encode(),headers={'Content-Type':'application/json'})))
assert r['ocr'] is True, r
assert r['fields']['report_no']=='SGS-2026-SCAN-001', r
print('   OCR',r['fields']['report_no'])
PY2
echo "4) sales cannot write"
CODE=$(curl -s -o /tmp/compliance-denied.json -w '%{http_code}' -X POST "$BASE/api/compliance/reports" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: sales' -d '{"product_id":1,"report_no":"NOPE"}')
[[ "$CODE" == "403" ]] || { echo "expected 403, got $CODE"; exit 1; }
PID=$(curl -fsS "$BASE/api/compliance/products" | jqpy "print(d['items'][0]['id'])")
echo "5) create + cleanup requirement"
RID=$(curl -fsS -X POST "$BASE/api/compliance/requirements" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: admin' -d "{\"product_id\":$PID,\"market\":\"TEST\",\"standard\":\"TEST-REQ\",\"status\":\"required\"}" | jqpy "print(d['id'])")
"${PSQL[@]}" "DELETE FROM petinos.test_requirements WHERE id=$RID;" >/dev/null
echo "6) create + cleanup report/audit"
curl -fsS -X POST "$BASE/api/compliance/reports" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: admin' -d "{\"product_id\":$PID,\"report_no\":\"TEST-EXTRACT-001\",\"standard\":\"EN71\",\"expiry_date\":\"2027-01-01\"}" | jqpy "assert d['report_no']=='TEST-EXTRACT-001'"
curl -fsS -X POST "$BASE/api/compliance/audits" -H 'Content-Type: application/json' -H 'X-PetInOS-Role: admin' -d '{"factory_name":"TEST Factory","audit_type":"BSCI","report_no":"TEST-AUDIT-001","expiry_date":"2027-01-01"}' | jqpy "assert d['report_no']=='TEST-AUDIT-001'"
"${PSQL[@]}" "DELETE FROM petinos.test_reports WHERE report_no='TEST-EXTRACT-001'; DELETE FROM petinos.factory_audits WHERE report_no='TEST-AUDIT-001';" >/dev/null
echo "COMPLIANCE OK"
