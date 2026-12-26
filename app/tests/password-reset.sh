#!/usr/bin/env bash
# 找回密码 / 重置链接验收（P0-2）
#
# 这个脚本验的不是"能改密码"，而是六件容易假通过的事：
#   1. 重置成功必须踢掉该用户全部会话。密码被重置的常见前提就是号已经被别人登进去了，
#      只换密码不踢会话 = 换了锁芯留着钥匙。要验的是"旧 cookie 立刻失效"，不是"新密码能登"。
#   2. 一次性。同一条链接第二次提交必须 410，而且密码不能再被改。
#   3. 新签发即撤销旧的。两张链接同时有效 = "以哪条为准"没人答得上来。
#   4. 自助申请的响应与"邮箱是否存在"无关 —— 字段、顺序、状态码全都要一样，
#      否则这就是一个免费的账号枚举接口。
#   5. 重置成功后要清掉该邮箱的登录失败流水。否则密码刚改好，人还被锁在门外 15 分钟。
#   6. 弱口令必须挡在重置这一关——这是攻击者最想要的那个入口。
#
# 用法（和 identity.sh 一致）：
#   本地： PETINOS_PW='PortalDev2026!' \
#          PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
#          bash app/tests/password-reset.sh
#   生产： PETINOS_COOKIE=/tmp/cj.txt PETINOS_API=https://app.example.com PETINOS_PSQL=/tmp/pgremote.sh \
#          bash app/tests/password-reset.sh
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

TS=$(date +%s)
EMAIL="reset.$TS@petinos.test"
PW0="Old-Kestrel-2026"
PW1="Zt7#Kumquat-Valley"
PW2="Vb4@Larkspur-77"
J=/tmp/pr.json
FAIL=0

jq_py() { python3 -c "import json,sys;d=json.load(open('$1'));print($2)"; }
say()  { printf '   %s\n' "$1"; }
bad()  { printf '   FAIL %s\n' "$1"; FAIL=1; }
expect_code() { [ "$1" = "$2" ] || bad "期望 HTTP $2，实际 $1 $(cat "$J" 2>/dev/null | head -c 160)"; }
expect_code_msg() { [ "$1" = "$2" ] || bad "$3（期望 $2，实际 $1）$(cat "$J" 2>/dev/null | head -c 160)"; }

# 清场：只清本次运行造出来的东西（按 TAG 匹配，绝不写 delete-all）
clean() {
  [ -z "${PETINOS_PSQL:-}" ] && return 0
  ${PETINOS_PSQL} -q -c "
    DELETE FROM petinos.password_resets WHERE user_id IN (SELECT id FROM petinos.users WHERE email LIKE 'reset.$TS@%');
    DELETE FROM petinos.sessions WHERE user_id IN (SELECT id FROM petinos.users WHERE email LIKE 'reset.$TS@%');
    DELETE FROM petinos.auth_attempts WHERE email_canonical LIKE 'reset.$TS@%';
    DELETE FROM petinos.users WHERE email LIKE 'reset.$TS@%';" < /dev/null >/dev/null 2>&1 || true
}
trap clean EXIT

echo "0) 造一个被测成员（口令 ${PW0}）"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/org/users" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"name\":\"重置验收\",\"role\":\"sales\",\"password\":\"$PW0\"}" -o "$J" -w '%{http_code}')
expect_code "$code" 201
UID_=$(jq_py "$J" "d['user']['id']")
say "成员已建 id=$UID_ $EMAIL"

login() { # $1=email $2=password $3=cookiejar → 打印状态码
  local jar="${3:-/tmp/pr-cj.txt}"
  rm -f "$jar"
  "${CURL[@]}" -c "$jar" -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" -o "$J" -w '%{http_code}'
}

echo "1) 成员先正常登录一次（为第 4 步准备一个'活着的旧会话'）"
code=$(login "$EMAIL" "$PW0" /tmp/pr-old-cj.txt)
expect_code "$code" 200
OLDCOOKIE=$(awk '/petinos_session/{print $7}' /tmp/pr-old-cj.txt | tail -1)
[ -n "$OLDCOOKIE" ] || bad "没拿到旧会话 cookie"
say "旧会话已建立（${OLDCOOKIE:0:8}…）"

echo "2) 管理员签发重置链接"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/org/users/$UID_/reset-link" \
  -H 'Content-Type: application/json' -d '{"hours":1}' -o "$J" -w '%{http_code}')
expect_code "$code" 200
TOK1=$(jq_py "$J" "d['token']")
[ ${#TOK1} -ge 40 ] || bad "token 长度异常（${#TOK1}）"
say "链接已签发 /r/${TOK1:0:8}…"

echo "3) 公开读取链接信息（只给脱敏邮箱，不给内部 id）"
code=$("${CURL[@]}" "$BASE/api/auth/reset/$TOK1" -o "$J" -w '%{http_code}')
expect_code "$code" 200
python3 - "$EMAIL" <<'PY'
import json, sys
d = json.load(open('/tmp/pr.json'))
email = sys.argv[1]
local, domain = email.split('@')
# 脱敏规则：本地部分只留首字母 + ***，域名保留（服务端 mask() 就是这么做的）
expect = f"{local[0]}***@{domain}"
assert d['valid'] is True, d
assert d['email'] == expect, f"脱敏结果不对：期望 {expect}，实际 {d['email']}"
assert 'user-' not in json.dumps(d), '链接信息里泄漏了内部用户 id'
assert local not in json.dumps(d), '链接信息里出现了完整邮箱——公开端点不该回显'
print(f"   脱敏邮箱 {d['email']} · 租户 {d.get('tenant') or '—'}")
PY

echo "4) 弱口令挡在重置这一关"
# 策略已放宽为「长度 / 重复字符 / 精确命中弱口令表」，
# 所以这里只用这三类各自的代表：太短、单字符重复、表内精确值。
for weak in 'short' 'aaaaaaaaaaaa' '1234567890' 'qwertyuiop'; do
  code=$("${CURL[@]}" -X POST "$BASE/api/auth/reset/$TOK1" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$weak\"}" -o "$J" -w '%{http_code}')
  case "$code" in 400) ;; *) bad "弱口令 [$weak] 没有被拒（HTTP ${code}）";; esac
done
say "short / 单字符重复 / 常见密码 全部 400"

echo "5) 提交新密码 → 成功，并踢掉旧会话"
code=$("${CURL[@]}" -X POST "$BASE/api/auth/reset/$TOK1" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW1\"}" -o "$J" -w '%{http_code}')
expect_code "$code" 200
KILLED=$(jq_py "$J" "d.get('sessions_killed') or 0")
[ "${KILLED:-0}" -ge 1 ] || bad "没有踢掉任何会话（sessions_killed=${KILLED}）"
say "已改密，踢掉 $KILLED 个会话"

code=$(curl -sS --noproxy '*' --max-time 10 -o /dev/null -w '%{http_code}' \
  -b "petinos_session=$OLDCOOKIE" "$BASE/api/auth/me")
[ "$code" = "401" ] || bad "旧 cookie 仍然可用（/api/auth/me = ${code}）—— 换了密码却没踢人"
say "旧 cookie 已失效（/api/auth/me = ${code}）"

echo "6) 旧口令登不进，新口令可以"
code=$(login "$EMAIL" "$PW0" /tmp/pr-x.txt); expect_code_msg "$code" 401 "旧口令仍可登录"
code=$(login "$EMAIL" "$PW1" /tmp/pr-cj.txt);  expect_code "$code" 200
say "旧口令 401 · 新口令 200"

echo "7) 一次性：同一条链接第二次必须 410"
code=$("${CURL[@]}" -X POST "$BASE/api/auth/reset/$TOK1" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW2\"}" -o "$J" -w '%{http_code}')
expect_code_msg "$code" 410 "重复使用同一条链接"
code=$(login "$EMAIL" "$PW2" /tmp/pr-x.txt)
[ "$code" = "401" ] || bad "重复提交竟然改掉了密码（新口令登录 ${code}）"
say "第二次 410，且口令没被改成 $PW2"

echo "8) 新签发即撤销旧的（两条链接不能同时有效）"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/org/users/$UID_/reset-link" \
  -H 'Content-Type: application/json' -d '{"hours":1}' -o "$J" -w '%{http_code}')
expect_code "$code" 200
TOK2=$(jq_py "$J" "d['token']")
code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/org/users/$UID_/reset-link" \
  -H 'Content-Type: application/json' -d '{"hours":1}' -o "$J" -w '%{http_code}')
expect_code "$code" 200
TOK3=$(jq_py "$J" "d['token']")
code=$("${CURL[@]}" "$BASE/api/auth/reset/$TOK2" -o "$J" -w '%{http_code}')
expect_code "$code" 200
REASON=$(jq_py "$J" "d.get('reason','')")
[ "$REASON" = "revoked" ] || bad "旧链接的失效原因应是 revoked，实际 '$REASON'"
code=$("${CURL[@]}" "$BASE/api/auth/reset/$TOK3" -o "$J" -w '%{http_code}')
expect_code "$code" 200
say "第 2 条 → revoked · 第 3 条 → 仍有效"

echo "9) 过期链接（把 expires_at 往前拨）"
if [ -z "${PETINOS_PSQL:-}" ]; then
  say "SKIP 需要 PETINOS_PSQL 改过期时间"
else
  # 注意 convert_to：Node 那边是 sha256(令牌字符串的 UTF-8 字节)，
  # 不是 sha256('...'::bytea)（后者在 escape 格式下会把字符串当字面量）。
  # 这里必须回读受影响行数：哈希口径一旦不一致，UPDATE 会静默命中 0 行，
  # 后面"链接仍然有效"就会看起来像普通通过。
  NUP=$(${PETINOS_PSQL} -A -t -c "WITH u AS (UPDATE petinos.password_resets SET expires_at=now()-interval '5 minutes' WHERE token_hash=encode(sha256(convert_to('$TOK3','UTF8')),'hex') RETURNING 1) SELECT count(*) FROM u" < /dev/null | tr -d ' \n')
  [ "${NUP:-0}" = "1" ] || bad "过期用例没有命中令牌行（受 $NUP 行）—— 哈希口径与 Node 不一致"
  code=$("${CURL[@]}" "$BASE/api/auth/reset/$TOK3" -o "$J" -w '%{http_code}')
  expect_code "$code" 200
  REASON=$(jq_py "$J" "d.get('reason','')")
  [ "$REASON" = "expired" ] || bad "过期链接原因应是 expired，实际 '$REASON'"
  code=$("${CURL[@]}" -X POST "$BASE/api/auth/reset/$TOK3" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$PW2\"}" -o "$J" -w '%{http_code}')
  expect_code_msg "$code" 410 "过期链接仍然能改密码"
  say "读取 reason=expired · 提交 410"
fi

echo "10) 自助申请：存在 / 不存在 的响应必须一模一样"
"${CURL[@]}" -X POST "$BASE/api/auth/forgot" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}" -o /tmp/pr-f1.json -w '' 
"${CURL[@]}" -X POST "$BASE/api/auth/forgot" -H 'Content-Type: application/json' \
  -d "{\"email\":\"nobody.$TS@nowhere.test\"}" -o /tmp/pr-f2.json -w ''
A=$(cat /tmp/pr-f1.json); B=$(cat /tmp/pr-f2.json)
[ "$A" = "$B" ] || bad "两者响应不同 —— 可以枚举账号：[$A] vs [$B]"
say "响应一致：$A"

if [ -n "${PETINOS_PSQL:-}" ]; then
  N=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.password_resets r JOIN petinos.users u ON u.id=r.user_id WHERE u.email='$EMAIL' AND r.channel='self' AND r.status='pending'" < /dev/null | tr -d ' \n')
  [ "${N:-0}" = "1" ] || bad "自助申请应留下 1 条 self/pending 记录，实际 ${N:-0}"
  say "自助申请已落库（channel=self），等管理员转达"
else
  say "SKIP 未核对自助申请是否落库（需要 PETINOS_PSQL）"
fi

echo "11) 管理员待办里能看到这条发不出去的申请"
code=$("${CURL[@]}" "${AS_ADMIN[@]}" "$BASE/api/org/password-resets" -o "$J" -w '%{http_code}')
expect_code "$code" 200
python3 - "$EMAIL" <<'PY'
import json, sys
d = json.load(open('/tmp/pr.json'))
hit = [x for x in d['items'] if x['email'] == sys.argv[1]]
assert hit, f"待办里没有 {sys.argv[1]}：{[x['email'] for x in d['items']]}"
assert hit[0].get('user_id'), '待办行缺 user_id，前端"处理"按钮会 404'
assert isinstance(d.get('mail_available'), bool), '缺 mail_available 标志'
print(f"   待办 {len(d['items'])} 条 · 邮件通道 {'已通' if d['mail_available'] else '未配置'}")
PY

echo "12) 锁号状态下重置可以立刻解封（重置必须清失败流水）"
for i in 1 2 3 4 5; do login "$EMAIL" "wrong-$i" /tmp/pr-x.txt > /dev/null || true; done
code=$(login "$EMAIL" "$PW1" /tmp/pr-x.txt)
[ "$code" = "429" ] || say "（提示）连续 5 次错误后状态 ${code}，本环境未触发锁号，第 12 项部分跳过"
if [ "$code" = "429" ]; then
  code=$("${CURL[@]}" "${AS_ADMIN[@]}" -X POST "$BASE/api/org/users/$UID_/reset-link" \
    -H 'Content-Type: application/json' -d '{"hours":1}' -o "$J" -w '%{http_code}')
  expect_code "$code" 200
  TOK4=$(jq_py "$J" "d['token']")
  code=$("${CURL[@]}" -X POST "$BASE/api/auth/reset/$TOK4" -H 'Content-Type: application/json' \
    -d "{\"password\":\"$PW1\"}" -o "$J" -w '%{http_code}')
  expect_code "$code" 200
  code=$(login "$EMAIL" "$PW1" /tmp/pr-x.txt)
  expect_code_msg "$code" 200 "重置之后仍然被锁在门外（失败流水没清）"
  say "锁号中重置 → 立刻可登录（失败流水已清）"
fi

echo "13) 清理"
clean
if [ -n "${PETINOS_PSQL:-}" ]; then
  L=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.users WHERE email LIKE 'reset.$TS@%'" < /dev/null | tr -d ' \n')
  [ "${L:-1}" = "0" ] || bad "清理不干净，还剩 $L 个测试账号"
  say "测试账号与流水已清空"
fi

if [ "$FAIL" = "0" ]; then echo "PASSWORD-RESET OK"; else echo "PASSWORD-RESET FAILED"; exit 1; fi
