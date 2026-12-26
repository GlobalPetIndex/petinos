#!/usr/bin/env python3
"""解析目录册/报价单 Excel/CSV，输出标准化行。仅本地运行。"""
import json, sys, re
from pathlib import Path
import pandas as pd

path=Path(sys.argv[1]); kind=sys.argv[2] if len(sys.argv)>2 else 'catalog'
if path.suffix.lower() in ('.xlsx','.xls'):
    df=pd.read_excel(path, dtype=str)
elif path.suffix.lower()=='.csv':
    df=pd.read_csv(path, dtype=str, encoding='utf-8-sig')
else:
    raise SystemExit('unsupported')
df=df.fillna('')
cols=[str(c).strip() for c in df.columns]
def pick(aliases):
    for i,c in enumerate(cols):
        low=c.lower().replace(' ','').replace('_','').replace('-','')
        for a in aliases:
            if a in low: return i
    return -1
idx={
 'sku':pick(['sku','货号','款式号','itemno','itemcode','产品编号','产品代码']),
 'name':pick(['productname','产品名称','品名','description','名称','product']),
 'spec':pick(['规格','尺寸','spec','size']),
 'price':pick(['单价','报价','price','unitprice','fobprice']),
 'currency':pick(['币种','currency']),
 'moq':pick(['moq','起订','最小起订']),
 'carton':pick(['箱规','carton','装箱']),
 'image':pick(['图片','image','photo']),
 'material':pick(['材质','material']),
}
def val(row,key):
    i=idx.get(key,-1)
    if i<0 or i>=len(row): return ''
    return str(row.iloc[i]).strip()
rows=[]; warnings=[]
for _,r in df.iterrows():
    raw={cols[i]:str(r.iloc[i]).strip() for i in range(min(len(cols),len(r)))}
    sku=val(r,'sku'); name=val(r,'name')
    if not sku and not name: continue
    price=val(r,'price'); price=re.sub(r'[^0-9.\-]','',price)
    moq=re.sub(r'[^0-9]','',val(r,'moq'))
    rows.append({'sku':sku,'name':name,'spec':val(r,'spec'),'price':float(price) if price else None,
                 'currency':val(r,'currency') or 'USD','moq':int(moq) if moq else None,
                 'carton':val(r,'carton'),'image_url':val(r,'image'),'raw':raw})
    if len(rows)>=5000: warnings.append('truncated at 5000 rows'); break
if not rows: warnings.append('no rows parsed; check header names')
print(json.dumps({'kind':kind,'columns':cols,'mapping':idx,'rows':rows,'count':len(rows),'warnings':warnings},ensure_ascii=False))
