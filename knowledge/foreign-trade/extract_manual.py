#!/usr/bin/env python3
import zipfile, xml.etree.ElementTree as ET, re, json
from pathlib import Path
P=Path('/Users/maintainer/Desktop/外贸业务岗位操作手册-1219版本(2).docx')
OUT=Path(__file__).parent/'manual'
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
def text(el):
    parts=[]
    for t in el.iter(W+'t'):
        parts.append(t.text or '')
    return re.sub(r'\s+',' ',''.join(parts)).strip()
def style(p):
    s=p.find(W+'pPr/'+W+'pStyle')
    return s.get(W+'val') if s is not None else ''
with zipfile.ZipFile(P) as z:
    root=ET.fromstring(z.read('word/document.xml'))
body=root.find(W+'body')
out=[]; headings=[]; tables=[]
for el in body:
    if el.tag==W+'p':
        t=text(el)
        if not t: continue
        st=style(el)
        out.append(t)
        if st.lower().startswith('heading') or st.lower().startswith('标题') or re.match(r'^(第[一二三四五六七八九十]+章|[一二三四五六七八九十]+、)',t):
            headings.append((st,t))
    elif el.tag==W+'tbl':
        rows=[]
        for tr in el.findall(W+'tr'):
            cells=[]
            for tc in tr.findall(W+'tc'):
                cells.append(text(tc))
            if any(cells): rows.append(cells)
        if rows:
            tables.append(rows)
            out.append('[TABLE]')
            for r in rows: out.append(' | '.join(r))
            out.append('[/TABLE]')
(OUT/'full.txt').write_text('\n'.join(out),encoding='utf-8')
(OUT/'outline.md').write_text('\n'.join(f'- [{st}] {t}' for st,t in headings),encoding='utf-8')
(OUT/'tables.json').write_text(json.dumps(tables,ensure_ascii=False,indent=1),encoding='utf-8')
print('paragraphs',len(out),'headings',len(headings),'tables',len(tables))
for st,t in headings[:120]: print(st,'|',t)
