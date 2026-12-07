#!/usr/bin/env bash
# Builds dist/desktop/AIIT.app (menu-bar companion) with swiftc only. Pass --pkg to also build dist/desktop/AIIT.pkg.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/dist/desktop"
APP="$OUT/AIIT.app"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -framework AppKit -framework UserNotifications "$HERE/Sources/main.swift" -o "$APP/Contents/MacOS/AIIT"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
"$APP/Contents/MacOS/AIIT" --render-icon "$WORK/AIIT.iconset"
iconutil -c icns "$WORK/AIIT.iconset" -o "$APP/Contents/Resources/AIIT.icns"
codesign --force --sign - --identifier com.upstra.aiit.companion "$APP" >/dev/null 2>&1 || echo "warning: ad-hoc codesign failed"
echo "built $APP"
if [[ "${1:-}" == "--pkg" ]]; then
  ROOTFS="$WORK/pkgroot"; mkdir -p "$ROOTFS/Applications"; cp -R "$APP" "$ROOTFS/Applications/"
  pkgbuild --root "$ROOTFS" --identifier com.upstra.aiit.companion --version 1.0.0 --install-location / "$OUT/AIIT.pkg"
  echo "built $OUT/AIIT.pkg"
fi
