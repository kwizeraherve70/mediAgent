#!/usr/bin/env bash
# Proves a backup can be restored: restores it into a throwaway database, compares row counts of
# the main tables and the applied migrations with the source, then drops the throwaway database.
#
#   scripts/db-restore-check.sh backups/mediagent-….dump
#
# Uses the local Postgres container (docker compose) for the throwaway database; the source is
# DATABASE_URL (from .env by default). Exits non-zero if anything differs.
set -euo pipefail
cd "$(dirname "$0")/.."

dump="${1:?Usage: scripts/db-restore-check.sh <backup file>}"
[[ -f "$dump" ]] || { echo "no such file: $dump" >&2; exit 1; }
if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2-)"
fi
: "${DATABASE_URL:?Set DATABASE_URL}"

container=mediagent-postgres
user="$(docker exec "$container" printenv POSTGRES_USER)"
check_db="mediagent_restore_check_$$"
psql_in() { docker exec -i "$container" psql -U "$user" -v ON_ERROR_STOP=1 -qtA "$@"; }

cleanup() { psql_in -d postgres -c "DROP DATABASE IF EXISTS $check_db" >/dev/null || true; }
trap cleanup EXIT

psql_in -d postgres -c "CREATE DATABASE $check_db" >/dev/null
docker cp "$dump" "$container:/tmp/$check_db.dump"
docker exec "$container" pg_restore -U "$user" --no-owner --no-privileges -d "$check_db" "/tmp/$check_db.dump"
docker exec "$container" rm -f "/tmp/$check_db.dump"

tables=(hospitals users patients doctors appointments appointment_events conversations messages notifications audit_logs patient_consents)
count_query() {
  local sql="SELECT (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL)"
  for t in "${tables[@]}"; do sql+=" || ',' || (SELECT count(*) FROM \"$t\")"; done
  echo "$sql"
}

restored="$(psql_in -d "$check_db" -c "$(count_query)")"
source_counts="$(docker run --rm --network host postgres:17-alpine psql "$DATABASE_URL" -qtA -c "$(count_query)")"

printf 'columns:       migrations,%s\n' "$(IFS=,; echo "${tables[*]}")"
echo "source:        $source_counts"
echo "restored copy: $restored"
if [[ "$restored" != "$source_counts" ]]; then
  echo "RESTORE CHECK FAILED: the restored copy differs from the source (if the source changed since the backup, take a new one)" >&2
  exit 1
fi
echo "RESTORE CHECK PASSED"
