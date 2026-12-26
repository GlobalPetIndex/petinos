-- 006: 给种子报价 Q-2026-0148 一个待审批记录，方便直接演示审批闭环
INSERT INTO petinos.approvals (entity_type, entity_id, gate, status, requested_by, note)
SELECT 'quote', 'Q-2026-0148', 'price', 'pending', 'scott', 'seed approval'
WHERE NOT EXISTS (
  SELECT 1 FROM petinos.approvals
  WHERE entity_type = 'quote' AND entity_id = 'Q-2026-0148' AND status = 'pending'
);
