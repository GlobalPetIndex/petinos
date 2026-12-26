#!/usr/bin/env bash
# 地址判国家的接口测试。跑法：bash app/tests/geo-country-api.sh
#
# 分两层：纯计算（preview）不用库，批扫（scan）与采纳（apply）要库。
# 采纳那一步会真的写库，所以它自己造一条临时客户、写完就删 —— 不能靠
# 生产/沙箱里现成的客户来测，那样跑一次就把别人的数据改了。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
PY() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }

# 074 之后 RLS 是 fail-closed：scan/apply 读写 accounts 必须有租户上下文。
. "$(dirname "$0")/_auth.sh"
auth_login || true
curl() { command curl -b "$CK" "$@"; }

# 第 7 步要真写库再回读，没有沙箱库就验不了。用 77 表示"没跑"，
# 让 run-all 归到 SKIP 而不是 PASS —— 否则这个测试看起来绿了其实什么都没测。
if ! docker exec -i petinos-sandbox-db psql -U petinos -d petinos -qtAX -c 'select 1' >/dev/null 2>&1; then
  echo "SKIP geo-country-api（沙箱库不可达，apply 那一步需要真写库）"
  exit 77
fi

echo "1) preview：中文地址两条证据 → CN 确定"
curl -fsS --get "$BASE/api/accounts/geo/preview" \
  --data-urlencode "address=山东省潍坊市奎文区" \
  --data-urlencode "phone=+86 13712345678" \
  | PY "assert d['code']=='CN', d; assert d['verdict']=='certain', d['verdict']; assert len(d['evidence'])>=2; print('  ', d['text'])"

echo "2) preview：只有一条文本国名 → likely，不是 certain"
curl -fsS --get "$BASE/api/accounts/geo/preview" --data-urlencode "address=Germany" \
  | PY "assert d['code']=='DE'; assert d['verdict']=='likely', d['verdict']; print('  ', d['text'])"

echo "3) preview：国家字段写明 → certain"
curl -fsS --get "$BASE/api/accounts/geo/preview" --data-urlencode "country=Germany" \
  | PY "assert d['code']=='DE'; assert d['verdict']=='certain', d['verdict']"

echo "4) preview：裸写 Congo 必须分不清，且不给 code"
curl -fsS --get "$BASE/api/accounts/geo/preview" --data-urlencode "address=Congo" \
  | PY "assert d['verdict']=='ambiguous', d['verdict']; assert d['code'] is None, d['code']; assert {c['code'] for c in d['candidates']}=={'CG','CD'}; print('  ', d['text'])"

echo "5) preview：什么都没给 → 400，不许默认成某个国家"
code=$(curl -s -o /tmp/geo-empty.json -w '%{http_code}' "$BASE/api/accounts/geo/preview")
[ "$code" = "400" ] || { echo "  期望 400，实际 $code"; exit 1; }
echo "   400 ok"

echo "6) scan：只出建议，不写库"
curl -fsS -X POST "$BASE/api/accounts/geo/scan" -H 'content-type: application/json' -d '{"limit":200}' \
  | PY "assert d['written']==0, d['written']; assert isinstance(d['items'], list); assert set(d['tally'])<= {'certain','likely','ambiguous','unknown'}; print('   scanned', d['scanned'], d['tally'])"

echo "7) apply：临时客户写入 + 拒绝废止代码 + 清理"
TMP="geo-api-test-$$"
psql_() { docker exec -i petinos-sandbox-db psql -U petinos -d petinos -qtAX -c "$1"; }
cleanup() { psql_ "DELETE FROM petinos.accounts WHERE id='$TMP'" >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql_ "INSERT INTO petinos.accounts (id,tenant_id,name,city,address,kind) VALUES ('$TMP','tenant-demo','Geo API 测试','London','12 Baker Street, London W1U 3BW','customer')" >/dev/null

# 拒绝已废止代码（Intl 对 DD 照样给名字，所以不能用"有名字"当合法判据）
code=$(curl -s -o /tmp/geo-dd.json -w '%{http_code}' -X POST "$BASE/api/accounts/geo/apply" \
  -H 'content-type: application/json' -d "{\"id\":\"$TMP\",\"code\":\"DD\"}")
[ "$code" = "400" ] || { echo "  DD 期望 400，实际 $code"; cat /tmp/geo-dd.json; exit 1; }
echo "   DD 被拒（400）"

# 拒绝地区分组代码
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/accounts/geo/apply" \
  -H 'content-type: application/json' -d "{\"id\":\"$TMP\",\"code\":\"EU\"}")
[ "$code" = "400" ] || { echo "  EU 期望 400，实际 $code"; exit 1; }
echo "   EU 被拒（400）"

# 正常写入，且库里真的变了
curl -fsS -X POST "$BASE/api/accounts/geo/apply" -H 'content-type: application/json' \
  -d "{\"id\":\"$TMP\",\"code\":\"gb\"}" | PY "assert d['ok'] and d['written']==1; assert d['account']['country_code']=='GB', d['account']"
got=$(psql_ "SELECT rtrim(country_code)||'|'||country FROM petinos.accounts WHERE id='$TMP'")
[ "$got" = "GB|英国" ] || { echo "  库里是 ${got}，期望 GB|英国"; exit 1; }
echo "   写入并回读：$got"

echo "8) 不存在的 id → 404"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/accounts/geo/apply" \
  -H 'content-type: application/json' -d '{"id":"no-such-account","code":"CN"}')
[ "$code" = "404" ] || { echo "  期望 404，实际 $code"; exit 1; }
echo "   404 ok"

echo "GEO-COUNTRY API OK"
