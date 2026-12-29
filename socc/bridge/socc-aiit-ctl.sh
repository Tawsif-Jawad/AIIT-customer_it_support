#!/bin/sh
# Unified local launcher & operator control script for SOCC (127.0.0.1:7070) + AIIT (127.0.0.1:3120/app) + Integration Bridge
set -eu

# 1. Normalize Homebrew & system PATH for macOS (Apple Silicon & Intel)
CLEAN_PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}"
if [ -d "/opt/homebrew/opt/postgresql/bin" ]; then
  CLEAN_PATH="$CLEAN_PATH:/opt/homebrew/opt/postgresql/bin"
fi
PATH="$CLEAN_PATH"
export PATH

NODE_BIN=$(command -v node 2>/dev/null || true)
if [ -z "$NODE_BIN" ]; then
  echo "[FAIL] node executable not found in PATH ($PATH)" >&2
  exit 127
fi

# 2. Canonicalize all working & data directories to absolute paths
SOCC_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
RAW_AIIT_DIR="${AIIT_DIR:-$SOCC_DIR/..}"
RAW_DATA_DIR="${SOCC_DATA_DIR:-$SOCC_DIR/data}"

mkdir -p "$RAW_DATA_DIR"
chmod 700 "$RAW_DATA_DIR" 2>/dev/null || true
DATA_DIR=$(CDPATH= cd -- "$RAW_DATA_DIR" && pwd)
LOG_DIR="$DATA_DIR/logs"
RUN_DIR="$DATA_DIR/run"
mkdir -p "$LOG_DIR" "$RUN_DIR"
chmod 700 "$RUN_DIR" 2>/dev/null || true

SOCC_PORT="${SOCC_PORT:-7070}"
AIIT_PORT="${AIIT_PORT:-3120}"
SOCC_STARTUP_TIMEOUT_MS="${SOCC_STARTUP_TIMEOUT_MS:-20000}"
AIIT_STARTUP_TIMEOUT_MS="${AIIT_STARTUP_TIMEOUT_MS:-60000}"
SOCC_TMPDIR="${SOCC_TMPDIR:-/tmp/socc-aiit-${SOCC_PORT}-${AIIT_PORT}}"

SOCC_LOG="$LOG_DIR/socc.log"
BRIDGE_LOG="$LOG_DIR/bridge.log"
SOCC_PID_FILE="$RUN_DIR/socc.pid"
SOCC_EXIT_FILE="$RUN_DIR/socc.exit"
SOCC_STOP_FILE="$RUN_DIR/socc.stopping"
BRIDGE_PID_FILE="$RUN_DIR/bridge.pid"
BRIDGE_EXIT_FILE="$RUN_DIR/bridge.exit"
BRIDGE_STOP_FILE="$RUN_DIR/bridge.stopping"

# Validate ports
if ! "$NODE_BIN" -e '
  const sp = Number(process.argv[1]), ap = Number(process.argv[2]);
  if (!Number.isInteger(sp) || sp < 1024 || sp > 65535) process.exit(1);
  if (!Number.isInteger(ap) || ap < 1024 || ap > 65535) process.exit(1);
  if (sp === ap) process.exit(1);
' "$SOCC_PORT" "$AIIT_PORT"; then
  echo "[FAIL] Invalid port configuration: SOCC_PORT=$SOCC_PORT AIIT_PORT=$AIIT_PORT (must be distinct integers in 1024..65535)" >&2
  exit 2
fi

STARTED_SOCC_PID=""
STARTED_BRIDGE_PID=""

now_ms() {
  "$NODE_BIN" -e 'process.stdout.write(String(Date.now()))'
}

sleep_ms() {
  "$NODE_BIN" -e 'setTimeout(() => {}, Number(process.argv[1]))' "$1"
}

file_size() {
  if [ -f "$1" ]; then
    wc -c < "$1" | tr -d ' '
  else
    echo "0"
  fi
}

read_trimmed() {
  if [ -f "$1" ]; then
    tr -d ' \t\r\n' < "$1" 2>/dev/null || true
  fi
}

is_pid_alive() {
  [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null
}

pid_args() {
  ps -p "$1" -o args= 2>/dev/null | sed 's/^[[:space:]]*//' || true
}

pid_comm() {
  ps -p "$1" -o comm= 2>/dev/null | sed 's/^[[:space:]]*//' || true
}

port_listener_pid() {
  lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -n 1 || true
}

cleanup_disposable_pg() {
  if [ -d "$SOCC_TMPDIR" ]; then
    PG_CTL_BIN=$(command -v pg_ctl 2>/dev/null || true)
    for pgdir in "$SOCC_TMPDIR"/aiit-day5-*/pg; do
      if [ -d "$pgdir" ]; then
        if [ -n "$PG_CTL_BIN" ]; then
          "$PG_CTL_BIN" -D "$pgdir" -m immediate -w stop >/dev/null 2>&1 || true
        fi
        rm -rf "$(dirname -- "$pgdir")" 2>/dev/null || true
      fi
    done
  fi
}

stop_specific_pid() {
  target_pid="$1"
  wait_port="${2:-}"
  max_wait_ms="${3:-10000}"
  if ! is_pid_alive "$target_pid"; then
    return 0
  fi
  kill -TERM "$target_pid" 2>/dev/null || true
  deadline=$(( $(now_ms) + max_wait_ms ))
  while [ "$(now_ms)" -lt "$deadline" ]; do
    alive=0
    if is_pid_alive "$target_pid"; then alive=1; fi
    port_busy=0
    if [ -n "$wait_port" ]; then
      lpid=$(port_listener_pid "$wait_port")
      if [ -n "$lpid" ] && [ "$lpid" = "$target_pid" ]; then port_busy=1; fi
    fi
    if [ "$alive" -eq 0 ] && [ "$port_busy" -eq 0 ]; then
      return 0
    fi
    sleep_ms 100
  done
  if is_pid_alive "$target_pid"; then
    kill -KILL "$target_pid" 2>/dev/null || true
    sleep_ms 200
  fi
}

cleanup_failed_start() {
  if [ -n "$STARTED_BRIDGE_PID" ]; then
    echo "[CLEANUP] Stopping connected AIIT/Bridge started by this invocation (PID $STARTED_BRIDGE_PID) ..." >&2
    : > "$BRIDGE_STOP_FILE"
    stop_specific_pid "$STARTED_BRIDGE_PID" "$AIIT_PORT" 12000
    cleanup_disposable_pg
    cur_bpid=$(read_trimmed "$BRIDGE_PID_FILE")
    if [ "$cur_bpid" = "$STARTED_BRIDGE_PID" ]; then
      rm -f "$BRIDGE_PID_FILE" "$BRIDGE_EXIT_FILE"
    fi
    rm -f "$BRIDGE_STOP_FILE"
    STARTED_BRIDGE_PID=""
  fi
  if [ -n "$STARTED_SOCC_PID" ]; then
    echo "[CLEANUP] Stopping SOCC started by this invocation (PID $STARTED_SOCC_PID) ..." >&2
    : > "$SOCC_STOP_FILE"
    stop_specific_pid "$STARTED_SOCC_PID" "$SOCC_PORT" 6000
    cur_spid=$(read_trimmed "$SOCC_PID_FILE")
    if [ "$cur_spid" = "$STARTED_SOCC_PID" ]; then
      rm -f "$SOCC_PID_FILE" "$SOCC_EXIT_FILE"
    fi
    rm -f "$SOCC_STOP_FILE"
    if [ -f "$DATA_DIR/writer.lock" ] && [ "$(read_trimmed "$DATA_DIR/writer.lock")" = "$STARTED_SOCC_PID" ]; then
      rm -f "$DATA_DIR/writer.lock"
    fi
    STARTED_SOCC_PID=""
  fi
}

extract_log_error() {
  log_file="$1"
  offset="${2:-0}"
  "$NODE_BIN" -e '
    const fs = require("fs");
    const [file, offStr] = process.argv.slice(1);
    if (!fs.existsSync(file)) { process.stdout.write("No log output recorded"); process.exit(0); }
    const buf = fs.readFileSync(file);
    const slice = buf.subarray(Math.min(Number(offStr) || 0, buf.length)).toString("utf8");
    const lines = slice.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("=== [") && !l.startsWith("at "));
    const errLine = lines.find(l => /error|econnrefused|eaddrinuse|locked|invalid|failed|mismatch|exception/i.test(l)) || lines[lines.length - 1] || "Process exited unexpectedly";
    process.stdout.write(errLine);
  ' "$log_file" "$offset"
}

read_exit_code() {
  exit_file="$1"
  fallback="${2:-1}"
  i=0
  while [ "$i" -lt 6 ]; do
    if [ -f "$exit_file" ]; then
      val=$(read_trimmed "$exit_file")
      case "$val" in
        ''|*[!0-9]*) ;;
        *)
          if [ "$val" -eq 0 ]; then echo "$fallback"; else echo "$val"; fi
          return 0
          ;;
      esac
    fi
    sleep_ms 50
    i=$((i + 1))
  done
  echo "$fallback"
}

fail_stage() {
  stage="$1"
  code="${2:-1}"
  err_msg="$3"
  log_path="$4"
  log_offset="${5:-0}"
  case "$code" in
    ''|*[!0-9]*) code=1 ;;
  esac
  if [ "$code" -le 0 ]; then code=1; fi
  echo "=== SOCC + AIIT Launcher Failure ===" >&2
  echo "Stage        : $stage" >&2
  echo "Exit Code    : $code" >&2
  echo "Error        : $err_msg" >&2
  echo "Log Location : $log_path" >&2
  if [ -f "$log_path" ]; then
    echo "--- Recent Log Output ($log_path) ---" >&2
    "$NODE_BIN" -e '
      const fs = require("fs");
      const [file, offStr] = process.argv.slice(1);
      const buf = fs.readFileSync(file);
      const text = buf.subarray(Math.min(Number(offStr) || 0, buf.length)).toString("utf8").trim();
      if (text) {
        const lines = text.split(/\r?\n/).slice(-15);
        console.error(lines.join("\n"));
      }
    ' "$log_path" "$log_offset" || true
  fi
  cleanup_failed_start
  exit "$code"
}

# Spawn a detached POSIX session leader that records exact child PID and exit code
spawn_daemon() {
  work_dir="$1"
  pid_file="$2"
  exit_file="$3"
  stop_file="$4"
  log_file="$5"
  label="$6"
  shift 6

  rm -f "$pid_file" "$exit_file" "$stop_file"

  "$NODE_BIN" -e '
    const { spawn } = require("child_process");
    const [cwd, pidFile, exitFile, logFile, label, ...cmdArgs] = process.argv.slice(1);
    const shScript = `
      printf "\\n=== [%s] Starting %s ===\\n" "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" "$3" >> "$2"
      shift 3
      "$@" >> "$log_target" 2>&1 < /dev/null &
      child=$!
      printf "%s\\n" "$child" > "$pid_target.tmp" && mv -f "$pid_target.tmp" "$pid_target"
      trap '\''kill -TERM "$child" 2>/dev/null || true'\'' TERM INT HUP
      wait "$child"
      rc=$?
      printf "%s\\n" "$rc" > "$exit_target.tmp" && mv -f "$exit_target.tmp" "$exit_target"
      exit "$rc"
    `;
    const child = spawn("/bin/sh", ["-c", shScript, "socc-daemon", pidFile, logFile, label, ...cmdArgs], {
      cwd,
      env: { ...process.env, pid_target: pidFile, exit_target: exitFile, log_target: logFile },
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  ' "$work_dir" "$pid_file" "$exit_file" "$log_file" "$label" "$@"

  w=0
  while [ "$w" -lt 60 ]; do
    spawned_pid=$(read_trimmed "$pid_file")
    if [ -n "$spawned_pid" ]; then
      echo "$spawned_pid"
      return 0
    fi
    sleep_ms 50
    w=$((w + 1))
  done
  return 1
}

check_socc_health_only() {
  "$NODE_BIN" -e '
    const port = process.argv[1];
    (async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`, { redirect: "error", signal: AbortSignal.timeout(2500) });
        if (!r.ok) { process.stderr.write(`HTTP ${r.status}`); process.exit(1); }
        const j = await r.json();
        if (j && j.ok === true && j.simulationOnly === true) process.exit(0);
        process.stderr.write("Unexpected /health payload");
        process.exit(1);
      } catch (e) {
        const c = e.cause;
        process.stderr.write(c ? `${e.message}: ${c.message || c.code || ""}` : (e.message || String(e)));
        process.exit(1);
      }
    })();
  ' "$SOCC_PORT"
}

check_socc_auth_and_ready() {
  "$NODE_BIN" -e '
    const fs = require("fs");
    const path = require("path");
    const [port, dataDir] = process.argv.slice(1);
    (async () => {
      try {
        const opFile = path.join(dataDir, "operator-token");
        const intFile = path.join(dataDir, "integration-token");
        const opTok = process.env.SOCC_OPERATOR_TOKEN || (fs.existsSync(opFile) ? fs.readFileSync(opFile, "utf8").trim() : "");
        const intTok = process.env.SOCC_TOKEN || (fs.existsSync(intFile) ? fs.readFileSync(intFile, "utf8").trim() : "");
        if (opTok.length < 32 || intTok.length < 32) {
          process.stderr.write("SOCC token files missing or invalid in " + dataDir);
          process.exit(1);
        }
        const base = `http://127.0.0.1:${port}`;
        const hRes = await fetch(`${base}/health`, { redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!hRes.ok) { process.stderr.write(`SOCC /health HTTP ${hRes.status}`); process.exit(1); }
        const h = await hRes.json();
        if (!h?.ok || h.simulationOnly !== true) { process.stderr.write("Invalid SOCC /health response"); process.exit(1); }

        const sRes = await fetch(`${base}/api/state`, {
          headers: { "X-SOCC-Operator-Token": opTok },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!sRes.ok) { process.stderr.write(`SOCC operator auth failed (HTTP ${sRes.status})`); process.exit(1); }
        const s = await sRes.json();
        if (!Array.isArray(s?.faults) || !s?.office) { process.stderr.write("Invalid SOCC /api/state payload"); process.exit(1); }

        const lRes = await fetch(`${base}/api/lab`, {
          headers: { "X-SOCC-Operator-Token": opTok },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!lRes.ok) { process.stderr.write(`SOCC /api/lab failed (HTTP ${lRes.status})`); process.exit(1); }
        const lab = await lRes.json();
        if (!lab?.ports?.dns || !lab?.ports?.smtp) { process.stderr.write("SOCC protocol fixtures not ready"); process.exit(1); }

        const oRes = await fetch(`${base}/api/integration/observations`, {
          headers: { Authorization: `Bearer ${intTok}` },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!oRes.ok) { process.stderr.write(`SOCC integration auth failed (HTTP ${oRes.status})`); process.exit(1); }
        const obs = await oRes.json();
        if (!Array.isArray(obs?.incidents)) { process.stderr.write("Invalid SOCC observations payload"); process.exit(1); }
        process.exit(0);
      } catch (e) {
        const c = e.cause;
        process.stderr.write(c ? `${e.message}: ${c.message || c.code || ""}` : (e.message || String(e)));
        process.exit(1);
      }
    })();
  ' "$SOCC_PORT" "$DATA_DIR"
}

check_aiit_ready() {
  "$NODE_BIN" -e '
    const port = process.argv[1];
    (async () => {
      try {
        const base = `http://127.0.0.1:${port}`;
        const liveRes = await fetch(`${base}/api/live`, { redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!liveRes.ok) { process.stderr.write(`AIIT /api/live HTTP ${liveRes.status}`); process.exit(1); }
        const live = await liveRes.json();
        if (live?.status !== "ALIVE") { process.stderr.write("AIIT /api/live not ALIVE"); process.exit(1); }

        const hRes = await fetch(`${base}/api/health`, { redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!hRes.ok) { process.stderr.write(`AIIT /api/health HTTP ${hRes.status}`); process.exit(1); }
        const h = await hRes.json();
        if (h?.components?.database?.status !== "CONNECTED") {
          process.stderr.write("AIIT database not CONNECTED");
          process.exit(1);
        }
        process.exit(0);
      } catch (e) {
        const c = e.cause;
        process.stderr.write(c ? `${e.message}: ${c.message || c.code || ""}` : (e.message || String(e)));
        process.exit(1);
      }
    })();
  ' "$AIIT_PORT"
}

check_bridge_ready_and_verified() {
  expected_pid="$1"
  min_epoch_ms="$2"
  "$NODE_BIN" -e '
    const fs = require("fs");
    const path = require("path");
    const [soccPort, aiitPort, dataDir, expectedPidStr, minEpochStr] = process.argv.slice(1);
    const expectedPid = Number(expectedPidStr);
    const minEpoch = Number(minEpochStr) || 0;
    const reportFile = path.join(dataDir, "aiit-bridge-report.json");
    (async () => {
      try {
        if (!fs.existsSync(reportFile)) {
          process.stderr.write("Waiting for aiit-bridge-report.json");
          process.exit(2);
        }
        const rep = JSON.parse(fs.readFileSync(reportFile, "utf8"));
        if (expectedPid > 0 && rep.pid && Number(rep.pid) !== expectedPid) {
          process.stderr.write(`Waiting for current bridge PID ${expectedPid} report`);
          process.exit(2);
        }
        const updatedMs = Date.parse(rep.updatedAt || "");
        if (!Number.isFinite(updatedMs) || (minEpoch > 0 && updatedMs < minEpoch - 1000)) {
          process.stderr.write("Waiting for fresh bridge report timestamp");
          process.exit(2);
        }
        if (rep.state === "halted") {
          process.stderr.write(rep.detail || "Bridge reported halted state");
          process.exit(3);
        }
        if (rep.state !== "connected" && rep.state !== "paused") {
          process.stderr.write(`Bridge state is ${rep.state}`);
          process.exit(2);
        }
        if (minEpoch === 0 && Date.now() - updatedMs > 120000) {
          process.stderr.write("Bridge report is stale");
          process.exit(2);
        }

        // Verify authenticated communication across SOCC, Bridge state, and AIIT OIDC/UI
        const opTok = process.env.SOCC_OPERATOR_TOKEN || fs.readFileSync(path.join(dataDir, "operator-token"), "utf8").trim();
        const intTok = process.env.SOCC_TOKEN || fs.readFileSync(path.join(dataDir, "integration-token"), "utf8").trim();
        const soccBase = `http://127.0.0.1:${soccPort}`;
        const aiitBase = `http://127.0.0.1:${aiitPort}`;

        const obsRes = await fetch(`${soccBase}/api/integration/observations`, {
          headers: { Authorization: `Bearer ${intTok}` },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!obsRes.ok) { process.stderr.write(`SOCC integration check HTTP ${obsRes.status}`); process.exit(3); }

        const stRes = await fetch(`${soccBase}/api/state`, {
          headers: { "X-SOCC-Operator-Token": opTok },
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!stRes.ok) { process.stderr.write(`SOCC operator state check HTTP ${stRes.status}`); process.exit(3); }
        const st = await stRes.json();
        if (!st?.bridge || st.bridge.runId !== rep.runId) {
          process.stderr.write("SOCC state has not observed current bridge runId yet");
          process.exit(2);
        }

        const authCfgRes = await fetch(`${aiitBase}/api/auth/config`, { redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!authCfgRes.ok) { process.stderr.write(`AIIT /api/auth/config HTTP ${authCfgRes.status}`); process.exit(3); }
        const authCfg = await authCfgRes.json();
        if (authCfg?.mode !== "enterprise" || authCfg?.ready !== true) {
          process.stderr.write("AIIT synthetic OIDC auth config not ready");
          process.exit(3);
        }

        const appRes = await fetch(`${aiitBase}/app`, { redirect: "error", signal: AbortSignal.timeout(3000) });
        if (!appRes.ok) { process.stderr.write(`AIIT /app HTTP ${appRes.status}`); process.exit(3); }

        process.exit(0);
      } catch (e) {
        process.stderr.write(e.message || String(e));
        process.exit(2);
      }
    })();
  ' "$SOCC_PORT" "$AIIT_PORT" "$DATA_DIR" "$expected_pid" "$min_epoch_ms"
}

render_status_and_evaluate() {
  require_healthy="${1:-0}"
  SPID_LISTEN=$(port_listener_pid "$SOCC_PORT")
  APID_LISTEN=$(port_listener_pid "$AIIT_PORT")
  TRACKED_SPID=$(read_trimmed "$SOCC_PID_FILE")
  TRACKED_BPID=$(read_trimmed "$BRIDGE_PID_FILE")
  LAST_SEXIT=$(read_trimmed "$SOCC_EXIT_FILE")
  LAST_BEXIT=$(read_trimmed "$BRIDGE_EXIT_FILE")

  "$NODE_BIN" -e '
    const fs = require("fs");
    const path = require("path");
    const { execFileSync } = require("child_process");
    const [
      requireHealthyStr, soccPort, aiitPort, dataDir, logDir,
      spidListen, apidListen, trackedSpid, trackedBpid, lastSexit, lastBexit
    ] = process.argv.slice(1);

    function pidAlive(p) {
      if (!p) return false;
      try { process.kill(Number(p), 0); return true; } catch { return false; }
    }
    function pidArgs(p) {
      if (!p) return "";
      try { return execFileSync("ps", ["-p", String(p), "-o", "args="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
    }

    (async () => {
      let soccOk = false;
      let soccHealthStr = JSON.stringify({ ok: false });
      let soccPidDisplay = "stopped";

      if (spidListen) {
        try {
          const r = await fetch(`http://127.0.0.1:${soccPort}/health`, { redirect: "error", signal: AbortSignal.timeout(2500) });
          const text = await r.text();
          const parsed = JSON.parse(text);
          if (r.ok && parsed && parsed.ok === true && parsed.simulationOnly === true) {
            soccOk = true;
            soccHealthStr = JSON.stringify(parsed);
            soccPidDisplay = spidListen;
          } else {
            soccHealthStr = JSON.stringify({ ok: false, error: `Unexpected response on port ${soccPort} (HTTP ${r.status})` });
            soccPidDisplay = `conflict (PID ${spidListen})`;
          }
        } catch (e) {
          soccHealthStr = JSON.stringify({ ok: false, error: e.message });
          soccPidDisplay = `conflict/unhealthy (PID ${spidListen})`;
        }
      } else if (trackedSpid && !pidAlive(trackedSpid)) {
        const code = lastSexit || "unknown";
        soccPidDisplay = `crashed (last PID ${trackedSpid}, exit ${code})`;
        soccHealthStr = JSON.stringify({ ok: false, crashed: true, exitCode: Number.isFinite(Number(code)) ? Number(code) : code, log: path.join(logDir, "socc.log") });
      }

      let aiitOk = false;
      let aiitHealthStr = JSON.stringify({ status: "DOWN" });
      let aiitPidDisplay = "stopped";
      const bridgeAlive = pidAlive(trackedBpid) && pidArgs(trackedBpid).includes("run.mjs");

      if (apidListen) {
        try {
          const r = await fetch(`http://127.0.0.1:${aiitPort}/api/live`, { redirect: "error", signal: AbortSignal.timeout(2500) });
          const text = await r.text();
          const parsed = JSON.parse(text);
          const hRes = await fetch(`http://127.0.0.1:${aiitPort}/api/health`, { redirect: "error", signal: AbortSignal.timeout(2500) });
          const hParsed = await hRes.json().catch(() => ({}));
          if (r.ok && parsed?.status === "ALIVE" && hRes.ok && hParsed?.components?.database?.status === "CONNECTED") {
            aiitOk = true;
            aiitHealthStr = JSON.stringify(parsed);
            aiitPidDisplay = apidListen;
          } else {
            aiitHealthStr = JSON.stringify({ status: "STARTING_OR_DEGRADED", httpStatus: r.status });
            aiitPidDisplay = `${apidListen} (not-ready)`;
          }
        } catch {
          aiitHealthStr = JSON.stringify({ status: "CONFLICT_OR_UNHEALTHY", listenerPid: Number(apidListen) });
          aiitPidDisplay = `conflict (PID ${apidListen})`;
        }
      } else if (trackedBpid && !pidAlive(trackedBpid)) {
        const code = lastBexit || "unknown";
        aiitPidDisplay = `crashed (last PID ${trackedBpid}, exit ${code})`;
        aiitHealthStr = JSON.stringify({ status: "CRASHED", exitCode: Number.isFinite(Number(code)) ? Number(code) : code, log: path.join(logDir, "bridge.log") });
      }

      let bridgeOk = false;
      let bridgeStateStr = "not-started";
      let startupModeStr = "not-running";
      const reportFile = path.join(dataDir, "aiit-bridge-report.json");
      const activeBridgePid = bridgeAlive ? Number(trackedBpid) : (aiitOk && apidListen && pidArgs(apidListen).includes("run.mjs") ? Number(apidListen) : 0);

      if (fs.existsSync(reportFile)) {
        try {
          const r = JSON.parse(fs.readFileSync(reportFile, "utf8"));
          const recCount = Array.isArray(r.records) ? r.records.length : 0;
          const ageMs = Date.now() - Date.parse(r.updatedAt || "");
          startupModeStr = `${r.startupMode || "seeded"} (autonomousRepair=${r.autonomousRepair === false ? "disabled" : "enabled"})`;
          if (activeBridgePid > 0) {
            const pidMatches = !r.pid || Number(r.pid) === activeBridgePid;
            const fresh = Number.isFinite(ageMs) && ageMs <= 120000;
            if (pidMatches && fresh && (r.state === "connected" || r.state === "paused")) {
              bridgeOk = soccOk && aiitOk;
              bridgeStateStr = `${r.state} (pid=${activeBridgePid}, mode=${r.startupMode || "seeded"}, records=${recCount}, updated=${r.updatedAt})`;
            } else {
              bridgeStateStr = `${r.state || "degraded"} (pid=${activeBridgePid}, stale=${!fresh}, updated=${r.updatedAt || "unknown"})`;
            }
          } else if (trackedBpid && !pidAlive(trackedBpid)) {
            const code = lastBexit || "1";
            bridgeStateStr = `crashed (exit=${code}, lastState=${r.state || "unknown"}, updated=${r.updatedAt || "unknown"}, log=${path.join(logDir, "bridge.log")})`;
          } else {
            bridgeStateStr = `stopped (lastState=${r.state || "stopped"}, records=${recCount}, updated=${r.updatedAt || "unknown"})`;
          }
        } catch {
          bridgeStateStr = "unavailable";
        }
      } else if (trackedBpid && !pidAlive(trackedBpid)) {
        bridgeStateStr = `crashed (exit=${lastBexit || "1"}, log=${path.join(logDir, "bridge.log")})`;
      }

      const overall = soccOk && aiitOk && bridgeOk ? "HEALTHY" : "UNHEALTHY";
      console.log("=== SOCC + AIIT Integrated Environment Status ===");
      console.log(`Overall Health : ${overall}`);
      console.log(`Startup Mode   : ${startupModeStr}`);
      console.log(`SOCC URL       : http://127.0.0.1:${soccPort} (PID: ${soccPidDisplay})`);
      console.log(`SOCC Health    : ${soccHealthStr}`);
      console.log(`AIIT Portal    : http://127.0.0.1:${aiitPort}/app (PID: ${aiitPidDisplay})`);
      console.log(`AIIT Health    : ${aiitHealthStr}`);
      console.log(`Bridge Status  : ${bridgeStateStr}`);
      const opTokenPath = path.join(dataDir, "operator-token");
      if (fs.existsSync(opTokenPath)) {
        console.log(`Operator Token : ${opTokenPath} (use '\''cat "${opTokenPath}"'\'' to view)`);
      }

      if (requireHealthyStr === "1" && overall !== "HEALTHY") {
        process.exit(1);
      }
    })();
  ' "$require_healthy" "$SOCC_PORT" "$AIIT_PORT" "$DATA_DIR" "$LOG_DIR" \
    "$SPID_LISTEN" "$APID_LISTEN" "$TRACKED_SPID" "$TRACKED_BPID" "$LAST_SEXIT" "$LAST_BEXIT"
}

cmd="${1:-help}"

case "$cmd" in
  start)
    if [ ! -d "$RAW_AIIT_DIR" ]; then
      fail_stage "preflight" 2 "AIIT directory not found: $RAW_AIIT_DIR" "$BRIDGE_LOG" 0
    fi
    AIIT_DIR=$(CDPATH= cd -- "$RAW_AIIT_DIR" && pwd)

    PG_BIN=$(command -v postgres 2>/dev/null || true)
    INITDB_BIN=$(command -v initdb 2>/dev/null || true)
    if [ -z "$PG_BIN" ] || [ -z "$INITDB_BIN" ]; then
      fail_stage "preflight" 127 "PostgreSQL binaries (postgres, initdb) not found in PATH ($PATH)" "$BRIDGE_LOG" 0
    fi

    trap 'echo ""; fail_stage "interrupted" 130 "Startup interrupted by signal" "$BRIDGE_LOG" 0' INT TERM

    # ------------------------------------------------------------------
    # Stage 1: Start SOCC (or verify existing SOCC / detect port conflict)
    # ------------------------------------------------------------------
    SOCC_LOG_OFFSET=$(file_size "$SOCC_LOG")
    EXISTING_SPID=$(port_listener_pid "$SOCC_PORT")
    if [ -n "$EXISTING_SPID" ]; then
      if [ "${SOCC_EXTERNAL:-0}" = "1" ]; then
        echo "Externally managed listener detected on http://127.0.0.1:$SOCC_PORT (PID $EXISTING_SPID); verifying SOCC health & auth ..."
      elif check_socc_auth_and_ready 2>/dev/null; then
        echo "SOCC is already running and authenticated on http://127.0.0.1:$SOCC_PORT (PID $EXISTING_SPID)."
        printf '%s\n' "$EXISTING_SPID" > "$SOCC_PID_FILE"
        rm -f "$SOCC_EXIT_FILE" "$SOCC_STOP_FILE"
      else
        CONFLICT_CMD=$(pid_comm "$EXISTING_SPID")
        fail_stage "socc-port-check" 1 "Port conflict on 127.0.0.1:$SOCC_PORT: already bound by PID $EXISTING_SPID (${CONFLICT_CMD:-unknown}), which is not an authenticated SOCC instance for $DATA_DIR" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
      fi
    else
      if [ "${SOCC_EXTERNAL:-0}" = "1" ]; then
        echo "Waiting for externally managed SOCC on http://127.0.0.1:$SOCC_PORT ..."
      else
        echo "Starting SOCC on http://127.0.0.1:$SOCC_PORT ..."
        STARTED_SOCC_PID=$(
          PORT="$SOCC_PORT" SOCC_DATA_DIR="$DATA_DIR" SOCC_DAEMON=1 \
            spawn_daemon "$SOCC_DIR" "$SOCC_PID_FILE" "$SOCC_EXIT_FILE" "$SOCC_STOP_FILE" "$SOCC_LOG" "SOCC" \
            "$NODE_BIN" "$SOCC_DIR/server.mjs"
        ) || fail_stage "socc-spawn" 1 "Failed to spawn SOCC background process" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
      fi
    fi

    # ------------------------------------------------------------------
    # Stage 2: Poll SOCC actual /health endpoint with bounded backoff
    # ------------------------------------------------------------------
    SOCC_DEADLINE=$(( $(now_ms) + SOCC_STARTUP_TIMEOUT_MS ))
    BACKOFF_MS=100
    LAST_SOCC_ERR="waiting for listener"
    SOCC_HEALTHY=0
    while [ "$(now_ms)" -lt "$SOCC_DEADLINE" ]; do
      if [ -n "$STARTED_SOCC_PID" ] && ! is_pid_alive "$STARTED_SOCC_PID"; then
        RC=$(read_exit_code "$SOCC_EXIT_FILE" 1)
        ERR=$(extract_log_error "$SOCC_LOG" "$SOCC_LOG_OFFSET")
        STARTED_SOCC_PID=""
        rm -f "$SOCC_PID_FILE"
        fail_stage "socc-startup" "$RC" "$ERR" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
      fi
      CUR_LISTEN=$(port_listener_pid "$SOCC_PORT")
      if [ -n "$STARTED_SOCC_PID" ] && [ -n "$CUR_LISTEN" ] && [ "$CUR_LISTEN" != "$STARTED_SOCC_PID" ]; then
        CONFLICT_CMD=$(pid_comm "$CUR_LISTEN")
        fail_stage "socc-port-check" 1 "Port conflict on 127.0.0.1:$SOCC_PORT: bound by foreign PID $CUR_LISTEN (${CONFLICT_CMD:-unknown})" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
      fi
      if LAST_SOCC_ERR=$(check_socc_health_only 2>&1); then
        SOCC_HEALTHY=1
        break
      fi
      sleep_ms "$BACKOFF_MS"
      BACKOFF_MS=$(( BACKOFF_MS * 2 ))
      if [ "$BACKOFF_MS" -gt 1000 ]; then BACKOFF_MS=1000; fi
    done

    if [ "$SOCC_HEALTHY" -ne 1 ]; then
      if [ -n "$STARTED_SOCC_PID" ] && ! is_pid_alive "$STARTED_SOCC_PID"; then
        RC=$(read_exit_code "$SOCC_EXIT_FILE" 1)
        ERR=$(extract_log_error "$SOCC_LOG" "$SOCC_LOG_OFFSET")
        STARTED_SOCC_PID=""
        rm -f "$SOCC_PID_FILE"
        fail_stage "socc-startup" "$RC" "$ERR" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
      fi
      fail_stage "socc-health" 1 "Timed out after ${SOCC_STARTUP_TIMEOUT_MS}ms waiting for SOCC /health ($LAST_SOCC_ERR)" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
    fi

    # ------------------------------------------------------------------
    # Stage 3: Confirm SOCC authentication and fixture readiness
    # ------------------------------------------------------------------
    if ! SOCC_AUTH_ERR=$(check_socc_auth_and_ready 2>&1); then
      fail_stage "socc-auth" 1 "$SOCC_AUTH_ERR" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
    fi
    ACTIVE_SPID=$(port_listener_pid "$SOCC_PORT")
    if [ -n "$ACTIVE_SPID" ]; then
      printf '%s\n' "$ACTIVE_SPID" > "$SOCC_PID_FILE"
    fi
    echo "SOCC health and authentication verified (PID ${ACTIVE_SPID:-unknown})."

    # ------------------------------------------------------------------
    # Stage 4: Start connected AIIT synthetic office & integration bridge
    # ------------------------------------------------------------------
    BRIDGE_LOG_OFFSET=$(file_size "$BRIDGE_LOG")
    EXISTING_APID=$(port_listener_pid "$AIIT_PORT")
    BRIDGE_START_MS=0
    if [ -n "$EXISTING_APID" ]; then
      EXISTING_ARGS=$(pid_args "$EXISTING_APID")
      case "$EXISTING_ARGS" in
        *bridge/run.mjs*)
          if check_aiit_ready >/dev/null 2>&1 && check_bridge_ready_and_verified "$EXISTING_APID" 0 >/dev/null 2>&1; then
            echo "Connected AIIT synthetic office and SOCC bridge are already running and healthy (PID $EXISTING_APID)."
            printf '%s\n' "$EXISTING_APID" > "$BRIDGE_PID_FILE"
            rm -f "$BRIDGE_EXIT_FILE" "$BRIDGE_STOP_FILE"
          else
            fail_stage "aiit-port-check" 1 "Existing AIIT/Bridge listener on 127.0.0.1:$AIIT_PORT (PID $EXISTING_APID) is unhealthy or belongs to another data directory; run stop first" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
          fi
          ;;
        *)
          CONFLICT_CMD=$(pid_comm "$EXISTING_APID")
          fail_stage "aiit-port-check" 1 "Port conflict on 127.0.0.1:$AIIT_PORT: already bound by PID $EXISTING_APID (${CONFLICT_CMD:-unknown})" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
          ;;
      esac
    else
      echo "Starting connected AIIT synthetic office (http://127.0.0.1:$AIIT_PORT/app, mode=${SOCC_CLEAN_MANUAL_MODE:-0}) and SOCC bridge ..."
      BRIDGE_START_MS=$(now_ms)
      STARTED_BRIDGE_PID=$(
        SOCC_PORT="$SOCC_PORT" \
        AIIT_PORT="$AIIT_PORT" \
        SOCC_DATA_DIR="$DATA_DIR" \
        SOCC_TMPDIR="$SOCC_TMPDIR" \
        SOCC_AUTONOMOUS_REPAIR="${SOCC_AUTONOMOUS_REPAIR:-1}" \
        SOCC_CLEAN_MANUAL_MODE="${SOCC_CLEAN_MANUAL_MODE:-0}" \
        SOCC_CONNECT_TIMEOUT_MS="${SOCC_CONNECT_TIMEOUT_MS:-15000}" \
          spawn_daemon "$SOCC_DIR" "$BRIDGE_PID_FILE" "$BRIDGE_EXIT_FILE" "$BRIDGE_STOP_FILE" "$BRIDGE_LOG" "AIIT+Bridge" \
          /bin/sh "$SOCC_DIR/bridge/start-connected.sh" "$AIIT_DIR"
      ) || fail_stage "aiit-spawn" 1 "Failed to spawn connected AIIT + Bridge process" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"

      # ----------------------------------------------------------------
      # Stage 5: Wait for AIIT readiness (/api/live + /api/health)
      # ----------------------------------------------------------------
      AIIT_DEADLINE=$(( $(now_ms) + AIIT_STARTUP_TIMEOUT_MS ))
      BACKOFF_MS=250
      LAST_AIIT_ERR="initializing disposable PostgreSQL and synthetic office"
      AIIT_READY=0
      while [ "$(now_ms)" -lt "$AIIT_DEADLINE" ]; do
        if [ -n "$ACTIVE_SPID" ] && ! is_pid_alive "$ACTIVE_SPID"; then
          SRC=$(read_exit_code "$SOCC_EXIT_FILE" 1)
          SERR=$(extract_log_error "$SOCC_LOG" "$SOCC_LOG_OFFSET")
          STARTED_SOCC_PID=""
          fail_stage "socc-crash-during-startup" "$SRC" "SOCC exited unexpectedly during AIIT startup: $SERR" "$SOCC_LOG" "$SOCC_LOG_OFFSET"
        fi
        if ! is_pid_alive "$STARTED_BRIDGE_PID"; then
          BRC=$(read_exit_code "$BRIDGE_EXIT_FILE" 1)
          BERR=$(extract_log_error "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET")
          STARTED_BRIDGE_PID=""
          cleanup_disposable_pg
          rm -f "$BRIDGE_PID_FILE"
          fail_stage "aiit-startup" "$BRC" "$BERR" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
        fi
        if LAST_AIIT_ERR=$(check_aiit_ready 2>&1); then
          AIIT_READY=1
          break
        fi
        sleep_ms "$BACKOFF_MS"
        BACKOFF_MS=$(( BACKOFF_MS * 2 ))
        if [ "$BACKOFF_MS" -gt 1000 ]; then BACKOFF_MS=1000; fi
      done

      if [ "$AIIT_READY" -ne 1 ]; then
        if ! is_pid_alive "$STARTED_BRIDGE_PID"; then
          BRC=$(read_exit_code "$BRIDGE_EXIT_FILE" 1)
          BERR=$(extract_log_error "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET")
          STARTED_BRIDGE_PID=""
          cleanup_disposable_pg
          rm -f "$BRIDGE_PID_FILE"
          fail_stage "aiit-startup" "$BRC" "$BERR" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
        fi
        fail_stage "aiit-readiness" 1 "Timed out after ${AIIT_STARTUP_TIMEOUT_MS}ms waiting for AIIT readiness ($LAST_AIIT_ERR)" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
      fi
      echo "AIIT synthetic office ready on http://127.0.0.1:$AIIT_PORT/app (PID $STARTED_BRIDGE_PID)."

      # ----------------------------------------------------------------
      # Stage 6 & 7: Wait for Bridge initialization & verify authenticated communication
      # ----------------------------------------------------------------
      BRIDGE_VERIFIED=0
      LAST_BRIDGE_ERR="waiting for initial bridge sync"
      while [ "$(now_ms)" -lt "$AIIT_DEADLINE" ]; do
        if ! is_pid_alive "$STARTED_BRIDGE_PID"; then
          BRC=$(read_exit_code "$BRIDGE_EXIT_FILE" 1)
          BERR=$(extract_log_error "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET")
          STARTED_BRIDGE_PID=""
          cleanup_disposable_pg
          rm -f "$BRIDGE_PID_FILE"
          fail_stage "bridge-init" "$BRC" "$BERR" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
        fi
        set +e
        LAST_BRIDGE_ERR=$(check_bridge_ready_and_verified "$STARTED_BRIDGE_PID" "$BRIDGE_START_MS" 2>&1)
        CHK_RC=$?
        set -e
        if [ "$CHK_RC" -eq 0 ]; then
          BRIDGE_VERIFIED=1
          break
        elif [ "$CHK_RC" -eq 3 ]; then
          fail_stage "bridge-verify" 1 "$LAST_BRIDGE_ERR" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
        fi
        sleep_ms 250
      done

      if [ "$BRIDGE_VERIFIED" -ne 1 ]; then
        fail_stage "bridge-verify" 1 "Timed out waiting for authenticated SOCC <-> AIIT bridge verification ($LAST_BRIDGE_ERR)" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
      fi
    fi

    # Final verification gate (covers both fresh start and idempotent repeated start)
    FINAL_BPID=$(port_listener_pid "$AIIT_PORT")
    if ! FINAL_ERR=$(check_bridge_ready_and_verified "${FINAL_BPID:-0}" "$BRIDGE_START_MS" 2>&1); then
      fail_stage "final-verify" 1 "$FINAL_ERR" "$BRIDGE_LOG" "$BRIDGE_LOG_OFFSET"
    fi

    trap - INT TERM
    echo "Authenticated communication verified across SOCC, AIIT, and Integration Bridge."
    render_status_and_evaluate 1
    ;;

  stop)
    # 1. Stop AIIT + Integration Bridge safely (only if owned by bridge/run.mjs)
    TARGET_BPID=""
    TRACKED_BPID=$(read_trimmed "$BRIDGE_PID_FILE")
    if is_pid_alive "$TRACKED_BPID"; then
      case "$(pid_args "$TRACKED_BPID")" in
        *bridge/run.mjs*|*start-connected.sh*) TARGET_BPID="$TRACKED_BPID" ;;
      esac
    fi
    if [ -z "$TARGET_BPID" ]; then
      LISTEN_APID=$(port_listener_pid "$AIIT_PORT")
      if [ -n "$LISTEN_APID" ]; then
        case "$(pid_args "$LISTEN_APID")" in
          *bridge/run.mjs*) TARGET_BPID="$LISTEN_APID" ;;
          *) echo "Warning: Port $AIIT_PORT is bound by non-AIIT PID $LISTEN_APID ($(pid_comm "$LISTEN_APID")); not killing foreign process." >&2 ;;
        esac
      fi
    fi

    if [ -n "$TARGET_BPID" ]; then
      echo "Stopping AIIT & Integration Bridge (PID $TARGET_BPID) ..."
      : > "$BRIDGE_STOP_FILE"
      stop_specific_pid "$TARGET_BPID" "$AIIT_PORT" 15000
    else
      echo "AIIT & Bridge not running on port $AIIT_PORT."
    fi
    cleanup_disposable_pg
    rm -f "$BRIDGE_PID_FILE" "$BRIDGE_EXIT_FILE" "$BRIDGE_STOP_FILE"

    if [ -f "$DATA_DIR/aiit-bridge-report.json" ]; then
      "$NODE_BIN" -e '
        const fs = require("fs");
        const f = process.argv[1];
        try {
          const r = JSON.parse(fs.readFileSync(f, "utf8"));
          if (r.state === "connected" || r.state === "starting") {
            r.state = "stopped";
            r.updatedAt = new Date().toISOString();
            const tmp = f + ".tmp";
            fs.writeFileSync(tmp, JSON.stringify(r, null, 2), { mode: 0o600 });
            fs.renameSync(tmp, f);
          }
        } catch {}
      ' "$DATA_DIR/aiit-bridge-report.json"
    fi

    # 2. Stop SOCC safely (only if owned by server.mjs)
    TARGET_SPID=""
    TRACKED_SPID=$(read_trimmed "$SOCC_PID_FILE")
    if is_pid_alive "$TRACKED_SPID"; then
      case "$(pid_args "$TRACKED_SPID")" in
        *server.mjs*) TARGET_SPID="$TRACKED_SPID" ;;
      esac
    fi
    if [ -z "$TARGET_SPID" ]; then
      LISTEN_SPID=$(port_listener_pid "$SOCC_PORT")
      if [ -n "$LISTEN_SPID" ]; then
        case "$(pid_args "$LISTEN_SPID")" in
          *server.mjs*) TARGET_SPID="$LISTEN_SPID" ;;
          *) echo "Warning: Port $SOCC_PORT is bound by non-SOCC PID $LISTEN_SPID ($(pid_comm "$LISTEN_SPID")); not killing foreign process." >&2 ;;
        esac
      fi
    fi

    if [ -n "$TARGET_SPID" ]; then
      echo "Stopping SOCC (PID $TARGET_SPID) ..."
      : > "$SOCC_STOP_FILE"
      stop_specific_pid "$TARGET_SPID" "$SOCC_PORT" 8000
      if [ -f "$DATA_DIR/writer.lock" ] && [ "$(read_trimmed "$DATA_DIR/writer.lock")" = "$TARGET_SPID" ]; then
        rm -f "$DATA_DIR/writer.lock"
      fi
    else
      echo "SOCC not running on port $SOCC_PORT."
    fi
    rm -f "$SOCC_PID_FILE" "$SOCC_EXIT_FILE" "$SOCC_STOP_FILE"
    ;;

  start-clean)
    SOCC_CLEAN_MANUAL_MODE=1 SOCC_AUTONOMOUS_REPAIR="${SOCC_AUTONOMOUS_REPAIR:-1}" "$0" start
    ;;

  restart)
    "$0" stop
    "$0" start
    ;;

  restart-clean)
    "$0" stop
    SOCC_CLEAN_MANUAL_MODE=1 SOCC_AUTONOMOUS_REPAIR="${SOCC_AUTONOMOUS_REPAIR:-1}" "$0" start
    ;;

  prepare-manual)
    # 1. Ensure SOCC is up, pause automation + bridge
    EXISTING_SPID=$(port_listener_pid "$SOCC_PORT")
    if [ -z "$EXISTING_SPID" ]; then
      echo "Starting SOCC on http://127.0.0.1:$SOCC_PORT for clean workspace preparation ..."
      PORT="$SOCC_PORT" SOCC_DATA_DIR="$DATA_DIR" SOCC_DAEMON=1 \
        spawn_daemon "$SOCC_DIR" "$SOCC_PID_FILE" "$SOCC_EXIT_FILE" "$SOCC_STOP_FILE" "$SOCC_LOG" "SOCC" \
        "$NODE_BIN" "$SOCC_DIR/server.mjs" >/dev/null
      i=0
      while [ "$i" -lt 40 ]; do
        if check_socc_auth_and_ready >/dev/null 2>&1; then break; fi
        sleep_ms 250
        i=$((i + 1))
      done
    fi
    check_socc_auth_and_ready

    echo "Pausing SOCC automated problem generation and integration bridge ..."
    "$NODE_BIN" -e '
      const fs = require("fs");
      const path = require("path");
      const [port, dataDir] = process.argv.slice(1);
      const opTok = process.env.SOCC_OPERATOR_TOKEN || fs.readFileSync(path.join(dataDir, "operator-token"), "utf8").trim();
      const base = `http://127.0.0.1:${port}`;
      const post = (p, b) => fetch(base + p, {
        method: "POST",
        headers: { Origin: base, "X-SOCC-Operator": "1", "X-SOCC-Operator-Token": opTok, "Content-Type": "application/json" },
        body: JSON.stringify(b),
      }).then(async r => { if (!r.ok) throw Error(`${p} HTTP ${r.status}`); return r.json(); });
      (async () => {
        await post("/api/automation", { operation: "stop" });
        await post("/api/emergency", { paused: true });
      })();
    ' "$SOCC_PORT" "$DATA_DIR"

    # Wait briefly if a live bridge is running so it observes paused state cleanly
    LIVE_BPID=$(port_listener_pid "$AIIT_PORT")
    if [ -n "$LIVE_BPID" ]; then
      w=0
      while [ "$w" -lt 15 ]; do
        if "$NODE_BIN" -e '
          const fs = require("fs");
          try {
            const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
            process.exit(r.state === "paused" ? 0 : 1);
          } catch { process.exit(1); }
        ' "$DATA_DIR/aiit-bridge-report.json" 2>/dev/null; then
          break
        fi
        sleep_ms 300
        w=$((w + 1))
      done
    fi

    # 2. Back up & transactionally clean any live AIIT PostgreSQL cluster before stopping it
    echo "Backing up synthetic state and transactionally clearing any active AIIT tickets/queues/approvals/jobs ..."
    "$NODE_BIN" --input-type=module -e '
      import fs from "node:fs";
      import path from "node:path";
      import { execFileSync } from "node:child_process";
      import { cleanLiveAiitDatabase } from "./bridge/clean-aiit.mjs";

      const [dataDir, soccTmpDir] = process.argv.slice(1);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupDir = path.join(dataDir, "backups", `manual-prep-${stamp}`);
      const archiveDir = path.join(dataDir, "archives");
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      fs.mkdirSync(archiveDir, { recursive: true, mode: 0o700 });

      for (const f of ["state.json", "aiit-bridge-report.json"]) {
        const src = path.join(dataDir, f);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(backupDir, f));
          fs.chmodSync(path.join(backupDir, f), 0o600);
        }
      }

      if (fs.existsSync(soccTmpDir)) {
        for (const d of fs.readdirSync(soccTmpDir).filter(x => x.startsWith("aiit-day5-"))) {
          const clusterDir = path.join(soccTmpDir, d);
          const logFile = path.join(clusterDir, "postgres.log");
          if (!fs.existsSync(logFile)) continue;
          const pgPort = /listening on IPv4 address "127\.0\.0\.1", port (\d+)/.exec(fs.readFileSync(logFile, "utf8"))?.[1];
          if (!pgPort) continue;
          const dumpPath = path.join(backupDir, `${d}.dump`);
          execFileSync("pg_dump", ["-h", clusterDir, "-p", pgPort, "-U", "aiit_test", "--format=custom", "--no-owner", "--file", dumpPath, "aiit_test"]);
          fs.chmodSync(dumpPath, 0o600);
          const cleanRes = cleanLiveAiitDatabase({ clusterDir, pgPort, archiveDir });
          console.log("Live AIIT DB transactionally cleaned:", JSON.stringify({ clearedTickets: cleanRes.clearedBefore.Ticket, clearedApprovals: cleanRes.clearedBefore.Approval, triggersVerified: cleanRes.triggersVerified }));
        }
      }
      console.log("Backup saved at:", backupDir);
    ' "$DATA_DIR" "$SOCC_TMPDIR"

    # 3. Stop only any running AIIT+Bridge instance and clear obsolete bridge correlation report
    TARGET_BPID=""
    TRACKED_BPID=$(read_trimmed "$BRIDGE_PID_FILE")
    if is_pid_alive "$TRACKED_BPID"; then
      case "$(pid_args "$TRACKED_BPID")" in
        *bridge/run.mjs*|*start-connected.sh*) TARGET_BPID="$TRACKED_BPID" ;;
      esac
    fi
    if [ -z "$TARGET_BPID" ]; then
      LISTEN_APID=$(port_listener_pid "$AIIT_PORT")
      if [ -n "$LISTEN_APID" ]; then
        case "$(pid_args "$LISTEN_APID")" in
          *bridge/run.mjs*) TARGET_BPID="$LISTEN_APID" ;;
        esac
      fi
    fi
    if [ -n "$TARGET_BPID" ]; then
      echo "Stopping previous AIIT & Bridge instance (PID $TARGET_BPID) ..."
      : > "$BRIDGE_STOP_FILE"
      stop_specific_pid "$TARGET_BPID" "$AIIT_PORT" 15000
    fi
    cleanup_disposable_pg
    rm -f "$BRIDGE_PID_FILE" "$BRIDGE_EXIT_FILE" "$BRIDGE_STOP_FILE" "$DATA_DIR/aiit-bridge-report.json"

    # 4. Restore active SOCC faults, archive history/runs/events, clear evaluation counters, and resume SOCC
    echo "Restoring active SOCC faults, archiving SOCC history, and resetting evaluation counters ..."
    "$NODE_BIN" -e '
      const fs = require("fs");
      const path = require("path");
      const [port, dataDir] = process.argv.slice(1);
      const opTok = process.env.SOCC_OPERATOR_TOKEN || fs.readFileSync(path.join(dataDir, "operator-token"), "utf8").trim();
      const base = `http://127.0.0.1:${port}`;
      const post = (p, b) => fetch(base + p, {
        method: "POST",
        headers: { Origin: base, "X-SOCC-Operator": "1", "X-SOCC-Operator-Token": opTok, "Content-Type": "application/json" },
        body: JSON.stringify(b),
      }).then(async r => { const j = await r.json(); if (!r.ok) throw Error(`${p} HTTP ${r.status}: ${j.error || ""}`); return j; });
      (async () => {
        await post("/api/reset", { confirm: "RESET" });
        const arch = await post("/api/archive", { confirm: "ARCHIVE", cleanWorkspace: true });
        await post("/api/emergency", { paused: false, silent: true });
        console.log("SOCC workspace archived to:", path.join(dataDir, "archives", arch.archiveId + ".json"));
      })();
    ' "$SOCC_PORT" "$DATA_DIR"

    # 5. Start clean manual-testing AIIT + Bridge (0 seeded tickets, autonomous repair enabled)
    SOCC_CLEAN_MANUAL_MODE=1 SOCC_AUTONOMOUS_REPAIR="${SOCC_AUTONOMOUS_REPAIR:-1}" "$0" start
    ;;

  status)
    render_status_and_evaluate 0
    ;;

  health)
    render_status_and_evaluate 1
    ;;

  open-socc)
    open "http://127.0.0.1:$SOCC_PORT"
    ;;

  open-aiit)
    open "http://127.0.0.1:$AIIT_PORT/app"
    ;;

  logs)
    echo "=== SOCC Log ($SOCC_LOG) ==="
    tail -n 30 "$SOCC_LOG" 2>/dev/null || echo "No SOCC log yet."
    echo "=== Bridge Log ($BRIDGE_LOG) ==="
    tail -n 30 "$BRIDGE_LOG" 2>/dev/null || echo "No bridge log yet."
    echo "=== Bridge Report ($DATA_DIR/aiit-bridge-report.json) ==="
    head -n 40 "$DATA_DIR/aiit-bridge-report.json" 2>/dev/null || echo "No bridge report yet."
    ;;

  reset)
    if [ ! -f "$DATA_DIR/operator-token" ]; then
      echo "Operator token file not found at $DATA_DIR/operator-token" >&2
      exit 1
    fi
    OP_TOK=$(cat "$DATA_DIR/operator-token")
    curl -fsS -X POST "http://127.0.0.1:$SOCC_PORT/api/reset" \
      -H "Origin: http://127.0.0.1:$SOCC_PORT" \
      -H "X-SOCC-Operator: 1" \
      -H "X-SOCC-Operator-Token: $OP_TOK" \
      -H "Content-Type: application/json" \
      -d '{"confirm":"RESET"}'
    echo ""
    ;;

  *)
    echo "Usage: sh bridge/socc-aiit-ctl.sh {start|start-clean|prepare-manual|stop|restart|restart-clean|status|health|open-socc|open-aiit|logs|reset}"
    exit 2
    ;;
esac
