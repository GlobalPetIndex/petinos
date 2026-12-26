-- 050_receivables_demo.sql · 回款演示数据（tenant-demo）
--
-- 报表中台的「回款 / 欠款」两块如果没有流水，页面上永远是 0，
-- 看起来像功能没做，实际是没数据。这份 demo 给 tenant-demo 造四张订单
-- 的典型收款形态，覆盖四种要判的情形：
--
--   order-0031      定金 + 发货前款 → 部分回款，欠 3684.00
--   SO-2025-0110    只收定金         → 欠 16065.00，欠款占比最高
--   order-45d14b3a  一分没收到       → 全额欠款
--   order-74c7c4e4  一次付清         → 回款完成，不进欠款口径
--
-- 注意账龄：演示订单的 created_at 都是迁移当时（now()），加上 30 天账期后
-- 到期日一定在未来，所以四个欠款桶会全部落在「未到期」。这不是算错——
-- 账龄要等订单自然变老才会出现，硬造老订单反而会让「订单数/金额」对不上。
--
-- 只在 receipts 为空时插入：重复跑迁移不会把 demo 越堆越多，
-- 而一旦有人录了真实收款，这些假数据就不会再补进来。

DO $$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM petinos.receipts WHERE tenant_id = 'tenant-demo';
  IF n > 0 THEN
    RAISE NOTICE '050: tenant-demo 已有 % 笔回款，跳过演示数据', n;
    RETURN;
  END IF;

  -- 没订单就不能造收款（FK 会挡），先确认四张单都在
  IF (SELECT count(*) FROM petin_core.orders
       WHERE id IN ('order-0031','SO-2025-0110','order-45d14b3a','order-74c7c4e4')) < 4 THEN
    RAISE NOTICE '050: 演示订单不全，跳过回款演示数据';
    RETURN;
  END IF;

  INSERT INTO petinos.receipts
    (id, tenant_id, order_id, quote_id, company_id, amount, currency, method,
     received_at, reference, note, created_by)
  VALUES
    -- order-0031 · 18420.00：30% 定金 + 50% 发货前款 = 14736.00
    ('rcpt-demo-0001', 'tenant-demo', 'order-0031', 'Q-2026-0148', 'company-195285',
      5526.00, 'USD', 'tt', CURRENT_DATE - 28, 'TT-2610-88171', '30% 定金', 'demo'),
    ('rcpt-demo-0002', 'tenant-demo', 'order-0031', 'Q-2026-0148', 'company-195285',
      9210.00, 'USD', 'tt', CURRENT_DATE - 9, 'TT-2611-20493', '50% 发货前款', 'demo'),
    -- SO-2025-0110 · 22950.00：只到定金 6885.00，余 16065.00 已逾期
    ('rcpt-demo-0003', 'tenant-demo', 'SO-2025-0110', 'Q-2025-0110', 'company-195285',
      6885.00, 'USD', 'lc', CURRENT_DATE - 47, 'LC-2025-0031', '信用证首期', 'demo'),
    -- order-74c7c4e4 · 9390.68：全额收讫
    ('rcpt-demo-0004', 'tenant-demo', 'order-74c7c4e4', NULL, 'company-195285',
      9390.68, 'USD', 'alipay', CURRENT_DATE - 2, 'ALI-20261029-77', '全额', 'demo')
  ON CONFLICT (id) DO NOTHING;

  -- 演示数据走的是 SQL 直插，绕过了 createReceipt 里的「全额收讫 → 生产单付款
  -- 状态推成 received」联动。这里补一次，否则页面上会出现"回款已收满、生产单
  -- 还挂着待付款"的自相矛盾，看起来像联动坏了。
  UPDATE petinos.production_orders po
     SET payment_status = 'received',
         payment_received_at = COALESCE(po.payment_received_at, now())
    WHERE po.tenant_id = 'tenant-demo'
      AND po.payment_status <> 'received'
      AND EXISTS (
        SELECT 1 FROM petin_core.orders o
         WHERE o.id = po.order_id AND o.tenant_id = po.tenant_id
           AND (SELECT COALESCE(SUM(r.amount), 0) FROM petinos.receipts r
                 WHERE r.tenant_id = po.tenant_id AND r.order_id = o.id) >= o.amount - 0.005);

  RAISE NOTICE '050: 回款演示数据已写入 4 笔（并同步生产单付款状态）';
END $$;
