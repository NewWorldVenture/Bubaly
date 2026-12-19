#!/usr/bin/env bash
# Proves supabase/production-catchup/2026-12-18_security_catchup.sql on a LOCAL
# copy of production's schema. Never point this at production.
#   PGHOST/PGPORT/PGUSER   a local superuser connection
#   SOURCE_DB              a database already built to production's shape
#                          (docs/audit/pg-bootstrap.sh + the migrations in
#                          production's ledger)
# It clones SOURCE_DB twice, runs the probe before and after the catch-up
# (and the catch-up a second time, to prove it is idempotent, then the
# rollback, to prove the rollback restores the gaps).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC=${SOURCE_DB:?set SOURCE_DB}
CATCHUP="$ROOT/supabase/production-catchup/2026-12-18_security_catchup.sql"
ROLLBACK="$ROOT/supabase/production-catchup/2026-12-18_security_catchup_ROLLBACK.sql"
PROBE="$ROOT/docs/security/production-catchup-probe.sql"
q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
fresh() { q -d postgres -c "drop database if exists $1" -c "create database $1 template $SRC"; }
judge() { # $1 label, $2 file; mode after: every row must match; before: count gaps
  awk -F'|' -v mode="$1" '
    NF==3 { n++; if ($2==$3) pass++; else { fail++; lines=lines "  " ($2==$3?"PASS":"FAIL") "  " $1 "  expected " $2 " got " $3 "\n" } }
    END {
      if (mode=="after")  { printf "after catch-up: %d/%d pass\n%s", pass, n, lines; exit (fail>0) }
      if (mode=="before") { printf "before catch-up: %d of %d checks show an open gap\n%s", fail, n, lines; exit 0 }
      if (mode=="rollback") { printf "after rollback: %d of %d checks show an open gap again\n", fail, n; exit 0 }
    }' "$2"
}
fresh probe_before
q -d probe_before -f "$PROBE" > /tmp/probe_before.txt
judge before /tmp/probe_before.txt

fresh probe_after
q -d probe_after -f "$CATCHUP"
q -d probe_after -f "$CATCHUP"        # idempotent
q -d probe_after -f "$PROBE" > /tmp/probe_after.txt
judge after /tmp/probe_after.txt

q -d probe_after -f "$ROLLBACK"
q -d probe_after -f "$PROBE" > /tmp/probe_rollback.txt
judge rollback /tmp/probe_rollback.txt
cmp -s <(cut -d'|' -f3 /tmp/probe_before.txt) <(cut -d'|' -f3 /tmp/probe_rollback.txt) \
  && echo "rollback restores the exact pre-catch-up behaviour" \
  || { echo "rollback differs from before:"; diff <(cut -d'|' -f1,3 /tmp/probe_before.txt) <(cut -d'|' -f1,3 /tmp/probe_rollback.txt); exit 1; }
