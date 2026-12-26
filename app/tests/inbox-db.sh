#!/usr/bin/env bash
# 邮件台数据层的「约束到底拦不拦」验收。
#
# 这个脚本要回答的只有一件事：**数据库自己会不会挡住"跳过人工确认就发信"**。
# 服务端 if 判断再严密也没用 —— 批量发送脚本、定时任务、以后新加的自动化开关，
# 任何一条路径只要写库就能发出去，而没有任何测试会响。所以判据落在表约束上：
#
#   1. 高风险但不说原因 → 拒（无法解释的红灯会被用户学会忽略）
#   2. 商机 >100 → 拒
#   3. 同一个 message_id 插两次 → 拒（IMAP 重连不能产生两封"同一封"）
#   4. 草稿直接置 sent，没 approved_by → 拒  ← 这条是整个「人在环」的地基
#   5. 置了 approved_by 但没有 sent_at / out_message_id → 仍拒
#   6. 走完整路径（draft → approved → sent）→ 必须能过（否则约束太紧，没人用）
#   7. failed 但没有 error → 拒
#   8. 应用角色带 A 租户上下文时看不到 B 租户的来件
#
# 「必须被拒」的断言不能只看退出码：外键、类型、权限错误都会让它非零退出，
# 那样即使约束根本没生效也会全绿。所以每条都要求 stderr 里出现**具体约束名**。
#
# 用法（与 rls.sh 一致）：
#   PETINOS_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos -d petinos' \
#   PETINOS_APP_PSQL='psql -h 127.0.0.1 -p 55432 -U petinos_app -d petinos' \
#   PETINOS_APP_PASSWORD='...' bash app/tests/inbox-db.sh
set -uo pipefail
: "${PETINOS_PSQL:?需要 PETINOS_PSQL（库主账号）}"

FAIL=0
PASSED=0
say() { printf '   %s\n' "$1"; }
ok()  { PASSED=$((PASSED+1)); }
bad() { printf '   FAIL %s\n' "$1"; FAIL=1; }

PSQL="${PETINOS_PSQL}"
S="inboxprobe-$(date +%s)"
T="tenant-demo"

q() { ${PSQL} -v ON_ERROR_STOP=1 -A -t -c "$1" < /dev/null >/dev/null 2>/tmp/inboxdb.err; }

# 078 没应用就 SKIP(77)，别让它以"16 条 FAIL"的样子出现 ——
# 那是"没覆盖"，不是"约束坏了"，两件事混在一起会让真问题失去注意力。
if ! q "SELECT 1 FROM petinos.inbox_messages LIMIT 0"; then
  echo "SKIP inbox-db（sandbox/sql/078_inbox.sql 未应用）"
  exit 77
fi
if ! q "SELECT 1 FROM petinos.email_drafts LIMIT 0"; then
  echo "SKIP inbox-db（sandbox/sql/078_inbox.sql 未应用）"
  exit 77
fi

# 必须失败，且错误里要出现指定的约束名
expect_reject() {
  local label="$1" want="$2" sql="$3"
  if q "$sql"; then
    bad "$label —— 居然写进去了（约束没生效）"
    return
  fi
  if ! grep -q "$want" /tmp/inboxdb.err; then
    bad "$label —— 被拒了，但不是因为 ${want}：$(head -2 /tmp/inboxdb.err | tr '\n' ' ')"
    return
  fi
  ok
  say "ok  $label"
}

expect_accept() {
  local label="$1" sql="$2"
  if q "$sql"; then ok; say "ok  $label"; else bad "$label —— 该放行的被拒了：$(head -2 /tmp/inboxdb.err | tr '\n' ' ')"; fi
}

cleanup() {
  q "DELETE FROM petinos.email_drafts WHERE tenant_id='$T' AND id LIKE '$S%'" >/dev/null
  q "DELETE FROM petinos.inbox_messages WHERE tenant_id='$T' AND id LIKE '$S%'" >/dev/null
  q "DELETE FROM petinos.inbox_messages WHERE tenant_id='tenant-inbox-probe'" >/dev/null
}
trap cleanup EXIT
cleanup

say "邮件台约束："
say ""

# ── 1. 高风险必须说得出原因 ──────────────────────────────────────
expect_reject "高风险无原因被拒" "inbox_risk_reason_chk" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,risk_level,risk_reasons)
   VALUES ('$S-1','$T','a@b.com','x','high','[]'::jsonb)"

expect_accept "高风险带原因可写" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,risk_level,risk_reasons)
   VALUES ('$S-1','$T','a@b.com','x','high','[\"客户称货物破损并扣款\"]'::jsonb)"

# ── 2. 商机分区间 ────────────────────────────────────────────────
expect_reject "商机 120 被拒" "inbox_opportunity_chk" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,opportunity)
   VALUES ('$S-2','$T','a@b.com','x',120)"

# ── 3. message_id 幂等 ──────────────────────────────────────────
expect_accept "首封带 message_id 入库" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,message_id)
   VALUES ('$S-3','$T','a@b.com','x','dup-$S@example.com')"

expect_reject "同一 message_id 第二封被拒" "inbox_message_id_key" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,message_id)
   VALUES ('$S-4','$T','a@b.com','x','dup-$S@example.com')"

# 空 message_id 不参与唯一 —— 没有 Message-ID 的老客户端邮件按 uid 去重
expect_accept "空 message_id 第一封（uid=1）" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,message_id,uid,uidvalidity)
   VALUES ('$S-5','$T','a@b.com','x','',1,777)"
expect_accept "空 message_id 第二封（uid=2）" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,message_id,uid,uidvalidity)
   VALUES ('$S-6','$T','a@b.com','x','',2,777)"
expect_reject "空 message_id 同 uid 重复被拒" "inbox_uid_key" \
  "INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject,message_id,uid,uidvalidity)
   VALUES ('$S-7','$T','a@b.com','x','',2,777)"

# ── 4-6. 人在环：这条是地基 ──────────────────────────────────────
expect_accept "草稿可写（draft）" \
  "INSERT INTO petinos.email_drafts (id,tenant_id,to_addrs,subject,body_text,status)
   VALUES ('$S-d1','$T','c@d.com','Re: x','hello','draft')"

expect_reject "未确认直接置 sent 被拒" "email_drafts_sent_requires_approval" \
  "UPDATE petinos.email_drafts SET status='sent', sent_at=now(), out_message_id='m1' WHERE id='$S-d1'"

expect_reject "未确认置 sending 也被拒（不能先发后补签字）" "email_drafts_sent_requires_approval" \
  "UPDATE petinos.email_drafts SET status='sending' WHERE id='$S-d1'"

expect_accept "人工确认（approved_by + approved_at）" \
  "UPDATE petinos.email_drafts SET status='approved', approved_by='tester@example.com', approved_at=now() WHERE id='$S-d1'"

expect_reject "确认了但仍缺 sent_at / out_message_id 不能置 sent" "email_drafts_sent_chk" \
  "UPDATE petinos.email_drafts SET status='sent' WHERE id='$S-d1'"

expect_accept "走完确认 + 发送回执 → sent 可写" \
  "UPDATE petinos.email_drafts SET status='sent', sent_at=now(), out_message_id='$S-out@example.com' WHERE id='$S-d1'"

expect_reject "failed 但没有原因被拒" "email_drafts_failed_chk" \
  "UPDATE petinos.email_drafts SET status='failed', error='' WHERE id='$S-d1'"

# ── 7. 租户隔离（应用角色）──────────────────────────────────────
if [ -n "${PETINOS_APP_PSQL:-}" ] && [ -n "${PETINOS_APP_PASSWORD:-}" ]; then
  ${PETINOS_PSQL} -v ON_ERROR_STOP=1 -q -c "
    INSERT INTO petinos.tenants (id,name) VALUES ('tenant-inbox-probe','probe') ON CONFLICT DO NOTHING;
    INSERT INTO petinos.inbox_messages (id,tenant_id,from_addr,subject)
    VALUES ('$S-other','tenant-inbox-probe','x@y.com','别家客户的信')" < /dev/null >/dev/null 2>&1

  # 用 A 租户的上下文数「别家」的信：必须是 0
  N=$(PGPASSWORD="$PETINOS_APP_PASSWORD" ${PETINOS_APP_PSQL} -A -t -c \
      "SELECT set_config('app.tenant_id','$T',false);
       SELECT count(*) FROM petinos.inbox_messages WHERE id='$S-other'" < /dev/null 2>&1 \
      | tr -d '\r' | grep -E '^[0-9]+$' | tail -1)
  if [ "${N:-x}" = "0" ]; then ok; say "ok  应用角色跨租户读不到"; else bad "应用角色跨租户读到了 ${N:-?} 条（RLS 没生效）"; fi
else
  say "--  跳过 RLS 断言（未给 PETINOS_APP_PSQL / PETINOS_APP_PASSWORD）"
fi

say ""
if [ $FAIL -ne 0 ]; then
  echo "INBOX DB FAILED"
  exit 1
fi
echo "INBOX DB OK（$PASSED 条断言：约束会拒、正常路径能过）"
