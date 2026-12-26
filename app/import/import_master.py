#!/usr/bin/env python3
"""把 data-pipeline 的 98k 企业主数据导入 PetInOS 沙箱。"""
import csv, os, subprocess, json
from pathlib import Path
import pandas as pd

APP=Path(__file__).resolve().parent.parent
BASE=APP.parent
DATA=BASE/'data-pipeline'/'processed'
ENV=BASE/'sandbox'/'.env'
OUT=Path(__file__).resolve().parent/'data'; OUT.mkdir(exist_ok=True)

# load sandbox env
env={}
for line in ENV.read_text().splitlines():
    if '=' in line:
        k,v=line.split('=',1); env[k]=v
env.update(os.environ)
env['PGPASSWORD']=env.get('POSTGRES_PASSWORD','')

def n(v):
    if v is None: return ''
    s=str(v)
    if s.lower() in {'nan','none','nat'}: return ''
    return s

def clean(v):
    s=n(v).replace('\x00','').strip()
    return s

def arr_literal(s):
    # unused; keep core categories simple
    return '{}'

master=pd.read_csv(DATA/'companies_master.csv',dtype=str,low_memory=False).fillna('')
contacts=pd.read_csv(DATA/'contacts.csv',dtype=str,low_memory=False).fillna('')
print('master',len(master),'contacts',len(contacts))

# 1) core minimal rows
with open(OUT/'core_companies.csv','w',newline='',encoding='utf-8') as f:
    w=csv.writer(f)
    w.writerow(['id','gpi_id','name','country','country_code','city','business_type','categories','employees','annual_revenue','verified','trust_score','source','source_authority','observed_at','updated_at'])
    for i,r in master.iterrows():
        w.writerow([
            clean(r.company_id), 1000000+i, clean(r.company_name), (clean(r.country) or 'Unknown'), (clean(r.country_code) or 'ZZ'),
            clean(r.city), clean(r.business_type_label), '{}', clean(r.employee_count), clean(r.annual_revenue),
            'false', int(float(r.confidence or 0)*100), 'imported_master','L1','now()','now()'
        ])

# 2) gpi_master
cols=['id','name','name_en','name_local','country','country_code','region','province','city','address','website','domain','business_type','business_type_label','categories','description','founded_year','employee_count','annual_revenue','source_count','source_files','source_priority','confidence','quality_flags','has_email','has_phone','search_text']
with open(OUT/'gpi_master.csv','w',newline='',encoding='utf-8') as f:
    w=csv.writer(f); w.writerow(cols)
    for _,r in master.iterrows():
        search=' '.join(clean(r[x]) for x in ['company_name','company_name_en','company_name_local','country','city','categories'])
        w.writerow([
            clean(r.company_id),clean(r.company_name),clean(r.company_name_en),clean(r.company_name_local),
            clean(r.country),clean(r.country_code),clean(r.region),clean(r.province),clean(r.city),clean(r.address),
            clean(r.website),clean(r.domain),clean(r.business_type),clean(r.business_type_label),clean(r.categories),
            clean(r.description),clean(r.founded_year),clean(r.employee_count),clean(r.annual_revenue),
            int(float(r.source_count or 1)),clean(r.source_files),clean(r.source_priority),clean(r.confidence),
            clean(r.quality_flags),'true' if clean(r.has_email)=='1' else 'false','true' if clean(r.has_phone)=='1' else 'false',
            search[:4000]
        ])

# 3) contacts
with open(OUT/'gpi_contacts.csv','w',newline='',encoding='utf-8') as f:
    w=csv.writer(f); w.writerow(['company_id','contact_name','contact_title','email','phone','source_file','source_row'])
    for _,r in contacts.iterrows():
        w.writerow([clean(r.company_id),clean(r.contact_name),clean(r.contact_title),clean(r.email),clean(r.phone),clean(r.source_file),clean(r.source_row)])

# 4) 2,000 sources: curated + company sites
curated=[
 {'name':'GlobalPets','url':'https://globalpetindustry.com/feed/','source_type':'news','country':'Global','language':'en','tier':1,'active':True,'interval':60},
 {'name':'Petfood Industry','url':'https://www.petfoodindustry.com/rss','source_type':'news','country':'Global','language':'en','tier':1,'active':True,'interval':60},
 {'name':'Petfood Processing','url':'https://www.petfoodprocessing.net/rss','source_type':'news','country':'United States','language':'en','tier':2,'active':False,'interval':120},
 {'name':'Pet Business','url':'https://www.petbusiness.com/rss/','source_type':'news','country':'United States','language':'en','tier':2,'active':False,'interval':120},
 {'name':'Pet Product News','url':'https://www.petproductnews.com/rss/','source_type':'news','country':'United States','language':'en','tier':2,'active':False,'interval':120},
 {'name':'APPA','url':'https://americanpetproducts.org/news','source_type':'association','country':'United States','language':'en','tier':1,'active':False,'interval':720},
 {'name':'Pet Industry Federation','url':'https://www.petindustryfederation.org.uk/news','source_type':'association','country':'United Kingdom','language':'en','tier':2,'active':False,'interval':720},
 {'name':'Interzoo','url':'https://www.interzoo.com/en/news','source_type':'event','country':'Germany','language':'en','tier':1,'active':False,'interval':720},
 {'name':'Pet Age','url':'https://www.petage.com/feed/','source_type':'news','country':'United States','language':'en','tier':2,'active':False,'interval':120},
 {'name':'Petfood Forum','url':'https://www.petfoodforumevents.com/news','source_type':'event','country':'United States','language':'en','tier':2,'active':False,'interval':720},
]
seen=set(x['url'] for x in curated)
rows=[]
for x in curated:
    rows.append([x['name'],x['url'],x['source_type'],'',x['country'],x['language'],x['tier'],'true' if x['active'] else 'false',x['interval']])
# company sites
company=master[(master.domain!='') & (master.domain.notna())].sort_values('confidence',ascending=False)
count=0
for _,r in company.iterrows():
    if len(rows)>=2000: break
    url=f"https://{clean(r.domain)}"
    if url in seen: continue
    seen.add(url)
    rows.append([clean(r.company_name),url,'company_site',clean(r.company_id),clean(r.country),'zh' if clean(r.country_code)=='CN' else 'en',3,'false',1440])
    count+=1
with open(OUT/'intel_sources.csv','w',newline='',encoding='utf-8') as f:
    w=csv.writer(f); w.writerow(['name','url','source_type','company_id','country','language','tier','active','fetch_interval_minutes'])
    for r in rows: w.writerow(r)
print('sources',len(rows),'company sites',count)

# 5) psql copy
psql=['psql','-h','127.0.0.1','-p','55432','-U','petinos','-d','petinos','-v','ON_ERROR_STOP=1']
def run(sql):
    subprocess.run(psql+['-c',sql],env=env,check=True)
# core staging table + upsert (separate psql calls need a real table)
run("""DROP TABLE IF EXISTS public.tmp_core;
CREATE TABLE public.tmp_core (id text, gpi_id bigint, name text, country text, country_code char(2), city text, business_type text, categories text[], employees text, annual_revenue text, verified boolean, trust_score int, source text, source_authority text, observed_at timestamptz, updated_at timestamptz);""")
subprocess.run(psql+['-c',f"\\copy public.tmp_core FROM '{OUT/'core_companies.csv'}' CSV HEADER"],env=env,check=True)
run("""INSERT INTO petin_core.companies (id,gpi_id,name,country,country_code,city,business_type,categories,employees,annual_revenue,verified,trust_score,source,source_authority,observed_at,updated_at)
SELECT id,gpi_id,name,country,country_code,city,business_type,categories,employees,annual_revenue,verified,trust_score,source,source_authority,observed_at,updated_at FROM public.tmp_core
ON CONFLICT (id) DO NOTHING;
DROP TABLE public.tmp_core;""")
# master
run("TRUNCATE petinos.gpi_contacts, petinos.gpi_master CASCADE;")
subprocess.run(psql+['-c',f"\\copy petinos.gpi_master ({','.join(cols)}) FROM '{OUT/'gpi_master.csv'}' CSV HEADER"],env=env,check=True)
subprocess.run(psql+['-c',f"\\copy petinos.gpi_contacts (company_id,contact_name,contact_title,email,phone,source_file,source_row) FROM '{OUT/'gpi_contacts.csv'}' CSV HEADER"],env=env,check=True)
# intel sources
subprocess.run(psql+['-c',f"\\copy petinos.intel_sources (name,url,source_type,company_id,country,language,tier,active,fetch_interval_minutes) FROM '{OUT/'intel_sources.csv'}' CSV HEADER"],env=env,check=True)
print('imported master/contacts/sources')
