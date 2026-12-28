#!/usr/bin/env bash
# Checks a backup by restoring it into a scratch database: ./ops/restore.sh [file.dump]
# Add --replace to overwrite the live database instead (stop the app first).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; set -a; source "$ROOT/.env"; set +a
replace=0; [ "${1:-}" = "--replace" ] && { replace=1; shift; }
file="${1:-$(ls -t "$ROOT"/.data/backups/*.dump | head -1)}"
export PGPASSWORD="$PG_PASSWORD" PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=potholes
if [ $replace = 1 ]; then
  read -r -p "Overwrite the live database with $(basename "$file")? Type yes: " ok; [ "$ok" = yes ] || exit 1
  exec "$PG_BIN/pg_restore" --clean --if-exists --exit-on-error --single-transaction -d potholes "$file"
fi
"$PG_BIN/dropdb" --if-exists restore_check; "$PG_BIN/createdb" restore_check
"$PG_BIN/pg_restore" --exit-on-error -d restore_check "$file"
"$PG_BIN/psql" -d restore_check -Atc "select 'users '||count(*) from core_user union all select 'surveys '||count(*) from surveys_survey union all select 'potholes '||count(*) from surveys_pothole"
"$PG_BIN/dropdb" restore_check; echo "✓ $(basename "$file") restores cleanly"
