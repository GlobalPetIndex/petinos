import csv, json, os, re, sys
from pathlib import Path
from manifest_paths import FILES

OUT = Path(__file__).parent / 'reports'
OUT.mkdir(exist_ok=True)

def clean(v):
    if v is None: return ''
    if isinstance(v, float) and v.is_integer(): v = int(v)
    s = str(v).replace('\r',' ').replace('\n',' ').strip()
    return re.sub(r'\s+',' ',s)[:120]

def read_csv(path):
    raw = path.read_bytes()[:200000]
    enc = None
    for e in ('utf-8-sig','utf-8','gb18030','big5'):
        try:
            raw.decode(e); enc = e; break
        except Exception: pass
    if not enc: enc = 'utf-8'
    text = path.read_text(encoding=enc, errors='replace')
    lines = text.splitlines()[:6]
    delim = ','
    try:
        delim = csv.Sniffer().sniff(text[:5000], delimiters=',;\t|').delimiter
    except Exception: pass
    rows = list(csv.reader(lines, delimiter=delim))
    return {'encoding': enc, 'delimiter': delim, 'sheets': [{'name':'(csv)','rows':None,'cols':None,'header':rows[0] if rows else [],'sample':rows[1:4]}]}

def read_xlsx(path):
    from openpyxl import load_workbook
    wb = load_workbook(path, read_only=True, data_only=True)
    sheets=[]
    for ws in wb.worksheets:
        rows=[]
        for i,row in enumerate(ws.iter_rows(min_row=1,max_row=4,values_only=True)):
            rows.append([clean(v) for v in row])
        sheets.append({'name':ws.title,'rows':ws.max_row,'cols':ws.max_column,'header':rows[0] if rows else [],'sample':rows[1:4]})
    wb.close()
    return {'encoding':None,'delimiter':None,'sheets':sheets}

def read_xls(path):
    import xlrd
    wb = xlrd.open_workbook(path, on_demand=True)
    sheets=[]
    for sh in wb.sheets():
        rows=[]
        for r in range(min(4, sh.nrows)):
            vals=[]
            for c in range(min(40, sh.ncols)):
                cell=sh.cell(r,c)
                v=cell.value
                if cell.ctype==3:
                    try:
                        import xlrd.xldate as xd
                        v=xd.xldate_as_datetime(v, wb.datemode).strftime('%Y-%m-%d')
                    except Exception: pass
                vals.append(clean(v))
            rows.append(vals)
        sheets.append({'name':sh.name,'rows':sh.nrows,'cols':sh.ncols,'header':rows[0] if rows else [],'sample':rows[1:4]})
    wb.release_resources()
    return {'encoding':None,'delimiter':None,'sheets':sheets}

out=[]
for p in FILES:
    rec={'path':str(p),'name':p.name,'exists':p.exists(),'size':p.stat().st_size if p.exists() else None}
    if not p.exists():
        rec['error']='missing'; out.append(rec); continue
    try:
        ext=p.suffix.lower()
        if ext=='.csv': info=read_csv(p)
        elif ext=='.xlsx': info=read_xlsx(p)
        elif ext=='.xls': info=read_xls(p)
        else: info={'error':'unsupported'}
        rec.update(info)
    except Exception as e:
        rec['error']=f'{type(e).__name__}: {e}'
    out.append(rec)

(OUT/'inventory.json').write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf-8')
for r in out:
    print('\n###',r['name'],'|',f"{r.get('size',0)/1024/1024:.2f}MB" if r.get('size') else '', '|', r.get('error',''))
    for sh in r.get('sheets',[]):
        print(f"  sheet={sh['name']} rows={sh['rows']} cols={sh['cols']} enc={r.get('encoding')} delim={r.get('delimiter')}")
        print('   H:', ' | '.join(sh['header'][:14]))
        for s in sh['sample'][:2]:
            print('   S:', ' | '.join(s[:10]))
