#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
H_JSON=(-H 'Content-Type: application/json')
H_SALES=(-H 'X-PetInOS-Role: sales')
H_MANAGER=(-H 'X-PetInOS-Role: manager')
H_FINANCE=(-H 'X-PetInOS-Role: finance')

echo "1) create low-margin quote (sales)"
QID=$(curl -fsS -X POST "$BASE/api/quotes" "${H_JSON[@]}" "${H_SALES[@]}" -d '{
  "companyId":"company-195285",
  "incoterm":"FOB Ningbo",
  "currency":"USD",
  "validUntil":"2026-11-30",
  "lines":[{"sku":"FLOW-001","product":"闭环测试牵引绳","qty":1000,"unitCost":1.00,"unitPrice":1.12}]
}' | jqpy "print(d['quote']['id'])")
echo "   $QID"

echo "2) submit -> manager approval + high risk"
APPROVAL=$(curl -fsS -X POST "$BASE/api/quotes/$QID/submit" "${H_JSON[@]}" "${H_SALES[@]}" -d '{}' | jqpy "print(d['approvalId'])")
RISK=$(curl -fsS "$BASE/api/risks" | jqpy "print([x['status'] for x in d['items'] if x['entity_id']=='$QID' and x['code']=='margin_below_floor'][0])")
[[ "$RISK" == "open" ]] || { echo "expected open risk, got $RISK"; exit 1; }
echo "   approval #$APPROVAL, manager step, risk open"

echo "3) sales cannot approve"
CODE=$(curl -s -o /tmp/petinos-denied.json -w '%{http_code}' -X POST "$BASE/api/quotes/$QID/approve" "${H_JSON[@]}" "${H_SALES[@]}" -d '{"decision":"approved"}')
[[ "$CODE" == "403" ]] || { echo "expected 403 for sales approval, got $CODE"; exit 1; }
echo "   sales -> 403"

echo "4) manager approves step 1 -> finance step 2"
NEXT=$(curl -fsS -X POST "$BASE/api/quotes/$QID/approve" "${H_JSON[@]}" "${H_MANAGER[@]}" -d '{"decision":"approved"}' | jqpy "print(d['status'], d['nextRole'], d['step'])")
[[ "$NEXT" == "pending_approval finance 2" ]] || { echo "expected finance step 2, got $NEXT"; exit 1; }
echo "   $NEXT"

echo "5) finance approves step 2 -> approved + risk resolved"
curl -fsS -X POST "$BASE/api/quotes/$QID/approve" "${H_JSON[@]}" "${H_FINANCE[@]}" -d '{"decision":"approved"}' >/dev/null
curl -fsS "$BASE/api/quotes/$QID" | jqpy "assert d['quote']['status']=='approved'; assert all(a['status']=='approved' for a in d['approvals']); assert all(r['status']=='resolved' for r in d['risks']); print('   quote approved, risks resolved')"

echo "6) auto-approval >=24%"
AUTO=$(curl -fsS -X POST "$BASE/api/quotes" "${H_JSON[@]}" "${H_SALES[@]}" -d '{
  "companyId":"company-195285","incoterm":"FOB Ningbo","currency":"USD","validUntil":"2026-11-30",
  "lines":[{"sku":"AUTO-001","product":"自动审批测试","qty":1000,"unitCost":1.00,"unitPrice":1.50}]
}' | jqpy "print(d['quote']['id'])")
RES=$(curl -fsS -X POST "$BASE/api/quotes/$AUTO/submit" "${H_JSON[@]}" "${H_SALES[@]}" -d '{}' | jqpy "assert d['autoApproved'] is True; print(d['status'])")
[[ "$RES" == "approved" ]] || { echo "expected auto approved, got $RES"; exit 1; }
echo "   $AUTO auto-approved"

echo "7) skill toggle"
curl -fsS -X POST "$BASE/api/skills/quote-pro/toggle" "${H_JSON[@]}" -d '{"enabled":false}' >/dev/null
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/skills/quote-pro/run" "${H_JSON[@]}" -d "{\"quoteId\":\"$QID\"}")
[[ "$CODE" == "409" ]] || { echo "expected 409 when disabled, got $CODE"; exit 1; }
curl -fsS -X POST "$BASE/api/skills/quote-pro/toggle" "${H_JSON[@]}" -d '{"enabled":true}' >/dev/null
echo "   disabled -> 409, re-enabled"

echo "FLOW OK: $QID"
