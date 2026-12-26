#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); $1"; }
echo "1) playbook list"
curl -fsS "$BASE/api/playbook" | jqpy "assert d['total']==24, d['total']; print('   skills', d['total'], 'categories', len(d['categories']))"
echo "2) testing skill"
curl -fsS "$BASE/api/playbook/testing-certification" | jqpy "assert len(d['steps'])>=4; assert len(d['tables'])>=1; assert len(d['red_flags'])>=5; print('   steps',len(d['steps']),'tables',len(d['tables']),'flags',len(d['red_flags']))"
echo "3) audit skill"
curl -fsS "$BASE/api/playbook/factory-audit" | jqpy "assert 'BSCI' in json.dumps(d,ensure_ascii=False); print('   audit rows', len(d['tables'][0]['rows']))"
echo "4) email templates"
curl -fsS "$BASE/api/playbook/email-dev" | jqpy "assert len(d['templates'])>=10; print('   templates',len(d['templates']))"
echo "5) quote calculator/docs"
curl -fsS "$BASE/api/playbook/quote-margin" | jqpy "assert d['calculator']=='quote-margin'; print('   calculator ok')"
curl -fsS "$BASE/api/playbook/docs-expert" | jqpy "assert len(d['tables'])>=4; print('   doc tables',len(d['tables']))"
curl -fsS "$BASE/api/playbook/container-loading" | jqpy "assert d['calculator']=='container-loading'; print('   container calc ok')"
echo "PLAYBOOK OK"
