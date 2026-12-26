/* 083 · 退信回写：把"这个地址死了"变成联系人的一个状态位
 *
 * ── 为什么必须落列，而不是只留在抑制名单里 ──────────────────────────
 * 抑制名单解决的是"别发"（发送闸门 409），但不解决"别再选它"。
 * 选客 SQL（pickProspects）是从 gpi_contacts 里挑邮箱的，它看不见抑制名单，
 * 于是下一轮每日开发信还会把同一个死地址选出来，草拟、确认、发送，
 * 然后在发送闸门那里被 409 拦下 —— 业务员看到的是"这封信发不出去"，
 * 排查半天才知道是上个月的退信。
 * 状态位写在联系人上，选客那一步就直接跳过，问题消失在第一环。
 *
 * ── 两个库为什么要分开处理 ──────────────────────────────────────────
 * account_contacts 是**租户自己的**客户表（有 RLS）：谁发现的退信就写谁的，
 * 天然隔离。
 * gpi_contacts 是**所有租户共用**的企业库（无 RLS）：一个租户的退信写进去，
 * 会影响其他租户看到的联系人状态。所以：
 *   1. 只写**永久性**失败（5.x / DNS 不存在）。4.x 是对方服务器当天故障，
 *      写进共享库等于"别人家的临时故障，全公司都别发"。
 *   2. 记 bounce_tenant，出问题能追到是谁写的。
 *   3. 由应用层开关控制（PETINOS_BOUNCE_WRITEBACK_GPI=0 可整体关掉）——
 *      用户配自己的 Gmail 发信时，可能不希望自己的退信污染共享企业库。
 *
 * ── 为什么 email_status 不直接复用抑制名单的原因文案 ────────────────
 * 联系人卡片上要一句话能看懂"为什么这个地址不能用"，所以留 bounce_reason；
 * 但诊断码（5.1.1）只在名单里，联系人表不堆这个细节。
 */

BEGIN;

/* ══ 1. 租户客户表（RLS 隔离）═══════════════════════════════════════ */
ALTER TABLE petinos.account_contacts
  ADD COLUMN IF NOT EXISTS email_status  text        NOT NULL DEFAULT 'ok',
  ADD COLUMN IF NOT EXISTS bounced_at    timestamptz,
  ADD COLUMN IF NOT EXISTS bounce_reason text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bounce_count  integer     NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid='petinos.account_contacts'::regclass
                    AND conname='account_contacts_email_status_chk') THEN
    ALTER TABLE petinos.account_contacts ADD CONSTRAINT account_contacts_email_status_chk
      CHECK (email_status IN ('ok','bounced'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS account_contacts_email_status_idx
  ON petinos.account_contacts (tenant_id, email_status)
  WHERE email_status <> 'ok';

/* ══ 2. 共享企业库（无 RLS，靠"只写永久失败"控制影响面）═════════════ */
ALTER TABLE petinos.gpi_contacts
  ADD COLUMN IF NOT EXISTS email_status  text        NOT NULL DEFAULT 'ok',
  ADD COLUMN IF NOT EXISTS bounced_at    timestamptz,
  ADD COLUMN IF NOT EXISTS bounce_reason text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bounce_tenant text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid='petinos.gpi_contacts'::regclass
                    AND conname='gpi_contacts_email_status_chk') THEN
    ALTER TABLE petinos.gpi_contacts ADD CONSTRAINT gpi_contacts_email_status_chk
      CHECK (email_status IN ('ok','bounced'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS gpi_contacts_email_status_idx
  ON petinos.gpi_contacts (email_status)
  WHERE email_status <> 'ok';

/* 列级授权：应用只需要改这四个状态列，不需要整表 UPDATE。
 * 生产上曾经因为表级权限过大，误操作一次就能改掉企业库的任何字段。 */
GRANT UPDATE (email_status, bounced_at, bounce_reason, bounce_tenant)
  ON petinos.gpi_contacts TO petinos_app;

/* ══ 3. 自检 ═════════════════════════════════════════════════════════ */
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema='petinos' AND table_name='account_contacts'
     AND column_name IN ('email_status','bounced_at','bounce_reason','bounce_count');
  IF n <> 4 THEN RAISE EXCEPTION '083 自检失败：account_contacts 只补到 % 列', n; END IF;

  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema='petinos' AND table_name='gpi_contacts'
     AND column_name IN ('email_status','bounced_at','bounce_reason','bounce_tenant');
  IF n <> 4 THEN RAISE EXCEPTION '083 自检失败：gpi_contacts 只补到 % 列', n; END IF;

  RAISE NOTICE '083 OK：两张联系人表都有退信状态位，共享库列级授权已给';
END $$;

COMMIT;
