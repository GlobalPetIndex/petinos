#!/usr/bin/env bash
# Agent 集群深度内测（API 层确定性部分）：8 agent、content 工具、agent_goal 角色绑定。
# 模型端到端（content_status / CEO 多 agent / 写闸门）单独跑，见脚本末尾注释。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
CURL=(curl -fsS --noproxy '*')
[ -n "${PETINOS_COOKIE:-}" ] && CURL+=(-b "$PETINOS_COOKIE")

echo "1) roster 8 agent（含 content 内容营销官）"
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
ids=[a['id'] for a in d['items']];
assert 'content' in ids, ids;
c=[a for a in d['items'] if a['id']=='content'][0];
assert c['role']=='domain', c['role'];
assert 'content_status' in c['tools'] and 'content_produce' in c['tools'] and 'task_create' in c['tools'], c['tools'];
assert 'delegate' not in c['tools'], 'content 不应有 delegate';
print('   content tools:', ','.join(c['tools']))"

echo "2) content_* 工具已注册，content_produce 是写类（走审批）"
"${CURL[@]}" "$BASE/api/agent/tools" | jqpy "
names=[t['name'] for t in d['items']];
assert 'content_status' in names and 'content_produce' in names, names;
cs=[t for t in d['items'] if t['name']=='content_status'][0];
cp=[t for t in d['items'] if t['name']=='content_produce'][0];
assert cs['risk']=='read' and cp['risk']=='write', (cs['risk'], cp['risk']);
print('   content_status=read, content_produce=write')"

echo "3) petpipe 内容工厂可达（content 工具依赖它）"
if [ -x "$HOME/Documents/Harness/pet-content-pipeline/petpipe" ]; then
  echo "   petpipe 存在（$HOME/Documents/Harness/pet-content-pipeline）"
else
  echo "   警告：petpipe 缺失，content 工具会返回 error（可设 PETPIPE_HOME 覆盖）"
fi

echo "4) agent_goal 角色绑定：agent 参数校验（fail-closed）"
R1=$(curl -sS --noproxy '*' -X POST "$BASE/api/automation/jobs" -H 'Content-Type: application/json' \
  -d '{"kind":"agent_goal","name":"非法角色","run_at":"07:00","params":{"goal":"x","agent":"nobody"}}' 2>/dev/null)
if echo "$R1" | grep -q "agent 角色不存在"; then
  echo "   ✓ agent=nobody 被拒：$(echo "$R1" | head -c 120)"
else
  echo "   ✗ 非法角色应被拒，实际：$(echo "$R1" | head -c 200)"
  exit 1
fi
R2=$(curl -sS --noproxy '*' -X POST "$BASE/api/automation/jobs" -H 'Content-Type: application/json' \
  -d '{"kind":"agent_goal","name":"每日图文生产","run_at":"07:00","params":{"goal":"生产今日图文","agent":"content"}}' 2>/dev/null)
if echo "$R2" | grep -q "agent 角色不存在"; then
  echo "   ✗ content 是合法角色不应被角色校验拒，实际：$(echo "$R2" | head -c 200)"
  exit 1
else
  echo "   ✓ agent=content 通过角色校验（匿名 RLS 拒绝写库属预期，登录后可创建）"
fi

echo "AGENT CLUSTER DEEP API OK"
