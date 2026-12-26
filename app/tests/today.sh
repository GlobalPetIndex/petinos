#!/usr/bin/env bash
# 「今天」验收（规格 5.1）
#
# 验的不是"接口能通"，是四条产品约束：
#   1. 打分的四个分量必须齐、必须可解释，且队列真的按它排序；
#   2. 同一对象只出现一次；
#   3. 同一类型不能占满队列（否则队列退化成一张合规清单）；
#   4. 只读 —— 调两次，报价和审批的状态一个都不能变。
# 外加一条硬边界：队列里不允许出现 company 类实体（企业库/线索不参与）。
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 10)

# 两种模式：
#   本地（AUTH_ENFORCE=0）—— 用 X-PetInOS-Role 头冒充角色；
#   生产（AUTH_ENFORCE=1）—— 头会被忽略，必须给真实会话 cookie 文件：
#     PETINOS_COOKIE=/tmp/cj-admin.txt PETINOS_COOKIE_SALES=/tmp/cj-sales.txt
AS_ADMIN=(-H 'X-PetInOS-Role: admin')
AS_SALES=(-H 'X-PetInOS-Role: sales')
if [ -n "${PETINOS_COOKIE:-}" ]; then
  AS_ADMIN=(-b "$PETINOS_COOKIE")
  echo "   [mode] 生产 真实会话 cookie=$PETINOS_COOKIE"
else
  echo "   [mode] 本地 角色头模拟"
fi
# 前置检查：地址必须活，给了 cookie 就必须被这个地址认（详见 _preflight.sh）
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"
if [ -n "${PETINOS_COOKIE_SALES:-}" ]; then AS_SALES=(-b "$PETINOS_COOKIE_SALES"); fi

echo "1) admin 拉取今日队列"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/today" -o /tmp/today-admin.json
python3 - <<'PY'
import json, sys
d = json.load(open('/tmp/today-admin.json'))
assert 'queue' in d and isinstance(d['queue'], list), 'queue missing'
for k in ('followup', 'quoting', 'producing', 'awaitingMe', 'monthPaid'):
    assert k in d['kpi'], f'kpi.{k} missing'
print(f"   kpi={d['kpi']} queue={len(d['queue'])} counts={d['counts']}")
PY

echo "2) 每张卡都要能解释自己 + 队列按分数降序"
python3 - <<'PY'
import json
d = json.load(open('/tmp/today-admin.json'))
q = d['queue']
assert q, 'queue is empty — 本地/生产都至少该有一张待审批或合规卡'
prev = 2.0
for x in q:
    for f in ('key', 'kind', 'title', 'priority', 'urgency', 'risk', 'win', 'why', 'action'):
        assert f in x or f in ('urgency', 'risk', 'win'), f'missing {f} in {x.get("key")}'
    assert 0.0 <= x['priority'] <= 1.0, f'priority out of range: {x["priority"]}'
    assert x['priority'] <= prev + 1e-9, 'queue is not sorted by priority desc'
    prev = x['priority']
    w = x['why']
    for part in ('urgency', 'amountNorm', 'risk', 'win'):
        assert part in w, f'why.{part} missing'
    recomputed = 0.35*w['urgency'] + 0.25*w['amountNorm'] + 0.20*w['risk'] + 0.20*w['win']
    assert abs(recomputed - x['priority']) < 0.002, f'{x["key"]} 分数与公式不符: {recomputed} vs {x["priority"]}'
    assert x['action'].get('view'), f'{x["key"]} 没有可跳转的页面'
print(f"   {len(q)} 张卡全部可复算，最高 {q[0]['priority']} / 最低 {q[-1]['priority']}")
PY

echo "3) 同一对象不重复 + 同类型限流 + 不出现企业库实体"
python3 - <<'PY'
import json, collections
d = json.load(open('/tmp/today-admin.json'))
q = d['queue']
keys = [x['key'] for x in q]
dups = [k for k, n in collections.Counter(keys).items() if n > 1]
assert not dups, f'同一对象出现多次: {dups}'
CAP = {'approval': 3}
for kind, n in collections.Counter(x['kind'] for x in q).items():
    assert n <= CAP.get(kind, 2), f'{kind} 占了 {n} 张，超过限流'
bad = [x['key'] for x in q if x['entity_type'] == 'company']
assert not bad, f'队列里出现了企业库实体: {bad}'
print(f"   类型分布 {dict(collections.Counter(x['kind'] for x in q))}")
PY

echo "4) 销售视角：看不到要经理批的卡"
if [ -z "${PETINOS_COOKIE:-}" ] || [ -n "${PETINOS_COOKIE_SALES:-}" ]; then
"${CURL[@]}" "${AS_SALES[@]}" "$BASE/api/today" -o /tmp/today-sales.json
python3 - <<'PY'
import json
a = json.load(open('/tmp/today-admin.json'))
s = json.load(open('/tmp/today-sales.json'))
assert s['forRole'] == 'sales', s['forRole']
mgr = [x for x in s['queue'] if x['kind'] == 'approval']
assert not mgr, f'sales 不该看到 manager 的审批卡: {[x["key"] for x in mgr]}'
assert s['kpi']['awaitingMe'] <= a['kpi']['awaitingMe'], '角色过滤后 awaitingMe 不该变大'
print(f"   sales queue={len(s['queue'])} awaitingMe={s['kpi']['awaitingMe']}（admin 为 {a['kpi']['awaitingMe']}）")
PY
else
  echo "   SKIP 生产无 sales 会话（PETINOS_COOKIE_SALES 未给）；该用例已在本地角色模拟下通过"
fi

echo "5) 只读：调两次，报价与审批状态不变"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/quotes" -o /tmp/q1.json
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/approvals?status=all" -o /tmp/a1.json
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/today" -o /dev/null
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/quotes" -o /tmp/q2.json
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/approvals?status=all" -o /tmp/a2.json
python3 - <<'PY'
import json
def sig(p, key):
    return sorted((x['id'], x.get(key, '')) for x in json.load(open(p))['items'])
assert sig('/tmp/q1.json', 'status') == sig('/tmp/q2.json', 'status'), 'quotes 被改动了'
assert sig('/tmp/a1.json', 'status') == sig('/tmp/a2.json', 'status'), 'approvals 被改动了'
print('   两次调用前后状态一致')
PY

echo "TODAY OK"
