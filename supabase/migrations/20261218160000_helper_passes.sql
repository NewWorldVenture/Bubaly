-- Bubaly :: 20261218160000 - helper passes
-- ----------------------------------------------------------------------------
-- A babysitter, a grandparent, a tutor or a house sitter is not a family
-- member: no login, no `family_members` row, no role. A parent gives them a
-- HELPER PASS instead: a time-limited link (/h/<token>) to one card of
-- household information and to the family's Chief of Staff, which answers from
-- that card and nothing else (lib/helpers/templates.ts says what each kind of
-- helper may see; lib/helpers/pass.ts decides, from the row and the clock,
-- whether a pass works).
--
-- Who touches what:
--
--   helper_passes          a parent or adult of the family (can_manage_family)
--                          reads, creates and edits them; nobody deletes one
--                          from a client (revoking keeps the log).
--   helper_pass_events     the log. Written only by the server (service role);
--                          read by the family's managers.
--   helper_pass_questions  what a helper asked the parents. Filed only by the
--                          server (the helper has no session); read and
--                          answered by the family's managers.
--
-- The helper themself never reaches these tables: /h/<token> is served by a
-- server route with the service role, which hashes the token (SHA-256; only
-- the hash is stored) and checks the window before reading anything.
--
-- Guard TRIGGERS that raise 42501, not narrower policies, for 0464's reason: a
-- restrictive UPDATE policy FILTERS, PostgREST answers `error: null` and the
-- screen reports a change that never happened. A client caller is detected as
-- in 0458/0482: `current_user in ('authenticated','anon')` inside a SECURITY
-- INVOKER trigger. The service role, migrations and FK cascades are exempt
-- from the guards (not from the CHECK constraints, which hold for everyone).
--
-- Ceilings (the longest a single pass may run) mirror TEMPLATE_SPECS.maxMinutes
-- in lib/helpers/templates.ts; tests/a-helper-pass-is-a-parents-to-make.test.ts
-- keeps the two in step:
--
--   babysitter   24 hours      grandparent  14 days
--   tutor         4 hours      house_sitter 30 days
--
-- Probe: docs/audit/helper-passes-check.sql.
--
-- Idempotent: create … if not exists, create or replace, drop … if exists.

-- ════════════════════════════════════════════════════════════════════════════
-- Tables
-- ════════════════════════════════════════════════════════════════════════════
create table if not exists public.helper_passes (
  id                 uuid primary key default gen_random_uuid(),
  family_id          uuid not null references public.families(id) on delete cascade,
  template           text not null
                       check (template in ('babysitter', 'grandparent', 'tutor', 'house_sitter')),
  helper_name        text not null
                       check (char_length(btrim(helper_name)) between 1 and 80),
  helper_contact     text
                       check (helper_contact is null or char_length(helper_contact) <= 200),
  covered_member_ids uuid[] not null default '{}'
                       check (cardinality(covered_member_ids) <= 20
                              and array_position(covered_member_ids, null) is null),
  sections           text[] not null default '{}'
                       check (sections <@ array['children', 'allergies', 'medications', 'conditions',
                                                'bedtime', 'schedule', 'emergency', 'house_notes',
                                                'wifi', 'access_codes', 'pets']::text[]
                              and array_position(sections, null) is null),
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  token_hash         text not null unique
                       check (token_hash ~ '^[0-9a-f]{64}$'),
  code_word          text
                       check (code_word is null or char_length(code_word) <= 40),
  parent_note        text
                       check (parent_note is null or char_length(parent_note) <= 1000),
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  revoked_at         timestamptz,
  revoked_by         uuid references auth.users(id) on delete set null,
  ended_by_helper_at timestamptz,
  last_opened_at     timestamptz,
  constraint helper_passes_window_check
    check (ends_at > starts_at and ends_at - starts_at <= interval '30 days')
);

create index if not exists idx_helper_passes_family_ends
  on public.helper_passes (family_id, ends_at desc);

comment on table public.helper_passes is
  'A time-limited, scoped link for a helper who is not a family member (babysitter, grandparent, tutor, house sitter). Only the SHA-256 hash of the link token is stored; /h/<token> is served by the service role. Parents and adults of the family create, extend and revoke passes; nobody deletes one from a client.';

create table if not exists public.helper_pass_events (
  id         uuid primary key default gen_random_uuid(),
  pass_id    uuid not null references public.helper_passes(id) on delete cascade,
  family_id  uuid not null references public.families(id) on delete cascade,
  kind       text not null
               check (kind in ('opened', 'asked', 'forwarded', 'emergency', 'note',
                               'ended_by_helper', 'created', 'extended', 'revoked', 'link_rotated')),
  topic      text check (topic is null or char_length(topic) <= 40),
  detail     text check (detail is null or char_length(detail) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists idx_helper_pass_events_pass_created
  on public.helper_pass_events (pass_id, created_at desc);
create index if not exists idx_helper_pass_events_family_created
  on public.helper_pass_events (family_id, created_at desc);

comment on table public.helper_pass_events is
  'What happened on a helper pass (opened, asked, emergency, revoked …). Written only by the server (service role); read by the family''s parents and adults.';

create table if not exists public.helper_pass_questions (
  id          uuid primary key default gen_random_uuid(),
  pass_id     uuid not null references public.helper_passes(id) on delete cascade,
  family_id   uuid not null references public.families(id) on delete cascade,
  question    text not null check (char_length(btrim(question)) between 1 and 500),
  answer      text check (answer is null or char_length(answer) <= 1000),
  answered_by uuid references auth.users(id) on delete set null,
  answered_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists idx_helper_pass_questions_pass_created
  on public.helper_pass_questions (pass_id, created_at desc);
create index if not exists idx_helper_pass_questions_family_created
  on public.helper_pass_questions (family_id, created_at desc);

comment on table public.helper_pass_questions is
  'A question a helper on a pass sent to the parents because the card did not answer it. Filed only by the server (the helper has no session); the family''s parents and adults read it and write the answer.';

-- ════════════════════════════════════════════════════════════════════════════
-- Ceilings — TEMPLATE_SPECS.maxMinutes in lib/helpers/templates.ts
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.helper_pass_max_duration(p_template text)
returns interval
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case p_template
    when 'babysitter'   then interval '24 hours'
    when 'grandparent'  then interval '14 days'
    when 'tutor'        then interval '4 hours'
    when 'house_sitter' then interval '30 days'
  end
$$;

comment on function public.helper_pass_max_duration(text) is
  'The longest a single helper pass of this template may run; mirrors TEMPLATE_SPECS.maxMinutes in lib/helpers/templates.ts. NULL for an unknown template.';

-- ════════════════════════════════════════════════════════════════════════════
-- Guard: a pass is a parent's to make, extend and revoke — and nothing else
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.helper_pass_is_a_parents_to_make()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  ceiling_ interval;
  stray    uuid;
begin
  if current_user not in ('authenticated', 'anon') then
    return new; -- service role, migrations, cascades: the server's own writes
  end if;

  if tg_op = 'INSERT' then
    -- Only the server records who opened, ended or revoked a pass.
    new.created_by         := auth.uid();
    new.revoked_at         := null;
    new.revoked_by         := null;
    new.ended_by_helper_at := null;
    new.last_opened_at     := null;
    new.created_at         := now();
    new.updated_at         := now();

    if new.ends_at <= now() then
      raise exception 'A helper pass has to end in the future.'
        using errcode = 'insufficient_privilege';
    end if;
  else
    -- UPDATE
    if old.revoked_at is not null then
      raise exception 'A revoked helper pass cannot be changed. Make a new one.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.family_id is distinct from old.family_id
       or new.template is distinct from old.template
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.starts_at is distinct from old.starts_at then
      raise exception 'A helper pass keeps its family, kind, start and author. Make a new one instead.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.token_hash is distinct from old.token_hash then
      raise exception 'A helper pass link is changed only by the server.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.ended_by_helper_at is distinct from old.ended_by_helper_at
       or new.last_opened_at is distinct from old.last_opened_at
       or (new.revoked_by is distinct from old.revoked_by and new.revoked_at is null) then
      raise exception 'Only the server records when a helper opened or ended a pass.'
        using errcode = 'insufficient_privilege';
    end if;

    if new.revoked_at is not null then
      -- null -> a value, never back (old.revoked_at is null here)
      new.revoked_at := now();
      new.revoked_by := auth.uid();
    end if;
    new.updated_at := now();
  end if;

  -- Both: the length stays within the kind's ceiling …
  ceiling_ := public.helper_pass_max_duration(new.template);
  if ceiling_ is null then
    raise exception 'Unknown helper pass kind %.', new.template
      using errcode = 'insufficient_privilege';
  end if;
  if new.ends_at <= new.starts_at then
    raise exception 'A helper pass has to end after it starts.'
      using errcode = 'insufficient_privilege';
  end if;
  if new.ends_at - new.starts_at > ceiling_ then
    raise exception 'A % pass can run at most %.', replace(new.template, '_', ' '), ceiling_
      using errcode = 'insufficient_privilege';
  end if;

  -- … and covers only active members of its own family.
  if tg_op = 'INSERT' or new.covered_member_ids is distinct from old.covered_member_ids then
    select m.id into stray
      from unnest(new.covered_member_ids) as m(id)
     where not exists (select 1 from public.family_members fm
                        where fm.id = m.id
                          and fm.family_id = new.family_id
                          and fm.is_active)
     limit 1;
    if found then
      raise exception 'A helper pass can only cover active members of its own family.'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  return new;
end
$$;

comment on function public.helper_pass_is_a_parents_to_make() is
  'Guard on helper_passes for client callers (authenticated/anon): pins the author and the server-only columns on insert; freezes family, kind, start, author, token hash and the helper''s own marks on update; a revoke is one-way and stamped with now() and the caller; a revoked pass is frozen; the window stays within the kind''s ceiling; covered members are active members of the same family. Raises 42501. The service role is exempt.';

revoke all on function public.helper_pass_is_a_parents_to_make() from public, anon, authenticated;

drop trigger if exists trg_helper_passes_parents_to_make on public.helper_passes;
create trigger trg_helper_passes_parents_to_make
  before insert or update on public.helper_passes
  for each row execute function public.helper_pass_is_a_parents_to_make();

-- ════════════════════════════════════════════════════════════════════════════
-- Events and questions belong to their pass's family
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.helper_pass_row_follows_its_pass()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  pass_family uuid;
begin
  select p.family_id into pass_family from public.helper_passes p where p.id = new.pass_id;
  if pass_family is null then
    raise exception 'No such helper pass.'
      using errcode = 'foreign_key_violation';
  end if;
  if new.family_id is null then
    new.family_id := pass_family;
  elsif new.family_id is distinct from pass_family then
    raise exception 'A helper pass row belongs to its pass''s family.'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

comment on function public.helper_pass_row_follows_its_pass() is
  'Keeps helper_pass_events.family_id and helper_pass_questions.family_id equal to their pass''s family (filled when null, refused with 23514 when different). Applies to every caller.';

revoke all on function public.helper_pass_row_follows_its_pass() from public, anon, authenticated;

drop trigger if exists trg_helper_pass_events_follow_pass on public.helper_pass_events;
create trigger trg_helper_pass_events_follow_pass
  before insert or update on public.helper_pass_events
  for each row execute function public.helper_pass_row_follows_its_pass();

drop trigger if exists trg_helper_pass_questions_follow_pass on public.helper_pass_questions;
create trigger trg_helper_pass_questions_follow_pass
  before insert or update on public.helper_pass_questions
  for each row execute function public.helper_pass_row_follows_its_pass();

-- ════════════════════════════════════════════════════════════════════════════
-- Guard: a manager writes the answer, and only the answer
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.helper_question_is_answered_not_rewritten()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.question is distinct from old.question
     or new.pass_id is distinct from old.pass_id
     or new.family_id is distinct from old.family_id
     or new.created_at is distinct from old.created_at then
    raise exception 'A helper''s question stays as they asked it; only the answer can be written.'
      using errcode = 'insufficient_privilege';
  end if;
  if new.answer is distinct from old.answer then
    if new.answer is null then
      new.answered_by := null;
      new.answered_at := null;
    else
      new.answered_by := auth.uid();
      new.answered_at := now();
    end if;
  else
    new.answered_by := old.answered_by;
    new.answered_at := old.answered_at;
  end if;
  return new;
end
$$;

comment on function public.helper_question_is_answered_not_rewritten() is
  'Guard on helper_pass_questions UPDATE for client callers: only answer changes; answered_by and answered_at are stamped with the caller and now(). Raises 42501. The service role is exempt.';

revoke all on function public.helper_question_is_answered_not_rewritten() from public, anon, authenticated;

drop trigger if exists trg_helper_pass_questions_answer_only on public.helper_pass_questions;
create trigger trg_helper_pass_questions_answer_only
  before update on public.helper_pass_questions
  for each row execute function public.helper_question_is_answered_not_rewritten();

-- ════════════════════════════════════════════════════════════════════════════
-- Row level security and grants
-- ════════════════════════════════════════════════════════════════════════════
alter table public.helper_passes         enable row level security;
alter table public.helper_pass_events    enable row level security;
alter table public.helper_pass_questions enable row level security;

revoke all on public.helper_passes         from anon, authenticated;
revoke all on public.helper_pass_events    from anon, authenticated;
revoke all on public.helper_pass_questions from anon, authenticated;

grant select, insert, update on public.helper_passes to authenticated;
grant select on public.helper_pass_events to authenticated;
grant select on public.helper_pass_questions to authenticated;
-- answered_by and answered_at may be sent (a screen that sends them is not
-- refused) but the guard stamps both with the caller and now() regardless.
grant update (answer, answered_by, answered_at) on public.helper_pass_questions to authenticated;

grant all on public.helper_passes         to service_role;
grant all on public.helper_pass_events    to service_role;
grant all on public.helper_pass_questions to service_role;

-- helper_passes: read, create, edit by the family's managers. No delete policy:
-- a parent revokes a pass, and its log stays.
drop policy if exists helper_passes_select on public.helper_passes;
create policy helper_passes_select on public.helper_passes
  for select to authenticated
  using (public.can_manage_family(family_id));

drop policy if exists helper_passes_insert on public.helper_passes;
create policy helper_passes_insert on public.helper_passes
  for insert to authenticated
  with check (public.can_manage_family(family_id));

drop policy if exists helper_passes_update on public.helper_passes;
create policy helper_passes_update on public.helper_passes
  for update to authenticated
  using (public.can_manage_family(family_id))
  with check (public.can_manage_family(family_id));

-- helper_pass_events: read by the family's managers; written by the server only.
drop policy if exists helper_pass_events_select on public.helper_pass_events;
create policy helper_pass_events_select on public.helper_pass_events
  for select to authenticated
  using (public.can_manage_family(family_id));

-- helper_pass_questions: read and answered by the family's managers; filed by
-- the server only.
drop policy if exists helper_pass_questions_select on public.helper_pass_questions;
create policy helper_pass_questions_select on public.helper_pass_questions
  for select to authenticated
  using (public.can_manage_family(family_id));

drop policy if exists helper_pass_questions_update on public.helper_pass_questions;
create policy helper_pass_questions_update on public.helper_pass_questions
  for update to authenticated
  using (public.can_manage_family(family_id))
  with check (public.can_manage_family(family_id));
