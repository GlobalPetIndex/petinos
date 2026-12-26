#!/usr/bin/env bash
# 身份层 + 邀请制验收（A 方案数据层 / C 档① 邀请开通）
#
# 验的不是"能建个号"，而是四件容易假通过的事：
#   1. 接受邀请必须同时落三处：users / identity / identity_site_link。
#      只落两处会出现"能登录但工作台查不到这个人"或"有身份但登不进来"。
#   2. 一张邀请只能用一次；撤回、过期之后连读都不该给全量信息。
#   3. 同一租户同一邮箱不能同时挂两张待接受邀请（否则点哪张都对，账就乱）。
#   4. resolve() 的放行必须能说出依据（sources），否则出问题时无法追。
#
# 用法（和 portal.sh 一致）：
#   本地： bash app/tests/identity.sh
#   生产： PETINOS_COOKIE=/tmp/cj.txt PETINOS_API=https://app.example.com PETINOS_PSQL=/tmp/pgremote.sh \
#          bash app/tests/identity.sh
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 15)
AS_ADMIN=(-H 'X-PetInOS-Role: admin')
if [ -n "${PETINOS_COOKIE:-}" ]; then
  AS_ADMIN=(-b "$PETINOS_COOKIE"); echo "   [mode] 真实会话 cookie=$PETINOS_COOKIE"
else
  echo "   [mode] 角色头模拟（本地）"
fi
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"

TAG="qa.invite.$(date +%s)"
EMAIL="$TAG@petinos.test"
MAILBOX="sales.$TAG@petinos.test"
PW="InviteProbe2026!"
J=/tmp/identity-test.json

jq_py() { python3 -c "import json,sys;d=json.load(open('$1'));print($2)"; }

echo "1) 管理员签发邀请"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"name\":\"身份验收\",\"role\":\"sales\",\"days\":14,\"note\":\"identity test\"}" \
  -o "$J" -w '%{http_code}')
[ "$code" = "201" ] || { echo "   期望 201，实际 $code: $(cat "$J")"; exit 1; }
TOKEN=$(jq_py "$J" "d['token']")
INV_ID=$(jq_py "$J" "d['id']")
[ ${#TOKEN} -ge 32 ] || { echo "   token 太短"; exit 1; }
echo "   已签发 id=$INV_ID token=${TOKEN:0:8}…"

echo "2) 公开读取邀请（不含任何内部 id）"
"${CURL[@]}" "$BASE/api/public/invites/$TOKEN" -o /tmp/id-pub.json -w "   HTTP=%{http_code}\n"
python3 - "$EMAIL" <<'PY'
import json, sys
d = json.load(open('/tmp/id-pub.json'))
assert d['valid'] is True, d
assert d['email'].lower() == sys.argv[1].lower(), d['email']
assert d['tenant']['name'], '没有租户名'
assert 'user-' not in json.dumps(d), '邀请信息里泄漏了内部用户 id'
assert 'idn-' not in json.dumps(d), '邀请信息里泄漏了身份 id'
print(f"   租户 {d['tenant']['name']} · 角色 {d['role']} · 邀请人 {d.get('invited_by') or '—'}")
PY

echo "3) 弱密码被拒"
code=$("${CURL[@]}" -X POST "$BASE/api/public/invites/$TOKEN/accept" -H 'Content-Type: application/json' \
  -d '{"password":"short"}' -o /tmp/id-weak.json -w '%{http_code}')
[ "$code" = "400" ] || { echo "   期望 400，实际 $code"; exit 1; }
echo "   已拒绝: $(jq_py /tmp/id-weak.json "d['error']")"

echo "4) 接受邀请＝三处一起落"
code=$("${CURL[@]}" -c /tmp/id-cj.txt -X POST "$BASE/api/public/invites/$TOKEN/accept" \
  -H 'Content-Type: application/json' -d "{\"name\":\"身份验收\",\"password\":\"$PW\"}" \
  -o /tmp/id-accept.json -w '%{http_code}')
[ "$code" = "200" ] || { echo "   期望 200，实际 $code: $(cat /tmp/id-accept.json)"; exit 1; }
NEWID=$(jq_py /tmp/id-accept.json "d['user']['id']")
IDENT=$(jq_py /tmp/id-accept.json "d['identity_id']")
echo "   user=$NEWID identity=${IDENT:0:12}…"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 三处落库核对需要 PETINOS_PSQL"
else
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.users WHERE id='$NEWID'" > /tmp/id-c1
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.identity WHERE id='$IDENT'" > /tmp/id-c2
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.identity_site_link WHERE identity_id='$IDENT' AND site='petinos' AND local_user_id='$NEWID'" > /tmp/id-c3
  for f in /tmp/id-c1 /tmp/id-c2 /tmp/id-c3; do
    [ "$(tr -d ' \n' < $f)" = "1" ] || { echo "   $f 不是 1：$(cat $f)"; exit 1; }
  done
  echo "   users=1 identity=1 site_link=1"
fi

echo "5) 新账号能登录，且身份视图带得出各站链接"
"${CURL[@]}" -c /tmp/id-cj2.txt -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" -o /tmp/id-login.json -w "   登录 HTTP=%{http_code}\n"
"${CURL[@]}" -b /tmp/id-cj2.txt "$BASE/api/me/identity" -o /tmp/id-me.json -w "   身份 HTTP=%{http_code}\n"
python3 - "$EMAIL" <<'PY'
import json, sys
d = json.load(open('/tmp/id-me.json'))
assert d['identity'], '没有身份'
assert d['identity']['email_canonical'] == sys.argv[1].lower(), d['identity']
sites = {l['site'] for l in d['links']}
assert 'petinos' in sites, f'没有第二代站的链接：{sites}'
r = d['resolves']
assert r['workbench.access']['allowed'] is True, r['workbench.access']
assert r['quotes.write']['allowed'] is True, '销售岗应有 quotes.write'
assert r['quotes.approve']['allowed'] is False, '销售岗不该有 quotes.approve'
assert r['org.manage']['allowed'] is False, '销售岗不该有 org.manage'
for k, v in r.items():
    assert v['sources'], f'{k} 的放行没有依据链'
print('   身份', d['identity']['email_canonical'], '· 站点', sorted(sites))
for k, v in r.items():
    print(f"     {k}: {'允许' if v['allowed'] else '不允许'} ({v['reason']})")
PY

echo "6) 同一张邀请不能被用第二次"
code=$("${CURL[@]}" -X POST "$BASE/api/public/invites/$TOKEN/accept" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\"}" -o /tmp/id-again.json -w '%{http_code}')
[ "$code" = "409" ] || { echo "   期望 409，实际 $code"; exit 1; }
echo "   已拒绝: $(jq_py /tmp/id-again.json "d['error']")"

echo "7) 已是成员再邀请被拒"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}" -o /tmp/id-dup.json -w '%{http_code}')
[ "$code" = "409" ] || { echo "   期望 409，实际 $code"; exit 1; }
echo "   已拒绝: $(jq_py /tmp/id-dup.json "d['error']")"

echo "8) 同邮箱不能同时挂两张待接受邀请"
"${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$MAILBOX\"}" -o /tmp/id-p1.json -w "   第一张 HTTP=%{http_code}\n"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$MAILBOX\"}" -o /tmp/id-p2.json -w '%{http_code}')
[ "$code" = "409" ] || { echo "   期望 409，实际 $code"; exit 1; }
P2_ID=$(jq_py /tmp/id-p1.json "d['id']")
P2_TK=$(jq_py /tmp/id-p1.json "d['token']")
echo "   第二张已拒: $(jq_py /tmp/id-p2.json "d['error']")"

echo "9) 撤回后链接读不出全量信息，接受被拒"
"${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites/$P2_ID/revoke" -o /tmp/id-rv.json -w "   撤回 HTTP=%{http_code}\n"
"${CURL[@]}" "$BASE/api/public/invites/$P2_TK" -o /tmp/id-pub2.json
python3 -c "
import json; d=json.load(open('/tmp/id-pub2.json'))
assert d['valid'] is False and d['reason']=='revoked', d
assert 'email' not in d, '撤回后不该再回显受邀邮箱'
print('   公开读取:', d['error'])"
code=$("${CURL[@]}" -X POST "$BASE/api/public/invites/$P2_TK/accept" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\"}" -o /tmp/id-rv2.json -w '%{http_code}')
[ "$code" = "409" ] || { echo "   期望 409，实际 $code"; exit 1; }
echo "   接受已被拒: $(jq_py /tmp/id-rv2.json "d['error']")"

echo "10) 过期邀请是 410，不是 409（客户要能分清该找谁）"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 需要 PETINOS_PSQL 改过期时间"
else
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
    -d "{\"email\":\"exp.$TAG@petinos.test\"}" -o /tmp/id-exp.json -w "   签发 HTTP=%{http_code}\n"
  EXP_TK=$(jq_py /tmp/id-exp.json "d['token']")
  ${PETINOS_PSQL} -q -c "UPDATE petinos.invites SET expires_at=now()-interval '1 hour' WHERE token='$EXP_TK'" >/dev/null
  "${CURL[@]}" "$BASE/api/public/invites/$EXP_TK" -o /tmp/id-exp2.json
  python3 -c "
import json; d=json.load(open('/tmp/id-exp2.json'))
assert d['valid'] is False and d['reason']=='expired', d
print('   公开读取:', d['error'])"
  code=$("${CURL[@]}" -X POST "$BASE/api/public/invites/$EXP_TK/accept" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$PW\"}" -o /tmp/id-exp3.json -w '%{http_code}')
  [ "$code" = "410" ] || { echo "   期望 410，实际 $code"; exit 1; }
  echo "   接受返回 410: $(jq_py /tmp/id-exp3.json "d['error']")"
fi

echo "11) 角色邮箱不自动合并，落 identity_conflict"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 需要 PETINOS_PSQL"
else
  # 角色邮箱的判据是「本地部分恰好等于 info/sales/...」，所以这里必须写成 sales@，
  # 写 sales.rb@ 就不是角色邮箱了 —— 这条踩过一次，别再改回去
  RB="sales@rb.$TAG.petinos.test"
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$RB\",\"role\":\"manager\"}" -o /tmp/id-rb.json -w "   签发 HTTP=%{http_code}\n"
  RB_TK=$(jq_py /tmp/id-rb.json "d['token']")
  "${CURL[@]}" -X POST "$BASE/api/public/invites/$RB_TK/accept" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$PW\"}" -o /tmp/id-rb2.json -w "   接受 HTTP=%{http_code}\n"
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.identity_conflict WHERE email_canonical='$RB' AND reason='role_mailbox'" > /tmp/id-rb3
  n=$(tr -d ' \n' < /tmp/id-rb3)
  [ "$n" = "1" ] || { echo "   期望 1 条冲突，实际 $n"; exit 1; }
  echo "   已入队 1 条（role_mailbox）"
fi

echo "12) 已有其他站身份的邮箱，接受邀请后不新建身份（合并到同一条）"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 需要 PETINOS_PSQL 造一条跨站身份"
else
  MERGE="multi.$TAG@petinos.test"
  # 先造一个"已经在 GPI 和第一代有账号"的人
  ${PETINOS_PSQL} -q -c "INSERT INTO petinos.identity (id,email_canonical,email_display,display_name,status)
    VALUES ('idn-mrg-$TAG','$MERGE','$MERGE','老用户','active')
    ON CONFLICT (email_canonical) DO NOTHING;
    INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status)
    SELECT id,'gpi','wp-$TAG','','active' FROM petinos.identity WHERE email_canonical='$MERGE'
    ON CONFLICT (site,local_user_id) DO NOTHING;
    INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status)
    SELECT id,'petin','pt-$TAG','','active' FROM petinos.identity WHERE email_canonical='$MERGE'
    ON CONFLICT (site,local_user_id) DO NOTHING;" < /dev/null >/dev/null
  "${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/invites" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$MERGE\"}" -o /tmp/id-merge.json -w "   签发 HTTP=%{http_code}\n"
  MG_TK=$(jq_py /tmp/id-merge.json "d['token']")
  "${CURL[@]}" -X POST "$BASE/api/public/invites/$MG_TK/accept" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$PW\"}" -o /tmp/id-merge2.json -w "   接受 HTTP=%{http_code}\n"
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.identity WHERE email_canonical='$MERGE'" > /tmp/id-m1
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.identity_site_link l JOIN petinos.identity i ON i.id=l.identity_id WHERE i.email_canonical='$MERGE'" > /tmp/id-m2
  n1=$(tr -d ' \n' < /tmp/id-m1); n2=$(tr -d ' \n' < /tmp/id-m2)
  [ "$n1" = "1" ] || { echo "   身份被重复创建了：$n1 条（应当是 1）"; exit 1; }
  [ "$n2" = "3" ] || { echo "   站点链接数是 $n2（应当是 gpi+petin+petinos=3）"; exit 1; }
  echo "   仍是同一条身份，链接 gpi+petin+petinos=3"
fi

echo "13) 清理本次验收造的数据"
if [ -z "${PETINOS_PSQL:-}" ]; then
  echo "   SKIP 需要 PETINOS_PSQL"
else
  Q="DELETE FROM petinos.identity_site_link WHERE local_user_id IN (SELECT id FROM petinos.users WHERE email ILIKE '%petinos.test');
     DELETE FROM petinos.users WHERE email ILIKE '%petinos.test';
     DELETE FROM petinos.identity WHERE email_canonical ILIKE '%petinos.test';
     DELETE FROM petinos.identity_conflict WHERE email_canonical ILIKE '%petinos.test';
     DELETE FROM petinos.invites WHERE email_canonical ILIKE '%petinos.test';"
  # 一次 -c 跑完全部语句；必须把 stdin 接到 /dev/null ——
  # 远程执行走的是 `docker exec -i`，它会吃掉 stdin，之前用 while read 循环
  # 逐条执行时第一条就把后面几条从管道里吞了，脚本报「还剩 2 条」却看不出原因。
  ${PETINOS_PSQL} -q -c "$Q" < /dev/null >/dev/null
  ${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.users WHERE email ILIKE '%petinos.test'" > /tmp/id-left
  left=$(tr -d ' \n' < /tmp/id-left)
  [ "$left" = "0" ] || { echo "   还剩 $left 条测试账号"; exit 1; }
  echo "   已清理，测试账号剩 0"
fi

echo "IDENTITY OK"
