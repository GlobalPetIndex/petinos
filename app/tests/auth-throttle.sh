#!/usr/bin/env bash
# 登录节流与锁号验收（评估 §4.1 第 1 条）
#
# 验的是四件"看起来做了、其实没做"的事：
#   1. 锁定必须**失败关闭**：锁定期内给对的密码也不能进（否则锁了个寂寞）。
#   2. 锁的是**邮箱维度**：同一邮箱从别的 IP 来也不该放行，别的邮箱从同 IP 来不该被连坐。
#      反过来 IP 维度也要成立：同一个 IP 换着邮箱撒网，到阈值必须停。
#   3. 不能泄露"这个邮箱存不存在"：不存在时也要跑一次 scrypt，响应时间同量级。
#   4. 成功登录要清零该邮箱的失败计数（否则正常人手抖几次自己把自己锁死）。
#
# 用法：
#   本地： PETINOS_PW='...' PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' bash app/tests/auth-throttle.sh
#   生产： PETINOS_PW=$(cat /tmp/.petinos_pw) PETINOS_COOKIE=/tmp/cj.txt \
#          PETINOS_API=https://app.example.com PETINOS_PSQL=/tmp/pgremote.sh bash app/tests/auth-throttle.sh
#
# ⚠ 这个脚本会故意把测试邮箱锁掉，结束时（含异常退出）清空 auth_attempts，
#   否则线上 admin 会被自己锁 15 分钟。
set -euo pipefail
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 15)
: "${PETINOS_PSQL:?需要 PETINOS_PSQL 才能清流水，否则会把账号锁死}"
: "${PETINOS_PW:?需要 PETINOS_PW（一个真实可登录账号的密码）}"
TEST_EMAIL="${PETINOS_THROTTLE_EMAIL:-admin@example.com}"

. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"

clean() { ${PETINOS_PSQL} -q -c "DELETE FROM petinos.auth_attempts" < /dev/null >/dev/null 2>&1 || true; }
trap clean EXIT
clean

login() { # $1=email $2=password $3=ip(可选)
  local iparg=()
  [ -n "${3:-}" ] && iparg=(-H "X-Real-IP: $3")
  # macOS 自带 bash 3.2 下空数组 "${arr[@]}" 会触发 unbound variable，
  # 必须写成 ${arr[@]+"${arr[@]}"} 才安全
  curl -sS --noproxy '*' --max-time 15 ${iparg[@]+"${iparg[@]}"} -o /tmp/at-body.json -w '%{http_code}' \
    -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}"
}
body() { python3 -c "import json;d=json.load(open('/tmp/at-body.json'));print(d.get('$1',''))"; }

# 能不能从外部伪造来源 IP —— 先探测，再决定后面两条断言跑不跑。
# 生产在 nginx 后面，nginx 用 $remote_addr 覆盖写 X-Real-IP，客户端塞的头会被抹掉
# （这本身就是对的行为）。此时"换 IP"这个手法不成立，不能假装验过。
SPOOF_IP="198.51.100.7"
login "probe.ip@throttle.test" "probe-bad-pw" "$SPOOF_IP" >/dev/null || true
seen=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.auth_attempts WHERE ip='$SPOOF_IP'" < /dev/null | tr -d ' \n')
if [ "$seen" = "1" ]; then
  HONOR_IP=1; echo "   [ip] 可从外部指定来源（直连，无代理覆盖）"
else
  HONOR_IP=0; echo "   [ip] 代理覆盖了 X-Real-IP，换 IP 的断言将跳过（这正是期望的安全行为）"
fi
clean

echo "1) 连续错密码：前 5 次都是 401，次数逐次递减到 0"
for i in 1 2 3 4 5; do
  code=$(login "$TEST_EMAIL" "wrong-$i-xxxx")
  [ "$code" = "401" ] || { echo "   第 $i 次期望 401，实际 $code"; exit 1; }
  left=$(body attempts_left)
  [ "$left" = "$((5-i))" ] || { echo "   第 $i 次剩余次数应为 $((5-i))，实际 $left"; exit 1; }
done
echo "   5 次均 401，剩余次数 4→0"

echo "2) 第 6 次（阈值已到）返回 429，并带 Retry-After"
code=$(login "$TEST_EMAIL" "wrong-6-xxxx")
[ "$code" = "429" ] || { echo "   期望 429，实际 $code"; exit 1; }
ra=$(curl -sS --noproxy '*' -D - -o /dev/null --max-time 15 -X POST "$BASE/api/auth/login" \
  -H 'Content-Type: application/json' -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"wrong-7\"}" \
  | tr -d '\r' | grep -i '^retry-after:' | awk '{print $2}')
[ -n "$ra" ] && [ "$ra" -gt 0 ] || { echo "   没有 Retry-After 头"; exit 1; }
echo "   429 · Retry-After=${ra}s · $(body error)"

echo "3) 锁定期内给正确密码也不能进（失败关闭）"
code=$(login "$TEST_EMAIL" "$PETINOS_PW")
[ "$code" = "429" ] || { echo "   期望 429（失败关闭），实际 $code"; exit 1; }
echo "   正确密码同样 429"

echo "4) 换来源拿同一邮箱，仍被邮箱维度拦住"
if [ "$HONOR_IP" = "1" ]; then
  code=$(login "$TEST_EMAIL" "$PETINOS_PW" "198.51.100.7")
  [ "$code" = "429" ] || { echo "   期望 429，实际 $code"; exit 1; }
  echo "   换 IP 仍 429（锁的是邮箱，不是全局）"
else
  echo "   SKIP 无法伪造来源 IP；邮箱维度已由第 3 项证明（正确密码也进不去）"
fi

echo "5) 解锁后正确密码可以登录，且失败计数被清零"
clean
code=$(login "$TEST_EMAIL" "$PETINOS_PW")
[ "$code" = "200" ] || { echo "   期望 200，实际 $code"; exit 1; }
n=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.auth_attempts WHERE email_canonical=lower('$TEST_EMAIL') AND ok=false" < /dev/null | tr -d ' \n')
[ "$n" = "0" ] || { echo "   成功登录后仍残留 $n 条失败记录"; exit 1; }
echo "   登录成功，该邮箱失败流水 0 条"

echo "6) IP 维度：同一来源换着邮箱撒网，到阈值必须停"
clean
SRC=(); [ "$HONOR_IP" = "1" ] && SRC=("203.0.113.9")
for i in $(seq 1 20); do
  login "victim$i@throttle.test" "bad-password-x" ${SRC[@]+"${SRC[@]}"} >/dev/null
done
code=$(login "fresh@throttle.test" "bad-password-x" ${SRC[@]+"${SRC[@]}"})
[ "$code" = "429" ] || { echo "   期望 429，实际 $code"; exit 1; }
echo "   第 21 个邮箱同样 429（IP 维度生效，与邮箱维度无关）"
if [ "$HONOR_IP" = "1" ]; then
  code=$(login "fresh@throttle.test" "bad-password-x" "198.51.100.7")
  [ "$code" = "401" ] || { echo "   换 IP 后应恢复 401，实际 $code"; exit 1; }
  echo "   换 IP 后恢复 401（没有连坐别的来源）"
else
  echo "   SKIP 无法伪造来源 IP；换来源是否恢复 401 未验证"
fi

echo "7) 不泄露邮箱是否存在：响应时间同量级"
clean
t1=$(curl -sS --noproxy '*' -o /dev/null -w '%{time_total}' --max-time 15 -X POST "$BASE/api/auth/login" \
     -H 'Content-Type: application/json' -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"zzzz\"}")
clean
t2=$(curl -sS --noproxy '*' -o /dev/null -w '%{time_total}' --max-time 15 -X POST "$BASE/api/auth/login" \
     -H 'Content-Type: application/json' -d '{"email":"definitely-not-a-user@throttle.test","password":"zzzz"}')
python3 - "$t1" "$t2" <<'PY'
import sys
a, b = float(sys.argv[1]), float(sys.argv[2])
lo, hi = min(a, b), max(a, b)
ratio = hi / max(lo, 1e-6)
assert ratio < 3.5, f'存在/不存在耗时差 {ratio:.1f}x（{a*1000:.0f}ms vs {b*1000:.0f}ms）—— 可被用来枚举邮箱'
print(f"   存在 {a*1000:.0f}ms · 不存在 {b*1000:.0f}ms · 比值 {ratio:.2f}x")
PY

echo "8) 清理流水，恢复可登录"
clean
code=$(login "$TEST_EMAIL" "$PETINOS_PW")
[ "$code" = "200" ] || { echo "   收尾登录失败 $code"; exit 1; }
echo "   已清空 auth_attempts，账号可正常登录"

echo "THROTTLE OK"
