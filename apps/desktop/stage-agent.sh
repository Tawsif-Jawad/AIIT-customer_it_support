#!/usr/bin/env bash
# Copies the minimal device agent (worker, shared package, zod) into a new folder. Used by the macOS app build.
# With AIIT_DEFAULT_SERVER_URL (and optional AIIT_DEFAULT_PORTAL_URL, AIIT_DEFAULT_JOIN_SECRET, AIIT_DEFAULT_CA_FILE) it adds
# server-defaults.json, and the app then connects its Mac by itself at first launch.
#   apps/desktop/stage-agent.sh <target folder>
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET="${1:?target folder}"
[[ -f "$ROOT/node_modules/zod/package.json" ]] || { echo "node_modules/zod is missing: install the project's packages first." >&2; exit 1; }
mkdir -p "$TARGET/apps/worker" "$TARGET/packages/shared" "$TARGET/node_modules/zod"
cp -R "$ROOT/apps/worker/src" "$TARGET/apps/worker/src"
cp -R "$ROOT/packages/shared/src" "$TARGET/packages/shared/src"
# zod without its own TypeScript sources, which nothing loads
tar -C "$ROOT/node_modules/zod/" --exclude './src' -cf - . | tar -C "$TARGET/node_modules/zod" -xf -
find "$TARGET" -name .DS_Store -delete
printf '%s\n' '{"name":"aiit-device-agent","private":true,"type":"module"}' >"$TARGET/package.json"
# Plug-and-play: the AIIT server this app joins by itself (AIIT_DEFAULT_SERVER_URL etc.); nothing without it.
node "$ROOT/apps/desktop/write-server-defaults.ts" "$TARGET"
# Lets an installed copy notice that a newer app ships different agent files.
(cd "$TARGET" && find apps packages node_modules -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-16) >"$TARGET/build-id"
