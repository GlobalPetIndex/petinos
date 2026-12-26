#!/usr/bin/env bash
#
# Release build for PetInOS.app — Developer ID signed, hard-runtime, notarised.
#
# This is deliberately a *separate* script from build-mac.sh rather than an
# edit of it. build-mac.sh still produces the ad-hoc bundle used by the local
# sidecar tests, where a signing identity is a nuisance; this one produces the
# artifact that ships, and every difference below is one of the four things
# Gatekeeper checks:
#
#   1. signed with a Developer ID Application cert, not "-" (ad-hoc)
#   2. --options runtime on **every** nested Mach-O, not just the outer bundle
#   3. timestamped signatures (--timestamp) so the cert can expire later
#   4. a notarisation ticket stapled to the dmg
#
# The nested-signing order matters and is why this is not `codesign --deep`:
# --deep does not apply --options runtime to nested code, and notarisation
# then rejects the bundle with "the executable does not have the hardened
# runtime enabled". Signing inside-out, every layer explicitly, is the only
# form that passes.
#
#   VERSION=0.3.0 bash build-mac-release.sh
#   VERSION=0.3.0 SKIP_NOTARY=1 bash build-mac-release.sh   # sign only
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/../dist-electron"
VERSION="${VERSION:-0.3.1}"
APP="$OUT/PetInOS.app"
DMG="$OUT/PetInOS-${VERSION}-mac-arm64.dmg"
ENT="$ROOT/build/entitlements.mac.plist"
ENT_INHERIT="$ROOT/build/entitlements.mac.inherit.plist"
NOTARY_PROFILE="${NOTARY_PROFILE:-your-notary-profile}"

DEV_ID="${DEV_ID:-Developer ID Application: YOUR TEAM NAME (TEAMID)}"

MAC_ZIP="${ELECTRON_MAC_ZIP:-$HOME/Library/Caches/electron/bb424f9061e7a2927a7fcc04709593fe81ac4633e2cd40456f2ef431743b1ee7/electron-v44.4.3-darwin-arm64.zip}"

say() { printf '\n==> %s\n' "$1"; }

[ -f "$MAC_ZIP" ] || { echo "missing electron zip: $MAC_ZIP"; exit 1; }
if [ "${SKIP_SIGN:-0}" != "1" ]; then
  security find-identity -v -p codesigning | grep -qF "$DEV_ID" || {
    echo "signing identity not in keychain: $DEV_ID"; exit 1; }
fi

# ---------------------------------------------------------------- assemble ---

say "assembling PetInOS.app $VERSION"
rm -rf "$APP" "$OUT/mac-unpacked" "$OUT/dmg" "$DMG"
mkdir -p "$OUT/mac-unpacked"
unzip -q "$MAC_ZIP" -d "$OUT/mac-unpacked"
# ditto, not cp -R: the Electron zip carries com.apple.provenance xattrs, and
# inside this sandbox `cp` aborts with "Brokered file token refused" when it
# tries to set them. ditto copies bundle metadata correctly and does not fail
# the whole build over one attribute.
ditto "$OUT/mac-unpacked/Electron.app" "$APP"
# Electron's loader order is app.asar -> app/ -> default_app.asar, so leaving
# the stock 110 KB default app in place is harmless once Resources/app exists.
# It is renamed rather than deleted because this sandbox's file broker rejects
# unlink on *.asar (and reports the bogus errno "Directory not empty"), which
# used to abort the build at this exact line.
if [ -f "$APP/Contents/Resources/default_app.asar" ]; then
  mv "$APP/Contents/Resources/default_app.asar" \
     "$APP/Contents/Resources/default_app.asar.disabled" 2>/dev/null \
    || echo "note: could not move default_app.asar (harmless: Resources/app wins)"
fi
mkdir -p "$APP/Contents/Resources/app"
cp "$ROOT/main.js" "$ROOT/pg.js" "$ROOT/preload.js" "$ROOT/updates.js" "$ROOT/package.json" "$APP/Contents/Resources/app/"
# app.getVersion() prefers the packaged package.json over Info.plist, so a
# stale "version" there silently wins over $VERSION. 0.3.2 shipped with
# package.json=0.3.2 but a hardcoded APP_VERSION='0.3.1' in main.js; keeping
# the two in sync at build time is cheaper than remembering to edit both.
python3 - "$APP/Contents/Resources/app/package.json" "$VERSION" <<'PY'
import json, sys
p, v = sys.argv[1], sys.argv[2]
with open(p) as f: d = json.load(f)
d['version'] = v
with open(p, 'w') as f: json.dump(d, f, indent=2)
print('packaged package.json version:', d['version'])
PY
mkdir -p "$APP/Contents/Resources/app/build"
cp "$ROOT/build/icon.ico" "$ROOT/build/icon.png" "$APP/Contents/Resources/app/build/"
cp "$ROOT/build/icon.icns" "$APP/Contents/Resources/electron.icns"

mkdir -p "$APP/Contents/Resources/sidecar"
cp "$ROOT/../app/server.mjs" "$ROOT/../app/migrate.mjs" "$ROOT/../app/package.json" "$APP/Contents/Resources/sidecar/"
ditto "$ROOT/../app/sync" "$APP/Contents/Resources/sidecar/sync" 2>/dev/null || true
ditto "$ROOT/../app/intel" "$APP/Contents/Resources/sidecar/intel" 2>/dev/null || true
ditto "$ROOT/../app/public" "$APP/Contents/Resources/sidecar/public"
ditto "$ROOT/../app/import" "$APP/Contents/Resources/sidecar/import"
rm -rf "$APP/Contents/Resources/sidecar/import/data"
# server.mjs 直接 import './suppliers/supplier-service.mjs'。漏掉这个目录，
# dmg 照样能生成、能签名、能公证 —— 只有装了包的人点开才会崩在
# ERR_MODULE_NOT_FOUND 上。云端完全看不出来，所以清单必须跟着 import 走。
ditto "$ROOT/../app/suppliers" "$APP/Contents/Resources/sidecar/suppliers"
# server.mjs 直接 import './docs/doc-templates.mjs'。漏掉 docs 目录，dmg 照样能生成、
# 能签名、能公证，只有装了包的人点「导出单证」才会崩在 ERR_MODULE_NOT_FOUND —— 云端看不出来。
ditto "$ROOT/../app/docs" "$APP/Contents/Resources/sidecar/docs"
# server.mjs 直接 import './lib/fx.mjs'、'./lib/hs-code.mjs'、'./lib/product-name.mjs'。
# 这几个 11-01 才抽出来（0.3.5 打包时还不存在，所以当时没暴露）。同样：漏掉的话
# dmg 能生成、能签名、能公证，只有装上的人开机才会崩在 ERR_MODULE_NOT_FOUND。
ditto "$ROOT/../app/lib" "$APP/Contents/Resources/sidecar/lib"
ditto "$ROOT/../app/node_modules" "$APP/Contents/Resources/sidecar/node_modules"
ditto "$ROOT/../knowledge" "$APP/Contents/Resources/knowledge"
mkdir -p "$APP/Contents/Resources/sidecar/sandbox"
ditto "$ROOT/../sandbox/sql" "$APP/Contents/Resources/sidecar/sandbox/sql"
cp "$ROOT/sidecar-local.json.example" "$APP/Contents/Resources/sidecar/local.json.example"

# 打包自检：把所有 mjs/js 里的相对 import 逐个解析一遍，缺文件就中止。
# 这一条比"记得改清单"可靠 —— 上一次 502 就是 server.mjs 单文件同步、
# 它 import 的相邻模块没跟过去；同样的错在 dmg 里会变成用户端启动即崩。
python3 - "$APP/Contents/Resources/sidecar" <<'PY'
import os, re, sys

root = sys.argv[1]
pat = re.compile(r"""(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]""")
missing, checked = [], 0
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d != 'node_modules']
    for fn in filenames:
        if not fn.endswith(('.mjs', '.js')):
            continue
        fp = os.path.join(dirpath, fn)
        try:
            src = open(fp, encoding='utf-8').read()
        except Exception:
            continue
        for rel in pat.findall(src):
            target = os.path.normpath(os.path.join(dirpath, rel))
            checked += 1
            if os.path.exists(target):          # 带扩展名
                continue
            if any(os.path.exists(target + ext) for ext in ('.mjs', '.js', '.json')):
                continue
            if os.path.isdir(target):
                continue
            missing.append(f'{os.path.relpath(fp, root)} -> {rel}')

if missing:
    print('ABORT: sidecar 里缺这些被 import 的模块：')
    for m in missing:
        print('  ' + m)
    sys.exit(1)
print(f'sidecar 自检通过：{checked} 条相对 import 全部可解析')
PY

# Embedded PostgreSQL. Without this the app can start but has no database on a
# user's machine, which is exactly the 0.2.0 failure: a dialog telling the user
# to go install Postgres.
#
# The tree comes from electron/prepare-pg.sh, already thinned to aarch64 and
# with the three duplicate ICU data libraries collapsed to symlinks (326 MB ->
# 103 MB). It is relocatable: every dylib resolves via @loader_path/../lib.
say "bundling embedded postgres"
[ -d "$ROOT/pg/bin" ] || { echo "missing $ROOT/pg — run electron/prepare-pg.sh first"; exit 1; }
[ -x "$ROOT/pg/bin/pg_ctl" ] || { echo "pg_ctl not executable"; exit 1; }
mkdir -p "$APP/Contents/Resources/pg"
ditto "$ROOT/pg/" "$APP/Contents/Resources/pg/"
chmod +x "$APP/Contents/Resources/pg/bin/"* 2>/dev/null || true
echo "pg: $(du -sh "$APP/Contents/Resources/pg" | awk '{print $1}')"

# The bundle's executable is still named `Electron` after the copy above.
# Gatekeeper does not care, but the process shows up as "Electron" in the
# menu bar, in Activity Monitor, and in the crash reporter — a shipped app
# that identifies itself as someone else's runtime. Rename it and point the
# plist at the new name; both halves are required or the app will not launch.
say "renaming executable Electron -> PetInOS"
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/PetInOS"

python3 - "$APP/Contents/Info.plist" "$VERSION" <<'PY'
import plistlib, sys
plist, version = sys.argv[1], sys.argv[2]
with open(plist, 'rb') as f:
    d = plistlib.load(f)
d.update({
    'CFBundleName': 'PetInOS',
    'CFBundleDisplayName': 'PetInOS',
    'CFBundleIdentifier': 'ai.petin.os',
    'CFBundleExecutable': 'PetInOS',
    'CFBundleShortVersionString': version,
    'CFBundleVersion': version,
    'CFBundleIconFile': 'electron.icns',
    'LSApplicationCategoryType': 'public.app-category.business',
    'NSHumanReadableCopyright': 'Copyright © 2026 PetInOS Contributors',
})
with open(plist, 'wb') as f:
    plistlib.dump(d, f)
print('plist:', {k: d[k] for k in ('CFBundleIdentifier','CFBundleExecutable','CFBundleShortVersionString')})
PY

# ------------------------------------------------------------- smoke gate ---
# SKIP_SIGN=1 stops here with an unsigned, launchable bundle. Not a shortcut
# for releases: it exists so the embedded database can be exercised from the
# real artifact (Resources/pg layout, migrate.mjs path resolution) before
# spending 10+ minutes on signing and notarisation, where a layout bug only
# shows up as a launch crash with no useful message.
if [ "${SKIP_SIGN:-0}" = "1" ]; then
  say "SKIP_SIGN=1 — bundle assembled, not signed"
  echo "app: $APP ($(du -sh "$APP" | awk '{print $1}'))"
  exit 0
fi

# ------------------------------------------------------------- sign (inner) ---

say "signing nested code (inside out)"
SIGNED=0
sign_inner() {
  # Nested libraries and helper bundles get the *inherit* entitlements: they
  # are not the app, they only need to be loadable by it.
  codesign --force --timestamp --options runtime \
    --entitlements "$ENT_INHERIT" --sign "$DEV_ID" "$1" >/dev/null
  SIGNED=$((SIGNED + 1))
}

# 1. every Mach-O inside the bundle, deepest first.
#
# Selecting by extension (*.dylib/*.so/*.node) is not enough: two of the
# binaries that ship inside Electron have no extension at all —
# `Electron Framework.framework/Versions/A/Helpers/chrome_crashpad_handler`
# and `Squirrel.framework/Versions/A/Resources/ShipIt`. The first attempt at
# this script matched only by extension, and notarisation rejected the archive
# with exactly those two paths, three errors each (no Developer ID, no secure
# timestamp, no hardened runtime). Selecting by Mach-O magic covers whatever
# the next Electron version happens to ship.
while IFS= read -r f; do
  [ -n "$f" ] || continue
  sign_inner "$f"
done < <(python3 "$ROOT/list-macho.py" "$APP")

# 2. helper apps that live inside the Electron framework
for h in "$APP/Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/"*.app; do
  [ -e "$h" ] || continue
  sign_inner "$h"
done

# 3. the four top-level Helper bundles
for h in "$APP/Contents/Frameworks/"*.app; do
  [ -e "$h" ] || continue
  sign_inner "$h"
done

# 4. frameworks themselves, now that their contents are signed
for fw in "$APP/Contents/Frameworks/"*.framework; do
  [ -e "$fw" ] || continue
  sign_inner "$fw"
done

say "signed $SIGNED nested item(s)"

# -------------------------------------------------------------- sign (main) ---

say "signing the bundle"
codesign --force --timestamp --options runtime \
  --entitlements "$ENT" --sign "$DEV_ID" "$APP"

codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 | tail -4

say "signature facts"
codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "Identifier|Authority|flags|Timestamp" | head -6

# --------------------------------------------------------------------- dmg ---

say "building dmg"
mkdir -p "$OUT/dmg"
ditto "$APP" "$OUT/dmg/PetInOS.app"
ln -sf /Applications "$OUT/dmg/Applications"
hdiutil create -volname "PetInOS $VERSION" -srcfolder "$OUT/dmg" -ov -format UDZO "$DMG" >/tmp/petinos-release-dmg.log 2>&1
codesign --force --timestamp --sign "$DEV_ID" "$DMG"
echo "dmg: $DMG ($(stat -f%z "$DMG") bytes)"

# ----------------------------------------------------------------- notarise ---

if [ "${SKIP_NOTARY:-0}" = "1" ]; then
  say "SKIP_NOTARY=1 — stopping before submission"
  shasum -a 256 "$DMG" | tee "$DMG.sha256"
  exit 0
fi

say "submitting to Apple (this takes minutes)"
# 凭证两种形态，二选一：
#
#   · 密钥文件：--key + --key-id + --issuer。Key ID 就是 p8 文件名里
#     `AuthKey_XXXXXXXXXX.p8` 的那一段；Issuer ID 是 App Store Connect →
#     用户与访问 → 集成 → App Store Connect API 页面顶部那个 UUID。
#     这是**可复现**的形式 —— 换了机器、重装了系统，密钥文件还在就能跑。
#   · keychain 档案：--keychain-profile。`xcrun notarytool store-credentials`
#     存下来的那一条。它跟本机钥匙串绑定，本机重装后就会变成
#     "No Keychain password item found" —— 这次就是这么卡住的。
#
# 所以默认优先用密钥文件，档案只在没给密钥时兜底。
if [ -n "${NOTARY_KEY:-}" ]; then
  : "${NOTARY_KEY_ID:?set NOTARY_KEY_ID（p8 文件名里 AuthKey_ 后面那段）}"
  : "${NOTARY_ISSUER:?set NOTARY_ISSUER（App Store Connect 集成页面顶部的 Issuer ID）}"
  [ -f "$NOTARY_KEY" ] || { echo "notary key not found: $NOTARY_KEY"; exit 1; }
  xcrun notarytool submit "$DMG" \
    --key "$NOTARY_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER" --wait
else
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
fi

say "stapling"
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"

say "gatekeeper verdict"
spctl -a -vvv -t open --context context:primary-signature "$DMG" 2>&1 | head -4

shasum -a 256 "$DMG" | tee "$DMG.sha256"

# ------------------------------------------------------------------ feed ---
# The update feed the app polls (electron/updates.js). Generating it here, from
# the artifact that was actually notarised and stapled, is the only way the
# bytes/sha256 in it cannot drift from the file users download. Anything that
# hand-edits this JSON is a bug waiting for a support ticket.
say "writing update feed"
mkdir -p "$OUT/updates"
SHA="$(cut -d' ' -f1 "$DMG.sha256")"
BYTES="$(stat -f%z "$DMG")"
# RELEASE_NOTES is newline-separated; each line becomes one bullet in the
# in-app banner. Left empty on purpose rather than auto-filled from git log —
# a customer-facing changelog is a product decision, not a commit dump.
python3 - "$OUT/updates/petinos-latest-mac-arm64.json" \
          "$VERSION" "$BYTES" "$SHA" <<'PY'
import json, os, sys, datetime
out, version, nbytes, sha = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
notes = [l.strip(" -\t") for l in (os.environ.get('RELEASE_NOTES') or '').splitlines() if l.strip()]
feed = {
    "product": "PetInOS",
    "channel": "stable",
    "platform": "darwin",
    "arch": "arm64",
    "version": version,
    "minOS": "12.0",
    "releasedAt": datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    "notes": notes,
    "download": {
        "url": "https://example.com/downloads/PetInOS-%s-mac-arm64.dmg" % version,
        "bytes": nbytes,
        "sha256": sha,
        "format": "dmg",
    },
    "page": "https://example.com/download",
}
with open(out, 'w') as f:
    json.dump(feed, f, indent=2, ensure_ascii=False)
    f.write('\n')
print(open(out).read())
PY

echo
echo "done: $DMG"
echo "feed: $OUT/updates/petinos-latest-mac-arm64.json"
echo
echo "publish (both files, same directory):"
echo "  scp \"$DMG\" \"$DMG.sha256\" $OUT/updates/*.json your-host:/opt/petinos/downloads/"
