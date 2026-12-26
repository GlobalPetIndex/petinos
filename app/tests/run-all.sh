#!/usr/bin/env bash
# 回归总入口：一次跑完整套验收，最后给一张表。
#
# 为什么要有个总入口：P0-3 给 petin_core.quotes / petin_core.orders 加了 RLS，
# 这两张表被报价单、客户门户、报表三条链路共用。改动方（我）不可能记得住
# 每条链路，所以只能靠"改完就跑全套"这种笨办法兜。
#
# 用法：
#   本地：
#     set -a; . ./sandbox/.env; set +a
#     PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
#     PETINOS_APP_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos_app -d petinos' \
#     PETINOS_PW='...' bash app/tests/run-all.sh
#   指定子集：bash app/tests/run-all.sh today pipeline
#   生产：额外给 PETINOS_API、PETINOS_COOKIE（或 PETINOS_PW），其余同上。
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# 子套件里的 psql 靠 PGPASSWORD 认证。这里统一转一次，否则某个套件会
# 静默转交互式要密码 —— 提示符写 /dev/tty，而本脚本的 stdout 是管道（块缓冲），
# 表现就是"什么都没打印然后被超时杀掉"。只在外部真给了口令时才导出，
# 用 ${VAR:-} 赋空串会把调用方已有的 PGPASSWORD 清掉。
if [ -n "${POSTGRES_PASSWORD:-}" ]; then export PGPASSWORD="$POSTGRES_PASSWORD"; fi

# 默认清单：RLS 影响面所在的全链路 + 认证面
DEFAULT="today pipeline shipments portal org auth identity password-reset auth-throttle quote-pipeline notes-calendar reports enterprises account-crud letterhead settings-ui payment-schedule pay-ui shipment-bl bl-ui production-issue production-ui sample-version sample-ui inspection-qc inspection-ui doc-templates-smoke order-timeline product-paging quote-acceptance quote-doc-void quote-ui-static http-guard sh-var-lint brand-lint login-ui-static pick-ui-static i18n-ui i18n-leak rls rls-keepalive geo-country geo-country-api geo-ui-smoke owner-assign intel-sources inbox-db inbox-loop followup-scan automation-loop"
SUITES="${*:-$DEFAULT}"

say() { printf '%s\n' "$*"; }
say "target: ${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
say "suite : $SUITES"
say ""

PASS=""; FAILED=""; SKIPPED=""
for s in $SUITES; do
  if [ "$s" = "rls-keepalive" ]; then
    # 需要第二个租户的账号。沙箱里默认只有 tenant-demo，于是这条用例长期 SKIP ——
    # 而它是整个隔离体系里唯一"出问题不报错、只是查得到别人数据"的路径。
    # 现在先用夹具把第二个租户造出来（幂等、只连 sandbox/.env 的库）。
    if [ -z "${RLS_A_EMAIL:-}" ] && [ -f "$HERE/fixtures/rls-second-tenant.mjs" ]; then
      PROV=$(node "$HERE/fixtures/rls-second-tenant.mjs" 2>/dev/null) || PROV=""
      if [ -n "$PROV" ]; then eval "$PROV"; fi
    fi
    # 还是没有（生产/无库环境）就 SKIP，并且明说"没覆盖"，别让它看起来像通过
    if [ -z "${RLS_A_EMAIL:-}" ] || [ -z "${RLS_A_PW:-}" ]; then
      say "SKIP rls-keepalive（未给 RLS_A_EMAIL / RLS_A_PW，跨租户串味未覆盖）"
      SKIPPED="$SKIPPED $s"; continue
    fi
    OUT=$(BASE="${PETINOS_API:-http://127.0.0.1:7081}" \
          A_EMAIL="$RLS_A_EMAIL" A_PW="$RLS_A_PW" \
          B_EMAIL="${RLS_B_EMAIL:-${PETINOS_ADMIN_EMAIL:-admin@example.com}}" B_PW="${RLS_B_PW:-${PETINOS_PW:-}}" \
          node "$HERE/rls-keepalive.mjs" 2>&1); RC=$?
  else
    if [ -f "$HERE/$s.sh" ]; then
      OUT=$(bash "$HERE/$s.sh" 2>&1); RC=$?
    elif [ -f "$HERE/$s.mjs" ]; then
      # 纯 node 的测试（判定引擎、无浏览器渲染冒烟）没有 .sh 外壳，直接跑
      OUT=$(node "$HERE/$s.mjs" 2>&1); RC=$?
    else
      say "SKIP $s（没有这个脚本）"; SKIPPED="$SKIPPED $s"; continue
    fi
  fi
  LAST=$(printf '%s\n' "$OUT" | grep -E 'OK$|FAILED$|ABORT|^SKIP|[0-9]+ passed, 0 failed' | tail -1)
  if [ $RC -eq 0 ]; then
    PASS="$PASS $s"; say "PASS $s  ${LAST:-}"
  elif [ $RC -eq 77 ]; then
    # 77 = 「前提不满足，没跑」，不是通过也不是失败。用来区分
    # "本地没有沙箱库/没给凭据" 和 "真出了问题" —— 否则要么假绿要么狼来了。
    SKIPPED="$SKIPPED $s"; say "SKIP $s  ${LAST:-}"
  else
    FAILED="$FAILED $s"; say "FAIL $s  (rc=$RC) ${LAST:-}"
    # 失败时把最后 15 行贴出来，省得再单独跑一次才知道错在哪
    printf '%s\n' "$OUT" | tail -15 | sed 's/^/     /'
  fi
done

say ""
say "──────────────────────────────"
say "PASS:${PASS:- (none)}"
[ -n "$SKIPPED" ] && say "SKIP:${SKIPPED}"
if [ -n "$FAILED" ]; then say "FAIL:${FAILED}"; exit 1; fi
say "ALL SUITES OK"
