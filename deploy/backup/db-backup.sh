#!/bin/bash
# PetInOS — PostgreSQL nightly backup with retention + restore drill.
#
# Installed 2026-10-31. Mirrors /opt/petinos/scripts/backup_pg.sh (the first-gen
# house pattern) so both products are backed up the same way and one runbook
# covers both.
#
# Why this exists: deploy-db-1 lives in a Docker volume and had **no off-volume
# copy at all** until now. The whole second-gen product — tenants, users,
# sessions, quotes, versions, documents, GEO runs, compliance ledger — was one
# `docker compose down -v` away from being gone.
#
# Scope: database ONLY. It never touches /etc/nginx, the app image, or the
# first-gen services (petin-web / petin-api / petin-db-1).
#
# Usage:  backup_pg.sh            (normal nightly run)
#         backup_pg.sh --drill    (also restore into a throwaway DB and verify)

set -uo pipefail

DEST=/opt/petinos-backups
KEEP=14
CONTAINER=deploy-db-1
DBUSER=petinos
DBNAME=petinos
STAMP=$(date -u +%Y%m%d-%H%M)
OUT="$DEST/petinos-$STAMP.dump"

mkdir -p "$DEST"
# 600: the dump contains password hashes (scrypt), session tokens and encrypted
# SMTP/GEO keys. A world-readable backup would undo the app's own controls.
chmod 700 "$DEST"

echo "=== $(date -u +%FT%TZ) petinos backup start ==="

# 1. Dump. Custom format keeps it one file and allows selective/parallel restore.
docker exec "$CONTAINER" pg_dump -U "$DBUSER" -d "$DBNAME" -Fc -Z6 > "$OUT".tmp
RC=$?
if [ $RC -ne 0 ]; then
  echo "FAIL pg_dump rc=$RC"
  rm -f "$OUT".tmp
  exit 1
fi
mv "$OUT".tmp "$OUT"
chmod 600 "$OUT"

SIZE=$(stat -c%s "$OUT")
if [ "$SIZE" -lt 10240 ]; then
  echo "FAIL size: only $SIZE bytes — dump is almost certainly truncated"
  exit 1
fi

# 2. Integrity: the archive must be able to list its own table of contents.
#    A truncated custom-format file still has a plausible size, so size alone
#    is not evidence; pg_restore -l reading it end to end is.
OBJS=$(docker exec -i "$CONTAINER" pg_restore -l < "$OUT" 2>/dev/null | grep -c '^[0-9]')
if [ "$OBJS" -lt 50 ]; then
  echo "FAIL integrity: only $OBJS objects listed"
  exit 1
fi

SHA=$(sha256sum "$OUT" | cut -c1-16)
echo "OK  $OUT  $(numfmt --to=iec "$SIZE")  objects=$OBJS  sha=$SHA"

# 3. Retention. Keep the newest $KEEP, prune the rest.
DEL=$(ls -1t "$DEST"/petinos-*.dump 2>/dev/null | tail -n +$((KEEP+1)))
if [ -n "$DEL" ]; then
  echo "$DEL" | while read -r f; do rm -f "$f"; echo "PRUNE $f"; done
fi

# 4. Optional drill: prove the archive actually restores, don't just assume it.
if [ "${1:-}" = "--drill" ]; then
  echo "--- restore drill ---"
  docker exec "$CONTAINER" psql -U "$DBUSER" -d postgres -q -c "DROP DATABASE IF EXISTS petinos_drill;" >/dev/null 2>&1
  docker exec "$CONTAINER" psql -U "$DBUSER" -d postgres -q -c "CREATE DATABASE petinos_drill;" >/dev/null 2>&1
  docker exec -i "$CONTAINER" pg_restore -U "$DBUSER" -d petinos_drill --no-owner --no-privileges < "$OUT" 2>&1 | tail -5

  SIG_SQL="SELECT (SELECT count(*) FROM petinos.tenants)||'/'||(SELECT count(*) FROM petinos.users)
        ||'/'||(SELECT count(*) FROM petinos.products)||'/'||(SELECT count(*) FROM petin_core.quotes)
        ||'/'||(SELECT count(*) FROM petinos.quote_versions)||'/'||(SELECT count(*) FROM petinos.gpi_master);"

  SRC_T=$(docker exec "$CONTAINER" psql -U "$DBUSER" -d "$DBNAME" -tAc \
    "SELECT count(*) FROM information_schema.tables WHERE table_schema IN ('petinos','petin_core','public');")
  DST_T=$(docker exec "$CONTAINER" psql -U "$DBUSER" -d petinos_drill -tAc \
    "SELECT count(*) FROM information_schema.tables WHERE table_schema IN ('petinos','petin_core','public');")
  SRC_R=$(docker exec "$CONTAINER" psql -U "$DBUSER" -d "$DBNAME" -tAc "$SIG_SQL")
  DST_R=$(docker exec "$CONTAINER" psql -U "$DBUSER" -d petinos_drill -tAc "$SIG_SQL")

  echo "tables src=$SRC_T dst=$DST_T"
  echo "rows(tenants/users/products/quotes/versions/gpi_master)"
  echo "     src=$SRC_R"
  echo "     dst=$DST_R"
  if [ "$SRC_T" = "$DST_T" ] && [ "$SRC_R" = "$DST_R" ]; then
    echo "DRILL PASS"
  else
    echo "DRILL FAIL"
  fi
  docker exec "$CONTAINER" psql -U "$DBUSER" -d postgres -q -c "DROP DATABASE IF EXISTS petinos_drill;" >/dev/null 2>&1
fi

echo "=== $(date -u +%FT%TZ) petinos backup end ==="
