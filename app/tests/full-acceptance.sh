#!/usr/bin/env bash
# 完整验收：8 Agent 名册 + 全部关键工具 + 真实汇率 + 邮箱链路 + CEO 晨会任务。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
CURL=(curl -fsS --noproxy '*')
[ -n "${PETINOS_COOKIE:-}" ] && CURL+=(-b "$PETINOS_COOKIE")
HDR=(curl -fsS --noproxy '*' -H 'x-petinos-role: admin')

echo "1) 8 Agent 名册（顺序稳定）"
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
ids=[a['id'] for a in d['items']];
assert ids==['ceo','market','service','procurement','finance','legal','design','content'], ids;
print('   ', len(ids), '个 agent：', ','.join(ids))"

echo "2) 关键工具全部注册"
"${CURL[@]}" "$BASE/api/agent/tools" | jqpy "
names=[t['name'] for t in d['items']];
need=['delegate','content_status','content_produce','design_brain_query','design_brain_save','inbox_pull','supplier_find','supplier_orders','shipment_find','fx_convert','receivable_find','receipt_find','hs_lookup','policy_search','compliance_find','image_generate','intel_feed','intel_stats'];
missing=[n for n in need if n not in names];
assert not missing, '缺工具 '+str(missing);
print('   ', len(names), '个工具，关键工具全部就位')"

echo "3) 财务真实汇率（frankfurter）"
"${CURL[@]}" "$BASE/api/fx/convert?from=USD&to=CNY&amount=100" | jqpy "
assert d['source']=='frankfurter' and d['result']>0;
print('   100 USD =', round(d['result'],2), 'CNY | as_of', d['as_of'], '| stale', d['stale'])"

echo "4) 邮箱 IMAP 解析链路（--eml 测试模式）"
python3 import/fetch_inbox.py --eml tests/fixtures/inbox/01-inquiry.eml 2>/dev/null | jqpy "
assert d['subject'] and d['from_addr'];
print('   解析:', d['subject'][:32], '←', d['from_addr'])"

echo "5) CEO 每日晨会任务存在（agent=ceo）"
"${HDR[@]}" "$BASE/api/automation/jobs" | jqpy "
jobs=[j for j in d['items'] if j['name']=='CEO 每日晨会'];
assert jobs and jobs[0]['params']['agent']=='ceo', '缺 CEO 晨会任务';
print('   CEO 每日晨会 run_at', jobs[0]['run_at'], '| agent=ceo')"

echo "6) 采购订单工具修复验证（supplier_orders）"
"${HDR[@]}" -X POST "$BASE/api/agent/run" -H 'Content-Type: application/json' \
  -d '{"goal":"查采购订单有几单，一句话总结","agent":"procurement","max_steps":3}' | jqpy "
assert 'listOrders is not defined' not in json.dumps(d), 'supplier_orders 仍有 listOrders bug';
assert d['stop_reason']=='answered', d['stop_reason'];
print('   采购订单查询正常，', len(d.get('steps',[])), '步收口')"

echo "FULL ACCEPTANCE OK"
