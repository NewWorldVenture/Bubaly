#!/usr/bin/env bash
# Proves supabase/production-catchup/policy-parity-parts/ on a LOCAL copy of
# production's schema. Never point this at production.
#   PGHOST/PGPORT/PGUSER   a local superuser connection
#   SOURCE_DB              a database built by docs/security/build-production-shape-db.sh
# Steps: clone SOURCE_DB, bring it to production's current shape (the security
# catch-up already applied live, plus docs/security/policy-parity-fixture.sql
# for objects production gained from other work), probe, apply parts 0-5, apply
# two parts again (re-runnable), probe (every check must pass), roll back, and
# check that the policies match the starting point exactly.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC=${SOURCE_DB:?set SOURCE_DB}
PARTS="$ROOT/supabase/production-catchup/policy-parity-parts"
ROLLBACK="$ROOT/supabase/production-catchup/2026-12-18_policy_parity_ROLLBACK.sql"
PROBE="$ROOT/docs/security/policy-parity-probe.sql"
q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
fp() { psql -X -At -d "$1" -c "select md5(string_agg(tablename||policyname||cmd||roles::text||coalesce(qual,'')||coalesce(with_check,''),',' order by tablename,policyname)) || ' ' || count(*) from pg_policies where schemaname='public'"; }
DB=policy_parity_probe
q -d postgres -c "drop database if exists $DB" -c "create database $DB template $SRC"
q -d $DB -f "$ROOT/supabase/production-catchup/2026-12-18_security_catchup.sql" >/dev/null
q -d $DB -f "$ROOT/docs/security/policy-parity-fixture.sql" >/dev/null
BASE=$(fp $DB)
q -d $DB -f "$PROBE" > /tmp/parity_before.txt
awk -F'|' 'NF==3 && $2!=$3 {g++} END {printf "before: %d of %d checks show an open gap\n", g, NR}' /tmp/parity_before.txt
for i in 0 1 2 3 4 5; do q -d $DB -f "$PARTS/part-$i.sql" >/dev/null; done
AFTER=$(fp $DB)
q -d $DB -f "$PARTS/part-1.sql" >/dev/null; q -d $DB -f "$PARTS/part-4.sql" >/dev/null
[ "$(fp $DB)" = "$AFTER" ] && echo "parts are re-runnable" || { echo "re-running a part changed the policies"; exit 1; }
q -d $DB -f "$PROBE" > /tmp/parity_after.txt
awk -F'|' 'NF==3 { n++; if ($2==$3) p++; else print "  FAIL  " $1 "  expected " $2 " got " $3 } END { printf "after: %d/%d pass\n", p, n; exit (p!=n) }' /tmp/parity_after.txt
q -d $DB -f "$ROLLBACK" >/dev/null
[ "$(fp $DB)" = "$BASE" ] && echo "rollback restores the exact starting policies" || { echo "rollback differs from the start"; exit 1; }
