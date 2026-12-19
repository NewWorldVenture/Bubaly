#!/usr/bin/env bash
# Builds a LOCAL Postgres database shaped like production, for
# run-production-catchup-probe.sh. Production's migration ledger (read
# 2026-12-18, docs/security/production-ledger-2026-12-18.txt) is a subset of
# supabase/migrations, so this replays only those files through the same
# bootstrap CI uses (docs/audit/pg-bootstrap.sh).
#   PGHOST=… PGPORT=… PGUSER=postgres PGDATABASE=bubaly_prodshape bash docs/security/build-production-shape-db.sh
# Needs Postgres 16 with pgvector, like the bootstrap.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LEDGER="$ROOT/docs/security/production-ledger-2026-12-18.txt"
WORK="$(mktemp -d)"
mkdir -p "$WORK/docs/audit" "$WORK/supabase/migrations"
cp "$ROOT/docs/audit/pg-bootstrap.sh" "$WORK/docs/audit/"
cp "$ROOT/supabase/SEED_ALL.sql" "$WORK/supabase/"
while read -r v; do
  [ -n "$v" ] || continue
  for f in "$ROOT"/supabase/migrations/"${v}"_*.sql; do [ -e "$f" ] && cp "$f" "$WORK/supabase/migrations/"; done
done < "$LEDGER"
echo "replaying $(ls "$WORK/supabase/migrations" | wc -l) migrations from production's ledger"
psql -X -q -d postgres -c "drop database if exists ${PGDATABASE}" -c "create database ${PGDATABASE}"
bash "$WORK/docs/audit/pg-bootstrap.sh" || echo "(bootstrap seed step is best-effort on this subset)"
# Production also carries objects from migrations that are not files on main
# (e.g. claim_marketing_generation_jobs) and grants as read on 2026-12-18.
# Mirror the ones the probe exercises.
psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if to_regprocedure('public.claim_marketing_generation_jobs(integer)') is null then
    create function public.claim_marketing_generation_jobs(p_limit integer)
      returns setof uuid language sql security definer set search_path = public
      as 'select null::uuid where false';
  end if;
end $$;
grant execute on function public.claim_marketing_generation_jobs(integer) to anon, authenticated, service_role;
grant execute on function public.rate_limit_hit(text, integer, integer) to anon, authenticated, service_role;
SQL
rm -rf "$WORK"
echo "built ${PGDATABASE}"
