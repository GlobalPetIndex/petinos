# PetIn 样式移植（商品中台 / 报价单 / 单证）

## 源

现有 `/opt/petinos/frontend/app/w/w.css` + `w-app.css`。

设计 token：

```css
--ink:#1a2118; --ink-2:#2f3a30; --muted:#6b7568; --muted-2:#98a094;
--line:#e4e6dd; --line-soft:#eef0e8;
--cream:#fdfaf4; --sand:#f5eee3; --sand-2:#ece2d2;
--green:#245c3f; --green-deep:#163d2a; --green-soft:#3d7a55;
```

组件：

- 白色 sidebar + 租户切换；
- `.card` / `.card-h`；
- `.kpi`；
- `.tbl`（紧凑表头/行）；
- `.sheet`（右侧抽屉）；
- `.fld` / `.frm`（表单）；
- `.btn-dark` / `.tagc` / `.doctypes`。

## 移植原则

不直接复制 React 组件，只移植：

1. 颜色/字体/间距 token；
2. 卡片、KPI、表格、抽屉、表单的视觉；
3. 商品中台、报价、单证页面的布局；
4. 现有的白底/奶油底/深绿主色。

## 页面映射

| 现有 PetIn | PetInOS 页面 |
|---|---|
| 商品/供应商 | 商品中台（现货/OEM） |
| 报价单 | 报价详情/报价单 |
| 单证/单据 | 单证专家/PDF |
| 工作台 | 首页/笔记/日程 |

## 步骤

1. 把 token 替换到 `app.css`（先加主题 class，避免一次性破坏）；
2. 商品中台表格/卡片改用 `.tbl/.card/.kpi`；
3. 报价详情右侧审批/价格用 `.sheet`；
4. 单证 PDF 预览/字段用 `.fld`；
5. 截图对比；
6. 通过后再移除旧样式。
