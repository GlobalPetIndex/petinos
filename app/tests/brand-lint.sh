#!/usr/bin/env bash
# 静态检查：品牌改名有没有把**标识符**也一起改掉。
#
# 为什么要这条：2026-11-01 把全站文案里的 GPI 换成 GlobalPetIndex 时，
# app/server.mjs 里 `process.env.GPI_TRADE_SHOWS_URL` 被一起换成了
# `process.env.GlobalPetIndex_TRADE_SHOWS_URL`。后果不是报错，是**静默失效**：
# 运维按文档设 GPI_TRADE_SHOWS_URL，代码读的是另一个名字，于是永远回落到
# DEFAULT_URL —— 展会同步看起来成功了，只是"改过的地址不生效"。
# 这类错误没有异常、没有日志，功能测试也照样全绿，只能靠静态判据兜。
#
# 两类损坏形态：
#   ① 环境变量名里的品牌词：`GlobalPetIndex_XXX`（env 是部署侧约定键，
#      命名权在运维不在产品文案，绝不能跟着品牌改名）
#   ② 驼峰标识符被拆开：`isPaidGlobalPetIndex` / `ChatGlobalPetIndex`
#      （原本是 isPaidGPI / ChatGPI，Word 式全局替换会把缩写摊平）
#
# 判据必须带正负控制，否则"0 处命中"可能只是 grep 写错了：
#   正控：造一行 env.GlobalPetIndex_X → 必须被抓到
#         造一行 isPaidGlobalPetIndex   → 必须被抓到
#   负控：env.GPI_X 与普通文案「GlobalPetIndex 会员」→ 必须不被抓到
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# 形态①：品牌紧跟下划线加大写 → 几乎只可能是被改名的 env / 常量名。
# 形态②：小写字母紧贴品牌 → 被拆开的驼峰（isPaidGlobalPetIndex / ChatGlobalPetIndex）。
#          后缀不加 [A-Z]：真实损坏往往品牌在词尾（isPaidGPI → isPaidGlobalPetIndex）。
PAT_ENV='GlobalPetIndex_[A-Z]'
PAT_CAMEL='[a-z]GlobalPetIndex'

FAIL=0
say() { printf '   %s\n' "$1"; }
bad() { printf '   FAIL %s\n' "$1"; FAIL=1; }

TMP="$(mktemp)"; TMP2="$(mktemp)"
trap 'rm -f "$TMP" "$TMP2"' EXIT

echo "1) 正控：被改名的 env 名必须被抓到"
printf 'const u = process.env.GlobalPetIndex_TRADE_SHOWS_URL || 1;\n' > "$TMP"
if grep -qE "$PAT_ENV" "$TMP"; then
  say "已抓到：$(grep -oE "$PAT_ENV" "$TMP" | head -1)"
else
  bad "检测器对 GlobalPetIndex_XXX 无反应 —— 下面的「0 处」不可信"
fi

echo "2) 正控：被拆开的驼峰必须被抓到"
printf 'const paid = isPaidGlobalPetIndex(user);\n' > "$TMP"
if grep -qE "$PAT_CAMEL" "$TMP"; then
  say "已抓到：$(grep -oE "$PAT_CAMEL" "$TMP" | head -1)"
else
  bad "检测器对 isPaidGlobalPetIndex 无反应"
fi

echo "3) 负控：GPI_XXX 与普通中文文案必须不被抓到"
printf 'const u = process.env.GPI_TRADE_SHOWS_URL || 1;\n' > "$TMP2"
printf '品牌统一为 GlobalPetIndex，会员页面在 GlobalPetIndex 站点里。\n' >> "$TMP2"
CAMEL_HIT="$(grep -cE "$PAT_CAMEL" "$TMP2" || true)"
ENV_HIT="$(grep -cE "$PAT_ENV" "$TMP2" || true)"
if [ "$CAMEL_HIT" != "0" ] || [ "$ENV_HIT" != "0" ]; then
  bad "误报：合法写法（GPI_XXX / 纯文案 GlobalPetIndex）被当成损坏"
else
  say "GPI_XXX 与纯文案均未误报"
fi

echo "4) 全仓库扫描（排除 node_modules / .git / 本文件 / 生成物）"
HITS="$(grep -rnE "$PAT_ENV|$PAT_CAMEL" "$ROOT" \
  --include='*.mjs' --include='*.js' --include='*.ts' --include='*.tsx' \
  --include='*.sql' --include='*.sh' --include='*.json' --include='*.html' --include='*.css' \
  2>/dev/null \
  | grep -v '/node_modules/' \
  | grep -v '/\.git/' \
  | grep -v '/dist-electron/' \
  | grep -v 'tests/brand-lint.sh' || true)"

if [ -n "$HITS" ]; then
  printf '%s\n' "$HITS" | while IFS= read -r l; do say "$l"; done
  bad "以上位置把标识符当文案改了 —— 环境变量/变量名必须保持原样"
else
  say "0 处（标识符未被品牌改名波及）"
fi

if [ "$FAIL" = "0" ]; then
  echo "BRAND LINT OK"
else
  exit 1
fi
