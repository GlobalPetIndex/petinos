-- 复位「客户确认」UI 验收夹具。
--
-- 四处必须一起复位，少一处就必然 409：上一轮只清了确认记录和逐行标记，
-- 分享行还停在 accepted，客户一提交就是 "quote link already used"，
-- 面板留在原地不关，看起来像"页面坏了"，其实是夹具脏了。
--   1) 逐行标记   2) 确认留痕   3) quote_terms   4) quote_shares
--
-- 用法：psql -v qid=Q-2026-0149 -f reset-accept-fixture.sql
-- 不给 qid 时默认 Q-2026-0149（沙箱里那张 3 行的演示报价）。

\if :{?qid}
\else
  \set qid 'Q-2026-0149'
\endif

BEGIN;

DELETE FROM petinos.quote_line_decisions d
 USING petinos.quote_shares s
 WHERE d.share_id = s.id AND s.quote_id = :'qid';

DELETE FROM petinos.quote_acceptances WHERE quote_id = :'qid';

UPDATE petinos.quote_terms
   SET accepted_at = NULL,
       po_no = '',           -- NOT NULL 列，只能清成空串
       pi_no = '',
       feedback = '',        -- 同上
       feedback_at = NULL,
       sent_at = NULL,
       updated_at = now()
 WHERE quote_id = :'qid';

UPDATE petinos.quote_shares
   SET status = 'active',
       accepted_at = NULL,
       customer_po = '',
       customer_name = '',
       customer_note = '',
       customer_email = '',
       viewed_at = NULL
 WHERE quote_id = :'qid';

UPDATE petin_core.quotes
   SET status = 'approved'
 WHERE id = :'qid';

COMMIT;

\echo '--- 复位后自检（应为 0 / approved / active / - / -） ---'
SELECT (SELECT count(*) FROM petinos.quote_acceptances WHERE quote_id = :'qid')            AS acc,
       (SELECT count(*) FROM petinos.quote_line_decisions d
          JOIN petinos.quote_shares s ON s.id = d.share_id
         WHERE s.quote_id = :'qid')                                                       AS marks,
       (SELECT status FROM petin_core.quotes WHERE id = :'qid')                            AS qstatus,
       (SELECT status FROM petinos.quote_shares WHERE quote_id = :'qid')                   AS sstatus,
       (SELECT coalesce(accepted_at::text,'-') FROM petinos.quote_shares
         WHERE quote_id = :'qid')                                                          AS sacc,
       (SELECT coalesce(accepted_at::text,'-') FROM petinos.quote_terms
         WHERE quote_id = :'qid')                                                          AS tacc,
       (SELECT coalesce(po_no,'-') FROM petinos.quote_terms WHERE quote_id = :'qid')       AS tpo;
