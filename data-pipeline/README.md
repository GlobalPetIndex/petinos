# PetInOS Data Pipeline

把 52 个 GPI / 展会 / 工商 / 目录 / 零售商表格，清洗成可导入 GPI 和 PetInOS 的企业主数据。

## 运行

```bash
cd ~/Documents/Harness/petinos/data-pipeline
python3 pipeline.py
```

纯本地处理，不访问网络。

## 输出

| 文件 | 用途 |
|---|---|
| `processed/companies_master.csv` | 98,289 家去重公司 |
| `processed/companies_sources.csv` | 153,629 条来源记录 + 回链 |
| `processed/contacts.csv` | 95,258 条联系人（受限） |
| `processed/brands.csv` | 3,381 个品牌 |
| `processed/retailers.csv` | 54,384 家零售商 |
| `processed/country_profiles.csv` | 78 个国家档案 |
| `processed/gpi_import_ready.xlsx` | GPI 导入模板格式 |
| `processed/gpi_cleaned_review.xlsx` | 5,000 家人工复核样本 |
| `processed/petinos_companies.db` | SQLite 数据库 |
| `reports/quality_report.md` | 数据质量报告 |
| `reports/DATA-DICTIONARY.md` | 字段/口径/去重规则 |

## 处理链路

```
52 个表格
  → 文件级 inventory（sheet/列/行数/编码）
  → 15 个适配器（37国、广交会、亚宠展、PetFairAsia、PetTradeShow、GEO、工商导出、供应商、零售商…）
  → 字段归一（国家/类型/品类/网站/邮箱/电话/年份）
  → 去重（域名 / 邮箱 / 名称+国家 / 电话阈值）
  → 主表 + 来源表 + 联系人 + 品牌 + 国家档案
  → 质量报告 + 复核工作簿
```

## 关键数字

- 输入文件：52
- 原始公司记录：153,629
- 去重后公司：98,289
- 品牌：3,381
- 联系人/联系方式：95,258
- 国家档案：78
- 国家覆盖：66
- 主要国家：中国 25,914 / 英国 17,365 / 美国 14,468 / 法国 5,817 / 意大利 3,885
- 类型：零售 54,384 / 制造 25,411 / 未知 15,087 / 分销 1,764 / 品牌 911

## 注意

- 联系人/邮箱/电话在 `contacts.csv`，不要进公开索引。
- `爱企查` 的 xls 文件损坏，未解析；见质量报告。
- 品类覆盖率 18.3%，大量零售商没有产品品类，不建议用 `business_type` 冒充品类。
- 去重是启发式，重要客户请抽查。

## 下一步

- 把 `companies_master.csv` 导入 PetInOS `gpi_index`，用 98k 数据替 6 家 mock；
- 把 `contacts.csv` 放到受限表，按 GPI 解锁权益走 REST；
- 人工抽检 5,000 家，修正高价值客户的国家/官网/类型。
