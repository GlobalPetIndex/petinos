#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
# 清理要放在最前面并用 trap 兜住失败路径：
# 原先只在脚本末尾清理，一旦中途断言失败（set -e 直接退出）就会留下账号，
# 下次再跑第一句就 409 —— 一个只在"上次失败过"时才失败的红灯，比没有更糟。
cleanup() {
  # 注意：这里不能写 `source ../sandbox/.env || true` —— 实测在本机 shell 里
  # 文件不存在时 `|| true` 兜不住，set -e 会直接退出整个脚本（连 python 都跑不到）。
  # 必须先判存在再 source。
  if [ -f ../sandbox/.env ]; then set -a; . ../sandbox/.env; set +a; fi
  # 只在真的取到值时才覆盖 PGPASSWORD——否则会把调用方已经导出的口令清空，
  # psql 转成交互式要密码，脚本就卡死在那儿（实测 exit 137）。
  if [ -n "${POSTGRES_PASSWORD:-}" ]; then export PGPASSWORD="$POSTGRES_PASSWORD"; fi
  psql -h 127.0.0.1 -p 55432 -U petinos -d petinos -q -c "DELETE FROM petinos.user_permissions WHERE user_id IN (SELECT id FROM petinos.users WHERE email='org-test@example.com'); DELETE FROM petinos.sessions WHERE user_id IN (SELECT id FROM petinos.users WHERE email='org-test@example.com'); DELETE FROM petinos.users WHERE email='org-test@example.com'; DELETE FROM petinos.departments WHERE name='ORG TEST DEPT';" >/dev/null 2>&1 || true
}
cleanup
trap cleanup EXIT
python3 - <<'PY'
import json,urllib.request,urllib.error
B='http://127.0.0.1:7081'; H={'Content-Type':'application/json','X-PetInOS-Role':'admin'}
def call(path,method='GET',body=None,headers=None):
    d=json.dumps(body).encode() if body is not None else None
    r=urllib.request.Request(B+path,data=d,method=method,headers={**H,**(headers or {})})
    return json.load(urllib.request.urlopen(r))
o=call('/api/org/overview'); assert len(o['users'])>=1 and len(o['departments'])>=1
d=call('/api/org/departments','POST',{'name':'ORG TEST DEPT'})
u=call('/api/org/users','POST',{'email':'org-test@example.com','name':'Org Test','role':'sales','departmentId':d['id'],'title':'QA'})
assert u['temporaryPassword'] and len(u['temporaryPassword'])>=10
# login as new sales; org view must be denied (no org.view)
req=urllib.request.Request(B+'/api/auth/login',data=json.dumps({'email':'org-test@example.com','password':u['temporaryPassword']}).encode(),headers={'Content-Type':'application/json'})
r=urllib.request.urlopen(req); cookie=r.headers.get('Set-Cookie','').split(';')[0]
try:
    urllib.request.urlopen(urllib.request.Request(B+'/api/org/overview',headers={'Cookie':cookie}))
    raise AssertionError('sales should not view org')
except urllib.error.HTTPError as e:
    assert e.code==403, e.code
# grant org.view via admin; sales can then view
call('/api/org/users/'+u['user']['id']+'/permissions','PUT',{'permissions':{'org.view':True}})
r=urllib.request.urlopen(urllib.request.Request(B+'/api/org/overview',headers={'Cookie':cookie})); assert r.status==200
print('ORG OK')
PY
cleanup   # 由 trap 再兜一次，显式调用是为了顺序可读
