#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/PetInOS.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -swift-version 5 -O -framework Cocoa -framework WebKit "$ROOT/mac-app/main.swift" -o "$APP/Contents/MacOS/PetInOS"
cp "$ROOT/mac-app/Info.plist" "$APP/Contents/Info.plist"
if [ -f "$ROOT/mac-app/AppIcon.icns" ]; then cp "$ROOT/mac-app/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"; fi
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
echo "built $APP"
