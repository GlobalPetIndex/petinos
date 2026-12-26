#!/usr/bin/env python3
"""把 GPI-News 144 条 Tier1 信源 + Tier2 watchlist 导入 PetInOS 情报站（2,000 个来源）。"""
import csv, json, os, re, subprocess
from pathlib import Path
from collections import defaultdict
from urllib.parse import urlparse
import pandas as pd

APP=Path(__file__).resolve().parent.parent
BASE=APP.parent
ENV=BASE/'sandbox'/'.env'
OUT=Path(__file__).resolve().parent/'data'; OUT.mkdir(exist_ok=True)
LIB=BASE/'data-pipeline'/'raw'/'gpi'/'gpi-source-library.json'
WATCH=BASE/'data-pipeline'/'raw'/'gpi'/'tier2_watchlist.json'
MASTER=BASE/'data-pipeline'/'processed'/'companies_master.csv'

env={}
for line in ENV.read_text().splitlines():
    if '=' in line:
        k,v=line.split('=',1); env[k]=v
env.update(os.environ); env['PGPASSWORD']=env.get('POSTGRES_PASSWORD','')
psql=['psql','-h','127.0.0.1','-p','55432','-U','petinos','-d','petinos','-v','ON_ERROR_STOP=1']

SOCIAL={'xiaohongshu.com','xhslink.com','1688.com','taobao.com','tmall.com','jd.com','facebook.com','instagram.com','linkedin.com','youtube.com','tiktok.com','twitter.com','x.com','pinterest.com','weibo.com','douyin.com','shopify.com','myshopify.com','wixsite.com','wordpress.com','blogspot.com','amazon.com','aliexpress.com'}
def root_url(u):
    u=str(u or '').strip()
    if not u: return ''
    if not re.match(r'^https?://',u,re.I): u='https://'+u
    try:
        p=urlparse(u); host=p.netloc.lower().split(':')[0].strip('.')
    except Exception: return ''
    if not host or '.' not in host: return ''
    if host.startswith('www.'): host=host[4:]
    if host in SOCIAL or any(host.endswith('.'+x) for x in SOCIAL): return ''
    return f'https://{host}'
def full_url(u):
    u=str(u or '').strip()
    if not u: return ''
    if not re.match(r'^https?://',u,re.I): u='https://'+u
    try:
        p=urlparse(u); host=p.netloc.lower().split(':')[0].strip('.')
        if not host or '.' not in host: return ''
        if host.startswith('www.'): host=host[4:]
        path=p.path.rstrip('/')
        return f'https://{host}{path}'
    except Exception:
        return ''

def level_tier(level):
    return 1 if level in {'S+','S','A+','A'} else 2
def source_type(level, name, core):
    t=(name+' '+core).lower()
    if any(x in t for x in ['reuters','bloomberg','financial times','cnbc','wall street','pr newswire','business wire','sec ']): return 'investment'
    if level in {'S+','S'}: return 'association'
    if level in {'A+','A'}: return 'news'
    return 'other'

# domain map for linking Tier2 to gpi_master
m=pd.read_csv(MASTER,dtype=str,low_memory=False).fillna('')
domain_to_id={}
for _,r in m.iterrows():
    d=str(r.domain).strip().lower()
    if d and d not in domain_to_id: domain_to_id[d]=r.company_id
name_to_id={}
for _,r in m.iterrows():
    n=re.sub(r'[^a-z0-9\u4e00-\u9fff]+','',str(r.company_name).lower())
    if len(n)>=4 and n not in name_to_id: name_to_id[n]=r.company_id

lib=json.load(open(LIB))
rows=[]; seen=set()
for s in lib.get('sources',[]):
    name=s.get('name','').strip()
    low=name.lower()
    feed = 'https://globalpetindustry.com/feed/' if low=='globalpets' else ('https://www.petfoodindustry.com/rss' if low=='petfood industry' else '')
    url=feed or full_url(s.get('newsroom_url') or s.get('url'))
    if not url or url in seen: continue
    seen.add(url)
    level=s.get('level_xlsx','')
    tier=level_tier(level)
    active=low in {'globalpets','petfood industry'}
    meta={
        'level_xlsx':level,'tier_rank':s.get('tier_rank'),'category':s.get('category',''),
        'core_use':s.get('core_use',''),'collection':s.get('collection',''),
        'region':s.get('region',''),'capabilities':s.get('capabilities',{}),
        'official_url':s.get('url',''),'newsroom_url':s.get('newsroom_url','')
    }
    rows.append([name,url,source_type(level,name,s.get('core_use','')),'',s.get('region','Global') or 'Global','en',tier,'true' if active else 'false',60 if tier==1 else 720,json.dumps(meta,ensure_ascii=False)])

watch=json.load(open(WATCH))
bycat=defaultdict(list); wseen=set()
for e in watch.get('entities',[]):
    url=root_url(e.get('website'))
    if not url or url in wseen or url in seen: continue
    wseen.add(url)
    domain=url.replace('https://','').split('/')[0]
    cid=domain_to_id.get(domain,'')
    if not cid:
        n=re.sub(r'[^a-z0-9\u4e00-\u9fff]+','',str(e.get('name','')).lower())
        cid=name_to_id.get(n,'')
    meta={'tier2_category':e.get('category',''),'gpi_entity_id':e.get('id')}
    bycat[e.get('category','other')].append([e.get('name','').strip() or domain,url,'company_site',cid,e.get('country','') or '','zh' if (cid and cid.startswith('PC-')) else 'en',2,'false',720,json.dumps(meta,ensure_ascii=False)])
# round-robin tier2 to 1,862 (2000 - 138 tier1)
target=2000-len(rows)
order=['manufacturers','brands','pet-chain-stores','retailers','distributors','wholesalers','other']
idx={k:0 for k in bycat}
added=0
while added<target:
    progressed=False
    for k in order:
        if idx.get(k,0) < len(bycat.get(k,[])):
            rows.append(bycat[k][idx[k]]); idx[k]+=1; added+=1; progressed=True
            if added>=target: break
    if not progressed: break
print('tier1',len([r for r in rows if r[6]==1]),'tier2',len([r for r in rows if r[6]==2]),'total',len(rows),'linked',sum(1 for r in rows if r[3]))

with open(OUT/'intel_sources_library.csv','w',newline='',encoding='utf-8') as f:
    w=csv.writer(f); w.writerow(['name','url','source_type','company_id','country','language','tier','active','fetch_interval_minutes','metadata'])
    for r in rows: w.writerow(r)

# reset intel tables (keep enterprise master)
subprocess.run(psql+['-c',"TRUNCATE petinos.intel_item_companies, petinos.intel_items, petinos.intel_runs, petinos.intel_sources RESTART IDENTITY CASCADE;"],env=env,check=True)
subprocess.run(psql+['-c',f"\\copy petinos.intel_sources (name,url,source_type,company_id,country,language,tier,active,fetch_interval_minutes,metadata) FROM '{OUT/'intel_sources_library.csv'}' CSV HEADER"],env=env,check=True)
print('imported',len(rows))
