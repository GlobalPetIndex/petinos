#!/usr/bin/env bash
#
# Rebuild electron/pg — the PostgreSQL that ships inside PetInOS.app.
#
# Why a script and not a committed directory: the tree is 103 MB of binaries.
# Putting that in git costs every clone forever, and it is reproducible from a
# pinned npm package. .gitignore excludes electron/pg; this script recreates it
# byte-for-byte enough to boot.
#
# Three transformations, each with a reason:
#
#   1. **lipo -thin arm64** on every universal binary. The upstream package
#      ships x86_64 + arm64 fat files; we only build a darwin-arm64 app, so the
#      Intel half is dead weight. 202 MB -> 103 MB.
#
#   2. **ICU duplicates collapsed to symlinks.** libicudata appears three times
#      (libicudata.77.dylib, .77.1.dylib and an unversioned alias) at ~21 MB
#      each. Two of them are already symlinks upstream but npm's tarball
#      extraction turns them into real copies on some macOS versions. Re-linking
#      them saves 42 MB and costs nothing: dyld follows symlinks.
#
#   3. **No relinking.** The npm package builds with LC_RPATH
#      `@loader_path/../lib`, so the tree is relocatable as-is — it survives
#      being copied into Contents/Resources/pg and then into /Applications.
#      install_name_tool is never run; if it ever needs to be, something is
#      wrong upstream.
#
# Usage:
#   bash electron/prepare-pg.sh            # into electron/pg
#   PG_DIR=/tmp/pgtestout bash electron/prepare-pg.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="${PG_DIR:-$ROOT/pg}"
PKG="@embedded-postgres/darwin-arm64"
VERSION="${PG_VERSION:-18.6.0-beta.19}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/petinos-pg.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n==> %s\n' "$1"; }

say "fetching $PKG@$VERSION"
cd "$WORK"
npm pack "$PKG@$VERSION" --silent >/dev/null
TARBALL="$(ls ./*.tgz | head -1)"
tar -xzf "$TARBALL"
# The tarball nests the binaries one level deeper than the repo layout:
#   package/native/{bin,lib,share}
# Accept either so a future packaging change does not silently produce an
# "empty" pg tree that only fails at first launch on a user's machine.
SRC=""
for cand in "$WORK/package/native" "$WORK/package"; do
  if [ -d "$cand/bin" ] && [ -d "$cand/lib" ] && [ -d "$cand/share" ]; then SRC="$cand"; break; fi
done
[ -n "$SRC" ] || { echo "tarball layout unexpected — no bin/lib/share under package/"; find "$WORK/package" -maxdepth 2 -type d | head -20; exit 1; }
echo "source: ${SRC#$WORK/}"

say "staging into $DEST"
rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$SRC/bin" "$SRC/lib" "$SRC/share" "$DEST/"
chmod -R u+w "$DEST"

before="$(du -sm "$DEST" | awk '{print $1}')"
echo "size after copy: ${before} MB"

# ---------------------------------------------------------------- 1. thin ---
say "thinning universal binaries to arm64"
THINNED=0; THIN_SKIP=0; THIN_FAIL=0
while IFS= read -r -d '' f; do
  archs="$(lipo -archs "$f" 2>/dev/null || true)"
  case "$archs" in
    ""|*"arm64"*"x86_64"*|*"x86_64"*"arm64"*)
      if lipo -thin arm64 "$f" -output "$f.thin" 2>/dev/null; then
        mv "$f.thin" "$f"; chmod u+w "$f"; THINNED=$((THINNED + 1))
      else
        rm -f "$f.thin"; THIN_FAIL=$((THIN_FAIL + 1)); echo "  ! could not thin: $f"
      fi
      ;;
    *) THIN_SKIP=$((THIN_SKIP + 1)) ;;
  esac
done < <(find "$DEST" -type f \( -perm -u+x -o -name '*.dylib' \) -print0)
echo "thinned=$THINNED already-thin=$THIN_SKIP failed=$THIN_FAIL"

# ------------------------------------------------------------ 2. ICU dedupe ---
say "collapsing duplicate ICU data libraries"
ICU_DIR="$DEST/lib"
KEEP=""
if [ -f "$ICU_DIR/libicudata.77.1.dylib" ]; then KEEP="libicudata.77.1.dylib"
elif [ -f "$ICU_DIR/libicudata.77.dylib" ]; then KEEP="libicudata.77.dylib"
fi
if [ -n "$KEEP" ]; then
  for dup in libicudata.dylib libicudata.77.dylib libicudata.77.1.dylib; do
    [ "$dup" = "$KEEP" ] && continue
    [ -e "$ICU_DIR/$dup" ] || continue
    [ -L "$ICU_DIR/$dup" ] && continue
    rm -f "$ICU_DIR/$dup"
    ln -s "$KEEP" "$ICU_DIR/$dup"
    echo "  $dup -> $KEEP"
  done
else
  echo "  ! no libicudata found — nothing deduped"
fi

after="$(du -sm "$DEST" | awk '{print $1}')"
echo "size after thinning/dedupe: ${after} MB  (was ${before} MB)"

# ------------------------------------------------------------------ 3. check ---
say "verifying the tree actually runs"
"$DEST/bin/postgres" --version
"$DEST/bin/initdb" --version >/dev/null

SELFTEST="$WORK/selftest"
mkdir -p "$SELFTEST/data"
printf 'prepare-pg-selftest-password-0001' > "$SELFTEST/pw"
chmod 600 "$SELFTEST/pw"
if LC_ALL=C LANG=C "$DEST/bin/initdb" -D "$SELFTEST/data" -U petinos --pwfile="$SELFTEST/pw" \
     --auth-local=trust --auth-host=scram-sha-256 -E UTF8 --locale=C >/dev/null 2>&1; then
  echo "initdb: ok"
else
  echo "initdb FAILED — the tree is not usable"; exit 1
fi

say "done"
echo "pg dir: $DEST ($(du -sh "$DEST" | awk '{print $1}'))"
echo "next: VERSION=0.3.1 bash electron/build-mac-release.sh"
