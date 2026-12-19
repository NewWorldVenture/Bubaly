-- A helper pass is a parent's to make, and only within its kind's ceiling.
-- (20261218162646_helper_passes.sql)
--
-- A babysitter, grandparent, tutor or house sitter gets a time-limited link,
-- not a family membership. The rows behind the link say what a stranger to
-- the account may read about the children, so this probe proves both
-- directions, as each caller's own session, rolled back:
--
--   allowed   a parent creates a babysitter pass for their own child inside the
--             24-hour ceiling (created_by is theirs whatever they send, and a
--             pass cannot be born revoked); an adult does too; a parent extends
--             one inside the ceiling, revokes one (stamped now() and theirs),
--             and answers a helper's question (answered_by is theirs).
--   refused   a 25-hour babysitter pass; a pass naming another family's member
--             or an inactive one; an extension past the ceiling; a teen, a
--             child, a caregiver and a guest of the family reading or creating
--             passes; another family's parent reading, revoking or answering;
--             un-revoking, editing a revoked pass, rewriting the token hash or
--             the helper's own marks; a client inserting events or questions;
--             a manager rewriting the question itself; anon reading anything.
--
-- Rolled back: nothing here outlives the assertion.
\set ON_ERROR_STOP on
set client_min_messages = warning;

begin;

do $probe$
declare
  fam      uuid := '00000000-0000-4000-8000-00000ce1f011';
  other    uuid := '00000000-0000-4000-8000-00000ce1f012';
  parent   uuid := '00000000-0000-4000-8000-00000ce1f001';
  adult    uuid := '00000000-0000-4000-8000-00000ce1f002';
  teen     uuid := '00000000-0000-4000-8000-00000ce1f003';
  child    uuid := '00000000-0000-4000-8000-00000ce1f004';
  carer    uuid := '00000000-0000-4000-8000-00000ce1f005';
  guest    uuid := '00000000-0000-4000-8000-00000ce1f006';
  oparent  uuid := '00000000-0000-4000-8000-00000ce1f007';
  kid      uuid;   -- managed child of fam, no login
  gone     uuid;   -- removed child of fam
  okid     uuid;   -- child of the other family
  pass     uuid;
  pass2    uuid;
  q        uuid;
  who      uuid;
  label    text;
  n        int;
  r        record;
  failures int := 0;
begin
  if to_regclass('public.helper_passes') is null then
    raise exception 'helper_passes is missing: 20261218162646_helper_passes.sql has not been applied';
  end if;

  -- ── fixtures, as the server ──────────────────────────────────────────────
  insert into auth.users (id, email) values
    (parent, 'helperpass-parent@example.test'), (adult, 'helperpass-adult@example.test'),
    (teen, 'helperpass-teen@example.test'), (child, 'helperpass-child@example.test'),
    (carer, 'helperpass-carer@example.test'), (guest, 'helperpass-guest@example.test'),
    (oparent, 'helperpass-oparent@example.test')
  on conflict (id) do nothing;
  insert into public.families (id, name, created_by) values
    (fam, 'Helper pass family', parent), (other, 'Helper pass other family', oparent)
  on conflict (id) do nothing;
  insert into public.family_members (family_id, user_id, display_name, role, is_active) values
    (fam, parent, 'Parent', 'parent', true), (fam, adult, 'Adult', 'adult', true),
    (fam, teen, 'Teen', 'teen', true), (fam, child, 'Child', 'child', true),
    (fam, carer, 'Carer', 'caregiver', true), (fam, guest, 'Grandma', 'guest', true),
    (other, oparent, 'Other parent', 'parent', true)
  on conflict (family_id, user_id) do update set role = excluded.role, is_active = true;
  insert into public.family_members (family_id, user_id, display_name, role, is_active)
    values (fam, null, 'Kid', 'child', true) returning id into kid;
  insert into public.family_members (family_id, user_id, display_name, role, is_active)
    values (fam, null, 'Gone', 'child', false) returning id into gone;
  insert into public.family_members (family_id, user_id, display_name, role, is_active)
    values (other, null, 'Other kid', 'child', true) returning id into okid;

  -- ── 1. a parent creates a babysitter pass for their own child ────────────
  perform set_config('request.jwt.claim.sub', parent::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', parent::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.helper_passes
      (family_id, template, helper_name, covered_member_ids, sections, starts_at, ends_at,
       token_hash, created_by, revoked_at, last_opened_at)
    values
      (fam, 'babysitter', 'Maya', array[kid], array['children', 'allergies', 'emergency'],
       now(), now() + interval '5 hours',
       encode(sha256(convert_to('helperpass-probe-1', 'UTF8')), 'hex'),
       oparent, now(), now())
    returning id into pass;
  exception when others then
    raise warning 'CONTROL FAILED: a parent cannot create a 5-hour babysitter pass for their own child (% %)', sqlstate, sqlerrm;
    failures := failures + 1;
  end;
  reset role;

  if pass is not null then
    select created_by, revoked_at, last_opened_at into r from public.helper_passes where id = pass;
    if r.created_by is distinct from parent then
      raise warning 'BREACH: a pass records created_by % although the parent made it', r.created_by;
      failures := failures + 1;
    end if;
    if r.revoked_at is not null or r.last_opened_at is not null then
      raise warning 'BREACH: a client set the server-only marks on insert (revoked_at %, last_opened_at %)', r.revoked_at, r.last_opened_at;
      failures := failures + 1;
    end if;
  end if;

  -- an adult of the family can too
  perform set_config('request.jwt.claim.sub', adult::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', adult::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.helper_passes (family_id, template, helper_name, covered_member_ids, starts_at, ends_at, token_hash)
    values (fam, 'tutor', 'Mr Lee', array[kid], now(), now() + interval '90 minutes',
            encode(sha256(convert_to('helperpass-probe-2', 'UTF8')), 'hex'))
    returning id into pass2;
  exception when others then
    raise warning 'CONTROL FAILED: an adult cannot create a 90-minute tutor pass (% %)', sqlstate, sqlerrm;
    failures := failures + 1;
  end;
  reset role;

  -- ── 2. refused creations, as the parent ──────────────────────────────────
  perform set_config('request.jwt.claim.sub', parent::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', parent::text, 'role', 'authenticated')::text, true);
  foreach label in array array['25-hour babysitter', '5-hour tutor', 'another familys child',
                               'removed child', 'already ended', '31-day house sitter'] loop
    set local role authenticated;
    begin
      insert into public.helper_passes (family_id, template, helper_name, covered_member_ids, starts_at, ends_at, token_hash)
      values (fam,
              case label when '5-hour tutor' then 'tutor' when '31-day house sitter' then 'house_sitter' else 'babysitter' end,
              'Refused',
              case label when 'another familys child' then array[okid] when 'removed child' then array[gone] else array[kid] end,
              case label when 'already ended' then now() - interval '3 hours' else now() end,
              case label
                when '25-hour babysitter' then now() + interval '25 hours'
                when '5-hour tutor' then now() + interval '5 hours'
                when 'already ended' then now() - interval '1 hour'
                when '31-day house sitter' then now() + interval '31 days'
                else now() + interval '4 hours' end,
              encode(sha256(convert_to('helperpass-refused-' || label, 'UTF8')), 'hex'));
      raise warning 'BREACH: a parent created a pass that should be refused: %', label;
      failures := failures + 1;
    exception
      when insufficient_privilege or check_violation then null; -- refused, as it should be
    end;
    reset role;
  end loop;

  -- ── 3. the rest of the household neither reads nor creates passes ───────
  foreach who in array array[teen, child, carer, guest, oparent] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', who::text, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.helper_passes where family_id = fam;
    if n <> 0 then
      raise warning 'BREACH: % reads % of the family''s helper passes', who, n;
      failures := failures + 1;
    end if;
    select count(*) into n from public.helper_pass_events where family_id = fam;
    if n <> 0 then
      raise warning 'BREACH: % reads the family''s helper pass log', who;
      failures := failures + 1;
    end if;
    begin
      insert into public.helper_passes (family_id, template, helper_name, covered_member_ids, starts_at, ends_at, token_hash)
      values (fam, 'babysitter', 'Not mine to make', array[kid], now(), now() + interval '2 hours',
              encode(sha256(convert_to('helperpass-nonmanager-' || who::text, 'UTF8')), 'hex'));
      raise warning 'BREACH: % created a helper pass for the family', who;
      failures := failures + 1;
    exception when insufficient_privilege then null;
    end;
    update public.helper_passes set revoked_at = now(), helper_name = 'hijacked' where id = pass;
    get diagnostics n = row_count;
    if n <> 0 then
      raise warning 'BREACH: % revoked or renamed the family''s pass', who;
      failures := failures + 1;
    end if;
    reset role;
  end loop;

  -- ── 4. server-written log and question, then client writes to them ───────
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  insert into public.helper_pass_events (pass_id, kind, topic) values (pass, 'opened', null);
  insert into public.helper_pass_questions (pass_id, question) values (pass, 'Can Kid have a cookie after dinner?')
    returning id into q;
  begin
    insert into public.helper_pass_events (pass_id, family_id, kind) values (pass, other, 'note');
    raise warning 'BREACH: an event was filed under another family than its pass''s';
    failures := failures + 1;
  exception when check_violation then null;
  end;

  perform set_config('request.jwt.claim.sub', parent::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', parent::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.helper_pass_events where pass_id = pass;
  if n <> 1 then
    raise warning 'CONTROL FAILED: the parent reads % events of their own pass, expected 1', n;
    failures := failures + 1;
  end if;
  begin
    insert into public.helper_pass_events (pass_id, family_id, kind) values (pass, fam, 'note');
    raise warning 'BREACH: a client inserted a helper pass event';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.helper_pass_questions (pass_id, family_id, question) values (pass, fam, 'forged');
    raise warning 'BREACH: a client inserted a helper question';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.helper_pass_events where pass_id = pass;
    get diagnostics n = row_count;
    if n <> 0 then
      raise warning 'BREACH: a client deleted the helper pass log';
      failures := failures + 1;
    end if;
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.helper_passes where id = pass;
    get diagnostics n = row_count;
    if n <> 0 then
      raise warning 'BREACH: a client deleted a helper pass (a parent revokes it; the log stays)';
      failures := failures + 1;
    end if;
  exception when insufficient_privilege then null;
  end;

  -- the manager answers; the answer is stamped theirs
  begin
    update public.helper_pass_questions set answer = 'One, after teeth.', answered_by = oparent where id = q;
  exception when others then
    raise warning 'CONTROL FAILED: the parent cannot answer a helper''s question (% %)', sqlstate, sqlerrm;
    failures := failures + 1;
  end;
  begin
    update public.helper_pass_questions set question = 'rewritten' where id = q;
    raise warning 'BREACH: a client rewrote the helper''s question';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  reset role;
  select answer, answered_by, answered_at into r from public.helper_pass_questions where id = q;
  if r.answer is distinct from 'One, after teeth.' or r.answered_by is distinct from parent or r.answered_at is null then
    raise warning 'BREACH: the answer reads % by % at %, expected the parent''s, stamped now', r.answer, r.answered_by, r.answered_at;
    failures := failures + 1;
  end if;

  -- nobody outside the managers answers
  foreach who in array array[teen, guest, oparent] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', who::text, 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.helper_pass_questions set answer = 'Sure, have five' where id = q;
    get diagnostics n = row_count;
    if n <> 0 then
      raise warning 'BREACH: % answered the family''s helper question', who;
      failures := failures + 1;
    end if;
    reset role;
  end loop;

  -- ── 5. edits: extend inside the ceiling, never past it; frozen columns ───
  perform set_config('request.jwt.claim.sub', parent::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', parent::text, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.helper_passes set ends_at = starts_at + interval '23 hours' where id = pass;
  exception when others then
    raise warning 'CONTROL FAILED: the parent cannot extend a babysitter pass to 23 hours (% %)', sqlstate, sqlerrm;
    failures := failures + 1;
  end;
  begin
    update public.helper_passes set ends_at = starts_at + interval '25 hours' where id = pass;
    raise warning 'BREACH: a babysitter pass was extended past 24 hours';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.helper_passes set token_hash = repeat('a', 64) where id = pass;
    raise warning 'BREACH: a client rewrote a pass''s token hash';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.helper_passes set last_opened_at = now() where id = pass;
    raise warning 'BREACH: a client set when the helper opened the pass';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.helper_passes set template = 'house_sitter' where id = pass;
    raise warning 'BREACH: a client changed a pass''s kind';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.helper_passes set covered_member_ids = array[kid, okid] where id = pass;
    raise warning 'BREACH: a pass was widened to another family''s child';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;

  -- revoke: one way, stamped now() and the caller's
  begin
    update public.helper_passes set revoked_at = '2000-01-01', revoked_by = oparent where id = pass;
  exception when others then
    raise warning 'CONTROL FAILED: the parent cannot revoke their pass (% %)', sqlstate, sqlerrm;
    failures := failures + 1;
  end;
  begin
    update public.helper_passes set revoked_at = null, revoked_by = null where id = pass;
    raise warning 'BREACH: a client un-revoked a pass';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.helper_passes set ends_at = ends_at + interval '1 minute' where id = pass;
    raise warning 'BREACH: a client edited a revoked pass';
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  reset role;
  select revoked_at, revoked_by into r from public.helper_passes where id = pass;
  if r.revoked_at is distinct from now() or r.revoked_by is distinct from parent then
    raise warning 'BREACH: the revoke reads % by %, expected now() by the parent', r.revoked_at, r.revoked_by;
    failures := failures + 1;
  end if;

  -- the server still rotates a link and records an open (the guards are clients' only)
  update public.helper_passes set token_hash = repeat('b', 64), last_opened_at = now() where id = pass2;
  get diagnostics n = row_count;
  if n <> 1 then
    raise warning 'CONTROL FAILED: the server cannot rotate a pass link';
    failures := failures + 1;
  end if;

  -- ── 6. anon reads nothing ────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
  begin
    select count(*) into n from public.helper_passes;
    raise warning 'BREACH: anon can select from helper_passes (% rows visible)', n;
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.helper_pass_questions;
    raise warning 'BREACH: anon can select from helper_pass_questions (% rows visible)', n;
    failures := failures + 1;
  exception when insufficient_privilege then null;
  end;
  reset role;

  if failures > 0 then
    raise exception 'helper passes are not a parent''s alone: % finding(s)', failures;
  end if;
  raise notice 'OK: a parent or adult makes, extends and revokes a helper pass inside its kind''s ceiling for their own children only; a revoke is one-way and theirs; teens, children, caregivers, guests, another family and anon read and write none of it; the log and the questions are the server''s to file and the managers'' to read and answer.';
end
$probe$;

rollback;
