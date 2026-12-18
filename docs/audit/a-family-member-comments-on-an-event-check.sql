-- A family member comments on an event as themselves (20261218214500).
--
-- Every attempt runs as the session PostgREST would give that person. Judged on
-- row counts and on the error raised, both directions:
--
--   lands      a child's own comment; a guest READS the family's comments;
--              the author deletes their own; a parent and an adult delete
--              anyone's; deleting the event takes its comments with it.
--   refused    a teen commenting as a sibling, or as another account; a guest
--              commenting; another family's parent writing into this family,
--              or pointing their own family's comment at this family's event;
--              an empty or over-long comment; any edit; a teen deleting a
--              sibling's comment; another family reading any of them.
\set ON_ERROR_STOP on
set client_min_messages = warning;

do $probe$
declare
  fam  uuid := '00000000-0000-4000-8000-0000000e7c01';
  oth  uuid := '00000000-0000-4000-8000-0000000e7c02';
  uP uuid := '00000000-0000-4000-8000-0000000e7c0a';
  uA uuid := '00000000-0000-4000-8000-0000000e7c0b';
  uT uuid := '00000000-0000-4000-8000-0000000e7c0c';
  uC uuid := '00000000-0000-4000-8000-0000000e7c0d';
  uG uuid := '00000000-0000-4000-8000-0000000e7c0e';
  uO uuid := '00000000-0000-4000-8000-0000000e7c0f';
  mP uuid; mA uuid; mT uuid; mC uuid; mG uuid; mO uuid;
  ev uuid; ev2 uuid; evO uuid;
  cC uuid; cT uuid; cP uuid;
  n int; failures int := 0;
begin
  delete from public.families where id in (fam, oth);
  insert into auth.users (id, email) values
    (uP, 'ec-parent@example.com'), (uA, 'ec-adult@example.com'), (uT, 'ec-teen@example.com'),
    (uC, 'ec-child@example.com'), (uG, 'ec-guest@example.com'), (uO, 'ec-other@example.com')
    on conflict (id) do nothing;
  insert into public.families (id, name, created_by) values (fam, 'Comment family', uP), (oth, 'Other family', uO);
  -- A new family's creator is made its parent by the families trigger.
  select id into mP from public.family_members where family_id = fam and user_id = uP;
  select id into mO from public.family_members where family_id = oth and user_id = uO;
  if mP is null or mO is null then raise exception 'setup: the families trigger made no parent row'; end if;
  insert into public.family_members (family_id, user_id, display_name, role, is_active) values (fam, uA, 'A', 'adult', true) returning id into mA;
  insert into public.family_members (family_id, user_id, display_name, role, is_active) values (fam, uT, 'T', 'teen', true) returning id into mT;
  insert into public.family_members (family_id, user_id, display_name, role, is_active) values (fam, uC, 'C', 'child', true) returning id into mC;
  insert into public.family_members (family_id, user_id, display_name, role, is_active) values (fam, uG, 'G', 'guest', true) returning id into mG;
  insert into public.calendar_events (family_id, title, starts_at) values (fam, 'Soccer', now() + interval '1 day') returning id into ev;
  insert into public.calendar_events (family_id, title, starts_at) values (fam, 'Recital', now() + interval '2 days') returning id into ev2;
  insert into public.calendar_events (family_id, title, starts_at) values (oth, 'Other practice', now() + interval '1 day') returning id into evO;

  -- ── the child ─────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uC::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uC, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.event_comments (family_id, event_id, author_member_id, author_id, body)
    values (fam, ev, mC, uC, 'Bring shin guards') returning id into cC;
  if cC is null then raise warning 'CONTROL FAILED: a child could not comment as themselves'; failures := failures + 1; end if;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mC, uC, '   ');
    raise warning 'BREACH: an empty comment was stored'; failures := failures + 1;
  exception when check_violation then null;
  end;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mC, uC, repeat('x', 501));
    raise warning 'BREACH: a 501-character comment was stored'; failures := failures + 1;
  exception when check_violation then null;
  end;
  begin
    update public.event_comments set body = 'Edited' where id = cC;
    raise warning 'BREACH: a comment was edited'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- ── the teen ──────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uT::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uT, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mC, uT, 'As my sister');
    raise warning 'BREACH: a teen commented as a sibling'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mT, uP, 'As the parent account');
    raise warning 'BREACH: a teen commented under another account'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  insert into public.event_comments (family_id, event_id, author_member_id, author_id, body)
    values (fam, ev, mT, uT, 'I''ll drive') returning id into cT;
  if cT is null then raise warning 'CONTROL FAILED: a teen could not comment as themselves'; failures := failures + 1; end if;
  delete from public.event_comments where id = cC;
  get diagnostics n = row_count;
  if n <> 0 then raise warning 'BREACH: a teen deleted a sibling''s comment (rows: %)', n; failures := failures + 1; end if;
  select count(*) into n from public.event_comments where event_id = ev;
  if n <> 2 then raise warning 'CONTROL FAILED: a teen reads % of the event''s 2 comments', n; failures := failures + 1; end if;
  reset role;

  -- ── the guest ─────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uG::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uG, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mG, uG, 'Grandma here');
    raise warning 'BREACH: a guest commented'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.event_comments where event_id = ev;
  if n <> 2 then raise warning 'CONTROL FAILED: a guest reads % of the event''s 2 comments', n; failures := failures + 1; end if;
  reset role;

  -- ── another family's parent ───────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', uO::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uO, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.event_comments where family_id = fam;
  if n <> 0 then raise warning 'BREACH: another family reads % comment(s)', n; failures := failures + 1; end if;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (fam, ev, mO, uO, 'Not my family');
    raise warning 'BREACH: another family wrote into this family'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (oth, ev, mO, uO, 'Pointed across');
    raise warning 'BREACH: a comment in one family points at another family''s event'; failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  delete from public.event_comments where family_id = fam;
  get diagnostics n = row_count;
  if n <> 0 then raise warning 'BREACH: another family deleted % comment(s)', n; failures := failures + 1; end if;
  insert into public.event_comments (family_id, event_id, author_member_id, author_id, body) values (oth, evO, mO, uO, 'Our own');
  get diagnostics n = row_count;
  if n <> 1 then raise warning 'CONTROL FAILED: a parent could not comment in their own family'; failures := failures + 1; end if;
  reset role;

  -- ── the child deletes their own; the adult and the parent delete anyone's ─
  perform set_config('request.jwt.claim.sub', uC::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uC, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.event_comments where id = cT;
  get diagnostics n = row_count;
  if n <> 0 then raise warning 'BREACH: a child deleted a sibling''s comment'; failures := failures + 1; end if;
  delete from public.event_comments where id = cC;
  get diagnostics n = row_count;
  if n <> 1 then raise warning 'CONTROL FAILED: a child could not delete their own comment'; failures := failures + 1; end if;
  reset role;

  perform set_config('request.jwt.claim.sub', uA::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uA, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.event_comments where id = cT;
  get diagnostics n = row_count;
  if n <> 1 then raise warning 'CONTROL FAILED: an adult could not delete a teen''s comment'; failures := failures + 1; end if;
  reset role;

  perform set_config('request.jwt.claim.sub', uP::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uP, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.event_comments (family_id, event_id, author_member_id, author_id, body)
    values (fam, ev2, mP, uP, 'Tickets are in my bag') returning id into cP;
  if cP is null then raise warning 'CONTROL FAILED: a parent could not comment'; failures := failures + 1; end if;
  reset role;

  -- Deleting the event takes its comments with it.
  delete from public.calendar_events where id = ev2;
  select count(*) into n from public.event_comments where event_id = ev2;
  if n <> 0 then raise warning 'FAILED: % comment(s) outlived their event', n; failures := failures + 1; end if;

  delete from public.families where id in (fam, oth);
  delete from auth.users where id in (uP, uA, uT, uC, uG, uO);

  if failures > 0 then
    raise exception 'a-family-member-comments-on-an-event-check: % failure(s)', failures;
  end if;
end
$probe$;
