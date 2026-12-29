#!/bin/sh
# Control the retained manual office only. The existing preview owns guest and database shutdown.
set -eu
umask 077
lab=/private/tmp/aiit-manual.JChveU
socc=/private/tmp/socc3-unified-candidate/socc
test -d "$lab" && test -f "$lab/office/aiit-pg.json" || {
  echo 'Retained office manifest missing. Restore the reviewed office before starting.' >&2
  exit 1
}

listener() { lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null || true; }
owns_listener() {
  [ -f "$2" ] && [ "$(listener "$1")" = "$(cat "$2")" ]
}
preview_owned() {
  owns_listener 17752 "$lab/preview.pid" &&
    ps -p "$(cat "$lab/preview.pid")" -o args= | grep -Fq "$socc/live-lab/connected-preview.mjs"
}
runner_owned() {
  owns_listener 17750 "$lab/runner/runner.pid" &&
    ps -p "$(cat "$lab/runner/runner.pid")" -o args= | grep -Fq "$socc/live-lab/runner.mjs $lab/runner 17750"
}
status() {
  runner_owned && preview_owned || {
    echo 'Official office processes not ready or port ownership could not be verified.' >&2
    return 1
  }
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:17751/health
  printf '\n'
  curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:17752/api/ready
  printf '\n'
}
start() {
  if preview_owned; then status; return; fi
  if [ -n "$(listener 17751)" ] || [ -n "$(listener 17752)" ] ||
     { [ -n "$(listener 17750)" ] && ! runner_owned; }; then
    echo 'Official port conflict. Existing listeners have been left running.' >&2
    return 1
  fi
  echo "Starting the retained office in this terminal. Logs: $lab/official-preview.log"
  exec sh "$lab/run-preview.sh" >>"$lab/official-preview.log" 2>&1
}
stop() {
  [ "${2:-}" = --owner-approved ] || {
    echo 'Stop or restart requires owner approval of the consolidation plan.' >&2
    return 2
  }
  if { [ -n "$(listener 17752)" ] && ! preview_owned; } ||
     { [ -n "$(listener 17750)" ] && ! runner_owned; }; then
    echo 'Official port ownership could not be verified. No process was stopped.' >&2
    return 1
  fi
  sh "$lab/stop.sh"
}

case "${1:-status}" in
  status) status ;;
  start) start ;;
  stop) stop "$@" ;;
  restart) stop "$@"; start ;;
  logs)
    for Log in official-preview.log preview.log runner/runner.log; do
      [ ! -f "$lab/$Log" ] || tail -n 40 "$lab/$Log"
    done
    ;;
  *) echo 'Usage: official-acceptance.sh status|start|logs|stop --owner-approved|restart --owner-approved' >&2; exit 2 ;;
esac
