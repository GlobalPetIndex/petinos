-- 071 down：撤掉客户确认留痕与行标记
-- 只回滚结构。**确认快照与 PO 号会一起丢**，而这是出争议时唯一的证据：
--   \copy (SELECT * FROM petinos.quote_acceptances) TO 'quote_acceptances.csv' CSV HEADER
--   \copy (SELECT * FROM petinos.quote_line_decisions) TO 'quote_line_decisions.csv' CSV HEADER
--
-- 注意：代码要先回滚（回到 070 的镜像），再跑这个脚本；
-- 071 之后的代码所有"确认/标记"路径都会写这两张表，表一掉就直接 500。

BEGIN;

DROP TABLE IF EXISTS petinos.quote_line_decisions;
DROP TABLE IF EXISTS petinos.quote_acceptances;

COMMIT;
