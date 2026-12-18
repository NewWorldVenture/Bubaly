-- Each family member's own Bubaly Bot can have its own email address and phone
-- number, beside the family's shared Chief of Staff address and number, which
-- stay in family_contact_channels (0214) unchanged.
--
-- Nothing here buys or claims anything. A row records what was asked for and
-- where the provider stands:
--   demo          a sample address or number that reaches nobody (555-01xx)
--   requested     asked for; no provider has been asked yet
--   provisioning  the provider was asked; not yet confirmed
--   active        the provider confirmed it, and only then
--   failed        the provider refused or the request expired
--   released      given up; kept for the record, never reused for this member
-- The CHECKs make "active" impossible without a provider reference and a
-- confirmation time, so no screen can show an address as working early.
--
-- Mail to a member's address lands in member_bot_inbox, which the family's
-- shared inbox never shows. Only that member reads it, and a parent of the
-- family when the member is a teen or a child. Writes are server-only.
-- Additive. Requires 0003 (is_family_member, is_family_admin).

create table if not exists public.member_bot_identities (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  member_id uuid not null references public.family_members (id) on delete cascade,
  kind text not null check (kind in ('email', 'phone')),
  address text not null check (char_length(address) between 3 and 120),
  provider text not null check (provider ~ '^[a-z][a-z0-9-]{1,31}$'),
  provider_ref text check (provider_ref is null or char_length(provider_ref) <= 200),
  status text not null default 'requested'
    check (status in ('demo', 'requested', 'provisioning', 'active', 'failed', 'released')),
  status_detail text check (status_detail is null or char_length(status_detail) <= 300),
  requested_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  constraint member_bot_identity_active_is_confirmed
    check (status <> 'active' or (provider_ref is not null and confirmed_at is not null)),
  -- Only a demo row is in the demo state, and a demo row can only ever be
  -- given up: it stays a demo row once released.
  constraint member_bot_identity_demo_is_demo
    check (case when provider = 'demo' then status in ('demo', 'released') else status <> 'demo' end),
  constraint member_bot_identity_released_has_time
    check (status <> 'released' or released_at is not null)
);

-- One live identity of each kind per member; released and failed rows are history.
create unique index if not exists uq_member_bot_identity_live
  on public.member_bot_identities (member_id, kind)
  where status in ('demo', 'requested', 'provisioning', 'active');
-- An address or number belongs to one live identity at a time, across families.
create unique index if not exists uq_member_bot_identity_address
  on public.member_bot_identities (kind, lower(address))
  where status in ('requested', 'provisioning', 'active');
create index if not exists idx_member_bot_identities_family
  on public.member_bot_identities (family_id);

drop trigger if exists trg_member_bot_identities_updated_at on public.member_bot_identities;
create trigger trg_member_bot_identities_updated_at
  before update on public.member_bot_identities
  for each row execute function public.set_updated_at();

create table if not exists public.member_bot_inbox (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  member_id uuid not null references public.family_members (id) on delete cascade,
  identity_id uuid references public.member_bot_identities (id) on delete set null,
  channel text not null check (channel in ('email', 'sms')),
  from_addr text check (from_addr is null or char_length(from_addr) <= 320),
  to_addr text not null check (char_length(to_addr) <= 320),
  subject text check (subject is null or char_length(subject) <= 500),
  body text not null check (char_length(body) <= 20000),
  provider_ref text check (provider_ref is null or char_length(provider_ref) <= 300),
  status text not null default 'new' check (status in ('new', 'read', 'archived')),
  occurred_at timestamptz not null default statement_timestamp()
);
create index if not exists idx_member_bot_inbox_member_time
  on public.member_bot_inbox (member_id, occurred_at desc);
-- Deleting a family removes its member mail; this keeps that from scanning the table.
create index if not exists idx_member_bot_inbox_family
  on public.member_bot_inbox (family_id);
-- A full unique index, so PostgREST upserts can name it as their conflict target.
-- Rows without a provider reference stay distinct, because nulls never collide.
create unique index if not exists uq_member_bot_inbox_provider_ref
  on public.member_bot_inbox (channel, provider_ref);

-- Every bot reports up to the family's Chief of Staff. A report says which
-- member's bot was contacted, by whom, how and when. It never carries the
-- subject or the message, which stay in member_bot_inbox.
create table if not exists public.chief_of_staff_reports (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  member_id uuid not null references public.family_members (id) on delete cascade,
  inbox_id uuid not null references public.member_bot_inbox (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  from_addr text check (from_addr is null or char_length(from_addr) <= 320),
  occurred_at timestamptz not null default statement_timestamp(),
  seen_at timestamptz
);
create unique index if not exists uq_chief_of_staff_reports_inbox
  on public.chief_of_staff_reports (inbox_id);
create index if not exists idx_chief_of_staff_reports_family_time
  on public.chief_of_staff_reports (family_id, occurred_at desc);
create index if not exists idx_chief_of_staff_reports_member
  on public.chief_of_staff_reports (member_id);

alter table public.member_bot_identities enable row level security;
alter table public.member_bot_inbox enable row level security;
alter table public.chief_of_staff_reports enable row level security;

-- Who may read one member's bot: the member, or a parent of the family when the
-- member is a teen or a child.
create or replace function public.can_read_member_bot(p_family_id uuid, p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1 from public.family_members m
    where m.id = p_member_id and m.family_id = p_family_id
      and (
        m.user_id = (select auth.uid())
        or (m.role in ('teen', 'child') and public.is_family_admin(p_family_id))
      )
  );
$fn$;
revoke all on function public.can_read_member_bot(uuid, uuid) from public, anon;
grant execute on function public.can_read_member_bot(uuid, uuid) to authenticated, service_role;

-- Addresses are shared with the family's adults, the way the family address is.
drop policy if exists member_bot_identities_read on public.member_bot_identities;
create policy member_bot_identities_read on public.member_bot_identities
  for select to authenticated
  using (public.is_family_member(family_id) or public.can_read_member_bot(family_id, member_id));

-- Messages are not.
drop policy if exists member_bot_inbox_read on public.member_bot_inbox;
create policy member_bot_inbox_read on public.member_bot_inbox
  for select to authenticated
  using (public.can_read_member_bot(family_id, member_id));

-- The Chief of Staff works for the family's parents, so they read its reports,
-- as does the member whose bot was contacted.
drop policy if exists chief_of_staff_reports_read on public.chief_of_staff_reports;
create policy chief_of_staff_reports_read on public.chief_of_staff_reports
  for select to authenticated
  using (public.is_family_admin(family_id) or public.can_read_member_bot(family_id, member_id));

revoke all on table public.member_bot_identities, public.member_bot_inbox, public.chief_of_staff_reports
  from public, anon, authenticated;
grant select on table public.member_bot_identities, public.member_bot_inbox, public.chief_of_staff_reports
  to authenticated;
grant select, insert, update on table public.member_bot_identities, public.member_bot_inbox, public.chief_of_staff_reports
  to service_role;

comment on table public.member_bot_identities is
  'A member bot''s own email address or phone number. active only after the provider confirms it.';
comment on table public.member_bot_inbox is
  'Messages to one member''s bot. Never shown in the family''s shared inbox.';
comment on table public.chief_of_staff_reports is
  'Each outside message to a member''s bot, reported up to the Chief of Staff: who, how and when, never what.';
