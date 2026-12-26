#!/usr/bin/env bash
# 邮箱 / 财务真实凭证联调脚本。
# 邮箱：用 --eml 测试模式验证解析链路（无需真实凭证）；真实 IMAP/SMTP 需用户在设置页填凭证后跑。
# 财务：frankfurter 汇率是真实数据源，直接联调；应收/回款读本地真实订单数据。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
CURL=(curl -fsS --noproxy '*' -H 'x-petinos-role: admin')

echo "===== 财务 · 真实汇率联调（frankfurter）====="
"${CURL[@]}" "$BASE/api/fx/convert?from=USD&to=CNY&amount=1000" | jqpy "
assert d['source']=='frankfurter', d['source'];
assert d['result'] > 0, d['result'];
print('   1000 USD =', round(d['result'],2), 'CNY | rate', d['rate'], '| as_of', d['as_of'], '| stale', d['stale'])"

echo "===== 财务 · 应收欠款（真实订单数据）====="
"${CURL[@]}" -X POST "$BASE/api/agent/run" -H 'Content-Type: application/json' \
  -d '{"goal":"查欠款总额和逾期情况，一句话总结","agent":"finance","max_steps":4}' | jqpy "
print('   finance 简报:', (d.get('final') or '')[:160].replace(chr(10),' '))"

echo "===== 邮箱 · IMAP 解析链路（--eml 测试模式，无需真实凭证）====="
EML="tests/fixtures/inbox/01-inquiry.eml"
[ -f "$EML" ] || { echo "   缺少 $EML"; exit 1; }
python3 import/fetch_inbox.py --eml "$EML" 2>/dev/null | jqpy "
assert d['subject'] and d['from_addr'], '解析不完整';
print('   解析成功：', d['subject'][:40], '←', d['from_addr'])"

echo "===== 邮箱 · 配置状态 ====="
"${CURL[@]}" "$BASE/api/mail/settings" | jqpy "
print('   SMTP configured:', d['configured'], '| IMAP configured:', d['imap']['configured'], '| imap host:', d['imap']['host'] or '(空)')
if not (d['configured'] and d['imap']['configured']):
    print('   → 提示：真实收发需在「邮箱设置」页填 SMTP 主机/账号/口令 + IMAP 主机/账号/口令')"

echo "CONNECT OK"
