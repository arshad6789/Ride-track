#!/usr/bin/env bash
# Spins up a throwaway local Postgres, applies the migration with an auth stub, runs RLS tests.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}"
DATA="$(mktemp -d)"; chmod 777 "$DATA"
RUN="sudo -u postgres"; [ "$(id -u)" != 0 ] && RUN=""
$RUN "$PGBIN/initdb" -D "$DATA/db" -A trust >/dev/null
$RUN "$PGBIN/pg_ctl" -D "$DATA/db" -o "-p 54329 -k $DATA" -l "$DATA/log" start >/dev/null
trap '$RUN "$PGBIN/pg_ctl" -D "$DATA/db" stop >/dev/null' EXIT
P="psql -h $DATA -p 54329 -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$P -f "$ROOT/supabase/tests/auth_stub.sql"
$P -f "$ROOT/supabase/migrations/20261211000000_init.sql"
$P -f "$ROOT/supabase/tests/rls_test.sql"
