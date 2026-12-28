#!/usr/bin/env bash
# Rolling deploy with automatic rollback: ./ops/deploy.sh [git ref]
# One web server at a time moves to the new release. If it does not pass its health check, everything goes back.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; D="$ROOT/.data"
sha=$(git -C "$ROOT" rev-parse --short "${1:-HEAD}^{commit}"); new="$D/releases/$sha"
old=$(readlink "$D/current" 2>/dev/null || true)
swap() { ln -sfn "$1" "$2.tmp" && python3 -c 'import os,sys;os.replace(*sys.argv[1:])' "$2.tmp" "$2"; }
point() { if [ -n "$1" ]; then swap "$1" "$D/current"; else rm -f "$D/current"; fi; }
site() { swap "${1:-$ROOT}/frontend/dist" "$D/site"; }
healthy() { for _ in $(seq 40); do curl -fsS -m 2 -o /dev/null -H 'Host: localhost' "http://127.0.0.1:$1/api/session" 2>/dev/null && return 0; sleep .5; done; return 1; }
rollback() {
  echo "✗ $1. Rolling back to ${old:-the working copy}." >&2
  point "$old"; site "$old"
  for i in 1 2; do "$ROOT/ops/stack.sh" restart web$i >/dev/null || true; healthy "810$i" || true; done
  for p in worker scanner beat; do "$ROOT/ops/stack.sh" restart $p >/dev/null || true; done
  healthy 8101 && healthy 8102 && echo "✓ Rolled back. The previous version is serving." >&2
  exit 1
}

mkdir -p "$D/releases"
if [ ! -d "$new" ]; then
  mkdir "$new.tmp"; git -C "$ROOT" archive "$sha" backend frontend ops | tar -x -C "$new.tmp"
  ln -s "$ROOT/frontend/node_modules" "$new.tmp/frontend/node_modules"
  (cd "$new.tmp/frontend" && npm run build >/dev/null) || { rm -rf "$new.tmp"; echo "✗ Build failed. Nothing changed." >&2; exit 1; }
  mv "$new.tmp" "$new"
fi
echo "Backing up the database"; "$ROOT/ops/run.sh" manage backup >/dev/null
point "$new"
"$ROOT/ops/run.sh" manage migrate --noinput >/dev/null || rollback "Migration failed"
for i in 1 2; do
  echo "Moving web$i to $sha"; "$ROOT/ops/stack.sh" restart web$i >/dev/null || true
  healthy "810$i" || rollback "web$i is unhealthy on $sha"
done
for p in worker scanner beat; do "$ROOT/ops/stack.sh" restart $p >/dev/null || rollback "$p did not start"; done
site "$new"
sleep 1; curl -fsS -m 5 -o /dev/null http://127.0.0.1:8080/api/session || rollback "The site does not answer"
echo "✓ $sha is live"
ls -dt "$D"/releases/*/ | tail -n +4 | while read -r r; do [ "${r%/}" = "$new" ] || [ "${r%/}" = "$old" ] || rm -rf "$r"; done
