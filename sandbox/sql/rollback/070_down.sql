-- 070 down：撤掉验货记录
-- 只回滚结构。验货结论、缺陷数、让步接收签字会一起丢：
--   \copy (SELECT * FROM petinos.inspections) TO 'inspections.csv' CSV HEADER
--
-- 注意：回滚后"离港闸门"随之消失 —— 服务端 070 之后的代码查不到这张表会报错，
-- 所以**代码要先回滚**（回到 069 的镜像），再跑这个脚本。

BEGIN;

DROP TABLE IF EXISTS petinos.inspections;

COMMIT;
