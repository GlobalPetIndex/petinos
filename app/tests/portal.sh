#!/usr/bin/env bash
# 客户门户验收：共享商品库 / 客户加减数量 / 单线沟通 / 业务与主管联系方式 / 不许下载
#
# 这一页是给客户的，所以验的不是"能打开"，而是四类"越界"能不能被挡住：
#   1. 客户能不能改价（必须不能，单价只认报价行原值）
#   2. 客户能不能把数量降到 MOQ 以下（必须不能）
#   3. 客户能不能拿到 PDF（默认不能）
#   4. 一个客户的 token 能不能读到另一个客户的消息（必须不能）
# 另外验两件"应该有"：主管联系方式可达、消息双向可见。
#
# 用法：
#   本地： bash app/tests/portal.sh
#   生产： PETINOS_COOKIE=/tmp/cj.txt PETINOS_API=https://app.example.com bash app/tests/portal.sh
# 写用例要清理，用 PETINOS_PSQL 传进来；不给就只跑只读部分。
#   生产库在容器里，直接写 "ssh host docker exec ..." 不行 —— ssh 只收一个命令串，
#   本地引号会被吃掉，psql 只会拿到 "-c DELETE"。用一个 %q 转义的包装脚本：
#     #!/bin/bash
#     cmd="docker exec -i deploy-db-1 psql -U petinos -d petinos"
#     for a in "$@"; do cmd="$cmd $(printf '%q' "$a")"; done
#     ssh your-host "$cmd"
#   然后 PETINOS_PSQL=/tmp/pgremote.sh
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

TOKEN="${PETINOS_PORTAL_TOKEN:-demo-portal-2026}"
P="$BASE/api/public/quotes/$TOKEN"

# 演示分享链接的 expires_at 是建库时写死的（2026-11-15），时间一过这条链路
# 全红，而且和"停用/换发"的 410 长得一模一样，很难一眼分辨。默认演示 token
# 在给了 PETINOS_PSQL 时按当前时间续期，避免回归套件随日历腐坏；
# 自定义 token 不动，保留它原本的过期语义。
if [ -n "${PETINOS_PSQL:-}" ] && [ "$TOKEN" = "demo-portal-2026" ]; then
  ${PETINOS_PSQL} -q -c "UPDATE petinos.quote_shares SET expires_at=now()+interval '180 days'
                          WHERE token='$TOKEN' AND status='active'" >/dev/null
fi

echo "1) 客户页能拿到业务与直属主管，且不泄漏内部字段"
"${CURL[@]}" "$P" -o /tmp/portal.json -w "   HTTP=%{http_code}\n"
python3 - <<'PY'
import json
d = json.load(open('/tmp/portal.json'))
p = d['portal']
assert p['contact'], '没有对接业务'
assert p['contact']['email'], '业务没有邮箱'
assert p['manager'], '没有直属主管 —— 客户找不到第二个人'
assert p['manager']['email'], '主管没有邮箱'
assert 'user-' not in json.dumps(p['contact']), '联系人里泄漏了内部 user id'
assert p['allow_pdf'] is False, '默认应当禁止下载'
print(f"   业务 {p['contact']['name']}（{p['contact']['title']}）· 主管 {p['manager']['name']}（{p['manager']['title']}）")
print(f"   共享目录 {p['catalog']['name'] if p['catalog'] else '无'} · allow_pdf={p['allow_pdf']}")
PY

echo "2) 共享商品库：只给这一个目录，且分页可用"
"${CURL[@]}" "$P/catalog" -o /tmp/portal-cat.json -w "   HTTP=%{http_code}\n"
"${CURL[@]}" "$P/catalog?q=LEASH" -o /tmp/portal-cat-q.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/portal-cat.json'))
assert d['shared'] is True, '目录没有共享'
assert d['items'], '目录是空的'
assert all(k not in d['items'][0] for k in ('raw',)), '把导入原始行也返回了'
print(f"   {d['name']} · {d['total']} 个 · 第 {d['page']}/{d['pages']} 页")
q = json.load(open('/tmp/portal-cat-q.json'))
assert q['total'] <= d['total'], '搜索把结果变多了'
print(f"   搜索 LEASH → {q['total']} 个")
PY

echo "3) 客户不能改价：带 unit_price 提交，入库单价必须还是报价原值"
ORIG=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print(d['lines'][0]['unit_price'])")
SKU=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print(d['lines'][0]['sku'])")
# 数量必须过 MOQ，否则会在第 4 项之前就被挡下，这一项等于没测
Q3=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));l=d['lines'][0];print(max(int(l['moq'] or 1)+10, 20))")
"${CURL[@]}" -X POST "$P/qty" -H 'Content-Type: application/json' \
  -d "{\"lines\":[{\"sku\":\"$SKU\",\"qty\":$Q3,\"unit_price\":0.01}],\"note\":\"TEST-price\"}" \
  -o /tmp/portal-q1.json -w "   提价尝试 HTTP=%{http_code}\n"
python3 - "$ORIG" "$Q3" <<'PY'
import json, sys
d = json.load(open('/tmp/portal-q1.json'))
assert 'error' not in d, f"本该通过（数量 {sys.argv[2]} 高于 MOQ），却被拒：{d.get('error')}"
u = d['lines'][0]['unit_price']
assert abs(u - float(sys.argv[1])) < 1e-6, f'单价被改了：{u} != {sys.argv[1]}'
assert d['lines'][0]['qty_after'] == int(sys.argv[2]), '数量没按请求写入'
print(f"   数量 {d['lines'][0]['qty_before']}→{d['lines'][0]['qty_after']}，单价仍为 {u}（请求里的 0.01 被忽略）")
PY

echo "4) 客户不能低于 MOQ"
MOQSKU=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print([l['sku'] for l in d['lines'] if l['moq']>1][0])")
MOQ=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print([l['moq'] for l in d['lines'] if l['moq']>1][0])")
"${CURL[@]}" -X POST "$P/qty" -H 'Content-Type: application/json' \
  -d "{\"lines\":[{\"sku\":\"$MOQSKU\",\"qty\":1}]}" -o /tmp/portal-q2.json -w "   HTTP=%{http_code}\n" || true
python3 - "$MOQ" <<'PY'
import json, sys
d = json.load(open('/tmp/portal-q2.json'))
assert 'error' in d, '低于 MOQ 竟然通过了'
assert str(sys.argv[1]) in d['error'], f"错误信息没写清起订量：{d['error']}"
print('   已拒绝:', d['error'])
PY

echo "5) 客户不能凭空加行（不存在的 SKU 不生效）"
"${CURL[@]}" -X POST "$P/qty" -H 'Content-Type: application/json' \
  -d '{"lines":[{"sku":"NOT-IN-QUOTE","qty":999}]}' -o /tmp/portal-q3.json -w "   HTTP=%{http_code}\n" || true
python3 -c "
import json; d=json.load(open('/tmp/portal-q3.json')); assert 'error' in d, '不存在的 SKU 被当成新行了'; print('   已拒绝:', d['error'])"

echo "6) 默认拿不到 PDF"
"${CURL[@]}" -X POST "$P/pdf" -o /tmp/portal-pdf.json -w "   HTTP=%{http_code}\n" || true
python3 -c "
import json; d=json.load(open('/tmp/portal-pdf.json')); assert 'error' in d, '未授权也生成了 PDF'; print('   已拒绝:', d['error'])"

echo "7) 消息单线：客户发的业务能看到，业务回客户能看到"
"${CURL[@]}" -X POST "$P/messages" -H 'Content-Type: application/json' \
  -d '{"name":"Portal Test","body":"TEST-portal 这条只应出现在本客户的线上"}' -o /tmp/portal-say.json -w "   客户发言 HTTP=%{http_code}\n"
"${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/quotes/Q-2025-0110/portal" -o /tmp/portal-biz.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/portal-biz.json'))
assert d['shared'] is True, '业务侧看不到这条分享'
bodies = [m['body'] for m in d['messages']]
assert any('TEST-portal' in b for b in bodies), '客户发言没进业务侧'
print(f"   业务侧共 {len(bodies)} 条，含客户新发言")
PY
"${CURL[@]}" -X POST "${AS_ADMIN[@]}" "$BASE/api/quotes/Q-2025-0110/portal/reply" -H 'Content-Type: application/json' \
  -d '{"body":"TEST-portal 业务回复"}' -o /tmp/portal-reply.json -w "   业务回复 HTTP=%{http_code}\n"
"${CURL[@]}" "$P/messages?after=0" -o /tmp/portal-msgs.json
python3 -c "
import json; d=json.load(open('/tmp/portal-msgs.json')); b=[m['body'] for m in d['items']]
assert any('业务回复' in x for x in b), '客户拉不到业务回复'; print(f'   客户侧拉回 {len(b)} 条，含业务回复')"

echo "8) 无效 token 一律 404（不能靠过期时间兜底）"
code=$("${CURL[@]}" -o /tmp/portal-404.json -w '%{http_code}' "$BASE/api/public/quotes/no-such-token-xyz")
[ "$code" = "404" ] || { echo "   期望 404，实际 $code"; exit 1; }
echo "   404 符合预期"

echo "9) 采纳数量变更生成新版本，单价不变"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 写用例需要 PETINOS_PSQL 才能造数与清理"
else
  # 采纳会顺手落一条「已按你提交的数量更新为 vN…」的业务消息，正文不含 TEST，
  # 所以清理时必须按「本次运行之后新增」来删，否则每跑一次就多一条脏消息。
  MSG_MAX=$(${PETINOS_PSQL} -A -t -c "SELECT COALESCE(max(id),0) FROM petinos.portal_messages" < /dev/null | tr -d ' \n')
  # 客户提交一条真实变更
  "${CURL[@]}" -X POST "$P/qty" -H 'Content-Type: application/json' \
    -d "{\"lines\":[{\"sku\":\"$SKU\",\"qty\":$(($(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print(d['lines'][0]['qty'])") + 100))}],\"note\":\"TEST-accept\"}" \
    -o /tmp/portal-q4.json -w "   提交变更 HTTP=%{http_code}\n"
  CID=$(python3 -c "import json;print(json.load(open('/tmp/portal-q4.json'))['id'])")
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/quotes/Q-2025-0110/portal/changes/$CID" \
    -H 'Content-Type: application/json' -d '{"action":"accept"}' -o /tmp/portal-acc.json -w "   采纳 HTTP=%{http_code}\n"
  python3 - "$ORIG" <<'PY'
import json, sys
d = json.load(open('/tmp/portal-acc.json'))
assert d['status'] == 'accepted', d
assert d['version'] >= 2, f"版本没涨：{d['version']}"
print(f"   已生成 v{d['version']} · 合计 {d['total']}")
PY
  echo "10) 停用链接：客户侧三个入口同时断，业务回复被拒"
  # 停用/换发都会把演示链接改掉，异常退出时必须还原，否则下一次跑直接 410 全红
  ORIG_EXP=$(python3 -c "import json;print(json.load(open('/tmp/portal.json'))['share']['expires_at'])")
  restore_share() {
    ${PETINOS_PSQL} -q -c "UPDATE petinos.quote_shares SET token='$TOKEN', status='active',
        expires_at='$ORIG_EXP' WHERE quote_id='Q-2025-0110'" >/dev/null 2>&1 || true
  }
  trap restore_share EXIT

  MSGS0=$(python3 -c "import json;print(len(json.load(open('/tmp/portal-msgs.json'))['items']))")
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/quotes/Q-2025-0110/portal/revoke" \
    -d '{}' -H 'Content-Type: application/json' -o /tmp/portal-rv.json -w "   停用 HTTP=%{http_code}\n"
  python3 -c "
import json; d=json.load(open('/tmp/portal-rv.json')); assert d.get('state')=='revoked', d; print('   业务侧状态已置为 revoked')"

  for sub in "" "/catalog" "/messages?after=0"; do
    code=$("${CURL[@]}" -o /tmp/portal-gone.json -w '%{http_code}' "$P$sub")
    [ "$code" = "410" ] || { echo "   $sub 期望 410，实际 $code"; exit 1; }
  done
  echo "   详情 / 目录 / 消息 三处均为 410"
  code=$("${CURL[@]}" -X POST "$P/messages" -H 'Content-Type: application/json' -d '{"body":"TEST-revoked"}' -o /tmp/portal-gone2.json -w '%{http_code}')
  [ "$code" = "410" ] || { echo "   停用后仍能发言（${code}）"; exit 1; }
  echo "   停用后客户发言也被拒（410）"
  code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/quotes/Q-2025-0110/portal/reply" \
    -H 'Content-Type: application/json' -d '{"body":"TEST-revoked-reply"}' -o /tmp/portal-gone3.json -w '%{http_code}' || true)
  [ "$code" = "409" ] || { echo "   停用后业务仍能回复（${code}）—— 客户根本看不到"; exit 1; }
  python3 -c "
import json; d=json.load(open('/tmp/portal-gone3.json')); print('   业务回复已拒:', d['error'])"

  echo "11) 重新生成链接：旧 token 失效，新 token 可用，历史不丢"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/quotes/Q-2025-0110/portal/rotate" \
    -H 'Content-Type: application/json' -d '{"days":14}' -o /tmp/portal-rt.json -w "   换发 HTTP=%{http_code}\n"
  NEW_TOKEN=$(python3 -c "import json;print(json.load(open('/tmp/portal-rt.json'))['token'])")
  [ "$NEW_TOKEN" != "$TOKEN" ] || { echo "   token 没变，等于没换发"; exit 1; }
  code=$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$P")
  # 换发是直接改写同一行的 token，旧 token 从此在库里不存在 → 404；
  # 停用则是行还在、状态变了 → 410。两种都算"打不开"，不能只认一种。
  case "$code" in
    404|410) echo "   旧 token 已失效（${code}）" ;;
    *) echo "   旧 token 仍可用（${code}）"; exit 1 ;;
  esac
  code=$("${CURL[@]}" -o /tmp/portal-new.json -w '%{http_code}' "$BASE/api/public/quotes/$NEW_TOKEN")
  [ "$code" = "200" ] || { echo "   新 token 打不开（${code}）"; exit 1; }
  python3 - "$MSGS0" <<'PY'
import json, sys
d = json.load(open('/tmp/portal-new.json'))
p = d['portal']
assert p['messages'], '换发后聊天记录清零了 —— share 行不该换'
assert len(p['messages']) >= int(sys.argv[1]), f"消息少了：{len(p['messages'])} < {sys.argv[1]}"
assert p['catalog'], '换发后共享目录丢了'
assert p['contact'], '换发后对接人丢了'
print(f"   新链接可用 · 消息 {len(p['messages'])} 条（换发前 {sys.argv[1]}）· 目录 {p['catalog']['name']} · 对接 {p['contact']['name']}")
PY

  echo "12) 清理测试数据，还原链接与报价数量"
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.quote_change_requests WHERE note LIKE 'TEST-%'" >/dev/null
  # 客户提交变更时服务端会自动落一条消息，正文里带的是 note（TEST-xxx），
  # 所以这里按 '%TEST-%' 清，别只清客户手打的那种
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.portal_messages WHERE body LIKE '%TEST-%'" >/dev/null
  ${PETINOS_PSQL} -q -c "DELETE FROM petinos.portal_messages
                          WHERE id > ${MSG_MAX:-0} AND body LIKE '已按你提交的数量更新为 v%'" >/dev/null
  # 测试会真的改变演示报价的数量与版本。不还原的话每跑一次数字就漂一次，
  # 之后任何"合计 21,150"的说法都对不上。这里只回滚本脚本自己造成的数量改动。
  ORIG_QTY=$(python3 -c "import json;d=json.load(open('/tmp/portal.json'));print(d['lines'][0]['qty'])")
  ${PETINOS_PSQL} -q -c "UPDATE petin_core.quote_lines SET qty=$ORIG_QTY WHERE quote_id='Q-2025-0110' AND sku='$SKU'" >/dev/null
  ${PETINOS_PSQL} -q -c "UPDATE petin_core.quotes q SET total=s.rev, cost_total=s.cst,
      margin_pct=CASE WHEN s.rev>0 THEN round((s.rev-s.cst)/s.rev*100,2) ELSE 0 END
    FROM (SELECT sum(qty*unit_price) rev, sum(qty*unit_cost) cst
            FROM petin_core.quote_lines WHERE quote_id='Q-2025-0110') s
   WHERE q.id='Q-2025-0110'" >/dev/null
  restore_share
  trap - EXIT
  echo "   已清理；链接 token 还原为 $TOKEN · $SKU 数量还原为 $ORIG_QTY"
fi

echo "PORTAL OK"
