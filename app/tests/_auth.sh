#!/usr/bin/env bash
# 套件共用的登录助手。
#
# 为什么需要：074 把 RLS 改成 fail-closed 之后，**不设租户上下文就一行都看不见**。
# 以前本地 AUTH_ENFORCE=0，套件不带 cookie 也能读到 tenant-demo 的数据 —— 它们其实
# 一直在借那个越权口子，自己没意识到。现在匿名请求返回的是空集，套件必须真登录。
#
# 用法：
#   . "$(dirname "$0")/_auth.sh"
#   auth_login                      # 用 PETINOS_PW 登录 admin（可用 PETINOS_EMAIL 覆盖）
#   curl() { command curl -b "$CK" "$@"; }   # 之后所有 curl 自动带会话
#
# 没给 PETINOS_PW 时不报错，只打印一行提示，继续匿名跑 —— 让失败信息指向
# "看不到数据"，而不是让脚本在登录那一步就退出、看不到真正的问题。
auth_login() {
  local base="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
  local email="${PETINOS_EMAIL:-admin@example.com}"
  local pw="${PETINOS_PW:-}"
  local code
  CK="${CK:-$(mktemp -t petinosck.XXXXXX)}"
  export CK
  if [ -n "${PETINOS_COOKIE:-}" ]; then
    echo "   [auth] 使用外部提供的会话"
    return 0
  fi
  if [ -z "$pw" ]; then
    echo "   [auth] 未给 PETINOS_PW，按匿名跑（fail-closed 之后匿名看不到租户数据）"
    return 0
  fi
  code=$(command curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' -c "$CK" \
    -X POST "$base/api/auth/login" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\",\"password\":\"$pw\"}" 2>/dev/null) || code=000
  if [ "$code" != "200" ]; then
    # 变量后面紧跟全角括号时必须用 ${}：否则 bash 会把多字节字节当进变量名，
    # 报 "code??: unbound variable"，把真正的 HTTP 状态吞掉。
    echo "   [auth] 登录失败 HTTP ${code}（${email}）—— 后续断言会因为看不到数据而失败"
    return 1
  fi
  echo "   [auth] 已登录 $email"
  return 0
}
