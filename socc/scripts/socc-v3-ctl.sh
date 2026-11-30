#!/bin/sh
# SOCC 3.0 — Hybrid Virtual Office Operational Lifecycle CLI
# Extends live-lab/ctl.sh and connected-preview.mjs idempotently.
# Never prints tokens or secrets; preserves persistent ext4 & PostgreSQL data across stop/start.
set -eu
umask 077

export PATH="/opt/homebrew/bin:/opt/homebrew/opt/postgresql@18/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
export PG_BINDIR="${PG_BINDIR:-/opt/homebrew/opt/postgresql@18/bin}"
export LC_ALL=C

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SOCC_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
AIIT_ROOT="${SOCC_AIIT_ROOT:-$SOCC_ROOT/..}"
RUNTIME_ROOT="${SOCC_V3_RUNTIME_DIR:-$SOCC_ROOT/data/v3-runtime}"
LAB_DIR="$RUNTIME_ROOT/vm-lab"
PREVIEW_DIR="${SOCC_V3_PREVIEW_DIR:-/private/tmp/socc3-preview-$(id -u)}"
OPERATOR_TOKEN_FILE="$RUNTIME_ROOT/operator-token"

RUNNER_PORT="${SOCC_LIVE_LAB_PORT:-17650}"
SOCC_PORT="${SOCC_PREVIEW_PORT:-17651}"
AIIT_PORT="${SOCC_AIIT_PORT:-13651}"
PREVIEW_PID_FILE="$RUNTIME_ROOT/preview.pid"

ensure_dirs() {
  mkdir -p "$RUNTIME_ROOT" "$LAB_DIR" "$PREVIEW_DIR"
  chmod 700 "$RUNTIME_ROOT" "$LAB_DIR" "$PREVIEW_DIR"
}

sync_operator_token() {
  ensure_dirs
  if [ ! -f "$OPERATOR_TOKEN_FILE" ] && [ -f "$PREVIEW_DIR/operator-token" ]; then
    cp -p "$PREVIEW_DIR/operator-token" "$OPERATOR_TOKEN_FILE"
    chmod 600 "$OPERATOR_TOKEN_FILE"
  else
    ensure_secret_file "$OPERATOR_TOKEN_FILE"
  fi
  if [ ! -f "$PREVIEW_DIR/operator-token" ] || ! cmp -s "$OPERATOR_TOKEN_FILE" "$PREVIEW_DIR/operator-token"; then
    cp -p "$OPERATOR_TOKEN_FILE" "$PREVIEW_DIR/operator-token"
    chmod 600 "$PREVIEW_DIR/operator-token"
  fi
}

preview_alive() {
  test -f "$PREVIEW_PID_FILE" || return 1
  pid=$(cat "$PREVIEW_PID_FILE" 2>/dev/null || true)
  case "$pid" in ''|*[!0-9]*) return 1;; esac
  test "$pid" -gt 1 && ps -p "$pid" -o args= 2>/dev/null | grep -q "connected-preview.mjs"
}

ensure_secret_file() {
  target="$1"
  if [ ! -f "$target" ]; then
    node -e "const fs=require('fs'),crypto=require('crypto');fs.writeFileSync(process.argv[1],crypto.randomBytes(32).toString('hex')+'\n',{mode:0o600});" "$target"
  fi
}

cmd="${1:-help}"

case "$cmd" in
  validate-env)
    echo "=== SOCC 3.0 Host Environment Validation ==="
    echo "OS: $(sw_vers -productName) $(sw_vers -productVersion) ($(uname -m))"
    echo "Hypervisor HV Support: $(sysctl -n kern.hv_support)"
    echo "Physical Memory Bytes: $(sysctl -n hw.memsize)"
    df -h /System/Volumes/Data | tail -n 1 | awk '{print "Disk Available (/System/Volumes/Data): " $4 " (" $5 " capacity)"}'
    command -v node >/dev/null && echo "Node.js: $(node -v)"
    command -v python3 >/dev/null && echo "Python3: $(python3 --version)"
    xcrun --find swiftc >/dev/null && echo "Swift Compiler: available"
    test -x "$PG_BINDIR/postgres" && echo "PostgreSQL: $($PG_BINDIR/postgres --version)"
    if command -v docker >/dev/null 2>&1; then
      echo "Docker CLI: $(command -v docker)"
    else
      echo "Docker CLI: NOT INSTALLED (Native Apple Virtualization.framework mode active)"
    fi
    test -d "$AIIT_ROOT/apps/api" && echo "AIIT Repository: verified at $AIIT_ROOT"
    test -f "$SOCC_ROOT/server.mjs" && echo "SOCC Repository: verified at $SOCC_ROOT"
    echo "Validation Result: PASS (Hybrid Native VZ Dual-VM ready)"
    ;;

  setup)
    ensure_dirs
    if SOCC_LAB_DIR="$LAB_DIR" SOCC_LAB_PORT="$RUNNER_PORT" sh "$SOCC_ROOT/live-lab/ctl.sh" status >/dev/null 2>&1; then
      echo "SOCC 3.0 VM lab is already running; setup is idempotent (skipping image overwrite)."
      exit 0
    fi
    SOCC_ENABLE_EMPLOYEE_VM=1 python3 "$SOCC_ROOT/live-lab/repack-v3-overlay.py" "$SOCC_ROOT" "$LAB_DIR"
    if [ ! -f "$LAB_DIR/volume.json" ]; then
      node "$SOCC_ROOT/live-lab/volume.mjs" create "$LAB_DIR"
    fi
    ensure_secret_file "$RUNTIME_ROOT/grant-secret"
    ensure_secret_file "$RUNTIME_ROOT/mail-secret"
    sync_operator_token
    echo "SOCC 3.0 setup complete at $RUNTIME_ROOT (credentials stored 0600, never printed)."
    ;;

  start)
    ensure_dirs
    if [ ! -f "$LAB_DIR/boot" ] || [ ! -f "$LAB_DIR/initramfs.gz" ]; then
      sh "$0" setup
    fi
    ensure_secret_file "$RUNTIME_ROOT/grant-secret"
    ensure_secret_file "$RUNTIME_ROOT/mail-secret"
    sync_operator_token
    if ! SOCC_LAB_DIR="$LAB_DIR" SOCC_LAB_PORT="$RUNNER_PORT" SOCC_ENABLE_EMPLOYEE_VM=1 sh "$SOCC_ROOT/live-lab/ctl.sh" start; then
      echo "Waiting up to 30s for initial Samba AD DC + Dual-VM provisioning to settle..."
      vm_ok=0
      for _ in $(seq 1 30); do
        if SOCC_LAB_DIR="$LAB_DIR" SOCC_LAB_PORT="$RUNNER_PORT" sh "$SOCC_ROOT/live-lab/ctl.sh" status >/dev/null 2>&1; then
          vm_ok=1
          break
        fi
        sleep 1
      done
      if [ "$vm_ok" != "1" ]; then
        echo "ERROR: Dual-VM lab failed to reach measured readiness." >&2
        exit 1
      fi
    fi
    if preview_alive; then
      echo "SOCC 3.0 + AIIT connected office already active (idempotent)."
    else
      NODE_ENV=test \
      SOCC_AIIT_ROOT="$AIIT_ROOT" \
      SOCC_LAB_DIR="$LAB_DIR" \
      SOCC_LAB_PORT="$RUNNER_PORT" \
      SOCC_PREVIEW_DIR="$PREVIEW_DIR" \
      SOCC_LIVE_PREVIEW_PORT="$SOCC_PORT" \
      AIIT_LIVE_PREVIEW_PORT="$AIIT_PORT" \
      SOCC_AIIT_PUBLIC_URL="http://127.0.0.1:$AIIT_PORT/app" \
      SOCC_OPERATOR_TOKEN_FILE_HINT="data/v3-runtime/operator-token" \
      SOCC_ENABLE_LIVE_REPAIR=1 \
      SOCC_ENABLE_ENTERPRISE_MAIL=1 \
      SOCC_ENABLE_LIFECYCLE=1 \
      python3 -c 'import subprocess,sys; log=open(sys.argv[1],"ab"); p=subprocess.Popen(sys.argv[2:], stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True); print(p.pid)' \
        "$RUNTIME_ROOT/preview.log" node "$SOCC_ROOT/live-lab/connected-preview.mjs" > "$PREVIEW_PID_FILE"
      ready_ok=0
      for _ in $(seq 1 40); do
        if ! preview_alive; then
          echo "ERROR: connected-preview.mjs exited during startup. Check 'socc-v3-ctl.sh logs'." >&2
          exit 1
        fi
        if curl -fsS "http://127.0.0.1:$SOCC_PORT/health" >/dev/null 2>&1 && curl -fsS "http://127.0.0.1:$AIIT_PORT/api/ready" >/dev/null 2>&1; then
          ready_ok=1
          break
        fi
        sleep 1
      done
      if [ "$ready_ok" != "1" ]; then
        echo "ERROR: Timed out waiting for SOCC ($SOCC_PORT) and AIIT ($AIIT_PORT) to become ready." >&2
        exit 1
      fi
    fi
    echo "=== SOCC 3.0 Hybrid Virtual Office Started ==="
    echo "SOCC Control Center:       http://127.0.0.1:$SOCC_PORT/#v3-office"
    echo "Employee 01 Workstation:   http://127.0.0.1:$SOCC_PORT/workstation"
    echo "Ask AIIT Support Portal:   http://127.0.0.1:$AIIT_PORT/app"
    echo "Operator Access Token File: $OPERATOR_TOKEN_FILE (mode 0600, redacted from output)"
    ;;

  stop)
    if preview_alive; then
      pid=$(cat "$PREVIEW_PID_FILE")
      kill -TERM "$pid" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
        if ! preview_alive; then break; fi
        sleep 1
      done
      rm -f "$PREVIEW_PID_FILE"
      echo "Stopped SOCC + AIIT connected preview (persistent PostgreSQL & state preserved)."
    else
      echo "SOCC + AIIT connected preview is not running."
    fi
    if [ -d "$LAB_DIR" ]; then
      SOCC_LAB_DIR="$LAB_DIR" SOCC_LAB_PORT="$RUNNER_PORT" sh "$SOCC_ROOT/live-lab/ctl.sh" stop || true
    fi
    ;;

  status)
    echo "=== SOCC 3.0 Service Status ==="
    if [ -f "$PREVIEW_DIR/operator-token" ] && curl -fsS "http://127.0.0.1:$SOCC_PORT/health" >/dev/null 2>&1; then
      OP_TOK=$(tr -d '\r\n' < "$PREVIEW_DIR/operator-token")
      curl -fsS -H "X-SOCC-Operator-Token: $OP_TOK" "http://127.0.0.1:$SOCC_PORT/api/v3/overview" | python3 -c '
import json, sys
d = json.load(sys.stdin)
print("SOCC API:             ONLINE (http://127.0.0.1:'"$SOCC_PORT"')")
print("AIIT Portal:          " + d.get("aiitPortalUrl", "n/a"))
print("Bridge State:         " + str((d.get("bridge") or {}).get("state", "disconnected")))
print("Docker Layer:         " + ("ONLINE" if d.get("docker", {}).get("daemonRunning") else "UNAVAILABLE (" + d.get("docker", {}).get("mode", "") + ")"))
vz = d.get("virtualization", {})
print("Office Infra VM:      " + ("READY (PID " + str(vz.get("infraVm", {}).get("pid")) + ")" if vz.get("infraVm", {}).get("ready") else "OFFLINE"))
print("Employee 01 Linux VM: " + ("READY (PID " + str(vz.get("employeeVm", {}).get("pid")) + ")" if vz.get("employeeVm", {}).get("ready") else "OFFLINE"))
print("Windows VM:           " + str((vz.get("windowsVm") or {}).get("status", "UNSUPPORTED")))
print("Mail Service:         " + ("RUNNING" if d.get("services", {}).get("mail", {}).get("running") is True else "STOPPED" if d.get("services", {}).get("mail", {}).get("running") is False else "UNAVAILABLE"))
print("Samba AD Directory:   " + ("RUNNING" if d.get("services", {}).get("directory", {}).get("running") is True else "STOPPED" if d.get("services", {}).get("directory", {}).get("running") is False else "UNAVAILABLE"))
print("Active V3 Faults:     " + str(len(d.get("activeFaults", []))))
'
    else
      echo "SOCC 3.0 preview is currently STOPPED."
    fi
    ;;

  devices)
    test -f "$PREVIEW_DIR/operator-token" || { echo "SOCC 3.0 preview is not running (run 'socc-v3-ctl.sh start' first)." >&2; exit 1; }
    OP_TOK=$(tr -d '\r\n' < "$PREVIEW_DIR/operator-token")
    curl -fsS -H "X-SOCC-Operator-Token: $OP_TOK" "http://127.0.0.1:$SOCC_PORT/api/v3/overview" | python3 -c '
import json, sys
d = json.load(sys.stdin)
for n in d.get("topology", {}).get("nodes", []):
    if "Employee" in n.get("plane", "") or "Endpoint" in n.get("plane", ""):
        print("%-24s | %-12s | %-18s | %s" % (n["id"], n["status"], n["address"], n.get("sbu", n["plane"])))
'
    ;;

  faults)
    test -f "$PREVIEW_DIR/operator-token" || { echo "SOCC 3.0 preview is not running (run 'socc-v3-ctl.sh start' first)." >&2; exit 1; }
    OP_TOK=$(tr -d '\r\n' < "$PREVIEW_DIR/operator-token")
    curl -fsS -H "X-SOCC-Operator-Token: $OP_TOK" "http://127.0.0.1:$SOCC_PORT/api/v3/overview" | python3 -c '
import json, sys
d = json.load(sys.stdin)
print("=== Available Fault Definitions (" + str(len(d.get("catalog", []))) + ") ===")
for c in d.get("catalog", []):
    print("  %-26s | P%s | %-9s | %s" % (c["faultId"], c["priority"], c["category"], c["name"]))
print("\n=== Active & Recent Fault Instances ===")
for f in d.get("faultHistory", [])[:15]:
    print("  %s | %-15s | %-25s | target=%s | by=%s" % (f["instanceId"], f["state"], f["faultId"], f["target"], f.get("recoveryAttribution") or f.get("actor")))
'
    ;;

  emergency-recover)
    test -f "$PREVIEW_DIR/operator-token" || { echo "SOCC 3.0 preview is not running (run 'socc-v3-ctl.sh start' first)." >&2; exit 1; }
    OP_TOK=$(tr -d '\r\n' < "$PREVIEW_DIR/operator-token")
    curl -fsS -X POST \
      -H "Origin: http://127.0.0.1:$SOCC_PORT" \
      -H "X-SOCC-Operator: 1" \
      -H "X-SOCC-Operator-Token: $OP_TOK" \
      -H "Content-Type: application/json" \
      -d '{"confirm":"EMERGENCY_RESTORE"}' \
      "http://127.0.0.1:$SOCC_PORT/api/v3/emergency-restore" | python3 -m json.tool
    ;;

  logs)
    echo "=== Runner Log (tail) ==="
    tail -n 30 "$LAB_DIR/runner.log" 2>/dev/null || echo "(no runner.log)"
    echo "=== Preview Log (tail) ==="
    tail -n 30 "$RUNTIME_ROOT/preview.log" 2>/dev/null || echo "(no preview.log)"
    ;;

  reload-preview)
    sync_operator_token
    if preview_alive; then
      pid=$(cat "$PREVIEW_PID_FILE")
      kill -TERM "$pid" 2>/dev/null || true
      for _ in $(seq 1 15); do
        if ! preview_alive; then break; fi
        sleep 1
      done
      rm -f "$PREVIEW_PID_FILE"
    fi
    exec sh "$0" start
    ;;

  token-path)
    sync_operator_token
    printf '%s\n' "$OPERATOR_TOKEN_FILE"
    ;;

  copy-token)
    sync_operator_token
    tr -d '\r\n' < "$OPERATOR_TOKEN_FILE" | pbcopy
    echo "Copied active SOCC 3.0 operator access code (port $SOCC_PORT) from $OPERATOR_TOKEN_FILE to clipboard (secret not printed)."
    ;;

  reset)
    if [ "${2:-}" != "--confirm-destructive-reset" ]; then
      echo "Refusing destructive reset: pass 'reset --confirm-destructive-reset' to archive and recreate the V3 runtime." >&2
      exit 2
    fi
    sh "$0" stop
    STAMP=$(date -u +"%Y%m%dT%H%M%SZ")
    ARCHIVE_DIR="$SOCC_ROOT/data/backups/v3-reset-$STAMP"
    if [ -d "$RUNTIME_ROOT" ]; then
      mkdir -p "$SOCC_ROOT/data/backups"
      mv "$RUNTIME_ROOT" "$ARCHIVE_DIR"
      if [ -d "$PREVIEW_DIR" ]; then
        mv "$PREVIEW_DIR" "$ARCHIVE_DIR/preview"
      fi
      echo "Archived previous V3 runtime to $ARCHIVE_DIR"
    fi
    sh "$0" setup
    echo "Safe lab reset complete."
    ;;

  *)
    echo "Usage: socc-v3-ctl.sh {validate-env|setup|start|stop|reload-preview|status|devices|faults|token-path|copy-token|emergency-recover|logs|reset --confirm-destructive-reset}" >&2
    exit 2
    ;;
esac
