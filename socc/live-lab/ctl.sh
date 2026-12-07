#!/bin/sh
set -eu
umask 077
base=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
: "${SOCC_LAB_DIR:?set SOCC_LAB_DIR to the absolute path of a private, dedicated lab directory}"
case "$SOCC_LAB_DIR" in /*) ;; *) echo 'An absolute SOCC_LAB_DIR is required' >&2; exit 2;; esac
port=${SOCC_LAB_PORT:-17481}
mkdir -p "$SOCC_LAB_DIR"
if test "$(stat -f %Lp "$SOCC_LAB_DIR")" != 700; then
  echo "The dedicated lab directory must have permissions 0700" >&2; exit 2
fi
SOCC_LAB_DIR=$(CDPATH= cd -- "$SOCC_LAB_DIR" && pwd -P)
pid_file="$SOCC_LAB_DIR/runner.pid"
owner_pid() {
  test -f "$pid_file" || return 1
  pid=$(cat "$pid_file")
  case "$pid" in ''|*[!0-9]*) return 1;; esac
  test "$pid" -gt 1 && ps -p "$pid" -o args= | grep -F -q "$base/runner.mjs $SOCC_LAB_DIR "
}
case "${1:-}" in
  prereq)
    uname -m
    command -v node python3
    if test "${SOCC_LAB_VMM:-vz}" = qemu; then test -x /opt/homebrew/bin/qemu-system-aarch64
    else xcrun --find swiftc; sysctl -n kern.hv_support; fi
    ;;
  prepare)
    if owner_pid; then echo 'Stop the lab before provisioning it' >&2; exit 1; fi
    umask 077
    python3 "$base/prepare.py" "$SOCC_LAB_DIR"
    if test "${SOCC_LAB_PERSISTENT:-0}" = 1; then
      test "${SOCC_LAB_VMM:-vz}" = vz
      node "$base/volume.mjs" create "$SOCC_LAB_DIR"
    fi
    if test "${SOCC_LAB_VMM:-vz}" != qemu; then
      swiftc -o "$SOCC_LAB_DIR/boot" "$base/boot.swift"
      codesign -s - --entitlements "$base/virtualization.entitlements.plist" "$SOCC_LAB_DIR/boot"
    fi
    ;;
  run)
    if owner_pid; then echo 'Live Lab runner already active'; exit 1; fi
    printf '%s\n' "$$" >"$pid_file"
    exec node "$base/runner.mjs" "$SOCC_LAB_DIR" "$port"
    ;;
  start)
    if owner_pid; then echo 'Live Lab runner already active'; exit 0; fi
    test -f "$SOCC_LAB_DIR/kernel" && test -f "$SOCC_LAB_DIR/initramfs.gz"
    umask 077
    nohup node "$base/runner.mjs" "$SOCC_LAB_DIR" "$port" >>"$SOCC_LAB_DIR/runner.log" 2>&1 </dev/null &
    printf '%s\n' "$!" >"$pid_file"
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
      if node "$base/smoke.mjs" "$SOCC_LAB_DIR" "$port" status >/dev/null 2>&1; then
        echo 'Live Lab reports measured readiness'
        exit 0
      fi
      if ! owner_pid; then break; fi
      sleep 1
    done
    echo 'Live Lab startup not verified. Inspect the runner log.' >&2
    exit 1
    ;;
  stop)
    if owner_pid; then
      kill -TERM "$pid"
      for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        if ! owner_pid; then exit 0; fi
        sleep 1
      done
      echo 'Runner did not stop within 20 seconds' >&2
      exit 1
    else
      echo 'No owned runner active'
    fi
    ;;
  volume-backup|volume-restore|volume-factory-reset)
    if owner_pid; then echo 'Stop the lab before operating on storage' >&2; exit 1; fi
    node "$base/volume.mjs" "${1#volume-}" "$SOCC_LAB_DIR" "${2:-}"
    ;;
  logs) tail -80 "$SOCC_LAB_DIR/runner.log" ;;
  status|smoke|restore) node "$base/smoke.mjs" "$SOCC_LAB_DIR" "$port" "$1" ;;
  *) echo 'Usage: ctl.sh prereq|prepare|run|start|stop|logs|status|smoke|restore|volume-backup|volume-restore|volume-factory-reset' >&2; exit 2 ;;
esac
