#!/usr/bin/env bash
# 报表 / 设置验收（规格 5.12 / 5.15）
#
# 报表最怕的不是算错，是"自相矛盾"：一页里两个数字用不同口径，
# 用户发现一次就再也不信这一页。所以这里验的是内部一致性：
#   1. 毛利分档的合计必须等于窗口内报价总数；
#   2. 准点率必须等于 准点数 ÷ 可比数；
#   3. 赢单率必须等于 成交 ÷ (成交 + 丢单)；
#   4. 窗口越长，报价数只能不减（7 ≤ 30 ≤ 365）。
# 设置页验三件：读写往返、非法值被拒、销售角色看不到（org.view 门槛）。
# 报表对销售是**开放**的（quotes.read）—— 2026-11-01 拍板保留现状，见第 6 段。
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 10)
AS_ADMIN=(-H 'X-PetInOS-Role: admin')
AS_SALES=(-H 'X-PetInOS-Role: sales')
SALES_OK=1
if [ -n "${PETINOS_COOKIE:-}" ]; then
  AS_ADMIN=(-b "$PETINOS_COOKIE")
  if [ -n "${PETINOS_COOKIE_SALES:-}" ]; then AS_SALES=(-b "$PETINOS_COOKIE_SALES"); else SALES_OK=0; fi
  echo "   [mode] 真实会话 cookie=$PETINOS_COOKIE"
else
  echo "   [mode] 角色头模拟（本地）"
fi
# 前置检查：地址必须活，给了 cookie 就必须被这个地址认（详见 _preflight.sh）
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"

echo "1) 报表区块齐全"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/reports?range=30" -o /tmp/rep.json -w "   HTTP=%{http_code}\n"
python3 - <<'PY'
import json
d = json.load(open('/tmp/rep.json'))
for k in ('range','pipeline','quotes','orders','shipments','documents','customers','activity'):
    assert k in d, f'missing {k}'
print("   区块:", ", ".join(d.keys()))
PY

echo "2) 内部一致性：毛利分档合计 = 报价数；准点率 = 准点/可比；赢单率 = 成交/(成交+丢单)"
python3 - <<'PY'
import json
d = json.load(open('/tmp/rep.json'))
q = d['quotes']
bucket_sum = sum(b['count'] for b in q['marginBuckets'])
status_sum = sum(s['count'] for s in q['byStatus'])
assert bucket_sum == q['total'] == status_sum, f"毛利分档 {bucket_sum} / 状态 {status_sum} / 总数 {q['total']} 不一致"
sh = d['shipments']
expect = round(sh['onTime'] / sh['measured'] * 100) if sh['measured'] else None
assert expect == sh['onTimePct'], f"准点率不符: {sh['onTime']}/{sh['measured']} vs {sh['onTimePct']}"
st = {x['stage']: x['count'] for x in d['pipeline']['byStage']}
won, lost = st.get('won', 0), st.get('lost', 0)
if won + lost:
    assert d['pipeline']['conversionPct'] == round(won / (won + lost) * 100), d['pipeline']['conversionPct']
print(f"   毛利分档 {bucket_sum} = 报价 {q['total']}；准点 {sh['onTime']}/{sh['measured']} = {sh['onTimePct']}%；赢单 {won}/{won+lost}")
PY

echo "3) 窗口单调：7 ≤ 30 ≤ 365 天的报价数不减"
for r in 7 30 365; do
  "${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/reports?range=$r" -o "/tmp/rep-$r.json"
done
python3 - <<'PY'
import json
ns = [json.load(open(f'/tmp/rep-{r}.json'))['quotes']['total'] for r in (7, 30, 365)]
assert ns[0] <= ns[1] <= ns[2], f"窗口单调性被破坏: {ns}"
print("   7/30/365 天报价数:", ns)
PY

echo "4) 设置：读取与非法值拒绝"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/settings" -o /tmp/set1.json -w "   GET HTTP=%{http_code}\n"
ORIG_COLOR=$(python3 -c "import json;print(json.load(open('/tmp/set1.json'))['tenant']['brand_color'])")
"${CURL[@]}" "${AS_ADMIN[@]}" -X PATCH "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d '{"brand_color":"not-a-color"}' -o /tmp/set-bad.json -w "   非法品牌色 HTTP=%{http_code}\n"
python3 -c "
import json;d=json.load(open('/tmp/set-bad.json'));assert '#RRGGBB' in d.get('error',''),d;print('   被拒绝:',d['error'])"
"${CURL[@]}" "${AS_ADMIN[@]}" -X PATCH "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d '{"currency":"RMB1"}' -o /tmp/set-bad2.json -w "   非法币种 HTTP=%{http_code}\n"

echo "4b) 会话列表：当前这条必须被标出来，且计数是真数不是列表长度"
WANT_CUR=$([ -n "${PETINOS_COOKIE:-}" ] && echo 1 || echo 0)
python3 - "$WANT_CUR" <<'PY'
import json, sys
want = sys.argv[1] == '1'
d = json.load(open('/tmp/set1.json'))
s = d['sessions']; total = d.get('sessionTotal')
assert isinstance(total, int) and total >= len(s), f'sessionTotal 不可信: {total} vs {len(s)}'
cur = [x for x in s if x.get('current')]
assert 'token_hash' not in json.dumps(s), '会话哈希不该出现在接口里'
if want:
    assert len(cur) == 1, f'当前会话应恰好 1 条，实际 {len(cur)}'
    print(f"   共 {total} 条，返回 {len(s)} 条，当前会话被标出 1 条")
else:
    # 本地用角色头冒充，没有 cookie 就没有"当前会话"这个概念
    assert len(cur) == 0, f'角色头模式下不该有 current，实际 {len(cur)}'
    print(f"   共 {total} 条，返回 {len(s)} 条，角色头模式不标当前会话")
PY

echo "5) 设置：写入后读回一致（改完立刻复原）"
"${CURL[@]}" "${AS_ADMIN[@]}" -X PATCH "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d '{"brand_color":"#1a2b3c"}' -o /tmp/set-w.json -w "   PATCH HTTP=%{http_code}\n"
python3 -c "
import json;d=json.load(open('/tmp/set-w.json'));assert d['tenant']['brand_color']=='#1a2b3c',d['tenant'];print('   写入生效 #1a2b3c')"
"${CURL[@]}" "${AS_ADMIN[@]}" -X PATCH "$BASE/api/settings" -H 'Content-Type: application/json' \
  -d "{\"brand_color\":\"$ORIG_COLOR\"}" -o /tmp/set-restore.json -w "   复原 HTTP=%{http_code}\n"
python3 -c "
import json;d=json.load(open('/tmp/set-restore.json'));print('   已复原为',d['tenant']['brand_color'])"

echo "6) 权限边界：销售能看报表（quotes.read），不能碰设置（org.view）"
if [ "$SALES_OK" = "0" ]; then
  echo "   SKIP 生产无销售会话（PETINOS_COOKIE_SALES 未给）"
else
# 2026-11-01 拍板：报表保留在 quotes.read —— 销售要能看自己的商机转化与回款情况，
# 收紧到 org.view 会把销售挡在自己的数据外面。设置仍然只给 org.view/org.manage。
REP_CODE=$("${CURL[@]}" "${AS_SALES[@]}" "$BASE/api/reports" -o /tmp/rep-sales.json -w '%{http_code}')
SET_CODE=$("${CURL[@]}" "${AS_SALES[@]}" "$BASE/api/settings" -o /tmp/set-sales.json -w '%{http_code}')
echo "   sales 报表 HTTP=${REP_CODE}（期望 200）"
echo "   sales 设置 HTTP=${SET_CODE}（期望 403）"
[ "$REP_CODE" = "200" ] || { echo "   报表不该把销售挡在外面：HTTP $REP_CODE"; exit 1; }
[ "$SET_CODE" = "403" ] || { echo "   设置该把销售挡住：HTTP $SET_CODE"; exit 1; }
python3 - <<'PY'
import json
d = json.load(open('/tmp/rep-sales.json'))
assert 'error' not in d, f'报表返回了错误：{d}'
for k in ('pipeline', 'quotes', 'orders', 'shipments', 'receivables'):
    assert k in d, f'销售看到的报表缺区块 {k}'
s = json.load(open('/tmp/set-sales.json'))
assert 'org.view' in s.get('error', ''), f'设置没被 org.view 拦住：{s}'
print("   销售可看报表、不可看设置 —— 与 2026-11-01 的决定一致")
PY
fi

echo "REPORTS OK"
