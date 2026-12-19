-- Bubaly :: 20261219001000 - a sensitive memory stays sensitive
-- ----------------------------------------------------------------------------
-- Review of #1228 (20261218184500, digital twin memory): the trigger
-- member_memory_keeps_its_place() pinned a memory's family, owner, source,
-- creation time, author and correction, but not `is_sensitive`.
--
-- The UPDATE policy lets the member a family-wide memory is ABOUT change it
-- (may_change_member_memory: manager, author, or subject). So a child whose
-- sensitive family memory ("Ava's anxiety medication") was flagged by the
-- service could send `.update({ is_sensitive: false })` from the browser
-- client, and may_read_member_memory's `not coalesce(p_is_sensitive, true)`
-- branch would then show it to every active member, guests included.
--
-- Fix: the same function, with one added rule on UPDATE. When a client role
-- (`current_user in ('authenticated','anon')`, the pattern of the other guard
-- triggers, 0458/0482/20261218162646) turns is_sensitive from true to false,
-- the caller must be able to manage the family (can_manage_family: a parent or
-- adult), or the update is refused with 42501. Setting the flag, keeping it,
-- and every other change are untouched. The service role, migrations and
-- security definer callers (touch_member_memories) are not asked, as before.
--
-- Everything else in the function is byte-for-byte as 20261218184500 has it;
-- it stays SECURITY INVOKER (that is what makes current_user the caller's
-- role) with `set search_path = public`. The trigger itself is not recreated:
-- `create or replace` swaps the body under the existing trigger.
--
-- Probe: docs/audit/a-child-cannot-unmark-a-sensitive-memory-check.sql.

create or replace function public.member_memory_keeps_its_place()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_old public.member_memories%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.source = 'agent' and new.consent_state = 'confirmed' then
      raise exception 'an agent''s memory starts as a proposal; a person confirms it'
        using errcode = '42501';
    end if;
    if new.owner_member_id is not null and not exists (
         select 1 from public.family_members fm
          where fm.id = new.owner_member_id and fm.family_id = new.family_id) then
      raise exception 'a memory''s owner is a member of its family' using errcode = '42501';
    end if;
    if new.subject_member_id is not null and not exists (
         select 1 from public.family_members fm
          where fm.id = new.subject_member_id and fm.family_id = new.family_id) then
      raise exception 'a memory''s subject is a member of its family' using errcode = '42501';
    end if;
    if new.consent_state = 'confirmed' then
      new.confirmed_by := coalesce(auth.uid(), new.created_by);
      new.confirmed_at := now();
    else
      new.confirmed_by := null;
      new.confirmed_at := null;
    end if;
    if new.supersedes_id is not null then
      -- Read under the caller's own RLS: a row they cannot see cannot be
      -- corrected. A correction stays in the corrected row's place.
      select * into v_old from public.member_memories m where m.id = new.supersedes_id;
      if not found
         or v_old.family_id <> new.family_id
         or v_old.scope <> new.scope
         or v_old.owner_member_id is distinct from new.owner_member_id then
        raise exception 'a correction replaces a memory in the same family, scope and owner'
          using errcode = '42501';
      end if;
      if auth.uid() is not null and not public.may_change_member_memory(
           v_old.family_id, v_old.scope, v_old.owner_member_id, v_old.subject_member_id,
           v_old.created_by, v_old.is_sensitive) then
        raise exception 'only someone who may change a memory may correct it'
          using errcode = '42501';
      end if;
    end if;
    new.created_at := coalesce(new.created_at, now());
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE
  if new.family_id is distinct from old.family_id
     or new.owner_member_id is distinct from old.owner_member_id
     or new.source is distinct from old.source
     or new.created_at is distinct from old.created_at then
    raise exception 'a memory keeps its family, owner, source and creation time'
      using errcode = '42501';
  end if;
  if new.created_by is distinct from old.created_by and new.created_by is not null then
    raise exception 'a memory keeps its author' using errcode = '42501';
  end if;
  if new.supersedes_id is distinct from old.supersedes_id and new.supersedes_id is not null then
    raise exception 'a memory keeps the memory it corrects' using errcode = '42501';
  end if;
  -- 20261219001000: a sensitive memory stays sensitive unless someone who can
  -- manage the family says otherwise. Without this the member it is ABOUT (a
  -- child, say) could clear the flag, and may_read_member_memory would then
  -- hand it to every member, guests included. Client roles only, as in the
  -- other guard triggers (0458/0482): the service role, migrations and
  -- security definer callers are not asked.
  if old.is_sensitive and not coalesce(new.is_sensitive, false)
     and current_user in ('authenticated', 'anon')
     and not coalesce(public.can_manage_family(old.family_id), false) then
    raise exception 'only a parent or adult can mark a sensitive memory as not sensitive'
      using errcode = '42501';
  end if;
  -- Only a CHANGED subject is checked: a cascade that clears it is always
  -- fine, and the owner never changes (above).
  if new.subject_member_id is not null
     and new.subject_member_id is distinct from old.subject_member_id
     and not exists (
       select 1 from public.family_members fm
        where fm.id = new.subject_member_id and fm.family_id = new.family_id) then
    raise exception 'a memory''s subject is a member of its family' using errcode = '42501';
  end if;
  if new.consent_state = 'confirmed' and old.consent_state <> 'confirmed' then
    new.confirmed_by := coalesce(auth.uid(), new.confirmed_by);
    new.confirmed_at := now();
  elsif new.consent_state <> 'confirmed' then
    new.confirmed_by := null;
    new.confirmed_at := null;
  else
    -- Kept as it was, except that the auth.users FK may clear confirmed_by
    -- when that account is deleted.
    new.confirmed_by := case when new.confirmed_by is null then null else old.confirmed_by end;
    new.confirmed_at := old.confirmed_at;
  end if;
  if new.last_recalled_at is distinct from old.last_recalled_at
     and coalesce(current_setting('bubaly.member_memory_touch', true), '') = 'on' then
    new.updated_at := old.updated_at;
  else
    new.updated_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.member_memory_keeps_its_place() from public, anon, authenticated;

-- ── Self-check ─────────────────────────────────────────────────────────────

do $$
declare
  v_src text;
begin
  select p.prosrc into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'member_memory_keeps_its_place';
  if v_src is null or position('old.is_sensitive and not coalesce(new.is_sensitive, false)' in v_src) = 0 then
    raise exception '20261219001000: member_memory_keeps_its_place does not guard is_sensitive';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'member_memory_keeps_its_place' and p.prosecdef) then
    raise exception '20261219001000: member_memory_keeps_its_place must run as the caller so current_user is the client role';
  end if;
  if has_function_privilege('anon', 'public.member_memory_keeps_its_place()', 'execute')
     or has_function_privilege('authenticated', 'public.member_memory_keeps_its_place()', 'execute') then
    raise exception '20261219001000: member_memory_keeps_its_place is executable by a client role';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.member_memories'::regclass
                    and tgname = 'member_memories_keep_their_place' and not tgisinternal) then
    raise exception '20261219001000: member_memories_keep_their_place trigger is missing';
  end if;
  raise notice '20261219001000 OK: only someone who can manage the family can mark a sensitive memory as not sensitive';
end
$$;
