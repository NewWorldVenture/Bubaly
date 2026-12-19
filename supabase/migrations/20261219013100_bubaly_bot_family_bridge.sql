-- A parent's choice to let the family's Bubaly Bot take its own actions.
-- A missing row means off: the bot is never opted in by default, and a
-- deployment also has to allow opt-in (BOT_BRIDGE_ENROLLMENT=family-opt-in)
-- before any row is read. Adding the table changes nothing for any family.
create table if not exists public.bubaly_bot_family_bridge (
  family_id uuid primary key references public.families (id) on delete cascade,
  enabled boolean not null default false,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default statement_timestamp()
);
alter table public.bubaly_bot_family_bridge enable row level security;

-- Family members can see the setting. Only the server, after checking that the
-- caller is a parent of the family, writes it.
drop policy if exists bubaly_bot_family_bridge_member_read on public.bubaly_bot_family_bridge;
create policy bubaly_bot_family_bridge_member_read on public.bubaly_bot_family_bridge
  for select to authenticated
  using (public.is_family_member(family_id));

revoke all on table public.bubaly_bot_family_bridge from public, anon, authenticated;
grant select on table public.bubaly_bot_family_bridge to authenticated;
grant select, insert, update on table public.bubaly_bot_family_bridge to service_role;

comment on table public.bubaly_bot_family_bridge is
  'Parent opt-in for Bubaly Bot actions. No row or enabled=false keeps every write in the app.';
