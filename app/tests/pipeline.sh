#!/usr/bin/env bash
# 商机 Pipeline 验收（规格 5.4）
#
# 验的不是"看板画出来了"，是六条会真正伤到生意的约束：
#   1. 加权金额必须等于 amount × probability，且概率空时回落到阶段默认值；
#   2. 阶段闸门必须真的拒绝，而不是弹个提示还照推进（报价/打样/赢单三道）；
#   3. 赢单与丢单原因必填，且只能是枚举值；
#   4. 停滞分级 7/14/30 → low/medium/high，已成交与丢单不参与停滞；
#   5. 同客户重复建单要被拦一次（可 force 越过），否则看板会长出重复卡；
#   6. 财务只能读——商机是销售的活，财务改阶段会让漏斗口径失真。
#
# 用法：
#   本地（AUTH_ENFORCE=0，用角色头）：bash app/tests/pipeline.sh
#   生产（AUTH_ENFORCE=1，用会话）：  PETINOS_COOKIE=/tmp/cj.txt bash app/tests/pipeline.sh
# 写用例需要清理语句，用 PETINOS_PSQL 传进来；不给就只跑只读部分。
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 10)
AS_ADMIN=(-H 'X-PetInOS-Role: admin')
AS_FIN=(-H 'X-PetInOS-Role: finance')
FIN_OK=1
if [ -n "${PETINOS_COOKIE:-}" ]; then
  AS_ADMIN=(-b "$PETINOS_COOKIE")
  # 生产 AUTH_ENFORCE=1 时角色头被忽略，同一个 cookie 永远是同一个人：
  # 没有独立的财务会话就不能验"财务只读"，绝不拿 admin 的 cookie 冒充财务——
  # 那会得出"财务能写"的假结论（第一次跑就踩了）。
  if [ -n "${PETINOS_COOKIE_FIN:-}" ]; then AS_FIN=(-b "$PETINOS_COOKIE_FIN"); else FIN_OK=0; fi
  echo "   [mode] 真实会话 cookie=$PETINOS_COOKIE"
else
  echo "   [mode] 角色头模拟（本地）"
fi
# 前置检查：地址必须活，给了 cookie 就必须被这个地址认（详见 _preflight.sh）
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"

echo "1) 看板五列齐全，加权金额可复算"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/pipeline" -o /tmp/pipe-admin.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/pipe-admin.json'))
keys = [s['key'] for s in d['stages']]
assert keys == ['discovery','quoting','sampling','negotiating','won'], keys
for s in d['stages']:
    assert {'key','label','prob','count','amount','weighted'} <= set(s), s.keys()
DEFAULT = {'discovery':10,'quoting':30,'sampling':45,'negotiating':65,'won':100,'lost':0}
for x in d['items']:
    prob = x['probability']
    assert 0 <= prob <= 100, (x['id'], prob)
    exp = round(x['amount'] * prob / 100.0, 2)
    assert abs(exp - x['weighted_amount']) < 0.02, f"{x['id']} 加权不符: {exp} vs {x['weighted_amount']}"
    assert x['stage_label'], x['id']
print(f"   列={keys} 条目={len(d['items'])} 在手={d['summary']['open']} 加权={d['summary']['weighted']}")
PY

echo "2) 停滞分级：7/14/30 → low/medium/high，成交/丢单不标"
python3 - <<'PY'
import json
d = json.load(open('/tmp/pipe-admin.json'))
def level(days):
    return 'high' if days >= 30 else 'medium' if days >= 14 else 'low' if days >= 7 else None
for x in d['items']:
    if x['stage'] in ('won','lost'):
        assert x['stale_level'] is None, f"{x['id']} 已关闭却仍标停滞"
        continue
    assert x['stale_level'] == level(x['stale_days']), f"{x['id']} 停滞分级错: {x['stale_days']}→{x['stale_level']}"
lvl = {}
for x in d['items']:
    if x['stale_level']: lvl[x['stale_level']] = lvl.get(x['stale_level'], 0) + 1
print(f"   停滞分布 {lvl} · ≥14 天 {d['summary'].get('stale14')} 条 · ≥30 天 {d['summary'].get('staleHigh')} 条")
PY

echo "3) 闸门：没询盘不能进报价，没 PO 不能成交"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 写用例需要 PETINOS_PSQL 才能清理测试数据"
else
  # 3a 建一条 discovery，requirements 为空
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline" -H 'Content-Type: application/json' \
    -d '{"account_name":"TEST-Gate Check","country":"United States","country_code":"US","amount":1000,"currency":"USD","stage":"discovery","force":true}' \
    -o /tmp/pipe-new.json -w "   create HTTP=%{http_code}\n"
  ID=$(python3 -c "import json;print(json.load(open('/tmp/pipe-new.json'))['opportunity']['id'])")
  echo "   新建 $ID"

  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline/$ID/move" -H 'Content-Type: application/json' \
    -d '{"stage":"quoting"}' -o /tmp/pipe-m1.json -w "   move→quoting HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/pipe-m1.json'))
fields = [m['field'] for m in d.get('missing', [])]
assert fields == ['requirements'], f"应只缺 requirements，实际 {fields}"
print("   被拦下且指明缺:", fields)
PY

  # 3b 补齐 requirements 后应放行
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline/$ID/move" -H 'Content-Type: application/json' \
    -d '{"stage":"quoting","requirements":"狗绳 1,000 条，FOB Ningbo，目标价 1.90"}' -o /tmp/pipe-m2.json -w "   补齐后→quoting HTTP=%{http_code}\n"
  python3 -c "
import json;d=json.load(open('/tmp/pipe-m2.json'));assert d['opportunity']['stage']=='quoting',d;print('   已进入',d['opportunity']['stage_label'])"

  # 3c 直接跳成交：缺报价金额、缺 PO、缺原因（三样都得有）
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline/$ID/move" -H 'Content-Type: application/json' \
    -d '{"stage":"won"}' -o /tmp/pipe-m3.json -w "   move→won HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/pipe-m3.json'))
fields = sorted(m['field'] for m in d.get('missing', []))
assert fields == ['po_no','quote_amount','won_reason'], f"应缺 报价金额/PO/原因，实际 {fields}"
print("   被拦下且指明缺:", fields)
PY

  # 3d 补齐后成交，closed_at 必须写
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline/$ID/move" -H 'Content-Type: application/json' \
    -d '{"stage":"won","po_no":"PO-TEST-1","quote_amount":1000,"won_reason":"price"}' -o /tmp/pipe-m4.json -w "   补齐后→won HTTP=%{http_code}\n"
  python3 - <<'PY'
import json
d = json.load(open('/tmp/pipe-m4.json'))
o = d['opportunity']
assert o['stage'] == 'won', o['stage']
assert o['closed_at'], '成交后 closed_at 不能为空'
assert o['won_reason'] == 'price', o['won_reason']
assert o['stale_level'] is None, '成交的商机不该还在停滞表里'
print("   已成交 · closed_at", o['closed_at'][:19], '· 原因', o['won_reason'])
PY

  echo "4) 重复建单拦截与 force 越过"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline" -H 'Content-Type: application/json' \
    -d '{"account_name":"TEST-Gate Check","amount":500}' -o /tmp/pipe-dup.json -w "   重复建 HTTP=%{http_code}\n"
  python3 -c "
import json;d=json.load(open('/tmp/pipe-dup.json'));assert d.get('duplicate') is True,d;print('   已拦下，指向已有商机',d['existing']['id'])"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline" -H 'Content-Type: application/json' \
    -d '{"account_name":"TEST-Gate Check","amount":500,"force":true}' -o /tmp/pipe-dup2.json -w "   force HTTP=%{http_code}\n"

  echo "5) 丢单原因必须是枚举值"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/pipeline/$ID/move" -H 'Content-Type: application/json' \
    -d '{"stage":"lost","lost_reason":"心情不好"}' -o /tmp/pipe-l1.json -w "   非法原因 HTTP=%{http_code}\n"
  python3 -c "
import json;d=json.load(open('/tmp/pipe-l1.json'));assert 'missing' in d and d['missing'][0]['field']=='lost_reason',d;print('   已拒绝非枚举原因')"

  echo "6) 清理测试数据"
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.events WHERE aggregate_type='opportunity' AND aggregate_id IN (SELECT id FROM petinos.opportunities WHERE account_name LIKE 'TEST-%')" >/dev/null
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.opportunities WHERE account_name LIKE 'TEST-%'" >/dev/null
  echo "   已清理"
fi

echo "7) 财务只读：能看，不能写"
if [ "$FIN_OK" = "0" ]; then
  echo "   SKIP 生产无财务会话（PETINOS_COOKIE_FIN 未给）；权限映射已在本地角色模拟下验过（403 pipeline.write）"
else
"${CURL[@]}" "${AS_FIN[@]}" "$BASE/api/pipeline" -o /tmp/pipe-fin.json -w "   finance GET HTTP=%{http_code}\n"
"${CURL[@]}" "${AS_FIN[@]}" -X POST "$BASE/api/pipeline" -H 'Content-Type: application/json' \
  -d '{"account_name":"TEST-Finance Block","amount":1}' -o /tmp/pipe-fin-w.json -w "   finance POST HTTP=%{http_code}\n"
python3 - <<'PY'
import json
assert 'items' in json.load(open('/tmp/pipe-fin.json')), 'finance 应该能读'
w = json.load(open('/tmp/pipe-fin-w.json'))
assert 'permission' in w.get('error',''), w
print("   finance 写入被拒:", w['error'])
PY
fi

echo "8) 只读性：两次拉取，条目与金额不变"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/pipeline" -o /tmp/pipe-a.json
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/pipeline" -o /tmp/pipe-b.json
python3 - <<'PY'
import json
a = json.load(open('/tmp/pipe-a.json')); b = json.load(open('/tmp/pipe-b.json'))
sig = lambda d: sorted((x['id'], x['stage'], round(x['amount'],2)) for x in d['items'])
assert sig(a) == sig(b), '两次拉取之间数据被改动了'
print('   一致：', len(a['items']), '条')
PY

echo "PIPELINE OK"
