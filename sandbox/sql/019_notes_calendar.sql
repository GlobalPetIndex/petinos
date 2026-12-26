CREATE TABLE IF NOT EXISTS petinos.notes (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  tags        text[] NOT NULL DEFAULT '{}',
  company_id  text,
  quote_id    text,
  order_id    text,
  pinned      boolean NOT NULL DEFAULT false,
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_tenant_idx ON petinos.notes(tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS notes_search_idx ON petinos.notes USING gin(to_tsvector('simple', title || ' ' || body));

CREATE TABLE IF NOT EXISTS petinos.calendar_events (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL DEFAULT 'tenant-demo',
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  start_at    timestamptz NOT NULL,
  end_at      timestamptz,
  all_day     boolean NOT NULL DEFAULT false,
  event_type  text NOT NULL DEFAULT 'meeting' CHECK (event_type IN ('meeting','call','deadline','trade_show','task','other')),
  company_id  text,
  quote_id    text,
  order_id    text,
  reminder_minutes int NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  created_by  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calendar_events_tenant_idx ON petinos.calendar_events(tenant_id, start_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON petinos.notes, petinos.calendar_events TO petinos_app;
GRANT USAGE, SELECT ON SEQUENCE petinos.notes_id_seq, petinos.calendar_events_id_seq TO petinos_app;

INSERT INTO petinos.notes (tenant_id,title,body,tags,company_id,pinned,created_by)
VALUES
 ('tenant-demo','Acme Pet Nutrition 项目笔记','客户对猫爬架系列感兴趣，优先确认 EN71/REACH 与包装刀版。\n\n下一步：\n- 寄 3 个参考款\n- 确认目标价与 MOQ\n- 约下周视频会议',ARRAY['客户','猫爬架'],'PC-52EF76D291',true,'Scott'),
 ('tenant-demo','报价审核要点','换汇率红线、测试费、DDP 关税必须单列。\n\n报价前先跑「报价利润」skill。',ARRAY['报价','SOP'],NULL,false,'Scott')
ON CONFLICT DO NOTHING;

INSERT INTO petinos.calendar_events (tenant_id,title,description,start_at,end_at,event_type,company_id,reminder_minutes,created_by)
VALUES
 ('tenant-demo','Acme Pet Nutrition 视频会议','确认猫爬架项目 PAB 与测试要求',date_trunc('day',now())+interval '2 day 15 hours',date_trunc('day',now())+interval '2 day 16 hours','meeting','PC-52EF76D291',30,'Scott'),
 ('tenant-demo','SO-2025-0110 验货','验货前确认签样/测试报告/包装率',date_trunc('day',now())+interval '5 day 10 hours',date_trunc('day',now())+interval '5 day 12 hours','task',NULL,60,'Scott'),
 ('tenant-demo','BSCI 报告到期','合作工厂 A，提前准备续证',date_trunc('day',now())+interval '20 day 9 hours',date_trunc('day',now())+interval '20 day 10 hours','deadline',NULL,1440,'Scott')
ON CONFLICT DO NOTHING;
