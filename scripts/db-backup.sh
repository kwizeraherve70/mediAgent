#!/usr/bin/env bash
# Backs up a MediAgent database to backups/mediagent-<UTC time>.dump (pg_dump custom format).
#
#   DATABASE_URL=postgresql://… scripts/db-backup.sh        (defaults to DATABASE_URL in .env)
#
# Runs pg_dump from the same Postgres major version as the database (Docker image postgres:17-alpine),
# because an older pg_dump refuses to dump a newer server. Production providers (Neon, Supabase)
# also keep their own point-in-time backups; this is the portable copy you control.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2-)"
fi
: "${DATABASE_URL:?Set DATABASE_URL}"

mkdir -p backups
file="mediagent-$(date -u +%Y%m%dT%H%M%SZ).dump"

# --network host so a localhost URL reaches the database the same way it does from here.
docker run --rm --network host -v "$PWD/backups:/backups" postgres:17-alpine \
  pg_dump --format=custom --no-owner --no-privileges --file "/backups/$file" "$DATABASE_URL"

echo "backup written: backups/$file ($(du -h "backups/$file" | cut -f1))"
