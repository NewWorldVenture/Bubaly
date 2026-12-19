-- A member's bot listens in the family chat and acts for its own member.
--
-- Design (owner's rule): each member, kids included, has a personal bot; the
-- Chief of Staff sends work down and member bots report up; bots never talk to
-- or instruct each other. In a family chat that means:
--   * every chat item that needs doing belongs to exactly ONE member's bot
--     (the person it is for), so no two bots act on the same thing;
--   * a bot only reads what its member can read (the conversation's audience);
--   * a bot never answers or reacts to another bot's note;
--   * cross-member work for someone outside the conversation is handed to the
--     Chief of Staff, never to another member's bot.
--
-- What this migration adds:
--   family_messages.kind 'bot_note' + bot_member_id/bot_action_id — the short
--     visible note a bot leaves ("Added Soccer Sat 9 AM to Leo's calendar").
--     Only the server (service role) can write one.
--   family_chat_bot_actions — one row per thing a bot did, suggested, or asked a
--     parent to approve; the undo and the approval state live here.
--   family_chat_bot_settings — a member's own on / muted / off switch, for all
--     chats or one conversation.
--   undo_family_chat_bot_action(id) — the member, the person who wrote the
--     message, or a parent removes what the bot created.
--   approval decisions flow back to the action (and run it once approved).
--
-- Additive and idempotent. Requires 0475 (messaging_private, is_family_chat,
-- idempotency_key, can_access_conversation).

-- ── messages: the bot note ───────────────────────────────────────────────────
alter table public.family_messages add column if not exists bot_member_id uuid
  references public.family_members(id) on delete set null;
alter table public.family_messages add column if not exists bot_action_id uuid;

do $$ declare c record; begin
  for c in select con.conname from pg_constraint con
    where con.conrelid = 'public.family_messages'::regclass and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%kind%' and pg_get_constraintdef(con.oid) like '%announcement%' loop
    execute format('alter table public.family_messages drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.family_messages add constraint family_messages_kind_check
  check (kind = any (array['text','image','file','voice','audio','poll','announcement','bot_note']));
alter table public.family_messages drop constraint if exists family_messages_bot_note_shape;
alter table public.family_messages add constraint family_messages_bot_note_shape
  check ((kind = 'bot_note') = (bot_member_id is not null) and (kind <> 'bot_note' or sender_id is null));

create index if not exists family_messages_bot_action_idx on public.family_messages(bot_action_id) where bot_action_id is not null;

-- A signed-in person cannot write, forge or rewrite a bot note.
create or replace function messaging_private.bot_note_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' and (new.kind = 'bot_note' or new.bot_member_id is not null or new.bot_action_id is not null) then
    raise exception 'Only a member''s bot writes a bot note' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.kind is distinct from old.kind or new.bot_member_id is distinct from old.bot_member_id
    or new.bot_action_id is distinct from old.bot_action_id
    or (old.kind = 'bot_note' and (new.content is distinct from old.content or new.deleted_at is distinct from old.deleted_at
      or new.attachment_url is distinct from old.attachment_url))) then
    raise exception 'A bot note is the bot''s' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function messaging_private.bot_note_guard() from public, anon, authenticated;
drop trigger if exists trg_family_message_bot_note_guard on public.family_messages;
create trigger trg_family_message_bot_note_guard before insert or update on public.family_messages
  for each row execute function messaging_private.bot_note_guard();

-- ── settings: a member's own switch ──────────────────────────────────────────
create table if not exists public.family_chat_bot_settings (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  conversation_id uuid references public.family_conversations(id) on delete cascade,
  mode text not null default 'on' check (mode in ('on', 'muted', 'off')),
  updated_at timestamptz not null default now(),
  constraint family_chat_bot_settings_one unique nulls not distinct (member_id, conversation_id)
);
alter table public.family_chat_bot_settings enable row level security;
revoke all on public.family_chat_bot_settings from anon, authenticated;
grant select, insert, update, delete on public.family_chat_bot_settings to authenticated;
grant all on public.family_chat_bot_settings to service_role;

create or replace function messaging_private.owns_member(p_family_id uuid, p_member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.family_members m
    where m.id = p_member_id and m.family_id = p_family_id and m.user_id = auth.uid() and m.is_active);
$$;
revoke all on function messaging_private.owns_member(uuid, uuid) from public, anon;
grant execute on function messaging_private.owns_member(uuid, uuid) to authenticated, service_role;

drop policy if exists bot_settings_read on public.family_chat_bot_settings;
create policy bot_settings_read on public.family_chat_bot_settings for select to authenticated
  using (messaging_private.owns_member(family_id, member_id) or public.can_manage_family(family_id));
drop policy if exists bot_settings_write on public.family_chat_bot_settings;
create policy bot_settings_write on public.family_chat_bot_settings for insert to authenticated
  with check (messaging_private.owns_member(family_id, member_id)
    and (conversation_id is null or messaging_private.can_access_conversation(conversation_id)));
drop policy if exists bot_settings_update on public.family_chat_bot_settings;
create policy bot_settings_update on public.family_chat_bot_settings for update to authenticated
  using (messaging_private.owns_member(family_id, member_id))
  with check (messaging_private.owns_member(family_id, member_id)
    and (conversation_id is null or messaging_private.can_access_conversation(conversation_id)));
drop policy if exists bot_settings_delete on public.family_chat_bot_settings;
create policy bot_settings_delete on public.family_chat_bot_settings for delete to authenticated
  using (messaging_private.owns_member(family_id, member_id));

create or replace function messaging_private.bot_settings_family()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.family_members m where m.id = new.member_id and m.family_id = new.family_id) then
    raise exception 'A bot setting belongs to a member of this household' using errcode = '23514';
  end if;
  if new.conversation_id is not null and not exists (select 1 from public.family_conversations c
    where c.id = new.conversation_id and c.family_id = new.family_id) then
    raise exception 'A bot setting belongs to a conversation of this household' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function messaging_private.bot_settings_family() from public, anon, authenticated;
drop trigger if exists trg_family_chat_bot_settings_family on public.family_chat_bot_settings;
create trigger trg_family_chat_bot_settings_family before insert or update on public.family_chat_bot_settings
  for each row execute function messaging_private.bot_settings_family();

-- ── actions: what a bot did, and how to take it back ─────────────────────────
create table if not exists public.family_chat_bot_actions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  conversation_id uuid not null references public.family_conversations(id) on delete cascade,
  source_message_id uuid not null references public.family_messages(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  kind text not null check (kind in ('calendar_event', 'reminder', 'grocery_item', 'chore', 'purchase', 'share', 'handoff')),
  status text not null check (status in ('done', 'undone', 'awaiting_approval', 'approved', 'declined', 'failed', 'handed_off')),
  summary text not null check (char_length(summary) between 1 and 280),
  target_table text check (target_table in ('calendar_events', 'reminders', 'grocery_items', 'chore_assignments')),
  target_id uuid,
  approval_request_id uuid references public.approval_requests(id) on delete set null,
  note_message_id uuid references public.family_messages(id) on delete set null,
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid,
  constraint family_chat_bot_actions_once unique (source_message_id, member_id, dedupe_key)
);
create index if not exists family_chat_bot_actions_conversation_idx on public.family_chat_bot_actions(conversation_id, created_at desc);
create index if not exists family_chat_bot_actions_member_idx on public.family_chat_bot_actions(member_id, created_at desc);
create index if not exists family_chat_bot_actions_approval_idx on public.family_chat_bot_actions(approval_request_id) where approval_request_id is not null;
alter table public.family_chat_bot_actions enable row level security;
revoke all on public.family_chat_bot_actions from anon, authenticated;
grant select on public.family_chat_bot_actions to authenticated;
grant all on public.family_chat_bot_actions to service_role;
drop policy if exists bot_actions_read on public.family_chat_bot_actions;
create policy bot_actions_read on public.family_chat_bot_actions for select to authenticated
  using (public.is_family_member(family_id) and messaging_private.can_access_conversation(conversation_id));

-- Take back what a bot created. Allowed for the member whose bot acted, the
-- person who wrote the message it acted on, or a parent/adult of the household
-- who can see the conversation. Only rows this action created are removed.
create or replace function public.undo_family_chat_bot_action(p_action_id uuid)
returns public.family_chat_bot_actions language plpgsql security definer set search_path = '' as $$
declare a public.family_chat_bot_actions; src public.family_messages; owner_user uuid; chore uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to undo' using errcode = '42501'; end if;
  select * into a from public.family_chat_bot_actions where id = p_action_id for update;
  if not found or not messaging_private.can_access_conversation(a.conversation_id) then
    raise exception 'Action unavailable' using errcode = '42501';
  end if;
  select m.user_id into owner_user from public.family_members m where m.id = a.member_id;
  select * into src from public.family_messages where id = a.source_message_id;
  if not (owner_user = auth.uid() or src.sender_id = auth.uid() or public.can_manage_family(a.family_id)) then
    raise exception 'Only this member, the writer, or a parent can undo it' using errcode = '42501';
  end if;
  if a.status = 'undone' then return a; end if;
  if a.status = 'awaiting_approval' then
    update public.approval_requests set status = 'cancelled', updated_at = now()
      where id = a.approval_request_id and status = 'pending';
  elsif a.status not in ('done', 'approved') then
    raise exception 'Nothing to undo' using errcode = '22023';
  end if;
  if a.target_id is not null then
    case a.target_table
      when 'calendar_events' then delete from public.calendar_events where id = a.target_id and family_id = a.family_id;
      when 'reminders' then delete from public.reminders where id = a.target_id and family_id = a.family_id;
      when 'grocery_items' then delete from public.grocery_items where id = a.target_id and family_id = a.family_id;
      when 'chore_assignments' then
        select chore_id into chore from public.chore_assignments where id = a.target_id and family_id = a.family_id;
        delete from public.chore_assignments where id = a.target_id and family_id = a.family_id;
        if chore is not null and (a.payload ->> 'chore_created')::boolean is true then
          delete from public.chores c where c.id = chore and c.family_id = a.family_id
            and not exists (select 1 from public.chore_assignments x where x.chore_id = chore);
        end if;
      else null;
    end case;
  end if;
  update public.family_chat_bot_actions set status = 'undone', undone_at = now(), undone_by = auth.uid(), updated_at = now()
    where id = a.id returning * into a;
  return a;
end;
$$;
revoke all on function public.undo_family_chat_bot_action(uuid) from public, anon;
grant execute on function public.undo_family_chat_bot_action(uuid) to authenticated, service_role;

-- A parent's decision on a bot's approval card comes back to the chat action.
-- Approved reversible work (a child's calendar event or chore) is carried out
-- here, once; a purchase or a share is only marked approved — nothing is bought
-- or sent automatically.
create or replace function messaging_private.bot_approval_decided()
returns trigger language plpgsql security definer set search_path = '' as $$
declare a public.family_chat_bot_actions; p jsonb; new_id uuid; list uuid; chore uuid; owner_user uuid;
begin
  if new.status is not distinct from old.status or new.payload ->> 'source' is distinct from 'family_chat_bot' then return new; end if;
  select * into a from public.family_chat_bot_actions where approval_request_id = new.id and status = 'awaiting_approval' for update;
  if not found then return new; end if;
  if new.status in ('rejected', 'cancelled', 'expired') then
    update public.family_chat_bot_actions set status = 'declined', updated_at = now() where id = a.id;
    return new;
  end if;
  if new.status not in ('approved', 'modified') then return new; end if;
  p := coalesce(new.edited_payload, new.payload) -> 'action';
  select user_id into owner_user from public.family_members where id = a.member_id;
  if a.kind = 'calendar_event' then
    insert into public.calendar_events(family_id, title, starts_at, ends_at, all_day, assignee_id, created_by, description, idempotency_key)
      values (a.family_id, p ->> 'title', (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz,
        coalesce((p ->> 'all_day')::boolean, false), a.member_id, owner_user, 'Added from the family chat', 'bot-chat:' || a.id)
      returning id into new_id;
    update public.family_chat_bot_actions set status = 'approved', target_table = 'calendar_events', target_id = new_id, updated_at = now() where id = a.id;
  elsif a.kind = 'chore' then
    insert into public.chores(family_id, title, created_by, due_at, requires_approval)
      values (a.family_id, p ->> 'title', owner_user, (p ->> 'due_at')::timestamptz, true) returning id into chore;
    insert into public.chore_assignments(family_id, chore_id, member_id, due_at, idempotency_key)
      values (a.family_id, chore, a.member_id, (p ->> 'due_at')::timestamptz, 'bot-chat:' || a.id) returning id into new_id;
    update public.family_chat_bot_actions set status = 'approved', target_table = 'chore_assignments', target_id = new_id,
      payload = a.payload || '{"chore_created":true}'::jsonb, updated_at = now() where id = a.id;
  elsif a.kind = 'grocery_item' then
    -- The family's one default list: 0443's locked get-or-create where it exists.
    if to_regprocedure('public.ensure_default_grocery_list(uuid,text,uuid)') is not null then
      execute 'select public.ensure_default_grocery_list($1, $2, $3)' into list using a.family_id, 'Groceries', owner_user;
    else
      select id into list from public.grocery_lists where family_id = a.family_id and not is_archived and archived_at is null order by created_at limit 1;
      if list is null then insert into public.grocery_lists(family_id) values (a.family_id) returning id into list; end if;
    end if;
    insert into public.grocery_items(family_id, list_id, name, created_by, idempotency_key)
      values (a.family_id, list, p ->> 'title', owner_user, 'bot-chat:' || a.id) returning id into new_id;
    update public.family_chat_bot_actions set status = 'approved', target_table = 'grocery_items', target_id = new_id, updated_at = now() where id = a.id;
  else
    update public.family_chat_bot_actions set status = 'approved', updated_at = now() where id = a.id;
  end if;
  return new;
end;
$$;
revoke all on function messaging_private.bot_approval_decided() from public, anon, authenticated;
drop trigger if exists trg_approval_family_chat_bot on public.approval_requests;
create trigger trg_approval_family_chat_bot after update of status on public.approval_requests
  for each row execute function messaging_private.bot_approval_decided();

-- ── live delivery ────────────────────────────────────────────────────────────
-- The chat itself (0269's tranche for these two tables) and the bot actions.
do $$
declare
  tbls text[] := array['family_conversations', 'family_messages', 'family_chat_bot_actions'];
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then return; end if;
  foreach t in array tbls loop
    if to_regclass('public.' || t) is not null and not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
