/* 082 · 收件箱认识"退信"，并把退信里的无效地址收进抑制名单
 *
 * ── 为什么要有这一支 ────────────────────────────────────────────────
 * 2026-11-02 首次接上 marketing@example.com 的 IMAP，拉最近 20 封：
 *
 *     拉入 20 / 识别 1 / 拟稿 0
 *
 * 20 封里 15 封是 mailer-daemon 退信、1 封 WhatsApp 验证码、2 封自测探针，
 * 没有一封真实客户来信。两个问题同时暴露：
 *
 *   1. 退信的正文里**引用了我们自己的开发信原文**（"quotation"、"price list"、
 *      "MOQ" 这些词一个不少）。规则引擎按正文打分，一封退信完全可能被判成
 *      inquiry，然后被收件巡航自动草拟回复 —— 回复对象是 mailer-daemon@。
 *      这不是"分类不准"，是会把信发给错的对象。
 *   2. 退信里写着**哪个地址不存在**（550 5.1.1 / 5.7.1），这是外发名单里
 *      最可信的清洗信号，之前全被当成 other 丢在收件箱里，一个人也没看见。
 *
 * ── 为什么退信要单独一个 classify，而不是塞进 spam ──────────────────
 * spam 是"不想看的"，退信是"必须处理的数据"。两者的后续动作正好相反：
 * spam 归档了事，退信要抽地址、要抑制、要回写客户库。混在一起，
 * 抑制名单就永远建不起来。
 *
 * ── 为什么不直接改 078 的 CHECK ──────────────────────────────────────
 * 同 080：078 可能已在别的环境跑过，回改历史迁移会让同版本号对应两种库状态。
 *
 * 幂等：CHECK 已含 bounce 就跳过；表用 IF NOT EXISTS。
 */

BEGIN;

/* ══ 1. classify 增加 bounce ═════════════════════════════════════════ */
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
    FROM pg_constraint
   WHERE conrelid = 'petinos.inbox_messages'::regclass
     AND conname  = 'inbox_classify_chk';

  IF def IS NULL THEN
    RAISE EXCEPTION '082：找不到 inbox_classify_chk，inbox_messages 的表结构与本迁移预期不一致';
  END IF;

  IF def LIKE '%bounce%' THEN
    RAISE NOTICE '082：classify 已含 bounce，跳过';
  ELSE
    ALTER TABLE petinos.inbox_messages DROP CONSTRAINT inbox_classify_chk;
    ALTER TABLE petinos.inbox_messages ADD CONSTRAINT inbox_classify_chk
      CHECK (classify = ANY (ARRAY['inquiry','quote_reply','order_update','logistics',
                                   'complaint','payment','spam','bounce','other']));
    RAISE NOTICE '082：classify 已加入 bounce';
  END IF;
END $$;

/* ══ 2. 收件人抑制名单 ═══════════════════════════════════════════════
 *
 * 主键为什么是 (tenant_id, email) 而不是自增 id：
 *   同一地址被退两次是常态（换了个开发信模板再试一次）。抑制名单要的是
 *   "这个地址还能不能发"，不是"发生过几次退信"—— 所以 upsert 累加 hits，
 *   而不是堆第二行。堆行会让"这个域名退了多少封"永远要 group by 才看得见。
 *
 * reason / smtp_code 分两列：
 *   5.1.1（地址不存在）和 5.7.1（被反垃圾拦）处置完全不同 —— 前者永久拉黑，
 *   后者可能是内容问题、换模板还能发。只存一句人话文本，就没法按类型筛。
 */
CREATE TABLE IF NOT EXISTS petinos.email_suppressions (
  tenant_id   text        NOT NULL,
  email       text        NOT NULL,
  reason      text        NOT NULL DEFAULT '',   -- 归类：不存在 / 被拦截 / 邮箱满 / 传输错误 / 临时失败
  smtp_code   text        NOT NULL DEFAULT '',   -- 原始诊断码，如 5.1.1、4.4.1
  permanent   boolean     NOT NULL DEFAULT false,-- 永久性失败（5.x）为 true，临时（4.x）为 false
  source      text        NOT NULL DEFAULT 'bounce',
  domain      text        NOT NULL DEFAULT '',   -- 冗余出来，按域名统计不用每次切字符串
  company_id  text,
  contact_id  text,
  hits        integer     NOT NULL DEFAULT 1,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  last_msg_id text,
  raw         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (tenant_id, email),
  CONSTRAINT email_suppressions_email_chk CHECK (position('@' in email) > 1),
  CONSTRAINT email_suppressions_hits_chk  CHECK (hits > 0)
);

CREATE INDEX IF NOT EXISTS email_suppressions_domain_idx
  ON petinos.email_suppressions (tenant_id, domain);
CREATE INDEX IF NOT EXISTS email_suppressions_code_idx
  ON petinos.email_suppressions (tenant_id, smtp_code)
  WHERE permanent;

/* 与收件箱同规格的租户隔离：fail-closed，无上下文一律 0 行。
 * 抑制名单跨租户泄露的后果是"客户 A 的退信导致客户 B 发不出去"。 */
ALTER TABLE petinos.email_suppressions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname='petinos' AND tablename='email_suppressions'
                    AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON petinos.email_suppressions
      FOR ALL
      USING (tenant_id = petinos.current_tenant())
      WITH CHECK (tenant_id = petinos.current_tenant());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.email_suppressions TO petinos_app;

/* ══ 3. 自检 ═════════════════════════════════════════════════════════
 * 只报 NOTICE 不够 —— 迁移"成功"而约束没改，正是这一支要杜绝的形态。
 * 三条都必须成立，否则整个迁移回滚。 */
DO $$
DECLARE def text; pol int; rls boolean;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid='petinos.inbox_messages'::regclass AND conname='inbox_classify_chk';
  IF def NOT LIKE '%bounce%' THEN
    RAISE EXCEPTION '082 自检失败：classify 约束里没有 bounce';
  END IF;

  SELECT relrowsecurity INTO rls FROM pg_class WHERE oid='petinos.email_suppressions'::regclass;
  IF NOT rls THEN
    RAISE EXCEPTION '082 自检失败：email_suppressions 未开启 RLS';
  END IF;

  SELECT count(*) INTO pol FROM pg_policies
   WHERE schemaname='petinos' AND tablename='email_suppressions'
     AND coalesce(qual,'') LIKE '%IS NULL%';
  IF pol > 0 THEN
    RAISE EXCEPTION '082 自检失败：email_suppressions 的策略带 IS NULL 后门';
  END IF;

  RAISE NOTICE '082 OK：bounce 可入库、抑制表 RLS fail-closed';
END $$;

COMMIT;
