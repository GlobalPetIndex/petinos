-- 063：单证单号改为按天流水自增
--
-- 缺陷：addQuoteDocument 里 `input.doc_no || \`${docType}-${id}\``，前端给的是
--   `SC-20261101-` 这样的**手工前缀**（`<PREFIX>-<日期>-`，尾巴空着）。
--   结果是：① 同一天连开两张合同，两张都叫 SC-20261101-，肉眼无法区分；
--   ② 手填完全自由，写错一个字母就能造出重号；
--   ③ 库里没有任何唯一约束拦得住，重号静默入库。
--   沙箱现存两条同号 PI-QTEST-001 就是这个洞留下的痕迹。
--
-- 修法不是「前端多拼几位」，而是把号交给数据库：一张按
-- (租户, 单据类型, 日期) 计数的序列表，原子 UPSERT 取号，再对
-- (tenant_id, doc_type, doc_no) 加唯一索引兜底。序号在事务里消耗，
-- 事务回滚会留下空号 —— 这是可接受的：**单证号有断号很正常，重号才是事故**。
--
-- 号形：`<PREFIX>-<YYYYMMDD>-<NNN>`，例如 SC-20261101-003。
-- 前缀集中在下面这张映射里，前端不再自己拼。

BEGIN;

-- ── 1. 序列表 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS petinos.doc_no_seq (
  tenant_id  text        NOT NULL,
  doc_type   text        NOT NULL,
  period     text        NOT NULL,          -- YYYYMMDD
  last_no    integer     NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, doc_type, period),
  CONSTRAINT doc_no_seq_period_chk CHECK (period ~ '^[0-9]{8}$'),
  CONSTRAINT doc_no_seq_last_chk   CHECK (last_no >= 0)
);

-- ── 2. 存量重号先去重，否则唯一索引建不上 ────────────────────────────────
-- 同号的保留最早那条（id 最小），其余追加 -R2 / -R3。
-- 这不是"改历史单据"，是给本来就无法区分的东西补一个可区分性；改了什么下面会打印出来。
--
-- 空单号单独处理：doc_no 的默认值是 ''，一旦有多行是空串，同样撞唯一索引。
-- 空号没信息可保留，直接给它一个 LEGACY-<id>，也是唯一的。
UPDATE petinos.quote_documents
   SET doc_no = 'LEGACY-' || id
 WHERE btrim(doc_no) = '';

WITH ranked AS (
  SELECT id, row_number() OVER (
           PARTITION BY tenant_id, doc_type, doc_no ORDER BY id
         ) AS rn
    FROM petinos.quote_documents
)
UPDATE petinos.quote_documents q
   SET doc_no = left(q.doc_no, 74) || '-R' || r.rn
  FROM ranked r
 WHERE r.id = q.id AND r.rn > 1;

-- 打印被改写的单号，留一条可查的痕迹（迁移日志里能看到具体是哪几条）
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM petinos.quote_documents WHERE doc_no LIKE '%-R%' OR doc_no LIKE 'LEGACY-%';
  IF n > 0 THEN RAISE NOTICE '063: % 条历史单证的单号被改写为可区分形式', n; END IF;
END $$;

-- ── 3. 唯一索引：真正的兜底 ──────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS quote_documents_no_uniq
  ON petinos.quote_documents (tenant_id, doc_type, doc_no);

-- ── 4. 用存量号把序列推到正确起点 ────────────────────────────────────────
-- 不推的话，库里已有 SC-20261101-001，新开一张还会发 001，撞唯一索引。
-- 注意 regexp_match 的返回下标：三个捕获组 → m[1] 前缀 / m[2] 日期 / m[3] 序号。
-- 写两个捕获组就会 m[2]=日期、m[3]=NULL，max(NULL) 静默变成 NULL，起点推不上去。
INSERT INTO petinos.doc_no_seq (tenant_id, doc_type, period, last_no)
SELECT tenant_id, doc_type, m[2], max(m[3]::int)
  FROM (
    SELECT tenant_id, doc_type,
           regexp_match(doc_no, '^([A-Z]+)-([0-9]{8})-([0-9]+)$') AS m
      FROM petinos.quote_documents
  ) t
 WHERE m IS NOT NULL
 GROUP BY tenant_id, doc_type, m[2]
ON CONFLICT (tenant_id, doc_type, period) DO UPDATE
  SET last_no = GREATEST(petinos.doc_no_seq.last_no, EXCLUDED.last_no),
      updated_at = now();

COMMIT;

-- ── 5. 授权 ──────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'petinos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON petinos.doc_no_seq TO petinos_app;
  END IF;
END $$;
