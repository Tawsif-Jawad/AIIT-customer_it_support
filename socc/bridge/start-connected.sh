#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then
  echo 'Usage: sh bridge/start-connected.sh /path/to/AIIT' >&2
  exit 2
fi

BASE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SOCC_ROOT=$(CDPATH= cd -- "$BASE/.." && pwd)

CLEAN_PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}"
if [ -d "/opt/homebrew/opt/postgresql/bin" ]; then
  CLEAN_PATH="$CLEAN_PATH:/opt/homebrew/opt/postgresql/bin"
fi
export PATH="$CLEAN_PATH"

NODE_BIN=$(command -v node 2>/dev/null || true)
if [ -z "$NODE_BIN" ]; then
  echo "Error: node executable not found in PATH ($CLEAN_PATH)" >&2
  exit 127
fi

RESOLVED_PG_BINDIR="${PG_BINDIR:-}"
if [ -z "$RESOLVED_PG_BINDIR" ]; then
  INITDB_BIN=$(command -v initdb 2>/dev/null || true)
  if [ -n "$INITDB_BIN" ]; then
    RESOLVED_PG_BINDIR=$(dirname -- "$INITDB_BIN")
  fi
fi

if [ ! -d "$1" ]; then
  echo "Error: AIIT directory does not exist: $1" >&2
  exit 2
fi
AIIT_ABS=$(CDPATH= cd -- "$1" && pwd)

RAW_DATA_DIR="${SOCC_DATA_DIR:-$SOCC_ROOT/data}"
mkdir -p "$RAW_DATA_DIR"
chmod 700 "$RAW_DATA_DIR" 2>/dev/null || true
SOCC_DATA_ABS=$(CDPATH= cd -- "$RAW_DATA_DIR" && pwd)

RESOLVED_TMPDIR="${SOCC_TMPDIR:-/tmp}"
mkdir -p "$RESOLVED_TMPDIR"
chmod 700 "$RESOLVED_TMPDIR" 2>/dev/null || true

cd -- "$AIIT_ABS"

# Match AIIT synthetic:up's clean-environment boundary. No .env sourcing or production credentials.
exec env -i \
  LC_ALL=C \
  PATH="$CLEAN_PATH" \
  PG_BINDIR="$RESOLVED_PG_BINDIR" \
  TMPDIR="$RESOLVED_TMPDIR" \
  API_RATE_LIMIT="${API_RATE_LIMIT:-10000}" \
  SOCC_PORT="${SOCC_PORT:-7070}" \
  AIIT_PORT="${AIIT_PORT:-3120}" \
  SOCC_DATA_DIR="$SOCC_DATA_ABS" \
  SOCC_AUTONOMOUS_REPAIR="${SOCC_AUTONOMOUS_REPAIR:-0}" \
  SOCC_CLEAN_MANUAL_MODE="${SOCC_CLEAN_MANUAL_MODE:-0}" \
  SOCC_CONNECT_TIMEOUT_MS="${SOCC_CONNECT_TIMEOUT_MS:-15000}" \
  SOCC_BRIDGE_CLEAN_ENV=1 \
  "$NODE_BIN" "$BASE/run.mjs"
