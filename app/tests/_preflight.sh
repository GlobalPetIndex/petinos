#!/usr/bin/env bash
# 验收脚本的公共前置检查：先证明"我真的在这个地址上，而且这个 cookie 真的被接受"。
#
# 起因（2026-10-31）：脚本读的是 PETINOS_API，调用方传的是 PETINOS_API_BASE，
# 于是 BASE 静默退回 http://127.0.0.1:7081。本地 AUTH_ENFORCE=0，一个不被接受的
# 生产 cookie 不会 401，而是退化成 demo admin —— "生产验收 4 套全绿"其实是在本地跑的。
# 所以这里设两道门：地址必须活，给了 cookie 就必须被这个地址认。
#
# 用法：在脚本里 . "$(dirname "$0")/_preflight.sh" 后调用
#   preflight "$BASE" "${PETINOS_COOKIE:-}"
preflight() {
  local base="$1" cookie="${2:-}" code
  echo "   [target] $base"
  case "$base" in
    http://127.0.0.1:*|http://localhost:*) echo "   [target] 本地实例" ;;
    *) echo "   [target] 远端实例" ;;
  esac
  code=$(curl -sS --noproxy '*' --max-time 10 -o /dev/null -w '%{http_code}' "$base/api/health" 2>/dev/null) || code=000
  [ "$code" = "200" ] || { echo "ABORT $base 不可达（/api/health HTTP ${code}）"; exit 1; }
  if [ -n "$cookie" ]; then
    code=$(curl -sS --noproxy '*' --max-time 10 -o /dev/null -w '%{http_code}' -b "$cookie" "$base/api/auth/me" 2>/dev/null) || code=000
    [ "$code" = "200" ] || {
      echo "ABORT 会话不被 $base 接受（/api/auth/me HTTP ${code}）"
      echo "      地址和 cookie 有一个是错的；继续跑只会得出「通过」的假结论。"
      exit 1
    }
    echo "   [auth] 会话有效（$(curl -sS --noproxy '*' --max-time 10 -b "$cookie" "$base/api/auth/me" | sed -n 's/.*"email":"\([^"]*\)".*/\1/p')）"
  fi
}
