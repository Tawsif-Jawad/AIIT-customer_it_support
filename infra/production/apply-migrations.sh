#!/bin/sh
# Applies the Prisma migrations in $1 that the database does not have yet, with psql only (the connection comes from the PG*
# environment variables). It keeps Prisma's own _prisma_migrations table, so `prisma migrate status` and `deploy` agree with it.
# Stops without changing anything when an earlier migration failed or an applied one was edited afterwards.
set -eu
dir="${1:?Usage: apply-migrations.sh <migrations folder>}"
sql() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }

sql -c "SET client_min_messages = warning; CREATE TABLE IF NOT EXISTS \"_prisma_migrations\" (
  id VARCHAR(36) PRIMARY KEY NOT NULL, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ, migration_name VARCHAR(255) NOT NULL,
  logs TEXT, rolled_back_at TIMESTAMPTZ, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)"

failed="$(sql -c 'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL LIMIT 1')"
if [ -n "$failed" ]; then
  echo "Migration $failed failed earlier. Restore the backup (runbook section 7) or resolve it before starting AIIT." >&2
  exit 1
fi

applied=0
for file in "$dir"/*/migration.sql; do
  [ -f "$file" ] || { echo "No migrations found in $dir." >&2; exit 1; }
  name="$(basename "$(dirname "$file")")"
  case "$name" in *[!A-Za-z0-9_]*) echo "Unexpected migration name: $name" >&2; exit 1;; esac
  checksum="$(sha256sum "$file" | cut -d ' ' -f 1)"
  known="$(sql -c "SELECT checksum FROM \"_prisma_migrations\" WHERE migration_name = '$name' AND finished_at IS NOT NULL AND rolled_back_at IS NULL LIMIT 1")"
  if [ -n "$known" ]; then
    [ "$known" = "$checksum" ] || { echo "Migration $name was changed after it was applied." >&2; exit 1; }
    continue
  fi
  echo "Applying $name"
  id="$(sql -c "INSERT INTO \"_prisma_migrations\" (id, checksum, migration_name) VALUES (gen_random_uuid()::text, '$checksum', '$name') RETURNING id")"
  sql -o /dev/null -f "$file" || { echo "Migration $name failed; the reason is above." >&2; exit 1; }
  sql -c "UPDATE \"_prisma_migrations\" SET finished_at = now(), applied_steps_count = 1 WHERE id = '$id'"
  applied=$((applied + 1))
done
echo "Database is up to date ($applied new)."
