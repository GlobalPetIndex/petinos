#!/usr/bin/env bash
# 造/复位「客户确认」UI 验收夹具，并把可用 token 写到 /tmp/tok2.txt
# 为什么要有这个脚本：分享行会被别的套件的 cleanup 连带删掉，
# 每次跑浏览器验收前都得重新拿一条活性链接，不能手抄上次的 token。
#
#   bash app/tests/manual/mk-accept-fixture.sh [报价号]
#   QUOTE_TOKEN=$(cat /tmp/tok2.txt) PUPPETEER_CORE=… node app/tests/manual/quote-ui-browser.mjs
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../../.."
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
QID="${1:-Q-2026-0149}"

docker exec -i petinos-sandbox-db psql -U petinos -d petinos -q -v ON_ERROR_STOP=1 \
  -v qid="$QID" -f - < "$HERE/reset-accept-fixture.sql" > /dev/null

R=$(curl -s -X POST "$BASE/api/quotes/$QID/share" \
      -H 'Content-Type: application/json' -H 'X-PetInOS-Role: admin' -d '{}')
TOK=$(printf '%s' "$R" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("token",""))')
if [ -z "$TOK" ]; then echo "取 token 失败：$R" >&2; exit 1; fi
printf '%s' "$TOK" > /tmp/tok2.txt
echo "quote: $QID"
echo "token: $TOK"
curl -s "$BASE/api/public/quotes/$TOK" \
  | python3 -c 'import sys,json;d=json.load(sys.stdin);q=d["quote"];print("quote status:",q["status"],"v",q["version"],"total",q["total"],"lines",len(d["lines"]),"acceptance:",d["portal"]["acceptance"])'
