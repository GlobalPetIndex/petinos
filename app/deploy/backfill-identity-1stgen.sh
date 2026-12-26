#!/usr/bin/env bash
# 把第一代 example.com 的账号投影进第二代身份库（A 方案的跨代回填）
#
# 为什么要单独一个脚本：两代在不同的 Postgres 实例（petin-db-1 / deploy-db-1），
# SQL 不能跨库 JOIN，只能从第一代导出、在本地拼成 INSERT、再灌进第二代。
#
# 幂等：identity 用 ON CONFLICT (email_canonical) DO NOTHING，
#       site_link 用 ON CONFLICT (site, local_user_id) DO NOTHING。
#       重复跑只是把 missing 的那几条补回来 —— 回填脚本必须能安全重跑，
#       否则一次中断就得靠人肉判断"跑到哪了"。
#
# 只读第一代：本脚本对 petin 库只有 SELECT，不写任何一行。
#
# 用法（在 VPS 上执行）：
#   bash /opt/petinos/app/deploy/backfill-identity-1stgen.sh
#   DRY=1 bash ...            # 只打印将要执行的 SQL，不写库
set -euo pipefail

PETIN_DB=${PETIN_DB:-petin-db-1}
PETIN_PGUSER=${PETIN_PGUSER:-petin}
PETIN_PGDATABASE=${PETIN_PGDATABASE:-petin}
DEPLOY_DB=${DEPLOY_DB:-deploy-db-1}
DEPLOY_PGUSER=${DEPLOY_PGUSER:-petinos}
DEPLOY_PGDATABASE=${DEPLOY_PGDATABASE:-petinos}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "1) 第一代导出（只读）"
docker exec "$PETIN_DB" psql -U "$PETIN_PGUSER" -d "$PETIN_PGDATABASE" -At -F$'\t' \
  -c "SELECT id, COALESCE(email,''), COALESCE(display_name,''), COALESCE(username,''), COALESCE(idp,'') FROM users WHERE COALESCE(email,'') <> ''" > "$TMP/users.tsv"
docker exec "$PETIN_DB" psql -U "$PETIN_PGUSER" -d "$PETIN_PGDATABASE" -At -F$'\t' \
  -c "SELECT COALESCE(idp,''), COALESCE(wp_user_id::text,''), COALESCE(email,'') FROM user_identities WHERE COALESCE(email,'') <> ''" > "$TMP/identities.tsv"
echo "   users=$(wc -l < "$TMP/users.tsv" | tr -d ' ') identities=$(wc -l < "$TMP/identities.tsv" | tr -d ' ')"

echo "2) 拼 SQL"
python3 - "$TMP/users.tsv" "$TMP/identities.tsv" > "$TMP/load.sql" <<'PY'
import hashlib, sys

ROLE = {'info','sales','contact','support','admin','office','hello','service',
        'marketing','enquiry','inquiry','hr','finance','billing','noreply','no-reply'}

def q(s):
    return "'" + str(s).replace("'", "''") + "'"

def canon(email):
    return str(email).strip().lower().replace(' ', '')

users = [l.rstrip('\n').split('\t') for l in open(sys.argv[1], encoding='utf-8') if l.strip()]
ident = [l.rstrip('\n').split('\t') for l in open(sys.argv[2], encoding='utf-8') if l.strip()]

print('BEGIN;')
seen = set()
for row in users:
    uid, email, name, username, idp = (row + [''] * 5)[:5]
    c = canon(email)
    if not c or c in seen:
        continue
    seen.add(c)
    # 确定性 id：同样的邮箱永远得到同样的身份 id，重跑不会造出第二条
    ident_id = 'idn-' + hashlib.md5(c.encode()).hexdigest()[:16]
    print(f"""INSERT INTO petinos.identity (id,email_canonical,email_display,display_name,status)
VALUES ({q(ident_id)},{q(c)},{q(email)},{q(name or username) if (name or username) else "''"},'active')
ON CONFLICT (email_canonical) DO NOTHING;""")
    print(f"""INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status,meta)
SELECT id,'petin',{q(uid)},'', 'active', {q('{"source":"backfill-1stgen","idp":"%s"}' % idp)}::jsonb
  FROM petinos.identity WHERE email_canonical={q(c)}
ON CONFLICT (site, local_user_id) DO NOTHING;""")
    if c.split('@')[0] in ROLE:
        print(f"""INSERT INTO petinos.identity_conflict (email_canonical,site,local_user_id,reason,payload)
VALUES ({q(c)},'petin',{q(uid)},'role_mailbox', {q('{"source":"backfill-1stgen"}')}::jsonb)
ON CONFLICT (email_canonical,site,local_user_id) DO NOTHING;""")

# GPI / JFPS 的 wp_user_id 是凭证，不是主键：只当一个站点链接落下来
for row in ident:
    idp, wp, email = (row + [''] * 3)[:3]
    c = canon(email)
    if not c or not wp or idp not in ('gpi', 'jfps'):
        continue
    print(f"""INSERT INTO petinos.identity_site_link (identity_id,site,local_user_id,role,status,meta)
SELECT id,{q(idp)},{q(wp)},'', 'active', {q('{"source":"backfill-1stgen"}')}::jsonb
  FROM petinos.identity WHERE email_canonical={q(c)}
ON CONFLICT (site, local_user_id) DO NOTHING;""")
print('COMMIT;')
PY

if [ "${DRY:-0}" = "1" ]; then
  echo "   DRY=1，不写库。SQL 前 40 行："
  head -40 "$TMP/load.sql"
  exit 0
fi

echo "3) 灌进第二代"
docker exec -i "$DEPLOY_DB" psql -U "$DEPLOY_PGUSER" -d "$DEPLOY_PGDATABASE" \
  -v ON_ERROR_STOP=1 -q < "$TMP/load.sql"

echo "4) 结果"
docker exec "$DEPLOY_DB" psql -U "$DEPLOY_PGUSER" -d "$DEPLOY_PGDATABASE" -A -F'|' \
  -c "SELECT site, status, count(*) FROM petinos.identity_site_link GROUP BY 1,2 ORDER BY 1" \
  -c "SELECT count(*) AS identities FROM petinos.identity" \
  -c "SELECT count(*) AS multi_site FROM (SELECT identity_id FROM petinos.identity_site_link GROUP BY 1 HAVING count(*) > 1) s"
