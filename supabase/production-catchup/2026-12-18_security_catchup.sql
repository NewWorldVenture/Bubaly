-- ============================================================================
-- Bubaly :: production security catch-up, 2026-12-18
-- ----------------------------------------------------------------------------
-- WHAT THIS IS. Production's migration ledger stops short of main: it has
-- 0001-0176 (with gaps), 0240-0259 and a few bot migrations, but not the
-- 0177-0239 / 0260-0486 security fixes the repo has carried since October.
-- Five of the live gaps those files close are reachable today on the
-- production schema. This file closes exactly those five, written against
-- production's shape (no dependency on any migration production lacks), so
-- it can be applied on its own without pulling in the held migrations.
--
-- It lives OUTSIDE supabase/migrations on purpose: main's CI replays every
-- file in migrations/, which already contains the fuller versions of these
-- fixes. This file is for the production database only.
--
-- APPLIED to production on 2026-12-18 (about 13:15 UTC), on the owner's yes,
-- after a restore point (bubaly_restore_20261218.security_catchup_*). It is
-- not in the migration ledger because it is not a file in migrations/; the
-- read-only docs/security/production-catchup-verify.sql is the record. Kept
-- here as that record. Re-running it is safe (every statement is idempotent).
--
--   1. family_members: a guard trigger for signed-in (client) writes.
--      Today fm_update is `can_manage_family(family_id) OR user_id = auth.uid()`
--      with no column rules, so any member, a child included, can set their
--      own role to 'parent', and an adult can demote or remove the parent.
--      (Moving a row to another family is already refused by the row rule;
--      the trigger refuses it explicitly too.)
--      Mirrors main's 0482 A1 (only a parent makes, unmakes or removes a
--      parent; family_id is fixed) plus: role and is_active changes are a
--      manager's; id and user_id are fixed; a client insert links no other
--      account.
--   2. journal_entries: main's 0416. Today one ALL policy lets every family
--      member read and rewrite every entry, private ones included. After:
--      only the writer reads their own; a manager reads only entries the
--      writer marked not private; only the writer edits or deletes.
--      Creates is_self_member() (main's 0272), which production lacks.
--   3. family_facts: main's 0264 read/insert rule and 0385 update/delete rule.
--      Today any member, a child included, reads and rewrites medical and
--      account facts. After: those two categories are a manager's; a member
--      rewrites only their own or ones they wrote.
--   4. rate_limit_hit: main's 0179. Anon could call it with any key and
--      exhaust anyone's bucket (e.g. lock someone out of sign-in). After:
--      no anon; a signed-in caller may only use keys carrying their own id.
--      Server code (service role) is unchanged.
--   5. claim_marketing_generation_jobs: main's 0292. A SECURITY DEFINER
--      claim with no caller check, callable by anon. After: service role
--      only (its one caller, lib/marketing/platform.ts, uses the service
--      client).
--
-- Every statement is idempotent. Whole file runs in one transaction.
-- Rollback: 2026-12-18_security_catchup_ROLLBACK.sql beside this file.
-- ============================================================================

begin;

-- ── 0. preconditions ────────────────────────────────────────────────────────
do $$
begin
  if to_regprocedure('public.is_family_member(uuid)') is null
     or to_regprocedure('public.can_manage_family(uuid)') is null
     or to_regprocedure('public.is_family_admin(uuid)') is null then
    raise exception 'catch-up: the family RLS helpers are missing; this is not the expected schema';
  end if;
end $$;

-- ── 2a. is_self_member (main 0272) ──────────────────────────────────────────
create or replace function public.is_self_member(p_member_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.family_members
     where id = p_member_id and user_id = auth.uid() and is_active
  );
$$;
revoke all on function public.is_self_member(uuid) from public;
grant execute on function public.is_self_member(uuid) to authenticated, service_role;

-- ── 1. family_members guard ─────────────────────────────────────────────────
-- Raises (42501) rather than filtering, as main does, so the screen shows a
-- refusal instead of "saved". Runs only for client roles: server code
-- (service_role) and the database's own SECURITY DEFINER functions are
-- untouched.
create or replace function public.family_member_client_write_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if new.user_id is not null and new.user_id is distinct from auth.uid() then
      raise exception 'A member can only be linked to another account through an invite.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.role = 'parent' and not public.is_family_admin(new.family_id) then
      raise exception 'Only a parent can add a parent to the family.'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.family_id is distinct from old.family_id then
      raise exception 'A member cannot be moved to another family.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.user_id is distinct from old.user_id then
      raise exception 'A member''s account link can only change through an invite.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.role is distinct from old.role then
      if not public.can_manage_family(old.family_id) then
        raise exception 'Only a parent or adult can change a member''s role.'
          using errcode = 'insufficient_privilege';
      end if;
      if (new.role = 'parent' or old.role = 'parent')
         and not public.is_family_admin(old.family_id) then
        raise exception 'Only a parent can make or unmake a parent.'
          using errcode = 'insufficient_privilege';
      end if;
    end if;
    if new.is_active is distinct from old.is_active then
      if not public.can_manage_family(old.family_id) then
        raise exception 'Only a parent or adult can add or remove a member.'
          using errcode = 'insufficient_privilege';
      end if;
      if old.role = 'parent' and not public.is_family_admin(old.family_id) then
        raise exception 'Only a parent can remove a parent.'
          using errcode = 'insufficient_privilege';
      end if;
    end if;
    return new;
  end if;

  -- DELETE
  if old.role = 'parent' and not public.is_family_admin(old.family_id) then
    raise exception 'Only a parent can remove a parent.'
      using errcode = 'insufficient_privilege';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_family_member_client_write_guard on public.family_members;
create trigger trg_family_member_client_write_guard
  before insert or update or delete on public.family_members
  for each row execute function public.family_member_client_write_guard();

-- ── 2b. journal_entries (main 0416) ─────────────────────────────────────────
alter table public.journal_entries enable row level security;
drop policy if exists "Members manage journal_entries" on public.journal_entries;
drop policy if exists journal_entries_select on public.journal_entries;
drop policy if exists journal_entries_insert on public.journal_entries;
drop policy if exists journal_entries_update on public.journal_entries;
drop policy if exists journal_entries_delete on public.journal_entries;

create policy journal_entries_select on public.journal_entries
  for select to authenticated
  using (
    public.is_family_member(family_id)
    and (
      public.is_self_member(member_id)
      or (is_private = false and public.can_manage_family(family_id))
    )
  );
create policy journal_entries_insert on public.journal_entries
  for insert to authenticated
  with check (
    public.is_family_member(family_id)
    and public.is_self_member(member_id)
    and exists (
      select 1 from public.family_members m
       where m.id = journal_entries.member_id and m.family_id = journal_entries.family_id
    )
  );
create policy journal_entries_update on public.journal_entries
  for update to authenticated
  using (public.is_self_member(member_id))
  with check (public.is_self_member(member_id) and public.is_family_member(family_id));
create policy journal_entries_delete on public.journal_entries
  for delete to authenticated
  using (public.is_self_member(member_id));

-- ── 3. family_facts (main 0264 read/insert, 0385 update/delete) ─────────────
alter table public.family_facts enable row level security;
drop policy if exists family_facts_select on public.family_facts;
create policy family_facts_select on public.family_facts
  for select to authenticated using (
    public.is_family_member(family_id)
    and (category not in ('medical', 'account') or public.can_manage_family(family_id))
  );
drop policy if exists family_facts_insert on public.family_facts;
create policy family_facts_insert on public.family_facts
  for insert to authenticated with check (
    public.is_family_member(family_id)
    and (category not in ('medical', 'account') or public.can_manage_family(family_id))
  );
drop policy if exists family_facts_update on public.family_facts;
create policy family_facts_update on public.family_facts
  for update to authenticated
  using (
    public.is_family_member(family_id)
    and (category not in ('medical', 'account') or public.can_manage_family(family_id))
    and (public.can_manage_family(family_id) or public.is_self_member(member_id) or created_by = auth.uid())
  )
  with check (
    public.is_family_member(family_id)
    and (category not in ('medical', 'account') or public.can_manage_family(family_id))
    and (public.can_manage_family(family_id) or public.is_self_member(member_id) or created_by = auth.uid())
  );
drop policy if exists family_facts_delete on public.family_facts;
create policy family_facts_delete on public.family_facts
  for delete to authenticated
  using (
    public.is_family_member(family_id)
    and (category not in ('medical', 'account') or public.can_manage_family(family_id))
    and (public.can_manage_family(family_id) or public.is_self_member(member_id) or created_by = auth.uid())
  );

-- ── 4. rate_limit_hit (main 0179) ───────────────────────────────────────────
create or replace function public.rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
returns table(allowed boolean, retry_after integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  if auth.uid() is not null
     and p_key !~ ('(^|:)' || auth.uid()::text || '(:|$)') then
    raise exception 'rate limit key must be scoped to the authenticated caller';
  end if;
  insert into public.rate_limits (bucket_key, window_start, count)
  values (p_key, v_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set count = public.rate_limits.count + 1, updated_at = now()
  returning count into v_count;
  if v_count > p_limit then
    return query select false,
      greatest(1, ceil(extract(epoch from (v_window_start + make_interval(secs => p_window_seconds)) - now())))::integer;
  else
    return query select true, 0;
  end if;
end;
$$;
revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon;
grant execute on function public.rate_limit_hit(text, integer, integer) to authenticated, service_role;

-- ── 5. claim_marketing_generation_jobs (main 0292) ──────────────────────────
do $$
begin
  if to_regprocedure('public.claim_marketing_generation_jobs(integer)') is not null then
    execute 'revoke all on function public.claim_marketing_generation_jobs(integer) from public, anon, authenticated';
    execute 'grant execute on function public.claim_marketing_generation_jobs(integer) to service_role';
  end if;
end $$;

-- ── self-check: fail the whole transaction if anything did not land ─────────
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_family_member_client_write_guard'
                   and tgrelid = 'public.family_members'::regclass) then
    raise exception 'catch-up self-check: family_members guard missing';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'journal_entries'
               and policyname = 'Members manage journal_entries') then
    raise exception 'catch-up self-check: open journal policy still present';
  end if;
  if has_function_privilege('anon', 'public.rate_limit_hit(text,integer,integer)', 'execute') then
    raise exception 'catch-up self-check: anon can still call rate_limit_hit';
  end if;
  if to_regprocedure('public.claim_marketing_generation_jobs(integer)') is not null
     and (has_function_privilege('anon', 'public.claim_marketing_generation_jobs(integer)', 'execute')
          or has_function_privilege('authenticated', 'public.claim_marketing_generation_jobs(integer)', 'execute')) then
    raise exception 'catch-up self-check: claim_marketing_generation_jobs still callable by clients';
  end if;
end $$;

commit;
