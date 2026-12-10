#!/bin/sh
# Registers the AIIT agent for the current user with systemd --user.
# No root, and no enrollment credential is written here.
set -eu
if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as the desktop user, not root." >&2
  exit 1
fi
AIIT_DIR=${1:?Pass the absolute AIIT project directory.}
PORTAL_URL=${2:-http://127.0.0.1:3000/app}
NODE=${3:-$(command -v node || true)}
case "$AIIT_DIR" in
  /*) ;;
  *) echo "Pass an absolute project directory." >&2; exit 1 ;;
esac
if [ ! -f "$AIIT_DIR/apps/worker/src/agent-cli.ts" ]; then
  echo "apps/worker/src/agent-cli.ts was not found in that directory." >&2
  exit 1
fi
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  echo "Node.js 26.8.1 was not found. Pass its absolute path as the third argument." >&2
  exit 1
fi
if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd --user is not available. Start the agent with the enrollment command instead." >&2
  exit 1
fi
for value in "$AIIT_DIR" "$PORTAL_URL" "$NODE"; do
  case "$value" in
    *%*|*\\*|*\"*) echo "Paths cannot contain %, quotes, or backslashes." >&2; exit 1 ;;
  esac
  if printf '%s' "$value" | grep -q '[[:cntrl:]]'; then
    echo "Paths cannot contain control characters." >&2
    exit 1
  fi
done
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/aiit"
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/aiit"
mkdir -p "$UNIT_DIR" "$DATA" "$LOG_DIR"
STATUS="$DATA/agent-status.json"
cat > "$UNIT_DIR/aiit-agent.service" <<EOF
[Unit]
Description=AIIT device agent
After=network-online.target

[Service]
Type=simple
WorkingDirectory="$AIIT_DIR"
ExecStart="$NODE" "$AIIT_DIR/apps/worker/src/agent-cli.ts"
Environment="AIIT_AGENT_STATUS_FILE=$STATUS"
Environment="AIIT_PORTAL_URL=$PORTAL_URL"
Restart=on-failure
RestartSec=60

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now aiit-agent.service
echo "AIIT agent registered for this user. Status file: $STATUS"
