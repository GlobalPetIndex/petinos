#!/usr/bin/env bash
#
# 把已公证、已 staple 的 dmg 发到 example.com。
#
# 为什么要有这个脚本而不是手敲命令：这一版有 **三处** 必须一致的数字 ——
#   · 下载页 `lib/macBuild.ts` 里的 version / bytes / sha256
#   · 更新检查用的 `/downloads/petinos-latest-mac-arm64.json`
#   · 磁盘上那个 .dmg 本身
# 三处只要有一处是手抄的，用户拿到的文件就和页面上公示的哈希对不上，而
# 页面还理直气壮地让他"用 sha256 自己核一下"。所以三个数字全部从文件本身
# 现算，一个都不从参数里传。
#
# 顺序也定死：先 staple 再算哈希。stapler 会重写 dmg（0.3.5 就差了 15 KB），
# staple 之前算的哈希描述的是一个谁下载不到的文件。
#
#   VERSION=0.4.1 bash scripts/publish-desktop.sh
#   VERSION=0.4.1 bash scripts/publish-desktop.sh --dry
#
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$ROOT/dist-electron"

VERSION="${VERSION:?set VERSION=x.y.z}"
DMG="$OUT/PetInOS-${VERSION}-mac-arm64.dmg"
HOST="${PUBLISH_HOST:-your-host}"
REMOTE_DIR="${PUBLISH_DIR:-/opt/petinos/downloads}"
DRY=0
[ "${1:-}" = "--dry" ] && DRY=1

say() { printf '\n==> %s\n' "$1"; }
die() { printf '\nABORT: %s\n' "$1" >&2; exit 1; }

# ── 门禁：文件在、已公证、已 staple ──────────────────────────────────────
[ -f "$DMG" ] || die "找不到 $DMG（先跑 electron/build-mac-release.sh）"
say "校验 $DMG"
xcrun stapler validate "$DMG" 2>&1 | sed 's/^/    /'
# stapler validate 失败会返回非零，set -e 会接住 —— 但要让原因可读：
xcrun stapler validate "$DMG" >/dev/null 2>&1 || die "dmg 没有 staple 的公证书，先 xcrun stapler staple"
spctl -a -vvv -t open --context context:primary-signature "$DMG" 2>&1 | sed 's/^/    /' || die "Gatekeeper 不接受这个 dmg"

BYTES="$(stat -f%z "$DMG")"
SHA="$(shasum -a 256 "$DMG" | cut -d' ' -f1)"
say "实测数字"
printf '    version=%s\n    bytes=%s\n    sha256=%s\n' "$VERSION" "$BYTES" "$SHA"

# 哈希写盘（发布包里带一份，用户下载后可直接核）
printf '%s  %s\n' "$SHA" "$(basename "$DMG")" > "$DMG.sha256"

# ── 更新检查 feed：数字来自刚算的哈希，不重新输入 ──────────────────────
say "生成更新 feed"
mkdir -p "$OUT/updates"
python3 - "$OUT/updates/petinos-latest-mac-arm64.json" "$VERSION" "$BYTES" "$SHA" <<'PY'
import datetime, json, os, sys
out, version, nbytes, sha = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
notes = [l.strip(" -\t") for l in (os.environ.get('RELEASE_NOTES') or '').splitlines() if l.strip()]
feed = {
    "product": "PetInOS", "channel": "stable", "platform": "darwin", "arch": "arm64",
    "version": version, "minOS": "12.0",
    "releasedAt": datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    "notes": notes,
    "download": {"url": "https://example.com/downloads/PetInOS-%s-mac-arm64.dmg" % version,
                 "bytes": nbytes, "sha256": sha, "format": "dmg"},
    "page": "https://example.com/download",
}
with open(out, 'w') as f:
    json.dump(feed, f, indent=2, ensure_ascii=False)
    f.write('\n')
print('    feed ->', out)
PY

if [ "$DRY" = "1" ]; then
  say "--dry：以上为将要上传的内容"
  ls -la "$DMG" "$DMG.sha256" "$OUT/updates/petinos-latest-mac-arm64.json" | sed 's/^/    /'
  exit 0
fi

# ── 上传：先传到临时名再 mv，避免"页面已经指向一个还没传完的文件" ────────
say "上传到 $HOST:$REMOTE_DIR"
scp -q "$DMG" "$HOST:$REMOTE_DIR/.uploading-$(basename "$DMG")"
scp -q "$DMG.sha256" "$OUT/updates/petinos-latest-mac-arm64.json" "$HOST:$REMOTE_DIR/"
ssh "$HOST" "set -e
  cd '$REMOTE_DIR'
  mv '.uploading-$(basename "$DMG")' '$(basename "$DMG")'
  chmod 644 '$(basename "$DMG")' '$(basename "$DMG").sha256' petinos-latest-mac-arm64.json
  printf '    %s\n' \"\$(ls -la '$(basename "$DMG")' | awk '{print \$5, \$9}')\"
  printf '    sha256 远端=%s\n' \"\$(sha256sum '$(basename "$DMG")' | cut -d' ' -f1)\""

# ── 页面数字：三处里的第一处 ───────────────────────────────────────────
say "更新下载页 lib/macBuild.ts"
ssh "$HOST" "python3 - '$VERSION' '$BYTES' '$SHA' '$(basename "$DMG")'" <<'PY'
import io, re, shutil, sys, time
version, nbytes, sha, fname = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
p = '/opt/petinos/frontend/lib/macBuild.ts'
src = io.open(p, encoding='utf-8').read()
blk = re.search(r'export const PETINOS_BUILD: MacBuild \| null = \{[^}]*\};', src, re.S)
if not blk:
    sys.exit('ABORT: 找不到 PETINOS_BUILD 块')
new = (
    "export const PETINOS_BUILD: MacBuild | null = {\n"
    f"  version: '{version}',\n"
    f"  bytes: {nbytes},\n"
    f"  sha256: '{sha}',\n"
    "  minOS: '12.0',\n"
    f"  href: '/downloads/{fname}',\n"
    "};"
)
shutil.copy2(p, p + '.bak-' + time.strftime('%Y%m%d-%H%M%S'))
io.open(p, 'w', encoding='utf-8').write(src[:blk.start()] + new + src[blk.end():])
print('    PETINOS_BUILD ->', version, fname)
PY

# ── 重建前端（只重建 web，不碰 api）───────────────────────────────────
say "重建 petin-web"
ssh "$HOST" "cd /opt/petin && docker compose build web 2>&1 | tail -3 && docker compose up -d web 2>&1 | tail -3"

say "上线后实测"
sleep 3
curl -s -o /dev/null -w '    /download  HTTP %{http_code}\n' -A 'Mozilla/5.0' https://example.com/download
curl -s -o /dev/null -w '    dmg        HTTP %{http_code}  %{size_download} bytes\n' \
  -A 'Mozilla/5.0' --max-time 30 -r 0-1023 "https://example.com/downloads/$(basename "$DMG")"
echo
echo "完成：$VERSION 已发布。核对上面远端 sha256 与本地 $SHA 是否一致。"
