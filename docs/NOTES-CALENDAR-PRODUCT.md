# 笔记 / 日程 / 商品中台（本地离线）

## 1. 笔记

表：`petinos.notes`

- 标题、正文（Markdown/纯文本）、标签；
- 关联 `company_id / quote_id / order_id`；
- 置顶、创建人、更新时间；
- 本地 Postgres 存储，离线可用；
- API：`GET/POST /api/notes`、`GET/PUT/DELETE /api/notes/:id`。

UI：左侧「笔记」；卡片列表，点击编辑；支持搜索。

## 2. 日程

表：`petinos.calendar_events`

- 标题、开始/结束、全天、类型（meeting/call/deadline/trade_show/task/other）；
- 关联客户/报价/订单；
- 提前提醒分钟数（后续接通知）；
- API：`GET/POST /api/calendar`、`PUT/DELETE /api/calendar/:id`。

UI：左侧「日程」；月历 + 接下来列表；点日期新建，点事件编辑。

## 3. 商品中台

表：

| 表 | 用途 |
|---|---|
| `products` | 现货 SKU、成本、库存、占用、仓库、MOQ、交期 |
| `oem_projects` | OEM 项目、客户、阶段、目标价、MOQ、交期 |
| `catalogs` | 目录册/报价单导入批次 |
| `catalog_items` | 导入行（SKU/名称/规格/价格/MOQ/箱规） |

UI：左侧「商品中台」

- 现货库存：在库/占用/可用/成本/仓库；
- OEM 项目：brief → design → sample → quote → pab → production；
- 目录册/报价单导入记录；
- 新增/编辑现货、创建 OEM、导入 Excel/CSV。

## 4. 目录册/报价单导入

支持：`.xlsx / .xls / .csv`，最大 15MB，最多 5,000 行。

流程：

```
浏览器选文件 → 本地 Python/pandas 解析 → 预览前 8 行
→ 确认导入 → catalogs + catalog_items 落库
```

自动识别列：

`SKU/货号/款式号`、`产品名/品名/description`、`规格`、`单价/报价`、`币种`、`MOQ`、`箱规`、`图片`。

原始文件不落盘，只保存解析行；避免目录册文件占用/泄露。

## 5. 离线部署

当前所有模块只依赖：

- 本机 Node BFF；
- 本地 Postgres（`127.0.0.1:55432`）；
- 本地 Python/pandas（导入）；
- 本地文件/浏览器。

不依赖云即可使用；云同步/对象存储作为后续 T16。

## 6. 验收

```bash
cd app
./tests/notes-calendar.sh   # NOTES CALENDAR OK
./tests/product-hub.sh      # PRODUCT HUB OK
```
