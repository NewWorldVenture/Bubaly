-- Bubaly :: linked families plan together
-- ----------------------------------------------------------------------------
-- Storage for lib/family-os/kin (types.ts is the authoritative shape, store.ts
-- the port these tables back). Two families on Bubaly can link, so their
-- Chief of Staff bots can plan a shared event together (a birthday party,
-- Thanksgiving) and, under a grant from the person it is about, answer one
-- care question ("did Dad take his medicine today?") as taken / not yet.
--
-- Shape of the rule, the same split as 20261218150000 (the family OS switch):
--   * the SERVER writes. lib/family-os/kin authorizes the member in code and
--     then writes with the service role. authenticated and anon get no INSERT,
--     UPDATE or DELETE on any table here.
--   * members READ only their own side:
--       links, messages     managers (parent/adult) of either family on the link;
--       kin grants          managers of the family the grant belongs to (its
--                           label is what THAT family calls the other, so the
--                           other side learns scopes only through the server);
--       shared events,
--       outside guests      managers of the host family (the addresses are the
--                           host's address book);
--       gift claims         managers of the CLAIMING family only, never the
--                           host (a gift is a surprise);
--       received invites    managers of the guest family;
--       care grants         managers of the subject's family, and the subject;
--       care check-ins      the subject, managers of the subject's family, and
--                           the person who asked;
--       notices             the one member it is addressed to (not the
--                           family's other managers).
--   * triggers keep every row inside the families it names: members belong to
--     their family, a grant/message/invite/care grant names the two sides of
--     its link, a message is only accepted over an ACTIVE link, a care grant
--     is made by its subject (or by a parent for a child or teen subject).
--
-- Nothing here links any family, turns anything on, or writes a row. Every
-- table starts empty; a link exists only once a manager of BOTH families has
-- said yes through the app (lib/family-os/kin), and the family OS itself stays
-- behind family_os_settings.enabled (off by default).
--
-- Additive only: new tables, functions, triggers and policies. The only drops
-- are `drop trigger/policy if exists` of this migration's own objects, so it
-- is re-runnable.

-- ── links: the only record two families share ───────────────────────────────
create table if not exists public.family_os_kin_links (
  id                    uuid primary key default gen_random_uuid(),
  inviter_family_id     uuid not null references public.families(id) on delete cascade,
  -- Null until a manager of the other family redeems the code.
  invitee_family_id     uuid references public.families(id) on delete cascade,
  status                text not null default 'pending'
    check (status in ('pending','active','revoked','blocked','expired')),
  -- SHA-256 of the one-time code. The code is shown once to the inviting
  -- manager and never stored.
  code_hash             text not null unique check (length(code_hash) between 32 and 128),
  code_expires_at       timestamptz not null,
  failed_attempts       integer not null default 0 check (failed_attempts between 0 and 1000),
  -- Who did it. Kept when the member later leaves (set null), so removing one
  -- person does not tear down a link the other family relies on. The trigger
  -- requires both on the write that sets them.
  created_by_member_id  uuid references public.family_members(id) on delete set null,
  accepted_by_member_id uuid references public.family_members(id) on delete set null,
  created_at            timestamptz not null default now(),
  accepted_at           timestamptz,
  updated_at            timestamptz not null default now(),
  ended_by_family_id    uuid references public.families(id) on delete cascade,
  ended_at              timestamptz,
  check (invitee_family_id is null or invitee_family_id <> inviter_family_id),
  check (status <> 'active' or (invitee_family_id is not null and accepted_at is not null)),
  check (ended_by_family_id is null or ended_by_family_id = inviter_family_id or ended_by_family_id = invitee_family_id),
  check (status not in ('revoked','blocked') or ended_at is not null)
);
-- Two families have at most one pending-or-active link between them, whoever
-- invited whom. A pending link has no invitee yet, so the pair only exists
-- (and is checked) from the moment a code is redeemed.
create unique index if not exists family_os_kin_links_one_live_per_pair
  on public.family_os_kin_links (least(inviter_family_id, invitee_family_id), greatest(inviter_family_id, invitee_family_id))
  where status in ('pending','active') and invitee_family_id is not null;
create index if not exists family_os_kin_links_inviter_idx on public.family_os_kin_links(inviter_family_id);
create index if not exists family_os_kin_links_invitee_idx on public.family_os_kin_links(invitee_family_id);
create index if not exists family_os_kin_links_ended_by_idx on public.family_os_kin_links(ended_by_family_id);

-- ── kin grants: each side's own terms for a link ────────────────────────────
create table if not exists public.family_os_kin_grants (
  link_id                  uuid not null references public.family_os_kin_links(id) on delete cascade,
  -- The family granting: the side these terms belong to.
  family_id                uuid not null references public.families(id) on delete cascade,
  -- What this family calls the other ("Uncle Ben's family"). Private to this side.
  label                    text not null check (length(btrim(label)) between 1 and 80),
  scopes                   text[] not null default '{}'
    check (scopes <@ array['availability','invites','attendee_names']::text[]),
  auto_answer_availability boolean not null default false,
  updated_by_member_id     uuid references public.family_members(id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  primary key (link_id, family_id)
);
create index if not exists family_os_kin_grants_family_idx on public.family_os_kin_grants(family_id);

-- ── messages between Chiefs of Staff ────────────────────────────────────────
-- One row per message, readable by both sides' managers: "recorded on both
-- sides". The payload is untrusted data from the other family: the app
-- validates it before use; here it is only shape- and size-capped.
create table if not exists public.family_os_kin_messages (
  id              uuid primary key default gen_random_uuid(),
  link_id         uuid not null references public.family_os_kin_links(id) on delete cascade,
  from_family_id  uuid not null references public.families(id) on delete cascade,
  to_family_id    uuid not null references public.families(id) on delete cascade,
  kind            text not null check (kind in (
                    'event.poll','event.poll_answer','event.invite','event.rsvp','event.update',
                    'event.claim','event.reminder','care.access_request','care.ask','care.answer')),
  -- The whole KinPayload, its own `kind` included and equal to the column.
  -- Capped on its serialized size (pg_column_size would measure the
  -- compressed size and let a larger document through).
  payload         jsonb not null check (
                    jsonb_typeof(payload) = 'object'
                    and payload ->> 'kind' = kind
                    and octet_length(payload::text) <= 16384),
  -- Unique per sending family: a retried send is stored once.
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  sent_at         timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  check (from_family_id <> to_family_id),
  unique (from_family_id, idempotency_key)
);
create index if not exists family_os_kin_messages_to_idx on public.family_os_kin_messages(to_family_id, sent_at);
create index if not exists family_os_kin_messages_link_idx on public.family_os_kin_messages(link_id, sent_at);

-- ── shared events: the host family's record ─────────────────────────────────
create table if not exists public.family_os_shared_events (
  id                   uuid primary key default gen_random_uuid(),
  host_family_id       uuid not null references public.families(id) on delete cascade,
  title                text not null check (length(btrim(title)) between 1 and 200),
  audience             text not null check (audience in ('everyone','adults','kids')),
  duration_min         integer not null check (duration_min between 1 and 10080),
  -- ProposedSlot[]: times the host family is free, offered to guests.
  candidate_slots      jsonb not null default '[]'::jsonb
    check (jsonb_typeof(candidate_slots) = 'array' and jsonb_array_length(candidate_slots) <= 6),
  chosen_slot          jsonb check (chosen_slot is null or jsonb_typeof(chosen_slot) = 'object'),
  state                text not null default 'draft'
    check (state in ('draft','polling','awaiting_lock','invited','cancelled','done')),
  -- GuestFamily[]: what the host calls each linked family, its poll answers and RSVP.
  guests               jsonb not null default '[]'::jsonb
    check (jsonb_typeof(guests) = 'array' and octet_length(guests::text) <= 65536),
  -- SharedExtras: potluck, gift wish list, carpool. Gift CLAIMS are not kept
  -- here: the host can read this row, and who is bringing which gift is a
  -- surprise kept from the host. They live in family_os_shared_event_gift_claims,
  -- and this check refuses a gift item that names its claimer.
  extras               jsonb not null default '{"potluck":[],"gifts":[],"carpool":{"offers":[],"requests":[]}}'::jsonb
    check (jsonb_typeof(extras) = 'object' and octet_length(extras::text) <= 65536
           and not jsonb_path_exists(extras, '$.gifts[*] ? (@.claimedByFamilyId != null)')),
  note                 text not null default '' check (length(note) <= 2000),
  answer_by            timestamptz not null,
  rsvp_by              timestamptz,
  created_by_member_id uuid references public.family_members(id) on delete set null,
  -- Reminders already sent, as days-before values.
  reminders_sent       integer[] not null default '{}',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (state not in ('invited','done') or chosen_slot is not null)
);
create index if not exists family_os_shared_events_host_idx on public.family_os_shared_events(host_family_id, created_at desc);

-- ── outside guests: people not on Bubaly, reached by a one-person RSVP link ──
create table if not exists public.family_os_shared_event_outside_guests (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references public.family_os_shared_events(id) on delete cascade,
  host_family_id   uuid not null references public.families(id) on delete cascade,
  name             text not null check (length(btrim(name)) between 1 and 80),
  channel          text not null check (channel in ('email','sms')),
  -- Held by the host family only.
  address          text not null check (length(address) between 3 and 320),
  -- SHA-256 of the RSVP token in their link. The token itself is never stored.
  token_hash       text not null unique check (length(token_hash) between 32 and 128),
  token_expires_at timestamptz not null,
  rsvp             jsonb check (rsvp is null or jsonb_typeof(rsvp) = 'object'),
  -- The invite text waits for a host manager's yes before anything is sent.
  delivery         text not null default 'draft' check (delivery in ('draft','approved','sent','demo_recorded')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (channel <> 'email' or address like '%_@_%'),
  check (channel <> 'sms' or address ~ '^\+?[0-9][0-9 ().-]{5,24}$')
);
create index if not exists family_os_shared_event_outside_guests_event_idx on public.family_os_shared_event_outside_guests(event_id);
create index if not exists family_os_shared_event_outside_guests_host_idx on public.family_os_shared_event_outside_guests(host_family_id);

-- ── gift claims: kept from the host ─────────────────────────────────────────
-- SignupItem.claimedByFamilyId for `gift` items. The host's own row
-- (family_os_shared_events.extras) is readable by the host's managers, so a
-- claim stored there would spoil the surprise; app code hiding it is not
-- enough when the table itself is readable. Here only the claiming family's
-- managers read their claim; the server tells other guests an item is taken.
create table if not exists public.family_os_shared_event_gift_claims (
  event_id             uuid not null references public.family_os_shared_events(id) on delete cascade,
  host_family_id       uuid not null references public.families(id) on delete cascade,
  item_id              text not null check (length(item_id) between 1 and 100),
  claimed_by_family_id uuid not null references public.families(id) on delete cascade,
  claimed_at           timestamptz not null default now(),
  primary key (event_id, item_id),
  check (claimed_by_family_id <> host_family_id)
);
create index if not exists family_os_shared_event_gift_claims_host_idx on public.family_os_shared_event_gift_claims(host_family_id);
create index if not exists family_os_shared_event_gift_claims_claimer_idx on public.family_os_shared_event_gift_claims(claimed_by_family_id);

-- ── received invites: the guest family's own view ───────────────────────────
-- event_id is the HOST's shared event id, deliberately not a foreign key: the
-- guest's record must not depend on (or reveal the existence of) host rows.
create table if not exists public.family_os_received_invites (
  id                uuid primary key default gen_random_uuid(),
  -- The guest family (owner of this record).
  family_id         uuid not null references public.families(id) on delete cascade,
  link_id           uuid not null references public.family_os_kin_links(id) on delete cascade,
  host_family_id    uuid not null references public.families(id) on delete cascade,
  event_id          uuid not null,
  title             text not null check (length(btrim(title)) between 1 and 200),
  host_label        text not null check (length(btrim(host_label)) between 1 and 80),
  audience          text not null check (audience in ('everyone','adults','kids')),
  slots             jsonb not null default '[]'::jsonb
    check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) <= 6),
  slot              jsonb check (slot is null or jsonb_typeof(slot) = 'object'),
  poll_answers      jsonb check (poll_answers is null or (jsonb_typeof(poll_answers) = 'array' and jsonb_array_length(poll_answers) <= 6)),
  state             text not null
    check (state in ('poll_pending_review','poll_answered','invited','rsvp_sent','cancelled')),
  rsvp              jsonb check (rsvp is null or jsonb_typeof(rsvp) = 'object'),
  -- The event on this family's own calendar once it RSVPs yes.
  calendar_event_id uuid references public.calendar_events(id) on delete set null,
  note              text not null default '' check (length(note) <= 2000),
  extras            jsonb check (extras is null or (jsonb_typeof(extras) = 'object' and octet_length(extras::text) <= 65536)),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (family_id <> host_family_id),
  unique (family_id, host_family_id, event_id)
);
create index if not exists family_os_received_invites_host_idx on public.family_os_received_invites(host_family_id);
create index if not exists family_os_received_invites_link_idx on public.family_os_received_invites(link_id);
create index if not exists family_os_received_invites_calendar_idx on public.family_os_received_invites(calendar_event_id);

-- ── care grants: the subject's permission, one topic, named askers ──────────
create table if not exists public.family_os_care_grants (
  id                   uuid primary key default gen_random_uuid(),
  -- The subject's family.
  family_id            uuid not null references public.families(id) on delete cascade,
  subject_member_id    uuid not null references public.family_members(id) on delete cascade,
  -- The subject themselves, or a parent of a child or teen subject (trigger).
  granted_by_member_id uuid not null references public.family_members(id) on delete cascade,
  link_id              uuid not null references public.family_os_kin_links(id) on delete cascade,
  -- The linked family allowed to ask.
  asker_family_id      uuid not null references public.families(id) on delete cascade,
  -- Who in that family may ask. Ids of members of asker_family_id (trigger).
  asker_member_ids     uuid[] not null
    check (cardinality(asker_member_ids) between 1 and 20 and array_position(asker_member_ids, null) is null),
  topic                text not null check (topic in ('medication_taken_today')),
  -- A short label the asking family uses for the subject ("Dad").
  subject_ref          text not null check (length(btrim(subject_ref)) between 1 and 40),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  revoked_at           timestamptz,
  check (family_id <> asker_family_id)
);
-- One live grant per subject, asking family and topic.
create unique index if not exists family_os_care_grants_one_live
  on public.family_os_care_grants(subject_member_id, asker_family_id, topic) where revoked_at is null;
create index if not exists family_os_care_grants_family_idx on public.family_os_care_grants(family_id);
create index if not exists family_os_care_grants_granter_idx on public.family_os_care_grants(granted_by_member_id);
create index if not exists family_os_care_grants_link_idx on public.family_os_care_grants(link_id);
create index if not exists family_os_care_grants_asker_family_idx on public.family_os_care_grants(asker_family_id);

-- ── care check-ins: every ask and its answer, for the subject to see ────────
create table if not exists public.family_os_care_checkins (
  id                uuid primary key default gen_random_uuid(),
  -- The subject's family.
  family_id         uuid not null references public.families(id) on delete cascade,
  subject_member_id uuid not null references public.family_members(id) on delete cascade,
  asker_family_id   uuid not null references public.families(id) on delete cascade,
  asker_member_id   uuid not null references public.family_members(id) on delete cascade,
  topic             text not null check (topic in ('medication_taken_today')),
  answer            text not null check (answer in ('taken','not_yet','unknown','not_shared')),
  at                timestamptz not null default now(),
  check (family_id <> asker_family_id)
);
create index if not exists family_os_care_checkins_family_idx on public.family_os_care_checkins(family_id, at desc);
create index if not exists family_os_care_checkins_subject_idx on public.family_os_care_checkins(subject_member_id, at desc);
create index if not exists family_os_care_checkins_asker_family_idx on public.family_os_care_checkins(asker_family_id);
create index if not exists family_os_care_checkins_asker_idx on public.family_os_care_checkins(asker_member_id, at desc);

-- ── the families a row names are the families it belongs to ─────────────────
-- family_os_members_in_family (20261218150000) answers "is every id a member
-- of this family". Two more questions, asked by several triggers below.

-- Is the link between exactly these two families (in either direction)?
create or replace function public.family_os_kin_link_joins(p_link_id uuid, p_family_a uuid, p_family_b uuid, p_require_active boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.family_os_kin_links l
    where l.id = p_link_id
      and l.invitee_family_id is not null
      and ((l.inviter_family_id = p_family_a and l.invitee_family_id = p_family_b)
        or (l.inviter_family_id = p_family_b and l.invitee_family_id = p_family_a))
      and (not p_require_active or l.status = 'active')
  );
$$;
revoke all on function public.family_os_kin_link_joins(uuid, uuid, uuid, boolean) from public, anon, authenticated;

-- An active member of this family, with this role? (null role: any role)
create or replace function public.family_os_member_has_role(p_family_id uuid, p_member_id uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.family_members m
    where m.id = p_member_id and m.family_id = p_family_id and m.is_active
      and (p_roles is null or m.role::text = any(p_roles))
  );
$$;
revoke all on function public.family_os_member_has_role(uuid, uuid, text[]) from public, anon, authenticated;

-- links
create or replace function public.family_os_kin_links_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.created_by_member_id is null
       or not public.family_os_members_in_family(new.inviter_family_id, array[new.created_by_member_id]) then
      raise exception 'A kin link is created by a member of the inviting family' using errcode = '23514';
    end if;
  else
    if new.inviter_family_id is distinct from old.inviter_family_id
       or new.code_hash is distinct from old.code_hash
       or (old.invitee_family_id is not null and new.invitee_family_id is distinct from old.invitee_family_id)
       or (new.created_by_member_id is not null and new.created_by_member_id is distinct from old.created_by_member_id)
       or (old.accepted_by_member_id is not null and new.accepted_by_member_id is not null
           and new.accepted_by_member_id is distinct from old.accepted_by_member_id) then
      raise exception 'A kin link keeps its families, code and authors' using errcode = '23514';
    end if;
    -- Ended is ended: a revoked, blocked or expired link is never live again.
    -- A new link (a new code, both managers' yes) is the way back.
    if old.status in ('revoked','blocked','expired') and new.status is distinct from old.status then
      raise exception 'An ended kin link cannot be reopened' using errcode = '23514';
    end if;
    if old.status = 'active' and new.status in ('pending') then
      raise exception 'An active kin link cannot go back to pending' using errcode = '23514';
    end if;
  end if;
  if new.accepted_by_member_id is not null
     and (new.invitee_family_id is null
          or not public.family_os_members_in_family(new.invitee_family_id, array[new.accepted_by_member_id])) then
    raise exception 'A kin link is accepted by a member of the invited family' using errcode = '23514';
  end if;
  if new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active') and new.accepted_by_member_id is null then
    raise exception 'A kin link becomes active only when a member of the invited family accepts it' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_kin_links_guard() from public, anon, authenticated;

-- kin grants
create or replace function public.family_os_kin_grants_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.link_id is distinct from old.link_id or new.family_id is distinct from old.family_id) then
    raise exception 'A kin grant stays with its link and family' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.family_os_kin_links l
    where l.id = new.link_id and (l.inviter_family_id = new.family_id or l.invitee_family_id = new.family_id)
  ) then
    raise exception 'A kin grant belongs to one side of its link' using errcode = '23514';
  end if;
  if (tg_op = 'INSERT' and new.updated_by_member_id is null)
     or not public.family_os_members_in_family(new.family_id, array[new.updated_by_member_id]) then
    raise exception 'A kin grant is set by a member of its own family' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_kin_grants_guard() from public, anon, authenticated;

-- messages: sent only between the two sides of an ACTIVE link, and never edited.
create or replace function public.family_os_kin_messages_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A kin message is a record and is not edited' using errcode = '23514';
  end if;
  if not public.family_os_kin_link_joins(new.link_id, new.from_family_id, new.to_family_id, true) then
    raise exception 'A kin message travels only between the two families of an active link' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_kin_messages_guard() from public, anon, authenticated;

-- shared events
create or replace function public.family_os_shared_events_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.host_family_id is distinct from old.host_family_id then
    raise exception 'A shared event stays with its host family' using errcode = '23514';
  end if;
  if (tg_op = 'INSERT' and new.created_by_member_id is null)
     or not public.family_os_members_in_family(new.host_family_id, array[new.created_by_member_id]) then
    raise exception 'A shared event is created by a member of its host family' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_shared_events_guard() from public, anon, authenticated;

-- outside guests and gift claims: same host as their event.
create or replace function public.family_os_shared_event_child_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  claimer uuid;
  item text;
begin
  if tg_op = 'UPDATE' and (new.event_id is distinct from old.event_id or new.host_family_id is distinct from old.host_family_id) then
    raise exception 'A shared event''s row stays with its event' using errcode = '23514';
  end if;
  if not exists (select 1 from public.family_os_shared_events e where e.id = new.event_id and e.host_family_id = new.host_family_id) then
    raise exception 'A shared event''s row names the event''s own host family' using errcode = '23514';
  end if;
  if tg_table_name = 'family_os_shared_event_gift_claims' then
    -- Read through to_jsonb: only this table has these columns.
    claimer := (to_jsonb(new) ->> 'claimed_by_family_id')::uuid;
    item := to_jsonb(new) ->> 'item_id';
    -- The claimer is a guest family of this event, over an active link, and
    -- the item is on the event's gift list.
    if not exists (
      select 1 from public.family_os_shared_events e
      where e.id = new.event_id
        and jsonb_path_exists(e.guests, '$[*] ? (@.familyId == $f)', jsonb_build_object('f', claimer::text))
        and jsonb_path_exists(e.extras, '$.gifts[*] ? (@.id == $i)', jsonb_build_object('i', item))
    ) or not exists (
      select 1 from public.family_os_kin_links l
      where l.status = 'active'
        and least(l.inviter_family_id, l.invitee_family_id) = least(new.host_family_id, claimer)
        and greatest(l.inviter_family_id, l.invitee_family_id) = greatest(new.host_family_id, claimer)
    ) then
      raise exception 'A gift is claimed only by a linked guest family, for an item on the list' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_shared_event_child_guard() from public, anon, authenticated;

-- received invites
create or replace function public.family_os_received_invites_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.family_id is distinct from old.family_id or new.host_family_id is distinct from old.host_family_id
                           or new.event_id is distinct from old.event_id or new.link_id is distinct from old.link_id) then
    raise exception 'A received invite stays with its families, link and event' using errcode = '23514';
  end if;
  -- It arrives over an active link; it may later be updated (cancelled) after
  -- the link ends.
  if not public.family_os_kin_link_joins(new.link_id, new.family_id, new.host_family_id, tg_op = 'INSERT') then
    raise exception 'A received invite comes from the other family of an active link' using errcode = '23514';
  end if;
  if new.calendar_event_id is not null then
    perform public.family_os_require_event_in_family(new.family_id, new.calendar_event_id);
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_received_invites_guard() from public, anon, authenticated;

-- care grants
create or replace function public.family_os_care_grants_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.family_id is distinct from old.family_id or new.subject_member_id is distinct from old.subject_member_id
       or new.granted_by_member_id is distinct from old.granted_by_member_id or new.link_id is distinct from old.link_id
       or new.asker_family_id is distinct from old.asker_family_id or new.topic is distinct from old.topic then
      raise exception 'A care grant keeps its subject, granter, link, asking family and topic' using errcode = '23514';
    end if;
    if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
      raise exception 'A revoked care grant stays revoked; a new grant is the way back' using errcode = '23514';
    end if;
  end if;
  if not public.family_os_member_has_role(new.family_id, new.subject_member_id, null) then
    raise exception 'A care grant is about an active member of its own family' using errcode = '23514';
  end if;
  -- The subject grants for themselves. A parent may grant for a child or teen.
  -- No one else, adults included, grants for another adult.
  if new.granted_by_member_id <> new.subject_member_id
     and not (public.family_os_member_has_role(new.family_id, new.subject_member_id, array['child','teen'])
              and public.family_os_member_has_role(new.family_id, new.granted_by_member_id, array['parent'])) then
    raise exception 'A care grant is made by its subject, or by a parent for a child or teen' using errcode = '23514';
  end if;
  if not public.family_os_members_in_family(new.asker_family_id, new.asker_member_ids) then
    raise exception 'A care grant names askers only from the asking family' using errcode = '23514';
  end if;
  if not public.family_os_kin_link_joins(new.link_id, new.family_id, new.asker_family_id, tg_op = 'INSERT') then
    raise exception 'A care grant names the other family of an active link' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_care_grants_guard() from public, anon, authenticated;

-- care check-ins: a record, never edited.
create or replace function public.family_os_care_checkins_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'A care check-in is a record and is not edited' using errcode = '23514';
  end if;
  if not public.family_os_members_in_family(new.family_id, array[new.subject_member_id]) then
    raise exception 'A care check-in is about a member of its own family' using errcode = '23514';
  end if;
  if not public.family_os_members_in_family(new.asker_family_id, array[new.asker_member_id]) then
    raise exception 'A care check-in''s asker is a member of the asking family' using errcode = '23514';
  end if;
  -- The ask arrived as a message, so over an ACTIVE link between the two
  -- families. A refused ask (not_shared) is still recorded for the subject to
  -- see, so no grant is required here.
  if not exists (
    select 1 from public.family_os_kin_links l
    where l.status = 'active'
      and least(l.inviter_family_id, l.invitee_family_id) = least(new.family_id, new.asker_family_id)
      and greatest(l.inviter_family_id, l.invitee_family_id) = greatest(new.family_id, new.asker_family_id)
  ) then
    raise exception 'A care check-in comes from a family with an active link' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_care_checkins_guard() from public, anon, authenticated;

-- ── notices ─────────────────────────────────────────────────────────────────
-- What a family's own Chief of Staff tells one of its own members about the
-- linked-family work: "The Okafors are coming", "Dad has taken today's
-- medicine". Written by the server only; read by that member alone.
create table if not exists public.family_os_kin_notices (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families(id) on delete cascade,
  to_member_id  uuid not null references public.family_members(id) on delete cascade,
  body          text not null check (length(btrim(body)) >= 1 and length(body) <= 2000),
  about         text not null default '' check (length(about) <= 64),
  at            timestamptz not null default now(),
  read_at       timestamptz
);
create index if not exists family_os_kin_notices_member_idx on public.family_os_kin_notices(to_member_id, at desc);
create index if not exists family_os_kin_notices_family_idx on public.family_os_kin_notices(family_id);

create or replace function public.family_os_kin_notices_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.family_id, new.to_member_id, new.body, new.about, new.at)
      is distinct from (old.family_id, old.to_member_id, old.body, old.about, old.at) then
    raise exception 'A notice is not edited; only read_at changes' using errcode = '23514';
  end if;
  if not public.family_os_members_in_family(new.family_id, array[new.to_member_id]) then
    raise exception 'A notice goes to a member of its own family' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_kin_notices_guard() from public, anon, authenticated;

drop trigger if exists family_os_kin_links_guard on public.family_os_kin_links;
create trigger family_os_kin_links_guard before insert or update on public.family_os_kin_links
  for each row execute function public.family_os_kin_links_guard();
drop trigger if exists family_os_kin_grants_guard on public.family_os_kin_grants;
create trigger family_os_kin_grants_guard before insert or update on public.family_os_kin_grants
  for each row execute function public.family_os_kin_grants_guard();
drop trigger if exists family_os_kin_messages_guard on public.family_os_kin_messages;
create trigger family_os_kin_messages_guard before insert or update on public.family_os_kin_messages
  for each row execute function public.family_os_kin_messages_guard();
drop trigger if exists family_os_shared_events_guard on public.family_os_shared_events;
create trigger family_os_shared_events_guard before insert or update on public.family_os_shared_events
  for each row execute function public.family_os_shared_events_guard();
drop trigger if exists family_os_shared_event_outside_guests_guard on public.family_os_shared_event_outside_guests;
create trigger family_os_shared_event_outside_guests_guard before insert or update on public.family_os_shared_event_outside_guests
  for each row execute function public.family_os_shared_event_child_guard();
drop trigger if exists family_os_shared_event_gift_claims_guard on public.family_os_shared_event_gift_claims;
create trigger family_os_shared_event_gift_claims_guard before insert or update on public.family_os_shared_event_gift_claims
  for each row execute function public.family_os_shared_event_child_guard();
drop trigger if exists family_os_received_invites_guard on public.family_os_received_invites;
create trigger family_os_received_invites_guard before insert or update on public.family_os_received_invites
  for each row execute function public.family_os_received_invites_guard();
drop trigger if exists family_os_care_grants_guard on public.family_os_care_grants;
create trigger family_os_care_grants_guard before insert or update on public.family_os_care_grants
  for each row execute function public.family_os_care_grants_guard();
drop trigger if exists family_os_care_checkins_guard on public.family_os_care_checkins;
create trigger family_os_care_checkins_guard before insert or update on public.family_os_care_checkins
  for each row execute function public.family_os_care_checkins_guard();
drop trigger if exists family_os_kin_notices_guard on public.family_os_kin_notices;
create trigger family_os_kin_notices_guard before insert or update on public.family_os_kin_notices
  for each row execute function public.family_os_kin_notices_guard();

-- ── row level security ──────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['family_os_kin_links','family_os_kin_grants','family_os_kin_messages',
                            'family_os_shared_events','family_os_shared_event_outside_guests',
                            'family_os_shared_event_gift_claims','family_os_received_invites',
                            'family_os_care_grants','family_os_care_checkins','family_os_kin_notices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- A link and its messages: managers of either family. (A pending link has no
-- invitee yet, so only the inviting family's managers see it.)
drop policy if exists family_os_kin_links_select on public.family_os_kin_links;
create policy family_os_kin_links_select on public.family_os_kin_links
  for select to authenticated using (
    public.can_manage_family(inviter_family_id)
    or (invitee_family_id is not null and public.can_manage_family(invitee_family_id))
  );

drop policy if exists family_os_kin_messages_select on public.family_os_kin_messages;
create policy family_os_kin_messages_select on public.family_os_kin_messages
  for select to authenticated using (public.can_manage_family(from_family_id) or public.can_manage_family(to_family_id));

-- A grant: only its own family. Its label is what this family privately calls
-- the other; the other side learns the scopes it may use through the server.
drop policy if exists family_os_kin_grants_select on public.family_os_kin_grants;
create policy family_os_kin_grants_select on public.family_os_kin_grants
  for select to authenticated using (public.can_manage_family(family_id));

-- The host's event and its outside guests' names and addresses: host managers.
drop policy if exists family_os_shared_events_select on public.family_os_shared_events;
create policy family_os_shared_events_select on public.family_os_shared_events
  for select to authenticated using (public.can_manage_family(host_family_id));

drop policy if exists family_os_shared_event_outside_guests_select on public.family_os_shared_event_outside_guests;
create policy family_os_shared_event_outside_guests_select on public.family_os_shared_event_outside_guests
  for select to authenticated using (public.can_manage_family(host_family_id));

-- A gift claim: the claiming family's managers. Not the host: it's a surprise.
drop policy if exists family_os_shared_event_gift_claims_select on public.family_os_shared_event_gift_claims;
create policy family_os_shared_event_gift_claims_select on public.family_os_shared_event_gift_claims
  for select to authenticated using (public.can_manage_family(claimed_by_family_id));

-- A received invite: the guest family's managers. Not every member: the row
-- carries what a parent typed in the RSVP (an allergy, "arriving late") and
-- the host's sign-up lists. The rest of the family sees the party the way
-- they see any plan, on the family calendar once a parent RSVPs yes
-- (calendar_event_id), under the calendar's own rules.
drop policy if exists family_os_received_invites_select on public.family_os_received_invites;
create policy family_os_received_invites_select on public.family_os_received_invites
  for select to authenticated using (public.can_manage_family(family_id));

-- A care grant: managers of the subject's family, and the subject.
drop policy if exists family_os_care_grants_select on public.family_os_care_grants;
create policy family_os_care_grants_select on public.family_os_care_grants
  for select to authenticated using (public.can_manage_family(family_id) or public.is_self_member(subject_member_id));

-- A care check-in: the subject, managers of the subject's family, and the
-- person who asked. is_self_member (0272) is the security-definer helper that
-- asks "is this member row the caller's own"; it reads family_members across
-- families, so it answers for the asker in the other family too.
drop policy if exists family_os_care_checkins_select on public.family_os_care_checkins;
create policy family_os_care_checkins_select on public.family_os_care_checkins
  for select to authenticated using (
    public.is_self_member(subject_member_id)
    or public.can_manage_family(family_id)
    or public.is_self_member(asker_member_id)
  );

-- A notice: only the member it was written to.
drop policy if exists family_os_kin_notices_select on public.family_os_kin_notices;
create policy family_os_kin_notices_select on public.family_os_kin_notices
  for select to authenticated using (public.is_self_member(to_member_id));

-- updated_at, the house trigger.
do $$
declare t text;
begin
  foreach t in array array['family_os_kin_links','family_os_kin_grants','family_os_shared_events',
                            'family_os_shared_event_outside_guests','family_os_received_invites',
                            'family_os_care_grants'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_' || t || '_updated', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', 'trg_' || t || '_updated', t);
  end loop;
end $$;
