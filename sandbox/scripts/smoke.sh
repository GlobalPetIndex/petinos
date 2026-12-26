#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
wait_db
echo "companies: $(psql_super -tA -c 'SELECT count(*) FROM petin_core.companies')"
echo "quotes:    $(psql_super -tA -c 'SELECT count(*) FROM petin_core.quotes')"
echo "evidence:  $(psql_super -tA -c 'SELECT count(*) FROM petinos.evidence')"
echo "skills:    $(psql_super -tA -c 'SELECT count(*) FROM petinos.skills')"
echo "risks:     $(psql_super -tA -c 'SELECT count(*) FROM petinos.risk_alerts')"
echo "quote check: $(psql_super -tA -c "SELECT id || ' total=' || total || ' margin=' || margin_pct || ' matches=' || total_matches_lines FROM petinos.v_quote_check")"
echo "ro can read: $(dc exec -T db psql -U petin_ro -d "$POSTGRES_DB" -tA -c 'SELECT count(*) FROM petinos.v_company_search')"
if dc exec -T db psql -U petin_ro -d "$POSTGRES_DB" -c 'CREATE TABLE petin_core.should_fail(id int)' >/dev/null 2>&1; then
  echo "ERROR: read-only role can write" >&2
  exit 1
else
  echo "ro write denied: ok"
fi
