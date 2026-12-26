#!/usr/bin/env bash
# 反向自检：把每道防线逐个拆掉，确认套件真的会红。
# 只要能全绿的测试就是没测到东西的测试。
set -uo pipefail
cd "$(dirname "$0")/../../.." || exit 1

SRV=app/server.mjs
TEST=app/tests/quote-doc-void.mjs
TMP=$(mktemp -d)
cp "$SRV" "${TMP}/server.mjs.bak"

restart() {
  lsof -nP -iTCP:7081 -sTCP:LISTEN 2>/dev/null | awk 'NR==2{print $2}' | xargs -r kill -9 2>/dev/null
  sleep 0.6
  ( set -a; . sandbox/.env; set +a; export PETINOS_API_PORT=7081; exec node "$SRV" >/tmp/void-selfcheck-srv.log 2>&1 ) &
  local i
  for i in $(seq 1 40); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7081/api/health 2>/dev/null)" = "200" ]; then return 0; fi
    sleep 0.4
  done
  return 1
}

run_case() {
  local name="$1" from="$2" to="$3" rc=0
  cp "${TMP}/server.mjs.bak" "$SRV"
  python3 - "$SRV" "$from" "$to" <<'PY'
import sys
p, a, b = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(p).read()
n = s.count(a)
if n != 1:
    print(f"__MUTATE_FAILED__ count={n}")
    sys.exit(3)
open(p, 'w').write(s.replace(a, b))
PY
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "SKIP ${name}（改不动 / 锚点不唯一，跳过）"
    cp "${TMP}/server.mjs.bak" "$SRV"
    return
  fi
  if ! restart; then
    echo "SKIP ${name}（服务起不来，跳过）"
    cp "${TMP}/server.mjs.bak" "$SRV"
    return
  fi
  local out
  out=$( set -a; . sandbox/.env; set +a; node "$TEST" 2>&1 )
  if printf '%s\n' "$out" | grep -qE '[1-9][0-9]* failed'; then
    echo "RED   ${name}  ← 拆掉后套件确实变红（预期）"
    printf '%s\n' "$out" | grep -E '^FAIL' | sed 's/^/        /'
  else
    echo "GREEN ${name}  ← 拆掉后套件仍然全绿，这条根本没测到！"
  fi
  cp "${TMP}/server.mjs.bak" "$SRV"
}

echo "=== 反向自检开始（每轮改动 server.mjs，结束后还原）==="

run_case "去掉「作废必须写原因」的接口校验" \
  "if (!reason) throw Object.assign(new Error('作废必须写明原因" \
  "if (false) throw Object.assign(new Error('作废必须写明原因"

run_case "去掉「docId 必须属于本报价」的限定" \
  "WHERE id=\$1 AND quote_id=\$2 AND tenant_id=\$3 FOR UPDATE',
      [id, quoteId, who.tenantId])).rows[0];" \
  "WHERE id=\$1 AND \$2=\$2 AND tenant_id=\$3 FOR UPDATE',
      [id, quoteId, who.tenantId])).rows[0];"

run_case "去掉「已作废不能再作废」的 409" \
  "if (doc.status === 'void') {" \
  "if (false) {"

run_case "流程视图不再排除作废件" \
  "const docRows = docAll.filter(d => d.status !== 'void');" \
  "const docRows = docAll.slice();"

run_case "客户门户不再过滤作废件" \
  "documents: d.documents.filter(x => x.status !== 'void')" \
  "documents: d.documents"

run_case "单证台账不再排除作废件" \
  "WHERE d.tenant_id = \$1 AND d.doc_type = ANY(\$2) AND d.status <> 'void'" \
  "WHERE d.tenant_id = \$1 AND d.doc_type = ANY(\$2)"

cp "${TMP}/server.mjs.bak" "$SRV"
restart && echo "=== 反向自检结束，server.mjs 已还原，服务已重启 ==="
rm -rf "$TMP"
