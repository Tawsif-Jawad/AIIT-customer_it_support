#!/usr/bin/env bash
# Builds dist/desktop/AIIT.app (menu-bar app, Apple silicon and Intel) with swiftc only. The app carries the device agent.
#   --dmg          also build dist/desktop/AIIT.dmg
#   --pkg          also build dist/desktop/AIIT.pkg
#   --fetch-node   put the official Node.js for both processor types in the app, so employees need nothing else.
#                  Downloads it from nodejs.org once and checks it against the published SHA-256 list. Without this
#                  option the app uses Node.js 26 already installed on the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/dist/desktop"
DMG=0; PKG=0; FETCH_NODE=0
for option in "$@"; do
  case "$option" in
    --dmg) DMG=1 ;;
    --pkg) PKG=1 ;;
    --fetch-node) FETCH_NODE=1 ;;
    *) echo "unknown option: $option (use --dmg, --pkg, --fetch-node)" >&2; exit 2 ;;
  esac
done
# Built and signed in a temporary folder: a project folder in iCloud Drive adds attributes that codesign refuses.
WORK="$(mktemp -d)"; trap 'rm -rf "${WORK:?}"' EXIT
APP="$WORK/image/AIIT.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT"

for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -target "$arch-apple-macosx12.0" -framework AppKit -framework UserNotifications -framework Security -framework CoreWLAN -framework CoreLocation \
    "$HERE"/Sources/*.swift -o "$WORK/AIIT-$arch"
done
lipo -create "$WORK/AIIT-arm64" "$WORK/AIIT-x86_64" -output "$APP/Contents/MacOS/AIIT"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
"$APP/Contents/MacOS/AIIT" --render-icon "$WORK/AIIT.iconset"
iconutil -c icns "$WORK/AIIT.iconset" -o "$APP/Contents/Resources/AIIT.icns"
"$ROOT/apps/desktop/stage-agent.sh" "$APP/Contents/Resources/agent"

if ((FETCH_NODE)); then
  VERSION="$(tr -d '[:space:]' <"$ROOT/.node-version")"
  CACHE="$HOME/Library/Caches/AIIT-build/node-v$VERSION"; mkdir -p "$CACHE"
  curl -fsSL --proto '=https' "https://nodejs.org/dist/v$VERSION/SHASUMS256.txt" -o "$WORK/SHASUMS256.txt"
  for arch in arm64 x64; do
    NAME="node-v$VERSION-darwin-$arch"
    if [[ -f "$CACHE/$NAME.tar.gz" ]]; then cp "$CACHE/$NAME.tar.gz" "$WORK/"
    else curl -fsSL --proto '=https' "https://nodejs.org/dist/v$VERSION/$NAME.tar.gz" -o "$WORK/$NAME.tar.gz"; fi
    (cd "$WORK" && grep "  $NAME.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c -)
    cp "$WORK/$NAME.tar.gz" "$CACHE/$NAME.tar.gz" # cached only after the checksum matched
    mkdir -p "$APP/Contents/Resources/node/$arch"
    tar -xzf "$WORK/$NAME.tar.gz" -C "$APP/Contents/Resources/node/$arch" --strip-components 1 "$NAME/LICENSE"
    tar -xzf "$WORK/$NAME.tar.gz" -C "$APP/Contents/Resources/node/$arch" --strip-components 2 "$NAME/bin/node"
  done
  # The official Node.js 26 runs on macOS 13.5 and later, so macOS should say so instead of letting setup fail.
  plutil -replace LSMinimumSystemVersion -string 13.5 "$APP/Contents/Info.plist"
else
  echo "note: no bundled Node.js (add --fetch-node); employees' Macs then need Node.js 26.8.1 installed"
fi

xattr -cr "$APP"
codesign --force --sign - --identifier com.upstra.aiit.companion "$APP"
codesign --verify --strict "$APP"
rm -rf "${OUT:?}/AIIT.app"; ditto "$APP" "$OUT/AIIT.app"
echo "built $OUT/AIIT.app"

if ((DMG)); then
  ln -s /Applications "$WORK/image/Applications"
  hdiutil create -volname "AIIT" -srcfolder "$WORK/image" -ov -format UDZO "$WORK/AIIT.dmg" >/dev/null
  hdiutil verify "$WORK/AIIT.dmg" >/dev/null 2>&1
  mv -f "$WORK/AIIT.dmg" "$OUT/AIIT.dmg"
  echo "built $OUT/AIIT.dmg"
fi
if ((PKG)); then
  ROOTFS="$WORK/pkgroot"; mkdir -p "$ROOTFS/Applications"; ditto "$APP" "$ROOTFS/Applications/AIIT.app"
  pkgbuild --root "$ROOTFS" --identifier com.upstra.aiit.companion --version 1.0.0 --install-location / "$OUT/AIIT.pkg"
  echo "built $OUT/AIIT.pkg"
fi
