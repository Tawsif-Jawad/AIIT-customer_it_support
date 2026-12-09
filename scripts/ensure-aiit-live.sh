#!/usr/bin/env bash
# Brings the local AIIT stack live (Ollama, API :4000 + web :3000 via `npm run dev:live`, local agent) when it is
# offline. Idempotent and safe to double-click: a lock directory stops duplicate starts, and anything already
# running is left alone. Used by the AIIT Companion menu-bar app (--autostart) and runnable by hand.
#
#   scripts/ensure-aiit-live.sh          start what is missing, wait until API and web answer, exit 0 (non-zero on timeout)
#   scripts/ensure-aiit-live.sh --stop   stop only the processes this script started (.data/pids/server.pid, agent.pid)
#
# Logs: .data/logs/{ollama,server,agent}.log   PIDs: .data/pids/{server,agent}.pid
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDS="$ROOT/.data/pids"
LOGS="$ROOT/.data/logs"
LOCK="$PIDS/start.lock"
API_URL="http://127.0.0.1:4000/api/health"
WEB_URL="http://127.0.0.1:3000"
OLLAMA_ADDR="127.0.0.1:11434"

# A GUI .app starts with a bare PATH (/usr/bin:/bin:/usr/sbin:/sbin), so node, npm and ollama would not be found.
extra_path="/opt/homebrew/bin:/usr/local/bin"
shopt -s nullglob
nvm_bins=("$HOME"/.nvm/versions/node/*/bin)
shopt -u nullglob
if ((${#nvm_bins[@]})); then
  for ((i = ${#nvm_bins[@]} - 1; i >= 0; i--)); do extra_path="$extra_path:${nvm_bins[i]}"; done # newest version first
fi
if [[ -n "${AIIT_NODE_BIN:-}" ]]; then extra_path="$(dirname "$AIIT_NODE_BIN"):$extra_path"; fi
export PATH="$extra_path:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}"

mkdir -p "$PIDS" "$LOGS"
log() { printf '[ensure-aiit-live] %s\n' "$*" >&2; }

http_ok() { # HTTP 200 (after redirects) within 1 s
  [[ "$(curl -s -L -o /dev/null -w '%{http_code}' --max-time 1 "$1" 2>/dev/null || true)" == "200" ]]
}
pid_alive() { [[ "$1" =~ ^[0-9]+$ ]] && kill -0 "$1" 2>/dev/null; }
read_pid() { [[ -f "$1" ]] && tr -dc '0-9' <"$1" || true; }
# True only when the PID is alive AND its command line still looks like the one we started (PIDs get reused).
owned_pid() {
  local pid="$1" pattern="$2"
  pid_alive "$pid" && ps -p "$pid" -o command= 2>/dev/null | grep -Eq "$pattern"
}

stop_one() {
  local name="$1" pattern="$2" file="$PIDS/$1.pid" pid
  pid="$(read_pid "$file")"
  if [[ -n "$pid" ]] && owned_pid "$pid" "$pattern"; then
    log "stopping $name (pid $pid)"
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true # whole process group, it leads one
    for _ in $(seq 1 30); do pid_alive "$pid" || break; sleep 0.2; done
    pid_alive "$pid" && { kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true; }
  elif [[ -n "$pid" ]]; then
    log "$name pid $pid is not running (or belongs to another program); leaving it alone"
  fi
  rm -f "$file"
}

if [[ "${1:-}" == "--stop" ]]; then
  stop_one agent 'agent:dev|enroll-local-agent'
  stop_one server 'dev:live|dev-live-server'
  rmdir "$LOCK" 2>/dev/null || true
  log "stopped"
  exit 0
fi
if [[ -n "${1:-}" ]]; then log "unknown argument: $1 (only --stop is accepted)"; exit 2; fi

stack_ok() { http_ok "$API_URL" && http_ok "$WEB_URL"; }
wait_for_stack() {
  local deadline=$((SECONDS + 20))
  while ((SECONDS < deadline)); do
    stack_ok && return 0
    sleep 0.3
  done
  stack_ok
}

# Lock: a second click while the first is starting just waits for the stack instead of starting a duplicate.
acquire_lock() {
  mkdir "$LOCK" 2>/dev/null && return 0
  local age=$(($(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || date +%s)))
  if ((age > 30)); then log "removing stale lock (${age}s old)"; rmdir "$LOCK" 2>/dev/null || rm -rf "$LOCK"; mkdir "$LOCK" 2>/dev/null && return 0; fi
  return 1
}
if ! acquire_lock; then
  log "another start is in progress; waiting for the stack"
  wait_for_stack && exit 0
  log "timed out waiting for API ($API_URL) and web ($WEB_URL); see $LOGS/server.log"; exit 1
fi
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT

set -m # each background job leads its own process group, so --stop can end npm and its node children together

# a. Ollama (optional): only when installed and nothing listens on 11434.
if command -v ollama >/dev/null 2>&1; then
  if ! curl -s -o /dev/null --max-time 1 "http://$OLLAMA_ADDR/api/version" 2>/dev/null; then
    log "starting ollama serve on $OLLAMA_ADDR"
    OLLAMA_HOST="$OLLAMA_ADDR" nohup ollama serve </dev/null >>"$LOGS/ollama.log" 2>&1 &
  fi
else
  log "ollama not found on PATH; skipping (the API falls back to its configured provider)"
fi

# b. API + web.
if ! stack_ok; then
  server_pid="$(read_pid "$PIDS/server.pid")"
  if [[ -n "$server_pid" ]] && owned_pid "$server_pid" 'dev:live|dev-live-server'; then
    log "dev:live already starting (pid $server_pid)"
  else
    command -v npm >/dev/null 2>&1 || { log "npm not found on PATH ($PATH); pass --node-bin or set AIIT_NODE_BIN"; exit 1; }
    log "starting npm run dev:live"
    (cd "$ROOT" && exec nohup npm run dev:live </dev/null >>"$LOGS/server.log" 2>&1) &
    echo "$!" >"$PIDS/server.pid"
  fi
fi

# c. Wait for both to answer.
if ! wait_for_stack; then
  log "timed out after 20 s waiting for API ($API_URL) and web ($WEB_URL); see $LOGS/server.log"
  exit 1
fi

# d. Local agent.
agent_pid="$(read_pid "$PIDS/agent.pid")"
if [[ -n "$agent_pid" ]] && owned_pid "$agent_pid" 'agent:dev|enroll-local-agent'; then
  :
elif pgrep -f 'enroll-local-agent\.ts|agent-cli\.ts' >/dev/null 2>&1; then
  log "an agent is already running outside this script; leaving it alone"
else
  log "starting npm run agent:dev"
  (cd "$ROOT" && AIIT_DEV_USER_CONSENT_FIXES=1 exec nohup npm run agent:dev </dev/null >>"$LOGS/agent.log" 2>&1) &
  echo "$!" >"$PIDS/agent.pid"
fi

log "AIIT is live: web $WEB_URL, API $API_URL"
