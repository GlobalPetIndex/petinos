/* PetInOS 工作台英文字典（中文原文 → English）
 * ════════════════════════════════════════════════════════════════════════
 * 键必须是**屏幕上一字不差的完整文本节点**，不是"大概意思"。因为运行时
 * 做的是精确匹配：多一个空格、少一个标点，就等于没翻。
 *
 * 不进来的三类（写在这里免得后人以为是漏了）：
 *   · 种子数据：商品名（LED 发光胸背 / 反光尼龙胸背）、公司名、展会名、
 *     日历事件标题、单据标题。它们是数据不是界面，翻了反而错。
 *   · 带数字的统计行（`4 张未清订单`）：动态拼接，交给源码 t()。
 *   · 被插值切断的碎片（`：按`、`，不物理删。`）：逐段翻一定出病句。
 *
 * 分批追加：每批一个 Object.assign，脚本按批校验条数，重复键会报错。
 * ════════════════════════════════════════════════════════════════════════ */
window.PETINOS_I18N_EN = window.PETINOS_I18N_EN || Object.create(null);

Object.assign(window.PETINOS_I18N_EN, {
  /* ── 批次 1：高频标签 / 导航 / 状态 ─────────────────────────────────── */
  '+ 从报价生成': '+ From quote',
  '+ 导入客户名录': '+ Import customer list',
  '+ 新建供应商': '+ New supplier',
  '+ 新建商机': '+ New opportunity',
  '+ 新建客户': '+ New customer',
  '+ 新建展会': '+ New trade show',
  '+ 新建样品': '+ New sample',
  '+ 新建船务': '+ New shipment',
  'A · 优质': 'A · Prime',
  'B · 良好': 'B · Good',
  'AI 可见度': 'AI visibility',
  'AI 额度与技能市场计费': 'AI credits & skill-marketplace billing',
  'API key 加密保存，不回显': 'The API key is stored encrypted and never shown again',
  'API 在线': 'API online',
  'BSCI/Sedex/质量/反恐': 'BSCI / Sedex / quality / C-TPAT',
  'Booking 订舱': 'Booking',
  'CI 商业发票': 'CI (commercial invoice)',
  'GEO 发现': 'GEO discovery',
  '本地客户库 云端线索': '本地客户库 cloud leads',
  '本地客户库 同步': '本地客户库 sync',
  '本地客户库 官方口径 + 本地名录': '本地客户库 official data + local directory',
  '本地客户库 实地报告': '本地客户库 field report',
  '本地客户库 索引': '本地客户库 index',
  'L/C 信用证': 'L/C (letter of credit)',
  'Logo 地址': 'Logo URL',
  'OEM / ODM 项目': 'OEM / ODM projects',
  'PI / CI / 合同 / 报关单上的卖方信息全部取自这里': 'Seller details on PI / CI / contracts / customs declarations all come from here',
  'PL 装箱单': 'PL (packing list)',
  'PO/PI 已确认': 'PO/PI confirmed',
  'Provider 配置': 'Provider settings',
  'SKU 级': 'Per SKU',
  'SWIFT 写错的代价是把钱打到不存在的路径上，所以这里会校验位数。填不满也可以存，只是 PI 上这几行会是空的。': 'A wrong SWIFT sends money down a route that does not exist, so the digit count is validated here. A partial value still saves — those lines will simply be blank on the PI.',
  'T/T 电汇': 'T/T (telegraphic transfer)',
  'WhatsApp / 货代 / 汇率数据源接入': 'WhatsApp / forwarders / FX data sources',
  '← 上一页': '← Previous',
  '下一页 →': 'Next →',
  '下一步：确认 MOQ 与包装方式': 'Next: confirm MOQ and packaging',
  '下一步：等客户对样品颜色的书面反馈': "Next: wait for the customer's written feedback on sample colour",
  '下线其他所有设备': 'Sign out of all other devices',
  '下载': 'Download',
  '不含已成交与丢单': 'Excludes won and lost',
  '个 SKU 命中': 'SKUs matched',
  '中国': 'China',
  '事件': 'Events',
  '五列看板。阶段不是标签，是闸门：没询盘进不了报价，没报价进不了打样，没 PO 进不了成交。金额按': 'A five-column board. A stage is a gate, not a label: no inquiry means no quote, no quote means no sampling, no PO means no deal. Amounts are',
  '五块：商机数量与质量、报价、订单交付、回款、欠款。金额按币种分开，不跨币种相加；回款按到账日切窗口，欠款是当下存量——两者口径不同，不要相加。': 'Five blocks: opportunity volume and quality, quotes, order delivery, collections, receivables. Amounts stay per currency and are never summed across currencies; collections are cut by value date while receivables are a point-in-time balance — different bases, do not add them.',
  '交付 / 毛利 / 单证': 'Delivery / margin / documents',
  '交付中心': 'Delivery',
  '交付风险预警': 'Delivery risk alerts',
  '交期': 'Lead time',
  '产前评审': 'Pre-production review',
  '产品': 'Product',
  '产品 / 测试要求 / 测试报告 / 验厂四本账，按有效期和证据状态管理。': 'Four ledgers — products, test requirements, test reports, factory audits — managed by expiry date and evidence status.',
  '产品/新品': 'Product / new item',
  '产品与供应链': 'Product & supply chain',
  '产品与要求': 'Product & requirements',
  '产品测试与认证': 'Product testing & certification',
  '今天': 'Today',
  '今天有日程': 'Has events today',
  '今日待办': 'Due today',
  '今日新增': 'Added today',
  '从 本地客户库 同步': 'Sync from 本地客户库',
  '从同一订单快照生成 CI/PL/Booking/报关单，逐字段校验，避免单证不符和收款风险。': 'Generate CI / PL / Booking / customs declaration from one order snapshot, validated field by field, so documents never disagree and the money is never at risk.',
  '付款': 'Payments',
  '付款与中信保风控': 'Payment & Sinosure credit control',
  '价格': 'Price',
  '价格/条款/交期/独家/索赔谈判': 'Price / terms / lead time / exclusivity / claims',
  '价格闸门': 'Price gate',
  '价格闸门按角色流转：销售总监 → 财务。当前角色': 'The price gate routes by role: sales director → finance. Current role',
  '企业库同步': 'Company library sync',
  '企业背景均分': 'Company profile score',
  '优先盯：投资并购、头部公司新闻、法规召回、展会新品。公司站点采集会直接绑定企业卡片。': 'Watch first: M&A, news on leading companies, recalls and regulation, new products at trade shows. Site crawls bind straight to the company card.',
  '会议、验货、报告到期、展会；可关联客户/报价/订单。': 'Meetings, inspections, report expiries, trade shows; can link to a customer / quote / order.',
  '体积': 'Volume',
  '供应商': 'Supplier',
  '供应商中心': 'Suppliers',
  '供应商档案': 'Supplier profiles',
  '保存': 'Save',
  '保存抬头': 'Save letterhead',
  '信用卡': 'Credit card',
  '信用证首期': 'L/C first instalment',
  '修订中': 'Revising',
  '停用': 'Disabled',
  '免费': 'Free',
  '全部': 'All',
  '全部品类': 'All categories',
  '全部国家': 'All countries',
  '全部待办': 'All open items',
  '全部报价': 'All quotes',
  '全部收清': 'Fully settled',
  '全部订单': 'All orders',
  '全部负责人': 'All owners',
  '全量': 'Full',
  '全量同步': 'Full sync',
  '全额': 'Full amount',
  '全额收讫时会把生产单的付款状态一起推成「已到账」；部分收款只记流水，不改生产单状态（否则「开始生产」按钮会提前解锁）。': 'A full settlement also pushes the production order to Received; a partial payment only records the receipt and leaves the order alone (otherwise Start production would unlock early).',
  '公司信息': 'Company details',
  '公司信息与默认值、团队与权益、数据源状态、会话安全。改动即时生效，写库前会校验格式。': 'Company details and defaults, team and entitlements, data-source status, session security. Changes apply immediately; the format is validated before anything is written.',
  '公司名称': 'Company name',
  '公司抬头（出口商主体）': 'Company letterhead (exporter)',
  '公司新闻': 'Company news',
  '关注建议': 'Suggested focus',
  '关联': 'Link',
  '关闭': 'Close',
  '其中': 'of which',
  '其他': 'Other',
  '准备中': 'Preparing',
  '出口商全称（单证用）': 'Exporter legal name (for documents)',
  '出货前算柜、装柜、拼柜、VGM、装柜异常': 'Container planning, loading, consolidation, VGM and loading exceptions before departure',
  '分层': 'Tier',
  '分类': 'Category',
  '分销商，SKU 需求宽，样品阶段已寄出': 'Distributor, broad SKU need, samples already sent',
  '分销商，只在展会交换过名片，需求还没问清': 'Distributor, met at a trade show, requirements not yet clear',
  '列出来而不是做成点不动的开关': 'Listed rather than shown as toggles that do nothing',
  '列表视图': 'List view',
  '创建': 'Create',
  '创建/推进商机': 'Create / advance opportunity',
  '创建/编辑报价': 'Create / edit quote',
  '初样': 'Initial sample',
  '判断客户验厂类型、能否用现有报告替代、缺口和整改计划，避免订单/出货被卡。': 'Decide which audit the customer needs, whether an existing report can substitute, and what the gap and remediation plan is — so orders and shipments do not stall.',
  '到期': 'Expires',
  '到期提醒': 'Expiry reminders',
  '到期日': 'Due date',
  '到期预警': 'Expiry alerts',
  '到账方式': 'Payment method',
  '到账日': 'Value date',
  '刷新': 'Refresh',
  '刷新运行记录': 'Refresh run log',
  '加权。': 'weighted.',
  '加权金额': 'Weighted amount',
  '北京': 'Beijing',
  '北欧小型连锁，公开采购邮箱可触达': 'Small Nordic chain, reachable via a public purchasing address',
  '单号': 'Ref',
  '单据 / 订单': 'Documents / orders',
  '单据信息': 'Document details',
  '单证': 'Documents',
  '单证与船务': 'Documents & shipping',
  '单证专家': 'Document specialist',
  '单证中心': 'Documents hub',
  '占位': 'Placeholder',
  '印刷品': 'Print',
  '去合规台账': 'Open compliance ledger',
  '去审批': 'Open approvals',
  '去推进': 'Advance',
  '去改版': 'Revise',
  '去日程': 'Open calendar',
  '去组织与权限管理': 'Open org & permissions',
  '去船务': 'Open shipments',
  '去重后': 'after de-duplication',
  '参展商': 'Exhibitors',
  '反馈已归档': 'Feedback archived',
  '发一封澄清邮件问清 SKU / 数量 / 认证要求': 'Send one clarification email covering SKU / quantity / certification',
  '发现': 'Discovery',
  '发票': 'Invoices',
  '发票 = 该收多少钱。PI 形式发票用于收定金，CI 商业发票用于清关与收尾款；金额取报价单，币种跟着报价单走。': 'An invoice is what we are owed. A PI collects the deposit; a CI clears customs and collects the balance. Amounts and currency both come from the quote.',
  '发票份数': 'Invoice count',
  '发票台账': 'Invoice ledger',
  '发送今日提醒': "Send today's reminders",
  '口径：企业背景质量 + 是否零售商': 'Basis: company profile quality + retailer flag',
  '只显示真实就绪度': 'Shows real readiness only',
  '只看我的': 'Mine only',
  '只能记已发生的到账，到账日不能晚于今天': 'Only money already received can be recorded; the value date cannot be later than today',
  '只读源': 'Read-only source',
  '可开工': 'Ready to start',
  '可比品类': 'Comparable categories',
  '可添加子部门': 'Can add sub-departments',
  '可登录账号': 'Sign-in accounts',
  '合同': 'Contracts',
  '合同 / PO份数': 'Contracts / POs',
  '合同 = 对客户承诺了什么（数量、单价、交期、赔付）。这里的每一份都从一张报价单派生，单号、金额、客户直接取报价，不重复录。': 'A contract is what we promised the customer (quantity, unit price, lead time, penalties). Every one derives from a quote — ref, amount and customer are taken from it, never re-entered.',
  '合同台账': 'Contract ledger',
  '合规到期': 'Compliance expiring',
  '合规台账': 'Compliance ledger',
  '合规文件已过期': 'Compliance document expired',
  '同步策略': 'Sync policy',
  '同步运行': 'Sync runs',
  '名录导入': 'Directory import',
  '名称': 'Name',
  '含 合同 / 采购单 PO': 'Includes contracts / POs',
  '含 商业发票 CI / 形式发票 PI': 'Includes CI / PI',
  '含其他角色': 'Includes other roles',
  '含过期/待补': 'Includes expired / pending',
  '启用': 'Enabled',
  '品名 / SKU': 'Product / SKU',
  '品牌商，品类匹配但首单量小': 'Brand owner, category fits but the first order is small',
  '品牌色': 'Brand colour',
  '品类': 'Category',
  '品质/合规': 'Quality / compliance',
  '商品中台': 'Product hub',
  '商品中台数据存储在本地 Postgres；导入文件不留存原文件，只保存解析行。': 'Product hub data lives in local Postgres; imported files are not retained — only the parsed rows are kept.',
  '商品中心': 'Products',
  '商品主档': 'Product master',
  '商机': 'Opportunities',
  '商机与客户': 'Opportunities & customers',
  '商机停着没动': 'Opportunity stalled',
  '商机数量 · 按阶段': 'Opportunities · by stage',
  '商机质量 · 企业背景分层': 'Opportunity quality · by company tier',
  '回收率': 'Recovery rate',
  '回款 · 按到账方式': 'Collections · by payment method',
  '回款 · 按月': 'Collections · by month',
  '团队与库存': 'Team & inventory',
  '团队与权益': 'Team & entitlements',
  '国家': 'Country',
  '国家代码': 'Country code',
  '国家商务礼仪': 'Country business etiquette',
  '在产订单': 'Orders in production',
  '在守住底线的前提下，用信息、方案和交换条件达成双赢。': 'Win both sides over with information, options and trade-offs — without crossing the floor.',
  '在库': 'In stock',
  '在手商机': 'Open opportunities',
  '在手金额': 'Open value',
  '在途': 'In transit',
  '地点': 'Location',
  '城市': 'City',
  '增量': 'Incremental',
  '增量同步': 'Incremental sync',
  '备注': 'Notes',
  '外贸手册': 'Trade playbook',
  '套餐': 'Plan',
  '如：本报价以人民币结算，汇率按付款日中间价': 'e.g. quoted in CNY, converted at the PBOC mid-rate on the payment date',
  '安全': 'Security',
  '安排生产排期与订舱': 'Schedule production and book space',
  '官网': 'Website',
  '实验室': 'Lab',
  '宠物用品展区': 'Pet supplies hall',
  '审批': 'Approvals',
  '审批中心': 'Approvals',
  '审批报价': 'Approve quote',
  '审批步骤': 'Approval steps',
  '客户': 'Customer',
  '客户 + 供应商': 'Customer + supplier',
  '客户 / 报价': 'Customer / quote',
  '客户+供应商': 'Customer + supplier',
  '客户反馈': 'Customer feedback',
  '客户已确认': 'Customer confirmed',
  '客户数': 'Customers',
  '客户索赔处理': 'Claim handling',
  '客户资源导入': 'Customer import',
  '寄出日期': 'Sent on',
  '对象': 'Subject',
  '导入': 'Import',
  '导入报告': 'Import report',
  '导入时间': 'Imported at',
  '导入目录册/报价单': 'Import catalogue / price list',
  '导入资料': 'Imports',
  '尚未实现': 'Not implemented',
  '展会': 'Trade shows',
  '展会 / Trade Show': 'Trade shows',
  '展会/活动': 'Trade shows / events',
  '展会专家': 'Trade-show specialist',
  '展开/收起菜单': 'Expand / collapse menu',
  '工作台': 'Workspace',
  '工具': 'Tools',
  '工厂': 'Factory',
  '已交付': 'Delivered',
  '已关闭': 'Closed',
  '已出运': 'Shipped',
  '已到港': 'Arrived',
  '已反馈': 'Feedback received',
  '已发出、未定案': 'Sent, not yet settled',
  '已取消': 'Cancelled',
  '已启用': 'Enabled',
  '已安装': 'Installed',
  '已寄出待反馈': 'Sent, awaiting feedback',
  '已导入但还没归到展会': 'Imported but not yet linked to a show',
  '已开工未完成': 'Started, not finished',
  '已成交': 'Won',
  '已收': 'Received',
  '已派送': 'Out for delivery',
  '已清': 'Settled',
  '已生效': 'In force',
  '已登记': 'Recorded',
  '已离港': 'Departed',
  '已离港未到港': 'Departed, not arrived',
  '已签 / 已确认': 'Signed / confirmed',
  '已解决': 'Resolved',
  '已订舱': 'Booked',
  '已过 ETD 仍未离港': 'Past ETD, still not departed',
  '巴黎': 'Paris',
  '市场': 'Market',
  '市场与关系': 'Market & relationships',
  '市场专家': 'Market specialist',
  '市场中心': 'Market',
  '市场热点': 'Market signals',
  '平均毛利': 'Average margin',
  '平均等待': 'Average wait',
  '库存管理与二次销售': 'Inventory & resale',
  '库存货值': 'Inventory value',
  '应付': 'Payable',
  '应付未付': 'Payable, unpaid',
  '应收': 'Receivable',
  '应收未收': 'Receivable, uncollected',
  '应收账款': 'Accounts receivable',
  '开始生产': 'Start production',
  '开户行 / Bank': 'Bank',
  '开户行地址': 'Bank address',
  '当前': 'Current',
  '当前情报': 'Current intel',
  '当前租户': 'Current tenant',
  '当前角色的权限': 'Permissions of the current role',
  '形式发票 PI': 'PI (proforma invoice)',
  '彩盒/吊牌/贴纸/说明书/展示架/条码/警告语': 'Colour box / hangtag / sticker / leaflet / display / barcode / warnings',
  '影响报价抬头、报表币种与时间显示': 'Affects quote letterhead, report currency and time display',
  '待你审批的报价': 'Quotes waiting for you',
  '待办报价': 'Open quotes',
  '待处理': 'Pending',
  '待审批': 'Awaiting approval',
  '待寄出': 'To be sent',
  '待开工': 'Not started',
  '待我审批': 'Waiting for me',
  '待接入': 'Not connected',
  '待登记名录': 'Directory pending',
  '待补 / 删除': 'To complete / delete',
  '待跟进': 'To follow up',
  '微信': 'WeChat',
  '快递': 'Courier',
  '快速响应、固定证据、界定责任、控制赔付，并反向改进供应链。': 'Respond fast, fix the evidence, settle responsibility, cap the payout, and feed the lesson back into the supply chain.',
  '总额': 'Total',
  '情报中心': 'Intel',
  '情报总数': 'Total intel',
  '情报流': 'Intel stream',
  '情报站': 'Intel desk',
  '成员': 'Members',
  '成员与角色': 'Members & roles',
  '成本': 'Cost',
  '我的审批': 'My approvals',
  '我的待办': 'My open items',
  '所有国家': 'All countries',
  '所有类型': 'All types',
  '打印在 Signatory 一行，也用于邮件落款': 'Prints on the Signatory line and is used in email sign-offs',
  '打样': 'Sampling',
  '打样/报价/生产': 'Sampling / quoting / production',
  '技能': 'Skills',
  '把 artwork 变成可印刷、可扫码、可合规的包装，不因版本/颜色/条码错导致返工。': 'Turn artwork into packaging that prints, scans and complies — so version, colour or barcode errors never cause a reprint.',
  '把十站外贸流程变成状态机：每一步有输入、输出、责任人和闸门，不跳步。': 'Turn the ten-stage trade process into a state machine: every step has an input, an output, an owner and a gate. No skipping.',
  '把客户想法变成可制造、可测试、可报价、可量产的项目，控制开模/测试/首单风险。': 'Turn a customer idea into something makeable, testable, quotable and repeatable — with tooling, testing and first-order risk under control.',
  '把展会从“摆摊”变成可量化的线索和订单项目。': 'Turn a trade show from a booth into measurable leads and order projects.',
  '把成本、数量梯度、客户类型、测试/包装/运费、汇率和毛利一次算清，避免漏项和越权报价。': 'Cost, quantity tiers, customer type, testing / packaging / freight, FX and margin in one pass — no missing line, no quote outside your authority.',
  '把订单、样品、材料、印刷、包装、测试、验货、交期在投产前对齐，减少返工和索赔。': 'Align order, sample, materials, print, packaging, testing, inspection and lead time before production starts, so rework and claims go away.',
  '把订舱、报关、提单、结汇和费用在截单/截关前对齐，避免单证不符、滞港和收款风险。': 'Align booking, customs, bill of lading, settlement and charges before the cut-off — no document mismatch, no port storage, no payment risk.',
  '投资并购': 'M&A',
  '报价': 'Quotes',
  '报价、交付、单证的风险统一进这张表；每条都能回到对象页。': 'Quote, delivery and document risks all live in this one table; every row links back to its own page.',
  '报价中': 'Quoting',
  '报价利润': 'Quote margin',
  '报价助手': 'Quote assistant',
  '报价单': 'Quotation',
  '报价号': 'Quote ref',
  '报价审核与技巧': 'Quote review & technique',
  '报价审核要点': 'Quote review checklist',
  '报价批准后的履约视图：生产进度、ETD、单证、验货、装柜。': 'Post-approval fulfilment view: production progress, ETD, documents, inspection, loading.',
  '报价收到客户反馈，等你改版': 'Quote came back with feedback, waiting for your revision',
  '报价数量 · 按状态': 'Quotes · by status',
  '报价毛利分布': 'Quote margin distribution',
  '报关单': 'Customs declaration',
  '报关单「境内发货人」用': 'Used as the shipper on the customs declaration',
  '报告': 'Report',
  '报告号': 'Report no.',
  '报表中台': 'Reports',
  '抬头齐了：报价单、PI、合同、报关单都能自动带出卖方信息与银行账户。': 'The letterhead is complete: quotes, PIs, contracts and customs declarations all pull the seller details and bank account automatically.',
  '抵扣': 'Offset',
  '拒绝': 'Reject',
  '拿这个 SKU 开一张报价单': 'Start a quote from this SKU',
  '按严重度排序': 'Sorted by severity',
  '按到账日倒序 · 只能记已发生的到账，到账日不能晚于今天': 'Newest value date first · only money already received, and the value date cannot be later than today',
  '按到账日统计，与订单创建日无关。': 'Counted by value date, independent of when the order was created.',
  '按发布时间': 'By publish time',
  '按品类、市场、客户标准确定测试项目、样品和报告，避免“以为能做、测试不过”。': 'Fix the test items, samples and reports against category, market and customer standards — so "we thought it would pass" never happens.',
  '按币种分列，不折算': 'Kept per currency, not converted',
  '按市场/客户': 'By market / customer',
  '按此抬头生成一张 PI 预览': 'Preview a PI with this letterhead',
  '按订单数据生成 CI / PL / Booking / 报关单 PDF；正式申报前人工核对。': 'Generate CI / PL / Booking / customs PDFs from the order data; check by hand before the real filing.',
  '按验货类型准备资料、签样和现场，确保报告 PASS、返工闭环、装柜不受阻。': 'Prepare documents, signed samples and the site according to the inspection type, so the report passes, rework closes and loading is not blocked.',
  '授权导入店铺商品': 'Import store products',
  '接下来': 'Up next',
  '搜公司名、品牌、城市、官网…': 'Search company, brand, city, website…',
  '搜客户 / 需求 / 下一步': 'Search customer / requirement / next step',
  '搜标题/正文…': 'Search title / body…',
  '搜索': 'Search',
  '搜船务号 / 订舱号 / 船司 / 港口': 'Search shipment no. / booking no. / carrier / port',
  '搜：供应商名称 / 英文名 / 城市': 'Search: supplier name / English name / city',
  '搜：验厂 / 测试 / 报价 / 索赔 / 展会…': 'Search: audit / testing / quote / claim / trade show…',
  '支付宝': 'Alipay',
  '收到新询盘、平台 RFQ、展会名片、客户邮件或社媒私': 'A new inquiry, a platform RFQ, a business card from a show, a customer email or a social DM',
  '收款人 / Account Name': 'Account name',
  '收款流水': 'Receipts',
  '收款账户（印在 PI 的 BANK INFORMATION 块）': 'Receiving account (printed in the BANK INFORMATION block of the PI)',
  '政策/监管': 'Policy / regulation',
  '数据源': 'Data sources',
  '数量': 'Qty',
  '文件': 'Files',
  '新增 ODM': '+ ODM',
  '新增 OEM': '+ OEM',
  '新增/修改需要 Admin 或 Manager；Sales 只读。当前为沙箱数据。': 'Create / edit needs Admin or Manager; Sales is read-only. This is sandbox data.',
  '新增产品': '+ Product',
  '新增信源': '+ Source',
  '新增测试报告': '+ Test report',
  '新增现货': '+ Stock item',
  '新增要求': '+ Requirement',
  '新增验厂': '+ Factory audit',
  '新客户背调': 'New-customer vetting',
  '新建成员': '+ Member',
  '新建报价': 'New quote',
  '新建日程': '+ Event',
  '新建笔记': '+ Note',
  '新建部门': '+ Department',
  '新建项目': '+ Project',
  '方式': 'Method',
  '方式 / 柜型': 'Method / container',
  '日期': 'Date',
  '日程': 'Calendar',
  /* 这里原来有一条 `早上好，Admin`。它是个会随时间失效的键：
     首屏标题是 `${greetingOf()}，${whoName}`，所以上午扫是「早上好，Admin」，
     下午扫就变成「下午好，Admin」—— 字典里那条立刻成为"屏幕上不存在"的幽灵键，
     verify 判据 1 随即报红，而且只在特定时段红，最难查。
     改成下面的模式表（时段 + 任意人名），一次覆盖五个时段。 */
  '时区': 'Time zone',
  '时间': 'Time',
  '显示已清订单': 'Show settled orders',
  '最后同步': 'Last sync',
  '最后采集': 'Last crawl',
  '最近一场': 'Next show',
  '最近到期': 'Expiring soon',
  '最近动态': 'Recent activity',
  '最近已处理': 'Recently handled',
  '最长逾期': 'Oldest overdue',
  '有效报价': 'Valid quotes',
  '有效期': 'Valid until',
  '有过报价的客户': 'Customers with quotes',
  '未关联': 'Not linked',
  '未关闭 · 按影响金额': 'Open · by value at risk',
  '未分配': 'Unassigned',
  '未到期': 'Not due',
  '未寄出': 'Not sent',
  '未指派': 'Unassigned',
  '未收': 'Outstanding',
  '未收余额': 'Outstanding balance',
  '未派送未取消': 'Not delivered, not cancelled',
  '未评分': 'Unrated',
  '未配置（报价邮件与通知不会发出）': 'Not configured (quote emails and notifications will not go out)',
  '本周处理': 'Handled this week',
  '本地客户数据库': 'Local customer database',
  '本地沙箱库': 'Local sandbox DB',
  '本地索引': 'Local index',
  '本月到账': 'Received this month',
  '本月回款': 'Collected this month',
  '本月寄出': 'Sent this month',
  '本月还没有登记到账': 'No receipts recorded this month',
  '本租户': 'This tenant',
  '权限': 'Permissions',
  '权限模型：角色默认权限 + 成员级覆盖；所有成员/部门查询都带 tenant_id。': 'Permission model: role defaults plus per-member overrides; every member and department query is scoped by tenant_id.',
  '来源报价': 'Source quote',
  '来源池': 'Source pool',
  '来源管理': 'Sources',
  '来源覆盖': 'Source coverage',
  '来源：外贸业务岗位操作手册（匿名化整理）。具体参数以公司现行制度和客户合同为准。': 'Source: trade-sales operations handbook (anonymised). Actual parameters follow current company policy and the customer contract.',
  '查看': 'View',
  '查看 GEO': 'Open GEO',
  '查看合规台账': 'Open compliance ledger',
  '查看商品中台': 'Open product hub',
  '查看商机': 'Open opportunities',
  '查看情报/企业库': 'Open intel / company library',
  '查看报价': 'Open quotes',
  '查看笔记/日程': 'Open notes / calendar',
  '查看组织/成员': 'Open org / members',
  '查看订单': 'Open orders',
  '查询': 'Query',
  '标准': 'Standard',
  '标记已寄出': 'Mark as sent',
  '样品': 'Samples',
  '样品 / 版次': 'Sample / version',
  '样品单管理': 'Sample records',
  '样品台账': 'Sample ledger',
  '样品是「一次寄送行为」，不是文件：谁寄的、寄到哪、快递单号、客户看完说什么。状态四档 准备中 → 已寄出 → 已反馈 → 已关闭；种类（初样/产前样/生产样/船样）与版次另算，因为「第二版袖口松一点」只有对上版号才算证据。': 'A sample is a shipment, not a file: who sent it, where to, the tracking number, and what the customer said. Four states — Preparing → Sent → Feedback received → Closed. Kind (initial / pre-production / production / shipment sample) and version are tracked separately, because "the cuff on V2 is a bit loose" is only evidence if the version matches.',
  '样品费': 'Sample fee',
  '样品费欠收': 'Sample fees outstanding',
  '档案': 'Profile',
  '档案 / 报价 / 采购单 / 结款 / 欠款 + AI 比价。这里的金额都是': 'Profile / quotes / POs / settlements / payables + AI comparison. Every amount here is',
  '模式': 'Mode',
  '欠款': 'Payables',
  '欠款 · USD': 'Payables · USD',
  '欠款明细': 'Payables detail',
  '正式报关/订舱仍需在单一窗口/货代系统提交；这里是可打印核对版。': 'The real customs filing and booking still go through the single window or the forwarder system; this is a printable check copy.',
  '每日提醒': 'Daily reminders',
  '比价': 'Compare',
  '毛利': 'Margin',
  '水单号': 'Receipt no.',
  '汇率': 'FX',
  '流程': 'Process',
  '流程专家': 'Process specialist',
  '测试报告': 'Test reports',
  '测试要求': 'Test requirements',
  '海关注册编码': 'Customs registration no.',
  '清空': 'Clear',
  '游标': 'Cursor',
  '游标拉取；checksum 相同则跳过，不写重复版本。': 'Pulled by cursor; identical checksums are skipped, so no duplicate versions are written.',
  '游标：': 'Cursor:',
  '源 / 更新': 'Source / updated',
  '源：': 'Source:',
  '潜在客户': 'Prospect',
  '点开看原因分布': 'Open for the reason breakdown',
  '版本': 'Version',
  '特殊条款、唛头、申报要素': 'Special terms, shipping marks, declaration elements',
  '状态': 'Status',
  '猫爬架': 'Cat tree',
  '现货 SKU': 'Stock SKUs',
  '现货库存': 'Stock on hand',
  '现货库存 + OEM/ODM 项目 + 店铺授权导入 + 目录册/报价单导入。每个 SKU 后面都能直接开报价。': 'Stock on hand + OEM/ODM projects + store-authorised import + catalogue / price-list import. Every SKU can open a quote directly.',
  '现金': 'Cash',
  '生产与船务': 'Production & shipping',
  '生产中': 'In production',
  '生成 PDF': 'Generate PDF',
  '生成可打印 PDF': 'Generate printable PDF',
  '用一封短、具体、可回复的邮件拿到下一步，而不是群发目录。': 'Use one short, specific, answerable email to get the next step — not a mass-mailed catalogue.',
  '用一次打样拿到可确认、可报价、可复制的样品，避免二次打样和样品与大货不一致。': 'Get a sample that can be approved, quoted and reproduced in one round — no second round, no sample-to-bulk mismatch.',
  '用公开信息验证客户是否真实、规模是否匹配、决策链是否清楚，并给出风险等级。': 'Verify with public information that the customer is real, the size fits and the decision chain is clear — then assign a risk level.',
  '用确定性公式算清成本、换汇、毛利和报价，不靠感觉。': 'Cost, FX, margin and price from a deterministic formula — not from a feeling.',
  '用箱规/CBM/重量算柜型、装柜方案和 VGM，避免超重/亏柜/货损。': 'Container type, loading plan and VGM from carton specs / CBM / weight — no overweight, no wasted space, no damage.',
  '用统一维度看店、看价、看产品、看包装、看品牌、看供应链，输出可执行的产品/客户机会。': 'Look at stores, prices, products, packaging, brands and supply chains through one lens, and output actionable product or customer opportunities.',
  '用议程、样品、价格、角色分工和会议纪要，把一次会面变成明确项目。': 'Agenda, sample, price, role split and minutes turn one meeting into a concrete project.',
  '电话': 'Phone',
  '登记人': 'Recorded by',
  '登记回款': 'Record receipt',
  '登记这笔回款': 'Record this receipt',
  '目录册 + 报价单': 'Catalogue + price list',
  '目录册 / 报价单': 'Catalogue / price list',
  '目标价': 'Target price',
  '省 / 州': 'State / province',
  /* 技能卡片的装饰性首字，取英文词首字母：看板管家 Board keeper / 订单周报 Order /
     报价助手 Quote / 交付风险 Delivery。它不是界面文案，是整个节点就一个字时才会命中。 */
  '看': 'B',
  '看报价': 'Open quotes',
  '看板管家': 'Board steward',
  '看这条报价走到哪一步了': 'See how far this quote has got',
  '确认': 'Confirm',
  '确认 MOQ 与包装方式': 'Confirm MOQ and packaging',
  '离线能力': 'Offline capability',
  '租户隔离：PetInOS Demo · 成员、部门、角色和细粒度权限。': 'Tenant isolation: PetInOS Demo · members, departments, roles and fine-grained permissions.',
  '窗口内': 'In window',
  '窗口内报价': 'Quotes in window',
  '窗口内真实到账': 'Real receipts in window',
  '窗口报价': 'Quotes in window',
  '端 & 云 已同步': 'Desktop & cloud in sync',
  '笔数': 'Count',
  '笔记': 'Notes',
  '等客户对样品颜色的书面反馈': 'Wait for written feedback on sample colour',
  '等待 / 申请': 'Waiting / applied',
  '签字人': 'Signatory',
  '简体中文': '简体中文',
  '管理供应商/采购': 'Manage suppliers / purchasing',
  '管理员': 'Admin',
  '管理员 · PetInOS Demo': 'Admin · PetInOS Demo',
  '管理员/经理/销售/财务': 'Admin / Manager / Sales / Finance',
  '管理层': 'Management',
  '管理组织/账户/权限': 'Manage org / accounts / permissions',
  '箱数 / 体积': 'Cartons / volume',
  '类型': 'Type',
  '系统设置': 'System settings',
  '累计': 'Cumulative',
  '累计已收': 'Cumulative received',
  '纳税人识别号': 'Tax ID',
  '纽约': 'New York',
  '线索中心': 'Leads',
  '组织与权限': 'Org & permissions',
  '组织架构': 'Org structure',
  '组织树': 'Org tree',
  '经理': 'Manager',
  '经营报表': 'Business reports',
  '结款': 'Settlement',
  '编号': 'No.',
  '编辑': 'Edit',
  '编辑合规/报告/审核': 'Edit compliance / reports / audits',
  '编辑商品/导入目录': 'Edit products / import catalogue',
  '编辑笔记/日程': 'Edit notes / calendar',
  '编辑订单': 'Edit orders',
  '背景分': 'Profile score',
  '航线': 'Route',
  '船务': 'Shipments',
  '船务单': 'Shipment',
  '船务号': 'Shipment no.',
  '船务异常（甩柜/查验/延误）': 'Shipping exceptions (rolled / inspected / delayed)',
  '草稿': 'Draft',
  '草稿 / 待审批': 'Draft / awaiting approval',
  '草稿 / 改版 / 待审': 'Draft / revised / in review',
  '莫斯科': 'Moscow',
  '行数': 'Rows',
  '装柜专家': 'Loading specialist',
  '要求': 'Requirement',
  '角色': 'Role',
  '解决': 'Resolve',
  '计划': 'Plan',
  '订单': 'Orders',
  '订单与履约': 'Orders & fulfilment',
  '订单中心': 'Orders',
  '订单交付 · 按阶段': 'Order delivery · by stage',
  '订单出货、订舱、报关、提单、寄单/电放': 'Shipping, booking, customs, bill of lading, document release / telex release',
  '订单取消、超期未出运、退运、短装余数、备库': 'Cancellation, overdue shipment, returns, short-shipment balance, safety stock',
  '订单号': 'Order no.',
  '订单生产完成/出货前，或客户/第三方验货': 'Before production finishes or ships, or a customer / third-party inspection',
  '订单确认、出货、订舱、报关、结汇、客户要单据': 'Order confirmation, shipping, booking, customs, settlement, documents requested',
  '订单确认后、投产前，或新款/翻单/材料变更': 'After confirmation and before production, or on a new style / repeat / material change',
  '订单进度周报': 'Weekly order progress',
  '订舱 → 装柜 → 离港 → 到港 → 清关 → 派送。装柜容量按柜型标称值算，超过就当场告诉你需要几个柜；状态推进要有真实单据和日期。': 'Booking → loading → departure → arrival → customs clearance → delivery. Capacity uses the nominal container rating, and if you exceed it the app tells you how many containers you need; every status change must carry a real document and date.',
  '认证': 'Certification',
  '记回款': 'Record receipt',
  '设置': 'Settings',
  '试试 leash / harness / Germany': 'Try leash / harness / Germany',
  '询盘分级与首响': 'Inquiry triage & first response',
  '该成本来自 justforpetstore 零售价导入，不是采购成本': 'This cost came from a justforpetstore retail-price import, not from purchasing',
  '详情': 'Details',
  '详细地址': 'Address',
  '语言': 'Language',
  '谈判': 'Negotiation',
  '谈判专家': 'Negotiation specialist',
  '财务': 'Finance',
  '财务确认到账': 'Finance confirms receipt',
  '账号 / Account No.': 'Account no.',
  '账龄 · USD': 'Aging · USD',
  '质量': 'Quality',
  '贸易术语': 'Incoterm',
  '赢单率': 'Win rate',
  '超过账期的订单': 'Orders past terms',
  '输入关键词，验证搜索走索引而不是源库。': 'Type a keyword to verify that search hits the index rather than the source database.',
  '运行': 'Run',
  '运行报价技能': 'Run quote skill',
  '运费合计': 'Freight total',
  '近一年': 'Last 12 months',
  '还没发出去': 'Not sent yet',
  '还没有快递单号': 'No tracking number yet',
  '还没有邀请过成员。': 'No members invited yet.',
  '进度': 'Progress',
  '进行中': 'In progress',
  '进行中合计': 'In-progress total',
  '进行中报价': 'Quotes in progress',
  '进行中，按币种': 'In progress, by currency',
  '追加写的事件日志；报价、审批、技能运行都能追溯。': 'Append-only event log; quotes, approvals and skill runs are all traceable.',
  '追踪品牌/域名/关键词在 AI 回答中的提及、引用和推荐；用户配置自己的模型 API。': 'Track brand, domain and keyword mentions, citations and recommendations in AI answers; each user configures their own model API.',
  '退出': 'Sign out',
  '选择上方类型，填写后生成': 'Pick a type above, fill it in, then generate',
  '选择报价': 'Select a quote',
  '选择有未收余额的订单': 'Select an order with an outstanding balance',
  '通过': 'Approve',
  '逾期': 'Overdue',
  '逾期订单': 'Overdue orders',
  '避免因礼仪、时间、话题、礼物造成不必要的失礼。': 'Avoid needless offence over etiquette, timing, topics or gifts.',
  '邀请成员': 'Invite member',
  '邀请（开通账号）': 'Invite (create account)',
  '邮件发送': 'Email delivery',
  '邮件开发信': 'Cold email',
  '邮件设置': 'Email settings',
  '邮箱': 'Email',
  '邮编': 'Postcode',
  '部门': 'Department',
  '部门/职位': 'Department / title',
  '配置/运行 GEO': 'Configure / run GEO',
  '采购/产品': 'Purchasing / product',
  '采购单': 'Purchase order',
  '采购单 PO': 'PO (purchase order)',
  '采购额': 'Purchasing spend',
  '采购额与欠款按各供应商全部采购单合计；逐单到期日与账龄见「欠款」分区。币种不在这一列合并显示——不同币种的采购额相加没有意义。': 'Spend and payables total every PO for each supplier; per-PO due dates and aging live under Payables. Currencies are never merged in this column — adding CNY to USD means nothing.',
  '采集/同步情报': 'Collect / sync intel',
  '采集活跃源': 'Active sources',
  '重置密码': 'Reset password',
  '金额': 'Amount',
  '金额 / 毛利': 'Amount / margin',
  '金额 × 阶段概率': 'Amount × stage probability',
  '金额合计': 'Total amount',
  '钱已到账，可以开工': 'Money received — production can start',
  '销售': 'Sales',
  '销售总监': 'Sales director',
  '销售经理': 'Sales manager',
  '销售部': 'Sales',
  '阶段': 'Stage',
  '零售价': 'Retail price',
  '零售商': 'Retailer',
  '需当天处理': 'Handle today',
  '页脚补充条款': 'Footer terms',
  '项目': 'Project',
  '须与合同主体一致': 'Must match the contracting entity',
  '预览': 'Preview',
  '风险': 'Risks',
  '风险与财务': 'Risk & finance',
  '风险清单': 'Risk register',
  '风险雷达': 'Risk radar',
  '首次接触/来访/拜访/展会/谈判前': 'Before first contact, a visit, a call, a show or a negotiation',
  '验厂': 'Factory audit',
  '验厂准备': 'Audit preparation',
  '验厂报告': 'Audit report',
  '验证本地索引': 'Verify local index',
  '验货与验货安排': 'Inspection & scheduling',
  '高风险': 'High risk',
  '默认币种': 'Default currency',
  '（只读副本） · 目标：': '(read-only copy) · Target:',
  '；同步运行写': '; sync runs write'
});

Object.assign(window.PETINOS_I18N_EN, {
  /* ── 批次 2：各页面正文 / 空态 / 长句 ─────────────────────────────── */
  '在接单/出运/放单前判断限额、账期和异常，避免“知险后出运”导致拒赔。': 'Check limits, credit terms and exceptions before accepting, shipping or releasing documents, so a known risk never turns into a rejected claim.',
  '审计。': 'audit.',
  '客户、报价、订单、验厂、会议记录；本地优先，支持 Markdown 纯文本。': 'Customers, quotes, orders, audits, meeting notes; local-first, plain-text Markdown.',
  '客户复购': 'Repeat purchase',
  '客户投诉质量/数量/包装/交期/单据，或提出补货/退': 'The customer complains about quality / quantity / packaging / lead time / documents, or asks for replenishment or a return',
  '客户提出定制/改款/新品类，或展会/走访发现新品机会': 'The customer asks for customisation, a redesign or a new category, or a show or visit turns up a new product opportunity',
  '客户来访、视频会议、展会客户约见': 'Customer visits, video calls, meeting a customer at a show',
  '客户来访与视频会议': 'Customer visits & video calls',
  '客户要样、展会选样、设计稿打样、大货样确认': 'Sample request, sample selection at a show, sampling from artwork, bulk-sample approval',
  '客户询价/下单前确认测试要求，或新品/新材料/新市场': 'Confirm test requirements before a quote or an order, or on a new product / material / market',
  '客户询价、改价、数量变化、运费/汇率变化、审批': 'Inquiry, price change, quantity change, freight or FX change, approval',
  '客户询价、项目报价、翻单/改价、报价审批': 'Inquiry, project quote, repeat order or re-price, quote approval',
  '客需项目开发': 'Customer-driven development',
  '尽早识别库存、明确责任、分级定价、推动二次销售，减少资金占用。': 'Spot dead stock early, fix responsibility, price by tier and push resale, so less cash sits in inventory.',
  '左边只记真实到账，右边只列还没收到的。金额按币种分列不折算 —— 一笔 USD 与一笔 EUR 相加出来的是假数。': 'The left side records money actually received; the right side lists what has not come in. Amounts stay per currency and are never converted — adding a USD amount to a EUR amount produces a number that is not real.',
  /* 这条原文里是**字面的反斜杠 n**（服务端数据里多转义了一层），
     屏幕上真的会显示 `\n\n` 两个字符 —— 已记为一处待修的显示缺陷。
     字典必须按屏幕上那一字不差的写法收，否则精确匹配不到。 */
  '换汇率红线、测试费、DDP 关税必须单列。\\n\\n报价前先跑「报价利润」skill。': 'The FX floor, testing fees and DDP duty must be separate lines. Run the Quote margin skill before quoting.',
  '新供应商导入、客户验厂、BSCI/Sedex/质量/': 'New supplier onboarding, customer factory audits, BSCI / Sedex / quality /',
  '新客户/新订单/异常，需要判断现在在哪一步、下一步是': 'A new customer, a new order or an exception — you need to know which step you are on and what comes next',
  '新客户冷开发、展会/网站线索、报价/样品后未回复、老': 'Cold outreach to a new customer, a show or website lead, silence after a quote or a sample, an existing',
  '新客户授信、账期申请、逾期、放单/放货、买方抬头变更': 'Credit line for a new customer, payment-term request, overdue, document or cargo release, change of buyer entity',
  '新客户进入报价/寄样/授信前，或老客户变更抬头/付款': 'Before a new customer gets a quote, a sample or credit, or an existing one changes entity or payment terms',
  '时区目前只影响界面上的日期显示；「今天」的截止判定仍按服务器时间，改成业务时区需要把所有窗口计算统一改写（已记在待办）。': 'The time zone currently affects date display only. The "today" cut-off still follows server time; moving to a business time zone means rewriting every window calculation (already on the list).',
  '最近一次导入：': 'Last import:',
  '没做：订单 OTD（缺客户承诺交期字段，etd 是预计不是承诺）、产能利用率（缺排产数据）、RFQ 响应时长（缺询盘时间戳）、超收自动抵扣（当前只提示不冲账）。这些都需要先补字段，不在这里用近似值代替。': 'Not built: order OTD (no field for a promised delivery date — ETD is an estimate, not a promise), capacity utilisation (no production schedule data), RFQ response time (no inquiry timestamp), automatic offset of over-payment (currently flagged, not netted). Each needs a new field first; this page does not substitute an approximation.',
  '海外走访、逛店、竞品/品类分析、客户市场规划': 'Overseas visits, store walks, competitor and category analysis, customer market planning',
  '点"刷新运行记录"查看': 'Click "Refresh run log" to see',
  '确定性计价 + 版本 + 审批。当前是 mock 核心，所有写操作走模拟 PetIn API。': 'Deterministic pricing + versions + approvals. The core is still mocked; every write goes through a simulated PetIn API.',
  '老客户追加，价格敏感度低': 'Existing customer adding volume, low price sensitivity',
  '零售商 + 已有两次报价历史，复购概率高': 'Retailer with two previous quotes, high repeat probability'
});

/* ══════════════════════════════════════════════════════════════════════
 * 模式表：带数字/金额/日期的句子，以及被插值切断的碎片。
 *
 * 为什么这些不能进字典：字典是精确匹配，`4 张未清订单` 换成 `7 张未清订单`
 * 就匹配不到了。模式表用捕获组把数字原样带回，一条规则覆盖一整类。
 *
 * 顺序有讲究：先具体后宽泛。`(\d+) 天后到期` 必须排在 `(\d+) 天` 前面，
 * 否则只会替换掉前半截，留下「expires in 4 days到期」。
 * ══════════════════════════════════════════════════════════════════════ */
window.PETINOS_I18N_PAT = [
  /* —— 具体单位，必须排在通用规则之前 —— */
  [/^(\d+)% 定金$/, '$1% deposit'],
  [/^(\d+)% 发货前款$/, '$1% before shipment'],
  [/^(\d[\d,]*) 天后到期$/, 'expires in $1 days'],
  [/^(\d[\d,]*) 天后$/, 'in $1 days'],
  [/^(\d[\d,]*) 天以上共 (\d+) 条 · (\d+) 天以上 (\d+) 条$/, '$1+ days: $2 · $3+ days: $4'],
  [/^(\d[\d,]*) 天以上$/, '$1+ days'],
  [/^(\d[\d,]*) 天没动$/, 'idle $1 days'],
  [/^(\d[\d,]*) 天后到期$/, 'expires in $1 days'],
  [/^(\d[\d,]*) 天$/, '$1 days'],
  [/^ETD (\d+) 天内仍未订舱$/, 'Not booked within $1 days of ETD'],
  [/^(\d+) 小时后开始$/, 'starts in $1 hours'],
  [/^(\d+) 年 (\d+) 月$/, function (m, y, mo) { return _MO[+mo - 1] + ' ' + y; }],
  [/^(\d[\d,]*) 单位外币折合 CNY（本位币）· 汇率日 ([\d-]+) · 来源 frankfurter$/, '$1 unit of foreign currency in CNY (base) · rate date $2 · source frankfurter'],
  [/^(\d[\d,]*) 单位外币折合 CNY（本位币）· 汇率日 — · 来源 —$/, '$1 unit of foreign currency in CNY (base) · rate date — · source —'],
  [/^(\d+(?:\.\d+)? [A-Z]{3}) = ([\d.]+) CNY · 汇率日 ([\d-]+) · 来源 frankfurter$/, '$1 = $2 CNY · rate date $3 · source frankfurter'],
  [/^(\d+) 或 (\d+) 位，如 (.+)$/, '$1 or $2 digits, e.g. $3'],
  [/^(\d+) 次运行 · (\d+) 个 Provider$/, '$1 runs · $2 providers'],
  [/^(\d+) 个已过期 · (\d+) 个 (\d+) 天内到期$/, '$1 expired · $2 expiring in $3 days'],
  [/^(\d+) 人 · (\d+) 项权限$/, '$1 people · $2 permissions'],
  [/^(\d[\d,]*) 箱 · ([\d.]+) m³$/, '$1 cartons · $2 m³'],
  [/^(\d[\d,]*) 条 · \$([\d,]+) \+ €([\d,]+)$/, '$1 lines · $$$2 + €$3'],
  [/^(\d[\d,]*) 条 · \$([\d,]+)$/, '$1 lines · $$$2'],
  [/^(\d[\d,]*) 条 · 按 ETD 排序$/, '$1 · sorted by ETD'],
  [/^(\d[\d,]*) 条 · 按创建时间倒序$/, '$1 · newest first'],
  [/^(\d[\d,]*) 条 · 按等待时间$/, '$1 · by wait time'],
  [/^(\d[\d,]*) 条 · (\d+) 天内\/已过期$/, '$1 · due within $2 days / expired'],
  [/^(\d[\d,]*) 条 · 档案与客户共用一张表，用 kind 区分$/, '$1 · profiles and customers share one table, split by kind'],
  [/^(\d[\d,]*) 条超 (\d+) 天$/, '$1 over $2 days'],
  [/^(\d[\d,]*) 条有分 · (\d+) 条无资料$/, '$1 scored · $2 without data'],
  [/^(\d[\d,]*) 条红线$/, '$1 red lines'],
  [/^(\d[\d,]*) 条在手$/, '$1 open'],
  [/^(\d[\d,]*) 条$/, '$1 lines'],
  [/^(\d[\d,]*) 份 · 按创建时间倒序$/, '$1 · newest first'],
  [/^(\d[\d,]*) 份$/, '$1 files'],
  [/^(\d[\d,]*) 张未清订单$/, '$1 unsettled orders'],
  [/^(\d[\d,]*) 张未清$/, '$1 unsettled'],
  [/^(\d[\d,]*) 张待接受$/, '$1 awaiting acceptance'],
  [/^(\d[\d,]*) 张订单$/, '$1 orders'],
  [/^(\d[\d,]*) 张 ·$/, '$1 ·'],
  [/^(\d[\d,]*) 张$/, '$1'],
  [/^(\d[\d,]*) 件在库$/, '$1 units in stock'],
  [/^(\d[\d,]*) 个产品$/, '$1 products'],
  [/^(\d[\d,]*) 个错误源$/, '$1 failed sources'],
  [/^(\d[\d,]*) 个活跃会话$/, '$1 active sessions'],
  [/^(\d[\d,]*) 个活跃账号$/, '$1 active accounts'],
  [/^(\d[\d,]*) 个 · OEM=客户品牌我方生产 \/ ODM=我方设计客户贴牌$/, "$1 · OEM = made under the customer's brand / ODM = our design, their label"],
  [/^(\d[\d,]*) 人$/, '$1 people'],
  [/^(\d[\d,]*) 步$/, '$1 steps'],
  [/^(\d[\d,]*) 笔流水$/, '$1 receipts'],
  [/^(\d+) 宠物用品报价单（示例）$/, '$1 pet supplies quotation (sample)'],
  [/^(\d[\d,]*) 家 · 来自客户资源导入与我手工维护的客户档案。本地客户库 云端线索是另一套（公开企业库），在左边单独一页。$/, '$1 companies · from customer imports and the profiles I keep by hand. 本地客户库 cloud leads are a separate public company library, on their own page at the left.'],
  [/^v([\d.]+) 只实现报价技能；其他技能是占位，不能运行。启停\/运行\/输出都记录在 agent_runs。$/, 'v$1 implements the quote skill only; the rest are placeholders and cannot run. Enable / run / output are all recorded in agent_runs.'],

  /* —— 行内记录摘要：前缀是单号或公司名，只翻后半句 —— */
  [/^(.+) · (\d[\d,]*) 天没动作$/, '$1 · idle $2 days'],
  [/^(.+) · 未收 \$([\d,]+)$/, '$1 · outstanding $$$2'],
  [/^(.+) · 已离港 · ETD ([\d-]+)$/, '$1 · departed · ETD $2'],
  [/^(.+) · 已订舱 · ETD ([\d-]+)$/, '$1 · booked · ETD $2'],

  /* —— 汇率缺失：币种对是变量 —— */
  [/^([A-Z]{3})->CNY 还没有汇率，刷新汇率或手工锁汇后才能开这个币种的单$/, 'No FX rate for $1->CNY yet — refresh rates or lock a rate before opening a document in this currency'],

  /* —— 被插值切断的碎片：数字在另一个节点里 —— */
  [/^家公司$/, ' companies'],
  [/^家还没有负责人。导入的名录默认「未指派」—— 由业务认领或点进客户详情转给对应的人，不要让它一直挂着。$/, ' companies have no owner. Imported names default to Unassigned — let sales claim them, or open the customer and reassign; do not leave them hanging.'],
  [/^：按$/, ': by'],
  [/^：源账号只有 SELECT；写索引只能用$/, ': the source account has SELECT only; the index can be written only by'],
  [/^：首次\/修复；按 gpi_id upsert，源中不存在的标记$/, ': first run / repair; upsert by gpi_id and mark rows missing from the source'],
  [/^，不物理删。$/, ', never physically deleted.'],
  [/^（从供应商买），与订单页的应收不是一回事，两边的数不能相加。$/, '(bought from suppliers) — not the same as receivables on the orders page, and the two must not be added.'],
  [/^· 全量会软删除源中不存在的公司，增量不删除。$/, '· A full sync soft-deletes companies missing from the source; an incremental sync does not.'],
  [/^· 已提交 · 该批次进库$/, '· Submitted · this batch is in the database'],

  /* ══════════════════════════════════════════════════════════════════════
   * 批次三：日期 / 星期 / KPI 副标题 / 带数字的长说明。
   *
   * 这一批开始用**函数**做替换：日期和星期要查表，字符串模板做不到。
   * 顺序仍然是"先具体后宽泛"，并且下面三条通用规则
   * （标签+数量+量词 → 标签+数量 → 数量+量词）必须排在所有具体规则之后，
   * 否则会把 `报告 2 篇` 之类先吃掉，出来一句 "Report 2 reports"。
   * ══════════════════════════════════════════════════════════════════════ */

  /* —— 日期：带日期前缀的整句，剥掉前缀再整句查字典 —— */
  [/^(\d{4})年(\d{1,2})月(\d{1,2})日 周([一二三四五六日]) · ([\s\S]+)$/, function (m, y, mo, d, w, rest) {
    var e = EN[rest];
    if (!e) return m;
    return _WD[w] + ', ' + _MO[+mo - 1] + ' ' + (+d) + ', ' + y + ' · ' + e;
  }],
  [/^(\d{4})年(\d{1,2})月(\d{1,2})日 周([一二三四五六日])$/, function (m, y, mo, d, w) {
    return _WD[w] + ', ' + _MO[+mo - 1] + ' ' + (+d) + ', ' + y;
  }],
  [/^(\d{4})年(\d{1,2})月(\d{1,2})日$/, function (m, y, mo, d) {
    return _MO[+mo - 1] + ' ' + (+d) + ', ' + y;
  }],
  [/^(\d{4})-(\d{2}) · (\d[\d,]*) 笔$/, '$1-$2 · $3 payments'],

  /* —— 到期 / 逾期 / 等待：都带天数 —— */
  [/^已过期 (\d[\d,]*) 天：(.+)$/, 'expired $1 days ago: $2'],
  [/^已过期 (\d[\d,]*) 天$/, 'expired $1 days ago'],
  [/^已过期 (\d[\d,]*) · 覆盖 (\d[\d,]*) 家$/, '$1 expired · $2 companies'],
  [/^已过 ETD (\d+) 天仍未离港$/, '$1 days past ETD, still not departed'],
  [/^已等 (\d+) 天，超过 24 小时审批 SLA$/, 'waiting $1 days — past the 24h approval SLA'],
  [/^到港 (\d+) 天仍未清关$/, '$1 days since arrival, still not cleared'],
  [/^停滞 ≥(\d+) 天 (\d+) 条 · 平均 ([\d.]+) 天 · 最长 (\d+) 天$/, 'stalled ≥$1 days: $2 · avg $3 days · longest $4 days'],
  [/^停滞 ≥(\d+) 天$/, 'stalled ≥$1 days'],

  /* —— 成交 / 金额 —— */
  [/^(\d+) 赢 \/ (\d+) 丢$/, '$1 won / $2 lost'],
  [/^已成交 (\d+) · 丢单 (\d+) · 赢单率 ([\d.]+)%$/, '$1 won · $2 lost · $3% win rate'],
  [/^加权 ([\$€¥£][\d,]+(?:\.\d+)?) · (\d+)%$/, 'weighted $1 · $2%'],
  [/^加权 ([\$€¥£][\d,]+(?:\.\d+)?)$/, 'weighted $1'],
  [/^已收 ([\$€¥£][\d,]+(?:\.\d+)?)$/, 'collected $1'],
  [/^已付 ([\$€¥£][\d,]+(?:\.\d+)?)$/, 'paid $1'],
  [/^丢单池 (\d+) 条$/, '$1 lost'],
  [/^到账 (\d[\d,]*)，尚未开始生产$/, 'received $1, production not started'],
  [/^报价状态停在 ([\w-]+) 已 (\d+) 天$/, 'quote stuck in $1 for $2 days'],
  [/^目标 (\d+)% · 底线 (\d+)%$/, 'target $1% · floor $2%'],
  [/^批准率 ([\d.]+)% · 均毛利 ([\d.]+)%$/, '$1% approval · $2% avg margin'],
  [/^毛利 <(\d+)%$/, 'margin <$1%'],

  /* —— 供应商 / 订单 / 样品 的 KPI 副标题 —— */
  [/^其中高 (\d+) 条$/, '$1 high severity'],
  [/^其中客户兼供应商 (\d+)$/, '$1 also a supplier'],
  [/^单源 (\d+) 个（有断供风险）$/, '$1 single-source (supply risk)'],
  [/^默认账期 (\d+) 天$/, 'default terms $1 days'],
  [/^待开工 (\d+) · 已出运 (\d+)$/, '$1 to start · $2 shipped'],
  [/^寄出后 (\d+) 天内问一句$/, 'follow up within $1 days'],
  [/^第 (\d+)\/(\d+) 步$/, 'step $1/$2'],

  /* —— 提醒 / 同步 / 计数 —— */
  [/^建议 (\d+\/\d+\/\d+) 天三级提醒$/, 'suggest 3-stage reminders at $1 days'],
  [/^每日 (\d{2}:\d{2}) 检查；Mac 通知$/, 'checked daily at $1; Mac notification'],
  [/^(\d[\d,]*) 软删除$/, '$1 soft-deleted'],
  [/^最近 (\d+) 次$/, 'last $1 runs'],
  [/^最近 (\d+)h$/, 'last $1h'],
  [/^近 (\d+) 天$/, 'last $1 days'],

  /* —— 邮箱 / 联系人 拼句 —— */
  [/^([无有])邮箱 · (\d[\d,]*) 联系人 · (\d[\d,]*) 商机$/, function (m, has, n1, n2) {
    return (has === '\u65e0' ? 'No email' : 'Has email') + ' · ' + n1 + ' contacts · ' + n2 + ' opportunities';
  }],

  /* 「报告 N 篇」必须单独写：报告 本身在字典里，
     通用规则会拼出 "Report 2 reports"，重复了一遍。 */
  [/^报告 (\d[\d,]*) 篇$/, function (m, n) { return n === '1' ? '1 report' : n + ' reports'; }],

  /* —— 带数字的长说明（数字来自统计，不能写进字典）—— */
  [/^追踪 ([\d,]+) 个来源：公司新闻、投资并购、市场热点、产品与政策。$/, 'Tracking $1 sources: company news, M&A, market moves, products and policy.'],
  [/^市场中心的展会板块。其中 ([\d,]+) 场从 本地客户库 同步（日期、场馆、参展商数、实地报告）；自己导进来的名录会挂成参展商，同一批客户同时进「本地客户数据库」—— 不重复录两遍。$/, "Trade shows section of the market centre. $1 of them sync from 本地客户库 (dates, venue, exhibitor count, on-site reports); lists you import attach as exhibitors, and the same customers also land in your local customer database — no double entry."],
  [/^已注册 ([\d,]+) 个来源：Tier1 权威源 ([\d,]+) 个，Tier2 企业\/目录源 ([\d,]+) 个。当前启用 ([\d,]+) 个。企业站点与只填了首页地址的源默认关闭 —— 首页采不到新闻，改成 RSS\/栏目页地址后再启用。$/, '$1 sources registered: $2 Tier1 authoritative, $3 Tier2 company/directory. $4 enabled. Company sites and sources that only have a homepage are off by default — a homepage yields no news; switch to an RSS or section URL and enable it.'],
  [/^本地客户库 展会最后同步于 (.+)。本地客户库 上改了日期或新增展会，点「从 本地客户库 同步」即可；参展商名单仍在 本地客户库 展会页（本系统只存数量，不复制名单）。$/, 'Last synced from 本地客户库 at $1. Changed a date or added a show there? Hit "Sync from 本地客户库"; exhibitor lists stay on the 本地客户库 show page (we store counts only, not the list).'],

  /* —— 报表 / 回款 / 生产 的 KPI 副标题 —— */
  [/^最近同步 (.+)$/, 'last synced $1'],
  [/^只列最近 (\d+) 条，共 (\d+) 条$/, 'showing the latest $1 of $2'],
  [/^(\d+) \/ (\d+) 项$/, '$1 / $2 permissions'],
  [/^窗口内 (\d+) 张$/, '$1 in window'],
  [/^账期 (\d+) 天$/, 'terms $1 days'],
  [/^逾期 (\d+)[–-](\d+) 天$/, 'overdue $1–$2 days'],
  [/^(\d+)[–-](\d+) 天$/, '$1–$2 days'],
  [/^复购率 ([\d.]+)% · 窗口内事件 (\d+) 条$/, 'repeat rate $1% · $2 events in window'],
  [/^平均版本 ([\d.]+) · 审批 (\d+) 次 · 待批 (\d+) · 平均 ([\d.]+) 小时出结果$/, function (m, v, a, p, h) {
    return 'avg version ' + v + ' · ' + _pl(a, 'approval') + ' · ' + p + ' pending · ' + h + 'h to a result';
  }],
  [/^船务准点率 (\d+)%（ATD ≤ ETD，(\d+) 条可比）· 在途 (\d+) · 异常 (\d+)$/, function (m, pct, cmp, tr, ex) {
    return pct + '% on-time shipping (ATD ≤ ETD, ' + cmp + ' comparable) · ' + tr + ' in transit · ' + _pl(ex, 'exception');
  }],
  [/^平均航程 ([\d.]+) 天 · 进行中运费 ([\$€¥£][\d,]+(?:\.\d+)?)$/, 'avg transit $1 days · $2 freight in progress'],
  [/^在生产 (\d+) 张（平均进度 (\d+)%）· 进行中合计 (\d+) 张$/, '$1 in production (avg progress $2%) · $3 in progress total'],
  [/^生产单 (\d+) 张 · 运单 (\d+) 条$/, '$1 production orders · $2 shipments'],
  [/^按成本价折 CNY · (\d+) 个只有零售价未计$/, 'at cost, converted to CNY · $1 have a retail price only and are excluded'],
  [/^毛利 ([\d.]+)% 低于底线 (\d+)%，需经理 \+ 财务审批$/, 'margin $1% is below the $2% floor — needs manager + finance approval'],
  [/^目标 (\d+)% · 底线 (\d+)%。低于底线的单子要有人签字才发。$/, 'target $1% · floor $2%. Any order below the floor must be signed off before it goes out.'],
  [/^柱长为欠款金额；到期日＝订单日 \+ (\d+) 天账期。$/, 'Bar length is the amount owed; due date = order date + $1-day terms.'],
  [/^质量分优先取客户资源库的背景分，没有则取 本地客户库 信任分；两者都没有时记「未评分」，不按 0 分算。零售商 (\d+) 条（(\d+)%），来自资源库 (\d+) 条。$/, 'The quality score uses the background score from your customer library, falling back to the 本地客户库 trust score; when neither exists it is recorded as unscored, not as zero. Retailers: $1 ($2%), of which $3 come from the library.'],

  /* —— 设置页账号行、顶部环境标签 —— */
  [/^(\S+@\S+?) · 登录 (.+?) · 到期 ([\d-]+)$/, '$1 · signed in $2 · expires $3'],
  [/^环境 (.+?)｜库 (.+?)｜版本 (v[\d.]+)\s*标签由服务端按真实连接推断，不是写死的文案。$/, 'env $1 | db $2 | version $3 — inferred server-side from the real connection, not hard-coded.'],
  [/^(\d+(?:\.\d+)?) ([^\s=]+) = ([\d.]+) 人民币 · 汇率日 ([\d-]+) · 来源 frankfurter$/, function (m, n, cur, rate, day) {
    var c = _CUR[cur] || cur;
    return n + ' ' + c + ' = ' + rate + ' CNY · rate date ' + day + ' · source frankfurter';
  }],

  /* —— 技能页说明（数字是固定的动作条数，仍按模式写，免得以后改了数量就失效）—— */
  [/^把 (\d+) 个真实外贸动作做成可执行 skill：询盘、背调、样品、报价、测试认证、验厂、订单、单证、风控、索赔、谈判。$/, 'Turning $1 real export-trade actions into runnable skills: inquiry, background check, samples, quoting, testing & certification, factory audit, orders, documents, risk control, claims, negotiation.'],
  [/^在 (\d+) 小时内判断询盘质量、补齐关键信息、给出专业首响，并决定下一步（背调\/报价\/寄样\/放弃）。$/, 'Judge inquiry quality within $1 hours, fill the missing facts, send a professional first reply, and pick the next step (background check / quote / sample / drop).'],
  [/^年度展会计划、展前 (\d+) 个月、展中、展后$/, 'Annual show plan, $1 months before, during the show, after the show'],
  [/^技能只读报价 \+ 规则计算，不调用云端模型；输出会写入 agent_runs，低于 (\d+)% 自动建高风险。$/, 'The skill only reads quotes and runs rule-based maths; it never calls a cloud model. Output is written to agent_runs, and anything below $1% raises a high-risk flag automatically.'],

  /* —— 审计日志行：`单号 · 角色 · {…json…}` ——
     JSON 原样保留（审计要能还原现场），只把 JSON **值**里的中文换成英文 ——
     那是人填的备注，不是程序生成的字段。结构不能动，所以不做整体翻译。 */
  [/^([A-Z]{1,3}-[\w-]+ · \w+ · )([\s\S]*)$/, function (m, head, body) {
    if (!/[\u4e00-\u9fff]/.test(body)) return m;
    return head + body
      .replace(/"反光尼龙胸背"/g, '"Reflective nylon harness"')
      .replace(/"需要 3% 折扣"/g, '"asked for a 3% discount"');
  }],

  /* ══ 通用规则，必须排在最后 ══════════════════════════════════════════
   * 这三条把「标签 + 数量」这一类一网打尽（计划 1 / 已订舱 1 / 商机 2）。
   * 安全性靠"标签必须在字典里"这一条保证：字典里没有的词一律原样返回，
   * 不会凭空拼出一个英文词。
   * ═══════════════════════════════════════════════════════════════════ */

  /* 标签 + 数量 + 量词：配比移出 7 条 */
  [/^([\u4e00-\u9fff][\u4e00-\u9fff\/]*)\s+(\d[\d,]*)\s*(项|篇|条|笔|家|个|人|步|次)$/, function (m, label, n, u) {
    var e = EN[label];
    return e ? e + ' ' + n + ' ' + _UNIT[u] : m;
  }],
  /* 标签 + 数量：商机 2 / 已清关 0 */
  [/^([\u4e00-\u9fff][\u4e00-\u9fff\/]*)\s+(\d[\d,]*)$/, function (m, label, n) {
    var e = EN[label];
    return e ? e + ' ' + n : m;
  }],
  /* 数量 + 量词：74 家 / 22 项 / 报告 3 篇（含标签的情况上面已先接住） */
  [/^(\d[\d,]*)\s*(项|篇|条|笔|家|个|人|步|次)$/, function (m, n, u) {
    return n + ' ' + _UNIT[u];
  }]

];

/* ══════════════════════════════════════════════════════════════════════
 * 批次 3：单字改多字之后新出现的词，以及英文模式下仍会露出中文的界面短词。
 * 这一批里的词都是"完整文本节点"，不做前缀匹配用。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  /* 情报站分类徽章（源码从 slice(0,1) 改成两字短名后才成为独立词） */
  '公司': 'Company',
  '投资': 'Investment',
  '政策': 'Policy',

  /* 日历表头：单字 日/一/二… 改成 周日/周一… 之后才敢进字典 */
  '周日': 'Sun',
  '周一': 'Mon',
  '周二': 'Tue',
  '周三': 'Wed',
  '周四': 'Thu',
  '周五': 'Fri',
  '周六': 'Sat',

  /* 被插值切断、又实在绕不开的几个（已在源码里多字化） */
  '删除': 'Delete',
  '仓库': 'Warehouse',
  '写入': 'writes to',
  '共': 'Total',
  '已清关': 'Cleared',
  '丢单池': 'Lost',
  '配比移出': 'Trimmed by ratio',
  '最近': 'Last',
  '停滞': 'Stalled',
  '加权': 'Weighted',

  /* 静态说明段（数字不参与的那几句） */
  '只列今天值得动手的事，来源：日程 · 订单 · 商机 · 审批 · 合规 · 船务。顺序 = 紧迫度 35% + 金额 25% + 风险 20% + 成单概率 20%，每张卡都写明理由。':
    'Only what is worth doing today, sourced from calendar, orders, opportunities, approvals, compliance and shipments. Ranked by urgency 35% + value 25% + risk 20% + win probability 20%; every card states its reason.',
  '只读副本 → 本地索引。搜索、报价选客户、离线 360 都读这里，不直连 本地客户库 生产库。':
    'Read-only replica → local index. Search, customer picking in quotes and the offline 360 all read from here; we never hit the 本地客户库 production database directly.',
  '索引在本地 Postgres/SQLite，报价选客户、公司 360、本地客户库 搜索都不依赖 本地客户库 实时接口；联系人解锁/RFQ 仍然走 REST。':
    'The index lives in local Postgres/SQLite. Customer picking in quotes, the company 360 and 本地客户库 search never wait on a live 本地客户库 call; contact unlock and RFQ still go over REST.',
  '邀请链接只能使用一次，默认 14 天有效。对方自己设密码即可登录，不需要你先建账号再传密码。':
    'An invite link works once and is valid for 14 days by default. They set their own password and sign in — you never create the account or pass a password around.'
});

/* ── 模式表用到的查表数据 ────────────────────────────────────────────────
 * 声明放在文件末尾：模式里的函数是**翻译发生时**才读这些值，而 var 提升
 * 保证声明在脚本执行前就已存在。这样模式数组可以先写、表可以后补。 */
var EN = window.PETINOS_I18N_EN;
var _MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var _WD = { '日': 'Sun', '一': 'Mon', '二': 'Tue', '三': 'Wed', '四': 'Thu', '五': 'Fri', '六': 'Sat' };
var _UNIT = { '项': 'items', '篇': 'reports', '条': 'items', '笔': 'payments', '家': 'companies', '个': 'items', '人': 'people', '步': 'steps', '次': 'runs' };

/* ══════════════════════════════════════════════════════════════════════
 * 批次 4：源码多字化之后补的几个词，以及技能卡片的装饰性首字。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  '已装柜': 'Stuffed',
  '复购（≥2 张报价）': 'Repeat buyers (≥2 quotes)',
  '端云同步冲突与设备列表（规格 6.3）': 'Sync conflicts & device list (spec 6.3)',
  '搜 SKU / 品名 / 规格，例如 cat tree、猫砂盆、LB-04829':
    'Search SKU / name / spec — e.g. cat tree, litter box, LB-04829'
  /* 技能卡片的方块图标原来放技能名首字（看/订/报/交），并在字典里为这四个单字
     各写了一条首字母映射。改法换成「取技能 id 的首字母」之后（见 app.js 的
     showSkills），这里就不需要再拿汉字当图标了 —— 单字键是最容易误伤的键，
     能删就删。 */
});

/* 币种中文名 → ISO 代码，给汇率那一类模式用 */
var _CUR = { '美元': 'USD', '欧元': 'EUR', '英镑': 'GBP', '日元': 'JPY', '人民币': 'CNY', '港币': 'HKD', '澳元': 'AUD', '加元': 'CAD' };

/* 英文单复数：只有 1 才用单数，其余都加 s。
   只用在"数字 + 名词"的地方，够用就行，不追求完整复数规则。 */
function _pl(n, word) { return String(n) === '1' ? n + ' ' + word : n + ' ' + word + 's'; }


/* ══════════════════════════════════════════════════════════════════════
 * 批次 5：种子业务数据。
 *
 * 这一批不是"界面文案"，是演示租户里的记录：商品名、公司名、客户备注、
 * 日历事件标题、单据摘要。放进字典是因为用户要求英文界面不许出现中文 ——
 * 露一行中文商品名，整页就白翻了。
 *
 * 真正的客户数据不走这里：用户自己录的商品/客户用什么语言由用户决定，
 * 机器不该替他翻译、更不该改他的记录。
 *
 * 键由 scripts/i18n-dom-en.json 直接生成（不手抄），故用双引号：
 * 手写单引号稍不注意就会把原文里的反斜杠转义掉，而字典是逐字匹配。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  "DYE-02 染料批次延期 2 天，ETD 可能从 11/18 推迟到 11/20": "DYE-02 dye lot delayed 2 days; ETD may slip from 11/18 to 11/20",
  "LEASH-014 缺 REACH 报告，PL 无法签发": "LEASH-014 is missing the REACH report; the packing list cannot be issued",
  "毛利 22.4%，低于目标 24%（底线 20%）": "Margin 22.4%, below the 24% target (20% floor)",
  "异常：甩柜：原船爆舱，顺延一周，客户已口头同意": "Exception: rolled — the original vessel was overbooked, pushed back a week, customer agreed verbally",
  "猫爬架 OEM 项目": "Cat tree OEM project",
  "客户要求 EN71/REACH，剑麻+板材": "Customer requires EN71/REACH; sisal + board",
  "宠物用品目录 2026Q4": "Pet supplies catalogue 2026Q4",
  "尼龙/PCBA/LED/锂电池": "Nylon / PCBA / LED / lithium battery",
  "PP/硅胶": "PP / silicone",
  "尼龙织带/金属扣/反光条": "Nylon webbing / metal buckle / reflective strip",
  "客户反馈价格偏高，准备第二档阶梯价": "Customer says the price is high; preparing a second volume tier",
  "确认 PI 与 30% 定金条款": "Confirm the PI and the 30% deposit terms",
  "第140届广交会_宠物用品展区_本地全量名录_232家.xlsx": "CantonFair-140_pet-supplies_本地-full-list_232.xlsx",
  "客户认可质量，要求下批改黑色": "Customer approved the quality and wants black for the next batch",
  "Acme Pet Nutrition 项目笔记": "Acme Pet Nutrition project notes",
  "客户对猫爬架系列感兴趣，优先确认 EN71/REACH 与包装刀版。\\n\\n下一步：\\n- 寄 3 个参考款\\n- 确认目标价与 MOQ\\n- 约下周视频会议": "Customer is interested in the cat tree range; confirm EN71/REACH and the packaging die-line first.\\n\\nNext:\\n- Send 3 reference models\\n- Confirm target price and MOQ\\n- Book a video call next week",
  "T4 排查便签": "T4 triage note",
  "简体中文": "Simplified Chinese",
  "义乌 XX 进出口有限公司": "Yiwu XX Import & Export Co., Ltd.",
  "北苑街道机场路 588 号 3 号楼": "Bldg 3, No. 588 Airport Road, Beiyuan Subdistrict"
});


/* ══════════════════════════════════════════════════════════════════════
 * 批次 6：弹窗表单文案。
 *
 * 视图扫描扫不到弹窗 —— 用户点「新建报价」看到的第一屏就是弹窗，
 * 那里原来有 173 条中文，等于没翻完。这批由 scripts/i18n-modal-scan.mjs
 * 把 20 个弹窗逐个打开扫出来，键不手抄。
 *
 * 里面有 3 条是被 <code> 从中间切断的碎片（信源地址那段说明）。
 * 节点之间隔着标签挪不动，所以按"拼起来能读通"写，不是逐段直译。
 * ══════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  "取消": "Cancel",
  "币种": "Currency",
  "标题": "Title",
  "规格": "Spec",
  "材质": "Material",
  "单位": "Unit",
  "交期（天）": "Lead time (days)",
  "项目名": "Project name",
  "域名": "Domain",
  "品牌": "Brand",
  "缩略图 URL": "Thumbnail URL",
  "来源 URL": "Source URL",
  "占用": "Reserved",
  "MOQ（数量）": "MOQ (quantity)",
  "MOA（最小订单金额）": "MOA (minimum order amount)",
  "阶梯价（数量:单价，逗号分隔）": "Tier pricing (qty:price, comma separated)",
  "未定": "TBD",
  "签发日": "Issue date",
  "等级": "Grade",
  "负责人": "Owner",
  "英文名": "English name",
  "业务类型": "Business type",
  "单据类型": "Document type",
  "手工指定单号（客户给了 PO 号才勾）": "Set the number manually (only when the customer gave you a PO number)",
  "单号由系统按「前缀-日期-当天流水」自动发放，同一天连开几张也不会撞号。\n    金额与币种取报价单，开单后可在报价详情里下载或预览 PDF。": "The number is issued automatically as PREFIX-DATE-daily sequence, so several documents on the same day never collide.\n    Amount and currency come from the quote; once created you can preview or download the PDF from the quote detail.",
  "生成": "Generate",
  "正在取号…": "Allocating a number…",
  "+ 加一行": "+ Add a line",
  "别名（逗号）": "Aliases (comma separated)",
  "关键词（逗号）": "Keywords (comma separated)",
  "竞品（逗号）": "Competitors (comma separated)",
  "定时运行": "Run on a schedule",
  "间隔（小时）": "Interval (hours)",
  "正文": "Body",
  "标签（逗号分隔）": "Tags (comma separated)",
  "关联企业 ID": "Linked company ID",
  "关联报价": "Linked quote",
  "关联订单": "Linked order",
  "置顶": "Pin",
  "客户/项目/会议笔记": "Customer / project / meeting notes",
  "Markdown / 纯文本": "Markdown / plain text",
  "客户, 报价, SOP": "Customer, quote, SOP",
  "新增 OEM（客户品牌 · 我方生产）": "New OEM (customer brand · we manufacture)",
  "客户企业 ID": "Customer company ID",
  "模具费承担": "Tooling cost borne by",
  "客户承担": "By the customer",
  "我方承担（摊入单价）": "By us (amortised into unit price)",
  "分摊": "Split",
  "OEM：客户提供设计、图纸、品牌，我方按图生产。模具与图纸归客户，需在合同里写明。": "OEM: the customer provides the design, drawings and brand; we manufacture to drawing. Tooling and drawings belong to the customer — state this in the contract.",
  "创建 OEM": "Create OEM",
  "猫爬架 OEM": "Cat tree OEM",
  "客户提供图纸与品牌 logo": "Customer provides drawings and brand logo",
  "编辑现货": "Edit stock item",
  "产品名": "Product name",
  "公司 ID（可选）": "Company ID (optional)",
  "市场（逗号分隔）": "Markets (comma separated)",
  "含电子/电池": "Contains electronics / battery",
  "新增测试要求": "New test requirement",
  "测试项目": "Test item",
  "样品数量": "Sample quantity",
  "客户名/渠道": "Customer name / channel",
  "覆盖型号": "Covers models",
  "覆盖颜色": "Covers colours",
  "工厂名": "Factory name",
  "审核机构": "Auditing body",
  "CAP/备注": "CAP / notes",
  "合作工厂 A": "Partner factory A",
  "BSCI / Sedex / 质量 / 反恐": "BSCI / Sedex / quality / C-TPAT",
  "地址要填能给出一串条目的地方：RSS/Atom 最好（": "Use an address that returns a list of entries — RSS/Atom is best (",
  "），也可以填栏目的列表页。填成": "); a section listing page works too. An address like",
  "这种首页，采回来只会是一条官网标题。": "returns nothing but the homepage title.",
  "来源名称 *": "Source name *",
  "网址 *": "URL *",
  "新闻媒体": "News media",
  "协会/机构": "Association / institution",
  "市场/研究": "Market / research",
  "企业站点": "Company site",
  "展会活动": "Trade show / event",
  /* 这里原来有 "Tier 1（权威）" 与 "Tier 3（补充）" 两条死键。
     它们是 `<option>Tier ${t}${t===1?'（权威）':...}</option>` 拼出来的，
     源码里永远搜不到整串，只能靠"此刻屏幕上有"。而弹窗覆盖本来就不稳
     （实测同一份代码两次跑，打开 30 次和 34 次），于是这两条时绿时红。
     改成下面的模式（见 PAT 末尾），不再依赖那一刻扫没扫到。 */
  "采集间隔（分钟）": "Fetch interval (minutes)",
  "试抓": "Test fetch",
  "先保存再试抓": "Save first, then test fetch",
  "新建展会": "New trade show",
  "展会名称 *": "Show name *",
  "届次": "Edition",
  "展区 / 品类": "Hall / category",
  "开始": "Start",
  "结束": "End",
  "场馆": "Venue",
  "广交会 / Global Pet Expo": "Canton Fair / Global Pet Expo",
  "第140届": "140th",
  "广州": "Guangzhou",
  "广交会展馆 A 区": "Canton Fair Complex, Hall A",
  "新建商机": "New opportunity",
  "客户名是唯一必填项。商机不依赖企业库——没进企业库的客户也能先建商机。": "Only the customer name is required. An opportunity does not depend on the company library — you can open one for a customer that is not in it yet.",
  "客户名称 *": "Customer name *",
  "我自己": "Myself",
  "询盘 / 需求": "Inquiry / requirement",
  "下一步": "Next step",
  "创建商机": "Create opportunity",
  "产品、数量、目标价、Incoterm、认证。空着就进不了「报价中」。": "Product, quantity, target price, Incoterm, certifications. Leave it empty and the deal cannot move to Quoting.",
  "发澄清邮件问清 SKU / 数量": "Send a clarification email to confirm SKU / quantity",
  "新建客户": "New customer",
  "客户名称": "Customer name",
  "当地语言名": "Local-language name",
  "国家名": "Country name",
  "地址": "Address",
  "品类（逗号分隔）": "Categories (comma separated)",
  "上海宠幸宠物用品有限公司": "Shanghai Chongxing Pet Supplies Co., Ltd.",
  "上海市松江区九亭镇涞坊路1000号": "No. 1000 Laifang Road, Jiuting Town, Songjiang District, Shanghai",
  "品牌商 / 进口商 / 批发商": "Brand owner / importer / wholesaler",
  "生成合同": "Create contract",
  "SALES CONTRACT 销售合同": "SALES CONTRACT",
  "PO 采购订单（客户下的单）": "PO — purchase order (placed by the customer)",
  "生成发票": "Create invoice",
  "PI 形式发票（收定金）": "PI — proforma invoice (for the deposit)",
  "CI 商业发票（清关 / 尾款）": "CI — commercial invoice (customs / balance)",
  "新建供应商档案": "New supplier profile",
  "供应商名称 *": "Supplier name *",
  "档案类型": "Profile type",
  "贸易商": "Trader",
  "工贸一体": "Manufacturer-trader",
  "成立年份": "Founded",
  "网站": "Website",
  "保存档案": "Save profile",
  "例：宁波某某宠物用品有限公司": "e.g. Ningbo XX Pet Supplies Co., Ltd.",
  "宁波": "Ningbo",
  "新建供应商报价": "New supplier quote",
  "供应商 *": "Supplier *",
  "报价单号": "Quote no.",
  "报价日": "Quote date",
  "有效期至": "Valid until",
  "账期条款": "Payment terms",
  "明细行（单价 4 位小数；起订量必填，档位数量可留空）": "Line items (unit price to 4 decimals; MOQ required, tier quantities optional)",
  "品名": "Item name",
  "起订量": "MOQ",
  "档位数量": "Tier quantity",
  "单价": "Unit price",
  "保存报价": "Save quote",
  "30% 定金 + 70% 见提单副本": "30% deposit + 70% against B/L copy",
  "品名 *": "Item name *",
  "档位": "Tier",
  "新建船务": "New shipment",
  "海运": "Sea",
  "空运": "Air",
  "铁路": "Rail",
  "陆运": "Road",
  "柜型": "Container type",
  "订舱号 / SO": "Booking no. / SO",
  "船司": "Carrier",
  "货代": "Forwarder",
  "起运港": "Port of loading",
  "目的港": "Port of discharge",
  "海运费": "Ocean freight",
  "附加费": "Surcharges",
  "保险": "Insurance",
  "目的港费用": "Destination charges",
  "装箱明细": "Packing details",
  "箱规来自工厂装箱单；数量 ÷ 每箱数量 = 箱数": "Carton specs come from the factory packing list; quantity ÷ units per carton = cartons",
  "每箱数量": "Units per carton",
  "m³ / 箱": "m³ / carton",
  "kg / 箱": "kg / carton",
  "重新计算": "Recalculate",
  "选柜型后自动算箱数、体积与利用率": "Carton count, volume and utilisation are calculated once a container type is chosen",
  "创建船务": "Create shipment",
  "每箱": "per carton",
  "m³/箱": "m³/carton",
  "kg/箱": "kg/carton",
  "新建 GEO 项目": "New GEO project",
  "编辑 GEO 项目": "Edit GEO project",
  "编辑笔记": "Edit note"
});

/* ── 第三批：邮件台 + 被漏扫的 8 个弹窗（124 条） ── */
Object.assign(window.PETINOS_I18N_EN, {
  "邮件台": "Mail desk",
  "打开": "Open",
  "已识别": "Analyzed",
  "中风险": "Medium risk",
  "低风险": "Low risk",
  "高风险": "High risk",
  "无风险": "No risk",
  "询价": "Inquiry",
  "报价回应": "Quote reply",
  "投诉索赔": "Complaint",
  "订单变更": "Order change",
  "物流船务": "Logistics",
  "付款": "Payment",
  "垃圾邮件": "Spam",
  "其他": "Other",
  "客户来信在这里被识别成「询价 / 投诉 / 付款 / 船务」，高风险会说清原因；回信由模型起草，人工确认后才发出。": "Customer mail is classified here as inquiry / complaint / payment / logistics. High-risk items always come with reasons. Replies are drafted by the model and sent only after a human confirms.",
  "从邮箱收信": "Fetch from mailbox",
  "收件箱": "Inbox",
  "待确认": "Awaiting approval",
  "待确认的回复": "Replies awaiting approval",
  "草稿都停在这里。确认之后才会发出去 —— 已确认的先发，草稿状态的等你过目。": "All drafts wait here. Nothing goes out until you confirm: approved ones can be sent, drafts are still waiting for your review.",
  "草稿": "Draft",
  "已确认": "Approved",
  "待跟进": "Follow-ups",
  "不用你去翻：报价发了几天没回、哪笔尾款逾期、哪个工厂交期过了、哪封高风险来信还躺着 —— 都在这儿，每条都带原因。": "No digging required: quotes with no reply, overdue balances, factory deadlines that have passed, high-risk mail still sitting there — all here, each with its reason.",
  "来件人": "From",
  "主题": "Subject",
  "收到": "Received",
  "商机分": "Opportunity",
  "分类": "Category",
  "关联": "Linked",
  "状态": "Status",
  "紧急": "Urgency",
  "类型": "Type",
  "对象": "Item",
  "为什么": "Why",
  "建议动作": "Suggested action",
  "来信": "Mail",
  "报价": "Quote",
  "收款": "Payment",
  "生产": "Production",
  "高": "High",
  "中": "Medium",
  "低": "Low",
  "暂时没有要跟进的事": "Nothing to follow up right now",
  "报价、收款、生产都按时，来信也都处理完了。": "Quotes, payments and production are on schedule, and all mail has been handled.",
  "还没有来信": "No mail yet",
  "点「从邮箱收信」拉一次；没配 IMAP 的话，先把客户邮件原文导进来也能跑完整条链路。": "Click \"Fetch from mailbox\" to pull once. Without IMAP configured, you can still import raw customer mail and run the whole chain.",
  "没有待确认的草稿": "No drafts awaiting approval",
  "先去收件箱打开一封来信，点「生成回信草稿」。": "Open a message in the inbox first, then click \"Draft a reply\".",
  "搜主题 / 发件人 / 摘要": "Search subject / sender / snippet",
  "刷新": "Refresh",
  "还没有草稿": "No draft yet",
  "让模型按这封来信起草，或者你直接写。": "Let the model draft from this message, or write it yourself.",
  "生成回信草稿": "Draft a reply",
  "重新识别": "Re-analyze",
  "忽略这封": "Ignore this message",
  "来信原文": "Original message",
  "回信": "Reply",
  "为什么判为这个风险": "Why this risk level",
  "保存修改": "Save changes",
  "仅确认": "Confirm only",
  "确认并发送": "Confirm and send",
  "已确认，可直接发送": "Approved — ready to send",
  "点「确认并发送」＝ 你已过目并同意发出": "Clicking \"Confirm and send\" means you have reviewed and approved it",
  "附件": "Attachments",
  "提前提醒（分钟）": "Remind ahead (minutes)",
  "客户会议 / 验货 / 报告到期": "Customer meeting / inspection / report due",
  "导入明细": "Import details",
  "结果": "Result",
  "还没填 —— 报价前必须补上": "Not filled yet — must be added before quoting",
  "停在天数": "Days in stage",
  "要进「报价中」还差：询盘/需求": "To enter Quoting, still missing: inquiry / requirements",
  "改派": "Reassign",
  "标记丢单": "Mark as lost",
  "推进（需补齐）→ 报价中": "Advance (needs data) → Quoting",
  "新建样品": "New sample",
  "来源报价（可选，选了会自动带出客户与 SKU）": "Source quote (optional — fills in customer and SKU)",
  "（不关联报价，手工填）": "(No quote — enter manually)",
  "报价里的哪一行": "Which quote line",
  "样品种类": "Sample type",
  "产前样": "Pre-production",
  "生产样": "Production",
  "船样": "Shipment sample",
  "寄出后回到列表点「标记已寄出」，补上快递单号和日期 —— 没有这两样不能算寄出。": "After shipping, go back to the list and click \"Mark as sent\", then fill in the tracking number and date — without both it does not count as sent.",
  "0 = 免费打样": "0 = free sample",
  "颜色 / 尺寸 / 客户特别要求": "Color / size / special requests",
  "打印样品单": "Print sample sheet",
  "改一版": "New version",
  "客户确认": "Customer confirmed",
  "登记样品费": "Record sample fee",
  "挂检测报告": "Attach test report",
  "寄出": "Ship",
  "未确认": "Not confirmed",
  "版本链": "Version chain",
  "收款（样品费）": "Received (sample fee)",
  "还没有登记样品费收款。样品费不进订单应收，单独记在这一份样品上。": "No sample fee recorded yet. Sample fees are not part of order receivables; they are tracked on this sample only.",
  "检测报告": "Test report",
  "没有挂报告。产前样送检后在这里挂一份，客户问「哪天送检的」可以直接翻。": "No report attached. Attach one here after the pre-production sample is tested, so you can answer \"when was it tested\" directly.",
  "从报价寄样": "Send sample from quote",
  "还没寄出，客户不可能确认过": "Not shipped yet, so the customer cannot have confirmed",
  "联系": "Contact",
  "已收到": "Received",
  "定金": "Deposit",
  "新建采购单": "New purchase order",
  "登记付款": "Record payment",
  "船司 / 货代": "Carrier / forwarder",
  "清关 / 签收": "Customs / delivery",
  "ETD 距今": "Days since ETD",
  "装柜": "Load container",
  "保存明细": "Save lines",
  "柜型未定": "Container type not set",
  "目的港 / 合计": "Destination / total",
  "提单": "Bill of lading",
  "未放单": "Not released",
  "放单要留痕：寄给谁、哪个快递单号、客户哪天签收。三个月后客户说没收到时，能拿出来作证的只有这几个字段。": "Releasing documents leaves a trail: who it went to, which tracking number, when the customer received it. Three months later, if the customer says it never arrived, these are the only fields that can prove otherwise.",
  "登记放单": "Record release",
});

/* ── 批次 8：任务 / 自动化两页（含两个新弹窗） ──────────────────────
 *
 * 这一批里刻意**没有**进来的东西，写在这里免得后人以为是漏了：
 *   · 自动化任务名（`每日开发信`、`欧洲零售开发信 v2`）、任务标题与说明
 *     （`跟进开发信：Society Dog`）。这些是**用户/系统产生的记录**，不是界面文案
 *     —— 英文界面下的中文任务标题跟 Gmail 英文界面里的中文邮件标题是一回事。
 *     它们在 app.js 里挂了 data-i18n-skip="external"，由 i18n-leak 断言只落在
 *     数据容器上，贴到表头或按钮上会直接红。
 *   · `开发目标 pt-982fd` / `草稿 draft-b2` 这类「界面词 + 记录号」的拼接：没有
 *     收进字典，而是把节点**拆成两个** —— label 走这里，id 走 .mono 不翻。
 *     整串收进字典是不可能的：记录号每天都在变。
 */
Object.assign(window.PETINOS_I18N_EN, {
  "自动化": "Automation",
  "任务": "Tasks",
  "完成": "Done",
  "已完成": "Completed",
  "待办": "To do",
  "标记完成": "Mark done",
  "立即运行": "Run now",
  "暂停": "Pause",
  "手动": "Manual",
  "新到": "New",
  "新建任务": "New task",
  "高优先级": "High priority",
  "今天该先干的": "Do these first",
  "近 7 天完成": "Completed in 7 days",
  "优先级": "Priority",
  "来源": "Source",
  "每天": "Daily",
  "参数": "Params",
  "上次结果": "Last outcome",
  "已开发": "Prospected",
  "上次运行": "Last run",
  "运行记录": "Run log",
  "最近 50 次": "Last 50 runs",
  "挑中": "Picked",
  "成稿": "Drafted",
  "失败": "Failed",
  "说明": "Note",
  "新建自动化任务": "New automation job",
  "还没跑过": "Never run",
  "还没跑过。": "Never run yet.",
  "还没有自动化任务": "No automation jobs yet",
  "运行中": "Running",
  "跳过": "Skipped",
  "开发目标": "Prospect",
  "单据": "Document",
  "无期限": "No due date",
  "每天几点": "Run at",
  "每天挑几家": "Companies per day",
  "最低可信分": "Min trust score",
  "国家（逗号分隔，留空=不限）": "Countries (comma-separated, blank = any)",
  "业态（逗号分隔，留空=不限）": "Business types (comma-separated, blank = any)",
  "不限国家": "any country",
  "欧洲零售开发信": "European retail outreach",
  "每日开发信": "Daily outreach",
  "生成的是**草稿**，进邮件台的「待确认」；确认之后才会发出去。同一家企业只会被开发一次。": "This produces a **draft** that lands under \"Awaiting approval\" in the mail desk. Nothing is sent until you confirm it. Each company is approached only once.",
  "跟进 Marcellus 500 件报价": "Follow up on the Marcellus 500-piece quote",
  "受邀邮箱": "Invited email",
  "邀请人": "Invited by",
  /* 来信详情弹窗（双语对照 + 任务关联 + 归档）。这几条只在特定状态下渲染
     （有译文才出「中文对照」、打开的是编辑而不是新建才出「编辑客户」），
     所以视图扫描抓不到，只有弹窗扫描能覆盖 —— 而弹窗扫描的覆盖率取决于
     当前数据长什么样。宁可现在就补齐，也不要等哪天 somebody 点开一封带译文的信
     才发现英文界面上跳出「中文对照 · 机器翻译」。 */
  "翻译成中文": "Translate to Chinese",
  "看中文对照": "View Chinese",
  "隐藏中文对照": "Hide Chinese",
  "显示中文对照": "Show Chinese",
  "中文对照": "Chinese translation",
  "机器翻译": "Machine translation",
  "关联任务": "Linked tasks",
  "这封信属于哪件事": "Which thread is this about",
  "还没有挂任务。": "No task linked yet.",
  "挂到已有任务…": "Link to an existing task…",
  "挂上": "Link",
  "新建任务并挂上": "New task and link",
  "归档到客户": "Archive to customer",
  "编辑客户": "Edit customer",
  "已撤回": "Revoked",
  "已接受": "Accepted",
  "已过期": "Expired",
  "待接受": "Pending acceptance",
  "收件人": "Recipient",
  "暂无事件": "No events yet",
  "每天到点自己跑：从企业库挑客户 → 按品类配产品 → 写好中英双语开发信，停在「待确认」等你过目。同一个任务一天只跑一次，手动点也一样。": "Runs on schedule: pick companies from the business base, match products by category, write a bilingual outreach draft, then stop at \"Awaiting approval\" for your review. Each job runs at most once a day — manual runs included.",
  "开发信跟进、催款回签、寄样确认都落在这里。每条都能挂到具体的邮件或单据上，关掉它要留时间。": "Outreach follow-ups, payment chasers and sample confirmations all land here. Every task can be linked to a specific email or document, and closing it records when that happened."
});

/* 带数字的句子：靠捕获组拼，不写成几十条死字符串（数字一变就失配）。 */
window.PETINOS_I18N_PAT.push(
  [/^共 (\d+) 封$/, "$1 messages"],
  [/^已回复 · (\d+)$/, "Replied · $1"],
  [/^已配置 · (.+)$/, "Configured · $1"],
  [/^报价 ([A-Z][\w-]*)$/, "Quote $1"],
  [/^概率 (\d+)%$/, "Probability $1%"],
  [/^样品详情 · (.+)$/, "Sample detail · $1"],
  [/^初样 V(\d+)$/, "Prototype V$1"],
  [/^(.+?)　已付 (.+)$/, "$1 paid $2"],
  [/^欠款 (.+)$/, "Outstanding $1"],
  [/^报价 (\d+) 张$/, "$1 quotes"],
  [/^采购单 (\d+) 张$/, "$1 purchase orders"],
  [/^(\d+) 行$/, "$1 lines"],
  [/^已过 (\d+) 天$/, "$1 days ago"],
  [/^(\d+) 箱 · ([\d.]+) m³ · ([\d.]+) kg$/, "$1 cartons · $2 m³ · $3 kg"],
  [/^(.+?) 标称 ([\d.]+) m³ · 利用率 ([\d.]+)% · 一个柜装得下（每柜 ([\d.]+) m³）$/, "$1 rated $2 m³ · utilisation $3% · one container is enough ($4 m³ per container)"],
  [/^这张单没有付款计划，只能看整单收了多少（(.+?) \/ (.+?)），判断不了尾款条款$/, "No payment schedule on this order — only the total received ($1 / $2) is visible, so the balance terms cannot be assessed"],

  /* ── 批次 8：首屏问候 + 任务/自动化页的动态组合行 ──────────────────
   *
   * 问候语必须走函数：时段有五种，人名又跟着登录账号变。
   * 写成 `早上好，Admin` 这种死字符串，换个时段就失配（见上面字典里的说明）。
   * 第二列是函数时由 String.replace 调用，签名是 (整串, 捕获1, 捕获2, …)。 */
  [/^(夜深了|早上好|中午好|下午好|晚上好)，(.+)$/, (m, g, name) =>
    ({ 夜深了: 'Working late', 早上好: 'Good morning', 中午好: 'Good afternoon', 下午好: 'Good afternoon', 晚上好: 'Good evening' })[g] + ', ' + name],

  /* 自动化任务的「参数」列：`10 家 · DE/NL · 最低可信 55`。
   * 这条不写成字典键 —— 三个数字每天都在变，收进字典等于收进一条永远失配的键。
   * 也不能指望 `t()` 的「 · 」分段兜底：分段是**全有或全无**，
   * 而 `最低可信 55` 这一段没有固定译法，翻不动就整句保留，英文界面上仍是一行中文。
   *
   * 中间那段还要再查一次表：国家留空时它是「不限国家」，不是代码。
   * 直接 `$2` 带出来就是一句半中半英。 */
  [/^(\d+) 家 · (.+?) · 最低可信 (\d+)$/, (m, n, where, trust) =>
    n + ' companies · ' + ((window.PETINOS_I18N_EN || {})[where] || where) + ' · min trust ' + trust],

  /* 任务页两张 KPI 副标题 / 运行记录里的拦截统计 */
  [/^(\d+) 条已逾期$/, "$1 overdue"],
  [/^拦掉脏数据 (\d+) 行$/, "$1 dirty rows filtered"],

  /* 来信详情里「到期 2026-11-05」这类。日期是变量，`到期` 两个字单独成不了节点，
     整串又没有固定译法 —— 不写成模式就只能留中文。 */
  [/^到期 (\d{4}-\d{2}-\d{2})$/, "Due $1"],

  /* 情报源的等级下拉：`Tier ${t}${t===1?'（权威）':t===3?'（补充）':''}`。
     Tier 2 拼出来就是 `Tier 2`（纯 ASCII，本来不翻）；只有 1 和 3 带中文括号。
     见字典里被删掉的那两条死键的说明。 */
  [/^Tier (\d)（(权威|补充)）$/, (m, n, w) => `Tier ${n} (${w === '权威' ? 'authoritative' : 'supplementary'})`]
);

/* ══════════════════════════════════════════════════════════════════════════
 * 批次 9：生产库真实数据暴露出来的漏翻。
 *
 * 这一批不是"补着好看"，是从线上 app.example.com 用真数据扫出来的：
 * 本地库是空的，订单/样品/回款/国家判定这些页面在本地只走到**空态**分支，
 * 所以本地扫描 0 条不代表这些文案翻过了 —— 只是没渲染。以下每一条都在
 * 生产界面上真实出现过。
 *
 * 三处顺带改的结构性问题（改在这里说明，因为它们是这批键的由来）：
 *   1. 「疑似 中国 CN」「— · 临沂 · 客户」这种"界面词 + 中文数据"混在同一个
 *      文本节点里的，任何字典都接不住（只要还剩一个汉字，整句就原样保留）。
 *      这类已在 app.js 里拆成两个节点：界面词留可翻译，数据标 external。
 *   2. 侧栏环境标签（生产库/本地沙箱库…）是服务端按真实 PGHOST 算出来再塞进
 *      DOM 的，不是静态 HTML —— 所以它必须进字典，扫描器才认得出。
 *   3. 服务端拼的中文（临近开船 / 去订单 / 距 ETD 还有 N 天…）同样走字典，
 *      不在 server.mjs 里做语言判断：服务端不知道用户此刻选的哪种界面语言，
 *      一旦按 Accept-Language 猜，缓存与并发就会串台。
 * ══════════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  "生产库": "Production DB",
  "预发布库": "Staging DB",
  "远端库": "Remote DB",
  "临近开船": "Departing soon",
  "今天开船": "Sailing today",
  "过了 ETD 还没出货": "Past ETD, not shipped",
  "去订单": "Go to orders",
  "没有任务": "No tasks",
  "自动化跑出开发信时会自动建一条；也可以手工建。": "Automations create one when they draft outreach; you can also create one by hand.",
  "建一个：每天 9 点挑 10 家，写好的开发信会出现在邮件台的「待确认」。": "Create one: pick 10 companies at 09:00 daily — finished drafts show up in the inbox under \"Awaiting approval\".",
  "暂无月度数据": "No monthly data yet",
  "还没有样品记录": "No samples yet",
  "客户说「先寄个样看看」的时候在这里记一笔：填品名、数量、客户；寄出后补快递单号和日期。": "When a customer says \"send a sample first\", log it here: item name, quantity, customer. Add the tracking number and date once it ships.",
  "还没有收款记录": "No receipts yet",
  "这不是读取失败 —— 库里确实一笔回款都没登记过。收到钱后在这里记一笔：选订单、填金额与到账日；累计已收、未收余额、账龄都会跟着变。": "This is not a read failure — no receipt has ever been recorded. Once the money arrives, log it here: pick the order, enter the amount and the value date. Total received, outstanding balance and ageing all follow.",
  "还没有生产单": "No production orders yet",
  "窗口内没有回款记录。下面可以直接登记一笔。": "No receipts in this window. You can log one right below.",
  "还没有登记过回款": "Nothing received yet",
  "上一页": "Previous",
  "下一页": "Next",
  "所有负责人": "All owners",
  "收款人": "Beneficiary",
  "开户行": "Bank name",
  "账号": "Account number",
  "还没填：": "Missing: ",
  "国家判定": "Country detection",
  "结论": "Verdict",
  "分值": "Score",
  "依据": "Evidence",
  "命中": "Match",
  "权重": "Weight",
  "确定": "Certain",
  "可能": "Likely",
  "分不清": "Ambiguous",
  "判不出来": "No clue",
  "无法判断": "Cannot determine",
  "国家待补": "Country missing",
  "疑似": "Suspected",
  "候选：": "Candidates: ",
  "—— 分不清时不要硬填。": " — do not force a value when the evidence is ambiguous.",
  "地址里没有能指向国家的线索": "The address carries no clue pointing at a country",
  "地址、城市、电话里都没有国家线索，只能人工补。": "No country clues in the address, city or phone — this one has to be filled in by hand.",
  "已转客户": "Converted",
  "未转客户": "Not converted",
  "编辑档案": "Edit profile",
  "品类待补": "Category missing",
  "已开单": "Ordered",
  "有邮箱": "Has email",
  "无邮箱": "No email",
  "联系人": "Contacts",
  "未命名联系人": "Unnamed contact",
  "邮箱未解锁": "Email locked",
  "解锁": "Unlock"
});

/* 批次 9 的模式表：带数字或带"数据在前、界面词在后"的整句。
 * 顺序仍然"先具体后宽泛"——`进度 55%` 这类尾巴必须由锚定模式接住，
 * 否则 t() 的「 · 」分段兜底会因为中间夹着公司名而整句放弃。 */
window.PETINOS_I18N_PAT.push(
  /* 进度条尾巴：`PO-2025-0110 · 进度 55%`、`Leashes and Paws, LLC. · PO-… · 进度 65%`。
     公司名与单号是数据，原样带出；只翻 `进度`。 */
  [/^(.+) · (.+) · 进度 (\d+)%$/, '$1 · $2 · $3% complete'],

  /* 待办队列里订单那一条的副标题与理由（服务端拼的，见 server.mjs add()） */
  [/^距 ETD 还有 (\d+) 天，进度 (\d+)%$/, '$1 days to ETD · $2% complete'],
  [/^今天就是 ETD，进度 (\d+)%$/, 'ETD is today · $1% complete'],
  [/^ETD 已过 (\d+) 天，进度还停在 (\d+)%$/, '$1 days past ETD · progress stuck at $2%'],

  /* 计价技能的结论。两条只差「目标 / 底线」，合成一条会丢掉这个区别 ——
     底线是硬门槛，目标只是期望值，看错会误判成能接。 */
  [/^报价技能：毛利 ([\d.]+)% 低于目标 (\d+)%$/, 'Quote skill: margin $1% is under the $2% target'],
  [/^报价技能：毛利 ([\d.]+)% 低于底线 (\d+)%$/, 'Quote skill: margin $1% is under the $2% floor'],

  /* 分页。两处写法不同：商品中台带「第 x/y 页」，客户库只有「第 a–b / n」。
     区间号用的是 en dash（–），不是减号，正则要照抄。 */
  [/^([\d,]+)–([\d,]+) \/ ([\d,]+) · 第 (\d+)\/(\d+) 页$/, '$1–$2 / $3 · page $4/$5'],
  [/^第 ([\d,]+)–([\d,]+) \/ ([\d,]+)$/, '$1–$2 / $3'],

  /* 客户库页头的两个筛选/按钮 */
  [/^按地址判定国家（(\d+)）$/, 'Detect country from address ($1)'],
  [/^未指派 \((\d+)\)$/, 'Unassigned ($1)'],

  /* 客户详情页头：`英文名 · 城市 · 品牌 X · 质量分 55` 里，前面那段已标 external，
     这里只剩尾巴。 */
  [/^· 质量分 (\d+)$/, '· quality $1'],

  /* 回款页顶部的警告条。原文写在模板字符串里、带换行缩进，
     所以句间用 \s* 而不是单个空格 —— 少写这个，正则在 DOM 上永远不命中。 */
  [/^⚠ 有 (\d+) 张订单还挂着未收余额，但回款流水一笔都没有。\s*两种情况都长得一样：钱到了没登记，或者钱还没到。看到这条先查银行流水，不要在系统里猜。\s*确认到账后在下面「收款流水」里补记，累计已收与账龄才会跟着动。$/,
    '⚠ $1 orders still carry an outstanding balance, yet not a single receipt is on file. Both cases look identical: the money arrived and was not logged, or it has not arrived. Check the bank statement before guessing in the system. Once you confirm the funds, log the receipt under "Receipts" below — total received, outstanding balance and ageing all follow from it.'],

  /* 被插值切断的碎片：数字在 <b> 里，后半句单独成节点。
     与上面「家还没有负责人…」同一类，只能整句匹配。 */
  [/^家没有国家。地址能判的可以逐条采纳，判定只是建议，不会自动写库。$/,
    ' companies have no country. Adopt the ones you can judge from the address — the verdict is only a suggestion and never writes to the database.']
);

/* 批次 9b：与批次 9 同一次生产扫描里剩下的四条。
 * 「收款账户缺项…」原来是拼在「还没填：…」后面、以句号开头的半句，
 * 单靠字典接不住（一个句号不可能成为键的开头），已在 app.js 里拆成独立 div。 */
Object.assign(window.PETINOS_I18N_EN, {
  "收款账户缺项时 PI 的 BANK INFORMATION 块会是空的 —— 客户拿不到账号就不会打定金。": "When bank details are missing, the BANK INFORMATION block on the PI stays empty — the customer has no account to pay into, so the deposit never comes.",
  "地点未填": "Location not set",
  "待补信息": "Details pending",
  "本月暂无日程": "No events this month"
});

window.PETINOS_I18N_PAT.push(
  /* 展会卡片上的「报告 N 篇」，数字是变量 */
  [/^报告 (\d+) 篇$/, "$1 reports"]
);

/* 批次 9c：拆节点后剩下的「· 客户」尾巴。
 *
 * 客户卡片的副标题原来是 `— · 临沂 · 客户` 一个节点，数据与界面词混在一起，
 * 字典接不住（还剩一个汉字就整句保留）。改成 `[数据] · 客户` 两个节点之后，
 * 后半句以「· 」开头、后面跟的是客户类型枚举。
 *
 * 这里不写死四条 `· 客户` 这种键：枚举值本来就在字典里（客户/供应商/
 * 客户+供应商/潜在客户），再加一层带前缀的副本，等于同一句话维护两遍，
 * 将来枚举加一项就会漏。改成函数回查字典，枚举扩了也自动跟上。
 * 查不到就原样返回 —— 保留中文让判据看见，比编一个英文词好。 */
window.PETINOS_I18N_PAT.push(
  [/^· (.+)$/, function (m, w) { return '· ' + ((window.PETINOS_I18N_EN || {})[w] || w); }]
);

/* 批次 9d：`挂检测报告 · SO-2025-0110` 这类「界面词 + 单号」的弹窗标题。
 * 单号是 ASCII，整句却因为前面四个汉字而进不了精确字典 —— 只能走模式。
 * 同一批里 `（无 SKU）` 的兜底文案已改成破折号：它在括号里塞了第二个中文串,
 * 模式把 $1 原样带出来之后仍然是中文，只能改源码。 */
window.PETINOS_I18N_PAT.push(
  [/^挂检测报告 · (.+)$/, 'Attach test report · $1']
);

/* ══════════════════════════════════════════════════════════════════════════
 * 批次 10：智能体 / 自动化 / 邮件台这三个新功能上线后留下的漏翻。
 *
 * 这一批几乎全部来自 7ef7d39 ~ 8e69ad7 三个提交（工具注册 + 多轮会话 +
 * 定时任务）。当时只做了功能，界面文案直接写死在模板里，字典没跟上 ——
 * 结果是英文用户打开「智能体」整页是中文，`i18n-leak` 报了 65 条。
 *
 * 两条结构性修法（比补键更重要，写在这里因为它们是这批键的由来）：
 *   1. 「工具名 · 只读」原来是**一个**文本节点，10 个工具 × 3 种风险等级
 *      意味着 30 条字典，而且每加一个工具还要再补一条。已在 app.js 里
 *      拆成 `${tool} · <span>只读</span>`，这里只需要三条枚举。
 *   2. 「N 轮 · 时间」「N 个工具可用」「N 次工具调用」这类带变量的句子
 *      走下面的模式表，不进精确字典 —— 否则每种数字组合各一条，
 *      永远补不完，而且永远看起来"补过了"。
 * ══════════════════════════════════════════════════════════════════════════ */
Object.assign(window.PETINOS_I18N_EN, {
  /* —— 智能体页 —— */
  "智能体": "Agent",
  "会话": "Conversations",
  "新会话": "New chat",
  "对话": "Conversation",
  "还没有会话。直接说话就会开始一个。": "No conversations yet — just start typing and one opens.",
  "说一句要它做的事": "Say what you need done",
  "像跟同事说话一样：说一句，它自己查、自己判断下一步。": "Talk to it like a colleague: say one sentence and it looks things up and picks the next step itself.",
  "只读工具直接执行": "Read-only tools run immediately",
  "写操作只登记不执行": "Write actions are logged, not executed",
  "—— 建任务、建草稿都停在上面的待审批列表，你点了才动。": " — tasks and drafts stop in the approval list above until you click.",
  "发信不在这里开口子": "No sending from here",
  "，仍只能走草稿确认。": " — mail still goes through draft approval.",
  "示例：": "Examples:",
  "发送": "Send",
  "刷新": "Refresh",
  "等你点头": "Awaiting your approval",
  "批准之前什么都没发生": "Nothing happens until you approve",
  "要做什么": "What it will do",
  "参数": "Arguments",
  "提出时间": "Requested",
  "批准并执行": "Approve & run",
  "删掉这个会话": "Delete this conversation",
  "已给出结论": "concluded",
  "撞到 token 预算": "hit the token budget",
  "到步数上限": "hit the step limit",
  "这一轮的步骤记录已被清理": "This run's step log has been cleaned up",
  "（这一轮没有文字结论）": "(no written conclusion this turn)",
  "成功": "OK",
  "失败": "Failed",
  /* 风险等级：拆节点后只剩枚举本身（见本批说明第 1 条） */
  "只读": "read-only",
  "需审批": "needs approval",
  "外发": "outbound",
  /* 示例按钮的短标签：长句按字数截断会让键随文案漂移，故另给短标签 */
  "找德国客户并起草": "Find German buyers & draft",
  "挑最急的询价来信": "Pick the most urgent inquiry",
  "查低毛利报价单": "Low-margin quotes",
  "例：找 3 家德国的宠物用品公司，查它们的可用联系人": "e.g. find 3 German pet companies and their contacts",

  /* —— 智能体工具的说明（悬浮提示）。10 条都要有：
        这些是用户唯一能读到"这个工具到底干什么"的地方。 —— */
  "在企业库（本地）中按关键词/国家搜公司，返回公司 id、名称、国家、类型、可信度、网站、可用联系人数。找目标客户的第一步。": "Search companies in the 本地 database by keyword or country. Returns id, name, country, type, confidence, website and usable contact count — the first step when hunting for target buyers.",
  "按公司 id 找可用联系人邮箱。已退过信（永久失败）的地址会被自动排除，所以返回的都是能发的。": "Find usable contact emails by company id. Addresses with a permanent bounce are excluded automatically, so everything returned is sendable.",
  "检查一批邮箱是否在抑制名单里（退过信）。发开发信前应该先查，避免把信发给死地址。": "Check whether a set of emails is on the suppression list (previously bounced). Run this before outreach so you do not mail dead addresses.",
  "查报价单。可按单号模糊查，或按状态列最新几条。返回单号、状态、币种、总额、毛利、有效期。": "Look up quotations by partial number, or list the latest by status. Returns number, status, currency, total, margin and validity.",
  "搜收件箱（主题/发件人）。返回来信 id、发件人、主题、分类、风险、状态。要打开某封信之前先用它定位。": "Search the inbox by subject or sender. Returns message id, sender, subject, category, risk and status — use it to locate a mail before opening it.",
  "打开一封来信的全文（含已有的中文对照、风险原因、关联单号）。inbox_find 只给标题，要看内容再调这个。": "Open the full text of one message (including the existing bilingual rendering, risk reasons and linked document numbers). inbox_find only returns headers; call this to read the body.",
  "查跟进任务：到期的、逾期的、或者某家客户名下的。回答\"今天该跟进谁\"用它。": "Query follow-up tasks: due, overdue, or belonging to one customer. Use it to answer \"who should I follow up with today\".",
  "建一条跟进任务。写操作，需要人工在审批列表里确认后才会真正建。": "Create a follow-up task. This is a write action — it is only created after a human confirms it in the approval list.",
  "给某个联系人建一封开发信草稿（draft，不会自动发）。写操作，需要人工确认。确认后草稿进入「待确认」，仍要再点发送。": "Draft an outreach email for a contact (a draft — never sent automatically). Write action, needs human confirmation. Once confirmed it still sits in \"Awaiting approval\" and needs a separate Send.",
  "针对一封客户来信生成回信草稿（用客户来信的语言，带中文对照）。写操作，需要人工确认；确认后仍是草稿，要再点发送。": "Draft a reply to a customer email, in the language the customer wrote in, with a Chinese parallel text. Write action, needs confirmation; the result is still a draft and needs Send.",

  /* —— 自动化页 —— */
  "新建智能体任务": "New agent task",
  "新建开发信任务": "New outreach task",

  /* —— 邮件台 —— */
  "邮箱设置": "Mailbox settings",
  "抑制名单": "Suppression list",
  "已拟稿": "Drafted",
  "AI 润色": "AI polish",
  "引用客户原文": "Quote the customer's text",

  /* —— 首页待办的日程类卡片（服务端拼的中文，见 server.mjs 的 today 卡片） —— */
  "日程已过点还没关": "Calendar item past its time, still open",
  "明天有日程": "Calendar tomorrow",
  "今天有日程": "Calendar today",

  /* —— 技能页 —— */
  "智能体循环": "Agent loop"
});

window.PETINOS_I18N_PAT.push(
  /* 会话列表：「N 轮 · 11/02 17:16」 */
  [/^(\d+) 轮 · (.+)$/, "$1 turns · $2"],
  /* 待审批卡头 */
  [/^等你点头（(\d+)）$/, "Awaiting approval ($1)"],
  /* 「N 个工具可用」后面可能紧跟一个「 · 」再跟删除按钮 */
  [/^(\d+) 个工具可用 ·$/, "$1 tools available ·"],
  [/^(\d+) 个工具可用$/, "$1 tools available"],
  /* 步骤摘要 */
  [/^(\d+) 次工具调用$/, "$1 tool calls"],
  /* 邮件台「已拟稿 · N」 */
  [/^已拟稿 · (\d+)$/, "Drafted · $1"],
  /* 日程卡片理由 */
  [/^已过 (\d+) 小时，还没关掉$/, "Ran over by $1 h and still open"]
);

/* 批次 10b：示例按钮上那句完整的话做成了 title（悬浮提示）。
 * 按钮上显示的是短标签（见 AGENT_EXAMPLE_LABELS），完整句子只在 title 里，
 * 所以这三条也必须翻 —— 否则英文用户把鼠标放上去，读到的还是中文长句。 */
Object.assign(window.PETINOS_I18N_EN, {
  "找 3 家德国的宠物用品公司，查它们的可用联系人，并给第一家起草一封英文开发信草稿（不要发送）": "Find 3 German pet companies, look up their usable contacts, and draft an English outreach email to the first one (do not send).",
  "有哪些询价来信还没处理？挑最急的一封，说明该怎么回": "Which inquiries are still unanswered? Pick the most urgent one and explain how to reply.",
  "查一下最近 5 张报价单，毛利低于 20% 的给我建跟进任务": "Check the last 5 quotations and create follow-up tasks for any below 20% margin."
});

/* 批次 10c：表单占位符按「品名，如：xxx」的句式重写。
 *
 * 原来的占位符是裸的商品名（`反光尼龙胸背 HARNESS-001`）—— 那既像数据又像提示，
 * 只好在字典里为这一个演示商品单开一条，等于把种子数据当界面词维护。
 * 改写成一句明确的提示语之后，键是稳定的、与具体商品无关的界面文案。 */
Object.assign(window.PETINOS_I18N_EN, {
  "品名，如：反光尼龙胸背": "Item name, e.g. reflective nylon harness"
});

/* 批次 10d：**商品名不进字典**，改在渲染处标 external。
 *
 * 一开始顺手把演示商品名补成了字典键（延续批次 5 的做法），结果和
 * productRowHtml 里那条注释直接打架：「翻过的品名拿去报价会认不出来」。
 * 报价单、样品单、合规台账上的品名是要拿去和客户对账的，翻成英文
 * 就等于换了个名字。
 * 所以商品名一律当数据：渲染处标 data-name + data-i18n-skip，
 * 字典里一条都不留 —— 留着就会出现同一串字「有的地方标了跳过、
 * 有的地方指望它翻译」的半吊子状态，英文界面反而更难解释。
 */

/* 批次 10e：首页待办卡第二行的来源/标准/时段。
 *
 * 这一行原本和实体名挤在同一个节点里（`LED 发光胸背 · 检测报告 · BV`），
 * 实体名一有汉字整句就翻不动。拆成「实体名（标 external） + 分隔符 + 这一段」
 * 之后，这里剩下的都是界面词，进字典即可。 */
Object.assign(window.PETINOS_I18N_EN, {
  "验厂报告 · 客户审核": "audit report · customer review"
});

window.PETINOS_I18N_PAT.push(
  [/^会议 · (\d\d\/\d\d \d\d:\d\d)$/, "meeting · $1"],
  [/^电话 · (\d\d\/\d\d \d\d:\d\d)$/, "call · $1"],
  [/^截止 · (\d\d\/\d\d \d\d:\d\d)$/, "deadline · $1"],
  [/^展会 · (\d\d\/\d\d \d\d:\d\d)$/, "trade show · $1"],
  [/^任务 · (\d\d\/\d\d \d\d:\d\d)$/, "task · $1"],
  [/^其他 · (\d\d\/\d\d \d\d:\d\d)$/, "other · $1"],
  [/^测试报告 · (.+)$/, "test report · $1"],
  [/^验厂 · (.+)$/, "factory audit · $1"]
);

/* 空会话时的引导语。源码里必须写成**一行**：这段话原来是跨行模板串，
 * 换行+缩进进 DOM 之后与字典键对不上（运行时会压平后重试，但扫描器
 * 拿源码对账那一步对不上，verify 会判"这条键过期了"）。 */
Object.assign(window.PETINOS_I18N_EN, {
  "它会自己决定查什么、按顺序调几次工具。查不到会说查不到；要建东西会先来问你。": "It decides what to look up and which tools to call, in what order. If it cannot find something it says so; if something needs creating, it asks first."
});

/* 批次 11：平台公开商品（供应商刊登 / 公开商品中心）。
 * 第 6 项供应商侧 UI：商品行里的「刊登/取消刊登」、公开商品中心视图、导航。 */
Object.assign(window.PETINOS_I18N_EN, {
  "平台商品中心": "Public product centre",
  "刊登": "Publish",
  "取消刊登": "Unpublish",
  "已刊登": "Published",
  "去商品中台": "Open product hub",
  "供应商同意刊登到 PetIn.AI 的商品，所有人可见（含未登录访客）。这里展示的是公开信息，不含采购成本。": "Products suppliers chose to publish to PetIn.AI, visible to everyone including anonymous visitors. Only public information is shown — no purchase cost.",
  "公开商品": "Public products",
  "个已刊登": " published",
  "供应商": "Supplier",
  "刊登时间": "Published at",
  "还没有供应商刊登商品。去「商品中台」把商品刊登到平台，或等供应商授权。": "No supplier has published products yet. Publish from the product hub, or wait for suppliers to authorise.",
  "商品由各供应商在其商品中台里勾选「刊登」后进入这里；取消刊登会立即从本页消失。": "Products enter here when a supplier ticks \"Publish\" in their product hub; unpublishing removes them from this page immediately.",
  "导入后同时刊登到 PetIn.AI 公开商品中心": "Publish to the PetIn.AI public product centre after import",
  "已刊登到公开商品中心": "Published to the public product centre",
  "已取消刊登": "Unpublished"
});

/* 批次 11b：公开商品中心计数行「N 个已刊登」。 */
window.PETINOS_I18N_PAT.push(
  [/^(\d+) 个已刊登$/, "$1 published"]
);

/* 批次 12：工作台总览引导页（第 1 项登录后落地页）。 */
Object.assign(window.PETINOS_I18N_EN, {
  "工作台": "Workspace",
  "今日待办": "Today",
  "从一个目标开始：找客户 → 报价 → 跟单 → 合规，每一步都有对应的板块。下面按这个顺序排好了，点进去就行。": "Start from one goal: find buyers → quote → fulfil → stay compliant. Each step has its own board, laid out below in that order — just click in.",
  "点右上角看详情": "See details top-right",
  "今天没有要动手的事": "Nothing needs your hands today",
  "找客户": "Find buyers",
  "本地 企业库 · 按国家/品类搜买家": "本地 company directory · search buyers by country / category",
  "看情报": "Intel",
  "情报流 · 市场与公司动态": "Intelligence feed · market & company moves",
  "报价": "Quote",
  "报价单 · 从询价到成交": "Quotations · enquiry to close",
  "跟单": "Fulfil",
  "订单中心 · 样品/合同/发票/收款": "Orders · samples / contracts / invoices / receipts",
  "合规": "Compliance",
  "合规台账 · 检测报告与验厂": "Compliance ledger · test reports & audits",
  "商品": "Products",
  "商品中台 · 现货与店铺同步": "Product hub · stock & store sync",
  "看全局": "Overview",
  "经营报表 · 毛利与回款": "Reports · margin & receipts",
  "今天要处理什么": "What to handle today",
  "完整列表与排序理由在「今日待办」": "Full list and ranking logic under \"Today\"",
  "没有待审批的报价、没有卡在收款上的生产单、30 天内没有到期的合规文件。": "No quotes awaiting approval, no production orders stuck on payment, no compliance files expiring within 30 days."
});

/* 批次 14：商机停滞卡片（today 待办里的「商机停着没动 / 该动手」）。
 * 这些是服务端按商机状态拼的界面词；next_action（下一步该做什么）是用户录的数据，
 * 渲染处已拆成「前缀（界面词）+ 数据（external）」，见 app.js 的 reasonParts。 */
Object.assign(window.PETINOS_I18N_EN, {
  "商机：今天该动手了": "Opportunity: act today",
  "商机停着没动": "Opportunity stalled",
  "原定今天": "was due today",
  "约好的动作到期了，但没写是什么": "The planned action is overdue, but nothing was written down",
  "没有写下一步 —— 这就是它停住的原因": "No next step written — that is why it is stuck",
  "去做这件事": "Do it now",
  "去推进": "Advance",
  "该做：": "To do: ",
  "下一步：": "Next step: "
});

window.PETINOS_I18N_PAT.push(
  [/^原定 (\d+) 天前$/, "was due $1 days ago"],
  [/^(\d+) 天没动作$/, "no action for $1 days"]
);
