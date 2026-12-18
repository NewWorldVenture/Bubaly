-- ── The family OS runs behind a family switch (20261218150000) ──────────────
--
-- Companion to 20261218150000_family_os_runs_behind_a_family_switch. Asserts,
-- as each member's own session under RLS (`role authenticated` and the JWT
-- claims PostgREST sets):
--
--   NO WRITES  a parent, an adult and a child cannot insert, update or delete
--              any family OS row: the server writes them with the service role
--              after lib/family-os/policy.ts has authorized the member;
--   READS      settings: every member; a member bot: managers and the member
--              it serves; a workflow, its approval and its event link:
--              managers and the members it names; a notification: managers
--              and its recipient; audit: managers only;
--   NOTHING    another family's parent reads nothing of this family (only the
--              one workflow of their own); anon reads nothing at all.
--
-- And, as the table owner (what the service role does):
--   * a row that names a member of another family is refused (23514);
--   * an approval or notification linked to another family's workflow is
--     refused, and so is an event link to another family's event;
--   * a row cannot be moved to another family;
--   * a decided approval must say when; an approved one, by whom and which time;
--   * one event link per workflow, so a replayed approval cannot write twice;
--   * the switch starts off.
--
--   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=bubaly \
--     psql -v ON_ERROR_STOP=1 -f docs/audit/family-os-runs-behind-a-family-switch-check.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000f051', 'fos-parent@example.com'),
  ('00000000-0000-4000-8000-00000000f052', 'fos-adult@example.com'),
  ('00000000-0000-4000-8000-00000000f053', 'fos-child@example.com'),
  ('00000000-0000-4000-8000-00000000f054', 'fos-other@example.com')
on conflict do nothing;

insert into public.families (id, name, created_by) values
  ('00000000-0000-4000-8000-00000000f0f1', 'Family OS House', '00000000-0000-4000-8000-00000000f051'),
  ('00000000-0000-4000-8000-00000000f0f2', 'Other House',     '00000000-0000-4000-8000-00000000f054')
on conflict do nothing;
-- handle_new_family made the owners' rows; give them fixed ids.
update public.family_members set id = '00000000-0000-4000-8000-00000000f0a1', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000f0f1' and user_id = '00000000-0000-4000-8000-00000000f051';
update public.family_members set id = '00000000-0000-4000-8000-00000000f0a4', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000f0f2' and user_id = '00000000-0000-4000-8000-00000000f054';
insert into public.family_members (id, family_id, user_id, display_name, role, is_active) values
  ('00000000-0000-4000-8000-00000000f0a2', '00000000-0000-4000-8000-00000000f0f1', '00000000-0000-4000-8000-00000000f052', 'Adult', 'adult', true),
  ('00000000-0000-4000-8000-00000000f0a3', '00000000-0000-4000-8000-00000000f0f1', '00000000-0000-4000-8000-00000000f053', 'Child', 'child', true)
on conflict do nothing;

do $$
declare
  fam    constant uuid := '00000000-0000-4000-8000-00000000f0f1';
  other  constant uuid := '00000000-0000-4000-8000-00000000f0f2';
  parent constant uuid := '00000000-0000-4000-8000-00000000f0a1';
  adult  constant uuid := '00000000-0000-4000-8000-00000000f0a2';
  child  constant uuid := '00000000-0000-4000-8000-00000000f0a3';
  stranger constant uuid := '00000000-0000-4000-8000-00000000f0a4';
  u_parent constant uuid := '00000000-0000-4000-8000-00000000f051';
  u_adult  constant uuid := '00000000-0000-4000-8000-00000000f052';
  u_child  constant uuid := '00000000-0000-4000-8000-00000000f053';
  u_other  constant uuid := '00000000-0000-4000-8000-00000000f054';
  wf     constant uuid := '00000000-0000-4000-8000-00000000f0c1';
  wf2    constant uuid := '00000000-0000-4000-8000-00000000f0c2';
  wf_other constant uuid := '00000000-0000-4000-8000-00000000f0c3';
  ev     constant uuid := '00000000-0000-4000-8000-00000000f0e1';
  ev2    constant uuid := '00000000-0000-4000-8000-00000000f0e2';
  ev_other constant uuid := '00000000-0000-4000-8000-00000000f0e3';
  failures text[] := '{}';
  n int;
  sess record;
  t text;
begin
  -- ── fixtures, as the owner (the service role's path) ──
  insert into public.family_os_settings (family_id) values (fam);
  if (select enabled from public.family_os_settings where family_id = fam) then
    failures := array_append(failures, 'the family OS switch starts ON; it must start off');
  end if;
  -- 20261218174500 gives every member a bot when they join, inside their
  -- role's limits (a child's starts at observe); keep this fixture's names.
  insert into public.family_os_member_bots (family_id, member_id, display_name, permission_level) values
    (fam, parent, 'Parent''s Bubaly', 'draft'), (fam, adult, 'Adult''s Bubaly', 'draft'), (fam, child, 'Child''s Bubaly', 'observe')
  on conflict (member_id) do update set display_name = excluded.display_name;
  -- wf: the adult asks, for the two grown-ups. wf2: the parent asks, for the parent and the child.
  insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, attendee_member_ids, state)
    values (wf, fam, 'schedule_family_event', 'Schedule a family dinner next Friday', adult, array[parent, adult], 'awaiting_approval'),
           (wf2, fam, 'schedule_family_event', 'Schedule a pancake breakfast', parent, array[parent, child], 'completed');
  insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, state)
    values (wf_other, other, 'schedule_family_event', 'Other house dinner', stranger, 'received');
  insert into public.family_os_approvals (family_id, workflow_id, title, summary, requested_by_member_id, attendee_member_ids, approver_member_ids, options, expires_at)
    values (fam, wf, 'Family dinner', 'Pick a time', adult, array[parent, adult], array[parent, adult],
            '[{"startsAt":"2026-12-25T22:30:00Z","endsAt":"2026-12-26T00:00:00Z","label":"5:30 PM"}]', now() + interval '2 days');
  insert into public.calendar_events (id, family_id, title, starts_at, ends_at) values
    (ev, fam, 'Family dinner', '2026-12-25T22:30:00Z', '2026-12-26T00:00:00Z'),
    (ev2, fam, 'Pancake breakfast', '2026-12-26T22:30:00Z', '2026-12-27T00:00:00Z'),
    (ev_other, other, 'Other dinner', '2026-12-25T22:30:00Z', '2026-12-26T00:00:00Z');
  insert into public.family_os_event_links (event_id, family_id, workflow_id, attendee_member_ids)
    values (ev, fam, wf, array[parent, adult]), (ev2, fam, wf2, array[parent, child]);
  insert into public.family_os_notifications (family_id, workflow_id, to_member_id, body)
    values (fam, wf, adult, 'Dinner is on the calendar.');
  insert into public.family_os_audit (family_id, at, actor, action, target) values (fam, now(), 'bubaly', 'event_created', 'Family dinner');

  -- ── the database's own family checks ──
  begin
    insert into public.family_os_member_bots (family_id, member_id, display_name) values (fam, stranger, 'Not ours');
    failures := array_append(failures, 'a member bot was written for a member of another family');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_workflows (family_id, kind, request_text, requested_by_member_id, attendee_member_ids, state)
      values (fam, 'schedule_family_event', 'x', adult, array[stranger], 'received');
    failures := array_append(failures, 'a workflow named an attendee from another family');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_approvals (family_id, workflow_id, title, summary, requested_by_member_id, approver_member_ids, options, expires_at)
      values (fam, wf2, 't', 's', adult, array[parent, stranger], '[{"label":"x"}]', now() + interval '1 day');
    failures := array_append(failures, 'an approval named an approver from another family');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_approvals (family_id, workflow_id, title, summary, requested_by_member_id, approver_member_ids, options, expires_at)
      values (fam, wf_other, 't', 's', adult, array[parent], '[{"label":"x"}]', now());
    failures := array_append(failures, 'an approval linked to another family''s workflow');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_event_links (event_id, family_id, workflow_id) values (ev_other, fam, wf2);
    failures := array_append(failures, 'an event link named another family''s calendar event');
  exception when check_violation or unique_violation then null; end;
  begin
    insert into public.family_os_notifications (family_id, workflow_id, to_member_id, body) values (fam, wf, stranger, 'hi');
    failures := array_append(failures, 'a notification was written to a member of another family');
  exception when check_violation then null; end;
  begin
    update public.family_os_workflows set family_id = other where id = wf2;
    failures := array_append(failures, 'a workflow was moved to another family');
  exception when check_violation then null; end;
  begin
    update public.family_os_approvals set status = 'approved' where workflow_id = wf;
    failures := array_append(failures, 'an approval was approved without saying when, by whom or which time');
  exception when check_violation then null; end;
  begin
    insert into public.calendar_events (id, family_id, title, starts_at) values ('00000000-0000-4000-8000-00000000f0e4', fam, 'Again', now());
    insert into public.family_os_event_links (event_id, family_id, workflow_id) values ('00000000-0000-4000-8000-00000000f0e4', fam, wf);
    failures := array_append(failures, 'one workflow linked two calendar events (a replayed approval could write twice)');
  exception when unique_violation then null; end;

  -- ── reads and writes as each member ──
  for sess in
    select * from (values
      ('parent', u_parent, 1, 3, 2, 1, 2, 1, 1),
      ('adult',  u_adult,  1, 3, 2, 1, 2, 1, 1),
      ('child',  u_child,  1, 1, 1, 0, 1, 0, 0),
      ('other family''s parent', u_other, 0, 0, 1, 0, 0, 0, 0)  -- only their own household's workflow
    ) as v(who, uid, settings, bots, workflows, approvals, links, notes, audit)
  loop
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', sess.uid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', sess.uid, 'role', 'authenticated')::text, true);

    select count(*) into n from public.family_os_settings;
    if n <> sess.settings then failures := array_append(failures, format('%s reads %s settings rows, expected %s', sess.who, n, sess.settings)); end if;
    -- This household's bots only: since 20261218174500 every member, the other
    -- household's parent included, has a bot of their own in their own family.
    select count(*) into n from public.family_os_member_bots where family_id = fam;
    if n <> sess.bots then failures := array_append(failures, format('%s reads %s member bots, expected %s', sess.who, n, sess.bots)); end if;
    select count(*) into n from public.family_os_workflows;
    if n <> sess.workflows then failures := array_append(failures, format('%s reads %s workflows, expected %s', sess.who, n, sess.workflows)); end if;
    select count(*) into n from public.family_os_approvals;
    if n <> sess.approvals then failures := array_append(failures, format('%s reads %s approvals, expected %s', sess.who, n, sess.approvals)); end if;
    select count(*) into n from public.family_os_event_links;
    if n <> sess.links then failures := array_append(failures, format('%s reads %s event links, expected %s', sess.who, n, sess.links)); end if;
    select count(*) into n from public.family_os_notifications;
    if n <> sess.notes then failures := array_append(failures, format('%s reads %s notifications, expected %s', sess.who, n, sess.notes)); end if;
    select count(*) into n from public.family_os_audit;
    if n <> sess.audit then failures := array_append(failures, format('%s reads %s audit rows, expected %s', sess.who, n, sess.audit)); end if;

    foreach t in array array['family_os_settings','family_os_member_bots','family_os_workflows','family_os_approvals',
                              'family_os_event_links','family_os_notifications','family_os_audit'] loop
      begin
        execute format('delete from public.%I', t);
        failures := array_append(failures, format('%s may delete from %s', sess.who, t));
      exception when insufficient_privilege then null; end;
      begin
        execute format('update public.%I set family_id = family_id', t);
        failures := array_append(failures, format('%s may update %s', sess.who, t));
      exception when insufficient_privilege then null; end;
    end loop;
    begin
      insert into public.family_os_settings (family_id, enabled) values (other, true);
      failures := array_append(failures, format('%s may turn a family''s switch on directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      insert into public.family_os_member_bots (family_id, member_id, display_name, share_free_busy)
        values (fam, child, 'Forged', true);
      failures := array_append(failures, format('%s may write a member bot directly', sess.who));
    exception when insufficient_privilege or unique_violation then null; end;

    perform set_config('role', 'postgres', true);
  end loop;

  -- anon reads nothing
  perform set_config('role', 'anon', true);
  foreach t in array array['family_os_settings','family_os_member_bots','family_os_workflows','family_os_approvals',
                            'family_os_event_links','family_os_notifications','family_os_audit'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      failures := array_append(failures, format('anon may read %s', t));
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('role', 'postgres', true);

  if cardinality(failures) > 0 then
    raise exception E'the family OS boundary does not hold:\n  - %', array_to_string(failures, E'\n  - ');
  end if;
  raise notice 'family OS boundary holds';
end $$;

rollback;
