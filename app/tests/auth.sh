#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
# 密码不该写死在脚本里：本地 sandbox 与生产的 admin 口令不同，
# 写死的结果是换台机器跑就挂，还容易误判成"认证坏了"
PW="${PETINOS_PW:-PortalDev2026!}"
echo "1) login"
curl -fsS -c /tmp/petinos-auth-cookie.txt -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"admin@example.com\",\"password\":\"$PW\"}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['user']['role']=='admin'; assert d['tenant']['id']=='tenant-demo'; print('   ',d['user']['email'],d['tenant']['name'])"
echo "2) me with session"
curl -fsS -b /tmp/petinos-auth-cookie.txt "$BASE/api/auth/me" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['user']['email']=='admin@example.com'; print('   ',d['user']['name'])"
echo "3) bad password"
CODE=$(curl -s -o /tmp/auth-bad.json -w '%{http_code}' -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d '{"email":"admin@example.com","password":"wrong"}')
[[ "$CODE" == "401" ]] || { echo "expected 401"; exit 1; }
echo "4) logout"
curl -fsS -b /tmp/petinos-auth-cookie.txt -c /tmp/petinos-auth-cookie.txt -X POST "$BASE/api/auth/logout" | python3 -c "import json,sys; assert json.load(sys.stdin)['ok']"
echo "AUTH OK"
