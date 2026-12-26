-- 072 单据作废
--
-- 为什么需要：单据（PO/PI/CI/合同…）只有「新增」，没有「作废」。发错一张 PI
-- 以后，产品里没有任何入口能把它撤掉，只能进库 DELETE 一行 —— 而「发过这张单」
-- 的事件在 petinos.events 里、不会被连带删除，于是报价时间线上留下一条
-- 「发过 PI-xxx」的假记录。2026-11-01 生产上就真的发生过一次（见记忆）。
--
-- 正确形态是「作废」而不是「删除」：
--   · 行还在，状态变 void，带作废时间/人/原因；
--   · 同时写一条 quote.document_voided 事件。
-- 两边都不删，谁在什么时候撤掉了哪张单，事后都查得到。
--
-- 状态值沿用前端 DOC_STATUS_CN 里已有的 void → 「已作废」，
-- 不另造 voided，免得同一件事在界面上出现两种枚举。

BEGIN;

ALTER TABLE petinos.quote_documents
  ADD COLUMN IF NOT EXISTS voided_at   timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS void_reason text NOT NULL DEFAULT '';

/* 作废必须有原因和时间 —— 在库这一层就卡住，而不是只靠接口校验：
   任何绕过接口的写法（运维脚本、迁移、以后新增的入口）都不该产出
   "作废了但不知道为什么"的行。 */
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'quote_documents_void_ck'
       AND conrelid = 'petinos.quote_documents'::regclass
  ) THEN
    ALTER TABLE petinos.quote_documents
      ADD CONSTRAINT quote_documents_void_ck
      CHECK (status <> 'void' OR (voided_at IS NOT NULL AND btrim(void_reason) <> ''));
  END IF;
END $$;

COMMENT ON COLUMN petinos.quote_documents.voided_at   IS '作废时间；status=void 时必填（由 quote_documents_void_ck 保证）';
COMMENT ON COLUMN petinos.quote_documents.voided_by   IS '作废人（操作者姓名）';
COMMENT ON COLUMN petinos.quote_documents.void_reason IS '作废原因；status=void 时必填';

COMMIT;
