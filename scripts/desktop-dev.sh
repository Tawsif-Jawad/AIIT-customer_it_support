#!/usr/bin/env bash
# Builds AIIT.app if missing or stale, then launches it against .data/agent-status.json and the local portal.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/desktop/AIIT.app"
if [[ ! -x "$APP/Contents/MacOS/AIIT" || "$ROOT/apps/desktop/macos/Sources/main.swift" -nt "$APP/Contents/MacOS/AIIT" ]]; then "$ROOT/apps/desktop/macos/build.sh"; fi
mkdir -p "$ROOT/.data"
open -n "$APP" --args --status "${AIIT_AGENT_STATUS_FILE:-$ROOT/.data/agent-status.json}" --portal "${AIIT_PORTAL_URL:-http://127.0.0.1:3000/app}"
echo "AIIT companion launched (menu bar)."
