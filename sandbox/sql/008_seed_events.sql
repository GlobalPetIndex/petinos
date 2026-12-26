-- 008: 种子报价的创建/提交流水，便于第一屏看事件链
INSERT INTO petinos.events (aggregate_type, aggregate_id, type, payload, actor)
SELECT 'quote', 'Q-2026-0148', 'quote.created',
       jsonb_build_object('entity_type','quote','entity_id','Q-2026-0148','total',18420.00,'margin',22.40), 'scott'
WHERE NOT EXISTS (
  SELECT 1 FROM petinos.events WHERE aggregate_id='Q-2026-0148' AND type='quote.created'
);

INSERT INTO petinos.events (aggregate_type, aggregate_id, type, payload, actor)
SELECT 'quote', 'Q-2026-0148', 'quote.submitted',
       jsonb_build_object('entity_type','quote','entity_id','Q-2026-0148','approval_id',1,'margin',22.40), 'scott'
WHERE NOT EXISTS (
  SELECT 1 FROM petinos.events WHERE aggregate_id='Q-2026-0148' AND type='quote.submitted'
);
