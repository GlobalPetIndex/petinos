#!/usr/bin/env python3
"""把外贸业务操作手册整理成 PetInOS 可执行 playbook / skills（匿名化）。"""
import json, re
from pathlib import Path
ROOT=Path(__file__).parent
SK=ROOT/'skills'; SK.mkdir(exist_ok=True)

CATS=[
 {'id':'lead','name':'商机与客户'},
 {'id':'product','name':'产品与供应链'},
 {'id':'order','name':'订单与履约'},
 {'id':'risk','name':'风险与财务'},
 {'id':'market','name':'市场与关系'},
 {'id':'management','name':'团队与库存'},
]

S=[]
def skill(**kw): S.append(kw)

skill(
 id='inquiry-triage', name='询盘分级与首响', category='lead',
 trigger='收到新询盘、平台 RFQ、展会名片、客户邮件或社媒私信',
 purpose='在 24 小时内判断询盘质量、补齐关键信息、给出专业首响，并决定下一步（背调/报价/寄样/放弃）。',
 inputs=['询盘原文/邮件','来源渠道','公司名/域名/邮箱','联系人/职位','国家/市场','产品/数量/目标价','认证/测试要求','目的港/贸易术语','交期','附件/图片'],
 steps=[
  {'title':'去重与建档','actions':['用公司名、域名、邮箱、电话查重；同一集团不同抬头要合并关系图','CRM 建立/更新客户档案，记录来源、首次接触时间、负责人'],'output':'客户主档 + 来源证据'},
  {'title':'判断客户类型','actions':['进口商/批发商/品牌商/专业零售/商超/电商/中间商','问清：主要市场、门店数、月均从中国采购柜量、是否有自有品牌、中国办事处/采购代理'],'output':'客户类型 + 采购能力假设'},
  {'title':'询盘分级','actions':['A：产品/数量/目标价/认证/决策人/时间表至少 4 项明确，且公司可验证','B：缺 1–2 项关键信息，但公司真实、品类匹配','C：无公司/无具体产品/群发/免费邮箱且无官网'],'output':'A/B/C 级别 + 理由'},
  {'title':'补齐 8 个问题','actions':['公司类型与销售渠道','主要市场/国家','年采购量或月柜量','目标产品/规格/数量','目标价与贸易术语','测试/认证/包装要求','预计下单时间','谁是决策人/是否已有中国供应商'],'output':'缺失信息清单 + 澄清邮件'},
  {'title':'首响','actions':['24 小时内回复；先确认收到并复述需求，不先报底价','有能力做的品类给 1–2 个方向/参考款；不能做的明确说不做','给出下一步：需要图纸/数量/目标价/认证，或安排视频会议'],'output':'英文首响草稿','sla':'24h'},
  {'title':'路由下一步','actions':['A 级：背调 + 报价/寄样','B 级：先补信息，再背调','C 级：进入培育池，不投入打样/报价'],'output':'下一步任务 + 负责人'},
 ],
 red_flags=['免费邮箱 + 无官网 + 无公司全称，且一上来要全套报价/免费样品','数量巨大但目标价明显低于成本，或要求先寄大量免费样','要求你方从未做过的认证/测试，却不愿提供标准或承担费用','要求改变收款账户、走个人账户、或目的国在高风险/制裁名单','只问价格、不回任何技术/包装/交期问题'],
 outputs=['询盘分级卡','缺失信息清单','英文首响邮件','下一步任务'],
 templates=[{'name':'英文首响（信息不全）','body':'Dear [Name],\n\nThank you for your inquiry. To quote accurately, could you confirm:\n1) company type and main sales channel\n2) target quantity and target price\n3) destination port and Incoterm\n4) required certifications/tests\n5) expected order date\n\nWe will revert with a formal quotation within [X] working days after receiving the above.\n\nBest regards,\n[Your name]'}],
 kpis=['首响 ≤24h','A/B 级询盘占比','询盘→报价转化率','报价前信息完整率'],
 source_refs=['第二章 商机线索管理','第五章 网络询盘/客户档案']
)

skill(
 id='customer-due-diligence', name='新客户背调', category='lead',
 trigger='新客户进入报价/寄样/授信前，或老客户变更抬头/付款方式',
 purpose='用公开信息验证客户是否真实、规模是否匹配、决策链是否清楚，并给出风险等级。',
 inputs=['公司名/官网','邮箱域名','联系人/职位','国家','拟采购品类/金额','付款方式','客户提供的资料'],
 steps=[
  {'title':'基础验证','actions':['官网是否可访问、是否有实体地址/电话/团队介绍','邮箱域名是否与官网一致；免费邮箱降级','公司注册信息/税号/海关编码（可查则查）','LinkedIn/社媒/新闻/展会参展记录'],'output':'真实性结论 + 证据链接'},
  {'title':'业务匹配','actions':['客户类型（进口/批发/零售/品牌/电商/商超）','门店数/覆盖国家/主营品类/价格带','是否已有中国供应商/自有品牌/中国办事处','与本公司品类、认证、MOQ、交期是否匹配'],'output':'匹配度 1–5 + 理由'},
  {'title':'决策链','actions':['找出买手/品类经理/老板/中国采购代理','记录谁提出需求、谁比价、谁签字、谁付款','判断是终端客户还是中间商'],'output':'关系图 + 决策人'},
  {'title':'风险与授信','actions':['付款方式、账期、是否可中信保','是否有拒收/拖欠/索赔历史（公开/内部）','国家/政治/合规风险'],'output':'风险等级 A/B/C + 授信建议'},
 ],
 red_flags=['官网域名与邮箱域名不一致，且公司注册信息查不到','联系人拒绝视频/不愿提供公司全称，只催报价','要求 OA/DP 长账期但不愿提供征信/保单信息','买方抬头与合同/付款方不一致','注册地址与收货地址/办公地址完全无关'],
 outputs=['客户背调简报','关系图','风险等级','建议报价/授信策略'],
 templates=[{'name':'背调简报结构','body':'1) 公司事实 2) 业务模式 3) 规模与渠道 4) 决策链 5) 采购品类/供应商 6) 风险 7) 建议'}],
 kpis=['背调覆盖率','背调→报价转化','坏账/拒收率'],
 source_refs=['第五章 新客户背调','第六章 中信保/风控']
)

skill(
 id='sample-order', name='样品单管理', category='product',
 trigger='客户要样、展会选样、设计稿打样、大货样确认',
 purpose='用一次打样拿到可确认、可报价、可复制的样品，避免二次打样和样品与大货不一致。',
 inputs=['客户/SKU','样品类型（目录/自荐/客户设计）','数量','尺寸/材质/颜色/功能/包装','设计稿/参考图','认证/测试要求','收货地址/快递账号','期望到达日'],
 steps=[
  {'title':'定义样品类型','actions':['目录款：确认现有样品/库存','自荐款：给 1–2 个方向 + 参考图/卖点','客户设计：收齐 AI/PDF/尺寸/功能/包装/目标价'],'output':'样品需求单'},
  {'title':'规格确认','actions':['尺寸、颜色、材质、填充、响纸/响叫/机芯、板材、包装、唛头','是否需要测试样/产前样/大货样','是否收样品费/运费'],'output':'规格确认邮件（客户回签）'},
  {'title':'可制造性评估','actions':['设计/采购/打样间评估结构、工艺、成本、交期','非常规设计先做手板/白样，不直接开模','确认是否涉及专利/版权'],'output':'可行性与风险清单'},
  {'title':'打样与检查','actions':['VIP 客户约 1 周，其他约 15 天（按工厂实际排期）','收到样品先核对规格/数量/颜色/功能','拍照、量尺寸、称重、挂吊牌（货号/尺寸）','不合格退回翻工，不带问题寄出'],'output':'样品检查表 + 照片'},
  {'title':'寄样与跟进','actions':['样品多时分批寄，不等全部齐','使用客户指定账号/公司统一账号，记录单号','寄后发照片/尺寸/测试资料，约定反馈时间','客户反馈结构化：质量/颜色/尺寸/包装/价格'],'output':'寄样记录 + 反馈任务'},
 ],
 red_flags=['规格只有一张模糊图片，没有尺寸/材质/功能','客户未确认设计稿就要求开模/大货','样品与大货材料/工艺不一致，未提前说明','多次免费打样且无明确项目/数量','寄样前未拍照/称重，后续无法举证'],
 outputs=['样品需求单','规格确认','样品检查表','寄样跟踪','客户反馈'],
 templates=[{'name':'寄样邮件','body':'Dear [Name],\n\nSample [SKU] has been sent today via [courier], tracking [no.]. Photos, dimensions and weight are attached. Please confirm receipt and share your comments by [date].\n\nBest regards,'}],
 kpis=['打样次数/项目','样品→订单转化','样品准时率','二次打样率'],
 source_refs=['第五章 如何安排样品单']
)

skill(
 id='quote-review', name='报价审核与技巧', category='product',
 trigger='客户询价、项目报价、翻单/改价、报价审批',
 purpose='把成本、数量梯度、客户类型、测试/包装/运费、汇率和毛利一次算清，避免漏项和越权报价。',
 inputs=['客户等级/类型','产品/SKU/规格','数量/段位','成本（EXW/包装/印刷/测试/模具）','运费/保险/关税','汇率/换汇目标','贸易术语','付款方式','认证/测试','交货期'],
 steps=[
  {'title':'成本完整性','actions':['EXW/面料/辅料/包装/印刷/测试/模具/打样/运费/保险/关税/银行费','特殊功能、特殊测试、客户指定包材必须单列','DDP 必须含目的港费用+关税+增值税；缺数据不报 DDP'],'output':'成本明细'},
  {'title':'数量梯度','actions':['狗窝/猫台：100–300 / 300–500 / 500–1000 / 1000+','玩具：1440–5000 / 5000–10000 / 10000+','服饰：720–1440 / 1440–3000 / 3000+（单尺寸）','猫砂：按整柜 MOQ；电子/铁笼：按工厂 MOQ'],'output':'分段报价表'},
  {'title':'价格策略','actions':['客户类型：零售商 > 批发/分销 > 进口商（量相反）','市场热卖/尖刀产品低毛利；专利/独家产品合理高毛利','知道竞品货号时按竞品对标；不明确时给区间/配置方案','换汇目标按公司红线（示例 5.9，按当日汇率更新）'],'output':'价格带 + 降配方案'},
  {'title':'审批','actions':['S/A 级客户每日 16:00 集中审价','大数量、低于毛利底线、换汇超标、特殊付款必须主管/总监审批','折扣/佣金/测试费/模具费要写明承担方'],'output':'审批记录'},
  {'title':'报价单与归档','actions':['客户有格式用客户格式；否则用统一模板','写明材质/尺寸/单价单位（PC/套/盒）/箱规/MOQ/交期/有效期/贸易术语','特殊功能/测试用底色或标记','保存成本版、客户版、图片、运营版，按日期+项目命名'],'output':'报价单 PDF + 成本档案'},
 ],
 red_flags=['缺箱规/包装/印刷/测试费，先报一个“大概价”','MOQ 产生尾箱，或数量段与工厂起订量冲突','DDP 未含关税/目的港费用，或汇率过期','客户改配置但未重算成本','未经审批给折扣/账期/独家'],
 outputs=['成本明细','分段报价','审批记录','报价 PDF'],
 templates=[{'name':'报价单必填','body':'Validity / Incoterm / Port / Payment / MOQ / Carton / CBM / GW / NW / Test standard / Lead time / Remarks'}],
 kpis=['报价毛利率','报价修改率','报价→订单转化','审批合规率'],
 source_refs=['第五章 报价流程和技巧']
)

skill(
 id='project-development', name='客需项目开发', category='product',
 trigger='客户提出定制/改款/新品类，或展会/走访发现新品机会',
 purpose='把客户想法变成可制造、可测试、可报价、可量产的项目，控制开模/测试/首单风险。',
 inputs=['客户 brief/参考图','目标价/零售价','目标市场/渠道','数量/上架时间','认证/测试/包装','客户品牌/设计规范'],
 steps=[
  {'title':'需求与市场调研','actions':['Google/客户官网/竞对官网/Amazon/Temu/Chewy 找同款与价格带','判断相同款还是相似款；相同款严格按客户要求','明确品牌定位、目标价、使用场景、差异化卖点','不明确的细节列问题清单让客户确认'],'output':'需求分析 + 竞品/价格带'},
  {'title':'设计与专利','actions':['提交设计需求（CRM/PPT），写清尺寸/功能/材质/目标价/时间线','专利检索：外观/功能/版权，通常 3–7 天','设计稿先做可制造性评估，再发客户','客户确认后再打样/开模'],'output':'设计稿 + 专利检索 + 可行性'},
  {'title':'打样与报价','actions':['新款按设计稿打样；目录款复样；跨部门产品做配件组合','LAP/成本核算：含测试/模具/包装/运费/佣金','MOQ 合理、避免尾箱','样品与报价同步给客户'],'output':'样品 + LAP 报价'},
  {'title':'PAB/客需资料','actions':['PAB 四部分：产品信息/测试要求/包装信息/产品图片','测试要求/Checklist/Die Cut 盖章回签','包材回收/标签/警告语等客需资料'],'output':'PAB 确认 + 测试清单'},
  {'title':'首单导入','actions':['首单交期比大货多 1–2 个月（测试+产前样）','测试样/产前样必须与大货同品质，含印刷品','材料风险：现货/尾料/天然材料色差提前确认','产前会议：采购/品控/工厂/业务对齐细节'],'output':'首单排期 + 产前会议记录'},
 ],
 red_flags=['设计稿未做可制造性评估就承诺客户','未查专利就开模','测试样/产前样与大货材料不一致','首单交期按大货交期承诺，未留测试/产前样时间','客户改稿未重算成本/交期'],
 outputs=['需求分析','设计/专利记录','样品/报价','PAB','首单排期'],
 templates=[{'name':'设计需求必填','body':'SKU / 尺寸 / 材质 / 颜色 / 功能 / 包装 / 目标价 / 测试 / 数量 / 上架时间 / 参考图'}],
 kpis=['项目按时率','打样次数','首单转化','测试一次通过率'],
 source_refs=['第五章 客需项目开发流程','第五章 首单注意事项']
)

skill(
 id='testing-certification', name='产品测试与认证', category='product',
 trigger='客户询价/下单前确认测试要求，或新品/新材料/新市场',
 purpose='按品类、市场、客户标准确定测试项目、样品和报告，避免“以为能做、测试不过”。',
 inputs=['产品品类/材质/颜色','目标市场/客户','客户测试标准/Checklist','是否含电子/电池/塑料/涂层/纺织','包装/印刷','现有报告/证书'],
 steps=[
  {'title':'确定适用标准','actions':['先看客户标准/目的国法规，再看公司常规矩阵','区分强制认证 vs 客户/平台要求','确认报告有效期、样品数量、测试周期、费用承担'],'output':'测试清单 + 报价'},
  {'title':'按品类列测试','actions':['毛绒/面料：EN71-1/2/3、PSA、铅/镉/有机锡、15PAHs、SCCP、邻苯、偶氮、致癌染料、色牢度、纤维成分、洗标、接缝强力、甲醛、REACH SVHC、PCP/DMFu、包装废弃物、GRS；客户专有咬合/甩咬测试','胶类：上述 + EN71-12 亚硝胺（乳胶很难过）','窝垫/面料：上述 + BS5852（英国纺织品类必过）','猫台：EN71/PSA/重金属/PAHs/邻苯/SCCP/有机锡/偶氮/甲醛/EN717-1/纤维/包装/REACH；猫抓 100 次 500g；10° 倾斜 1.5 倍载重不翻倒','电子：PAHS/镉/POPS/SCCP/可触及金属镍/跌落/ROHS/EMC/EN71/电池指令/EN60086/SDS/EN60825'],'output':'测试矩阵'},
  {'title':'测试样与报告','actions':['测试样必须与大货同材料/同工艺/同颜色/同印刷','报告抬头、型号、图片、颜色、零件清单要一致','报告过期/缺页/缺项目要补测','客户要看原件/实验室资质'],'output':'测试报告包'},
  {'title':'不合格处理','actions':['先判断是材料/工艺/测试方法/样品问题','改配方/换材料/改结构/加警示语','必要时与客户协商豁免/替代标准（书面）'],'output':'CAP + 复测'},
 ],
 red_flags=['客户说“肯定能做”但没有测试标准','测试样与大货材料不同，报告不能代表大货','报告过期、型号/颜色/零件不符','只做整机测试，漏电池/适配器/包装','为了省费用漏做客户明确要求的项目'],
 outputs=['测试矩阵','测试报价','报告包','CAP'],
 templates=[{'name':'测试确认邮件','body':'Please confirm the test standard, sample quantity, lab, target market and who bears the test cost. We will arrange the test sample only after written confirmation.'}],
 kpis=['测试一次通过率','测试周期','测试费用/订单','因测试导致的索赔'],
 source_refs=['第四章 产品主要测试类型']
)

skill(
 id='factory-audit', name='验厂准备', category='product',
 trigger='新供应商导入、客户验厂、BSCI/Sedex/质量/反恐审核',
 purpose='判断客户验厂类型、能否用现有报告替代、缺口和整改计划，避免订单/出货被卡。',
 inputs=['客户/审核类型','工厂/园区','现有报告/证书/有效期','订单/预估订单','审核机构/日期','上次不符合项'],
 steps=[
  {'title':'判断验厂类型','actions':['社会责任/人权（BSCI、Sedex）','品质（ISO9001/客户质量审核）','反恐（C-TPAT/GSV）','环境/材料/森林（ISO14001、GRS、FSC、Oeko-tex）','产品法规/客户专属'],'output':'验厂类型 + 客户要求'},
  {'title':'替代与费用','actions':['非强制客户验厂，先协商用 BSCI/Sedex 报告替代','有订单可协商工厂/公司各承担一半；无订单通常公司承担','确认审核机构（BV/SGS/Intertek/TUV/客户审核员）'],'output':'替代方案 + 费用承担'},
  {'title':'准备','actions':['文件：营业执照、员工档案、工资/考勤、消防/安全、质量手册/程序/记录、供应商评估、生产/检验记录','现场：消防通道、门禁/监控（反恐 30–90 天录像）、仓库分区/标识、设备防护、实验室/量具校准','人员：访谈培训，能回答工时/工资/安全/质量/可疑包裹'],'output':'文件清单 + 现场整改清单'},
  {'title':'审核与整改','actions':['首次会议/文件/现场/员工访谈/末次会议','不符合项分级，制定 CAP：措施/责任人/期限/证据','跟踪审核/复审，报告归档'],'output':'CAP + 证据包'},
  {'title':'等级判断','actions':['BSCI A/B 通常 2 年，C/D 1 年，E 不可接受；公司常见 C，客户通常接受','Sedex 黑/红/橙/绿；橙色通常可合作','报告过期/地址不符/外发未披露 = 高风险'],'output':'验厂结论 + 有效期'},
 ],
 red_flags=['报告地址与实际验货/生产地址不一致','审核前临时补记录、工资/考勤与访谈不一致','外发工厂未披露，或客户验货暴露外发','报告过期/缺页/不符合项未关闭','为省费用不做客户明确要求的审核'],
 outputs=['验厂类型判断','文件/现场清单','CAP','报告台账'],
 templates=[{'name':'验厂准备清单','body':'营业执照 / 员工档案 / 工资考勤 / 消防 / 安全培训 / 质量手册 / 来料检验 / 过程检验 / 成品检验 / 供应商评估 / 设备校准 / 监控录像 / 访谈演练'}],
 kpis=['验厂通过率','报告有效期覆盖率','因验厂丢单/延误'],
 source_refs=['第三章 验厂类型及流程']
)

skill(
 id='pre-production-review', name='产前评审', category='order',
 trigger='订单确认后、投产前，或新款/翻单/材料变更',
 purpose='把订单、样品、材料、印刷、包装、测试、验货、交期在投产前对齐，减少返工和索赔。',
 inputs=['PO/合同','签样/产前样','BOM/材料清单','印刷品/包装','测试/验货要求','交期/产能','工厂/外发'],
 steps=[
  {'title':'订单与规格','actions':['数量/颜色/尺寸/包装/唛头/标签','价格/付款/贸易术语/交期','客户特殊要求/警告语/测试'],'output':'订单核对表'},
  {'title':'材料与印刷','actions':['面料/填充/板材/电子料/电池/包材到位','色差/克重/环保/回收材料确认','印刷品版本/数量/工厂/到货时间'],'output':'物料齐套表'},
  {'title':'样品与品质','actions':['签样/产前样/大货样一致','QC 计划：来料/过程/成品/验货','测试报告/认证有效'],'output':'品质控制计划'},
  {'title':'产能与交期','actions':['产线/外发产能、瓶颈工序','船期倒推、验货/装柜窗口','异常预案（材料/染料/电子料）'],'output':'排期 + 风险'},
  {'title':'会议与行动','actions':['业务/采购/品控/工厂/设计参加','输出会议纪要：问题/责任人/期限','客户变更走变更单并重算'],'output':'产前会议纪要'},
 ],
 red_flags=['签样/产前样未确认就投产','印刷品版本错误/未到货','材料与签样不一致（色差/克重/成分）','交期按理想产能排，没有验货/船期缓冲','客户口头变更未走书面'],
 outputs=['产前会议纪要','物料齐套表','QC 计划','风险清单'],
 templates=[{'name':'产前会议议程','body':'订单/规格 → 材料 → 印刷包装 → 签样 → 测试 → 产能/交期 → 验货/装柜 → 风险/行动'}],
 kpis=['产前问题关闭率','返工率','验货一次通过率','交期达成率'],
 source_refs=['第五章 首单/生产注意事项','第十一章 产前评审']
)

skill(
 id='inspection', name='验货与验货安排', category='order',
 trigger='订单生产完成/出货前，或客户/第三方验货',
 purpose='按验货类型准备资料、签样和现场，确保报告 PASS、返工闭环、装柜不受阻。',
 inputs=['合同/订单','验货类型（自检/客户/第三方）','验货日期/地址','签样/产前样','验货申请表/交接单','货好率/包装率','测试报告'],
 steps=[
  {'title':'确定验货类型','actions':['DUPRO 中期：面料/颜色/进度','PSI 尾期：出货前质量','AI-2 客户验货：我方 QC 陪验','AI-3 第三方验货：业务/客户确认机构并申请陪验'],'output':'验货类型 + 责任'},
  {'title':'申请与资料','actions':['每周五下班前提交下周验货申请（按公司节奏）','自检：申请表+交接单+签样/无签样说明','陪验：申请表+签样；国贸 QC：加交接单','第三方通常提前一周申请；客户验货地址与验厂地址一致'],'output':'验货申请包'},
  {'title':'现场条件','actions':['至少 100% 货好、80% 完成包装','货物按时到验货场地','签样提前 1–3 天交 QC；无签样说明需审批','客户/第三方接待、车辆、公关费按公司规定'],'output':'现场就绪检查'},
  {'title':'验货与闭环','actions':['陪验沟通，及时处理问题，确保报告 PASS','不合格：返工照片/视频留底，必要时重验','拆箱货物安排全检组包装/封箱','重验费用按责任方承担'],'output':'验货报告 + 返工证据'},
 ],
 red_flags=['无签样/签样缺失，或签样与大货不一致','验货地址与验厂地址不一致，暴露外发','货未齐/包装未完成就约验货','验货发现问题未返工/未留证','验货报告未拿到就装柜'],
 outputs=['验货申请','签样交接','验货报告','返工/重验记录'],
 templates=[{'name':'验货前检查','body':'货好率 100% / 包装 80% / 签样 / 测试报告 / 箱规 / 唛头 / 验货地址 / 接待'}],
 kpis=['验货一次通过率','重验率','验货延误','因验货导致的装柜延误'],
 source_refs=['第五章 验货及流程']
)

skill(
 id='docs-logistics', name='单证与船务', category='order',
 trigger='订单出货、订舱、报关、提单、寄单/电放',
 purpose='把订舱、报关、提单、结汇和费用在截单/截关前对齐，避免单证不符、滞港和收款风险。',
 inputs=['销售合同/PO','内部发货联系单/出仓单','贸易术语/港口','付款方式/到款情况','货代/船期','柜型/柜量','货好时间','商检/熏蒸'],
 steps=[
  {'title':'订舱交接','actions':['按公司窗口交单（示例 11:00–11:30 / 15:00–15:30）','核对贸易术语、起运港/目的港、结汇方式、货代、定金/额外费用、柜型柜量、装柜供应商、熏蒸/商检'],'output':'订舱资料核对表'},
  {'title':'订舱与拖车','actions':['按货好时间/船期发托书','跟进配舱、截单/截关、装柜地点','选择托卡/内装，确认装柜日期'],'output':'SO + 装柜计划'},
  {'title':'报关与单证','actions':['确认商检/熏蒸/报关资料','提供报关资料给货代，核对 HS/品名/数量/金额','与业务确认 IN/PL/BL 一致性','按付款方式寄单/电放'],'output':'报关单 + BL 确认'},
  {'title':'费用与归档','actions':['核对货代费用、异常费用','录入系统、资料归档财务','跟踪到港/清关/派送'],'output':'费用表 + 归档'},
 ],
 red_flags=['合同/内部单/发票的买方、金额、贸易术语、账期不一致','未收到款/未获审批就放单放货','目的港/柜型/HS/品名错误','漏商检/熏蒸导致截关','提单收货人/通知人与合同不一致'],
 outputs=['订舱核对表','报关资料','BL/IN/PL','费用归档'],
 templates=[{'name':'订舱交接必查','body':'买方抬头 / 贸易术语 / 起运港 / 目的港 / 结汇方式 / 货代 / 柜型柜量 / 装柜工厂 / 熏蒸 / 商检 / 定金'}],
 kpis=['单证差错率','截关延误','滞港/滞箱费','放单合规率'],
 source_refs=['第六章 单证物流']
)

skill(
 id='payment-risk', name='付款与中信保风控', category='risk',
 trigger='新客户授信、账期申请、逾期、放单/放货、买方抬头变更',
 purpose='在接单/出运/放单前判断限额、账期和异常，避免“知险后出运”导致拒赔。',
 inputs=['买方抬头/合同','付款方式/账期','贸易术语','订单金额','中信保限额/有效期','到款记录','逾期记录'],
 steps=[
  {'title':'限额与投保','actions':['新客户提交限额申请表，买方名称=合同买方（不是收货人/付款方）','一般限额 3–4 周批复；10 万美元以下自控限额约 1 周','老客户每次订舱前核对是否超限额；变更抬头重新申请'],'output':'限额/保单状态'},
  {'title':'账期起算','actions':['F/C 类术语账期从船开日；D 类从买方确认收货（拒收风险不保）','若 F/C 但约定到港/收货后付款，账期要加航程','明确开船后/单据后/到港后/收货后多少天'],'output':'账期条款'},
  {'title':'逾期管理','actions':['逾期 20 天：风控提醒、书面催收（邮件优先）','逾期 30 天：停止后续出运；坚持出运需部门/区域/财务总监审批','逾期 60 天：提交报损资料；自追 vs 委托中信保介入'],'output':'催收/停运/报损记录'},
  {'title':'异常放单','actions':['定金未付、尾款未到、放单/放货、账期延长均走异常审批','知险后出运会降低赔付比例甚至拒赔','所有异常留书面审批'],'output':'异常审批包'},
 ],
 red_flags=['合同买方与限额申请/付款方不一致','账期超过限额有效期或金额','TT 见单客户到港 10 天未付款提货，仍继续出运','出运后修改买方抬头/账期（应从下一票开始并审批）','无书面记录的“老板同意”放单'],
 outputs=['限额表','账期条款','逾期台账','异常审批'],
 templates=[{'name':'逾期催收邮件','body':'Contract [no.] / amount [x] / due date [date] / outstanding [x]. Please confirm payment date and remittance advice. Unpaid overdue may affect future shipments.'}],
 kpis=['逾期率','报损率','限额覆盖率','异常出运率'],
 source_refs=['第六章 中信保/付款方式']
)

skill(
 id='claims', name='客户索赔处理', category='risk',
 trigger='客户投诉质量/数量/包装/交期/单据，或提出补货/退款/折扣',
 purpose='快速响应、固定证据、界定责任、控制赔付，并反向改进供应链。',
 inputs=['客户索赔邮件/照片/视频','合同/发票/装箱单/提单','产品/批次/数量/货值','验货报告/签样','运输/集装箱证据','历史订单'],
 steps=[
  {'title':'登记与分级','actions':['收到当天反馈业务主管/品控/采购/总监','判断是否成立、性质、严重度、涉及金额','登记索赔台账'],'output':'索赔登记 + 初判'},
  {'title':'证据','actions':['请客户提供：合同号/柜号/数量/细节图/堆放图/第三方证明/费用单','纸箱/货物破损/水渍：第一时间查柜、拍照，向保险/船公司索赔','辨别是否为我司产品（颜色/结构/包装/唛头）'],'output':'证据包'},
  {'title':'回复与方案','actions':['2 日内初步回复；5–15 个工作日内确认最终方案（视严重度）','不轻易承诺全额退款/全退运/销毁','方案优先级：补货 > 未来订单降价 > 佣金 > 直接付款','赔付按合同单价，不接受客户内陆运费等额外费用'],'output':'赔付方案 + 审批'},
  {'title':'审批与执行','actions':['业务主管/总监审核；示例 >2,000 美元需总经理/董事长批准（按公司权限）','书面确认赔付方式/金额/时间','向工厂追偿（采购负责）'],'output':'赔付协议 + 工厂追偿'},
  {'title':'复盘','actions':['根因/责任/改进/CAP','更新产品描述/验货要点/供应商评分','案例分享'],'output':'索赔复盘'},
 ],
 red_flags=['未看实物/证据就承认责任或承诺全额赔偿','客户照片无法证明是我司产品或问题规模','未查集装箱/运输责任就赔','赔付超过授权或未走审批','只赔不改进，重复发生'],
 outputs=['索赔台账','证据包','赔付方案','CAP'],
 kpis=['索赔率','索赔处理周期','赔付率','重复索赔'],
 source_refs=['第七章 客户索赔管理']
)

skill(
 id='customer-visit', name='客户来访与视频会议', category='market',
 trigger='客户来访、视频会议、展会客户约见',
 purpose='用议程、样品、价格、角色分工和会议纪要，把一次会面变成明确项目。',
 inputs=['客户/国家/类型','来访目的','日期/时长','参会人/职位','拟推产品/价格','样品/目录','时区/会议软件'],
 steps=[
  {'title':'会前准备','actions':['确认目的：推新品/谈项目/砍价/验厂/索赔','10 天前开准备会；确认客户历史、品类、价格、竞对','议程/接送/酒店/欢迎牌/会议室/样品陈列','价格：老产品回顾+新报价+降配方案；箱规齐全'],'output':'Agenda + 准备清单'},
  {'title':'角色分工','actions':['主谈/产品/核价/记录/拍照/厂部陪同','重要客户安排总监/总经理','提前模拟谈判：卖点/底价/可能问题'],'output':'角色表'},
  {'title':'会中控制','actions':['正装、对等迎接、名片、座位','先老产品后新品；先问销售/翻单再推新','客户杀价：先价值/降配/以一换一，不轻易大幅让步','记录英文 buying note；中文记录不出现美金价'],'output':'谈判记录 + 报价'},
  {'title':'会后跟进','actions':['当天/次日发 Meeting Minutes','内部同步销售总监/产品/采购/核价','按约定时间报价/寄样/改稿','更新客户档案/操作手册'],'output':'纪要 + 任务'},
 ],
 red_flags=['无议程/无目标/无决策人到场','样品不齐/不能使用/价格错误','当场承诺未授权折扣/交期','无会议纪要/无跟进责任人','同国家客户同天撞桌，未错开'],
 outputs=['Agenda','角色表','Meeting Minutes','跟进任务'],
 templates=[{'name':'会议纪要','body':'Attendees / Purpose / Products reviewed / Decisions / Open issues / Actions + owner + due date / Next meeting'}],
 kpis=['会面→项目转化','纪要 24h 发出率','报价准确率'],
 source_refs=['第十一章 客户视频会议/来访接待']
)

skill(
 id='trade-show', name='展会专家', category='market',
 trigger='年度展会计划、展前 3 个月、展中、展后',
 purpose='把展会从“摆摊”变成可量化的线索和订单项目。',
 inputs=['展会/时间/地点','预算/展位','目标市场/客户','展品/目录','人员/签证','客户邀约名单'],
 steps=[
  {'title':'展前 3 个月','actions':['立项/预算/展位/装修/展品提案/人员分工','客户邀约（正式邀请函/新品预热）','物流：订舱/最晚入库/唛头/装箱单/发票','签证/机票/酒店/租车/保险'],'output':'项目计划 + 预算'},
  {'title':'展前 1 周','actions':['展前培训：展品/价格/接待/公司介绍','确认来访客户清单/议程/晚餐','物料/样品/工具/药品/工装/礼品','展品价格/箱规/测试资料齐全'],'output':'展前检查表'},
  {'title':'展中','actions':['主动接待、名片、需求记录（类型/市场/门店/柜量/测试）','当天录入线索表；当天总结','复杂报价最迟 3 天内发出'],'output':'线索表 + 日报'},
  {'title':'展后','actions':['24–72h 内首响/报价/寄样','展后总结：准备/接待/搭建/拜访/市场','转化计划：A/B/C 线索 + 负责人 + 时间'],'output':'展后报告 + 转化计划'},
 ],
 red_flags=['无目标/无客户邀约，只等路过','名片/线索当天不录入','报价拖过 3 天','展品价格/箱规错误','展后无跟进'],
 outputs=['展会计划','线索表','展后报告','转化计划'],
 templates=[{'name':'展会线索字段','body':'公司/国家/联系人/职位/邮箱/类型/渠道/门店/年采购/品类/测试/现场报价/下一步'}],
 kpis=['名片数','有效线索','现场意向订单','展后 30 天转化'],
 source_refs=['第二章 展会组织与管理']
)

skill(
 id='market-research', name='市场专家', category='market',
 trigger='海外走访、逛店、竞品/品类分析、客户市场规划',
 purpose='用统一维度看店、看价、看产品、看包装、看品牌、看供应链，输出可执行的产品/客户机会。',
 inputs=['国家/城市','客户/门店清单','竞品/品类','历史走访资料','拍摄/记录工具'],
 steps=[
  {'title':'店铺与流量','actions':['面积/类型/主营品类；PET 版面位置/货架数/米数','整体人流/PET 区人流；消费者年龄/性别/决策速度'],'output':'店铺画像'},
  {'title':'价格与产品','actions':['同款/同类价格带；与日用品价格对比判断定位','Food/Non-food 货架；主推品类/热卖原因','新品/新材料/新结构/新功能；必需品（尿片/猫砂/洗护）机会','品质/包装问题：是我司则改进，是竞品则机会'],'output':'价格/产品机会'},
  {'title':'包装/品牌/供应链','actions':['Artwork 卖点/刀版/挂条/PDQ/中岛','自有品牌占比/品牌商/中国品牌','产地（中国/欧盟/波兰/印度/越南/土耳其等）','流行色/花稿/纸卡公司信息（线索）'],'output':'包装/品牌/供应链'},
  {'title':'线上与控价','actions':['店内线上下单/社媒/扫码','品牌在不同店铺的 SKU/价格差异','渠道控价/窜货'],'output':'线上/控价观察'},
  {'title':'报告与转化','actions':['当天整理照片/笔记；1–3 天出报告','机会清单：产品/价格/包装/客户','内部共享，转项目/报价/打样'],'output':'走访报告 + 机会清单'},
 ],
 red_flags=['只拍照不记录价格/货架/人流','把竞品问题当八卦，不转成机会','报告无结论/无责任人','买样重复/无标签','泄露客户敏感信息'],
 outputs=['店铺画像','价格带','产品机会','包装/品牌观察','走访报告'],
 templates=[{'name':'走访报告结构','body':'国家/城市/店名/类型/面积/PET 版面/人流/价格/主推/新品/包装/品牌/产地/线上/机会/行动'}],
 kpis=['报告按时率','机会→项目转化','买样复用率'],
 source_refs=['第二章 市场调研细节']
)

skill(
 id='country-etiquette', name='国家商务礼仪', category='market',
 trigger='首次接触/来访/拜访/展会/谈判前',
 purpose='避免因礼仪、时间、话题、礼物造成不必要的失礼。',
 inputs=['国家/地区','客户层级/年龄','场合（来访/拜访/展会/视频）','礼物预算'],
 steps=[
  {'title':'德国','actions':['准时；握手注视、稍有力；称呼 Herr/Frau + 姓','商务礼物 <35 欧元，避免红色/个人化/贵重；猪是幸运，但别乱用','谈判直接、逻辑清晰、准备充分；不谈年龄/工资/信仰/婚姻；避 13/星期五'],'output':'德国礼仪卡'},
  {'title':'法国','actions':['轻握手；称呼先生/女士；重视礼仪','礼物选知识性/艺术性/实用性，初次不见面送礼','可能要求法语；重视合同条款；避政治/收入/种族/历史争议；避黄色/墨绿/菊花/杜鹃'],'output':'法国礼仪卡'},
  {'title':'英国','actions':['首次握手，避免交叉握手/拍打；女士优先','礼物避免公司 logo/贵重（防贿赂）；高级巧克力/酒/花','用英式英语；耐心、多次谈；避政治/宗教/个人财务/婚姻'],'output':'英国礼仪卡'},
  {'title':'俄罗斯','actions':['握手脱手套、注视、不用左手；避免十字交叉','礼物：茶叶/茶具/陶瓷/熊猫/中国风；花送单数','重视价格/多次压价；避政治/经济/宗教/民族/苏联解体；避 13/星期五；黄色不吉'],'output':'俄罗斯礼仪卡'},
 ],
 red_flags=['迟到/临时改时间（德国尤其）','送礼超预算/带公司 logo/红色（德国）','谈政治/宗教/收入/婚姻','用美式英语对英国客户','左手递物/握手（俄罗斯/中东等）'],
 outputs=['国家礼仪卡','礼物建议','话题禁区'],
 templates=[{'name':'首次会议问候','body':'Good morning Mr./Ms. [Last name], thank you for your time. May I introduce our team and the agenda for today?'}],
 kpis=['客户投诉/失礼事件','来访满意度'],
 source_refs=['第九章 各国文化风俗与商务礼仪']
)

skill(
 id='inventory', name='库存管理与二次销售', category='management',
 trigger='订单取消、超期未出运、退运、短装余数、备库',
 purpose='尽早识别库存、明确责任、分级定价、推动二次销售，减少资金占用。',
 inputs=['合同/订单','客户取消/退运/短装记录','工厂/仓库','库龄/成本/数量','责任方','销售渠道'],
 steps=[
  {'title':'库存定义','actions':['客户明确不收货，或超原交期 3 个月无出运计划，且工厂无法消化','取消订单以修改单审批时间；退运以退运审批时间为准','短装余数按责任/地点判断归属'],'output':'库存确认'},
  {'title':'登记与责任','actions':['第一时间登记，禁止隐瞒','业务/采购/品控/生产/仓库责任判定','直接责任人负责推销，大区设二次销售岗位'],'output':'库存台账 + 责任人'},
  {'title':'分级定价','actions':['9 个月内常规：原成本','9–12 个月滞销：7 折','1–2 年呆滞：5 折','2–3 年：3 折；3 年以上集中处理','已收定金按比例折扣；季节性/特殊材料可特价'],'output':'价格方案'},
  {'title':'二次销售','actions':['公司平台/其他客户/渠道','非本人库存净利润 30% 奖励（按公司政策）','出库/仓储费/责任扣款按制度'],'output':'销售记录 + 奖励'},
 ],
 red_flags=['隐瞒库存/延迟登记','无责任人/无销售计划','库龄超过 12 个月未处理','二次销售价格低于授权','仓储费/责任未落账'],
 outputs=['库存台账','责任判定','价格方案','二次销售记录'],
 kpis=['库存金额','库龄结构','二次销售率','库存损失'],
 source_refs=['第八章 库存管理制度']
)

skill(
 id='negotiation', name='谈判专家', category='market',
 trigger='价格/条款/交期/独家/索赔谈判',
 purpose='在守住底线的前提下，用信息、方案和交换条件达成双赢。',
 inputs=['客户类型/历史','竞品/目标价','成本/底价','可交换条件（数量/账期/交期/配置）','授权范围'],
 steps=[
  {'title':'准备','actions':['客户类型/采购习惯/竞对/历史订单','高/中/低三档价格 + 降配方案','底价/授权/必须交换的条件','谈判议程/角色/记录人'],'output':'谈判方案'},
  {'title':'开场与探需','actions':['先问销售/市场/目标价/竞品，不先自曝底价','确认决策人/预算/时间表','先老产品后新品；先价值后价格'],'output':'需求/情报'},
  {'title':'让步','actions':['不先大幅让价；一次只让一项','以一换一：价格换数量/账期/交期/配置/独家','不承诺未授权条件；不能决定时当场找核价/上级'],'output':'交换条件表'},
  {'title':'收口','actions':['总结共识/分歧/下一步','书面确认价格/数量/交期/付款','当天发纪要，推动订单/样品'],'output':'纪要 + 订单'},
 ],
 red_flags=['一上来报底价/大幅让价','只降价不换条件','当场承诺独家/账期/交期','客户一压价就改配置但不重算成本','无记录/无纪要'],
 outputs=['谈判方案','交换条件','会议纪要','订单'],
 templates=[{'name':'让步记录','body':'Request / Our concession / What we get in return / Approval / New price or term'}],
 kpis=['成交率','毛利率','让步幅度','谈判周期'],
 source_refs=['第十一章 客户谈判技巧']
)

skill(
 id='email-dev', name='邮件开发信', category='lead',
 trigger='新客户冷开发、展会/网站线索、报价/样品后未回复、老客户唤醒',
 purpose='用一封短、具体、可回复的邮件拿到下一步，而不是群发目录。',
 inputs=['目标公司/官网','联系人/职位/邮箱','国家/市场','客户类型/渠道','主营品类/品牌','触发点（展会/新品/招聘/扩张/痛点）','可提供的价值/证据','语言/时区'],
 steps=[
  {'title':'研究与分段','actions':['看官网/社媒/零售店/品牌，确认客户卖什么、缺什么','判断角色：买手/品类经理/老板/采购代理','选一个切入点：成本、合规、新品、供应稳定、交期'],'output':'一句话客户洞察'},
  {'title':'写主题','actions':['6–9 个词，具体到品类/价值，不标题党','避免 Re:/Fwd: 伪装、全大写、过多符号','A/B 两版，后续看打开率'],'output':'2 个主题'},
  {'title':'写正文','actions':['80–120 词；第一句证明你了解他，不是自我介绍','只讲一个价值点 + 一个证据（认证/客户/测试/交期）','一个 CTA：15 分钟电话/发 3 个参考款/确认测试标准','首封不附大文件；需要时放链接'],'output':'开发信草稿'},
  {'title':'跟进节奏','actions':['Day 0 首封；Day 3 补一个价值点；Day 7 换角度；Day 14 最后一封','每次只加一个新信息，不重复“just following up”','回复后停止序列，转询盘/背调'],'output':'跟进序列'},
  {'title':'合规与质量','actions':['真实身份/公司/地址；不伪造客户案例','提供 opt-out；遵守 GDPR/反垃圾邮件','不群发同一模板给同一公司多人'],'output':'合规检查'},
 ],
 red_flags=['第一封就附 20MB 目录/价格表','群发无差异化，开头就是“We are a manufacturer”','虚构客户/认证/测试结果','主题/正文像钓鱼邮件，或伪造 Re:','客户明确拒绝后继续追'],
 outputs=['开发信草稿','主题 A/B','3 步跟进序列','客户洞察'],
 tables=[
  {'title':'开发信序列','columns':['时间','动作','目标'],'rows':[
   ['Day 0','首封：洞察 + 一个价值 + 一个 CTA','拿到回复/许可'],
   ['Day 3','补证据：测试/认证/交期/参考款','降低疑虑'],
   ['Day 7','换角度：新品/成本/合规','触发新需求'],
   ['Day 14','最后一封：给选项/退出','尊重边界'],
  ]},
  {'title':'主题公式','columns':['类型','示例'],'rows':[
   ['具体品类','Reflective leash line for [Retailer]'],
   ['合规/测试','REACH-ready harness for [Market]'],
   ['供应稳定','Second-source harness supplier for [Brand]'],
   ['新品','3 travel-bowl SKUs for [Season]'],
  ]},
 ],
 templates=[
  {'name':'1. 冷开发（进口商/批发商）','body':'Subject: A second harness source for [Company]\n\nHi [Name],\n\nI saw [Company] carries [category] in [market]. We make [product] with [certification/test] and ship FOB [port] in [lead time].\n\nWould it help if I sent 3 reference SKUs with FOB prices and test reports?\n\nBest,\n[Name] | [Company] | [phone] | [opt-out]'},
  {'name':'2. 冷开发（品牌/零售商）','body':'Subject: [Product] for [Brand]’s [season] line\n\nHi [Name],\n\nYour [product/category] range caught my eye — especially [specific detail]. We specialize in [material/function] and can support [MOQ/lead time] with [certification].\n\nOpen to a 15-minute call to see if a small test order makes sense?\n\nBest,\n[Name]'},
  {'name':'3. 展会跟进','body':'Subject: Following up from [Show] — [Product]\n\nHi [Name],\n\nGreat meeting you at [Show]. You mentioned [need] for [market]. Attached is the one-page spec we discussed; the test report is available.\n\nShall I send a formal quote for [qty] pcs?\n\nBest,\n[Name]'},
  {'name':'4. 询盘回复（信息不全）','body':'Subject: Re: [Inquiry] — 3 quick questions\n\nHi [Name],\n\nThanks for your inquiry. To quote accurately, could you confirm:\n1) target quantity\n2) destination port / Incoterm\n3) required test/certification\n\nWe can revert within [X] working days after that.\n\nBest,\n[Name]'},
  {'name':'5. 报价封面','body':'Subject: Quotation [No.] — [Product] / [Qty]\n\nHi [Name],\n\nAttached is our quotation [No.] for [qty] pcs, FOB [port], valid until [date]. It includes [test/certification] and [packaging].\n\nHappy to adjust the configuration or quantity tier if needed.\n\nBest,\n[Name]'},
  {'name':'6. 样品跟进','body':'Subject: Sample [SKU] — delivered [date]\n\nHi [Name],\n\nDHL shows the sample was delivered on [date]. Photos and dimensions are attached. Could you share your comments on quality, color and packaging by [date]?\n\nIf approved, I can hold the quoted price until [date].\n\nBest,\n[Name]'},
  {'name':'7. 价格异议','body':'Subject: Re: price — two ways to reach your target\n\nHi [Name],\n\nI understand the target. At the current spec, [price] reflects [material/test/packaging]. We can reach [target] by:\n1) increasing quantity to [qty]\n2) simplifying [packaging/configuration]\n\nWhich direction works better?\n\nBest,\n[Name]'},
  {'name':'8. 订单确认/定金','body':'Subject: PI [No.] — please confirm and arrange deposit\n\nHi [Name],\n\nAttached is PI [No.] for [amount], [Incoterm], ETD [date]. Please confirm the buyer name, consignee and payment terms; deposit is due by [date] to hold the production slot.\n\nBest,\n[Name]'},
  {'name':'9. 延期/致歉','body':'Subject: [Order] — revised schedule and options\n\nHi [Name],\n\nWe found a [dye/material] delay that affects [qty]. We can:\n1) ship [qty] on [date], balance on [date]\n2) air-freight [qty] at our cost\n\nWe recommend option 1 to protect your launch. Please confirm.\n\nBest,\n[Name]'},
  {'name':'10. 索赔首响','body':'Subject: Re: claim [Order] — received, investigating\n\nHi [Name],\n\nWe are sorry to hear this. We have opened case [No.] and need: photos of the cartons/goods, container no., quantity affected and the claim amount. We will revert with findings within [2] business days.\n\nBest,\n[Name]'},
 ],
 kpis=['打开率','回复率','回复→询盘','询盘→报价'],
 source_refs=['第二章 获客渠道','第五章 网络询盘回复']
)

skill(
 id='quote-margin', name='报价利润', category='product',
 trigger='客户询价、改价、数量变化、运费/汇率变化、审批',
 purpose='用确定性公式算清成本、换汇、毛利和报价，不靠感觉。',
 inputs=['EXW/产品成本','包装/印刷','国内运费/报关','海运费/保险','关税/目的港','银行费/佣金','汇率/换汇目标','数量/梯度','目标毛利','贸易术语/付款'],
 steps=[
  {'title':'成本完整性','actions':['逐项列成本：EXW、包装、印刷、测试、模具、打样、国内运输、报关、海运/空运、保险、关税、目的港、银行费、佣金','DDP 必须含关税/增值税/目的港费用；缺数据不报 DDP','特殊测试/包材/模具单列'],'output':'成本表'},
  {'title':'贸易术语','actions':['EXW/FOB/CIF/CFR/DAP/DDP 的费用边界','FOB 含港前；CIF 含海运+保险；DDP 含目的港+税','确认目的港/柜型/运费有效期'],'output':'条款与费用边界'},
  {'title':'算价','actions':['总成本 = 各项成本之和','报价 = 总成本 ÷ (1 − 目标毛利率)','毛利率 = (报价 − 总成本) ÷ 报价','换汇 = 人民币成本 ÷ 美元报价；按公司红线校验','汇率/运费取当日有效值，报价单写有效期'],'output':'成本/报价/毛利/换汇'},
  {'title':'客户与数量','actions':['按客户类型/数量梯度定价','MOQ 避免尾箱；大数量/低毛利走审批','市场热卖/尖刀产品低毛利；专利/独家合理高毛利'],'output':'价格带 + 降配方案'},
  {'title':'报价单','actions':['材质/尺寸/单价单位/箱规/MOQ/交期/有效期/贸易术语','测试/认证/特殊功能标注','保存成本版/客户版/图片，按日期+项目命名'],'output':'报价单 + 审批记录'},
 ],
 red_flags=['漏运费/保险/关税/测试/模具，先报“大概价”','DDP 没算目的港/税','汇率过期或换汇超红线','数量梯度与工厂 MOQ 冲突，产生尾箱','未经审批给折扣/账期'],
 outputs=['成本表','报价/毛利/换汇','价格带','报价单'],
 calculator='quote-margin',
 tables=[
  {'title':'成本项','columns':['成本项','说明'],'rows':[
   ['EXW','工厂出厂价'],
   ['包装/印刷','彩盒/吊牌/条码/警告语'],
   ['测试/认证','按客户/市场，单列'],
   ['模具/打样','一次性费用，按订单分摊'],
   ['国内/报关','拖车/报关/港杂'],
   ['海运/保险','按 CBM/柜型/目的港'],
   ['关税/目的港','DDP 必含'],
   ['银行/佣金','按付款方式/客户'],
  ]},
  {'title':'报价公式','columns':['指标','公式'],'rows':[
   ['总成本','各项成本之和'],
   ['报价','总成本 ÷ (1 − 目标毛利率)'],
   ['毛利率','(报价 − 总成本) ÷ 报价'],
   ['换汇','人民币成本 ÷ 美元报价'],
  ]},
 ],
 kpis=['毛利率','换汇率','报价修改率','报价→订单'],
 source_refs=['第五章 报价流程和技巧']
)

skill(
 id='docs-expert', name='单证专家', category='order',
 trigger='订单确认、出货、订舱、报关、结汇、客户要单据',
 purpose='从同一订单快照生成 CI/PL/Booking/报关单，逐字段校验，避免单证不符和收款风险。',
 inputs=['合同/PO','订单/报价','买方/收货人/通知人','贸易术语/港口','付款方式','品名/HS/数量/金额','箱数/毛净重/体积','船期/货代','监管条件'],
 steps=[
  {'title':'选单据','actions':['PI/CI/PL/Booking/报关单/CO/BL','按贸易术语/付款方式/目的国决定','客户有模板用客户模板'],'output':'单证清单'},
  {'title':'取数','actions':['只从订单快照取数，不手工另起一份','买方/收货人/通知人/合同号/发票号/金额一致','品名/HS/数量/单价/总价/币种一致'],'output':'字段映射'},
  {'title':'校验','actions':['CI 总价=Σ行；PL 不出现价格；箱数=数量/每箱','Incoterm/港口/付款方式/账期一致','HS/品名/监管条件/原产地完整','毛重/净重/体积关系合理'],'output':'校验报告'},
  {'title':'审批与签发','actions':['PI/CI/PL/Booking/CO 签发前人工确认','金额/收款账户/抬头变更必须审批','归档 PDF + 字段 JSON + 校验结果'],'output':'签发版 + 归档'},
 ],
 red_flags=['PL 出现单价/总价','CI 金额与订单/信用证不一致','买方/收货人/通知人混用','HS/品名/监管条件缺失','未收款/未审批就放单放货'],
 outputs=['CI','PL','Booking','报关单','校验报告'],
 tables=[
  {'title':'CI 商业发票字段','columns':['字段','校验'],'rows':[
   ['买方/地址','与合同一致'],
   ['发票号/日期','唯一、可追溯'],
   ['品名/HS','与报关一致'],
   ['数量/单价/总价','总价=Σ行'],
   ['Incoterm/港口','与订单一致'],
   ['付款方式','与合同一致'],
   ['原产地','完整'],
  ]},
  {'title':'PL 装箱单字段','columns':['字段','校验'],'rows':[
   ['箱号/箱数','连续、与订单一致'],
   ['每箱数量','数量=箱数×每箱'],
   ['毛重/净重','合理、与提单一致'],
   ['体积/CBM','与装柜一致'],
   ['唛头','与客户/货代一致'],
   ['价格','禁止出现'],
  ]},
  {'title':'Booking 订舱字段','columns':['字段','校验'],'rows':[
   ['SO/船司','有效'],
   ['起运港/目的港','与订单一致'],
   ['柜型/柜量','与装柜计划一致'],
   ['ETD/ETA','与客户交期匹配'],
   ['截单/截关','倒排装柜/报关'],
   ['货代/联系人','有效'],
  ]},
  {'title':'报关单字段','columns':['字段','校验'],'rows':[
   ['境内发货人/境外收货人','与合同/提单一致'],
   ['HS/品名/规格/数量','与CI/PL一致'],
   ['成交方式/运费/保费','与Incoterm一致'],
   ['原产地/最终目的国','完整'],
   ['监管条件/许可证','按HS核查'],
   ['申报要素','完整'],
  ]},
 ],
 kpis=['单证差错率','退单率','截关延误','放单合规'],
 templates=[
  {'name':'CI 商业发票（字段骨架）','body':'COMMERCIAL INVOICE\nInvoice No.: [ ]  Date: [ ]\nSeller: [ ]\nBuyer: [ ]\nConsignee: [ ]\nNotify: [ ]\nContract/PO: [ ]\nIncoterm: [ ]  Port of loading: [ ]  Port of discharge: [ ]\nMarks & Nos.: [ ]\nDescription / HS Code / Qty / Unit Price / Amount\n[ ]\nTotal: [ ]  Currency: [ ]\nPayment: [ ]\nOrigin: [ ]\nSignature & Stamp: [ ]'},
  {'name':'PL 装箱单（字段骨架）','body':'PACKING LIST\nInvoice No.: [ ]  Date: [ ]\nBuyer: [ ]\nMarks & Nos.: [ ]\nCtn No. / No. of Ctns / Qty per Ctn / Total Qty / N.W. / G.W. / Meas.\n[ ]\nTotal Ctns: [ ]  Total N.W.: [ ]  Total G.W.: [ ]  Total CBM: [ ]\nNote: no prices on packing list.\nSignature & Stamp: [ ]'},
  {'name':'Booking 订舱（字段骨架）','body':'BOOKING REQUEST\nShipper: [ ]\nConsignee: [ ]\nNotify: [ ]\nPOL: [ ]  POD: [ ]\nContainer: [ ] x 20GP / 40GP / 40HQ\nCommodity: [ ]  HS: [ ]\nCargo ready date: [ ]  ETD: [ ]\nGross weight: [ ]  CBM: [ ]\nIncoterm: [ ]  Freight: prepaid/collect\nSpecial: fumigation / inspection / dangerous goods\nForwarder: [ ]'},
  {'name':'报关单（字段骨架）','body':'中华人民共和国海关出口货物报关单\n境内发货人: [ ]  境外收货人: [ ]\n合同号: [ ]  发票号: [ ]  提单号: [ ]\n出境关别: [ ]  出口日期: [ ]  申报日期: [ ]\n运输方式: [ ]  运输工具: [ ]  航次: [ ]\n贸易方式: [ ]  征免性质: [ ]  结汇方式: [ ]\n许可证号: [ ]  运抵国: [ ]  指运港: [ ]\n商品编号/品名/规格/数量/单价/总价/币制/原产地\n[ ]\n申报要素: [ ]\n随附单证: [ ]'},
 ],
 source_refs=['第六章 单证物流']
)

skill(
 id='workflow-expert', name='流程专家', category='order',
 trigger='新客户/新订单/异常，需要判断现在在哪一步、下一步是什么、谁负责',
 purpose='把十站外贸流程变成状态机：每一步有输入、输出、责任人和闸门，不跳步。',
 inputs=['客户/商机','询盘/报价','样品/订单','生产/验货','单证/船务','付款/索赔'],
 steps=[
  {'title':'定位当前站','actions':['Enquiry → Quote → Sample → Order → Production → Documents → Container → Port → Warehouse/Store','用证据判断，不靠“感觉已经到这步”'],'output':'当前站 + 证据'},
  {'title':'检查闸门','actions':['报价前：需求/成本/审批','样品前：规格/设计/费用','订单前：价格/条款/授信','生产前：签样/物料/测试','出运前：验货/单证/收款','放单前：到款/审批'],'output':'闸门通过/阻塞'},
  {'title':'分配下一步','actions':['明确动作/责任人/截止时间','异常升级到主管/总监/财务/风控','写事件日志'],'output':'下一步任务'},
 ],
 red_flags=['跳步：没报价就寄样、没签样就生产、没验货就装柜','状态靠口头，系统无记录','异常没有责任人和截止时间','订单/单证/付款信息不一致'],
 outputs=['状态卡','闸门清单','下一步任务'],
 tables=[
  {'title':'十站与闸门','columns':['站','核心输出','闸门'],'rows':[
   ['Enquiry','询盘分级/需求','客户真实/品类匹配'],
   ['Quote','报价版本','成本完整/毛利审批'],
   ['Sample','样品确认','规格/设计/费用'],
   ['Order','PI/PO','价格/条款/授信'],
   ['Production','产前/生产','签样/物料/测试'],
   ['Documents','CI/PL/Booking','字段校验/审批'],
   ['Container','装柜/VGM','柜型/重量/照片'],
   ['Port','报关/放行','报关/到款/放单'],
   ['Warehouse','到仓/上架','收货/破损'],
   ['Store','销售/复购','动销/反馈'],
  ]},
 ],
 kpis=['流程准时率','跳步率','异常关闭时间'],
 source_refs=['第五章/第六章 全流程']
)

skill(
 id='printing', name='印刷品', category='product',
 trigger='彩盒/吊牌/贴纸/说明书/展示架/条码/警告语',
 purpose='把 artwork 变成可印刷、可扫码、可合规的包装，不因版本/颜色/条码错导致返工。',
 inputs=['Artwork/AI/PDF','刀版/dieline','材质/克重/工艺','颜色/Pantone','条码/GTIN','警告语/认证标志','版本/数量/交期'],
 steps=[
  {'title':'Brief 与版本','actions':['SKU/版本号/语言/市场/数量','材质/克重/印刷方式/表面处理','刀版/尺寸/出血/安全线','客户/品牌规范'],'output':'印刷 brief'},
  {'title':'Preflight','actions':['字体转曲/图片 300dpi/CMYK/出血 3mm','刀版线与视觉线分层','条码/二维码等级/静区','警告语/认证标志/回收标志完整'],'output':'Preflight 报告'},
  {'title':'打样/色稿','actions':['数码稿/色稿/白样/刀模样','Pantone/色差 ΔE 确认','客户签样后再大货'],'output':'签样'},
  {'title':'大货与 QC','actions':['首件确认/颜色/套印/刀位/条码扫码','数量/混款/包装/唛头','留样/照片/报告'],'output':'验货报告 + 留样'},
 ],
 red_flags=['RGB/未转曲/图片低清','无出血/刀版错/条码不可扫','警告语/认证标志缺失或错误','客户未签样就大货','版本混用/混款'],
 outputs=['印刷 brief','Preflight','签样','验货报告'],
 tables=[
  {'title':'印刷检查表','columns':['项目','检查'],'rows':[
   ['文件','AI/PDF、字体转曲、300dpi、CMYK'],
   ['刀版','尺寸/出血/安全线/刀位'],
   ['颜色','Pantone/色差/签样'],
   ['条码','GTIN/等级/静区/扫码'],
   ['法规','警告语/认证/回收标志'],
   ['版本','SKU/语言/市场/版本号'],
  ]},
 ],
 kpis=['印刷返工率','条码扫码失败','签样一致率'],
 source_refs=['第五章 印刷品知识/下单流程']
)

skill(
 id='container-loading', name='装柜专家', category='order',
 trigger='出货前算柜、装柜、拼柜、VGM、装柜异常',
 purpose='用箱规/CBM/重量算柜型、装柜方案和 VGM，避免超重/亏柜/货损。',
 inputs=['箱数/箱规/单箱毛重','产品数量/是否可叠','柜型/目的港','装柜地点/时间','是否拼柜','VGM/限重'],
 steps=[
  {'title':'算 CBM/重量','actions':['CBM = 长×宽×高×箱数 / 1,000,000','总毛重 = 单箱毛重×箱数','净重/体积/托盘尺寸','留 5–10% 余量'],'output':'CBM/重量表'},
  {'title':'选柜型','actions':['20GP 约 28 CBM/21t；40GP 约 58 CBM/24.5t；40HQ 约 68 CBM/26t','按目的港/船司限重调整','亏柜/超重时改柜型或拼柜'],'output':'柜型建议'},
  {'title':'装柜方案','actions':['重货在下/轻货在上；标签朝外','混装 SKU 分区/隔板/缠绕膜','门口留查验/卸货空间','易碎/防潮/防倒'],'output':'装柜图/顺序'},
  {'title':'现场与 VGM','actions':['拍照：空柜/半柜/满柜/关门/封条','记录柜号/封条号/VGM/重量','监装/异常（破损/雨淋/少装）','单证与提单一致'],'output':'装柜报告 + 照片'},
 ],
 red_flags=['超重/超柜门尺寸/未算托盘','混装无隔板/重压轻','封条/柜号未记录','VGM 与实际重量不符','雨天/潮湿未处理'],
 outputs=['CBM/重量','柜型','装柜图','VGM/照片'],
 calculator='container-loading',
 tables=[
  {'title':'常用柜型','columns':['柜型','容积','配货毛重'],'rows':[
   ['20GP','约 28 CBM','不超过 21 t'],
   ['40GP','约 58 CBM','不超过 24.5 t'],
   ['40HQ','约 68 CBM','不超过 26 t'],
  ]},
 ],
 kpis=['装载率','超重/亏柜','装柜货损','VGM 差错'],
 source_refs=['第一章 集装箱知识']
)

# 关键参考表（只放在对应 skill）
TABLES={
 'testing-certification': [
  {'title':'产品测试矩阵（按品类）','columns':['品类','关键测试 / 标准'],'rows':[
   ['毛绒 / 面料','EN71-1/2/3、PSA、铅/镉/有机锡、15PAHs、SCCP、邻苯、偶氮、致癌染料、色牢度、纤维成分、洗标、接缝强力、甲醛、REACH SVHC、PCP/DMFu、包装废弃物、GRS；客户专有咬合测试'],
   ['胶类 / 乳胶','上述 + EN71-12 亚硝胺（乳胶类很难通过）'],
   ['窝垫 / 面料','上述 + BS5852（英国纺织品类必过）'],
   ['猫台 / 猫爬架','EN71/PSA、重金属、PAHs、邻苯、SCCP、有机锡、偶氮、甲醛、EN717-1、纤维、包装、REACH；猫抓 100 次/500g；10° 倾斜/1.5 倍载重不翻倒'],
   ['电子','PAHS、镉、POPS、SCCP、可触及金属镍、跌落、ROHS、EMC、EN71、电池指令、EN60086、SDS、EN60825'],
  ]},
  {'title':'常见认证/标志（定义级，适用性另判）','columns':['标志','说明'],'rows':[
   ['CE','欧盟符合性标志；DoC + 技术文件；不是“一张证书”；按适用指令/标准确认'],
   ['UKCA','英国市场标志；脱欧后与 CE 并行/替代，按最新英国法规确认'],
   ['UL / CUL','北美安全认证；UL 美国、CUL 加拿大'],
   ['CB','IEC 电工产品合格测试与认证体系，减少多国重复测试'],
   ['GS','德国产品安全认证，基于 EN/DIN，自愿性'],
   ['EMC','电磁兼容；欧盟 CE 常需'],
   ['GCC','海湾合作委员会符合性标志'],
   ['KC','韩国电气用品安全认证'],
   ['INMETRO','巴西强制认证'],
   ['SAA / RCM','澳大利亚电气安全 / RCM 合规标志'],
   ['PSE','日本电气用品安全法'],
   ['FDA','美国食品药品管理局；食品接触/医疗等适用'],
   ['RoHS','欧盟限制有害物质指令'],
   ['LFGB','德国食品/日用品法；食品接触材料'],
   ['ISO9001 / ISO14001','质量 / 环境管理体系'],
  ]},
 ],
 'factory-audit': {'title':'验厂类型与等级','columns':['类型','范围','等级 / 有效期'],'rows':[
  ['BSCI','社会责任 / 人权','A/B 约 2 年，C/D 约 1 年，E 不可接受；公司常见 C，客户通常接受'],
  ['Sedex','社会责任','黑/红/橙/绿；橙色通常可合作'],
  ['ISO14001','环境','按证书有效期'],
  ['FSC / GRS / Oeko-tex','森林 / 材料 / 纺织','按证书或交易证书'],
  ['C-TPAT / GSV','反恐 / 供应链安全','按客户/平台要求'],
  ['品质审核','质量体系 / 过程 / 实验室','按客户要求，常与 ISO9001 一起看'],
 ]},
 'quote-review': {'title':'数量梯度（按品类）','columns':['品类','梯度'],'rows':[
  ['狗窝 / 猫台','100–300 / 300–500 / 500–1000 / 1000+'],
  ['玩具','1440–5000 / 5000–10000 / 10000+'],
  ['服饰','720–1440 / 1440–3000 / 3000+（单尺寸）'],
  ['猫砂','按整柜 MOQ'],
  ['电子 / 铁笼','按工厂 MOQ'],
 ]},
 'inspection': {'title':'验货类型','columns':['类型','阶段','说明'],'rows':[
  ['DUPRO','中期','面料/颜色/进度'],
  ['PSI','尾期','出货前质量'],
  ['AI-2','客户验货','我方 QC 陪验'],
  ['AI-3','第三方验货','通常提前 1 周申请'],
 ]},
 'payment-risk': {'title':'常用付款方式','columns':['方式','全称','要点'],'rows':[
  ['T/T','电汇','前 T/T 定金 + 出货前尾款；或见提单复印件付尾款'],
  ['D/P','付款交单','即期/远期，买方付款后放单'],
  ['D/A','承兑交单','买方承兑后放单，风险高'],
  ['L/C','信用证','即期/远期，单据必须严格相符'],
 ]},
}
for _s in S:
    if _s['id'] in TABLES:
        v=TABLES[_s['id']]
        _s['tables']=v if isinstance(v,list) else [v]

# write JSON
data={'version':'1.0','source':'前外贸业务岗位操作手册（匿名化整理）','disclaimer':'内部操作经验，具体参数以公司现行制度、客户合同、目的国法规和认证机构意见为准。','categories':CATS,'skills':S}
(ROOT/'playbook.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')

# markdown overview
md=['# 外贸业务 Playbook（匿名化）','',f"> {data['disclaimer']}",'']
for c in CATS:
    md.append(f"## {c['name']}")
    for s in [x for x in S if x['category']==c['id']]:
        md.append(f"### {s['name']}\n- 触发：{s['trigger']}\n- 目的：{s['purpose']}\n- 输出：{', '.join(s['outputs'])}\n")
(ROOT/'PLAYBOOK.md').write_text('\n'.join(md),encoding='utf-8')

# skill files
for s in S:
    d=SK/s['id']; d.mkdir(parents=True,exist_ok=True)
    lines=['---',f"name: {s['id']}",f"description: {s['name']} — {s['purpose'][:80]}",'---','',f"# {s['name']}",'',f"**触发**：{s['trigger']}",'',f"**目的**：{s['purpose']}",'','## 输入','']
    lines += [f'- {x}' for x in s['inputs']]
    lines += ['','## 步骤','']
    for i,st in enumerate(s['steps'],1):
        lines.append(f"### {i}. {st['title']}")
        lines += [f"- {a}" for a in st['actions']]
        if st.get('output'): lines.append(f"- 输出：{st['output']}")
        if st.get('sla'): lines.append(f"- SLA：{st['sla']}")
        lines.append('')
    if s.get('tables'):
        for tb in s['tables']:
            lines += [f"## {tb['title']}",'','| ' + ' | '.join(tb['columns']) + ' |','|' + '|'.join(['---']*len(tb['columns'])) + '|']
            lines += ['| ' + ' | '.join(str(c) for c in r) + ' |' for r in tb['rows']]
            lines.append('')
    lines += ['## 红线','']+[f'- {x}' for x in s['red_flags']]
    lines += ['','## 输出','']+[f'- {x}' for x in s['outputs']]
    lines += ['','## Agent 行为','',f"当用户触发「{s['trigger']}」时：先收集上述输入；按步骤逐项检查；缺信息先问，不编造；发现红线立即提示；最终输出上述交付物，并标注需要人工确认的节点。",'']
    if s.get('templates'):
        lines += ['## 模板','']
        for t in s['templates']:
            lines += [f"### {t['name']}",'```',t['body'],'```','']
    lines += ['## 来源',f"- {data['source']}；{'; '.join(s['source_refs'])}",'']
    (d/'SKILL.md').write_text('\n'.join(lines),encoding='utf-8')

(ROOT/'summary.json').write_text(json.dumps({'skills':len(S),'categories':len(CATS),'names':[s['name'] for s in S]},ensure_ascii=False,indent=2),encoding='utf-8')
print('skills',len(S),'files',len(list(SK.glob('*/SKILL.md'))))
