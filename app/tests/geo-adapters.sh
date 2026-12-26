#!/usr/bin/env bash
set -euo pipefail
BASE="${PETINOS_API:-http://127.0.0.1:7081}"
MOCK_PORT=7097
node tests/mock-geo.mjs "$MOCK_PORT" >/tmp/petinos-mock-geo.log 2>&1 & MPID=$!
trap 'kill $MPID 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$MOCK_PORT/health" >/dev/null 2>&1 && break; sleep .2; done
python3 - <<'PY'
import json,urllib.request
BASE='http://127.0.0.1:7081'; H={'Content-Type':'application/json','X-PetInOS-Role':'admin'}
def call(path,method='GET',body=None):
    data=json.dumps(body).encode() if body is not None else None
    r=urllib.request.urlopen(urllib.request.Request(BASE+path,data=data,method=method,headers=H)); return json.load(r)
project=call('/api/geo/projects','POST',{'name':'MOCK GEO','domain':'acme.com','brand':'Acme','aliases':['Acme'],'keywords':['test keyword'],'competitors':['Beta'],'market':'US'})
pid=project['id']
for provider,base,model in [('perplexity','http://127.0.0.1:7097/v1','sonar'),('gemini','http://127.0.0.1:7097/v1beta','mock'),('anthropic','http://127.0.0.1:7097/v1','mock')]:
    call('/api/geo/providers/'+provider,'PUT',{'apiKey':'test-key','baseUrl':base,'model':model,'enabled':True})
r=call(f'/api/geo/projects/{pid}/run','POST',{'providers':['perplexity','gemini','anthropic']})
assert len(r['results'])==3, r
for x in r['results']:
    assert x.get('brand_mentioned') is True, x
    assert x.get('domain_cited') is True, x
    assert x.get('citation_count',0)>=1, x
print('GEO ADAPTERS OK', [(x['provider'],x['citation_count'],x['recommendation_rank']) for x in r['results']])
PY
ENV_FILE="$(dirname "$0")/../../sandbox/.env"; [ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }
PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -p 55432 -U petinos -d petinos -q -c "DELETE FROM petinos.geo_runs WHERE project_id IN (SELECT id FROM petinos.geo_projects WHERE name='MOCK GEO'); DELETE FROM petinos.geo_projects WHERE name='MOCK GEO'; DELETE FROM petinos.geo_provider_keys WHERE provider IN ('perplexity','gemini','anthropic');" >/dev/null
