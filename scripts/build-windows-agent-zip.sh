#!/usr/bin/env bash
# Builds aiit-windows-agent.zip: only what a remote Windows computer needs to run the device agent.
# Its package.json has one dependency (zod), so `npm.cmd install` there does not fetch the server packages.
#
#   scripts/build-windows-agent-zip.sh [output.zip]     default: dist/aiit-windows-agent.zip
# With AIIT_DEFAULT_SERVER_URL (and optional AIIT_DEFAULT_PORTAL_URL, AIIT_DEFAULT_JOIN_SECRET, AIIT_DEFAULT_CA_FILE) the zip
# carries server-defaults.json, and the AIIT setup then connects the PC by itself with no Setup Code.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/dist/aiit-windows-agent.zip}"
command -v zip >/dev/null 2>&1 || { echo "zip is required but was not found." >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
OUT="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/apps/worker" "$STAGE/apps/desktop" "$STAGE/packages/shared"
cp -R "$ROOT/apps/worker/src" "$STAGE/apps/worker/src"
cp -R "$ROOT/apps/desktop/windows" "$STAGE/apps/desktop/windows"
cp -R "$ROOT/packages/shared/src" "$STAGE/packages/shared/src"
printf '%s\n' '{"type":"module","dependencies":{"zod":"4.6.7"}}' >"$STAGE/package.json"
# Plug-and-play: the AIIT server the setup joins by itself (see apps/desktop/write-server-defaults.ts); nothing without it.
node "$ROOT/apps/desktop/write-server-defaults.ts" "$STAGE"
DEFAULTS=(); [[ -f "$STAGE/server-defaults.json" ]] && DEFAULTS=(server-defaults.json)

rm -f "$OUT"
# ${A[@]+...}: the bash 3.2 of macOS treats an empty array as unset under set -u.
(cd "$STAGE" && zip -qrX "$OUT" package.json ${DEFAULTS[@]+"${DEFAULTS[@]}"} apps packages -x '*.DS_Store')
echo "Built $OUT"
echo "On the Windows computer: extract it, run 'npm.cmd install' in that folder, then paste the enrollment command from AIIT."
