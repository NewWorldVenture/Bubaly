-- Family OS: bots talk only through the Chief of Staff.
--
-- The owner's family diagram (December 18) is a hub. Each person talks to
-- their own bot; each bot reports up to the family Chief of Staff and takes
-- work from it; bots never talk to each other. This table is that message
-- path, and its shape is the rule: a row names one member (whose bot it is)
-- and one of four edges, so a bot-to-bot message has no way to be stored.
--
--   member_to_bot  the member to their own bot       (private to the member)
--   bot_to_member  their bot back to them            (private to the member)
--   bot_to_chief   their bot up to the Chief of Staff (the member and the managers)
--   chief_to_bot   the Chief of Staff down to their bot (the member and the managers)
--
-- Rows are written by the server only, never updated, and stay in their family.

create table if not exists public.family_os_messages (
  id          uuid primary key default gen_random_uuid(),
  family_id   uuid not null references public.families(id) on delete cascade,
  member_id   uuid not null references public.family_members(id) on delete cascade,
  edge        text not null check (edge in ('member_to_bot', 'bot_to_member', 'bot_to_chief', 'chief_to_bot')),
  workflow_id uuid references public.family_os_workflows(id) on delete cascade,
  body        text not null check (length(body) between 1 and 4000),
  created_at  timestamptz not null default now()
);
create index if not exists family_os_messages_family_idx on public.family_os_messages(family_id, created_at);
create index if not exists family_os_messages_member_idx on public.family_os_messages(member_id, created_at);
create index if not exists family_os_messages_workflow_idx on public.family_os_messages(workflow_id);

create or replace function public.family_os_messages_stay_in_family()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A family OS message is not changed after it is sent' using errcode = '23514';
  end if;
  if not exists (select 1 from public.family_members m where m.id = new.member_id and m.family_id = new.family_id) then
    raise exception 'A family OS message may only name a member of its own family' using errcode = '23514';
  end if;
  if new.workflow_id is not null
     and not exists (select 1 from public.family_os_workflows w where w.id = new.workflow_id and w.family_id = new.family_id) then
    raise exception 'A family OS message must link to a workflow of its own family' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_messages_stay_in_family() from public, anon, authenticated;

drop trigger if exists family_os_messages_stay_in_family on public.family_os_messages;
create trigger family_os_messages_stay_in_family before insert or update on public.family_os_messages
  for each row execute function public.family_os_messages_stay_in_family();

alter table public.family_os_messages enable row level security;
revoke all on table public.family_os_messages from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.family_os_messages from authenticated;
grant select on table public.family_os_messages to authenticated;
grant all on table public.family_os_messages to service_role;

-- A person's conversation with their own bot is theirs alone. What passes
-- between their bot and the Chief of Staff is also visible to the family's
-- managers, who work with the Chief of Staff.
drop policy if exists family_os_messages_select on public.family_os_messages;
create policy family_os_messages_select on public.family_os_messages
  for select to authenticated using (
    public.is_self_member(member_id)
    or (edge in ('bot_to_chief', 'chief_to_bot') and public.can_manage_family(family_id))
  );
