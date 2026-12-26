#!/usr/bin/env bash
# 静态检查：shell 脚本里 `$VAR` 后面紧跟全角标点。
#
# 为什么要这条：生产首次部署 074 时，rls.sh 第 6 步登录失败，本该打印
#   「登录失败（HTTP 000），无法验证上下文：...」
# 实际打印的却是
#   app/tests/rls.sh: line 205: code??: unbound variable
# 原因是 `$code）` 里的全角右括号是多字节（EF BC 89），bash 在非 UTF-8
# 语义下把首字节 0xEF 当成变量名的一部分，于是去找一个叫 "code\xef" 的变量；
# `set -u` 下直接 unbound error 退出。
#
# 危害不在于报错，而在于**它把真正的失败原因盖住了**：看到这句话的人会以为
# 脚本本身有问题，而实际上数据库/接口才是问题所在。这类写法全在错误分支上，
# 平时永远不执行，所以功能测试再全也发现不了。
#
# 判据必须有正负控制，否则"0 处命中"可能只是 grep 写错了：
#   正控：故意造一行 $x） → 必须被抓到
#   负控：${x}）           → 必须不被抓到（花括号已定界，是合法写法）
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# 全角标点用「字面量或」而不是字符类：BSD grep / GNU grep 对多字节字符类
# 的支持不一致，写成 [）】，] 会漏。或分支是可靠的。
PATTERN='\$[A-Za-z_][A-Za-z0-9_]*(）|】|，|。|：|；|、|」|』)'

FAIL=0
say() { printf '   %s\n' "$1"; }
bad() { printf '   FAIL %s\n' "$1"; FAIL=1; }

echo "1) 正控：造一行 \$x） 必须被抓到"
TMP="$(mktemp)"; trap 'rm -f "$TMP" "$TMP2"' EXIT
printf 'set -u\nx=1\necho "失败 HTTP ${x}"\necho "失败 HTTP $x）"\n' > "$TMP"
if grep -qE "$PATTERN" "$TMP"; then
  say "已抓到：$(grep -oE "$PATTERN" "$TMP" | head -1)"
else
  bad "检测器对 \$x） 无反应 —— 下面的「0 处」不可信"
fi

echo "2) 负控：\${x}） 是合法写法，必须不被抓到"
TMP2="$(mktemp)"
printf 'set -u\nx=1\necho "失败 HTTP ${x}），无法继续"\n' > "$TMP2"
if grep -qE "$PATTERN" "$TMP2"; then
  bad "误报：\${x}） 被当成问题（$(grep -oE "$PATTERN" "$TMP2" | head -1)）"
else
  say "未误报（花括号已定界）"
fi

echo "3) 全仓库扫描（排除 node_modules / .git / 本文件）"
HITS="$(grep -rnE "$PATTERN" --include='*.sh' "$ROOT" 2>/dev/null \
  | grep -v '/node_modules/' \
  | grep -v '/\.git/' \
  | grep -v 'tests/sh-var-lint.sh' || true)"

if [ -n "$HITS" ]; then
  printf '%s\n' "$HITS" | while IFS= read -r l; do say "$l"; done
  bad "以上位置在错误分支上会抛 unbound variable，把真因盖掉（改成 \${VAR}）"
else
  say "0 处（全部已用花括号定界）"
fi

if [ "$FAIL" = "0" ]; then
  echo "SH VAR LINT OK"
else
  exit 1
fi
