#!/usr/bin/env bash
# Runs the whole system on this Mac: ./ops/stack.sh up | down | status | logs <name> | restart <name> | mail | gemini
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export ROOT
D="$ROOT/.data"; PY="$ROOT/backend/.venv/bin"
export SOCK="/tmp/potholes-$(id -u).sock"
ctl() { "$PY/supervisorctl" -c "$ROOT/ops/supervisord.conf" "$@"; }
secret() { python3 -c 'import secrets;print(secrets.token_urlsafe(32))'; }

restart_web() { # one at a time, so the site stays up
  for i in 1 2; do
    ctl restart web$i >/dev/null
    for _ in $(seq 40); do curl -fsS -o /dev/null -H 'Host: localhost' "http://127.0.0.1:810$i/readyz" 2>/dev/null && break; sleep .5; done
  done
}

first_run() {
  mkdir -p "$D"/{logs,media,redis,backups}; chmod 700 "$D"
  if [ ! -f "$ROOT/.env" ]; then
    local pw rp; pw=$(secret); rp=$(secret); umask 077
    cat > "$ROOT/.env" <<ENV
LOCAL=1
DJANGO_SECRET_KEY=$(secret)$(secret)
PG_BIN=${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}
PG_PORT=5544
PG_REPLICA_PORT=5545
PG_PASSWORD=$pw
DATABASE_URL=postgresql://potholes:$pw@127.0.0.1:5544/potholes
DATABASE_REPLICA_URL=postgresql://potholes:$pw@127.0.0.1:5545/potholes
REDIS_PORT=6390
REDIS_PASSWORD=$rp
REDIS_URL=redis://:$rp@127.0.0.1:6390
MEDIA_ROOT=$D/media
ADMIN_EMAIL=admin@potholes.local
ADMIN_PASSWORD=$(secret)
GEMINI_API_KEY=
EMAIL_HOST_USER=
EMAIL_HOST_PASSWORD=
ENV
    echo "Created .env with fresh secrets. The admin sign-in is in there."
  fi
  set -a; source "$ROOT/.env"; set +a
  if [ ! -d "$D/pg-primary" ]; then
    "$PG_BIN/initdb" -D "$D/pg-primary" -U potholes --pwfile=<(printf '%s' "$PG_PASSWORD") -A scram-sha-256 -E UTF8 --locale=C >/dev/null
    printf "listen_addresses='127.0.0.1'\nunix_socket_directories=''\nmax_connections=150\nwal_level=replica\nmax_wal_senders=5\nwal_keep_size='256MB'\nshared_buffers='128MB'\n" >> "$D/pg-primary/postgresql.conf"
    "$PG_BIN/pg_ctl" -D "$D/pg-primary" -o "-p $PG_PORT" -l "$D/logs/pg-init.log" -w start >/dev/null
    PGPASSWORD="$PG_PASSWORD" "$PG_BIN/createdb" -h 127.0.0.1 -p "$PG_PORT" -U potholes potholes
    PGPASSWORD="$PG_PASSWORD" "$PG_BIN/pg_basebackup" -h 127.0.0.1 -p "$PG_PORT" -U potholes -D "$D/pg-replica" -R -X stream -c fast
    "$PG_BIN/pg_ctl" -D "$D/pg-primary" -w stop >/dev/null
  fi
}

case "${1:-up}" in
  up)
    first_run
    [ -d "$ROOT/frontend/dist" ] || (cd "$ROOT/frontend" && npm ci && npm run build)
    ctl status >/dev/null 2>&1 || ctl pid >/dev/null 2>&1 || "$PY/supervisord" -c "$ROOT/ops/supervisord.conf"
    for _ in $(seq 60); do "$PG_BIN/pg_isready" -q -h 127.0.0.1 -p "$PG_PORT" && break; sleep .5; done
    "$ROOT/ops/run.sh" manage migrate --noinput
    "$ROOT/ops/run.sh" manage ensure_admin
    for _ in $(seq 60); do curl -fsS -o /dev/null http://127.0.0.1:8080/readyz 2>/dev/null && break; sleep .5; done
    ctl status || true
    echo; echo "  Potholes is running at http://localhost:8080"; echo ;;
  down) ctl shutdown ;;
  status) ctl status ;;
  restart) shift; ctl restart "$@" ;;
  mail) # asks for the Gmail app password, checks that Gmail accepts it, saves it in .env and restarts the web servers
    set -a; source "$ROOT/.env"; set +a
    address="${MAIL_ADDRESS:-}"
    [ -n "$address" ] || { read -rp "Gmail address that sends the codes [${EMAIL_HOST_USER:-}]: " address; address="${address:-${EMAIL_HOST_USER:-}}"; }
    read -rsp "App password for it (stays hidden while you type): " password; echo
    MAIL_USER="$address" MAIL_PASSWORD="${password// /}" "$PY/python" "$ROOT/ops/mail.py" "$ROOT/.env"
    restart_web
    echo "Done. Sign-in codes now go out from $address." ;;
  online) # turns on sign-in codes and the road guide on the public Vercel site, with the mail password and Gemini key saved on this Mac
    set -a; source "$ROOT/.env"; set +a
    if [ -z "${EMAIL_HOST_PASSWORD:-}" ]; then
      echo "Codes will be sent from ${EMAIL_HOST_USER:-your Gmail address}. Google gives you a 16-letter app password for this:"
      echo "  1. Sign in to that account on the page that opens (it needs 2-Step Verification)."
      echo "  2. Name it Potholes, choose Create, and copy the 16 letters."
      open "https://myaccount.google.com/apppasswords" || true
      until MAIL_ADDRESS="${EMAIL_HOST_USER:-}" "$0" mail; do echo "Try again, or press Control-C to stop."; done
      set -a; source "$ROOT/.env"; set +a
    fi
    [ -n "${EMAIL_HOST_PASSWORD:-}" ] || { echo "No mail password was saved, so nothing was changed." >&2; exit 1; }
    cd "$ROOT"; vercel() { npx --yes vercel "$@"; }
    put() { printf %s "$2" | vercel env add "$1" production --sensitive --force >/dev/null 2>&1 || { echo "Vercel did not accept $1. Run 'npx vercel login', then try again." >&2; exit 1; }; echo "Saved $1 in Vercel."; }
    put MAIL_USER "$EMAIL_HOST_USER"; put MAIL_PASSWORD "$EMAIL_HOST_PASSWORD"
    vercel env ls production 2>/dev/null | grep -q AUTH_SECRET || put AUTH_SECRET "$(openssl rand -hex 32)"
    if [ -n "${GEMINI_API_KEY:-}" ]; then
      read -rp "Turn on the road guide too? Visitors who sign in will use your Gemini quota. [Y/n] " yes
      case "$yes" in [nN]*) ;; *) put GEMINI_API_KEY "$GEMINI_API_KEY" ;; esac
    fi
    echo "Restarting the public site with these settings. This takes about a minute."
    vercel redeploy "${SITE_URL:-potholes-phi.vercel.app}" >/dev/null 2>&1 || { echo "The settings are saved, but the site did not restart. In Vercel, open Deployments and choose Redeploy." >&2; exit 1; }
    echo "Done. Sign-in codes now work on https://${SITE_URL:-potholes-phi.vercel.app}" ;;
  gemini) # asks for the Gemini key, checks that Google accepts it, saves it in .env and restarts the web servers
    read -rsp "Gemini API key (stays hidden while you type): " key; echo
    NEW_KEY="${key// /}" "$PY/python" "$ROOT/ops/gemini.py" "$ROOT/.env"
    restart_web
    echo "Done. The road guide uses the new key." ;;
  logs) tail -n "${3:-60}" -f "$D/logs/$2.log" ;;
  *) echo "usage: stack.sh up|down|status|restart <name>|logs <name>|mail|gemini" >&2; exit 2 ;;
esac
