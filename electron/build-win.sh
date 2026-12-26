#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/../dist-electron"
WIN_ZIP="${ELECTRON_WIN_ZIP:-/tmp/electron-win.zip}"
if [ ! -f "$WIN_ZIP" ]; then
  echo "downloading Windows Electron runtime..."
  curl -fL --max-time 120 -o "$WIN_ZIP" https://cdn.npmmirror.com/binaries/electron/44.4.3/electron-v44.4.3-win32-x64.zip
fi
rm -rf "$OUT/win-unpacked" "$OUT/PetInOS-0.2.0-win-x64.zip"
mkdir -p "$OUT/win-unpacked"
unzip -q "$WIN_ZIP" -d "$OUT/win-unpacked"
rm -f "$OUT/win-unpacked/resources/default_app.asar"
mkdir -p "$OUT/win-unpacked/resources/app"
cp "$ROOT/main.js" "$ROOT/preload.js" "$ROOT/package.json" "$OUT/win-unpacked/resources/app/"
mkdir -p "$OUT/win-unpacked/resources/app/build"
cp "$ROOT/build/icon.ico" "$ROOT/build/icon.png" "$OUT/win-unpacked/resources/app/build/"
mkdir -p "$OUT/win-unpacked/resources/sidecar"
cp "$ROOT/../app/server.mjs" "$ROOT/../app/package.json" "$OUT/win-unpacked/resources/sidecar/"
cp -R "$ROOT/../app/sync" "$OUT/win-unpacked/resources/sidecar/sync" 2>/dev/null || true
cp -R "$ROOT/../app/intel" "$OUT/win-unpacked/resources/sidecar/intel" 2>/dev/null || true
cp -R "$ROOT/../app/public" "$OUT/win-unpacked/resources/sidecar/public"
cp -R "$ROOT/../app/import" "$OUT/win-unpacked/resources/sidecar/import"
rm -rf "$OUT/win-unpacked/resources/sidecar/import/data"
cp -R "$ROOT/../app/node_modules" "$OUT/win-unpacked/resources/sidecar/node_modules"
cp -R "$ROOT/../knowledge" "$OUT/win-unpacked/resources/knowledge"
mkdir -p "$OUT/win-unpacked/resources/sidecar/sandbox"
cp -R "$ROOT/../sandbox/sql" "$OUT/win-unpacked/resources/sidecar/sandbox/sql"
cp "$ROOT/sidecar-local.json.example" "$OUT/win-unpacked/resources/sidecar/local.json.example"
mv "$OUT/win-unpacked/electron.exe" "$OUT/win-unpacked/PetInOS.exe"
(cd "$OUT/win-unpacked" && zip -qr "$OUT/PetInOS-0.2.0-win-x64.zip" .)
echo "win: $OUT/win-unpacked/PetInOS.exe"
echo "zip: $OUT/PetInOS-0.2.0-win-x64.zip"
