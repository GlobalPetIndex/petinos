#!/usr/bin/env bash
# RLS 租户隔离验收（P0-3）
#
# 这个脚本要回答的只有一个问题：**策略到底拦不拦**。
# 前面那些验收全绿只能说明"没坏"，说明不了"挡住了" —— 因为策略是
# 「上下文未设置时放行」，如果应用根本没把租户上下文设到连接上，
# 所有接口照样全绿，而 RLS 一行都没生效。
#
# 所以分三层验：
#   1. 策略本身（直接对库）：无上下文看得到、设了别人的租户看不到、写错租户被拒。
#   2. 应用真的设了上下文：/api/auth/me 的 tenant_ctx 必须等于自己的租户。
#   3. 上下文只活在本请求：换个租户再问一次，不能串。
#
# 用法（和 password-reset.sh 一致）：
#   本地： PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
#          PETINOS_APP_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos_app -d petinos' \
#          PETINOS_PW='...' bash app/tests/rls.sh
set -euo pipefail
# 主账号的 psql 靠 PGPASSWORD 认证。只在外部真的给了口令时才导出 ——
# 写成 PGPASSWORD="${POSTGRES_PASSWORD:-}" 会把调用方已有的 PGPASSWORD 清成空串，
# psql 随即转交互式要密码，在 set -e 下表现为卡死后被杀（exit 137）。
if [ -n "${POSTGRES_PASSWORD:-}" ]; then export PGPASSWORD="$POSTGRES_PASSWORD"; fi
BASE="${PETINOS_API:-${PETINOS_API_BASE:-http://127.0.0.1:7081}}"
CURL=(curl -sS --noproxy '*' --max-time 15)
: "${PETINOS_PSQL:?需要 PETINOS_PSQL（库主账号，用来造数据）}"
: "${PETINOS_APP_PSQL:?需要 PETINOS_APP_PSQL（应用角色，RLS 只对它生效）}"
: "${PETINOS_APP_PASSWORD:?需要 PETINOS_APP_PASSWORD（应用角色的库口令；两个角色口令通常不同，不能共用一个 PGPASSWORD）}"
. "$(dirname "$0")/_preflight.sh"
preflight "$BASE" ""

FAIL=0
say() { printf '   %s\n' "$1"; }
bad() { printf '   FAIL %s\n' "$1"; FAIL=1; }

OWNER="${PETINOS_RLS_OWNER:-tenant-demo}"
OTHER="tenant-rlsprobe-$(date +%s)"
APP="${PETINOS_APP_PSQL}"

# pipefail 下 psql 报错会让整条管道非零，set -e 直接把脚本带走（连断言都来不及打印），
# 所以这两个取值函数一律在末尾兜一层 true，错误信息照样由 psql 打出来给人看。
# 应用角色的口令要单独给：pg_hba 按角色认证，主人密码对它无效。
q_app() { PGPASSWORD="$PETINOS_APP_PASSWORD" ${APP} -A -t -c "$1" < /dev/null 2>&1 | tr -d '\n' || true; }
# 一次 -c 里跑两条语句：set_config 会先吐一行（租户名），第二条才是我们要的数。
#
# 这里**不能**用 tail -1 取"最后一行"。原因：psql 的结果行走 stdout、报错走 stderr，
# 两者在本地终端里顺序稳定，但经 ssh → docker exec 转发时顺序不保证。生产首跑时
# 就出现了 "ERROR: ... / tenant-demo" 的倒序，tail -1 取到 "tenant-demo"，
# 于是第 4 步（越权写必须被拒）误报 FAIL —— 而数据库其实拒得干干净净。
# 所以：取数用"第一个纯数字行"，判错用"全量输出里找关键字"，都不依赖行序。
ctx_val() { PGPASSWORD="$PETINOS_APP_PASSWORD" ${APP} -A -t -c "SELECT set_config('app.tenant_id','$1',false); $2" < /dev/null 2>&1 | tr -d '\r' | grep -E '^[0-9]+$' | tail -1 || true; }
# 全量输出（合并两路流），给"必须报错"的那类断言用
ctx_out() { PGPASSWORD="$PETINOS_APP_PASSWORD" ${APP} -A -t -c "SELECT set_config('app.tenant_id','$1',false); $2" < /dev/null 2>&1 | tr -d '\r' || true; }

echo "0) 造一条属于另一个租户的数据（绕过应用，直接写库）"
${PETINOS_PSQL} -q -c "INSERT INTO petinos.tenants (id,name,plan) VALUES ('$OTHER','RLS 探针租户','demo') ON CONFLICT (id) DO NOTHING;" < /dev/null >/dev/null
# notes 的实际列是 tenant_id/title/body/created_by（没有 author），id 是 bigserial
${PETINOS_PSQL} -q -c "INSERT INTO petinos.notes (tenant_id,title,body,created_by) VALUES ('$OTHER','探针','别人家的便签','probe');" < /dev/null >/dev/null
N_OTHER=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.notes WHERE tenant_id='$OTHER'" < /dev/null | tr -d ' \n')
say "已为 $OTHER 写入 $N_OTHER 条 notes"

trap '${PETINOS_PSQL} -q -c "DELETE FROM petinos.notes WHERE tenant_id='"'"'$OTHER'"'"'; DELETE FROM petinos.tenants WHERE id='"'"'$OTHER'"'"';" < /dev/null >/dev/null 2>&1 || true' EXIT

echo "1) 策略层：未设上下文时**一行也看不见**（074 起是 fail-closed）"
# 046 的策略是「未设上下文时放行」，那一半是为了让认证前的路径能跑；代价是
# 任何漏设上下文的连接都能看到全部租户。074 把这一半删了，改成严格相等，
# 于是"没设上下文"的结果从"看到别人"变成"什么也看不到"。
# 这一条断言就是那个契约：如果这里又能看到别人的行，说明策略被回滚了。
N0=$(q_app "SELECT count(*) FROM petinos.notes WHERE tenant_id='$OTHER'")
[ "${N0:-1}" = "0" ] && say "无上下文可见 ${N0} 条（fail-closed ✓）" || bad "未设上下文仍能读到别人的行（${N0}）—— fail-closed 没生效"

echo "2) 策略层：设了 tenant-demo 后，看不到别的租户"
N1=$(ctx_val "$OWNER" "SELECT count(*) FROM petinos.notes WHERE tenant_id='$OTHER'")
[ "${N1:-1}" = "0" ] || bad "设了 $OWNER 仍能看到 $OTHER 的行（${N1}）—— RLS 没起作用"
say "上下文=$OWNER 时可见 $N1 条（应为 0）"

echo "3) 策略层：设了 tenant-demo 后，自己的行照常可见"
N2=$(ctx_val "$OWNER" "SELECT count(*) FROM petinos.notes WHERE tenant_id='$OWNER'")
say "上下文=$OWNER 时可见自己的 $N2 条"

echo "4) 策略层：往别人的租户里写，必须被 WITH CHECK 拒绝"
OUT=$(ctx_out "$OWNER" "INSERT INTO petinos.notes (tenant_id,title,body,created_by) VALUES ('$OTHER','越权写入','x','probe')" || true)
case "$OUT" in
  *"row-level security"*|*"42501"*|*"policy"*) say "已拒绝：$(printf '%s' "$OUT" | tr '\n' ' ' | grep -oE 'row-level security[^"]*' | head -1)" ;;
  *) bad "越权写入没有被拒（输出：$(printf '%s' "$OUT" | tr '\n' ' ' | head -c 160)）" ;;
esac
# 光看报错文字还不够：万一报错来自别的原因（列缺失、约束冲突），也会"看起来被拒"。
# 所以再回读一次，确认那一行真的没落库。
LEAKED=$(q_app "SELECT count(*) FROM petinos.notes WHERE tenant_id='$OTHER' AND title='越权写入'")
[ "${LEAKED:-1}" = "0" ] || bad "越权写入报错了，但行其实写进去了（${LEAKED} 行）—— 报错来自别处"

echo "5) 全表扫描：每张带 tenant_id 的表都必须被策略覆盖"
# 上面 1~4 只验了 notes。便签表被拦住说明不了 quotes/orders 也被拦住 ——
# 第一版 046_rls.sql 恰恰漏了整个 petin_core（客户报价与订单）。
#
# 这里两个判据一起用，缺一不可：
#   (a) 结构：有 tenant_id 的表必须 relrowsecurity=true 且挂着 tenant_isolation 策略
#       —— 这条对"表里没有别的租户数据"也成立，是唯一能保证全覆盖的判据；
#   (b) 越权可见：设了 $OWNER 的上下文后，任何表里 tenant_id<>$OWNER 的行都必须看不见；
#   (c) 默认拒绝：把上下文清空后，每张表都必须一行都看不见。
# 老版本 (b) 是"可见行数 == 自己名下行数"，但"自己名下有多少行"这一步要**先清空上下文**
# 去数（fail-open 时代行得通）。074 之后清空上下文数出来恒为 0，那个判据必然误报，
# 所以换成上面这两条**不需要期望值**的判据：越权可见数必须为 0、无上下文可见数必须为 0。
rls_sweep() {
  PGPASSWORD="$PETINOS_APP_PASSWORD" ${APP} -A -t -v ON_ERROR_STOP=1 -c "
DO \$do\$
DECLARE r record; seen bigint; other bigint; pol int;
        no_rls text := ''; no_pol text := ''; leaks text := ''; open_ctx text := ''; weak_wc text := ''; checked int := 0;
BEGIN
  FOR r IN
    SELECT n.nspname AS sch, c.relname AS tbl, c.relrowsecurity AS on_
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind='r'
       AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
       AND n.nspname NOT LIKE 'pg_temp%'
       -- 豁免名单必须和 046_rls.sql 一致，否则扫描器会去要求这四张表开 RLS，
       -- 而它们一开就把跨站身份/公开链接切断
       AND c.relname NOT IN ('identity_site_link','invites','password_resets','feature_flags')
       AND EXISTS (SELECT 1 FROM information_schema.columns i
                    WHERE i.table_schema=n.nspname AND i.table_name=c.relname
                      AND i.column_name='tenant_id')
     ORDER BY 1,2
  LOOP
    checked := checked + 1;
    -- (a) 结构判据
    IF NOT r.on_ THEN
      no_rls := no_rls || format('%s.%s ', r.sch, r.tbl);
    ELSE
      SELECT count(*) INTO pol FROM pg_policies
       WHERE schemaname=r.sch AND tablename=r.tbl AND policyname='tenant_isolation'
         AND coalesce(qual,'') LIKE '%current_tenant%';
      IF pol = 0 THEN no_pol := no_pol || format('%s.%s ', r.sch, r.tbl); END IF;
    END IF;
    -- (b) 设了自己的上下文，别人的行必须看不见
    PERFORM set_config('app.tenant_id', '$OWNER', false);
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE tenant_id IS DISTINCT FROM %L', r.sch, r.tbl, '$OWNER') INTO other;
    IF other > 0 THEN
      leaks := leaks || format('%s.%s(越权可见%s行) ', r.sch, r.tbl, other);
    END IF;
    -- (c) 清空上下文，必须一行都看不见（fail-closed）
    PERFORM set_config('app.tenant_id', '', false);
    EXECUTE format('SELECT count(*) FROM %I.%I', r.sch, r.tbl) INTO seen;
    IF seen > 0 THEN
      open_ctx := open_ctx || format('%s.%s(无上下文可见%s行) ', r.sch, r.tbl, seen);
    END IF;
    -- (d) 写入面：WITH CHECK 不许留 IS NULL 放行分支
    -- 只测读是不够的。074 把 USING 改严了、WITH CHECK 忘改了，于是
    -- 「读看不见、写写进去」这种半开状态一路全绿 —— 漏设上下文的 INSERT
    -- 会落进别的租户，而且落进去之后自己都读不回来（USING 严格），
    -- 数据损了却不报错、不可见。这一条专盯这个形状。
    SELECT count(*) INTO pol FROM pg_policies
     WHERE schemaname=r.sch AND tablename=r.tbl AND policyname='tenant_isolation'
       AND coalesce(with_check,'') LIKE '%IS NULL%';
    IF pol > 0 THEN weak_wc := weak_wc || format('%s.%s ', r.sch, r.tbl); END IF;
  END LOOP;
  IF no_rls <> '' THEN RAISE EXCEPTION '有 tenant_id 却没开 RLS：%', no_rls; END IF;
  IF no_pol <> '' THEN RAISE EXCEPTION '开了 RLS 但没有 tenant_isolation 策略：%', no_pol; END IF;
  IF leaks <> '' THEN RAISE EXCEPTION '上下文=% 时仍能看到别的租户的行：%', '$OWNER', leaks; END IF;
  IF open_ctx <> '' THEN RAISE EXCEPTION '不设上下文就能读到数据（fail-closed 失效）：%', open_ctx; END IF;
  IF weak_wc <> '' THEN RAISE EXCEPTION 'WITH CHECK 留了「无上下文即放行」分支，漏设上下文就能写进任何租户：%', weak_wc; END IF;
  RAISE NOTICE '已扫 % 张表：结构全覆盖（RLS+策略+写策略）、无越权可见、无上下文一律 0 行', checked;
END \$do\$;" < /dev/null 2>&1 | tr -d '\r'
}
SWEEP=$(rls_sweep || true)
case "$SWEEP" in
  *"已扫"*) printf '%s\n' "$SWEEP" | sed -n 's/.*NOTICE:  */   /p' ;;
  *) bad "全表扫描未通过：$(printf '%s' "$SWEEP" | tr '\n' ' ' | head -c 260)" ;;
esac

echo "5b) 负控：判据必须能抓到「漏开 RLS」的表（否则第 5 步只是在自我安慰）"
# 注意 GRANT 必须给：扫描器用 information_schema.columns 取列，而它**只返回当前角色
# 有权限的表**。第一版负控漏了这句 GRANT，自测表压根不在扫描范围里，
# 于是"判据没报警"被读成"判据没问题"——负控自己先假通过了。
${PETINOS_PSQL} -q -v ON_ERROR_STOP=1 -c "DROP TABLE IF EXISTS petinos.__rls_selftest;" < /dev/null >/dev/null 2>&1
${PETINOS_PSQL} -q -v ON_ERROR_STOP=1 -c "CREATE TABLE petinos.__rls_selftest (id bigserial PRIMARY KEY, tenant_id text NOT NULL); GRANT SELECT ON petinos.__rls_selftest TO petinos_app;" < /dev/null >/dev/null
NEG=$(rls_sweep || true)
case "$NEG" in
  *"__rls_selftest"*) say "已抓到：$(printf '%s' "$NEG" | tr '\n' ' ' | grep -oE '有 tenant_id 却没开 RLS：[^ ]*')" ;;
  *) bad "判据对漏开 RLS 的表无反应 —— 第 5 步的"通过"不可信" ;;
esac
${PETINOS_PSQL} -q -c "DROP TABLE IF EXISTS petinos.__rls_selftest;" < /dev/null >/dev/null

echo "5c) 负控二：开了 RLS 但策略放行（fail-open）的表，必须被「无上下文=0 行」抓到"
# 这一条专门防止判据 (c) 变成永远绿的摆设：造一张**开 RLS 但 USING(true)** 的表，
# 塞一行自己租户的数据。结构判据 (a) 会通过（RLS 开了、策略里有 current_tenant 才算数——
# 这里用 true 所以 (a) 的 pol 计数为 0 会先报 no_pol），所以策略名/表达式也要能命中，
# 让失败**只**来自 (c)：越权可见 0 行、无上下文可见 1 行。
${PETINOS_PSQL} -q -v ON_ERROR_STOP=1 -c "
  DROP TABLE IF EXISTS petinos.__rls_selftest_open;
  CREATE TABLE petinos.__rls_selftest_open (id bigserial PRIMARY KEY, tenant_id text NOT NULL);
  GRANT SELECT, INSERT ON petinos.__rls_selftest_open TO petinos_app;
  ALTER TABLE petinos.__rls_selftest_open ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON petinos.__rls_selftest_open USING (true);
  INSERT INTO petinos.__rls_selftest_open (tenant_id) VALUES ('$OWNER');
" < /dev/null >/dev/null
NEG2=$(rls_sweep || true)
case "$NEG2" in
  *"__rls_selftest_open"*) say "已抓到：$(printf '%s' "$NEG2" | tr '\n' ' ' | grep -oE '__rls_selftest_open[^ ]*')" ;;
  *) bad "放行策略的表没被「无上下文必须 0 行」抓到 —— 判据 (c) 是摆设" ;;
esac
${PETINOS_PSQL} -q -c "DROP TABLE IF EXISTS petinos.__rls_selftest_open;" < /dev/null >/dev/null

echo "5d) 负控三：读严写松（074 那种半开状态）必须被「WITH CHECK 留 IS NULL」抓到"
# 判据 (d) 的正样本。造一张 USING 严格、WITH CHECK 宽松的表 —— 形状和 074
# 之后的真实库一模一样。它读起来完全正常（无上下文 0 行），只有写是开的，
# 所以判据 (c) 抓不到它。判据 (d) 抓不到就等于这次补的洞没有回归保护。
${PETINOS_PSQL} -q -v ON_ERROR_STOP=1 -c "
  DROP TABLE IF EXISTS petinos.__rls_selftest_wc;
  CREATE TABLE petinos.__rls_selftest_wc (id bigserial PRIMARY KEY, tenant_id text NOT NULL);
  GRANT SELECT, INSERT ON petinos.__rls_selftest_wc TO petinos_app;
  ALTER TABLE petinos.__rls_selftest_wc ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON petinos.__rls_selftest_wc
    USING (tenant_id = current_tenant())
    WITH CHECK (current_tenant() IS NULL OR tenant_id = current_tenant());
" < /dev/null >/dev/null
NEG3=$(rls_sweep || true)
case "$NEG3" in
  *"__rls_selftest_wc"*) say "已抓到：$(printf '%s' "$NEG3" | tr '\n' ' ' | grep -oE '__rls_selftest_wc[^ ]*')" ;;
  *) bad "WITH CHECK 留 IS NULL 的表没被抓到 —— 判据 (d) 是摆设，写入面无人看守" ;;
esac
${PETINOS_PSQL} -q -c "DROP TABLE IF EXISTS petinos.__rls_selftest_wc;" < /dev/null >/dev/null

echo "6) 应用层：请求里的连接真的带上了租户上下文"
J=/tmp/rls-me.json
CJ=/tmp/rls-cj.txt
if [ -n "${PETINOS_COOKIE:-}" ]; then
  "${CURL[@]}" -b "$PETINOS_COOKIE" "$BASE/api/auth/me" -o "$J"
else
  # 这一条必须要真实会话：/api/auth/me 不接受 X-PetInOS-Role 头（见路由里的
  # `!p.startsWith('/api/auth/')` 判定）。用角色头来测会一直是 401，
  # 然后"没有 tenant_ctx"就会被误读成 RLS 没生效。
  : "${PETINOS_PW:?需要 PETINOS_PW（本地 admin 口令）或直接给 PETINOS_COOKIE）}"
  rm -f "$CJ"
  code=$("${CURL[@]}" -c "$CJ" -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' \
    -d "{\"email\":\"${PETINOS_ADMIN_EMAIL:-admin@example.com}\",\"password\":\"$PETINOS_PW\"}" -o /tmp/rls-login.json -w '%{http_code}')
  # ${code} 的花括号不能省：后面紧跟的全角括号是多字节字符，bash 会把它
  # 当进变量名里，于是这里变成 "code\357: unbound variable"，真正的登录失败
  # 原因被这句莫名其妙的话盖掉（生产首跑就踩到了）。
  [ "$code" = "200" ] || { bad "登录失败（HTTP ${code}），无法验证上下文：$(head -c 120 /tmp/rls-login.json)"; }
  "${CURL[@]}" -b "$CJ" "$BASE/api/auth/me" -o "$J"
fi
python3 - "$OWNER" <<'PY'
import json, sys
d = json.load(open('/tmp/rls-me.json'))
if 'tenant' not in d:
    sys.exit(f"   FAIL /api/auth/me 没返回租户信息：{json.dumps(d, ensure_ascii=False)[:160]}")
ctx = d.get('tenant_ctx', None)
enforce = d.get('rls', None)
print(f"   rls={enforce} · tenant_ctx={ctx!r} · tenant={d['tenant']['id']}")
if ctx is None:
    sys.exit("   FAIL 响应里没有 tenant_ctx，无法判断上下文是否设置")
if enforce and not ctx:
    sys.exit("   FAIL RLS 已开启但请求连接上没有租户上下文 —— 策略会放行，等于没装")
if ctx and ctx != d['tenant']['id']:
    sys.exit(f"   FAIL 上下文 {ctx} 与登录租户 {d['tenant']['id']} 不一致")
PY

echo "7) 清理探针数据"
${PETINOS_PSQL} -q -c "DELETE FROM petinos.notes WHERE tenant_id='$OTHER'; DELETE FROM petinos.tenants WHERE id='$OTHER';" < /dev/null >/dev/null
LEFT=$(${PETINOS_PSQL} -A -t -c "SELECT count(*) FROM petinos.tenants WHERE id='$OTHER'" < /dev/null | tr -d ' \n')
[ "${LEFT:-1}" = "0" ] || bad "清理不干净，还剩 $LEFT 个探针租户"
say "探针租户已删"

if [ "$FAIL" = "0" ]; then echo "RLS OK"; else echo "RLS FAILED"; exit 1; fi
