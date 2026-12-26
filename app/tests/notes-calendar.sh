#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
# 074 之后 RLS 是 fail-closed：匿名请求一行都看不到，套件必须自带会话。
. "$(dirname "$0")/_auth.sh"
auth_login || true
curl() { command curl -b "$CK" "$@"; }
echo "1) notes"
curl -fsS "$BASE/api/notes" | jqpy "assert len(d['items'])>=2; print('   notes',len(d['items']))"
NID=$(curl -fsS -X POST "$BASE/api/notes" -H 'Content-Type: application/json' -d '{"title":"TEST NOTE","body":"hello","tags":["test"]}' | jqpy "print(d['id'])")
curl -fsS -X PUT "$BASE/api/notes/$NID" -H 'Content-Type: application/json' -d '{"title":"TEST NOTE 2","pinned":true}' | jqpy "assert d['title']=='TEST NOTE 2' and d['pinned'] is True"
curl -fsS -X DELETE "$BASE/api/notes/$NID" | jqpy "assert str(d['deleted'])=='$NID'"
echo "2) calendar"
curl -fsS "$BASE/api/calendar" | jqpy "assert len(d['items'])>=3; print('   events',len(d['items']))"
EID=$(curl -fsS -X POST "$BASE/api/calendar" -H 'Content-Type: application/json' -d '{"title":"TEST EVENT","start_at":"2026-11-01T09:00:00+08:00","event_type":"task"}' | jqpy "print(d['id'])")
curl -fsS -X PUT "$BASE/api/calendar/$EID" -H 'Content-Type: application/json' -d '{"title":"TEST EVENT 2"}' | jqpy "assert d['title']=='TEST EVENT 2'"
curl -fsS -X DELETE "$BASE/api/calendar/$EID" | jqpy "assert str(d['deleted'])=='$EID'"
echo "NOTES CALENDAR OK"
