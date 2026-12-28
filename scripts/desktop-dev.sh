#!/usr/bin/env bash
# Builds AIIT.app if missing or stale, then launches it against .data/agent-status.json and the local portal.
# --autostart lets "Open Ask AIIT" / "View Device Health" bring the local stack live (scripts/ensure-aiit-live.sh);
# --node-bin tells that script which node to use, since a GUI app does not inherit this shell's PATH.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/desktop/AIIT.app"
BIN="$APP/Contents/MacOS/AIIT"
if [[ ! -x "$BIN" || -n "$(find "$ROOT/apps/desktop/macos/Sources" -newer "$BIN" -print -quit)" ]]; then "$ROOT/apps/desktop/macos/build.sh"; fi
mkdir -p "$ROOT/.data"
# Only one menu-bar icon: end a previous instance of this exact build (matched by its full executable path).
if pgrep -f "^$BIN" >/dev/null 2>&1; then
  pkill -TERM -f "^$BIN" || true
  for _ in $(seq 1 20); do pgrep -f "^$BIN" >/dev/null 2>&1 || break; sleep 0.1; done
fi
NODE_BIN="$(command -v node || true)"
args=(--status "${AIIT_AGENT_STATUS_FILE:-$ROOT/.data/agent-status.json}" --portal "${AIIT_PORTAL_URL:-http://127.0.0.1:3000/app}" --autostart "$ROOT")
if [[ -n "$NODE_BIN" ]]; then args+=(--node-bin "$NODE_BIN"); fi
open -n "$APP" --args "${args[@]}"
echo "AIIT companion launched (menu bar)."
