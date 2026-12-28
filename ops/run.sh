#!/usr/bin/env bash
# Starts one process of the app with the shared environment. Used by supervisord.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
set -a; source "$ROOT/.env"; set +a
export OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES
APP="$ROOT/.data/current"; [ -e "$APP" ] || APP="$ROOT"   # a deployed release, or the working copy
BIN="$ROOT/backend/.venv/bin"
# State and weights stay in the project folder, whichever release is running.
export BACKUP_DIR="${BACKUP_DIR:-$ROOT/.data/backups}" MODEL_PATH="${MODEL_PATH:-$ROOT/yolo26s_potholes/weights/best.pt}" OBJECT_MODEL_PATH="${OBJECT_MODEL_PATH:-$ROOT/yolo26s.pt}" MEDIA_ROOT="${MEDIA_ROOT:-$ROOT/.data/media}"
role="$1"; shift || true
export DEMO_DIR="$ROOT/frontend/public/demo" SERVER_NAME="$role" TRACE_FILE="$ROOT/.data/logs/traces-$role.jsonl"
case "$role" in
  pg-primary) exec "$PG_BIN/postgres" -D "$ROOT/.data/pg-primary" -p "$PG_PORT" ;;
  pg-replica) until "$PG_BIN/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT"; do sleep .3; done
              exec "$PG_BIN/postgres" -D "$ROOT/.data/pg-replica" -p "$PG_REPLICA_PORT" ;;
  redis)      exec redis-server --port "$REDIS_PORT" --bind 127.0.0.1 --requirepass "$REDIS_PASSWORD" --dir "$ROOT/.data/redis" --appendonly yes --maxmemory 512mb --maxmemory-policy volatile-lru ;;
  caddy)      [ -e "$ROOT/.data/site" ] || ln -sfn "$APP/frontend/dist" "$ROOT/.data/site"   # deploys move this link, so the balancer never restarts
              export SITE_ROOT="$ROOT/.data/site"; exec caddy run --config "$ROOT/ops/Caddyfile" --adapter caddyfile ;;
  web1|web2)  cd "$APP/backend"; port=$([ "$role" = web1 ] && echo 8101 || echo 8102)
              exec "$BIN/python" -m uvicorn config.asgi:application --host 127.0.0.1 --port "$port" --no-access-log --timeout-graceful-shutdown 8 --ws-max-size 2000000 ;;
  scanner)    unset DATABASE_REPLICA_URL; cd "$APP/backend"; exec "$BIN/celery" -A config worker -Q scan --pool=solo -n scanner@%h --without-mingle --without-gossip ;;
  worker)     unset DATABASE_REPLICA_URL; cd "$APP/backend"; exec "$BIN/celery" -A config worker -Q default --pool=threads -c 3 -n worker@%h --without-mingle --without-gossip ;;
  beat)       unset DATABASE_REPLICA_URL; cd "$APP/backend"; exec "$BIN/celery" -A config beat -s "$ROOT/.data/beat" ;;
  manage)     unset DATABASE_REPLICA_URL; cd "$APP/backend"; exec "$BIN/python" manage.py "$@" ;;
  guide)      cd "$ROOT/backend"; exec "$BIN/python" manage.py export_guide ;;   # from the working copy, not the running release
  test)       export RATE_LIMIT_IP=100000; cd "$ROOT/backend"; exec "$BIN/python" -m pytest "$@" ;;
  *) echo "unknown role: $role" >&2; exit 2 ;;
esac
