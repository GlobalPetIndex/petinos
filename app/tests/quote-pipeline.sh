#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
python3 - <<'PY'
import json,urllib.request,urllib.error
B='http://127.0.0.1:7081'; H={'Content-Type':'application/json','X-PetInOS-Role':'admin'}
def call(path,method='GET',body=None):
    d=json.dumps(body).encode() if body is not None else None
    return json.load(urllib.request.urlopen(urllib.request.Request(B+path,data=d,method=method,headers=H)))
p=[x for x in call('/api/products')['items'] if x['sku'].startswith('JFP-')][0]
q=call('/api/quotes','POST',{'companyId':'company-195285','incoterm':'FOB Shanghai','currency':'USD','terms':{'payment_terms':'30% T/T','production_lead_time':25,'testing_requirements':'EN71'},'lines':[{'sku':p['sku'],'product':p['name'],'qty':max(1,p['moq']),'unitCost':p['unit_cost'],'unitPrice':round(float(p['unit_cost'])*1.4,2),'product_id':p['id'],'image_url':p['image_url'],'moq':p['moq'],'moa':p['moa'],'specs':p['specs'],'tiers':p['tier_prices'],'lead_time_days':p['lead_time_days'],'testing_requirements':p['testing_requirements']}]})
id=q['quote']['id']; assert q['terms']['payment_terms']=='30% T/T'; assert q['lines'][0]['image_url']==p['image_url']
call(f'/api/quotes/{id}/submit','POST',{})
call(f'/api/quotes/{id}/send','POST',{})
call(f'/api/quotes/{id}/feedback','POST',{'feedback':'需要 3% 折扣'})
call(f'/api/quotes/{id}/revise','POST',{})
doc=call(f'/api/quotes/{id}/documents','POST',{'doc_type':'PI'}); assert doc['doc_type']=='PI'
# 063 之后单号由库发流水号：PI-<YYYYMMDD>-<NNN>。不再接受「手填前缀、尾巴留空」。
import re
assert re.match(r'^PI-\d{8}-\d{3}$', doc['doc_no']), doc['doc_no']
# 唯一索引兜底：同一个号第二次必须 409，而不是静默入库两条同号单据。
try:
    call(f'/api/quotes/{id}/documents','POST',{'doc_type':'PI','doc_no':doc['doc_no']})
    raise AssertionError('重号应当被拒（063 的唯一索引）')
except urllib.error.HTTPError as e:
    assert e.code==409, e.code
try:
    call(f'/api/quotes/{id}/production','POST',{'po_no':'PO-QTEST'})
    raise AssertionError('production should require payment method')
except urllib.error.HTTPError as e:
    assert e.code==400, e.code
prod=call(f'/api/quotes/{id}/production','POST',{'payment_method':'T/T 30%','po_no':'PO-QTEST'})
assert prod['production']['payment_method']=='T/T 30%'
pdf=call(f'/api/quotes/{id}/pdf','POST',{}); assert pdf['pdf_base64']
print('QUOTE PIPELINE OK',id,len(q['lines']),'versions',len(q['versions']))
open('/tmp/quote-pipeline-id','w').write(id)
PY
# 清理要库口令。这里原来写的是 `source ../sandbox/.env` —— 只有 cd 到 app/tests
# 里跑才对；从仓库根（run-all.sh 就是这么调的）跑会 No such file，测试明明
# 打出了 OK 却以 1 退出。改成按脚本目录定位。
_ENVF="$(cd "$(dirname "$0")" && pwd)/../../sandbox/.env"
[ -f "$_ENVF" ] || { echo "找不到 $_ENVF（清理步骤需要库口令，先补上再跑）"; exit 1; }
set -a; . "$_ENVF"; set +a
ID=$(cat /tmp/quote-pipeline-id)
PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -p 55432 -U petinos -d petinos -q -c "DELETE FROM petinos.production_orders WHERE quote_id='$ID'; DELETE FROM petinos.quote_documents WHERE quote_id='$ID'; DELETE FROM petin_core.orders WHERE quote_id='$ID'; DELETE FROM petin_core.quotes WHERE id='$ID';" >/dev/null
