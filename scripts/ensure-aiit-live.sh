#!/usr/bin/env bash
# Brings the local AIIT stack live (Ollama, API :4000 + web :3000 via `npm run dev:live`, local agent) when it is
# offline. Idempotent and safe to double-click: a lock directory stops duplicate starts, and anything already
# running is left alone. Used by the AIIT Companion menu-bar app (--autostart) and runnable by hand.
#
#   scripts/ensure-aiit-live.sh          start what is missing, wait until API and web answer, exit 0 (non-zero on timeout)
#   scripts/ensure-aiit-live.sh --stop   stop only the processes this script started (the PID files below)
#   scripts/ensure-aiit-live.sh --restart   stop the server and local agent, also when they were started elsewhere (such as
#                                        a Terminal window), free their ports and start them fresh, so code changes go live
#   scripts/ensure-aiit-live.sh --stop-lan   stop only the local-network HTTPS proxy
#
# Optional environment: AIIT_LAN_HTTPS=1 also starts scripts/lan-https-proxy.ts (AIIT_LAN_PORT or 8443);
# API_PORT / WEB_PORT (4000 / 3000); AIIT_START_TIMEOUT seconds to wait (60); AIIT_SKIP_LOCAL_AGENT=1 starts no agent.
# --restart stops only AIIT processes. Another program on an AIIT port is named and left alone (exit 4). Ollama, the
# local-network proxy and tunnels such as cloudflared keep running.
# Logs: .data/logs/{ollama,server,agent,lan}.log   PIDs: .data/pids/{ollama,server,agent,lan}.pid
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDS="$ROOT/.data/pids"
LOGS="$ROOT/.data/logs"
LOCK="$PIDS/start.lock"
API_URL="http://127.0.0.1:${API_PORT:-4000}/api/health"
WEB_URL="http://127.0.0.1:${WEB_PORT:-3000}"
START_TIMEOUT="${AIIT_START_TIMEOUT:-60}"
[[ "$START_TIMEOUT" =~ ^[0-9]+$ ]] || START_TIMEOUT=60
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
  stop_one lan 'lan-https-proxy'
  stop_one server 'dev:live|dev-live-server'
  stop_one ollama 'ollama'
  rmdir "$LOCK" 2>/dev/null || true
  log "stopped"
  exit 0
fi
if [[ "${1:-}" == "--stop-lan" ]]; then stop_one lan 'lan-https-proxy'; exit 0; fi
RESTART=0
if [[ "${1:-}" == "--restart" ]]; then RESTART=1
elif [[ -n "${1:-}" ]]; then log "unknown argument: $1 (only --stop, --restart and --stop-lan are accepted)"; exit 2; fi

stack_ok() { http_ok "$API_URL" && http_ok "$WEB_URL"; }
# With the pid of the server that was started, a server that has already ended is reported at once (2), not after the time limit.
wait_for_stack() {
  local deadline=$((SECONDS + START_TIMEOUT)) pid="${1:-}"
  while ((SECONDS < deadline)); do
    stack_ok && return 0
    if [[ -n "$pid" ]] && ! pid_alive "$pid"; then stack_ok && return 0; return 2; fi
    sleep 0.3
  done
  stack_ok
}

# The reason a start failed is almost always in the last lines of the server log.
show_server_log() {
  log "last lines of $LOGS/server.log:"
  tail -n 15 "$LOGS/server.log" 2>/dev/null | sed 's/^/    /' >&2 || true
}
# Logs of a server that runs for months must not fill the disk: one older copy is kept.
rotate_log() {
  [[ -f "$1" ]] || return 0
  local size; size="$(wc -c <"$1" 2>/dev/null | tr -dc '0-9' || true)"
  if ((${size:-0} > 10485760)); then mv -f "$1" "$1.1"; fi
}

# Lock: a second click while the first is starting just waits for the stack instead of starting a duplicate.
acquire_lock() {
  mkdir "$LOCK" 2>/dev/null && return 0
  local age=$(($(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || stat -c %Y "$LOCK" 2>/dev/null || date +%s)))
  if ((age > START_TIMEOUT + 10)); then log "removing stale lock (${age}s old)"; rmdir "$LOCK" 2>/dev/null || rm -rf "$LOCK"; mkdir "$LOCK" 2>/dev/null && return 0; fi
  return 1
}
if ((RESTART)); then
  lock_deadline=$((SECONDS + START_TIMEOUT + 15))
  until acquire_lock; do
    if ((SECONDS >= lock_deadline)); then log "another start is still in progress; try again in a moment"; exit 1; fi
    sleep 0.5
  done
elif ! acquire_lock; then
  log "another start is in progress; waiting for the stack"
  wait_for_stack && exit 0
  log "timed out waiting for API ($API_URL) and web ($WEB_URL); see $LOGS/server.log"; exit 1
fi
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT

# Stops the server on the API and web ports and the development agent, wherever they were started.
command_of() { ps -p "$1" -o command= 2>/dev/null || true; }
listeners() { lsof -nP -t -iTCP:"${API_PORT:-4000}" -iTCP:"${WEB_PORT:-3000}" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
end_processes() { # SIGTERM, then SIGKILL after 6 s
  local pid left
  for pid in "$@"; do kill -TERM "$pid" 2>/dev/null || true; done
  for _ in $(seq 1 30); do
    left=0; for pid in "$@"; do if pid_alive "$pid"; then left=1; fi; done
    if ((left == 0)); then return 0; fi
    sleep 0.2
  done
  for pid in "$@"; do kill -KILL "$pid" 2>/dev/null || true; done
}
stop_everything() {
  local pid parent foreign=0 targets=() server='apps/(api|web)/src/(main|server)\.ts|dev-live-server\.ts'
  # Checked before anything is stopped, so a port that cannot be freed leaves the running server untouched.
  for pid in $(listeners); do
    if ! command_of "$pid" | grep -Eq "$server"; then
      log "another program uses an AIIT port and was left alone: pid $pid, $(command_of "$pid" | cut -c1-120)"; foreign=1
    fi
  done
  if ((foreign)); then exit 4; fi
  stop_one agent 'agent:dev|enroll-local-agent'
  stop_one server 'dev:live|dev-live-server'
  for pid in $(listeners); do
    targets+=("$pid")
    # Its launcher too (npm run dev:live, node --watch), which would otherwise stay behind or start it again.
    parent="$(ps -p "$pid" -o ppid= 2>/dev/null | tr -dc '0-9' || true)"
    while [[ -n "$parent" ]] && ((parent > 1)) && command_of "$parent" | grep -Eq "^(npm|[^ ]*node) .*(dev:(live|api|web)|start:(api|web)|$server)"; do
      targets+=("$parent"); parent="$(ps -p "$parent" -o ppid= 2>/dev/null | tr -dc '0-9' || true)"
    done
  done
  # The development agent always talks to this server. An installed employee agent (agent-cli.ts on its own) is not touched.
  if [[ "${AIIT_SKIP_LOCAL_AGENT:-}" != "1" ]]; then
    for pid in $(pgrep -f 'node .*enroll-local-agent\.ts' || true); do
      if [[ "$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')" == "$(cd "$ROOT" && pwd -P)" ]]; then targets+=("$pid"); fi
    done
  fi
  if ((${#targets[@]})); then log "stopping AIIT processes started elsewhere: ${targets[*]}"; end_processes "${targets[@]}"; fi
  for _ in $(seq 1 25); do [[ -z "$(listeners)" ]] && return 0; sleep 0.2; done
  log "ports ${API_PORT:-4000} and ${WEB_PORT:-3000} did not become free"; exit 1
}
if ((RESTART)); then stop_everything; fi

set -m # each background job leads its own process group, so --stop can end npm and its node children together

# a. Ollama (optional): only when installed and nothing listens on 11434.
if command -v ollama >/dev/null 2>&1; then
  if ! curl -s -o /dev/null --max-time 1 "http://$OLLAMA_ADDR/api/version" 2>/dev/null; then
    log "starting ollama serve on $OLLAMA_ADDR"
    rotate_log "$LOGS/ollama.log"
    OLLAMA_HOST="$OLLAMA_ADDR" nohup ollama serve </dev/null >>"$LOGS/ollama.log" 2>&1 &
    echo "$!" >"$PIDS/ollama.pid"
  fi
else
  log "ollama not found on PATH; skipping (the API falls back to its configured provider)"
fi

# b. API + web.
server_pid=""
if ! stack_ok; then
  server_pid="$(read_pid "$PIDS/server.pid")"
  if [[ -n "$server_pid" ]] && owned_pid "$server_pid" 'dev:live|dev-live-server'; then
    log "dev:live already starting (pid $server_pid)"
  else
    command -v npm >/dev/null 2>&1 || { log "npm not found on PATH ($PATH); pass --node-bin or set AIIT_NODE_BIN"; exit 1; }
    log "starting npm run dev:live"
    rotate_log "$LOGS/server.log"
    (cd "$ROOT" && exec nohup npm run dev:live </dev/null >>"$LOGS/server.log" 2>&1) &
    server_pid="$!"; echo "$server_pid" >"$PIDS/server.pid"
  fi
fi

# c. Wait for both to answer.
waited=0; wait_for_stack "$server_pid" || waited=$?
if ((waited)); then
  if ((waited == 2)); then log "the AIIT server stopped while it was starting"; rm -f "$PIDS/server.pid"
  else log "timed out after $START_TIMEOUT s waiting for API ($API_URL) and web ($WEB_URL)"; fi
  show_server_log
  exit 1
fi

# d. Optional HTTPS address for the local network. A failure here is reported, but the local stack stays up.
lan_failed=0
if [[ "${AIIT_LAN_HTTPS:-}" == "1" ]]; then
  lan_pid="$(read_pid "$PIDS/lan.pid")"
  if [[ -z "$lan_pid" ]] || ! owned_pid "$lan_pid" 'lan-https-proxy'; then
    log "starting the local-network HTTPS proxy"
    (cd "$ROOT" && exec nohup node scripts/lan-https-proxy.ts </dev/null >"$LOGS/lan.log" 2>&1) &
    lan_pid="$!"; echo "$lan_pid" >"$PIDS/lan.pid"
    for _ in $(seq 1 50); do grep -q LAN_HTTPS_LISTENING "$LOGS/lan.log" 2>/dev/null && break; pid_alive "$lan_pid" || break; sleep 0.2; done
  fi
  if ! grep -q LAN_HTTPS_LISTENING "$LOGS/lan.log" || ! pid_alive "$lan_pid"; then
    log "the local-network HTTPS proxy did not start; see $LOGS/lan.log"; lan_failed=1
  fi
fi

# e. Local agent.
agent_pid="$(read_pid "$PIDS/agent.pid")"
if [[ "${AIIT_SKIP_LOCAL_AGENT:-}" == "1" ]]; then
  :
elif [[ -n "$agent_pid" ]] && owned_pid "$agent_pid" 'agent:dev|enroll-local-agent'; then
  :
elif pgrep -f 'enroll-local-agent\.ts|agent-cli\.ts' >/dev/null 2>&1; then
  log "an agent is already running outside this script; leaving it alone"
else
  log "starting npm run agent:dev"
  rotate_log "$LOGS/agent.log"
  (cd "$ROOT" && AIIT_DEV_USER_CONSENT_FIXES=1 exec nohup npm run agent:dev </dev/null >>"$LOGS/agent.log" 2>&1) &
  echo "$!" >"$PIDS/agent.pid"
fi

log "AIIT is live: web $WEB_URL, API $API_URL"
if ((lan_failed)); then exit 3; fi
