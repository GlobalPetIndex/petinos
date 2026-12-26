#!/usr/bin/env python3
"""
PetInOS / GPI 多源企业数据清洗与合并
- 输入：52 个 xlsx/xls/csv（见 manifest_paths.py）
- 输出：companies_master.csv / companies_sources.csv / brands.csv / retailers.csv /
        contacts.csv / country_profiles.csv / gpi_import_ready.xlsx / quality_report.md
"""
import csv, json, re, hashlib, sqlite3, unicodedata, warnings
from pathlib import Path
from collections import Counter, defaultdict
from urllib.parse import urlparse
import pandas as pd

warnings.filterwarnings('ignore')
BASE = Path(__file__).parent
OUT = BASE / 'processed'
REP = BASE / 'reports'
OUT.mkdir(exist_ok=True)
REP.mkdir(exist_ok=True)
from manifest_paths import FILES

# ---------------- 国家 / 类型 ----------------
COUNTRY_MAP = {
    'united states':'US','united states of america':'US','usa':'US','u.s.':'US','u.s.a.':'US','美国':'US','美利坚合众国':'US','us':'US',
    'united kingdom':'GB','uk':'GB','great britain':'GB','england':'GB','scotland':'GB','wales':'GB','northern ireland':'GB','英国':'GB',
    'germany':'DE','deutschland':'DE','德国':'DE',
    'france':'FR','法国':'FR',
    'italy':'IT','italia':'IT','意大利':'IT',
    'spain':'ES','españa':'ES','espana':'ES','西班牙':'ES',
    'portugal':'PT','葡萄牙':'PT',
    'netherlands':'NL','the netherlands':'NL','holland':'NL','荷兰':'NL',
    'belgium':'BE','比利时':'BE',
    'luxembourg':'LU','卢森堡':'LU',
    'switzerland':'CH','swiss':'CH','瑞士':'CH',
    'austria':'AT','奥地利':'AT',
    'sweden':'SE','瑞典':'SE',
    'norway':'NO','挪威':'NO',
    'denmark':'DK','丹麦':'DK',
    'finland':'FI','芬兰':'FI',
    'ireland':'IE','爱尔兰':'IE',
    'poland':'PL','波兰':'PL',
    'czech republic':'CZ','czechia':'CZ','捷克':'CZ',
    'slovakia':'SK','斯洛伐克':'SK',
    'hungary':'HU','匈牙利':'HU',
    'romania':'RO','罗马尼亚':'RO',
    'bulgaria':'BG','保加利亚':'BG',
    'greece':'GR','希腊':'GR',
    'croatia':'HR','克罗地亚':'HR',
    'slovenia':'SI','斯洛文尼亚':'SI',
    'serbia':'RS','塞尔维亚':'RS',
    'ukraine':'UA','乌克兰':'UA',
    'russia':'RU','russian federation':'RU','俄罗斯':'RU',
    'turkey':'TR','türkiye':'TR','turkiye':'TR','土耳其':'TR',
    'israel':'IL','以色列':'IL',
    'saudi arabia':'SA','沙特阿拉伯':'SA','沙特':'SA',
    'united arab emirates':'AE','uae':'AE','阿联酋':'AE',
    'egypt':'EG','埃及':'EG',
    'south africa':'ZA','南非':'ZA',
    'morocco':'MA','摩洛哥':'MA',
    'nigeria':'NG','尼日利亚':'NG',
    'kenya':'KE','肯尼亚':'KE',
    'india':'IN','印度':'IN',
    'pakistan':'PK','巴基斯坦':'PK',
    'bangladesh':'BD','孟加拉国':'BD',
    'china':'CN','china mainland':'CN','mainland china':'CN','prc':'CN','中国':'CN','中国大陆':'CN',
    'hong kong':'HK','hongkong':'HK','香港':'HK','中国香港':'HK',
    'taiwan':'TW','台湾':'TW','中国台湾':'TW',
    'macau':'MO','macao':'MO','澳门':'MO',
    'japan':'JP','日本':'JP',
    'south korea':'KR','korea':'KR','republic of korea':'KR','韩国':'KR',
    'singapore':'SG','新加坡':'SG',
    'malaysia':'MY','马来西亚':'MY',
    'thailand':'TH','泰国':'TH',
    'vietnam':'VN','viet nam':'VN','越南':'VN',
    'indonesia':'ID','印度尼西亚':'ID','印尼':'ID',
    'philippines':'PH','菲律宾':'PH',
    'australia':'AU','澳大利亚':'AU','澳洲':'AU',
    'new zealand':'NZ','新西兰':'NZ',
    'canada':'CA','加拿大':'CA',
    'mexico':'MX','墨西哥':'MX',
    'brazil':'BR','巴西':'BR',
    'argentina':'AR','阿根廷':'AR',
    'chile':'CL','智利':'CL',
    'colombia':'CO','哥伦比亚':'CO',
    'peru':'PE','秘鲁':'PE',
    'ecuador':'EC','厄瓜多尔':'EC',
    'uruguay':'UY','乌拉圭':'UY',
    'paraguay':'PY','巴拉圭':'PY',
    'venezuela':'VE','委内瑞拉':'VE',
}
CODE_NAME = {v:k.title() for k,v in COUNTRY_MAP.items() if len(k)>2}
CODE_NAME.update({
 'US':'United States','GB':'United Kingdom','CN':'China','HK':'Hong Kong','TW':'Taiwan','MO':'Macau',
 'KR':'South Korea','KP':'North Korea','RU':'Russia','TR':'Turkey','AE':'United Arab Emirates','CZ':'Czech Republic',
 'IT':'Italy','DE':'Germany','FR':'France','ES':'Spain','PT':'Portugal','NL':'Netherlands','BE':'Belgium',
 'LU':'Luxembourg','CH':'Switzerland','AT':'Austria','SE':'Sweden','NO':'Norway','DK':'Denmark','FI':'Finland',
 'IE':'Ireland','PL':'Poland','SK':'Slovakia','HU':'Hungary','RO':'Romania','BG':'Bulgaria','GR':'Greece',
 'HR':'Croatia','SI':'Slovenia','RS':'Serbia','UA':'Ukraine','IL':'Israel','SA':'Saudi Arabia','EG':'Egypt',
 'ZA':'South Africa','MA':'Morocco','NG':'Nigeria','KE':'Kenya','IN':'India','PK':'Pakistan','BD':'Bangladesh',
 'JP':'Japan','SG':'Singapore','MY':'Malaysia','TH':'Thailand','VN':'Vietnam','ID':'Indonesia','PH':'Philippines',
 'AU':'Australia','NZ':'New Zealand','CA':'Canada','MX':'Mexico','BR':'Brazil','AR':'Argentina','CL':'Chile',
 'CO':'Colombia','PE':'Peru','EC':'Ecuador','UY':'Uruguay','PY':'Paraguay','VE':'Venezuela'
})
GENERIC_DOMAINS = {'gmail.com','yahoo.com','hotmail.com','outlook.com','qq.com','163.com','126.com','sina.com','foxmail.com','proton.me','icloud.com','aol.com','mail.com','yandex.com','gmx.com','web.de','business.site','interzoo.com','wixsite.com','wordpress.com','shopify.com','etsy.com','amazon.com','alibaba.com','made-in-china.com','1688.com','taobao.com','tmall.com','jd.com','facebook.com','linkedin.com','instagram.com','twitter.com','youtube.com','yelp.com','internationaladmin.com','mail.ru','139.com','189.cn','21cn.com','wo.cn','yeah.net','sohu.com','naver.com','daum.net','kakao.com','tistory.com','blogspot.com'}
GENERIC_NAMES = {'pet','pets','pet supplies','pet products','pet company','pet food','pet shop','pet store','unknown','none','n/a','na','test','independent','self','nocompany','no company','not available','公司','公司名称','客户','宠物','宠物用品'}
LEGAL_RE = re.compile(r'\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|sarl|s\.a\.r\.l|srl|s\.r\.l|spa|s\.p\.a|bv|b\.v|nv|n\.v|ag|oy|ab|as|a/s|aps|pty|plc|group|holdings|holding|international|intl)\b', re.I)
CN_LEGAL_RE = re.compile(r'(股份有限公司|有限责任公司|有限公司|公司|集团|工厂|厂)$')

def clean(v):
    if v is None: return ''
    if isinstance(v,float) and pd.isna(v): return ''
    s = str(v).replace('\xa0',' ').replace('\u3000',' ')
    s = re.sub(r'\s+',' ',s).strip()
    if s.lower() in {'nan','none','null','nat'}: return ''
    if s in {'未公开','未查到公开信息','未提供','暂无','—','-','/','无'} : return ''
    return s

def nfkc(s):
    return unicodedata.normalize('NFKC', s or '')

def norm_name(s):
    s = nfkc(clean(s)).lower()
    s = s.replace('&',' and ')
    s = re.sub(r'[\(\)\[\]\{\}（）【】]', ' ', s)
    s = re.sub(r'[^\w\u4e00-\u9fff]+',' ', s)
    s = CN_LEGAL_RE.sub('', s.strip())
    s = LEGAL_RE.sub('', s)
    s = re.sub(r'\b(the)\b','',s)
    s = re.sub(r'\s+','',s)
    return s

def is_cjk(s):
    return bool(re.search(r'[\u4e00-\u9fff]', s or ''))

def norm_domain(url):
    u = clean(url)
    if not u: return ''
    if '@' in u and '://' not in u:
        u = 'mailto:' + u
    if not re.match(r'^https?://', u, re.I):
        u = 'http://' + u
    try:
        host = urlparse(u).netloc.lower().split(':')[0].strip('.')
    except Exception:
        return ''
    if host.startswith('www.'): host = host[4:]
    if not host or '.' not in host: return ''
    if host in GENERIC_DOMAINS or host in {'facebook.com','linkedin.com','instagram.com','twitter.com','youtube.com','amazon.com','alibaba.com','interzoo.com'}:
        return ''
    # base domain
    parts = host.split('.')
    if len(parts) >= 3 and parts[-2] in {'co','com','org','net','gov','edu','ac'}:
        base = '.'.join(parts[-3:])
    else:
        base = '.'.join(parts[-2:])
    if base in GENERIC_DOMAINS:
        return ''
    return base

def extract_emails(s):
    out = re.findall(r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}', clean(s))
    return list(dict.fromkeys(x.lower().strip('.') for x in out))

def extract_urls(s):
    s = clean(s)
    return re.findall(r'(?:https?://|www\.)[^\s,;，；]+', s, re.I)

def extract_phones(s):
    s = clean(s)
    chunks = re.split(r'[;；,，/|、\n]+', s)
    out=[]
    for ch in chunks:
        digits = re.sub(r'\D','',ch)
        if 7 <= len(digits) <= 18:
            out.append(ch.strip())
    return list(dict.fromkeys(out))

def valid_phone(p):
    digits = re.sub(r'\D','',p or '')
    if len(digits) < 7 or len(digits) > 18: return False
    if len(digits) >= 10 and digits.count('0') >= 6: return False
    if len(set(digits)) <= 2: return False
    return True

def country_code_of(v, address=''):
    s = clean(v).lower().strip()
    if s in COUNTRY_MAP: return COUNTRY_MAP[s]
    if re.fullmatch(r'[a-z]{2}', s) and s.upper() in CODE_NAME: return s.upper()
    # suffix / contains
    for k in sorted(COUNTRY_MAP, key=len, reverse=True):
        if k and re.search(r'(^|[\s,;/])'+re.escape(k)+r'($|[\s,;/）])', s):
            return COUNTRY_MAP[k]
    if address:
        a = clean(address).lower()
        for k in sorted(COUNTRY_MAP, key=len, reverse=True):
            if k and k in a:
                return COUNTRY_MAP[k]
    return ''

def country_display(code, fallback=''):
    return CODE_NAME.get(code, clean(fallback) or code or '')

def infer_biz_type(*values):
    t = ' '.join(clean(v) for v in values).lower()
    if any(k in t for k in ['manufacturer','制造','工厂','代工','oem','odm','生产','factory']): return 'manufacturer'
    if any(k in t for k in ['retailer','零售','retail','store','shop','连锁','超级市场','supermarket']): return 'retailer'
    if any(k in t for k in ['distributor','分销','批发','wholesale','importer','进口','贸易']): return 'distributor'
    if any(k in t for k in ['brand','品牌']): return 'brand'
    if any(k in t for k in ['service','媒体','media','association','协会','服务']): return 'service'
    return 'unknown'

def first_nonempty(*vals):
    for v in vals:
        c = clean(v)
        if c: return c
    return ''

def year_of(v):
    m = re.search(r'(19\d{2}|20\d{2})', clean(v))
    return int(m.group(1)) if m else None

def split_cats(*vals):
    out=[]
    for v in vals:
        s=clean(v)
        if not s: continue
        for p in re.split(r'[;；,，、|/]+', s):
            p=re.sub(r'^\s*\d+[\.\)、]\s*','',p).strip()
            if 1 < len(p) <= 80 and p.lower() not in {'nan','none','other','others'}:
                out.append(p)
    return list(dict.fromkeys(out))

def add_record(records, **kw):
    name = clean(kw.get('company_name'))
    if not name or norm_name(name) in GENERIC_NAMES: return
    cc = kw.get('country_code') or country_code_of(kw.get('country'), kw.get('address'))
    rec = {
        'company_name': name,
        'company_name_en': clean(kw.get('company_name_en')),
        'company_name_local': clean(kw.get('company_name_local')),
        'country': country_display(cc, kw.get('country')),
        'country_code': cc,
        'region': clean(kw.get('region')),
        'province': clean(kw.get('province')),
        'city': clean(kw.get('city')),
        'address': clean(kw.get('address'))[:500],
        'website': first_nonempty(*([clean(u) for u in extract_urls(kw.get('website'))] or [clean(kw.get('website'))])),
        'email': first_nonempty(*extract_emails(kw.get('email'))),
        'phone': first_nonempty(*[p for p in extract_phones(kw.get('phone')) if valid_phone(p)]),
        'contact_name': clean(kw.get('contact_name')),
        'contact_title': clean(kw.get('contact_title')),
        'business_type': infer_biz_type(kw.get('business_type'), kw.get('categories'), kw.get('description')),
        'categories': split_cats(kw.get('categories'), kw.get('products')),
        'products': split_cats(kw.get('products')),
        'description': clean(kw.get('description'))[:1500],
        'founded_year': kw.get('founded_year') or year_of(kw.get('founded')),
        'employee_count': clean(kw.get('employee_count')),
        'annual_revenue': clean(kw.get('annual_revenue')),
        'founder': clean(kw.get('founder')),
        'certifications': clean(kw.get('certifications')),
        'export_markets': clean(kw.get('export_markets')),
        'customers': clean(kw.get('customers')),
        'brands': split_cats(kw.get('brands')),
        'linkedin': clean(kw.get('linkedin')),
        'facebook': clean(kw.get('facebook')),
        'instagram': clean(kw.get('instagram')),
        'source_file': kw.get('source_file'),
        'source_sheet': kw.get('source_sheet'),
        'source_row': kw.get('source_row'),
        'source_id': clean(kw.get('source_id')),
        'source_type': kw.get('source_type','unknown'),
        'source_weight': float(kw.get('source_weight',0.5)),
    }
    rec['domain'] = norm_domain(rec['website'])
    if not rec['domain'] and rec['email']:
        ed = rec['email'].split('@')[-1].lower()
        rec['domain'] = '' if ed in GENERIC_DOMAINS else norm_domain(ed)
    records.append(rec)

def read_df(path, sheet=0, nrows=None):
    p=Path(path)
    if p.suffix.lower()=='.csv':
        raw=p.read_bytes()[:100000]
        enc='utf-8-sig'
        for e in ('utf-8-sig','utf-8','gb18030','big5','latin1'):
            try: raw.decode(e); enc=e; break
            except Exception: pass
        return pd.read_csv(p, dtype=str, encoding=enc, on_bad_lines='skip', nrows=nrows)
    return pd.read_excel(p, sheet_name=sheet, dtype=str, nrows=nrows)

def rows(df):
    df=df.copy()
    df.columns=[str(c).strip() for c in df.columns]
    for i,row in df.iterrows():
        yield i+2, {str(k).strip(): v for k,v in row.items()}

# ---------------- 适配器 ----------------
D = Path('/Users/maintainer/Downloads')
G = Path('/Users/maintainer/Desktop/GEO-data')

def adapter_37(records):
    p=D/'全球宠物企业名录_37国_2026-10-24.xlsx'
    df=read_df(p,'企业总表')
    for i,r in rows(df):
        add_record(records,
            company_name=first_nonempty(r.get('企业名称（英文）'), r.get('企业名称（本地语）')),
            company_name_en=r.get('企业名称（英文）'), company_name_local=r.get('企业名称（本地语）'),
            country=r.get('国家'), region=r.get('大区'), city=r.get('城市'), address=r.get('总部地址'),
            website=r.get('官网'), business_type=first_nonempty(r.get('企业类型'), r.get('企业属性')),
            categories=r.get('主要产品品类'), description=first_nonempty(r.get('企业简介（中文）'), r.get('Description (EN)')),
            founded=r.get('成立时间'), employee_count=r.get('员工人数'), linkedin=r.get('LinkedIn'),
            source_file=p.name, source_sheet='企业总表', source_row=i, source_id=r.get('编号'),
            source_type='curated', source_weight=.95)

def adapter_guangjiao(records):
    p=D/'第140届广交会_宠物用品展区_GPI全量名录_232家.xlsx'
    df=read_df(p,'GPI全量名录（232家）')
    for i,r in rows(df):
        add_record(records,
            company_name=first_nonempty(r.get('企业名称（中文）'), r.get('企业名称（英文）')),
            company_name_en=r.get('企业名称（英文）'), company_name_local=r.get('企业名称（中文）'),
            country='China', province=r.get('省份'), city=r.get('城市'), address=r.get('详细地址'),
            website=r.get('官网'), business_type=r.get('企业类型'), categories=r.get('主要产品品类'),
            description=first_nonempty(r.get('企业简介（中文）'), r.get('Description (EN)')),
            founded=r.get('成立年份'), employee_count=r.get('员工人数'), export_markets=r.get('市场范围'),
            source_file=p.name, source_sheet='GPI全量名录（232家）', source_row=i, source_id=r.get('编号'),
            source_type='trade_show', source_weight=.92)

def adapter_asiacontainer(records):
    p=G/'亚宠展参展商公司信息清单_补全版.xlsx'
    df=read_df(p,'参展商总表')
    for i,r in rows(df):
        addr=clean(r.get('公司地址'))
        cc=country_code_of('', addr)
        if not cc and re.search(r'[省市区县]', addr) and is_cjk(r.get('中文公司名称')):
            cc='CN'
        name=first_nonempty(r.get('中文公司名称'), r.get('英文公司名称'))
        if not name: continue
        add_record(records,
            company_name=name, company_name_en=r.get('英文公司名称'), company_name_local=r.get('中文公司名称'),
            country=country_display(cc), city='', address=addr, website=r.get('网站地址'),
            business_type='', categories=r.get('公司品类'), description=r.get('公司简介'),
            founded=r.get('成立时间'), employee_count=r.get('公司人数'), annual_revenue=r.get('公司营收'),
            founder=r.get('创始人'), contact_name='', phone=r.get('联系方式'), email=r.get('联系方式'),
            brands=r.get('品牌名称'),
            source_file=p.name, source_sheet='参展商总表', source_row=i, source_id=r.get('展位号'),
            source_type='trade_show', source_weight=.90)

def adapter_petfair(records):
    p=G/'PetFairAsia2026_宠物企业品牌全量数据库.xlsx'
    df=read_df(p,'企业 Companies')
    for i,r in rows(df):
        name=clean(r.get('企业名称'))
        name=re.split(r'\s{2,}',name)[0][:160] if name else ''
        addr=clean(r.get('地址(地区)'))
        cc=country_code_of('',addr)
        add_record(records,
            company_name=name, company_name_local=name if is_cjk(name) else '',
            country=country_display(cc), address=addr, website=r.get('网站'),
            business_type=r.get('行业属性(商业性质)'), categories=r.get('主要宠物产品品类'),
            description=r.get('企业简介'), brands=r.get('旗下品牌'),
            source_file=p.name, source_sheet='企业 Companies', source_row=i,
            source_type='trade_show', source_weight=.85)

def adapter_expo_merge(records):
    p=D/'宠物展2026展商名录合并.csv'
    df=read_df(p)
    for i,r in rows(df):
        loc=clean(r.get('公司所在地'))
        parts=[x.strip() for x in re.split(r'[/]',loc) if x.strip()]
        cc=country_code_of(parts[0]) if parts else ''
        city=parts[1] if len(parts)>1 else ''
        add_record(records,
            company_name=first_nonempty(r.get('公司名称'), r.get('英文名称')), company_name_en=r.get('英文名称'),
            country=country_display(cc), city=city, address=loc,
            business_type=first_nonempty(r.get('业务性质'), r.get('公司类型')),
            categories=first_nonempty(r.get('产品类别(亚宠展)'), r.get('展品类别(CIPS)')),
            description=first_nonempty(r.get('公司介绍'), r.get('英文简介')), brands=r.get('品牌/商标'),
            source_file=p.name, source_sheet='(csv)', source_row=i, source_id=r.get('亚宠展展位'),
            source_type='trade_show', source_weight=.80)

def adapter_tradeshows(records):
    for fn, sheet in [('PetTradeShow_Exhibitors_2026.xlsx','All Exhibitors'),('PetTradeShow_2026_Osaka_BrazilVietnamTurkey.xlsx','All Exhibitors')]:
        p=D/fn; df=read_df(p,sheet)
        for i,r in rows(df):
            addr=clean(r.get('Address')); cc=country_code_of(r.get('Country'),addr)
            contact=clean(r.get('Contact Details'))
            add_record(records,
                company_name=r.get('Company Name'), country=country_display(cc), address=addr,
                website=r.get('Website'), business_type=r.get('Company Type'),
                categories=r.get('Categories'), description=r.get('Company Description'),
                products=','.join(clean(r.get(f'Product {n}')) for n in range(1,7)),
                email=contact, phone=contact,
                source_file=fn, source_sheet=sheet, source_row=i, source_id=r.get('Stand'),
                source_type='trade_show', source_weight=.80)

def adapter_pet_companies(records):
    paths={
        'pet_companies.xlsx':D/'pet_companies.xlsx',
        'pet_companies1.xlsx':G/'pet_companies1.xlsx',
        'pet_companies_global.xlsx':G/'pet_companies_global.xlsx',
    }
    for fn,p in paths.items():
        if not p.exists(): continue
        df=read_df(p,'Pet Companies')
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('Company Name'), country=r.get('Country'), city=r.get('Headquarters'),
                address=r.get('Address'), website=r.get('Website'), business_type=first_nonempty(r.get('Comapany type'), r.get('Industry Attribute')),
                categories=first_nonempty(r.get('Product Categories'), r.get('Specialties')), description=r.get('Description'),
                founded=r.get('Founded'), employee_count=first_nonempty(r.get('Company size'), r.get('Employee Count')),
                phone=r.get('Phone'), linkedin=r.get('LinkedIn'), facebook=r.get('Facebook'),
                source_file=fn, source_sheet='Pet Companies', source_row=i,
                source_type='curated', source_weight=.78)

def adapter_global_manufacturers(records):
    p=G/'全球宠物商品制造商xlsx.xlsx'
    df=read_df(p,'data')
    for i,r in rows(df):
        add_record(records,
            company_name=r.get('company_name'), country=r.get('country'), website=r.get('website'),
            business_type=first_nonempty(r.get('COMPANY TYPE'), r.get('enterprise_type')), categories=r.get('product_categories'),
            description=r.get('description'), founded=r.get('founded_year'), phone=r.get('phone'), email=r.get('email'),
            contact_name=r.get('contact_person'), contact_title=r.get('contact_position'),
            linkedin=r.get('linkedin'), facebook=r.get('facebook'), instagram=r.get('instagram'),
            source_file=p.name, source_sheet='data', source_row=i,
            source_type='directory', source_weight=.75)

def adapter_geo1(records):
    p=G/'GEO-1.xlsx'; df=read_df(p,'Sheet1')
    for i,r in rows(df):
        add_record(records,
            company_name=first_nonempty(r.get('post_title'), r.get('chinese_name')),
            company_name_local=r.get('chinese_name'), country=r.get('country'), region=r.get('region'),
            city=r.get('city'), address=r.get('address'), website=r.get('website'),
            phone=r.get('phone'), email=r.get('email'), business_type=r.get('category'),
            categories=r.get('main_products'), description=first_nonempty(r.get('post_content'), r.get('post_excerpt')),
            founded=r.get('founded_year'), employee_count=r.get('employee_count'), annual_revenue=r.get('annual_revenue'),
            linkedin=r.get('linkedin'), facebook=r.get('facebook'), instagram=r.get('instagram'),
            source_file=p.name, source_sheet='Sheet1', source_row=i,
            source_type='directory', source_weight=.65)

def adapter_geo_contacts(records):
    for fn,sheet in [('GEO-4.xlsx','B'),('GEO-4.xlsx','Customer list'),('GEO-4.xlsx','Pet product Stores'),('GEO-5.xlsx','List')]:
        p=G/fn
        if not p.exists(): continue
        df=read_df(p,sheet)
        for i,r in rows(df):
            name=r.get('Company Name')
            if not clean(name): continue
            contact=' '.join(x for x in [clean(r.get('First Name')),clean(r.get('Last Name'))] if x) or clean(r.get('Contact Name'))
            addr=clean(r.get('Address')); cc=country_code_of(r.get('Country'),addr)
            add_record(records,
                company_name=name, country=country_display(cc), city=r.get('City'), address=addr,
                website=r.get('Web Address'), email=r.get('Email Address'), phone=r.get('Phone Number'),
                contact_name=contact, contact_title=r.get('Title'), business_type=r.get('Industry'), categories='',
                source_file=fn, source_sheet=sheet, source_row=i, source_id=r.get('Sr No'),
                source_type='contact_list', source_weight=.58)
    # Geo-2 CSV
    p=G/'Geo-2.csv'
    if p.exists():
        df=read_df(p)
        for i,r in rows(df):
            addr=clean(r.get('Address')); cc=country_code_of('',addr)
            add_record(records,
                company_name=r.get('CompanyName'), country=country_display(cc), address=addr,
                website=r.get('Website'), phone=r.get('Phone'), email=r.get('Email'),
                contact_name=r.get('ContactPerson'), contact_title=r.get('Job title'),
                description=r.get('Description'), business_type='',
                source_file=p.name, source_sheet='(csv)', source_row=i,
                source_type='contact_list', source_weight=.60)

def adapter_geo7(records):
    p=G/'GEO-7.xlsx'; df=read_df(p,'Suppliers')
    for i,r in rows(df):
        addr=clean(r.get('Address'))
        add_record(records,
            company_name=r.get('CompanyName'), country=r.get('Country'), address=addr,
            website=r.get('Website'), phone=r.get('Phone'), email=r.get('Email'),
            contact_name=r.get('Contact Person'), contact_title=r.get('Job title'),
            business_type=r.get('Company type'), description=r.get('Description'),
            source_file=p.name, source_sheet='Suppliers', source_row=i,
            source_type='supplier_list', source_weight=.72)

def adapter_source_lists(records):
    specs=[('source4.xlsx','Sheet1'),('source3.xlsx','Sheet1'),('source2.xlsx','Sheet1'),('source 1.xlsx','Sheet1')]
    for fn,sheet in specs:
        p=D/fn
        if not p.exists(): continue
        df=read_df(p,sheet)
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('sender_company'), country=r.get('sender_country_id'), address=r.get('sender_address'),
                email=r.get('sender_email'), phone=r.get('sender_phone_number'),
                contact_name=r.get('contact name') or r.get('contact_name'),
                source_file=fn, source_sheet=sheet, source_row=i,
                source_type='email_lead', source_weight=.45)
    p=D/'source5.xls'
    if p.exists():
        df=read_df(p,'Sheet1')
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('公司名称'), country=r.get('国家'), contact_name=r.get('联系人'), contact_title=r.get('职位'),
                phone=r.get('电话'), email=r.get('E-mail'),
                source_file=p.name, source_sheet='Sheet1', source_row=i,
                source_type='email_lead', source_weight=.50)

def adapter_cn_exports(records):
    specs=[
        ('horse.xls','公司查询导出数据','horse',''),
        ('pets.xls','公司查询导出数据','',''),
        ('pet .xls','数据','',''),
        ('bird cage.xls','公司查询导出数据','bird cage',''),
        ('petfood.xls','公司查询导出数据','pet food',''),
        ('pet apparel.xls','公司查询导出数据','pet apparel',''),
    ]
    for fn,sheet,cat,typ in specs:
        p=D/fn
        if not p.exists(): continue
        df=read_df(p,sheet)
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('企业名称'), country='China', province=r.get('所属省份'), city=r.get('所属城市'),
                address=first_nonempty(r.get('注册地址'), r.get('地址'), r.get('公司地址')),
                website=r.get('网址'), phone=first_nonempty(r.get('电话'), r.get('更多电话')),
                email=first_nonempty(r.get('邮箱'), r.get('更多邮箱')), business_type=('manufacturer' if cat else r.get('企业类型')),
                categories='', products='', founded=r.get('成立日期'), employee_count=r.get('员工人数'),
                founder=r.get('创始人') or r.get('founder'),
                source_file=fn, source_sheet=sheet, source_row=i, source_id=r.get('统一社会信用代码'),
                source_type='registry', source_weight=.82)

def adapter_cn_suppliers(records):
    # 宠物供应商企业数据库
    p=D/'宠物供应商企业数据库_GEO源数据1.xlsx'
    if p.exists():
        df=read_df(p,'Sheet1')
        for i,r in rows(df):
            add_record(records,
                company_name=first_nonempty(r.get('公司名称'),r.get('英文名称')), company_name_en=r.get('英文名称'),
                country='China', province=r.get('省份'), city=r.get('城市'), address=r.get('详细地址'),
                website=r.get('网址'), phone=r.get('联系电话'), email=r.get('邮箱'),
                contact_name=r.get('联系人/负责人'), founder=r.get('founder'), founded=r.get('成立日期'),
                business_type=r.get('业务性质'), categories=r.get('主营品类/产品类别'), brands=r.get('品牌/商标'),
                description=first_nonempty(r.get('公司介绍'),r.get('英文简介')), customers=r.get('合作客户'),
                source_file=p.name, source_sheet='Sheet1', source_row=i,
                source_type='supplier_list', source_weight=.82)
    # 00 全部合并 / maunufacture
    for fn in ['00_全部合并.xlsx','maunufacture.csv']:
        p=G/fn if fn.startswith('00') else D/fn
        if not p.exists(): continue
        df=read_df(p)
        for i,r in rows(df):
            loc=clean(r.get('省份城市'))
            add_record(records,
                company_name=first_nonempty(r.get('公司名称'),r.get('英文公司名称')), company_name_en=r.get('英文公司名称'),
                country=r.get('国家'), province=loc, city=loc, address=r.get('详细地址'),
                website=r.get('网站'), phone=r.get('联系方式'), email=r.get('联系方式'),
                contact_name='', business_type='manufacturer', categories=r.get('品类'),
                description=first_nonempty(r.get('企业简介'),r.get('英文简介')), customers=r.get('合作客户'),
                export_markets=r.get('出口国家'), founder=r.get('创始人'), founded=r.get('创立年份'),
                brands=r.get('企业品牌'), employee_count=r.get('员工人数'), certifications=r.get('认证'),
                source_file=p.name, source_sheet='(csv)' if p.suffix=='.csv' else '00_全部合并', source_row=i,
                source_type='supplier_list', source_weight=.75)
    # 中国制造商-3（短名 + 地址 + 负责人串）
    p=G/'中国制造商-3.xlsx'
    if p.exists():
        df=read_df(p,'Sheet1')
        for i,r in rows(df):
            contact=clean(r.get('工厂负责人'))
            add_record(records,
                company_name=r.get('制造商简称'), country='China', address=r.get('工厂坐落地址'),
                categories=r.get('品类'), business_type='manufacturer', contact_name=contact, email=contact, phone=contact,
                source_file=p.name, source_sheet='Sheet1', source_row=i,
                source_type='supplier_list', source_weight=.68)
    # CIPS 制造商
    p=G/'CIPS制造商.xlsx'
    if p.exists():
        from openpyxl import load_workbook
        wb=load_workbook(p,read_only=True,data_only=True); ws=wb.worksheets[0]
        data=[]
        for idx,row in enumerate(ws.iter_rows(values_only=True),1):
            if idx>2500: break
            if any(v not in (None,'') for v in row): data.append(row)
        wb.close()
        if data:
            header=[clean(x) for x in data[0]]
            for i,row in enumerate(data[1:],2):
                r=dict(zip(header,row))
                add_record(records,
                    company_name=r.get('企业名称'), country='China', categories=r.get('主要宠物产品品类'), business_type='manufacturer',
                    source_file=p.name, source_sheet='Sheet1', source_row=i,
                    source_type='supplier_list', source_weight=.70)
    # 宠物产业企业清单_核实版：公司类 sheet
    p=G/'宠物产业企业清单_核实版_2026.xlsx'
    if p.exists():
        specs=[
            ('1-中国宠物上市公司', {'name':'公司名称','cat':'主要品类','revenue':'最新披露营收(标注期间与币种)','brand':'代表品牌'}),
            ('2-宠物食品OEM', {'name':'公司名称','en':'英文名','loc':'所在地','founded':'成立年份','prod':'主营代工品类','cert':'认证','cust':'已知客户或自有品牌','web':'官网或B2B链接'}),
            ('3-猫爬架OEM', {'name':'公司名称','en':'英文名','country':'国家地区','city':'城市','founded':'成立年份','prod':'主要产品','cert':'认证','web':'官网或B2B链接'}),
            ('4-宠物窝垫OEM', {'name':'公司名称','en':'英文名','country':'国家地区','city':'城市','founded':'成立年份','prod':'主要产品','cert':'认证','web':'官网或B2B链接'}),
            ('8-宠物清洁用品OEM', {'name':'公司名称','en':'英文名','country':'国家','city':'所在城市','founded':'成立年份','prod':'主要产品线','cert':'认证','web':'官网或B2B链接'}),
            ('9-全球猫砂OEM', {'name':'公司名称','en':'英文名','country':'国家','city':'所在城市','founded':'成立年份','prod':'主要产品线','cert':'认证','web':'官网或B2B链接'}),
            ('10-鸟笼鸟玩具OEM', {'name':'公司名称','en':'英文名','country':'国家','city':'所在城市','founded':'成立年份','prod':'主要产品线','cert':'','web':'官网或B2B链接'}),
            ('11-全球水族产品OEM', {'name':'公司名称','en':'英文名','country':'国家','city':'所在城市','founded':'成立年份','prod':'主要产品线','cert':'','web':'官网或B2B链接'}),
            ('12-宠物碗OEM', {'name':'公司名称','en':'英文名','country':'国家','city':'所在城市','founded':'成立年份','prod':'主要产品线','cert':'认证','web':'官网或B2B链接'}),
        ]
        for sheet,m in specs:
            try: df=read_df(p,sheet)
            except Exception: continue
            for i,r in rows(df):
                loc=m.get('loc','')
                add_record(records,
                    company_name=r.get(m['name']), company_name_en=r.get(m.get('en','')), country=r.get(m.get('country','')) or ('China' if m.get('country','')=='' and '中国' in sheet else ''),
                    city=r.get(m.get('city','')) or (r.get(loc) if loc else ''),
                    website=r.get(m.get('web','')), categories=r.get(m.get('prod','')),
                    business_type='manufacturer', description=r.get(m.get('cust','')), certifications=r.get(m.get('cert','')),
                    founded=r.get(m.get('founded','')), customers=r.get(m.get('cust','')), brands=r.get(m.get('brand','')),
                    annual_revenue=r.get(m.get('revenue','')),
                    source_file=p.name, source_sheet=sheet, source_row=i,
                    source_type='supplier_list', source_weight=.78)

def adapter_retailers(records):
    p=D/'supermarket_ALL_enriched.xlsx'
    if p.exists():
        df=read_df(p,'supermarket_ALL')
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('商超名称'), country=first_nonempty(r.get('Country'), r.get('国家/地区')), city='',
                address=first_nonempty(r.get('总部'), r.get('地址')), website=r.get('网址'),
                employee_count=r.get('员工数量'), annual_revenue=first_nonempty(r.get('年营收'),r.get('营收币种')),
                founded=r.get('成立时间'), description=first_nonempty(r.get('公司介绍'),r.get('一句话简介')),
                business_type=first_nonempty(r.get('公司类型'),'retailer'), categories=r.get('行业'),
                source_file=p.name, source_sheet='supermarket_ALL', source_row=i,
                source_type='retailer', source_weight=.90)
    p=D/'2024美国零售100强.csv'
    if p.exists():
        df=read_df(p)
        for i,r in rows(df):
            add_record(records,
                company_name=r.get('公司'), country='United States',
                annual_revenue=first_nonempty(r.get('2023美国零售额(亿美元)'),r.get('2023全球零售额(亿美元)')),
                business_type='retailer', categories='retail',
                source_file=p.name, source_sheet='(csv)', source_row=i, source_id=r.get('排名'),
                source_type='retailer', source_weight=.85)
    for fn,sheet in [('全球专业宠物零售商名单_完整整理版_最终_副本.xlsx','全球专业宠物零售商名单_完整整理版_最终'),('美国主要宠物专业零售商.xlsx','全球专业宠物零售商名单_完整整理版_最终')]:
        p=G/fn
        if not p.exists(): continue
        df=read_df(p,sheet)
        for i,r in rows(df):
            region=clean(r.get('地区')); cc=country_code_of(region)
            add_record(records,
                company_name=r.get('客户名称'), country=country_display(cc,region), city=r.get('总部'),
                website=r.get('官方网站'), phone=r.get('电话'), business_type=first_nonempty(r.get('业务类型'),'retailer'),
                categories=r.get('主营产品/服务'), description=r.get('公司介绍'), founded=r.get('创立时间'),
                annual_revenue=r.get('规模/地位'),
                source_file=fn, source_sheet=sheet, source_row=i, source_id=r.get('排名'),
                source_type='retailer', source_weight=.85)
    p=G/'Obsidian零售商情报汇总_PRO.xlsx'
    if p.exists():
        df=read_df(p,'Sheet1')
        for i,r in rows(df):
            region=clean(r.get('Primary Region/Country')); cc=country_code_of(region)
            add_record(records,
                company_name=r.get('Retailer Name'), country=country_display(cc,region), city=r.get('HQ'),
                description=first_nonempty(r.get('Official Intro'),r.get('Brief Introduction/Positioning')),
                annual_revenue=r.get('Revenue/Scale'), employee_count=r.get('Employees'), founder=r.get('Founder'),
                founded=r.get('Founded Year'), business_type='retailer', categories='retail',
                source_file=p.name, source_sheet='Sheet1', source_row=i,
                source_type='retailer', source_weight=.80)
    p=G/'英国市场.xlsx'
    if p.exists():
        df=read_df(p,'Sheet1',)
        # header row is first data row
        cols=[clean(c) for c in df.columns]
        for i,r in rows(df):
            name=first_nonempty(r.get('Unnamed: 0'), list(r.values())[0] if len(r) else '')
            if not name or name=='客户简称': continue
            add_record(records,
                company_name=name, country='United Kingdom', business_type='retailer', categories='retail',
                description=first_nonempty(r.get('Unnamed: 2')), source_file=p.name, source_sheet='Sheet1', source_row=i,
                source_type='retailer', source_weight=.78)

def add_brand(brands, **kw):
    name=clean(kw.get('brand_name'))
    if not name or name in {'...','..','.','无','无..','—','-'} or len(norm_name(name))<2: return
    brands.append({
        'brand_name':name,
        'owner_company':clean(kw.get('owner_company')),
        'country':clean(kw.get('country')),
        'categories':split_cats(kw.get('categories')),
        'description':clean(kw.get('description'))[:1000],
        'website':clean(kw.get('website')),
        'brand_type':clean(kw.get('brand_type')),
        'platform':clean(kw.get('platform')),
        'url':clean(kw.get('url')),
        'source_file':kw.get('source_file'),
        'source_sheet':kw.get('source_sheet'),
        'source_row':kw.get('source_row'),
        'source_weight':float(kw.get('source_weight',.5)),
    })

def adapter_brands(brands):
    p=G/'亚宠展企业品牌1.xlsx'
    if p.exists():
        df=read_df(p,'品牌 Brands')
        for i,r in rows(df):
            addr=clean(r.get('地址(地区)'))
            add_brand(brands, brand_name=r.get('品牌名称'), owner_company=r.get('所属企业'),
                country=country_display(country_code_of('',addr),addr), categories=r.get('主要宠物产品品类'),
                description=r.get('品牌简介'), website=r.get('品牌网站'), brand_type=r.get('行业属性(标签)'),
                source_file=p.name, source_sheet='品牌 Brands', source_row=i, source_weight=.85)
    p=G/'PetFairAsia2026_宠物企业品牌全量数据库.xlsx'
    if p.exists():
        df=read_df(p,'品牌 Brands')
        for i,r in rows(df):
            addr=clean(r.get('地址(地区)'))
            add_brand(brands, brand_name=r.get('品牌名称'), owner_company=r.get('所属企业'),
                country=country_display(country_code_of('',addr),addr), categories=r.get('主要宠物产品品类'),
                description=r.get('品牌简介'), website=r.get('品牌网站'), brand_type=r.get('行业属性(标签)'),
                source_file=p.name, source_sheet='品牌 Brands', source_row=i, source_weight=.85)
    p=D/'宠物品牌店铺清单_2026-09-03.csv'
    if p.exists():
        df=read_df(p)
        for i,r in rows(df):
            add_brand(brands, brand_name=r.get('店铺名称'), owner_company=r.get('品牌所属企业方'),
                country=country_display(country_code_of(r.get('总部国家/地区')),r.get('总部国家/地区')),
                categories=first_nonempty(r.get('主要品类'),r.get('细分品类')), description=r.get('企业说明'),
                brand_type=r.get('品牌类型'), platform=r.get('平台'), url=r.get('店铺链接'),
                source_file=p.name, source_sheet='(csv)', source_row=i, source_weight=.75)
    # Amazon brand sheets in 宠物产业企业清单
    p=G/'宠物产业企业清单_核实版_2026.xlsx'
    if p.exists():
        for sheet in ['5-亚马逊宠物窝Top30','6-亚马逊猫爬架Top20','7-亚马逊智能喂食饮水Top20']:
            try: df=read_df(p,sheet)
            except Exception: continue
            for i,r in rows(df):
                add_brand(brands, brand_name=r.get('品牌名'), owner_company=first_nonempty(r.get('品牌所属公司/国家(若可查)'),r.get('品牌国家或所属公司')),
                    categories=first_nonempty(r.get('主打产品类型'),sheet), description='', website=r.get('独立站'),
                    url=first_nonempty(r.get('代表产品链接'),r.get('代表ASIN')), brand_type='amazon_brand',
                    source_file=p.name, source_sheet=sheet, source_row=i, source_weight=.70)

def adapter_country_profiles(profiles):
    for fn,sheet in [('全球宠物市场国家档案_2026.xlsx','Country Profiles'),('全球宠物市场国家档案_东南亚_2026.xlsx','Country Profiles')]:
        p=G/fn
        if not p.exists(): continue
        df=read_df(p,sheet)
        for i,r in rows(pd.DataFrame([r]) if False else df):
            country=first_nonempty(r.get('Country'), r.get('国家'))
            if not country: continue
            d={clean(k):clean(v) for k,v in r.items() if clean(k)!='Country'}
            d['country']=country
            d['country_code']=clean(r.get('ISO code (alpha-2)')) or country_code_of(country)
            d['source_file']=fn
            profiles.append(d)

# ---------------- 合并 ----------------
class DSU:
    def __init__(self,n): self.p=list(range(n)); self.sz=[1]*n
    def find(self,x):
        while self.p[x]!=x:
            self.p[x]=self.p[self.p[x]]; x=self.p[x]
        return x
    def union(self,a,b):
        a=self.find(a); b=self.find(b)
        if a==b: return
        if self.sz[a]<self.sz[b]: a,b=b,a
        self.p[b]=a; self.sz[a]+=self.sz[b]

def build(records, brands, profiles):
    # 清理 url/domain 平台
    platform_domains={'wordpress.com','wixsite.com','weebly.com','shopify.com','etsy.com','amazon.com','alibaba.com','made-in-china.com','1688.com','taobao.com','tmall.com','jd.com','facebook.com','linkedin.com','instagram.com'}
    for r in records:
        if r.get('domain') in platform_domains: r['domain']=''
    # DSU：先统计 key 频次，共享总机/公共邮箱不参与合并
    dsu=DSU(len(records)); keymap={}
    record_keys=[]; key_counts=Counter()
    for r in records:
        keys=[]
        if r['domain']: keys.append('d:'+r['domain'])
        if r['email'] and r['email'].split('@')[-1] not in GENERIC_DOMAINS:
            keys.append('e:'+r['email'].lower())
        nn=norm_name(r['company_name'])
        if r['country_code'] and len(nn)>=4 and nn not in GENERIC_NAMES:
            keys.append('n:'+nn+'|'+r['country_code'])
        digits=re.sub(r'\D','',r['phone'])
        if r['country_code'] and len(digits)>=7:
            keys.append('p:'+digits+'|'+r['country_code'])
        record_keys.append(keys); key_counts.update(keys)
    for idx,keys in enumerate(record_keys):
        for k in keys:
            if k.startswith('p:') and key_counts[k] > 3: continue
            if k.startswith('e:') and key_counts[k] > 4: continue
            if k in keymap: dsu.union(idx,keymap[k])
            else: keymap[k]=idx
    groups=defaultdict(list)
    for i in range(len(records)): groups[dsu.find(i)].append(i)
    masters=[]; source_rows=[]; contact_rows=[]; used_ids={}
    type_map={'manufacturer':'Manufacturer','retailer':'Retailer','distributor':'Distributor','brand':'Brand','service':'Service','unknown':'Other'}
    for gid,idxs in groups.items():
        rs=[records[i] for i in idxs]
        rs.sort(key=lambda r:(-r['source_weight'], -sum(bool(r[k]) for k in ['country_code','website','email','phone','description','categories','founded_year'])))
        best=rs[0]
        def pick(k):
            for r in rs:
                if r.get(k): return r[k]
            return ''
        preferred=[r for r in rs if r['country_code'] and r['source_weight']>=.85]
        country=Counter(r['country_code'] for r in (preferred or rs) if r['country_code']).most_common(1)
        cc=country[0][0] if country else ''
        name=pick('company_name')
        # 名称优先级：高权重来源；若最高权重是中文，仍保留中文，同时保留英文名
        name_en=next((r['company_name_en'] or (r['company_name'] if not is_cjk(r['company_name']) else '') for r in rs if (r['company_name_en'] or not is_cjk(r['company_name']))), '')
        name_local=next((r['company_name_local'] or (r['company_name'] if is_cjk(r['company_name']) else '') for r in rs if (r['company_name_local'] or is_cjk(r['company_name']))), '')
        cats=[]; types=[]; srcs=[]; brands_all=[]
        for r in rs:
            cats+=r['categories']; types.append(r['business_type']); srcs.append(r['source_file']); brands_all+=r['brands']
        cats=list(dict.fromkeys(cats))[:12]; srcs=list(dict.fromkeys(srcs)); brands_all=list(dict.fromkeys(brands_all))[:20]
        btype=next((t for t in types if t and t!='unknown'),'unknown')
        filled=sum(bool(pick(k)) for k in ['country_code','website','email','phone','description','categories','founded_year','employee_count','address'])
        confidence=round(min(.99, .45*best['source_weight']+.55*(filled/9)),3)
        flags=[]
        if not cc: flags.append('missing_country')
        if not pick('website'): flags.append('missing_website')
        if len(rs)==1: flags.append('single_source')
        if not cats: flags.append('missing_category')
        if best['source_weight']<.5: flags.append('low_confidence_source')
        key=(pick('domain') or norm_name(name)+'|'+cc)
        base_cid='PC-'+hashlib.sha1(key.encode('utf-8')).hexdigest()[:10].upper()
        cid=base_cid
        if cid in used_ids:
            used_ids[cid]+=1; cid=f'{base_cid}-{used_ids[cid]}'
        else:
            used_ids[cid]=1
        master={
            'company_id':cid,'company_name':name,'company_name_en':name_en,'company_name_local':name_local,
            'country':country_display(cc,pick('country')),'country_code':cc,'region':pick('region'),
            'province':pick('province'),'city':pick('city'),'address':pick('address'),
            'website':pick('website'),'domain':pick('domain'),
            'business_type':btype,'business_type_label':type_map.get(btype,'Other'),
            'categories':'; '.join(cats),'description':pick('description')[:1500],
            'founded_year':pick('founded_year'),'employee_count':pick('employee_count'),'annual_revenue':pick('annual_revenue'),
            'founder':pick('founder'),'certifications':pick('certifications'),'export_markets':pick('export_markets'),
            'customers':pick('customers'),'brands':'; '.join(brands_all),
            'linkedin':pick('linkedin'),'facebook':pick('facebook'),'instagram':pick('instagram'),
            'has_email':int(any(r['email'] for r in rs)),'has_phone':int(any(r['phone'] for r in rs)),
            'source_count':len(srcs),'source_files':'; '.join(srcs),'source_priority':best['source_weight'],
            'confidence':confidence,'quality_flags':'; '.join(flags),
        }
        masters.append(master)
        for r in rs:
            r['company_id']=cid
            source_rows.append(r)
            if r['email'] or r['phone'] or r['contact_name']:
                contact_rows.append({
                    'company_id':cid,'company_name':name,'contact_name':r['contact_name'],
                    'contact_title':r['contact_title'],'email':r['email'],'phone':r['phone'],
                    'source_file':r['source_file'],'source_sheet':r['source_sheet'],'source_row':r['source_row'],
                })
    # 品牌去重
    bmap={}
    for b in brands:
        k=norm_name(b['brand_name'])+'|'+norm_name(b['owner_company'])
        if k not in bmap:
            bmap[k]=b; bmap[k]['source_count']=1
        else:
            bmap[k]['source_count']+=1
            if b['source_weight']>bmap[k]['source_weight']: bmap[k].update({x:b[x] for x in ['description','website','brand_type','platform','url','source_file','source_sheet','source_row','source_weight']})
    brands_out=list(bmap.values())
    for i,b in enumerate(brands_out,1):
        b['brand_id']='BR-'+hashlib.sha1((norm_name(b['brand_name'])+'|'+norm_name(b['owner_company'])).encode()).hexdigest()[:8].upper()
    # 联系人去重
    cmap={}
    for c in contact_rows:
        k=(c['company_id'], (c['email'] or '').lower(), re.sub(r'\D','',c['phone']))
        if k not in cmap: cmap[k]=c
    contacts_out=list(cmap.values())
    return masters, source_rows, brands_out, contacts_out

def export(masters, sources, brands, contacts, profiles):
    def write_csv(name, rows, cols):
        with open(OUT/name,'w',newline='',encoding='utf-8-sig') as f:
            w=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore'); w.writeheader()
            for r in rows: w.writerow({c:r.get(c,'') for c in cols})
    master_cols=['company_id','company_name','company_name_en','company_name_local','country','country_code','region','province','city','address','website','domain','business_type','business_type_label','categories','description','founded_year','employee_count','annual_revenue','founder','certifications','export_markets','customers','brands','linkedin','facebook','instagram','has_email','has_phone','source_count','source_files','source_priority','confidence','quality_flags']
    write_csv('companies_master.csv',masters,master_cols)
    source_cols=['company_id','company_name','company_name_en','company_name_local','country','country_code','region','province','city','address','website','domain','email','phone','contact_name','contact_title','business_type','categories','products','description','founded_year','employee_count','annual_revenue','founder','certifications','export_markets','customers','brands','linkedin','facebook','instagram','source_file','source_sheet','source_row','source_id','source_type','source_weight']
    write_csv('companies_sources.csv',sources,source_cols)
    brand_cols=['brand_id','brand_name','owner_company','country','categories','description','website','brand_type','platform','url','source_count','source_file','source_sheet','source_row','source_weight']
    write_csv('brands.csv',brands,brand_cols)
    retailer_cols=['company_id','company_name','country','country_code','website','city','address','business_type','categories','description','founded_year','employee_count','annual_revenue','source_count','source_files','confidence']
    retailers=[m for m in masters if m['business_type']=='retailer']
    write_csv('retailers.csv',retailers,retailer_cols)
    contact_cols=['company_id','company_name','contact_name','contact_title','email','phone','source_file','source_sheet','source_row']
    write_csv('contacts.csv',contacts,contact_cols)
    # 国家档案
    if profiles:
        cols=[]
        for p in profiles:
            for k in p:
                if k not in cols: cols.append(k)
        with open(OUT/'country_profiles.csv','w',newline='',encoding='utf-8-sig') as f:
            w=csv.DictWriter(f,fieldnames=cols,extrasaction='ignore'); w.writeheader()
            for p in profiles: w.writerow(p)
    # GPI 导入表
    contact_map={}
    for c in contacts:
        cid=c['company_id']
        if cid not in contact_map and (c.get('email') or c.get('phone')):
            contact_map[cid]=c
    imp=[]
    for m in masters:
        imp.append({
            '公司名称':m['company_name'],'英文公司名称':m['company_name_en'],'国家':m['country'],
            '业务类型':m['business_type_label'],'LOGO':'','LinkedIn':m['linkedin'],'Facebook':m['facebook'],
            '品类':m['categories'],'省份城市':', '.join(x for x in [m['province'],m['city']] if x),
            '详细地址':m['address'],'英文简介':'','企业简介':m['description'],'企业品牌':m['brands'],
            '网站':m['website'],'联系方式':', '.join(x for x in [(contact_map.get(m['company_id']) or {}).get('email',''),(contact_map.get(m['company_id']) or {}).get('phone','')] if x),
            '创始人':m['founder'],'创立年份':m['founded_year'],'员工人数':m['employee_count'],
            '认证':m['certifications'],'出口国家':m['export_markets'],'合作客户':m['customers'],
            '数据来源':m['source_files'],'备注':m['quality_flags'],
        })
    pd.DataFrame(imp).to_excel(OUT/'gpi_import_ready.xlsx',index=False)
    # SQLite
    def flat(df):
        df=df.copy()
        seen={}
        cols=[]
        for c in df.columns:
            base=str(c); n=seen.get(base,0)
            cols.append(base if n==0 else f'{base}_{n}')
            seen[base]=n+1
        df.columns=cols
        for c in df.columns:
            df[c]=df[c].map(lambda x: '; '.join(map(str,x)) if isinstance(x,(list,tuple)) else (json.dumps(x,ensure_ascii=False) if isinstance(x,dict) else x))
        return df
    con=sqlite3.connect(OUT/'petinos_companies.db')
    flat(pd.DataFrame(masters)).to_sql('companies',con,if_exists='replace',index=False)
    flat(pd.DataFrame(sources)).to_sql('company_sources',con,if_exists='replace',index=False)
    flat(pd.DataFrame(brands)).to_sql('brands',con,if_exists='replace',index=False)
    flat(pd.DataFrame(contacts)).to_sql('contacts',con,if_exists='replace',index=False)
    flat(pd.DataFrame(profiles)).to_sql('country_profiles',con,if_exists='replace',index=False)
    con.close()

def quality_report(masters, sources, brands, contacts, profiles, stats, errors):
    total_src=len(sources); total_m=len(masters); merged=total_src-total_m
    cc=Counter(m['country_code'] for m in masters if m['country_code'])
    types=Counter(m['business_type'] for m in masters)
    fields=['website','categories','description','founded_year','employee_count','address','city','country_code']
    cov={f:round(sum(1 for m in masters if m.get(f))/max(1,total_m)*100,1) for f in fields}
    src_counts=Counter(s['source_file'] for s in sources)
    conf=Counter()
    for m in masters:
        c=m['confidence']; conf['0.8+' if c>=.8 else '0.6-0.8' if c>=.6 else '<0.6']+=1
    lines=[]
    lines.append('# GPI / PetInOS 多源企业数据清洗报告\n')
    lines.append(f'- 生成时间：{pd.Timestamp.now().strftime("%Y-%m-%d %H:%M")}')
    lines.append(f'- 输入文件：{len(FILES)}（成功处理 {len(stats)} 个适配器，错误 {len(errors)} 个）')
    lines.append(f'- 原始公司记录：**{total_src:,}**')
    lines.append(f'- 去重后公司：**{total_m:,}**（合并掉 {merged:,} 条重复/多联系人记录）')
    lines.append(f'- 品牌记录：**{len(brands):,}**')
    lines.append(f'- 联系人/联系方式：**{len(contacts):,}**')
    lines.append(f'- 国家档案：**{len(profiles):,}**\n')
    lines.append('## 字段覆盖率（去重后公司）\n')
    lines.append('| 字段 | 覆盖率 |\n|---|---:|')
    for f,v in cov.items(): lines.append(f'| {f} | {v}% |')
    lines.append('\n## 国家分布 Top 20\n')
    lines.append('| 国家码 | 公司数 |\n|---|---:|')
    for k,v in cc.most_common(20): lines.append(f'| {k} | {v:,} |')
    lines.append('\n## 业务类型\n')
    lines.append('| 类型 | 公司数 |\n|---|---:|')
    for k,v in types.most_common(): lines.append(f'| {k} | {v:,} |')
    lines.append('\n## 置信度分布\n')
    lines.append('| 区间 | 公司数 |\n|---|---:|')
    for k in ['0.8+','0.6-0.8','<0.6']: lines.append(f'| {k} | {conf.get(k,0):,} |')
    lines.append('\n## 来源记录数 Top 20\n')
    lines.append('| 来源文件 | 记录数 |\n|---|---:|')
    for k,v in src_counts.most_common(20): lines.append(f'| {k} | {v:,} |')
    lines.append('\n## 适配器运行\n')
    lines.append('| 适配器 | 新增记录 | 状态 |\n|---|---:|---|')
    for name,n in stats: lines.append(f'| {name} | {n:,} | ok |')
    for e in errors: lines.append(f'| {e[0]} | - | {e[1]} |')
    lines.append('\n## 已知问题 / 跳过\n')
    lines.append('- `企业查询数据导出-【爱企查】-D700144717017844322149850.xls`：OLE 复合文档损坏（`CompDocError: seen[2] == 4`），未解析；如有未损坏副本可补入。')
    lines.append('- `supermarket_ALL.csv`：与 `supermarket_ALL_enriched.xlsx` 重复，未重复导入。')
    lines.append('- `全球专业宠物零售商名单_Top100.xlsx`：多 sheet 标题/合并单元格严重，与完整版零售商名单重复，未单独解析。')
    lines.append('- `gpi-company-import-template.xlsx`：导入模板，不是数据源。')
    lines.append('- `中国头部猫粮代工厂.csv`：只有“创立品牌/地点/特点”，没有可核实公司全称，未强行做成公司记录。')
    lines.append('- `英国市场.xlsx`：只有客户简称/类型/备注，已按零售商低信息记录导入。')
    lines.append('\n## 数据口径\n')
    lines.append('- `companies_master.csv`：一行一家公司；保留来源、置信度、质量标记；邮箱/电话只放 `contacts.csv`，主表用 `has_email/has_phone` 标记。')
    lines.append('- `companies_sources.csv`：每条来源记录，带 `company_id` 回链，便于审计。')
    lines.append('- `contacts.csv`：联系人/邮箱/电话，属于受限数据，不应进入 GPI 公开索引。')
    lines.append('- `brands.csv`：品牌级数据，和公司表分开，避免把品牌当公司。')
    lines.append('- `country_profiles.csv`：国家市场档案，不是公司记录。')
    lines.append('\n## 建议\n')
    lines.append('1. 先用 `companies_master.csv` 做 GPI 本地索引，联系人只走 REST 解锁。')
    lines.append('2. 对 `confidence < 0.6` 的记录做人工抽检，尤其是只有邮箱/姓名、没有官网的记录。')
    lines.append('3. 品牌表与公司表做人工绑定后再进 PetInOS 商品推荐。')
    lines.append('4. 爱企查文件如能恢复，补入中国工商注册数据会显著提升中国公司覆盖。')
    skip={
      '企业查询数据导出-【爱企查】-D700144717017844322149850.xls':'OLE 复合文档损坏，未解析',
      'supermarket_ALL.csv':'与 supermarket_ALL_enriched.xlsx 重复',
      '全球专业宠物零售商名单_Top100.xlsx':'多 sheet 标题/合并单元格，与完整版重复',
      'gpi-company-import-template.xlsx':'GPI 导入模板，不是数据源',
      '中国头部猫粮代工厂.csv':'只有品牌/地点/特点，无公司全称',
      '2.xlsx':'与 GEO-4 Pet product Stores 重复',
      '3.xlsx':'与 GEO-4 B 重复',
      '4.xlsx':'与 GEO-5 重复',
      '亚宠展参展商公司信息清单_修正前备份.xlsx':'与补全版重复',
      '宠物品牌店铺清单_2026-09-03.csv':'品牌/店铺，进 brands.csv',
      '亚宠展企业品牌1.xlsx':'品牌，进 brands.csv',
      '全球宠物市场国家档案_2026.xlsx':'国家档案，进 country_profiles.csv',
      '全球宠物市场国家档案_东南亚_2026.xlsx':'国家档案，进 country_profiles.csv',
    }
    file_rows=[]
    for pth in FILES:
        n=src_counts.get(pth.name,0)
        if n: st=f'公司记录 {n:,}'
        elif pth.name in skip: st=skip[pth.name]
        elif pth.name in {'PetFairAsia2026_宠物企业品牌全量数据库.xlsx'}: st='企业已解析；品牌进 brands.csv'
        elif pth.name in {'亚宠展企业品牌1.xlsx'}: st='品牌，进 brands.csv'
        else: st='未产生公司记录'
        file_rows.append({'file':pth.name,'exists':pth.exists(),'size_mb':round(pth.stat().st_size/1048576,2) if pth.exists() else 0,'status':st})
    pd.DataFrame(file_rows).to_csv(OUT/'file_coverage.csv',index=False,encoding='utf-8-sig')
    lines.append('\n## 文件级覆盖（52 个输入）\n')
    lines.append('| 文件 | 状态 |\n|---|---|')
    for r in file_rows: lines.append(f"| {r['file']} | {r['status']} |")
    (REP/'quality_report.md').write_text('\n'.join(lines),encoding='utf-8')
    # 人工复核工作簿
    review=masters[:]
    review=sorted(review,key=lambda x:(-float(x.get('confidence') or 0),-int(x.get('source_count') or 0)))[:5000]
    rcols=['company_id','company_name','company_name_en','country','business_type_label','categories','website','city','address','founded_year','employee_count','source_count','confidence','quality_flags']
    with pd.ExcelWriter(OUT/'gpi_cleaned_review.xlsx',engine='openpyxl') as w:
        pd.DataFrame([
            {'项目':'输入文件','值':len(FILES)},
            {'项目':'原始公司记录','值':total_src},
            {'项目':'去重后公司','值':total_m},
            {'项目':'品牌','值':len(brands)},
            {'项目':'联系人','值':len(contacts)},
            {'项目':'国家档案','值':len(profiles)},
            {'项目':'说明','值':'companies_review 为置信度最高的 5000 家；完整数据见 companies_master.csv / gpi_import_ready.xlsx'},
        ]).to_excel(w,sheet_name='README',index=False)
        pd.DataFrame(review)[rcols].to_excel(w,sheet_name='companies_review',index=False)
        bcols=['brand_id','brand_name','owner_company','country','categories','website','source_count']
        pd.DataFrame(brands).head(3000)[bcols].to_excel(w,sheet_name='brands',index=False)
        pd.DataFrame(profiles).to_excel(w,sheet_name='country_profiles',index=False)
        pd.DataFrame(file_rows).to_excel(w,sheet_name='file_coverage',index=False)
    summary={'input_files':len(FILES),'source_records':total_src,'companies':total_m,'merged':merged,
             'brands':len(brands),'contacts':len(contacts),'country_profiles':len(profiles),
             'countries':len(cc),'errors':len(errors),'stats':stats}
    (REP/'run_summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    return summary

def main():
    records=[]; brands=[]; profiles=[]; stats=[]; errors=[]
    adapters=[
        ('37国企业名录',adapter_37),('广交会232家',adapter_guangjiao),('亚宠展参展商',adapter_asiacontainer),
        ('PetFairAsia企业',adapter_petfair),('宠物展商名录合并',adapter_expo_merge),('PetTradeShow',adapter_tradeshows),
        ('pet_companies',adapter_pet_companies),('全球宠物商品制造商',adapter_global_manufacturers),
        ('GEO-1',adapter_geo1),('GEO-4/5/2联系人',adapter_geo_contacts),('GEO-7供应商',adapter_geo7),
        ('source1-5邮件线索',adapter_source_lists),('中国工商导出',adapter_cn_exports),
        ('中国供应商/制造商/CIPS',adapter_cn_suppliers),('零售商/商超',adapter_retailers),
    ]
    for name,fn in adapters:
        before=len(records)
        try:
            fn(records)
            stats.append((name,len(records)-before))
            print(f'{name}: +{len(records)-before}')
        except Exception as e:
            err=f'{type(e).__name__}: {e}'
            errors.append((name,err)); print(f'!! {name}: {err}')
    try:
        adapter_brands(brands); print(f'brands: {len(brands)}')
    except Exception as e:
        errors.append(('brands',f'{type(e).__name__}: {e}')); print('!! brands',e)
    try:
        adapter_country_profiles(profiles); print(f'profiles: {len(profiles)}')
    except Exception as e:
        errors.append(('country_profiles',f'{type(e).__name__}: {e}')); print('!! profiles',e)

    print('source records',len(records))
    masters,sources,brands_out,contacts=build(records,brands,profiles)
    print('masters',len(masters),'sources',len(sources),'brands',len(brands_out),'contacts',len(contacts))
    export(masters,sources,brands_out,contacts,profiles)
    summary=quality_report(masters,sources,brands_out,contacts,profiles,stats,errors)
    print(json.dumps(summary,ensure_ascii=False,indent=2))

if __name__=='__main__':
    main()
