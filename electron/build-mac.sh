#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/../dist-electron"
APP="$OUT/Scott-PetInOS.app"
MAC_ZIP="${ELECTRON_MAC_ZIP:-$HOME/Library/Caches/electron/bb424f9061e7a2927a7fcc04709593fe81ac4633e2cd40456f2ef431743b1ee7/electron-v44.4.3-darwin-arm64.zip}"
if [ ! -f "$MAC_ZIP" ]; then echo "missing $MAC_ZIP"; exit 1; fi
rm -rf "$APP" "$OUT/mac-unpacked" "$OUT/dmg" "$OUT/Scott-PetInOS-0.9.0-mac-arm64.dmg"
mkdir -p "$OUT/mac-unpacked"
unzip -q "$MAC_ZIP" -d "$OUT/mac-unpacked"
cp -R "$OUT/mac-unpacked/Electron.app" "$APP"
rm -f "$APP/Contents/Resources/default_app.asar"
mkdir -p "$APP/Contents/Resources/app"
cp "$ROOT/main.js" "$ROOT/pg.js" "$ROOT/preload.js" "$ROOT/updates.js" "$ROOT/package.json" "$APP/Contents/Resources/app/"
mkdir -p "$APP/Contents/Resources/app/build"
cp "$ROOT/build/icon.ico" "$ROOT/build/icon.png" "$APP/Contents/Resources/app/build/"
cp "$ROOT/build/icon.icns" "$APP/Contents/Resources/electron.icns"
mkdir -p "$APP/Contents/Resources/sidecar"
cp "$ROOT/../app/server.mjs" "$ROOT/../app/migrate.mjs" "$ROOT/../app/package.json" "$APP/Contents/Resources/sidecar/"
cp -R "$ROOT/../app/sync" "$APP/Contents/Resources/sidecar/sync" 2>/dev/null || true
cp -R "$ROOT/../app/intel" "$APP/Contents/Resources/sidecar/intel" 2>/dev/null || true
cp -R "$ROOT/../app/public" "$APP/Contents/Resources/sidecar/public"
cp -R "$ROOT/../app/import" "$APP/Contents/Resources/sidecar/import"
rm -rf "$APP/Contents/Resources/sidecar/import/data"
cp -R "$ROOT/../app/suppliers" "$APP/Contents/Resources/sidecar/suppliers" 2>/dev/null || true
cp -R "$ROOT/../app/docs" "$APP/Contents/Resources/sidecar/docs" 2>/dev/null || true
cp -R "$ROOT/../app/lib" "$APP/Contents/Resources/sidecar/lib"
cp -R "$ROOT/../app/node_modules" "$APP/Contents/Resources/sidecar/node_modules"
cp -R "$ROOT/../knowledge" "$APP/Contents/Resources/knowledge"
mkdir -p "$APP/Contents/Resources/sidecar/sandbox"
cp -R "$ROOT/../sandbox/sql" "$APP/Contents/Resources/sidecar/sandbox/sql"
cp "$ROOT/sidecar-local.json.example" "$APP/Contents/Resources/sidecar/local.json.example"
# 嵌入式 PostgreSQL（约 103MB，可重定位）：本地模式第一次启动用它初始化本机数据库。
mkdir -p "$APP/Contents/Resources/pg"
cp -R "$ROOT/pg/" "$APP/Contents/Resources/pg/"
chmod +x "$APP/Contents/Resources/pg/bin/"* 2>/dev/null || true
# 打包自检：解析 sidecar 里所有相对 import，缺文件就中止（比"记得改清单"可靠）。
python3 - "$APP/Contents/Resources/sidecar" <<'PY'
import os, re, sys
root = sys.argv[1]
pat = re.compile(r"""(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]""")
missing, checked = [], 0
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d != 'node_modules']
    for fn in filenames:
        if not fn.endswith(('.mjs', '.js')): continue
        fp = os.path.join(dirpath, fn)
        try: src = open(fp, encoding='utf-8').read()
        except Exception: continue
        for rel in pat.findall(src):
            target = os.path.normpath(os.path.join(dirpath, rel)); checked += 1
            if os.path.exists(target) or any(os.path.exists(target + e) for e in ('.mjs', '.js', '.json')) or os.path.isdir(target): continue
            missing.append(f'{os.path.relpath(fp, root)} -> {rel}')
if missing:
    print('ABORT: sidecar 缺这些被 import 的模块：')
    for m in missing: print('  ' + m)
    sys.exit(1)
print(f'sidecar 自检通过：{checked} 条相对 import 全部可解析')
PY
python3 - "$APP/Contents/Info.plist" <<'PY'
import plistlib,sys
p=sys.argv[1]
with open(p,'rb') as f: d=plistlib.load(f)
d.update({'CFBundleName':'Scott-PetInOS','CFBundleDisplayName':'Scott-PetInOS','CFBundleIdentifier':'ai.scott.petinos','CFBundleShortVersionString':'0.9.0','CFBundleVersion':'0.9.0','CFBundleIconFile':'electron.icns'})
with open(p,'wb') as f: plistlib.dump(d,f)
PY
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
mkdir -p "$OUT/dmg"
cp -R "$APP" "$OUT/dmg/"
ln -sf /Applications "$OUT/dmg/Applications"
hdiutil create -volname "Scott-PetInOS 0.9.0" -srcfolder "$OUT/dmg" -ov -format UDZO "$OUT/Scott-PetInOS-0.9.0-mac-arm64.dmg" >/tmp/petinos-electron-dmg.log 2>&1
echo "mac: $APP"
echo "dmg: $OUT/Scott-PetInOS-0.9.0-mac-arm64.dmg"
