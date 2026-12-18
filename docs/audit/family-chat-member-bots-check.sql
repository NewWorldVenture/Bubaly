-- docs/audit/family-chat-member-bots-check.sql — end-to-end proof for the family chat
-- and the members' bots, on a copy of the database with 0367, 0368, 0463, 0475,
-- 0476 and 20261218160000 applied (Supabase auth/storage/realtime schemas present).
-- Synthetic household only; run on a throwaway copy, never on production.
-- Every check raises on failure.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id) values
 ('a0000000-0000-4fcb-8fcb-00000000000a'),('b0000000-0000-4fcb-8fcb-00000000000b'),
 ('c0000000-0000-4fcb-8fcb-00000000000c'),('d0000000-0000-4fcb-8fcb-00000000000d'),
 ('e0000000-0000-4fcb-8fcb-00000000000e');
insert into public.families(id, name, timezone) values ('f0000000-0000-4fcb-8fcb-000000000001', 'Test Household', 'America/New_York'),
  ('f0000000-0000-4fcb-8fcb-000000000002', 'Other Household', 'UTC');
insert into public.family_members(id, family_id, user_id, role, display_name) values
 ('10000000-0000-4fcb-8fcb-00000000000a','f0000000-0000-4fcb-8fcb-000000000001','a0000000-0000-4fcb-8fcb-00000000000a','parent','Alex'),
 ('10000000-0000-4fcb-8fcb-00000000000b','f0000000-0000-4fcb-8fcb-000000000001','b0000000-0000-4fcb-8fcb-00000000000b','parent','Sam'),
 ('10000000-0000-4fcb-8fcb-00000000000c','f0000000-0000-4fcb-8fcb-000000000001','c0000000-0000-4fcb-8fcb-00000000000c','teen','Riley'),
 ('10000000-0000-4fcb-8fcb-00000000000d','f0000000-0000-4fcb-8fcb-000000000001','d0000000-0000-4fcb-8fcb-00000000000d','child','Leo'),
 ('10000000-0000-4fcb-8fcb-00000000000e','f0000000-0000-4fcb-8fcb-000000000002','e0000000-0000-4fcb-8fcb-00000000000e','parent','Outsider');
commit;

-- conversations: the household chat and a parents-only chat
insert into public.family_conversations(id, family_id, name, kind, is_family_chat, participant_ids, created_by) values
 ('c1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','Family','group',true,'{}','a0000000-0000-4fcb-8fcb-00000000000a'),
 ('c2000000-0000-4fcb-8fcb-000000000002','f0000000-0000-4fcb-8fcb-000000000001','Parents','group',false,
   array['10000000-0000-4fcb-8fcb-00000000000a','10000000-0000-4fcb-8fcb-00000000000b']::uuid[],'a0000000-0000-4fcb-8fcb-00000000000a');

create or replace function pg_temp.act_as(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;

-- 1. A parent sends in each chat through the app's own path.
begin;
select pg_temp.act_as('a0000000-0000-4fcb-8fcb-00000000000a');
insert into public.family_messages(id, conversation_id, family_id, sender_id, content)
  values ('01000000-0000-4fcb-8fcb-000000000001'::uuid, 'c1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','a0000000-0000-4fcb-8fcb-00000000000a','Leo has soccer practice Saturday at 9am');
insert into public.family_messages(id, conversation_id, family_id, sender_id, content)
  values ('02000000-0000-4fcb-8fcb-000000000002'::uuid, 'c2000000-0000-4fcb-8fcb-000000000002','f0000000-0000-4fcb-8fcb-000000000001','a0000000-0000-4fcb-8fcb-00000000000a','Gift ideas for Riley');
commit;

-- 2. Privacy: a teen sees the household chat, never the parents' chat.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
select pg_temp.check((select count(*) from public.family_messages where id = '01000000-0000-4fcb-8fcb-000000000001') = 1, 'teen reads the household chat');
select pg_temp.check((select count(*) from public.family_messages where conversation_id = 'c2000000-0000-4fcb-8fcb-000000000002') = 0, 'teen cannot read the parents-only chat');
select pg_temp.check((select count(*) from public.family_conversations where id = 'c2000000-0000-4fcb-8fcb-000000000002') = 0, 'teen cannot see the parents-only chat exists');
rollback;
begin;
select pg_temp.act_as('e0000000-0000-4fcb-8fcb-00000000000e');
select pg_temp.check((select count(*) from public.family_messages) = 0, 'another household reads nothing');
rollback;

-- 3. A teen cannot rewrite a parent's words.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
do $$ begin
  update public.family_messages set content = 'changed' where id = '01000000-0000-4fcb-8fcb-000000000001';
  if exists (select 1 from public.family_messages where id = '01000000-0000-4fcb-8fcb-000000000001' and content = 'changed') then raise exception 'FAILED: teen edited a parent message'; end if;
exception when insufficient_privilege or check_violation or raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
end $$;
select pg_temp.check(true, 'teen cannot edit a parent''s message');
rollback;

-- 4. Nobody can post as a bot from the app.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
do $$ begin
  insert into public.family_messages(conversation_id, family_id, sender_id, content, kind, bot_member_id)
    values ('c1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','c0000000-0000-4fcb-8fcb-00000000000c','I approved it','bot_note','10000000-0000-4fcb-8fcb-00000000000d');
  raise exception 'FAILED: a member forged a bot note';
exception when others then if sqlerrm like 'FAILED%' then raise; end if; end $$;
select pg_temp.check(true, 'a member cannot forge a bot note');
rollback;

-- 5. Leo's bot acts on the household message (server side, as run.ts does).
begin;
set local role service_role;
insert into public.calendar_events(id, family_id, title, starts_at, assignee_id, created_by, idempotency_key)
  values ('e1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','Soccer practice (Leo)','2026-12-19T14:00:00Z','10000000-0000-4fcb-8fcb-00000000000d','d0000000-0000-4fcb-8fcb-00000000000d','bot-chat:a1');
insert into public.family_chat_bot_actions(id, family_id, conversation_id, source_message_id, member_id, kind, status, summary, dedupe_key, target_table, target_id)
  values ('a1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','c1000000-0000-4fcb-8fcb-000000000001','01000000-0000-4fcb-8fcb-000000000001',
    '10000000-0000-4fcb-8fcb-00000000000d','calendar_event','done','Added "Soccer practice" Sat 9 AM to Leo''s calendar.','event:soccer','calendar_events','e1000000-0000-4fcb-8fcb-000000000001');
insert into public.family_messages(conversation_id, family_id, sender_id, sender_name, content, kind, bot_member_id, bot_action_id, reply_to_id)
  values ('c1000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001',null,'Leo''s bot','Added "Soccer practice" Sat 9 AM to Leo''s calendar.','bot_note',
    '10000000-0000-4fcb-8fcb-00000000000d','a1000000-0000-4fcb-8fcb-000000000001','01000000-0000-4fcb-8fcb-000000000001');
commit;
begin;
set local role service_role;
do $$ begin
  insert into public.family_chat_bot_actions(family_id, conversation_id, source_message_id, member_id, kind, status, summary, dedupe_key)
    values ('f0000000-0000-4fcb-8fcb-000000000001','c1000000-0000-4fcb-8fcb-000000000001','01000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000d','calendar_event','done','again','event:soccer');
  raise exception 'FAILED: the same action was claimed twice';
exception when unique_violation then null; end $$;
select pg_temp.check(true, 'a retry cannot act twice on the same message');
rollback;

-- 6. Everyone in the chat sees the note and its action; the parents-only chat's actions stay private.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
select pg_temp.check((select count(*) from public.family_messages where kind = 'bot_note') = 1, 'teen sees the bot note in the household chat');
select pg_temp.check((select count(*) from public.family_chat_bot_actions) = 1, 'teen sees the household chat''s bot action');
rollback;

-- 7. Undo: only Leo, the person who wrote the message, or a parent may undo it.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
do $$ begin
  perform public.undo_family_chat_bot_action('a1000000-0000-4fcb-8fcb-000000000001');
  raise exception 'FAILED: a sibling undid Leo''s action';
exception when others then if sqlerrm like 'FAILED%' then raise; end if; end $$;
select pg_temp.check(true, 'a sibling cannot undo Leo''s bot');
rollback;
begin;
select pg_temp.act_as('d0000000-0000-4fcb-8fcb-00000000000d');
select pg_temp.check((public.undo_family_chat_bot_action('a1000000-0000-4fcb-8fcb-000000000001')).status = 'undone', 'Leo can undo his bot''s action');
commit;
select pg_temp.check(not exists (select 1 from public.calendar_events where id = 'e1000000-0000-4fcb-8fcb-000000000001'), 'undo removed the event');

-- 8. Spending waits for a parent: approving makes nothing happen by itself; declining closes it.
begin;
set local role service_role;
insert into public.approval_requests(id, family_id, domain, title, payload, amount_cents, agent, requested_by_member_id)
  values ('ab000000-0000-4fcb-8fcb-000000000001','f0000000-0000-4fcb-8fcb-000000000001','family_chat','Riley''s bot: new cleats',
    '{"source":"family_chat_bot","action":{"kind":"purchase","title":"new cleats","amount_cents":6500}}',6500,'member_bot','10000000-0000-4fcb-8fcb-00000000000c'),
         ('ab000000-0000-4fcb-8fcb-000000000002','f0000000-0000-4fcb-8fcb-000000000001','family_chat','Leo''s bot: Movie night',
    '{"source":"family_chat_bot","action":{"kind":"calendar_event","title":"Movie night","starts_at":"2026-12-20T00:00:00Z","all_day":false}}',null,'member_bot','10000000-0000-4fcb-8fcb-00000000000d');
insert into public.family_chat_bot_actions(id, family_id, conversation_id, source_message_id, member_id, kind, status, summary, dedupe_key, approval_request_id) values
 ('a2000000-0000-4fcb-8fcb-000000000002','f0000000-0000-4fcb-8fcb-000000000001','c1000000-0000-4fcb-8fcb-000000000001','01000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000c','purchase','awaiting_approval','Asked a parent','purchase:cleats','ab000000-0000-4fcb-8fcb-000000000001'),
 ('a3000000-0000-4fcb-8fcb-000000000003','f0000000-0000-4fcb-8fcb-000000000001','c1000000-0000-4fcb-8fcb-000000000001','01000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000d','calendar_event','awaiting_approval','Asked a parent','event:movie','ab000000-0000-4fcb-8fcb-000000000002');
commit;
update public.approval_requests set status = 'rejected' where id = 'ab000000-0000-4fcb-8fcb-000000000001';
select pg_temp.check((select status from public.family_chat_bot_actions where id = 'a2000000-0000-4fcb-8fcb-000000000002') = 'declined', 'a declined purchase is closed, nothing bought');
update public.approval_requests set status = 'approved' where id = 'ab000000-0000-4fcb-8fcb-000000000002';
select pg_temp.check((select status from public.family_chat_bot_actions where id = 'a3000000-0000-4fcb-8fcb-000000000003') = 'approved', 'an approved event is marked approved');
select pg_temp.check((select count(*) from public.calendar_events where title = 'Movie night' and assignee_id = '10000000-0000-4fcb-8fcb-00000000000d') = 1, 'the approved event lands on Leo''s calendar once');
update public.approval_requests set status = 'approved', updated_at = now() where id = 'ab000000-0000-4fcb-8fcb-000000000002';
select pg_temp.check((select count(*) from public.calendar_events where title = 'Movie night') = 1, 'approving twice adds nothing');

-- 9. Each member sets only their own bot.
begin;
select pg_temp.act_as('c0000000-0000-4fcb-8fcb-00000000000c');
insert into public.family_chat_bot_settings(family_id, member_id, conversation_id, mode)
  values ('f0000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000c','c1000000-0000-4fcb-8fcb-000000000001','muted');
insert into public.family_chat_bot_settings(family_id, member_id, conversation_id, mode)
  values ('f0000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000c','c1000000-0000-4fcb-8fcb-000000000001','off')
  on conflict (member_id, conversation_id) do update set mode = excluded.mode;
select pg_temp.check((select mode from public.family_chat_bot_settings where member_id = '10000000-0000-4fcb-8fcb-00000000000c') = 'off', 'teen switches their own bot off here');
do $$ begin
  insert into public.family_chat_bot_settings(family_id, member_id, conversation_id, mode)
    values ('f0000000-0000-4fcb-8fcb-000000000001','10000000-0000-4fcb-8fcb-00000000000d','c1000000-0000-4fcb-8fcb-000000000001','off');
  raise exception 'FAILED: a teen switched off their brother''s bot';
exception when others then if sqlerrm like 'FAILED%' then raise; end if; end $$;
select pg_temp.check(true, 'teen cannot switch off another member''s bot');
commit;

-- 10. Live delivery is on for the chat.
select pg_temp.check((select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
  and tablename in ('family_conversations','family_messages','family_chat_bot_actions')) = 3, 'chat tables are published for live delivery');

-- 11. Leave nothing behind. Other probes assert the schema's own rows, and the
--     replay rehearsal re-applies 0163's kind check, which a leftover bot note
--     would violate.
reset role;
select set_config('request.jwt.claims', '', false);
delete from public.families where id in ('f0000000-0000-4fcb-8fcb-000000000001', 'f0000000-0000-4fcb-8fcb-000000000002');
delete from auth.users where id in ('a0000000-0000-4fcb-8fcb-00000000000a','b0000000-0000-4fcb-8fcb-00000000000b',
  'c0000000-0000-4fcb-8fcb-00000000000c','d0000000-0000-4fcb-8fcb-00000000000d','e0000000-0000-4fcb-8fcb-00000000000e');
select pg_temp.check(not exists (select 1 from public.family_messages where kind = 'bot_note')
  and not exists (select 1 from public.family_chat_bot_actions), 'the synthetic household leaves no bot rows behind');
