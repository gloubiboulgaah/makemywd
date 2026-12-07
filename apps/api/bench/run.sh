#!/bin/sh
# pnpm bench:tiles — base makemywd_bench (créée si absente), 1 M réseaux synthétiques, temps des tuiles.
set -e
cd "$(dirname "$0")/../../.."
psql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U makemywd "$@"; }
if ! psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'makemywd_bench'" | grep -q 1; then
  psql -d postgres -c 'CREATE DATABASE makemywd_bench'
  for f in apps/api/drizzle/0*.sql; do psql -d makemywd_bench < "$f"; done
fi
[ "$1" = "--keep" ] || psql -d makemywd_bench < apps/api/bench/generate-1m.sql
psql -d makemywd_bench < apps/api/bench/tiles.sql 2>&1 | sed 's/^.*NOTICE:  //'
