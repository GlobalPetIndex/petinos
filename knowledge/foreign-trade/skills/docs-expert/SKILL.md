---
name: docs-expert
description: 单证专家 — 从同一订单快照生成 CI/PL/Booking/报关单，逐字段校验，避免单证不符和收款风险。
---

# 单证专家

**触发**：订单确认、出货、订舱、报关、结汇、客户要单据

**目的**：从同一订单快照生成 CI/PL/Booking/报关单，逐字段校验，避免单证不符和收款风险。

## 输入

- 合同/PO
- 订单/报价
- 买方/收货人/通知人
- 贸易术语/港口
- 付款方式
- 品名/HS/数量/金额
- 箱数/毛净重/体积
- 船期/货代
- 监管条件

## 步骤

### 1. 选单据
- PI/CI/PL/Booking/报关单/CO/BL
- 按贸易术语/付款方式/目的国决定
- 客户有模板用客户模板
- 输出：单证清单

### 2. 取数
- 只从订单快照取数，不手工另起一份
- 买方/收货人/通知人/合同号/发票号/金额一致
- 品名/HS/数量/单价/总价/币种一致
- 输出：字段映射

### 3. 校验
- CI 总价=Σ行；PL 不出现价格；箱数=数量/每箱
- Incoterm/港口/付款方式/账期一致
- HS/品名/监管条件/原产地完整
- 毛重/净重/体积关系合理
- 输出：校验报告

### 4. 审批与签发
- PI/CI/PL/Booking/CO 签发前人工确认
- 金额/收款账户/抬头变更必须审批
- 归档 PDF + 字段 JSON + 校验结果
- 输出：签发版 + 归档

## CI 商业发票字段

| 字段 | 校验 |
|---|---|
| 买方/地址 | 与合同一致 |
| 发票号/日期 | 唯一、可追溯 |
| 品名/HS | 与报关一致 |
| 数量/单价/总价 | 总价=Σ行 |
| Incoterm/港口 | 与订单一致 |
| 付款方式 | 与合同一致 |
| 原产地 | 完整 |

## PL 装箱单字段

| 字段 | 校验 |
|---|---|
| 箱号/箱数 | 连续、与订单一致 |
| 每箱数量 | 数量=箱数×每箱 |
| 毛重/净重 | 合理、与提单一致 |
| 体积/CBM | 与装柜一致 |
| 唛头 | 与客户/货代一致 |
| 价格 | 禁止出现 |

## Booking 订舱字段

| 字段 | 校验 |
|---|---|
| SO/船司 | 有效 |
| 起运港/目的港 | 与订单一致 |
| 柜型/柜量 | 与装柜计划一致 |
| ETD/ETA | 与客户交期匹配 |
| 截单/截关 | 倒排装柜/报关 |
| 货代/联系人 | 有效 |

## 报关单字段

| 字段 | 校验 |
|---|---|
| 境内发货人/境外收货人 | 与合同/提单一致 |
| HS/品名/规格/数量 | 与CI/PL一致 |
| 成交方式/运费/保费 | 与Incoterm一致 |
| 原产地/最终目的国 | 完整 |
| 监管条件/许可证 | 按HS核查 |
| 申报要素 | 完整 |

## 红线

- PL 出现单价/总价
- CI 金额与订单/信用证不一致
- 买方/收货人/通知人混用
- HS/品名/监管条件缺失
- 未收款/未审批就放单放货

## 输出

- CI
- PL
- Booking
- 报关单
- 校验报告

## Agent 行为

当用户触发「订单确认、出货、订舱、报关、结汇、客户要单据」时：先收集上述输入；按步骤逐项检查；缺信息先问，不编造；发现红线立即提示；最终输出上述交付物，并标注需要人工确认的节点。

## 模板

### CI 商业发票（字段骨架）
```
COMMERCIAL INVOICE
Invoice No.: [ ]  Date: [ ]
Seller: [ ]
Buyer: [ ]
Consignee: [ ]
Notify: [ ]
Contract/PO: [ ]
Incoterm: [ ]  Port of loading: [ ]  Port of discharge: [ ]
Marks & Nos.: [ ]
Description / HS Code / Qty / Unit Price / Amount
[ ]
Total: [ ]  Currency: [ ]
Payment: [ ]
Origin: [ ]
Signature & Stamp: [ ]
```

### PL 装箱单（字段骨架）
```
PACKING LIST
Invoice No.: [ ]  Date: [ ]
Buyer: [ ]
Marks & Nos.: [ ]
Ctn No. / No. of Ctns / Qty per Ctn / Total Qty / N.W. / G.W. / Meas.
[ ]
Total Ctns: [ ]  Total N.W.: [ ]  Total G.W.: [ ]  Total CBM: [ ]
Note: no prices on packing list.
Signature & Stamp: [ ]
```

### Booking 订舱（字段骨架）
```
BOOKING REQUEST
Shipper: [ ]
Consignee: [ ]
Notify: [ ]
POL: [ ]  POD: [ ]
Container: [ ] x 20GP / 40GP / 40HQ
Commodity: [ ]  HS: [ ]
Cargo ready date: [ ]  ETD: [ ]
Gross weight: [ ]  CBM: [ ]
Incoterm: [ ]  Freight: prepaid/collect
Special: fumigation / inspection / dangerous goods
Forwarder: [ ]
```

### 报关单（字段骨架）
```
中华人民共和国海关出口货物报关单
境内发货人: [ ]  境外收货人: [ ]
合同号: [ ]  发票号: [ ]  提单号: [ ]
出境关别: [ ]  出口日期: [ ]  申报日期: [ ]
运输方式: [ ]  运输工具: [ ]  航次: [ ]
贸易方式: [ ]  征免性质: [ ]  结汇方式: [ ]
许可证号: [ ]  运抵国: [ ]  指运港: [ ]
商品编号/品名/规格/数量/单价/总价/币制/原产地
[ ]
申报要素: [ ]
随附单证: [ ]
```

## 来源
- 前外贸业务岗位操作手册（匿名化整理）；第六章 单证物流
