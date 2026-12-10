#!/bin/sh
# Removes the current user's AIIT agent service. Leaves enrollment credentials untouched.
set -eu
if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as the desktop user, not root." >&2
  exit 1
fi
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
if command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now aiit-agent.service >/dev/null 2>&1 || true
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi
rm -f "$UNIT_DIR/aiit-agent.service"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/aiit"
rm -f "$DATA/agent-status.json" "$DATA/agent-status.json.companion"
echo "AIIT agent service removed."
