-- ── A child cannot unmark a sensitive memory (20261219001000) ───────────────
--
-- HOLDS: supabase/migrations/20261219001000_a_sensitive_memory_stays_sensitive.sql
--
-- 20261218184500 lets the member a family-wide memory is ABOUT change it, and
-- reads a family memory to every active member, guests included, once
-- is_sensitive is false. Its trigger did not pin is_sensitive, so a child
-- could clear the flag on a sensitive memory about them and expose it to the
-- whole household. 20261219001000 refuses that (42501) unless the caller can
-- manage the family.
--
-- As the real `authenticated` role with a real jwt sub, in a family made here
-- and removed at the end:
--
--   CONTROL  the child CAN rewrite the content of the sensitive memory about
--            them (so the refusal below is the guard's, not RLS or a grant);
--   1.       the child cannot set is_sensitive false on it (42501), and the
--            row is still sensitive afterwards;
--   2.       the guest still cannot read it;
--   3.       the child can still MARK a memory about them as sensitive;
--   4.       a parent CAN unmark a sensitive memory, and the guest then reads
--            it (so 2 is the flag at work, not a read policy that hides all);
--   5.       the service role is not asked (client roles only).
--
-- Without 20261219001000 (20261218184500's trigger body) this file fails on 1
-- with "BREACH: a child unmarked a sensitive memory about them".
\set ON_ERROR_STOP on
set client_min_messages = warning;

do $probe$
declare
  fam uuid := '00000000-0000-4000-8000-0000000a5e01';
  uPar uuid := '00000000-0000-4000-8000-0000000a5e0a';
  uKid uuid := '00000000-0000-4000-8000-0000000a5e0b';
  uGst uuid := '00000000-0000-4000-8000-0000000a5e0c';
  mKid uuid; rKid uuid; rPar uuid; rPlain uuid; rSvc uuid;
  n int; flag boolean; failures int := 0;
begin
  delete from public.families where id = fam;
  insert into auth.users (id, email) values
    (uPar, 'sensitive-parent@example.com'), (uKid, 'sensitive-kid@example.com'),
    (uGst, 'sensitive-guest@example.com')
    on conflict (id) do nothing;
  insert into public.families (id, name, created_by) values (fam, 'Sensitive memory family', uPar);
  -- on_family_created files the creator as a parent; re-assert it.
  update public.family_members set role = 'parent', is_active = true
   where family_id = fam and user_id = uPar;
  insert into public.family_members (family_id, user_id, display_name, role, is_active)
    values (fam, uKid, 'Kid', 'child', true) returning id into mKid;
  insert into public.family_members (family_id, user_id, display_name, role, is_active)
    values (fam, uGst, 'Guest', 'guest', true);

  insert into public.member_memories (family_id, scope, subject_member_id, category, content, is_sensitive, created_by)
    values (fam, 'family', mKid, 'family_shared', 'Kid takes anxiety medication at 8am', true, uPar)
    returning id into rKid;
  insert into public.member_memories (family_id, scope, subject_member_id, category, content, is_sensitive, created_by)
    values (fam, 'family', mKid, 'family_shared', 'Kid sees the dentist in March', true, uPar)
    returning id into rPar;
  insert into public.member_memories (family_id, scope, subject_member_id, category, content, is_sensitive, created_by)
    values (fam, 'family', mKid, 'family_shared', 'Kid likes pancakes', false, uPar)
    returning id into rPlain;
  insert into public.member_memories (family_id, scope, subject_member_id, category, content, is_sensitive, created_by)
    values (fam, 'family', mKid, 'family_shared', 'Kid has a therapy appointment', true, uPar)
    returning id into rSvc;

  -- ── As the child ─────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uKid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uKid, 'role', 'authenticated')::text, true);
  set local role authenticated;

  update public.member_memories set content = 'Kid takes medication at 8am' where id = rKid;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'UNPROVEN: the child could not change a memory about them at all (rows: %), so no refusal below is attributable', n;
  end if;

  begin
    update public.member_memories set is_sensitive = false where id = rKid;
    get diagnostics n = row_count;
    raise warning 'BREACH: a child unmarked a sensitive memory about them (rows: %)', n;
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;

  update public.member_memories set is_sensitive = true where id = rPlain;
  get diagnostics n = row_count;
  if n <> 1 then
    raise warning 'CONTROL FAILED: the child could not mark a memory about them as sensitive (rows: %)', n;
    failures := failures + 1;
  end if;
  reset role;

  select is_sensitive into flag from public.member_memories where id = rKid;
  if flag is distinct from true then
    raise warning 'BREACH: the sensitive memory about the child is no longer sensitive';
    failures := failures + 1;
  end if;

  -- ── As the guest ─────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uGst::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uGst, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.member_memories where id = rKid;
  if n <> 0 then
    raise warning 'BREACH: a guest reads a sensitive memory about the child';
    failures := failures + 1;
  end if;
  reset role;

  -- ── As the parent ────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uPar::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uPar, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.member_memories set is_sensitive = false where id = rPar;
    get diagnostics n = row_count;
    if n <> 1 then
      raise warning 'CONTROL FAILED: a parent could not unmark a sensitive memory (rows: %)', n;
      failures := failures + 1;
    end if;
  exception when insufficient_privilege then
    raise warning 'CONTROL FAILED: a parent was refused unmarking a sensitive memory: %', sqlerrm;
    failures := failures + 1;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', uGst::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uGst, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.member_memories where id = rPar;
  if n <> 1 then
    raise warning 'CONTROL FAILED: the guest does not read a memory the parent unmarked (rows: %), so 2 proves nothing about the flag', n;
    failures := failures + 1;
  end if;
  reset role;

  -- ── As the service role ──────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin
    update public.member_memories set is_sensitive = false where id = rSvc;
    get diagnostics n = row_count;
    if n <> 1 then
      raise warning 'CONTROL FAILED: the service role could not unmark a sensitive memory (rows: %)', n;
      failures := failures + 1;
    end if;
  exception when insufficient_privilege then
    raise warning 'CONTROL FAILED: the service role was refused: %', sqlerrm;
    failures := failures + 1;
  end;
  reset role;

  delete from public.families where id = fam;
  delete from auth.users where id in (uPar, uKid, uGst);

  if failures > 0 then
    raise exception 'a-child-cannot-unmark-a-sensitive-memory-check: % failure(s)', failures;
  end if;
  raise notice 'a-child-cannot-unmark-a-sensitive-memory-check: PASS';
end
$probe$;
