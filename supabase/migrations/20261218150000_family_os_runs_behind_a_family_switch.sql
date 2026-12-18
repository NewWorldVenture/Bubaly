-- Bubaly :: family OS runs behind a family switch
-- ----------------------------------------------------------------------------
-- Phase 1 of docs/architecture/family-os-bubaly-bot.md. The Chief of Staff
-- slice (lib/family-os) gets durable storage next to the calendar it already
-- writes to, behind a per-family switch that starts OFF.
--
-- Shape of the rule, for every table here:
--   * the SERVER writes. lib/family-os authorizes the member in code
--     (lib/family-os/policy.ts) and then writes with the service role, the
--     same split 0252/0260 use for approval requests and the trust ledger.
--     authenticated and anon get no INSERT, UPDATE or DELETE.
--   * members READ only what is about them:
--       settings        every active member of the family;
--       member bots     a manager (parent/adult), or the member the bot serves;
--       workflows,
--       approvals,
--       event links     a manager, the member who asked, or a member it is for;
--       notifications   a manager, or the member it was written to;
--       audit           managers only.
--   * every member id a row names belongs to that row's family (a trigger,
--     because family_members has no (id, family_id) key to reference).
--
-- Events themselves stay in public.calendar_events, so the family calendar,
-- feeds and conflict checks see them like any other event.
-- family_os_event_links only records which workflow made an event and who it
-- is for.
--
-- Nothing here turns the family OS on for anyone. family_os_settings.enabled
-- defaults to false and no row is written by this migration.

-- ── settings: the per-family switch ─────────────────────────────────────────
create table if not exists public.family_os_settings (
  family_id             uuid primary key references public.families(id) on delete cascade,
  enabled               boolean not null default false,
  chief_of_staff_paused boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- ── member bots: one per member ("Sarah's Bubaly") ──────────────────────────
create table if not exists public.family_os_member_bots (
  id               uuid primary key default gen_random_uuid(),
  family_id        uuid not null references public.families(id) on delete cascade,
  member_id        uuid not null references public.family_members(id) on delete cascade,
  display_name     text not null check (length(btrim(display_name)) between 1 and 80),
  permission_level text not null default 'draft'
    check (permission_level in ('observe','recommend','draft','execute_with_approval','preauthorized')),
  paused           boolean not null default false,
  -- The member's own consent: may their bot tell the Chief of Staff WHEN they
  -- are busy (never what they are doing)? Off until they turn it on.
  share_free_busy  boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (member_id)
);
create index if not exists family_os_member_bots_family_idx on public.family_os_member_bots(family_id);

-- ── workflows: one request from start to finish ─────────────────────────────
create table if not exists public.family_os_workflows (
  id                     uuid primary key default gen_random_uuid(),
  family_id              uuid not null references public.families(id) on delete cascade,
  kind                   text not null check (kind in ('schedule_family_event')),
  request_text           text not null check (length(request_text) between 1 and 2000),
  requested_by_member_id uuid not null references public.family_members(id) on delete cascade,
  attendee_member_ids    uuid[] not null default '{}',
  state                  text not null
    check (state in ('received','awaiting_approval','completed','rejected','expired','failed','refused')),
  steps                  jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  approval_id            uuid,
  event_id               uuid,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists family_os_workflows_family_idx on public.family_os_workflows(family_id, created_at desc);

-- ── approvals: the family's yes before anything is written ──────────────────
-- Kept apart from public.approval_requests on purpose: an approval there runs
-- its payload when decided (lib/services/approvals decide → performApproved).
-- The Chief of Staff must re-check the chosen time with every member's bot
-- before it writes, so its approvals are decided only through
-- lib/family-os/chief-of-staff.ts.
create table if not exists public.family_os_approvals (
  id                     uuid primary key default gen_random_uuid(),
  family_id              uuid not null references public.families(id) on delete cascade,
  workflow_id            uuid not null references public.family_os_workflows(id) on delete cascade,
  title                  text not null check (length(title) between 1 and 200),
  summary                text not null check (length(summary) between 1 and 4000),
  requested_by_member_id uuid not null references public.family_members(id) on delete cascade,
  attendee_member_ids    uuid[] not null default '{}',
  approver_member_ids    uuid[] not null check (cardinality(approver_member_ids) > 0),
  options                jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 1 and 3),
  status                 text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  expires_at             timestamptz not null,
  decided_by_member_id   uuid references public.family_members(id) on delete set null,
  decided_at             timestamptz,
  chosen_option          integer check (chosen_option is null or chosen_option between 0 and 2),
  created_at             timestamptz not null default now(),
  -- A decided approval says who decided and when; a pending one says neither.
  check ((status = 'pending') = (decided_at is null)),
  check (status <> 'approved' or (chosen_option is not null and decided_by_member_id is not null))
);
create index if not exists family_os_approvals_family_idx on public.family_os_approvals(family_id, status);
create unique index if not exists family_os_approvals_one_per_workflow on public.family_os_approvals(workflow_id);

-- ── event links: which workflow made a calendar event, and who it is for ────
create table if not exists public.family_os_event_links (
  event_id            uuid primary key references public.calendar_events(id) on delete cascade,
  family_id           uuid not null references public.families(id) on delete cascade,
  workflow_id         uuid not null references public.family_os_workflows(id) on delete cascade,
  attendee_member_ids uuid[] not null default '{}',
  created_at          timestamptz not null default now()
);
-- One event per workflow: a replayed approval cannot write the dinner twice.
create unique index if not exists family_os_event_links_one_per_workflow on public.family_os_event_links(workflow_id);
-- Deleting a family reaches these rows through family_id, so it needs a leading index.
create index if not exists family_os_event_links_family_idx on public.family_os_event_links(family_id);

-- ── notifications: in-app notes to members (nothing leaves the system yet) ──
create table if not exists public.family_os_notifications (
  id           uuid primary key default gen_random_uuid(),
  family_id    uuid not null references public.families(id) on delete cascade,
  workflow_id  uuid not null references public.family_os_workflows(id) on delete cascade,
  to_member_id uuid not null references public.family_members(id) on delete cascade,
  channel      text not null default 'in_app' check (channel in ('in_app')),
  body         text not null check (length(body) between 1 and 4000),
  delivery     text not null default 'recorded' check (delivery in ('demo_recorded','recorded')),
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists family_os_notifications_family_idx on public.family_os_notifications(family_id, created_at desc);
create index if not exists family_os_notifications_member_idx on public.family_os_notifications(to_member_id, created_at desc);
create index if not exists family_os_notifications_workflow_idx on public.family_os_notifications(workflow_id);

-- ── audit: what the Chief of Staff did, in order ────────────────────────────
create table if not exists public.family_os_audit (
  id         bigint generated always as identity primary key,
  family_id  uuid not null references public.families(id) on delete cascade,
  at         timestamptz not null,
  actor      text not null check (length(actor) between 1 and 200),
  action     text not null check (length(action) between 1 and 100),
  target     text not null check (length(target) between 1 and 200),
  detail     text not null default '' check (length(detail) <= 4000),
  created_at timestamptz not null default now()
);
create index if not exists family_os_audit_family_idx on public.family_os_audit(family_id, id);

-- ── every member a row names is a member of that row's family ───────────────
create or replace function public.family_os_members_in_family(p_family_id uuid, p_member_ids uuid[])
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_and(exists (
    select 1 from public.family_members m where m.id = wanted.member_id and m.family_id = p_family_id
  )), true)
  from unnest(coalesce(p_member_ids, '{}'::uuid[])) as wanted(member_id);
$$;
revoke all on function public.family_os_members_in_family(uuid, uuid[]) from public, anon, authenticated;

create or replace function public.family_os_keep_members_in_family()
returns trigger language plpgsql set search_path = public as $$
declare
  row_json jsonb := to_jsonb(new);
  named uuid[] := '{}'::uuid[];
  col text;
begin
  -- Read the member columns through jsonb, so one body serves every table it
  -- fires on: a PL/pgSQL record field must exist on each firing table, and
  -- these tables name members in different columns. A column a table does
  -- not have is simply absent here.
  foreach col in array array['member_id', 'requested_by_member_id', 'decided_by_member_id', 'to_member_id'] loop
    if row_json ? col and jsonb_typeof(row_json -> col) = 'string' then
      named := named || (row_json ->> col)::uuid;
    end if;
  end loop;
  foreach col in array array['attendee_member_ids', 'approver_member_ids'] loop
    if jsonb_typeof(row_json -> col) = 'array' then
      named := named || array(select value::uuid from jsonb_array_elements_text(row_json -> col));
    end if;
  end loop;
  if not public.family_os_members_in_family(new.family_id, named) then
    raise exception 'A family OS row may only name members of its own family'
      using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.family_id is distinct from old.family_id then
    raise exception 'A family OS row stays in its family' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_keep_members_in_family() from public, anon, authenticated;

-- Linked rows stay in the family of what they link to.
create or replace function public.family_os_require_event_in_family(p_family_id uuid, p_event_id uuid)
returns void language plpgsql stable set search_path = public as $$
begin
  if not exists (select 1 from public.calendar_events e where e.id = p_event_id and e.family_id = p_family_id) then
    raise exception 'A family OS event link must name an event of its own family' using errcode = '23514';
  end if;
end;
$$;
revoke all on function public.family_os_require_event_in_family(uuid, uuid) from public, anon, authenticated;

create or replace function public.family_os_keep_links_in_family()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.family_os_workflows w where w.id = new.workflow_id and w.family_id = new.family_id) then
    raise exception 'A family OS row must link to a workflow of its own family' using errcode = '23514';
  end if;
  if tg_table_name = 'family_os_event_links' then
    -- A separate block: only the link table has event_id.
    perform public.family_os_require_event_in_family(new.family_id, (to_jsonb(new) ->> 'event_id')::uuid);
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_keep_links_in_family() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['family_os_member_bots','family_os_workflows','family_os_approvals','family_os_event_links','family_os_notifications'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_members_in_family', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.family_os_keep_members_in_family()', t || '_members_in_family', t);
  end loop;
  foreach t in array array['family_os_approvals','family_os_event_links','family_os_notifications'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_links_in_family', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.family_os_keep_links_in_family()', t || '_links_in_family', t);
  end loop;
end $$;

-- ── row level security ──────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['family_os_settings','family_os_member_bots','family_os_workflows','family_os_approvals',
                            'family_os_event_links','family_os_notifications','family_os_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;
grant usage on sequence public.family_os_audit_id_seq to service_role;

drop policy if exists family_os_settings_select on public.family_os_settings;
create policy family_os_settings_select on public.family_os_settings
  for select to authenticated using (public.is_family_member(family_id));

drop policy if exists family_os_member_bots_select on public.family_os_member_bots;
create policy family_os_member_bots_select on public.family_os_member_bots
  for select to authenticated using (public.can_manage_family(family_id) or public.is_self_member(member_id));

-- "a member it is for": the caller's own member row in this family is the
-- requester or one of the attendees.
create or replace function public.family_os_is_named(p_family_id uuid, p_member_ids uuid[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.family_members m
    where m.family_id = p_family_id and m.user_id = auth.uid() and m.is_active
      and m.id = any(coalesce(p_member_ids, '{}'::uuid[]))
  );
$$;
revoke all on function public.family_os_is_named(uuid, uuid[]) from public, anon;
grant execute on function public.family_os_is_named(uuid, uuid[]) to authenticated;

drop policy if exists family_os_workflows_select on public.family_os_workflows;
create policy family_os_workflows_select on public.family_os_workflows
  for select to authenticated using (
    public.can_manage_family(family_id)
    or public.family_os_is_named(family_id, array[requested_by_member_id] || attendee_member_ids)
  );

drop policy if exists family_os_approvals_select on public.family_os_approvals;
create policy family_os_approvals_select on public.family_os_approvals
  for select to authenticated using (
    public.can_manage_family(family_id)
    or public.family_os_is_named(family_id, array[requested_by_member_id] || attendee_member_ids || approver_member_ids)
  );

drop policy if exists family_os_event_links_select on public.family_os_event_links;
create policy family_os_event_links_select on public.family_os_event_links
  for select to authenticated using (
    public.can_manage_family(family_id) or public.family_os_is_named(family_id, attendee_member_ids)
  );

drop policy if exists family_os_notifications_select on public.family_os_notifications;
create policy family_os_notifications_select on public.family_os_notifications
  for select to authenticated using (public.can_manage_family(family_id) or public.is_self_member(to_member_id));

drop policy if exists family_os_audit_select on public.family_os_audit;
create policy family_os_audit_select on public.family_os_audit
  for select to authenticated using (public.can_manage_family(family_id));

-- updated_at, the house trigger.
do $$
declare t text;
begin
  foreach t in array array['family_os_settings','family_os_member_bots','family_os_workflows'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_' || t || '_updated', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', 'trg_' || t || '_updated', t);
  end loop;
end $$;
