-- ── Bots talk only through the Chief of Staff (20261218190000) ──────────────
--
-- Companion to 20261218190000_family_os_bots_talk_only_through_the_chief_of_staff.
-- Asserts, as the table owner (what the service role does):
--   * an edge other than the four (member_to_bot, bot_to_member, bot_to_chief,
--     chief_to_bot) is refused, bot_to_bot included;
--   * a message naming a member of another family, or linked to another
--     family's workflow, is refused (23514);
--   * a sent message cannot be changed or moved to another family;
-- and, as each member's own session under RLS:
--   * a person's own conversation with their bot is read by them alone, not
--     by the parents, the other adult or another family;
--   * what passes between a bot and the Chief of Staff is read by that member
--     and the managers, and by no other member;
--   * no member writes, changes or deletes a message; anon reads nothing.
-- A negative control widens the select policy and checks that the probe sees it.
--
--   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=bubaly \
--     psql -v ON_ERROR_STOP=1 -f docs/audit/family-os-bots-talk-only-through-the-chief-of-staff-check.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000f151', 'fosm-parent@example.com'),
  ('00000000-0000-4000-8000-00000000f152', 'fosm-adult@example.com'),
  ('00000000-0000-4000-8000-00000000f153', 'fosm-child@example.com'),
  ('00000000-0000-4000-8000-00000000f154', 'fosm-other@example.com')
on conflict do nothing;

insert into public.families (id, name, created_by) values
  ('00000000-0000-4000-8000-00000000f1f1', 'Hub House',   '00000000-0000-4000-8000-00000000f151'),
  ('00000000-0000-4000-8000-00000000f1f2', 'Other Hub',   '00000000-0000-4000-8000-00000000f154')
on conflict do nothing;
update public.family_members set id = '00000000-0000-4000-8000-00000000f1a1', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000f1f1' and user_id = '00000000-0000-4000-8000-00000000f151';
update public.family_members set id = '00000000-0000-4000-8000-00000000f1a4', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000f1f2' and user_id = '00000000-0000-4000-8000-00000000f154';
insert into public.family_members (id, family_id, user_id, display_name, role, is_active) values
  ('00000000-0000-4000-8000-00000000f1a2', '00000000-0000-4000-8000-00000000f1f1', '00000000-0000-4000-8000-00000000f152', 'Adult', 'adult', true),
  ('00000000-0000-4000-8000-00000000f1a3', '00000000-0000-4000-8000-00000000f1f1', '00000000-0000-4000-8000-00000000f153', 'Child', 'child', true)
on conflict do nothing;

do $$
declare
  fam    constant uuid := '00000000-0000-4000-8000-00000000f1f1';
  other  constant uuid := '00000000-0000-4000-8000-00000000f1f2';
  parent constant uuid := '00000000-0000-4000-8000-00000000f1a1';
  adult  constant uuid := '00000000-0000-4000-8000-00000000f1a2';
  child  constant uuid := '00000000-0000-4000-8000-00000000f1a3';
  stranger constant uuid := '00000000-0000-4000-8000-00000000f1a4';
  u_parent constant uuid := '00000000-0000-4000-8000-00000000f151';
  u_adult  constant uuid := '00000000-0000-4000-8000-00000000f152';
  u_child  constant uuid := '00000000-0000-4000-8000-00000000f153';
  u_other  constant uuid := '00000000-0000-4000-8000-00000000f154';
  wf       constant uuid := '00000000-0000-4000-8000-00000000f1c1';
  wf_other constant uuid := '00000000-0000-4000-8000-00000000f1c2';
  msg uuid;
  failures text[] := '{}';
  n int;
  sess record;
  widened boolean;
begin
  insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, attendee_member_ids, state)
    values (wf, fam, 'schedule_family_event', 'Dinner Friday', child, array[parent, adult, child], 'received'),
           (wf_other, other, 'schedule_family_event', 'Lunch', stranger, array[stranger], 'received');

  -- The child's private talk with their bot (2), their bot's report up (1),
  -- and the Chief of Staff's question down to the parent's bot (1).
  insert into public.family_os_messages (family_id, member_id, edge, workflow_id, body) values
    (fam, child, 'member_to_bot', wf, 'Can we have a family dinner Friday?'),
    (fam, child, 'bot_to_member', wf, 'I asked Bubaly. A parent will pick a time.'),
    (fam, child, 'bot_to_chief',  wf, 'The child asks for a family dinner on Friday.'),
    (fam, parent, 'chief_to_bot', wf, 'When is your owner busy on Friday evening?');
  insert into public.family_os_messages (family_id, member_id, edge, body)
    values (other, stranger, 'member_to_bot', 'Other family, private');

  -- ── shape ──
  begin
    insert into public.family_os_messages (family_id, member_id, edge, body) values (fam, adult, 'bot_to_bot', 'Hi other bot');
    failures := array_append(failures, 'a bot_to_bot message was stored');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_messages (family_id, member_id, edge, body) values (fam, stranger, 'bot_to_chief', 'From outside');
    failures := array_append(failures, 'a message naming another family''s member was stored');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_messages (family_id, member_id, edge, workflow_id, body) values (fam, adult, 'chief_to_bot', wf_other, 'Wrong workflow');
    failures := array_append(failures, 'a message linked to another family''s workflow was stored');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_messages (family_id, member_id, edge, body) values (fam, adult, 'chief_to_bot', '');
    failures := array_append(failures, 'an empty message was stored');
  exception when check_violation then null; end;
  select id into msg from public.family_os_messages where family_id = fam and edge = 'chief_to_bot' limit 1;
  begin
    update public.family_os_messages set body = 'Changed' where id = msg;
    failures := array_append(failures, 'a sent message was changed');
  exception when check_violation then null; end;
  begin
    update public.family_os_messages set family_id = other where id = msg;
    failures := array_append(failures, 'a sent message moved to another family');
  exception when check_violation then null; end;

  -- ── reads and writes, as each member ──
  for sess in
    select * from (values
      ('child (the bot''s owner)', u_child,  3),   -- their three, not the question to the parent's bot
      ('parent',                    u_parent, 2),   -- the child's report up + the question to their own bot
      ('adult (a manager)',         u_adult,  2),   -- the same two hub messages; nothing private
      ('other family''s parent',    u_other,  1)    -- only their own
    ) as v(who, uid, expected)
  loop
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', sess.uid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', sess.uid, 'role', 'authenticated')::text, true);

    select count(*) into n from public.family_os_messages;
    if n <> sess.expected then
      failures := array_append(failures, format('%s reads %s messages, expected %s', sess.who, n, sess.expected));
    end if;
    if sess.uid <> u_child then
      select count(*) into n from public.family_os_messages where member_id = child and edge in ('member_to_bot', 'bot_to_member');
      if n <> 0 then failures := array_append(failures, format('%s reads the child''s private talk with their bot', sess.who)); end if;
    end if;
    begin
      insert into public.family_os_messages (family_id, member_id, edge, body) values (fam, child, 'bot_to_chief', 'Forged');
      failures := array_append(failures, format('%s may write a message directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      delete from public.family_os_messages;
      failures := array_append(failures, format('%s may delete messages', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      update public.family_os_messages set body = body;
      failures := array_append(failures, format('%s may update messages', sess.who));
    exception when insufficient_privilege then null; end;
    perform set_config('role', 'postgres', true);
  end loop;

  perform set_config('role', 'anon', true);
  begin
    select count(*) into n from public.family_os_messages;
    failures := array_append(failures, 'anon may read messages');
  exception when insufficient_privilege then null; end;
  perform set_config('role', 'postgres', true);

  -- ── negative control: a policy that lets managers read private talk is caught ──
  alter policy family_os_messages_select on public.family_os_messages
    using (public.is_self_member(member_id) or public.can_manage_family(family_id));
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', u_adult::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u_adult, 'role', 'authenticated')::text, true);
  select count(*) > 0 into widened from public.family_os_messages where member_id = child and edge = 'member_to_bot';
  perform set_config('role', 'postgres', true);
  if not widened then
    failures := array_append(failures, 'negative control: a widened policy went unnoticed, so the read checks prove nothing');
  end if;

  if cardinality(failures) > 0 then
    raise exception E'bots do not talk only through the Chief of Staff:\n  - %', array_to_string(failures, E'\n  - ');
  end if;
  raise notice 'family OS message path holds: four edges only, private talk stays private, hub traffic reaches the member and the managers';
end $$;

rollback;
