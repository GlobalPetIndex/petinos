#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) products"
curl -fsS "$BASE/api/products" | jqpy "assert len(d['items'])>=3; print('   products',len(d['items']))"
echo "2) OEM"
curl -fsS "$BASE/api/oem-projects" | jqpy "assert len(d['items'])>=1; print('   oem',len(d['items']))"
echo "3) parse + import catalog"
FIXTURE="$(dirname "$0")/fixtures/price-list.csv"
FIXTURE="$FIXTURE" BASE="$BASE" python3 - <<'PY'
import base64,json,os,urllib.request
f=os.environ['FIXTURE']; base=os.environ['BASE']
data=base64.b64encode(open(f,'rb').read()).decode()
def call(path,payload):
 r=urllib.request.Request(base+path,data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','X-PetInOS-Role':'admin'})
 return json.load(urllib.request.urlopen(r))
p=call('/api/catalogs/parse',{'filename':f,'data':data,'kind':'price_list'})
assert p['count']==3, p
r=call('/api/catalogs/import',{'filename':f,'data':data,'kind':'price_list','name':'TEST PRICE LIST'})
assert r['catalog']['row_count']==3, r
open('/tmp/petinos-test-catalog-id','w').write(str(r['catalog']['id']))
print('   imported',r['catalog']['id'])
PY
CID=$(cat /tmp/petinos-test-catalog-id)
curl -fsS -X DELETE "$BASE/api/catalogs/$CID" -H 'X-PetInOS-Role: admin' | jqpy "assert str(d['deleted'])=='$CID'"
echo "PRODUCT HUB OK"
