-- 037 · Pipeline 演示数据（幂等，可重复执行）
--
-- 只灌 demo 租户。四条原则：
--   1. 六条记录覆盖五个进行中阶段 + 一条丢单（lost 不进看板）；
--   2. opp-104 故意缺 requirements —— 用来演示"没询盘就不能进报价"的闸门；
--   3. opp-107 不挂 company_id —— 证明商机不依赖企业库也能存在；
--   4. 停滞天数故意铺在 2/9/16/21/31 天上，让 7/14/30 三档都能看见。

INSERT INTO petinos.opportunities
  (id, tenant_id, account_name, country, country_code, company_id, stage, amount, currency,
   score, score_reason, requirements, next_action, next_action_at, quote_id, quote_amount,
   po_no, owner_id, source, lost_reason, won_reason,
   stage_entered_at, last_activity_at, closed_at, created_by)
VALUES
  ('opp-101','tenant-demo','Leashes and Paws, LLC.','United States','US','company-195285','negotiating',22950,'USD',
   82,'零售商 + 已有两次报价历史，复购概率高','狗绳 12,000 条，FOB Ningbo，目标价 USD 1.85/条，需 CTPAT 证明',
   '确认 PI 与 30% 定金条款', now() + interval '3 days','Q-2025-0110',22950,
   '','user-scott','manual','','',
   now() - interval '6 days', now() - interval '2 days', NULL,'admin@example.com'),

  ('opp-102','tenant-demo','Bark & Bristle Co.','United Kingdom','GB','company-159279','quoting',7752,'USD',
   64,'品牌商，品类匹配但首单量小','胸背 3,000 件，CIF Felixstowe，需 REACH 报告',
   '客户反馈价格偏高，准备第二档阶梯价', now() + interval '2 days','Q-2026-0149',7752,
   '','user-scott','manual','','',
   now() - interval '9 days', now() - interval '9 days', NULL,'admin@example.com'),

  ('opp-103','tenant-demo','Happy Tails Distribution','Canada','CA','company-176000','sampling',32000,'USD',
   71,'分销商，SKU 需求宽，样品阶段已寄出','牵引绳 5 款各 2 件样品，DDP Toronto',
   '等客户对样品颜色的书面反馈', now() + interval '5 days',NULL,32000,
   '','user-linda','referral','','',
   now() - interval '16 days', now() - interval '16 days', NULL,'admin@example.com'),

  ('opp-104','tenant-demo','Leashes4all','Germany','DE','company-176732','discovery',14500,'USD',
   48,'分销商，只在展会交换过名片，需求还没问清','',
   '发一封澄清邮件问清 SKU / 数量 / 认证要求', now() + interval '1 day',NULL,NULL,
   '','user-scott','trade_show','','',
   now() - interval '21 days', now() - interval '21 days', NULL,'admin@example.com'),

  ('opp-105','tenant-demo','Pawsome Retail','Germany','DE','company-202389','won',41000,'USD',
   88,'老客户追加，价格敏感度低','反光胸背 8,000 件，DDP Hamburg，CE + REACH',
   '安排生产排期与订舱', now() + interval '7 days',NULL,41000,
   'PO-PR-2026-04','user-linda','manual','','delivery',
   now() - interval '5 days', now() - interval '5 days', now() - interval '5 days','admin@example.com'),

  ('opp-106','tenant-demo','Trinity Pet Supply','United States','US',NULL,'lost',22000,'USD',
   39,'网站表单进来，报价后失联两周','宠物窝 2,000 件，目标价压到 USD 4.20',
   '下季度再触达一次', NULL,NULL,NULL,
   '','user-scott','inbound','price','',
   now() - interval '34 days', now() - interval '34 days', now() - interval '30 days','admin@example.com'),

  ('opp-107','tenant-demo','Nordic Paws AB','Sweden','SE',NULL,'discovery',8600,'EUR',
   55,'北欧小型连锁，公开采购邮箱可触达','猫抓板 1,500 件，EXW，问过 MOQ',
   '确认 MOQ 与包装方式', now() + interval '4 days',NULL,NULL,
   '','user-scott','manual','','',
   now() - interval '31 days', now() - interval '31 days', NULL,'admin@example.com')
ON CONFLICT (id) DO NOTHING;
