-- 078 · 邮件台：收件、识别、草拟、人工确认、发信（agentic 闭环的数据层）
--
-- 为什么要有这张表：
--   工作台原来只有**发信**能力（app/import/send_email.py 走 smtplib），
--   完全没有收件。于是所谓"智能体"能做的事止步于「我算好了，你拿去发」——
--   客户的回信、砍价、催货、投诉全在邮箱里，agent 看不见。
--   邮件是这条链路上唯一的外部输入口，缺了它，"识别商机/风险"就只能靠编。
--
-- 为什么不塞进 events / jsonb：
--   1. 邮件是外部数据，**会重复到达**（IMAP 断线重连、手动刷新、多端同步）。
--      必须有幂等键，否则同一个询盘会被识别三次、草三次稿、发三封信。
--   2. 要按 message_id 反查、按客户聚合、按风险档位筛，都得有列和索引。
--
-- 幂等键为什么是 message_id 而不是 IMAP UID：
--   UID 只在同一 uidvalidity 内有效。服务器重置 UIDVALIDITY 之后 UID 会
--   从头复用，只认 UID 会把"新邮件"当成"已收过的第 12 封"直接丢掉 ——
--   丢邮件比重复处理严重得多。所以 uid/uidvalidity 只作为辅助排序列，
--   去重一律走 message_id（RFC 5322，全局唯一）。极少数邮件没有
--   Message-ID（老客户端手写），用 uid 兜底，见下面的部分唯一索引。
--
-- 草稿为什么要独立一张表而不是挂在 inbox_messages 上：
--   一次来件可能被回复多次（第一次回复后客户追问），而且**草稿要在人工
--   确认前就落库** —— 否则人一刷新页面，模型刚写好的稿子就没了。
--   更重要的：确认动作必须留在数据库里（approved_by / approved_at），
--   见 email_drafts 的 sent_requires_approval 约束。

BEGIN;

/* ══ 收件箱 ═════════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS petinos.inbox_messages (
  id             text PRIMARY KEY,
  tenant_id      text NOT NULL DEFAULT 'tenant-demo',

  /* 哪个邮箱收到的。一个人可能同时收 notice@ 与 hello@ 两条管道，
     识别规则和签名不一样，不能混成一个池子。 */
  account        text NOT NULL DEFAULT '',
  mailbox        text NOT NULL DEFAULT 'INBOX',
  uid            bigint,
  uidvalidity    bigint,

  message_id     text NOT NULL DEFAULT '',
  in_reply_to    text NOT NULL DEFAULT '',
  thread_key     text NOT NULL DEFAULT '',   -- 归一后的会话键：references 链的第一条，或 message_id

  from_addr      text NOT NULL DEFAULT '',
  from_name      text NOT NULL DEFAULT '',
  to_addrs       text NOT NULL DEFAULT '',
  cc_addrs       text NOT NULL DEFAULT '',
  subject        text NOT NULL DEFAULT '',
  body_text      text NOT NULL DEFAULT '',
  body_html      text NOT NULL DEFAULT '',
  snippet        text NOT NULL DEFAULT '',

  sent_at        timestamptz,
  received_at    timestamptz,
  attachments    jsonb NOT NULL DEFAULT '[]'::jsonb,

  /* ── 识别结果（模型产出，可人工覆盖）────────────────────────── */
  classify       text NOT NULL DEFAULT 'other',
  classify_conf  numeric(3,2),
  language       text NOT NULL DEFAULT '',
  risk_level     text NOT NULL DEFAULT 'none',
  risk_reasons   jsonb NOT NULL DEFAULT '[]'::jsonb,
  opportunity    integer,

  /* 关联到的对象。**故意不加外键**：客户信里写的单号经常是错的
     （PI-2026-001 写成 PI2026001），加了外键这封邮件就入不了库，
     而"入不了库"等于丢邮件。所以软关联 + 人工在 UI 上纠正。 */
  company_id     text,
  contact_id     text,
  quote_id       text,
  order_id       text,

  status         text NOT NULL DEFAULT 'new',
  agent_run_id   text,
  raw            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_classify_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_classify_chk CHECK (
      classify IN ('inquiry', 'quote_reply', 'order_update', 'logistics', 'complaint', 'payment', 'spam', 'other')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_status_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_status_chk CHECK (
      status IN ('new', 'analyzed', 'drafted', 'awaiting_approval', 'replied', 'archived', 'ignored')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_risk_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_risk_chk CHECK (
      risk_level IN ('none', 'low', 'medium', 'high')
    );
  END IF;
  /* 商机分 0-100。允许 NULL（没算过），但不允许 120 分这种 —— 一旦有，
     "按商机排序"就会把一条脏数据顶到第一位。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_opportunity_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_opportunity_chk CHECK (
      opportunity IS NULL OR (opportunity >= 0 AND opportunity <= 100)
    );
  END IF;
  /* 置信度必须是 0-1 的概率。上游如果把百分比当小数传进来（85 而不是 0.85），
     这里会直接拒掉，而不是存进去再被 UI 显示成 8500%。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_conf_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_conf_chk CHECK (
      classify_conf IS NULL OR (classify_conf >= 0 AND classify_conf <= 1)
    );
  END IF;
  /* 「高风险」必须说得出原因。留一个空 reasons 的 high，就等于给了个无法
     解释的红灯 —— 用户没法据此行动，只会学会忽略红灯。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_risk_reason_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_risk_reason_chk CHECK (
      risk_level <> 'high' OR jsonb_array_length(risk_reasons) > 0
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbox_from_chk') THEN
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_from_chk CHECK (position('@' in from_addr) > 0);
  END IF;
END $$;

/* 幂等：同一个租户内 message_id 唯一。空 message_id 不参与（见文件头）。 */
CREATE UNIQUE INDEX IF NOT EXISTS inbox_message_id_key
  ON petinos.inbox_messages (tenant_id, message_id) WHERE message_id <> '';
/* 兜底：没有 Message-ID 的邮件按 (账号, 信箱, uidvalidity, uid) 去重。
 *
 * uidvalidity 必须 coalesce —— 这条是踩出来的：部分服务器不带 UIDVALIDITY，
 * 拿到 NULL 时唯一索引**根本不去重**（NULL 与 NULL 在唯一索引里不算相等），
 * 于是同一封无 Message-ID 的信被灌第二遍就多出一行。实测：4 封邮件重复灌入，
 * 其余 3 封被拒，只有这一封进去了。 */
DROP INDEX IF EXISTS petinos.inbox_uid_key;
CREATE UNIQUE INDEX IF NOT EXISTS inbox_uid_key
  ON petinos.inbox_messages (tenant_id, account, mailbox, coalesce(uidvalidity, 0), uid)
  WHERE message_id = '' AND uid IS NOT NULL;

CREATE INDEX IF NOT EXISTS inbox_recent_idx
  ON petinos.inbox_messages (tenant_id, received_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS inbox_thread_idx
  ON petinos.inbox_messages (tenant_id, thread_key) WHERE thread_key <> '';
CREATE INDEX IF NOT EXISTS inbox_risk_idx
  ON petinos.inbox_messages (tenant_id, risk_level, received_at DESC)
  WHERE risk_level IN ('high', 'medium');
CREATE INDEX IF NOT EXISTS inbox_pending_idx
  ON petinos.inbox_messages (tenant_id, status, received_at DESC)
  WHERE status IN ('new', 'analyzed', 'drafted', 'awaiting_approval');
CREATE INDEX IF NOT EXISTS inbox_from_idx
  ON petinos.inbox_messages (tenant_id, lower(from_addr));
CREATE INDEX IF NOT EXISTS inbox_order_idx
  ON petinos.inbox_messages (tenant_id, order_id) WHERE order_id IS NOT NULL;

/* ══ 草稿 / 去信 ═════════════════════════════════════════════════════ */
CREATE TABLE IF NOT EXISTS petinos.email_drafts (
  id           text PRIMARY KEY,
  tenant_id    text NOT NULL DEFAULT 'tenant-demo',

  inbox_id     text,                       -- 回复哪封来件；主动跟进时为空
  kind         text NOT NULL DEFAULT 'reply',
  ref_type     text NOT NULL DEFAULT '',    -- quote / order / payment / inbox
  ref_id       text NOT NULL DEFAULT '',

  to_addrs     text NOT NULL DEFAULT '',
  cc_addrs     text NOT NULL DEFAULT '',
  subject      text NOT NULL DEFAULT '',
  body_text    text NOT NULL DEFAULT '',
  language     text NOT NULL DEFAULT '',

  model        text NOT NULL DEFAULT '',
  tokens_in    integer NOT NULL DEFAULT 0,
  tokens_out   integer NOT NULL DEFAULT 0,
  /* 人工改了什么。模型写的稿子和客户最终收到的文字之间必须有对账依据——
     否则出了争议只能看最终稿，看不出"是谁改的、改掉了哪句"。 */
  edits        jsonb NOT NULL DEFAULT '[]'::jsonb,

  status       text NOT NULL DEFAULT 'draft',
  approved_by  text NOT NULL DEFAULT '',
  approved_at  timestamptz,
  sent_at      timestamptz,
  out_message_id text NOT NULL DEFAULT '',
  error        text NOT NULL DEFAULT '',

  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_kind_chk') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_kind_chk CHECK (
      kind IN ('reply', 'follow_up', 'quote_send', 'order_update', 'reminder')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_status_chk') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_status_chk CHECK (
      status IN ('draft', 'approved', 'sending', 'sent', 'failed', 'rejected')
    );
  END IF;
  /* ── 人在环，写进数据库 ──────────────────────────────────────
   * 用户要的流程是「草拟 → **人工确认** → 推送」。如果"必须先确认"只写在
   * 服务端某个 if 里，那么任何一条绕过它的新代码路径（批量发送、定时任务、
   * 未来的自动化开关）都能直接把信发出去，而且没有任何东西会报错。
   *
   * 这条约束把它钉死在存储层：状态一旦到了 sending / sent，
   * approved_by 与 approved_at 必须已经有值。想跳过确认，只能改表结构，
   * 而改表结构必须走一次 code review 和一次迁移 —— 那正是我们要的摩擦。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_sent_requires_approval') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_sent_requires_approval CHECK (
      status NOT IN ('sending', 'sent') OR (approved_by <> '' AND approved_at IS NOT NULL)
    );
  END IF;
  /* 发成功的信必须有去向 message-id 与时间；发失败必须有错误原因。
     两者都空的行意味着"状态是 sent 但其实没发"或"失败了不知道为什么"，
     都是事故现场，不该被允许存在。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_sent_chk') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_sent_chk CHECK (
      status <> 'sent' OR (sent_at IS NOT NULL AND out_message_id <> '')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_failed_chk') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_failed_chk CHECK (
      status <> 'failed' OR error <> ''
    );
  END IF;
  /* 审核通过之后再去改正文，等于让"批准的内容"和"发出的内容"脱钩。
     要走修改就先退回 draft（approved_by 清空），再重新确认。 */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_drafts_recipient_chk') THEN
    ALTER TABLE petinos.email_drafts ADD CONSTRAINT email_drafts_recipient_chk CHECK (position('@' in to_addrs) > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS email_drafts_pending_idx
  ON petinos.email_drafts (tenant_id, status, created_at DESC)
  WHERE status IN ('draft', 'approved', 'failed');
CREATE INDEX IF NOT EXISTS email_drafts_inbox_idx
  ON petinos.email_drafts (tenant_id, inbox_id) WHERE inbox_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_drafts_ref_idx
  ON petinos.email_drafts (tenant_id, ref_type, ref_id) WHERE ref_id <> '';

/* ══ 收件配置：在既有的 mail_settings 上补 IMAP ══════════════════════
 * 不新开一张表：一个租户一套收发配置，拆两张只会让"我配了发信没配收信"
 * 这种半配置状态更难发现。列全部带默认空值，既有行不受影响。 */
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_host text NOT NULL DEFAULT '';
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_port integer NOT NULL DEFAULT 993;
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_username text NOT NULL DEFAULT '';
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_encrypted_pass text NOT NULL DEFAULT '';
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_tls boolean NOT NULL DEFAULT true;
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS imap_mailbox text NOT NULL DEFAULT 'INBOX';
ALTER TABLE petinos.mail_settings ADD COLUMN IF NOT EXISTS auto_pull boolean NOT NULL DEFAULT false;

/* ══ agent_runs 要能挂技能：注册邮件台技能 ══════════════════════════
 * agent_runs.skill_id 有外键指向 skills，没有这一行就记不了账 ——
 * 而"记不了账"的后果是模型调用对用户不可见（花了多少 token、动了哪些工具）。 */
INSERT INTO petinos.skills (id, name, version, manifest, status, installed_by)
VALUES (
  'mail-desk',
  '邮件台',
  '0.1.0',
  '{"kind":"agent","capabilities":["inbox.ingest","inbox.classify","draft.reply","draft.followup","mail.send"],"human_loop":true}'::jsonb,
  'enabled',
  'migration-078'
)
ON CONFLICT (id) DO NOTHING;

/* 已存在的话把清单补齐（幂等，且不覆盖 package 里后来加的字段） */
UPDATE petinos.skills
   SET manifest = manifest || '{"human_loop":true}'::jsonb,
       status = 'enabled'
 WHERE id = 'mail-desk';

/* ══ 租户隔离 ═══════════════════════════════════════════════════════ */
/* 策略必须是**严格相等**：tenant_id = current_tenant()。
 *
 * 这里原来写的是 `current_tenant() IS NULL OR tenant_id = current_tenant()`，
 * 也就是"没有租户上下文就等于看见全部"。看起来像是为了方便脚本/后台任务，
 * 实际是把 fail-closed 变成了 fail-open：任何一个忘了 withTenant() 的请求，
 * 拿到的不是空集，而是**所有租户**的收件箱和草稿。
 *
 * 它没被更早发现，是因为常规用例都带着上下文跑，一路全绿；直到 rls 套件的
 * 第 5 步「全表扫描：不设上下文逐表 SELECT」才把它照出来 ——
 * 无上下文能读到 email_drafts 18 行、inbox_messages 6 行。
 *
 * 后台任务也没有特权：定时器要知道有哪些租户，走 automation_tenants()
 * 这类 SECURITY DEFINER 的窄函数（079），而不是给每张表开一个 IS NULL 后门。 */
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inbox_messages', 'email_drafts'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'petinos' AND c.relname = t AND c.relkind = 'r') THEN
      EXECUTE format('ALTER TABLE petinos.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON petinos.%I', t);
      EXECUTE format($f$
        CREATE POLICY tenant_isolation ON petinos.%I
          FOR ALL
          USING (tenant_id = petinos.current_tenant())
          WITH CHECK (tenant_id = petinos.current_tenant())
      $f$, t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.%I TO petinos_app', t);
    END IF;
  END LOOP;
END $$;

COMMENT ON TABLE petinos.inbox_messages IS '收件箱：外部来的每一封邮件，按 message_id 幂等，带识别结果（分类/风险/商机）';
COMMENT ON COLUMN petinos.inbox_messages.thread_key IS '会话键：references 链的根或本封 message_id，用于把一问一答串成一条线索';
COMMENT ON COLUMN petinos.inbox_messages.risk_level IS 'high 必须有 risk_reasons，否则约束拒写 —— 无法解释的红灯会被用户学会忽略';
COMMENT ON COLUMN petinos.inbox_messages.opportunity IS '商机分 0-100；NULL=未评估，不是 0 分';
COMMENT ON COLUMN petinos.inbox_messages.status IS 'new 新到 / analyzed 已识别 / drafted 已草拟 / awaiting_approval 待人工确认 / replied 已回 / archived 归档 / ignored 忽略';
COMMENT ON TABLE petinos.email_drafts IS '去信草稿：模型写的稿 + 人工确认留痕 + 发信结果；状态到 sent 必须有 approved_by';
COMMENT ON COLUMN petinos.email_drafts.edits IS '人工改稿记录，用于对账"模型写的"与"客户收到的"';
COMMENT ON COLUMN petinos.mail_settings.auto_pull IS '是否允许定时自动收件；默认 false，收件必须先手动跑通再开自动';

COMMIT;
