-- Bubaly :: 20261218184500 - a digital twin remembers only what its person may see
-- ----------------------------------------------------------------------------
-- Spec section 9, "Digital twin memory": a scoped, long-term memory for the
-- family's agents (the Chief of Staff and each member's twin), with vector
-- embeddings for semantic recall. The application half is
-- lib/family-os/memory/ (policy.ts states every rule below in TypeScript and is
-- the one the service re-checks on every read).
--
-- Timestamp-named, like the other family OS migrations, so it takes no legacy
-- number another change is waiting for (0487 is held for the card hold work in
-- docs/PENDING_PROD_MIGRATIONS.md). Additive only:
-- nothing existing is altered. `family_facts` (0123/0265/0385) and the consent
-- inbox `family_playbook_suggestions` keep working exactly as they do; this is
-- a NEW store with the three things they lack: a private visibility, an agent
-- scope, and embeddings.
--
-- ── The row ─────────────────────────────────────────────────────────────────
--
--   family_id          the household. Every read and write filters it.
--   owner_member_id    whose PERSONAL memory this is. NULL means the row is
--                      household memory (scope 'family'); the CHECK below ties
--                      the two together so a row can never be both.
--   subject_member_id  who the memory is ABOUT, when that is not the owner
--                      ("Grandma's birthday is in May", owned by nobody).
--   scope              'family'    every active member (sensitive rows: see below)
--                      'private'   the owner alone; for a CHILD owner, the owner
--                                  and the family's guardians
--                      'guardians' the owner and the family's guardians, and
--                                  only for a child or teen owner
--   category           the spec's ten categories.
--   embedding          extensions.vector(384), nullable: a memory is stored even
--                      when no embedding could be made, and is then recalled by
--                      recency instead of by meaning.
--   embedding_model    which model made the vector. Vectors are only ever
--                      compared within one model (match_member_memories).
--   confidence         0..100.
--   source             'user' | 'agent' | 'import'.
--   consent_state      'confirmed' | 'proposed' | 'rejected'. Only confirmed
--                      rows are ever recalled.
--   is_sensitive       set by the service from lib/memory/facts.ts
--                      isSensitiveMemory (health, money, credentials).
--   agent_ids          which agents may read the row. Empty = any agent acting
--                      for someone allowed to see it.
--   supersedes_id      a user CORRECTION: the new row names the row it replaces.
--                      The old row is kept (history) but is never recalled once
--                      a CONFIRMED row supersedes it, so an agent's proposed
--                      correction does not hide anything until a person agrees.
--   expires_at         a shelf life; expired rows are not recalled and the
--                      service's sweep deletes them.
--
-- ── Who reads (SELECT) ─────────────────────────────────────────────────────
--
-- `may_read_member_memory`, an active member of the family (is_family_member,
-- 0003) AND:
--
--   family     not sensitive, OR a manager (can_manage_family: parent/adult),
--              OR the member it is about, OR whoever wrote it. The same posture
--              lib/memory/facts.ts factsVisibleTo takes for family_facts: a
--              medical or money fact is a parent's or adult's to see.
--   private    the owner (is_self_member, 0272), OR a manager when the owner's
--              role in THIS family is 'child'.
--   guardians  the owner, OR a manager when the owner is a 'child' or 'teen'.
--
-- So a parent does NOT read an adult's private memory, or a teen's private
-- memory: a teen shares with their guardians by choosing 'guardians'. A child's
-- personal memory is always visible to the family's guardians, because a child
-- account is the guardians' responsibility. Siblings, caregivers and guests
-- never read anybody's personal memory.
--
-- The owner's role is read through `member_memory_owner_role(family, member)`,
-- which answers only within the named family and only to that family's
-- members, so a member id from another household grants nothing.
--
-- ── Who writes ──────────────────────────────────────────────────────────────
--
-- INSERT (`may_add_member_memory`, plus `created_by = auth.uid()`):
--   family     owner NULL; any active member except a guest.
--   private    the owner themself, or a manager for a child owner.
--   guardians  the owner or a manager, and only for a child/teen owner.
--   The owner and the subject must both be members of THIS family (the policy
--   asks it of a member; the trigger asks it of every caller, the service role
--   included).
--
-- UPDATE and DELETE (`may_change_member_memory`): the row must be readable,
-- and for a family row the caller must be a manager, its author or the member
-- it is about (0385's rule for family_facts); a personal row may be changed by
-- anyone who may read it (the owner, or the guardians the scope admits). UPDATE
-- re-applies the INSERT rule to the new values in WITH CHECK, so a row cannot
-- be moved somewhere its writer could not have put it.
--
-- Pinned by trigger (member_memory_keeps_its_place): family_id,
-- owner_member_id, source and created_at never change; created_by and
-- supersedes_id may only be cleared (their FKs do that on delete).
--
-- ── Consent ────────────────────────────────────────────────────────────────
--
-- The database cannot tell an agent's request from a person's (an agent acts
-- through the person's own client), so the CONSENT rule lives in the service:
-- whatever an agent writes is 'proposed'. Two guards here back it up:
--   * an 'agent' row cannot be INSERTED as 'confirmed' at all — it becomes
--     confirmed only by an UPDATE, which is a person accepting it;
--   * confirmed_by / confirmed_at are stamped by the trigger from auth.uid()
--     and now() when a row becomes confirmed, never taken from the client.
--
-- ── What RLS cannot see ────────────────────────────────────────────────────
--
-- WHICH AGENT is reading is not a database fact: the Chief of Staff and a
-- specialist both run as the person they act for. The agent rules — the Chief
-- of Staff reads household memory and only the personal memory of the person it
-- acts for; any agent reads personal memory only of that person unless the row
-- names it in agent_ids; agent_ids is honoured — are enforced in
-- lib/family-os/memory/policy.ts, which the service applies to every row the
-- database returns. RLS here is the floor: no agent, and no member, can be
-- handed a row the PERSON could not read.
--
-- `is_sensitive` is written by the service. A member who inserts through the
-- browser client could leave it false on their own words; that exposes only
-- what they themselves wrote to the household (stated gap, as 0385's header
-- states the same gap for family_facts' term list).
--
-- ── Search ─────────────────────────────────────────────────────────────────
--
-- `match_member_memories` is SECURITY INVOKER: it runs as the caller, so RLS
-- above decides which rows it can return. It filters to the family, the model,
-- confirmed, unexpired and not superseded rows and the agent's agent_ids, then
-- ranks by cosine similarity EXACTLY within the family (a materialized CTE).
-- The HNSW index is there for cross-family scale later; a filtered HNSW scan
-- over one family's handful of rows would return the global nearest
-- neighbours and then discard most of them (pgvector's ef_search candidates),
-- i.e. miss memories, which is worse than scanning one family's rows.
--
-- `touch_member_memories` stamps last_recalled_at on rows the caller may read.
-- It is SECURITY DEFINER because a member may read a household row they may not
-- update; it writes nothing but that timestamp and re-checks
-- may_read_member_memory itself.

create extension if not exists vector with schema extensions;

create table if not exists public.member_memories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  owner_member_id uuid references public.family_members(id) on delete cascade,
  subject_member_id uuid references public.family_members(id) on delete set null,
  scope text not null default 'family',
  category text not null,
  content text not null,
  embedding extensions.vector(384),
  embedding_model text,
  confidence smallint not null default 100,
  source text not null default 'user',
  consent_state text not null default 'confirmed',
  is_sensitive boolean not null default false,
  agent_ids text[] not null default '{}',
  supersedes_id uuid references public.member_memories(id) on delete set null,
  expires_at timestamptz,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_recalled_at timestamptz,
  constraint member_memories_scope_check check (scope in ('family', 'private', 'guardians')),
  constraint member_memories_scope_owner_check check ((scope = 'family') = (owner_member_id is null)),
  constraint member_memories_category_check check (category in (
    'family_shared', 'individual_private', 'preferences', 'routines', 'relationships',
    'scheduling_history', 'task_history', 'communication_preferences', 'household_knowledge',
    'documents_reference'
  )),
  constraint member_memories_content_check check (char_length(btrim(content)) between 1 and 4000),
  constraint member_memories_model_check check (embedding is null or embedding_model is not null),
  constraint member_memories_confidence_check check (confidence between 0 and 100),
  constraint member_memories_source_check check (source in ('user', 'agent', 'import')),
  constraint member_memories_consent_check check (consent_state in ('confirmed', 'proposed', 'rejected')),
  constraint member_memories_confirmed_check check (consent_state <> 'confirmed' or confirmed_at is not null),
  constraint member_memories_agent_ids_check check (
    cardinality(agent_ids) <= 16
    and array_position(agent_ids, null) is null
    and (cardinality(agent_ids) = 0
         or array_to_string(agent_ids, ',') ~ '^[a-z][a-z0-9_]{0,63}(,[a-z][a-z0-9_]{0,63})*$')
  ),
  constraint member_memories_supersedes_check check (supersedes_id is null or supersedes_id <> id)
);

comment on table public.member_memories is
  'Digital twin memory (spec section 9, 20261218184500): family, private and guardians-scoped memories with optional 384-d embeddings. Read rules: may_read_member_memory; agent rules: lib/family-os/memory/policy.ts.';

-- Btree indexes lead with family_id (docs/audit/family-scoped-index-check.sql).
create index if not exists member_memories_family_recent_idx
  on public.member_memories (family_id, created_at desc, id);
create index if not exists member_memories_family_owner_idx
  on public.member_memories (family_id, owner_member_id) where owner_member_id is not null;
create index if not exists member_memories_family_expiry_idx
  on public.member_memories (family_id, expires_at) where expires_at is not null;
create index if not exists member_memories_owner_idx
  on public.member_memories (owner_member_id) where owner_member_id is not null;
create index if not exists member_memories_subject_idx
  on public.member_memories (subject_member_id) where subject_member_id is not null;
create index if not exists member_memories_supersedes_idx
  on public.member_memories (supersedes_id) where supersedes_id is not null;
create index if not exists member_memories_embedding_hnsw_idx
  on public.member_memories using hnsw (embedding extensions.vector_cosine_ops);

-- ── Helpers ────────────────────────────────────────────────────────────────

-- The role a member holds in THIS family, answered only to that family's
-- members. Security definer so a policy can read the roster without the caller
-- needing to; it reveals nothing to anyone outside the family.
create or replace function public.member_memory_owner_role(p_family_id uuid, p_member_id uuid)
returns public.member_role
language sql
stable
security definer
set search_path = public
as $$
  select fm.role
    from public.family_members fm
   where fm.id = p_member_id
     and fm.family_id = p_family_id
     and public.is_family_member(p_family_id);
$$;

create or replace function public.may_read_member_memory(
  p_family_id uuid, p_scope text, p_owner_member_id uuid, p_subject_member_id uuid,
  p_created_by uuid, p_is_sensitive boolean
)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(public.is_family_member(p_family_id) and case p_scope
    when 'family' then
      not coalesce(p_is_sensitive, true)
      or public.can_manage_family(p_family_id)
      or (p_subject_member_id is not null and public.is_self_member(p_subject_member_id))
      or (p_created_by is not null and p_created_by = auth.uid())
    when 'private' then
      (p_owner_member_id is not null and public.is_self_member(p_owner_member_id))
      or (public.can_manage_family(p_family_id)
          and public.member_memory_owner_role(p_family_id, p_owner_member_id) = 'child')
    when 'guardians' then
      (p_owner_member_id is not null and public.is_self_member(p_owner_member_id))
      or (public.can_manage_family(p_family_id)
          and public.member_memory_owner_role(p_family_id, p_owner_member_id) in ('child', 'teen'))
    else false
  end, false);
$$;

create or replace function public.may_change_member_memory(
  p_family_id uuid, p_scope text, p_owner_member_id uuid, p_subject_member_id uuid,
  p_created_by uuid, p_is_sensitive boolean
)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(
    public.may_read_member_memory(p_family_id, p_scope, p_owner_member_id, p_subject_member_id, p_created_by, p_is_sensitive)
    and case p_scope
      when 'family' then
        public.can_manage_family(p_family_id)
        or (p_created_by is not null and p_created_by = auth.uid())
        or (p_subject_member_id is not null and public.is_self_member(p_subject_member_id))
      else true
    end, false);
$$;

create or replace function public.may_add_member_memory(
  p_family_id uuid, p_scope text, p_owner_member_id uuid, p_subject_member_id uuid
)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(
    public.is_family_member(p_family_id)
    and (p_subject_member_id is null
         or public.member_memory_owner_role(p_family_id, p_subject_member_id) is not null)
    and case p_scope
      when 'family' then
        p_owner_member_id is null
        and coalesce(public.family_role(p_family_id) <> 'guest', false)
      when 'private' then
        p_owner_member_id is not null
        and public.member_memory_owner_role(p_family_id, p_owner_member_id) is not null
        and (public.is_self_member(p_owner_member_id)
             or (public.can_manage_family(p_family_id)
                 and public.member_memory_owner_role(p_family_id, p_owner_member_id) = 'child'))
      when 'guardians' then
        p_owner_member_id is not null
        and public.member_memory_owner_role(p_family_id, p_owner_member_id) in ('child', 'teen')
        and (public.is_self_member(p_owner_member_id) or public.can_manage_family(p_family_id))
      else false
    end, false);
$$;

revoke all on function public.member_memory_owner_role(uuid, uuid) from public, anon;
revoke all on function public.may_read_member_memory(uuid, text, uuid, uuid, uuid, boolean) from public, anon;
revoke all on function public.may_change_member_memory(uuid, text, uuid, uuid, uuid, boolean) from public, anon;
revoke all on function public.may_add_member_memory(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.member_memory_owner_role(uuid, uuid) to authenticated, service_role;
grant execute on function public.may_read_member_memory(uuid, text, uuid, uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.may_change_member_memory(uuid, text, uuid, uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.may_add_member_memory(uuid, text, uuid, uuid) to authenticated, service_role;

-- ── Trigger: what a row may never become ───────────────────────────────────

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

drop trigger if exists member_memories_keep_their_place on public.member_memories;
create trigger member_memories_keep_their_place
  before insert or update on public.member_memories
  for each row execute function public.member_memory_keeps_its_place();

-- ── Row level security ─────────────────────────────────────────────────────

alter table public.member_memories enable row level security;

revoke all on public.member_memories from public, anon;
grant select, insert, update, delete on public.member_memories to authenticated;
grant all on public.member_memories to service_role;

drop policy if exists member_memories_select on public.member_memories;
drop policy if exists member_memories_insert on public.member_memories;
drop policy if exists member_memories_update on public.member_memories;
drop policy if exists member_memories_delete on public.member_memories;

create policy member_memories_select on public.member_memories
  for select to authenticated
  using (public.may_read_member_memory(family_id, scope, owner_member_id, subject_member_id, created_by, is_sensitive));

create policy member_memories_insert on public.member_memories
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.may_add_member_memory(family_id, scope, owner_member_id, subject_member_id)
  );

create policy member_memories_update on public.member_memories
  for update to authenticated
  using (public.may_change_member_memory(family_id, scope, owner_member_id, subject_member_id, created_by, is_sensitive))
  with check (
    public.may_change_member_memory(family_id, scope, owner_member_id, subject_member_id, created_by, is_sensitive)
    and public.may_add_member_memory(family_id, scope, owner_member_id, subject_member_id)
  );

create policy member_memories_delete on public.member_memories
  for delete to authenticated
  using (public.may_change_member_memory(family_id, scope, owner_member_id, subject_member_id, created_by, is_sensitive));

-- ── Semantic search ────────────────────────────────────────────────────────

create or replace function public.match_member_memories(
  p_family_id uuid,
  p_embedding extensions.vector,
  p_model text,
  p_agent text default null,
  p_limit integer default 8,
  p_min_similarity double precision default 0
)
returns table (
  id uuid,
  family_id uuid,
  owner_member_id uuid,
  subject_member_id uuid,
  scope text,
  category text,
  content text,
  embedding_model text,
  confidence smallint,
  source text,
  consent_state text,
  is_sensitive boolean,
  agent_ids text[],
  supersedes_id uuid,
  expires_at timestamptz,
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz,
  last_recalled_at timestamptz,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with candidates as materialized (
    select m.id, m.family_id, m.owner_member_id, m.subject_member_id, m.scope, m.category,
           m.content, m.embedding_model, m.confidence, m.source, m.consent_state,
           m.is_sensitive, m.agent_ids, m.supersedes_id, m.expires_at, m.confirmed_by,
           m.confirmed_at, m.created_by,
           m.created_at, m.updated_at, m.last_recalled_at,
           (1 - (m.embedding operator(extensions.<=>) p_embedding))::double precision as similarity
      from public.member_memories m
     where m.family_id = p_family_id
       and m.embedding is not null
       and m.embedding_model = p_model
       and m.consent_state = 'confirmed'
       and (m.expires_at is null or m.expires_at > now())
       and (cardinality(m.agent_ids) = 0 or p_agent is null or p_agent = any(m.agent_ids))
       and not exists (
         select 1 from public.member_memories n
          where n.supersedes_id = m.id
            and n.family_id = m.family_id
            and n.consent_state = 'confirmed'
       )
  )
  select c.id, c.family_id, c.owner_member_id, c.subject_member_id, c.scope, c.category,
         c.content, c.embedding_model, c.confidence, c.source, c.consent_state,
         c.is_sensitive, c.agent_ids, c.supersedes_id, c.expires_at, c.confirmed_by,
         c.confirmed_at, c.created_by,
         c.created_at, c.updated_at, c.last_recalled_at, c.similarity
    from candidates c
   where c.similarity >= coalesce(p_min_similarity, -1)
   order by c.similarity desc, c.id
   limit least(greatest(coalesce(p_limit, 8), 1), 50);
$$;

revoke all on function public.match_member_memories(uuid, extensions.vector, text, text, integer, double precision) from public, anon;
grant execute on function public.match_member_memories(uuid, extensions.vector, text, text, integer, double precision) to authenticated, service_role;

create or replace function public.touch_member_memories(p_family_id uuid, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  if p_family_id is null or p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  perform set_config('bubaly.member_memory_touch', 'on', true);
  update public.member_memories m
     set last_recalled_at = now()
   where m.family_id = p_family_id
     and m.id = any(p_ids[1:100])
     and (coalesce(auth.role(), '') = 'service_role'
          or public.may_read_member_memory(m.family_id, m.scope, m.owner_member_id,
                                           m.subject_member_id, m.created_by, m.is_sensitive));
  get diagnostics v_count = row_count;
  perform set_config('bubaly.member_memory_touch', 'off', true);
  return v_count;
end;
$$;

revoke all on function public.touch_member_memories(uuid, uuid[]) from public, anon;
grant execute on function public.touch_member_memories(uuid, uuid[]) to authenticated, service_role;

-- ── Self-check ─────────────────────────────────────────────────────────────

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.member_memories'::regclass) then
    raise exception '20261218184500: row level security is not enabled on member_memories';
  end if;
  if (select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'member_memories'
         and policyname in ('member_memories_select', 'member_memories_insert',
                            'member_memories_update', 'member_memories_delete')) <> 4 then
    raise exception '20261218184500: member_memories does not carry its four policies';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'match_member_memories' and p.prosecdef) then
    raise exception '20261218184500: match_member_memories must run as the caller so RLS decides what it returns';
  end if;
  if has_function_privilege('anon', 'public.member_memory_keeps_its_place()', 'execute')
     or has_function_privilege('authenticated', 'public.member_memory_keeps_its_place()', 'execute') then
    raise exception '20261218184500: member_memory_keeps_its_place is executable by a client role';
  end if;
  raise notice '20261218184500 OK: member_memories is family/private/guardians scoped by RLS, agent rows start as proposals, and match_member_memories runs as its caller';
end
$$;
