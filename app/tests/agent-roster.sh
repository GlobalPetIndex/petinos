#!/usr/bin/env bash
# Agent 集群名册验收：7 个 Agent、CEO 编排角色、工具白名单、delegate 注册。
# 纯端点断言，不触发模型调用（快）。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" "${PETINOS_COOKIE:-}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
CURL=(curl -fsS --noproxy '*')
[ -n "${PETINOS_COOKIE:-}" ] && CURL+=(-b "$PETINOS_COOKIE")

echo "1) roster 列表（7 个 Agent，顺序稳定）"
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
assert d['version']==1, d['version'];
ids=[a['id'] for a in d['items']];
expect=['ceo','market','service','procurement','finance','legal','design','content'];
assert ids==expect, ids;
print('   agents', len(ids), ','.join(ids))"

echo "2) ceo 是 orchestrator 且带 delegate，不泄露 system 提示词"
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
ceo=[a for a in d['items'] if a['id']=='ceo'][0];
assert ceo['role']=='orchestrator', ceo['role'];
assert 'delegate' in ceo['tools'], ceo['tools'];
assert 'system' not in ceo, list(ceo.keys());
print('   ceo tools', len(ceo['tools']), '无 system 泄露')"

echo "3) 领域 Agent 白名单不含 delegate（防递归）"
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
for a in d['items']:
    if a['id']!='ceo':
        assert 'delegate' not in a['tools'], a['id'] + ' 不应有 delegate'
print('   7 个领域 agent 均无 delegate')"

echo "4) delegate 工具已注册到 AGENT_TOOLS"
"${CURL[@]}" "$BASE/api/agent/tools" | jqpy "
names=[t['name'] for t in d['items']];
assert 'delegate' in names, names;
print('   tools', len(names), '含 delegate')"

echo "5) 每个领域 agent 的工具都在 AGENT_TOOLS 里（白名单不引用不存在的工具）"
"${CURL[@]}" "$BASE/api/agent/tools" > /tmp/agent_tools.$$.json
"${CURL[@]}" "$BASE/api/agent/roster" | jqpy "
import json
names=set(json.load(open('/tmp/agent_tools.$$.json'))['items'] and [t['name'] for t in json.load(open('/tmp/agent_tools.$$.json'))['items']])
for a in d['items']:
    for t in a['tools']:
        assert t in names, a['id'] + ' 引用了不存在的工具 ' + t
print('   全部 agent 白名单工具都存在')"
rm -f /tmp/agent_tools.$$.json

echo "AGENT ROSTER OK"
