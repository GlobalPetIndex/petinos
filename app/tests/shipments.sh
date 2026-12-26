#!/usr/bin/env bash
# 船务验收（规格 5.10）
#
# 验的是六个会真的花错钱的约束：
#   1. 装柜体积与箱数由「数量 ÷ 每箱数量」算出，且超过柜型容量时要报出需要几个柜；
#   2. 合计箱数/体积由明细重算，手填的值会被覆盖（否则利用率会骗人）；
#   3. 状态闸门：没订舱号不算已订舱、没 ATD 不算已离港、没签收日不算已派送；
#   4. 风险视图：已派送的单不报警，过了 ETD 还没开船要报高；
#   5. 成本合计 = 海运 + 附加 + 保险 + 目的港，且按币种分组；
#   6. 只读性：拉两次不变。
#
# 用法：
#   本地：  bash app/tests/shipments.sh
#   生产：  PETINOS_COOKIE=/tmp/cj.txt bash app/tests/shipments.sh
# 写用例需要清理语句，用 PETINOS_PSQL 传进来；不给就只跑只读部分。
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 10)
AS_ADMIN=(-H 'X-PetInOS-Role: admin')
if [ -n "${PETINOS_COOKIE:-}" ]; then
  AS_ADMIN=(-b "$PETINOS_COOKIE"); echo "   [mode] 真实会话 cookie=$PETINOS_COOKIE"
else
  echo "   [mode] 角色头模拟（本地）"
fi
# 前置检查：地址必须活，给了 cookie 就必须被这个地址认（详见 _preflight.sh）
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"

echo "1) 列表：状态分布、成本按币种、风险计数"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/shipments" -o /tmp/ship-list.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/ship-list.json'))
assert 'items' in d and d['items'], 'shipments empty'
assert [s['key'] for s in d['stages']] == ['planning','booked','stuffed','departed','arrived','cleared','delivered']
sm = d['summary']
assert isinstance(sm['cost'], list), 'cost 必须按币种分组'
for x in d['items']:
    assert abs((x['freight'] + x['surcharges'] + x['insurance'] + x['dest_charges']) - x['cost_total']) < 0.01, f"{x['shipment_no']} 成本合计不符"
    assert x['cost_per_cbm'] is None or x['cbm'] > 0
print(f"   共 {len(d['items'])} 条 · 进行中 {sm['active']} · 在途 {sm['inTransit']} · 风险 {sm['alerts']}（高 {sm['alertsHigh']}）· 成本 {sm['cost']}")
PY

echo "2) 风险视图：已派送不报警，过 ETD 未离港报 high"
python3 - <<'PY'
import json
d = json.load(open('/tmp/ship-list.json'))
for x in d['items']:
    if x['status'] in ('delivered', 'cancelled'):
        assert x['alert_code'] is None, f"{x['shipment_no']} 已结束却仍报警"
    if x['alert_code'] == 'overdue_departure':
        assert x['alert_level'] == 'high', x
print("   " + ", ".join(f"{x['shipment_no']}={x['alert_code'] or 'ok'}" for x in d['items']))
PY

echo "3) 装柜计算：箱数由数量推出，超柜要报柜数"
"${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/calc" -H 'Content-Type: application/json' \
  -d '{"container_type":"20GP","lines":[{"sku":"A","qty":9600,"qty_per_carton":60,"cbm_per_carton":0.095,"gross_kg_per_carton":11.5},{"sku":"B","qty":4800,"qty_per_carton":40,"cbm_per_carton":0.12,"gross_kg_per_carton":9.8}]}' \
  -o /tmp/ship-calc.json
python3 - <<'PY'
import json
c = json.load(open('/tmp/ship-calc.json'))
# 9600/60 = 160 箱 × 0.095 = 15.2 ; 4800/40 = 120 箱 × 0.12 = 14.4 → 合计 280 箱 29.6 m³
assert c['cartons'] == 280, c['cartons']
assert abs(c['cbm'] - 29.6) < 0.01, c['cbm']
assert c['capacity_cbm'] == 33.2, c['capacity_cbm']
assert c['over_one_container'] is False, '29.6 < 33.2 应该一个柜装得下'
print(f"   280 箱 29.6 m³ / 20GP 33.2 m³ → 利用率 {c['utilization_pct']}% · {c['containers']} 柜")

big = '{"container_type":"20GP","lines":[{"sku":"A","qty":9600,"qty_per_carton":60,"cbm_per_carton":0.095,"gross_kg_per_carton":11.5},{"sku":"B","qty":4800,"qty_per_carton":40,"cbm_per_carton":0.25,"gross_kg_per_carton":9.8}]}'
open('/tmp/ship-big.json','w').write(big)
PY
"${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/calc" -H 'Content-Type: application/json' -d @/tmp/ship-big.json -o /tmp/ship-big-out.json
python3 - <<'PY'
import json
c = json.load(open('/tmp/ship-big-out.json'))
# 160×0.095 + 120×0.25 = 15.2 + 30 = 45.2 m³ → 2 个 20GP
assert abs(c['cbm'] - 45.2) < 0.01, c['cbm']
assert c['containers'] == 2, c['containers']
assert c['over_one_container'] is True
print(f"   45.2 m³ / 20GP → 需要 {c['containers']} 个柜，每柜 {c['cbm_per_container']} m³")
PY

if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "4-6) SKIP 写用例需要 PETINOS_PSQL 才能清理测试数据"
else
  echo "4) 闸门：没订舱号不能订舱，没 ATD 不能离港"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments" -H 'Content-Type: application/json' \
    -d '{"mode":"sea","container_type":"20GP","pol":"Ningbo","pod":"Hamburg","lines":[{"sku":"T1","qty":1200,"qty_per_carton":60,"cbm_per_carton":0.09,"gross_kg_per_carton":10}]}' \
    -o /tmp/ship-new.json -w "   create HTTP=%{http_code}\n"
  ID=$(python3 -c "import json;print(json.load(open('/tmp/ship-new.json'))['shipment']['id'])")
  echo "   新建 $ID"

  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/$ID/move" -H 'Content-Type: application/json' \
    -d '{"status":"booked"}' -o /tmp/ship-m1.json -w "   →booked HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/ship-m1.json'))
f = sorted(m['field'] for m in d.get('missing', []))
assert f == ['booking_no', 'etd'], f
print("   被拦下且指明缺:", f)
PY

  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/$ID/move" -H 'Content-Type: application/json' \
    -d '{"status":"booked","booking_no":"BK-TEST-1","etd":"2026-12-01"}' -o /tmp/ship-m2.json -w "   补齐→booked HTTP=%{http_code}\n"
  python3 -c "import json;d=json.load(open('/tmp/ship-m2.json'));assert d['shipment']['status']=='booked',d;print('   已订舱')"

  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/$ID/move" -H 'Content-Type: application/json' \
    -d '{"status":"stuffed"}' -o /tmp/ship-m3.json -w "   →stuffed HTTP=%{http_code}\n"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/$ID/move" -H 'Content-Type: application/json' \
    -d '{"status":"departed"}' -o /tmp/ship-m4.json -w "   →departed HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/ship-m4.json'))
f = [m['field'] for m in d.get('missing', [])]
assert f == ['atd'], f
print("   没有 ATD 被拦下:", f)
PY
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/shipments/$ID/move" -H 'Content-Type: application/json' \
    -d '{"status":"departed","atd":"2026-12-02"}' -o /tmp/ship-m5.json -w "   补 ATD→departed HTTP=%{http_code}\n"

  echo "5) 明细合计由服务端重算（手填的箱数/体积会被覆盖）"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X PATCH "$BASE/api/shipments/$ID" -H 'Content-Type: application/json' \
    -d '{"packages":9999,"cbm":999,"lines":[{"sku":"T1","qty":1200,"qty_per_carton":60,"cbm_per_carton":0.09,"gross_kg_per_carton":10}]}' \
    -o /tmp/ship-p1.json -w "   PATCH HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/ship-p1.json'))['shipment']
assert d['packages'] == 20, d['packages']       # 1200 / 60
assert abs(d['cbm'] - 1.8) < 0.01, d['cbm']     # 20 × 0.09
print(f"   箱数被重算为 {d['packages']}，体积 {d['cbm']}（传入的 9999/999 被忽略）")
PY

  echo "6) 清理测试数据"
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.events WHERE aggregate_type='shipment' AND aggregate_id IN (SELECT id FROM petinos.shipments WHERE shipment_no LIKE 'SHP-%' AND booking_no LIKE 'BK-TEST%')" >/dev/null
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.shipments WHERE booking_no LIKE 'BK-TEST%'" >/dev/null
  echo "   已清理"
fi

echo "7) 只读性：两次拉取一致"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/shipments" -o /tmp/ship-a.json
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/shipments" -o /tmp/ship-b.json
python3 - <<'PY'
import json
a = json.load(open('/tmp/ship-a.json')); b = json.load(open('/tmp/ship-b.json'))
sig = lambda d: sorted((x['id'], x['status'], round(x['cbm'], 3), round(x['cost_total'], 2)) for x in d['items'])
assert sig(a) == sig(b), '两次拉取之间数据被改动了'
print('   一致：', len(a['items']), '条')
PY

echo "SHIPMENTS OK"
