#!/usr/bin/env bash
# 单证导出回归：覆盖 A 族（报价/PI/CI/装箱单/合同）与 B 族（报关资料）。
#
# 为什么断言"页数"和"纸张方向"：这套版面的主要缺陷不是报错，而是
#   · 内容多出一行就悄悄变成第 2 页（第 2 页只有两条签名线）
#   · 报关单本该横版，被印成竖版后右侧几列直接裁掉
# 这两种都不会让接口报错，只能靠页数/尺寸兜住。
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"

PDFINFO="${PDFINFO_BIN:-pdfinfo}"
command -v "$PDFINFO" >/dev/null 2>&1 || PDFINFO="/opt/homebrew/bin/pdfinfo"
have_pdfinfo=0; command -v "$PDFINFO" >/dev/null 2>&1 && have_pdfinfo=1

# type:期望页数:期望方向
CASES="quote:1:portrait
quotation:1:portrait
pi:1:portrait
ci:1:portrait
pl:1:portrait
contract:2:portrait
customs_contract:2:portrait
customs_invoice:1:portrait
customs_pl:1:portrait
customs:1:landscape
customs_auth:1:portrait
po:1:portrait"

fail=0
skipped=0
while IFS=: read -r type pages orient; do
  [ -z "$type" ] && continue
  printf '%-18s ' "$type"

  out=$(BASE="$BASE" python3 - "$type" <<'PY'
import base64, json, os, sys, urllib.request
type_ = sys.argv[1]
base = os.environ['BASE'].rstrip('/')
payload = {'type': type_, 'data': {
  'seller': 'Ningbo Petsky Pet Products Co., Ltd.',
  'seller_address': 'No. 88 Jiangnan Road, Yinzhou District, Ningbo, Zhejiang 315100, China',
  'seller_tel': '+86 574 8888 6600', 'seller_email': 'sales@petsky-demo.com',
  'buyer': 'Pet Food Express GmbH',
  'buyer_address': 'Industriestrasse 24, 20095 Hamburg, Germany',
  'consignee': 'Pet Food Express GmbH',
  'currency': 'USD', 'incoterm': 'FOB Ningbo', 'date': '2026-11-01',
  'valid_until': '2026-12-01', 'contract_no': 'SC-2026-1042', 'invoice_no': 'CI-2026-1042',
  'pi_no': 'PI-2026-1042', 'pl_no': 'PL-2026-1042', 'quote_no': 'PQ-2026-1042',
  'po_no': 'PO-2026-1042', 'auth_no': 'WM-2026-1042', 'customs_no': '310120260000123456',
  'payment_terms': '30% T/T deposit, balance against B/L copy', 'lead_time': 35,
  'pol': 'Ningbo, China', 'pod': 'Hamburg, Germany', 'marks': 'PFE/HAMBURG/1-460',
  'lines': [
    {'description': 'Cat Scratching Post with Sisal Rope', 'model': 'PS-CS120', 'hs': '4421999090',
     'unit': 'PCS', 'moq': 500, 'qty': 600, 'unit_price': 12.3456,
     'cartons': 200, 'nw': 2400, 'gw': 2600, 'cbm': 12.8},
    {'description': 'Plush Pet Bed, Round, Washable Cover', 'model': 'PS-PB60', 'hs': '9404909000',
     'unit': 'PCS', 'moq': 300, 'qty': 480, 'unit_price': 8.5,
     'cartons': 120, 'nw': 960, 'gw': 1080, 'cbm': 9.6},
  ]}}
req = urllib.request.Request(base + '/api/documents/export',
                             data=json.dumps(payload).encode(),
                             headers={'Content-Type': 'application/json'})
r = json.load(urllib.request.urlopen(req, timeout=90))
assert r['type'] == type_, r
pdf = base64.b64decode(r['pdf_base64'])
assert pdf.startswith(b'%PDF-'), 'not a PDF'
open('/tmp/petinos-%s.pdf' % type_, 'wb').write(pdf)
print('%d\t%s' % (r['bytes'], r['filename']))
PY
)
  bytes_=$(echo "$out" | cut -f1); name=$(echo "$out" | cut -f2)

  # 文件名必须带上"这张单子自己的编号"，不能一律取 doc_no
  case "$type" in
    quote|quotation) want_no=PQ-2026-1042 ;;
    pi|proforma)     want_no=PI-2026-1042 ;;
    ci|customs_invoice) want_no=CI-2026-1042 ;;
    pl|customs_pl)   want_no=PL-2026-1042 ;;
    contract|customs_contract) want_no=SC-2026-1042 ;;
    customs)         want_no=310120260000123456 ;;
    customs_auth)    want_no=WM-2026-1042 ;;
    po)              want_no=PO-2026-1042 ;;
    *)               want_no='' ;;
  esac
  if [ -n "$want_no" ] && ! echo "$name" | grep -q "$want_no"; then
    echo "FAIL 文件名未带 ${want_no}（得到 ${name}）"; fail=1; continue
  fi

  if [ "$have_pdfinfo" = "1" ]; then
    got_pages=$("$PDFINFO" "/tmp/petinos-$type.pdf" | awk '/^Pages:/{print $2}')
    # 用 awk 判宽高：页面尺寸是浮点（594.96 x 841.92），bash 的 -gt 只吃整数，
    # 直接比较会报 illegal number 并被 set -e 吃掉，最后表现成"方向恒为 portrait"。
    got_orient=$("$PDFINFO" "/tmp/petinos-$type.pdf" \
      | sed -n 's/^Page size: *\([0-9.]*\) x \([0-9.]*\).*/\1 \2/p' \
      | awk '{ if (NR==1) print ($1 > $2 ? "landscape" : "portrait"); else print "portrait" }')
    [ -n "$got_orient" ] || got_orient=portrait
    if [ "$got_pages" != "$pages" ]; then
      echo "FAIL 页数 ${got_pages}，预期 ${pages}"; fail=1; continue
    fi
    if [ "$got_orient" != "$orient" ]; then
      echo "FAIL 方向 ${got_orient}，预期 ${orient}"; fail=1; continue
    fi
    echo "OK   ${bytes_}B  ${got_pages}页 ${got_orient}  $name"
  else
    echo "OK   ${bytes_}B  $name  (无 pdfinfo，跳过页数校验)"
  fi
done <<< "$CASES"

[ "$fail" = "0" ] || { echo "DOCUMENTS FAILED"; exit 1; }

# ── 带商品图的报价单 ────────────────────────────────────────────────────
# 两条硬要求，都属于"不会报错、只能靠测"的类型：
#   ① 图必须真的进 PDF（否则 PHOTO 列是空的，而"空图"和"不支持图"长得一模一样）
#   ② 有图/无图必须同页数（行高是固定 12mm 占位，填图不能把结尾顶到第 2 页）
# 同一份 payload 导两版做 A/B —— 别拿别的用例的 PDF 当基线，行数不同就没有可比性。
# 图用 public 下的本地图，不依赖公网：之前拿 example.com 当样本，三次里飘一次。
printf '%-18s ' "quote+photo"
out=$(BASE="$BASE" python3 - <<'PY'
import base64, json, os, urllib.request
base = os.environ['BASE'].rstrip('/')

def payload(with_photo):
    ls = [
      {'description': 'Cat Scratching Post with Sisal Rope', 'model': 'PS-CS120', 'hs': '4421999090',
       'unit': 'PCS', 'moq': 500, 'qty': 600, 'unit_price': 12.3456,
       'cartons': 200, 'nw': 2400, 'gw': 2600, 'cbm': 12.8},
      {'description': 'Plush Pet Bed, Round, Washable Cover', 'model': 'PS-PB60', 'hs': '9404909000',
       'unit': 'PCS', 'moq': 300, 'qty': 480, 'unit_price': 8.5,
       'cartons': 120, 'nw': 960, 'gw': 1080, 'cbm': 9.6},
      {'description': 'No photo on this line', 'model': 'PS-NP00', 'hs': '9404909000',
       'unit': 'PCS', 'moq': 100, 'qty': 100, 'unit_price': 3.1},
    ]
    if with_photo:
        ls[0]['image_url'] = '/login-art/pet-01.jpg'
        ls[1]['image_url'] = '/login-art/pet-02.jpg'
    return {'type': 'quote', 'data': {
        'seller': 'Ningbo Petsky Pet Products Co., Ltd.', 'buyer': 'Pet Food Express GmbH',
        'currency': 'USD', 'incoterm': 'FOB Ningbo', 'date': '2026-11-01',
        'quote_no': 'PQ-2026-1042', 'lead_time': 35, 'lines': ls}}

def export(pl, path):
    req = urllib.request.Request(base + '/api/documents/export',
                                 data=json.dumps(pl).encode(),
                                 headers={'Content-Type': 'application/json'})
    r = json.load(urllib.request.urlopen(req, timeout=90))
    open(path, 'wb').write(base64.b64decode(r['pdf_base64']))
    return r['bytes']

with_img = export(payload(True), '/tmp/petinos-quote-photo.pdf')
no_img = export(payload(False), '/tmp/petinos-quote-photo-none.pdf')
print('%d %d' % (with_img, no_img))
PY
)
set -- $out; with_bytes=$1; none_bytes=$2

if [ "$have_pdfinfo" = "1" ]; then
  with_pages=$("$PDFINFO" /tmp/petinos-quote-photo.pdf | awk '/^Pages:/{print $2}')
  none_pages=$("$PDFINFO" /tmp/petinos-quote-photo-none.pdf | awk '/^Pages:/{print $2}')
  if [ "$with_pages" != "$none_pages" ]; then
    echo "FAIL 带图 ${with_pages}页 / 无图 ${none_pages}页 —— 填图改变了分页"; fail=1
  elif [ "$with_bytes" -le $((none_bytes + 20000)) ]; then
    echo "FAIL 带图 ${with_bytes}B、无图 ${none_bytes}B —— 图没有真的进 PDF"; fail=1
  else
    echo "OK   ${with_bytes}B / 无图 ${none_bytes}B  同为 ${with_pages}页，图已内联"
  fi
else
  echo "OK   ${with_bytes}B / 无图 ${none_bytes}B  (无 pdfinfo，跳过页数校验)"
fi

# ── 真实报价单：渠道标记必须消失，每行的 HS 必须与接口一致 ────────────────
# 走真实库，因为要验的是「数据库 → quoteDetail → PDF」整条链路：`hs` 是服务端按品类
# join 出来的，用构造 payload 手填 hs 等于跳过了要验的那一段。
# 默认两张：Q-2026-0168（长 SKU + 猫爬架 4421.99）、Q-2026-0148（travel 碗 3924.10 +
# 多条明细）。依赖演示数据，拿不到时明确打 SKIP 并进汇总行，不静默跳过。
printf '%-18s %s\n' "real-quote" "（逐张真实单据）"
PDFTOTEXT="${PDFTOTEXT_BIN:-pdftotext}"
command -v "$PDFTOTEXT" >/dev/null 2>&1 || PDFTOTEXT="/opt/homebrew/bin/pdftotext"
REAL_IDS="${REAL_QUOTE_IDS:-Q-2026-0168 Q-2026-0148}"

if ! command -v "$PDFTOTEXT" >/dev/null 2>&1; then
  echo "SKIP 无 pdftotext"; skipped=$((skipped + 1))
else
  for RQ in $REAL_IDS; do
    printf '  %-16s ' "$RQ"
    real_out=$(BASE="$BASE" QID="$RQ" PDFTOTEXT="$PDFTOTEXT" python3 - <<'PY'
import base64, json, os, re, subprocess, sys, urllib.error, urllib.request
base = os.environ['BASE'].rstrip('/'); qid = os.environ['QID']

def get(path):
    return json.load(urllib.request.urlopen(base + path, timeout=60))

try:
    req = urllib.request.Request(base + '/api/quotes/' + qid + '/pdf', method='POST')
    r = json.load(urllib.request.urlopen(req, timeout=90))
except urllib.error.HTTPError as e:
    if e.code == 404:
        print('SKIP 演示报价不存在'); sys.exit(0)
    raise

open('/tmp/petinos-real-quote.pdf', 'wb').write(base64.b64decode(r['pdf_base64']))
text = subprocess.run([os.environ['PDFTOTEXT'], '-layout', '/tmp/petinos-real-quote.pdf', '-'],
                      capture_output=True, text=True).stdout
lines = get('/api/quotes/' + qid).get('lines') or []

# ① 渠道标记不能出现在客户单据上
if re.search(r'jfps', text, re.I):
    print('FAIL PDF 上仍有渠道标记 JFPS'); sys.exit(0)
# ② 接口说某行有码，PDF 上就必须有 —— 期望值逐行从接口取，不在测试里写死
missing = [l.get('hs') for l in lines if l.get('hs') and l.get('hs') not in text]
if missing:
    print('FAIL 接口给出的 HS 在 PDF 上找不到：%s' % ', '.join(missing)); sys.exit(0)
with_hs = [l['sku'] + '=' + l['hs'] for l in lines if l.get('hs')]
if not with_hs:
    print('SKIP 所有行都没有已确认的 HS，只验了渠道标记'); sys.exit(0)
print('OK   %d/%d 行有码：%s' % (len(with_hs), len(lines), ' '.join(with_hs)))
PY
)
    case "$real_out" in
      OK*)   echo "$real_out" ;;
      SKIP*) echo "$real_out"; skipped=$((skipped + 1)) ;;
      *)     echo "$real_out"; fail=1 ;;
    esac
  done
fi

[ "$fail" = "0" ] || { echo "DOCUMENTS FAILED"; exit 1; }
if [ "${skipped:-0}" -gt 0 ]; then
  echo "DOCUMENTS OK（${skipped} 项跳过，原因见上方 SKIP 行）"
else
  echo "DOCUMENTS OK"
fi
