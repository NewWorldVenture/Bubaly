-- Bubaly :: 20261218214500 - a family member leaves a short comment on an event
-- ----------------------------------------------------------------------------
-- "I'll drive", "bring shin guards": a few words on a calendar event that the
-- whole family sees on the event. Nothing stored them before; families wrote
-- them into the event's description, where the next edit overwrote them.
--
-- One table, family-scoped, and deliberately small:
--
--   * READ   any active member of the event's family (is_family_member), the
--            same audience the event itself has (01050).
--   * WRITE  any active member of the family who is not a guest, as
--            THEMSELVES: the row names the caller's own active member row in
--            that family and the caller's own account. That is the calendar's
--            own rule (0464: a guest looks and does not write; a child adding
--            to the family's calendar is the feature, so children comment too).
--   * DELETE the comment's author, or a parent or adult of the family
--            (can_manage_family), as 0479 lets a manager clear any reminder.
--   * EDIT   nobody. A comment is said once; to change it, delete it and say
--            it again. No UPDATE policy and no UPDATE grant.
--
-- The event must be in the comment's own family. The INSERT policy checks the
-- row's family only, and the foreign key names calendar_events(id) alone, so
-- 0311's `reference_shares_family()` is wired onto `event_id` (and onto
-- `author_member_id`, though the policy already pins that one to the caller).
--
-- The text is 1 to 500 characters once trimmed, enforced here as well as in the
-- server action, so a direct PostgREST call cannot store a page of text.
--
-- `idempotency_key` is 0256's column, so a retried assistant step or a
-- double-tapped Send writes one comment, not two.
--
-- The service role (the assistant's approved runs, crons) is exempt from RLS as
-- everywhere; the service layer (lib/services/calendar/comments.ts) applies the
-- same rules for it in application code.
--
-- Probe: docs/audit/a-family-member-comments-on-an-event-check.sql.

create table if not exists public.event_comments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  author_member_id uuid references public.family_members(id) on delete set null,
  author_id uuid default auth.uid() references auth.users(id) on delete set null,
  body text not null,
  idempotency_key text,
  created_at timestamptz not null default now(),
  constraint event_comments_body_length check (char_length(btrim(body)) between 1 and 500)
);

comment on table public.event_comments is
  'Short notes family members leave on a calendar event ("I''ll drive"). Read by the event''s family; written by a non-guest member as themselves; deleted by the author or a parent/adult. Never edited.';

create index if not exists event_comments_family_event_idx
  on public.event_comments (family_id, event_id, created_at);
create index if not exists event_comments_event_idx
  on public.event_comments (event_id);
create index if not exists event_comments_author_member_idx
  on public.event_comments (author_member_id);
create index if not exists event_comments_author_idx
  on public.event_comments (author_id);
create unique index if not exists event_comments_idempotency_key_uniq
  on public.event_comments (family_id, idempotency_key)
  where idempotency_key is not null;

alter table public.event_comments enable row level security;

drop policy if exists event_comments_select on public.event_comments;
drop policy if exists event_comments_insert on public.event_comments;
drop policy if exists event_comments_delete on public.event_comments;

create policy event_comments_select on public.event_comments
  for select to authenticated
  using (public.is_family_member(family_id));

-- As yourself, in a family you are an active, non-guest member of. The member
-- row is checked in THIS family (is_self_member alone would accept a member row
-- from another family the caller also belongs to).
create policy event_comments_insert on public.event_comments
  for insert to authenticated
  with check (
    public.is_family_member(family_id)
    and author_id = auth.uid()
    and author_member_id in (
      select fm.id from public.family_members fm
      where fm.family_id = event_comments.family_id
        and fm.user_id = auth.uid()
        and fm.is_active
    )
    and coalesce(public.family_role(family_id)::text, 'guest') <> 'guest'
  );

create policy event_comments_delete on public.event_comments
  for delete to authenticated
  using (
    public.can_manage_family(family_id)
    or (
      public.is_family_member(family_id)
      and author_id = auth.uid()
      and author_member_id in (
        select fm.id from public.family_members fm
        where fm.family_id = event_comments.family_id
          and fm.user_id = auth.uid()
          and fm.is_active
      )
    )
  );

-- Column grants: a client reads, adds (the columns above only) and deletes.
revoke all on public.event_comments from anon, authenticated;
grant select, delete on public.event_comments to authenticated;
grant insert (family_id, event_id, author_member_id, author_id, body, idempotency_key)
  on public.event_comments to authenticated;
grant all on public.event_comments to service_role;

-- A guest looks and does not write (0464), here as on the event itself.
drop trigger if exists trg_event_comments_not_a_guests on public.event_comments;
create trigger trg_event_comments_not_a_guests
  before insert or update or delete on public.event_comments
  for each row execute function public.household_write_is_not_a_guests();

-- The event and the author are in the comment's own family (0311).
drop trigger if exists trg_event_comments_event_id_family on public.event_comments;
create trigger trg_event_comments_event_id_family
  before insert or update of event_id, family_id on public.event_comments
  for each row execute function public.reference_shares_family('event_id', 'calendar_events');

drop trigger if exists trg_event_comments_author_member_id_family on public.event_comments;
create trigger trg_event_comments_author_member_id_family
  before insert or update of author_member_id, family_id on public.event_comments
  for each row execute function public.reference_shares_family('author_member_id', 'family_members');
