-- Bubaly :: every family member gets a personal bot they set up
-- ----------------------------------------------------------------------------
-- Builds on 20261218150000 (family_os_member_bots, one bot per member).
--
--   1. A bot is personal. It gets a face, a tone, the areas it helps with,
--      and, for a child or teen, a parent's limit on how far it may act and a
--      lock that keeps the child to changing only its face. Two timestamps
--      tell the app whether the bot has been set up, and whether the member
--      themselves has done their setup step (they are asked until they have).
--   2. Every member gets one. A trigger on family_members makes the bot the
--      moment a member row is added, whichever path adds it (onboarding, an
--      accepted invite, the roster editor, the admin console). Existing active
--      members get theirs here. A failure to make the bot never blocks the
--      member joining: it is raised as a warning, and the app makes the bot
--      when it next lists the family's bots.
--   3. Leaving retires it. When a member is removed (is_active goes false) the
--      bot is paused, marked retired, stops sharing busy time, and every real
--      email address or phone number it had (member_bot_identities, when that
--      table exists) is released; demo placeholders are left as they are. Nothing is deleted: a member brought back
--      gets the same bot back, paused off and asked to set it up again.
--   4. Role changes keep the bot inside its new limits: the level comes down
--      to the new role's cap and any area the role may not use is dropped.
--   5. A bot has a look: a character shape and a color, or a picture the
--      member brings. Pictures go in the private bucket member-bot-avatars,
--      one folder per family and member, WebP only and at most 512 KB. There
--      are no storage policies for signed-in users: only the server writes,
--      and it hands out short-lived signed links to the member and their
--      parents, so a child's picture is never visible outside the family.
--
-- The database is the floor: a CHECK for every choice, and a trigger that
-- refuses a level above the role's cap or a parent's limit, or an area the
-- member's role may not use. lib/member-bots/policy.ts decides who may change
-- what; every write is the server's (service role), as 20261218150000 set.
-- Lists here match lib/member-bots/options.ts (tests/member-bots-options.test.ts).
-- Needs only families, family_members and set_updated_at from before, plus
-- 20261218150000.

-- ── 1. personal settings ────────────────────────────────────────────────────
alter table public.family_os_member_bots
  add column if not exists avatar text not null default '🤖',
  add column if not exists tone text not null default 'warm',
  add column if not exists focus_areas text[] not null default '{}'::text[],
  add column if not exists permission_ceiling text,
  add column if not exists member_can_edit boolean not null default true,
  add column if not exists personalized_at timestamptz,
  add column if not exists member_setup_at timestamptz,
  add column if not exists retired_at timestamptz,
  add column if not exists shape text not null default 'bot',
  add column if not exists color text not null default 'violet',
  add column if not exists image_path text;

alter table public.family_os_member_bots
  drop constraint if exists family_os_member_bot_avatar,
  drop constraint if exists family_os_member_bot_tone,
  drop constraint if exists family_os_member_bot_focus,
  drop constraint if exists family_os_member_bot_ceiling,
  drop constraint if exists family_os_member_bot_retired_is_paused,
  drop constraint if exists family_os_member_bot_shape,
  drop constraint if exists family_os_member_bot_color,
  drop constraint if exists family_os_member_bot_image_path;
alter table public.family_os_member_bots
  add constraint family_os_member_bot_avatar
    check (avatar in ('🤖','🦊','🐻','🦉','🐱','🐶','🦄','🐼','🚀','🌟','🌈','🎨')),
  add constraint family_os_member_bot_tone
    check (tone in ('warm','cheerful','calm','direct','playful')),
  add constraint family_os_member_bot_focus
    check (cardinality(focus_areas) <= 6 and focus_areas <@ array[
      'calendar','reminders','school','homework','chores','activities',
      'meals','messages','shopping','travel','money','health']::text[]),
  add constraint family_os_member_bot_ceiling
    check (permission_ceiling is null
      or permission_ceiling in ('observe','recommend','draft','execute_with_approval','preauthorized')),
  add constraint family_os_member_bot_retired_is_paused
    check (retired_at is null or paused),
  add constraint family_os_member_bot_shape
    check (shape in ('bot','spark','orbit','leaf','crown','headphones')),
  add constraint family_os_member_bot_color
    check (color in ('violet','teal','amber','blue','pink','green','coral','midnight')),
  add constraint family_os_member_bot_image_path
    check (image_path is null
      or image_path ~ ('^' || family_id::text || '/' || member_id::text || '/[0-9a-z-]{8,64}\.webp$'));

comment on column public.family_os_member_bots.permission_ceiling is
  'A parent''s limit on a child''s or teen''s bot level. Null: the role''s own cap.';
comment on column public.family_os_member_bots.member_can_edit is
  'False: a parent locked a child''s or teen''s bot; the member may change only its face.';
comment on column public.family_os_member_bots.member_setup_at is
  'When the member themselves finished their bot setup step. Null: they are asked to.';
comment on column public.family_os_member_bots.image_path is
  'The member''s own picture for the bot, in the private member-bot-avatars bucket. Null: the drawn character.';
comment on column public.family_os_member_bots.retired_at is
  'Set when the member left the family. The bot is paused and its addresses released.';

-- ── the limits each role works within ───────────────────────────────────────
create or replace function public.member_bot_level_rank(p_level text)
returns integer language sql immutable set search_path = '' as $$
  select array_position(array['observe','recommend','draft','execute_with_approval','preauthorized']::text[], p_level);
$$;
revoke all on function public.member_bot_level_rank(text) from public, anon;
grant execute on function public.member_bot_level_rank(text) to authenticated, service_role;

-- The highest level a role's bot may ever have.
create or replace function public.member_bot_role_cap(p_role text)
returns text language sql immutable set search_path = '' as $$
  select case p_role
    when 'parent' then 'preauthorized'
    when 'adult' then 'preauthorized'
    when 'teen' then 'draft'
    when 'child' then 'recommend'
    when 'caregiver' then 'draft'
    else 'recommend'
  end;
$$;
revoke all on function public.member_bot_role_cap(text) from public, anon;
grant execute on function public.member_bot_role_cap(text) to authenticated, service_role;

-- Where a new member's bot starts.
create or replace function public.member_bot_role_default(p_role text)
returns text language sql immutable set search_path = '' as $$
  select case p_role
    when 'parent' then 'draft'
    when 'adult' then 'draft'
    when 'teen' then 'recommend'
    else 'observe'
  end;
$$;
revoke all on function public.member_bot_role_default(text) from public, anon;

-- The areas a role's bot may help with. Money and health stay with adults.
create or replace function public.member_bot_role_areas(p_role text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_role
    when 'child' then array['calendar','reminders','school','homework','chores','activities','meals','messages']::text[]
    when 'teen' then array['calendar','reminders','school','homework','chores','activities','meals','messages','shopping','travel']::text[]
    else array['calendar','reminders','school','homework','chores','activities','meals','messages','shopping','travel','money','health']::text[]
  end;
$$;
revoke all on function public.member_bot_role_areas(text) from public, anon;

-- The level this bot may be at: the role's cap, lowered by a parent's limit
-- for a child or teen.
create or replace function public.member_bot_ceiling(p_role text, p_limit text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_role in ('teen','child') and p_limit is not null
      and public.member_bot_level_rank(p_limit) < public.member_bot_level_rank(public.member_bot_role_cap(p_role))
      then p_limit
    else public.member_bot_role_cap(p_role)
  end;
$$;
revoke all on function public.member_bot_ceiling(text, text) from public, anon;

create or replace function public.family_os_member_bot_within_limits()
returns trigger language plpgsql set search_path = '' as $$
declare
  member_role text;
begin
  select m.role::text into member_role from public.family_members m where m.id = new.member_id;
  if member_role is null then
    return new; -- 20261218150000's trigger refuses a member outside the family
  end if;
  if public.member_bot_level_rank(new.permission_level)
       > public.member_bot_level_rank(public.member_bot_ceiling(member_role, new.permission_ceiling)) then
    raise exception 'A member bot may not act above its role''s cap or its parent''s limit'
      using errcode = '23514';
  end if;
  if not (new.focus_areas <@ public.member_bot_role_areas(member_role)) then
    raise exception 'A member bot may only help with the areas its member''s role allows'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.family_os_member_bot_within_limits() from public, anon, authenticated;

drop trigger if exists family_os_member_bots_within_limits on public.family_os_member_bots;
create trigger family_os_member_bots_within_limits
  before insert or update on public.family_os_member_bots
  for each row execute function public.family_os_member_bot_within_limits();

-- ── 2–4. the bot follows its member ─────────────────────────────────────────
-- A member row whose id is rewritten (fixtures and audit probes do this to
-- the creator's row) carries its bot along, as a delete already does.
alter table public.family_os_member_bots
  drop constraint if exists family_os_member_bots_member_id_fkey;
alter table public.family_os_member_bots
  add constraint family_os_member_bots_member_id_fkey
    foreign key (member_id) references public.family_members(id) on delete cascade on update cascade;

-- Security definer: members and invitees write family_members through their
-- own sessions, and have no write grant on the bot table (20261218150000).
create or replace function public.family_members_keep_member_bot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  first_name text;
  joining boolean;
  leaving boolean := false;
  identities regclass;
begin
  -- Separate branches for INSERT, so OLD is never read where it has no row.
  if tg_op = 'INSERT' then
    joining := true;
  else
    joining := old.is_active is distinct from true and new.is_active is true;
    leaving := old.is_active is true and new.is_active is distinct from true;
  end if;

  if joining then
    if new.is_active is not true then
      return new;
    end if;
    begin
      first_name := nullif(split_part(btrim(coalesce(new.display_name, '')), ' ', 1), '');
      insert into public.family_os_member_bots (family_id, member_id, display_name, permission_level)
      values (new.family_id, new.id,
              left(coalesce(first_name || '''s Bubaly', 'Bubaly'), 40),
              public.member_bot_role_default(new.role::text))
      on conflict (member_id) do update
        -- A member brought back gets their bot back: off pause, at their
        -- role's starting level, and asked to set it up again.
        set retired_at = null,
            paused = false,
            permission_level = public.member_bot_role_default(new.role::text),
            permission_ceiling = null,
            focus_areas = array(select unnest(public.family_os_member_bots.focus_areas)
                                intersect select unnest(public.member_bot_role_areas(new.role::text))),
            member_setup_at = null
        where public.family_os_member_bots.retired_at is not null;
    exception when others then
      -- Never block a member joining over their bot. The app makes it later.
      raise warning 'member bot not created for member %: %', new.id, sqlerrm;
    end;
    return new;
  end if;

  if leaving then
    -- A removal can change the role in the same statement, so the bot is
    -- also brought inside the new role's limits, or the limits trigger would
    -- refuse the retirement and with it the removal.
    update public.family_os_member_bots b
       set paused = true, retired_at = coalesce(b.retired_at, now()), share_free_busy = false,
           permission_level = case
             when public.member_bot_level_rank(b.permission_level)
                  > public.member_bot_level_rank(public.member_bot_ceiling(new.role::text, b.permission_ceiling))
             then public.member_bot_ceiling(new.role::text, b.permission_ceiling)
             else b.permission_level end,
           focus_areas = array(select unnest(b.focus_areas)
                               intersect select unnest(public.member_bot_role_areas(new.role::text)))
     where b.member_id = new.id;
    -- Real addresses and numbers go back so nobody else's mail or texts reach
    -- a member who left. Demo rows stay as they are: they route nothing, and
    -- 20261218130000 ties status 'demo' to provider 'demo', so a demo row
    -- cannot be marked released. A failure here warns and never blocks the
    -- removal; the bot above is already retired.
    -- The table is named through a variable: it is optional here, so the
    -- statement is only resolved when the table exists.
    identities := to_regclass('public.member_bot_identities');
    if identities is not null then
      begin
        execute format($q$
          update %s
             set status = 'released', released_at = now(),
                 status_detail = case when kind = 'phone' and provider_ref is not null
                   then 'Released when the member left the family; the phone provider still has to be told'
                   else 'Released when the member left the family' end
           where member_id = $1 and status in ('requested','provisioning','active')
        $q$, identities) using new.id;
      exception when others then
        raise warning 'member bot addresses not released for member %: %', new.id, sqlerrm;
      end;
    end if;
    return new;
  end if;

  if new.role is distinct from old.role then
    update public.family_os_member_bots b
       set permission_level = case
             when public.member_bot_level_rank(b.permission_level)
                  > public.member_bot_level_rank(public.member_bot_ceiling(new.role::text, b.permission_ceiling))
             then public.member_bot_ceiling(new.role::text, b.permission_ceiling)
             else b.permission_level end,
           focus_areas = array(select unnest(b.focus_areas)
                               intersect select unnest(public.member_bot_role_areas(new.role::text)))
     where b.member_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.family_members_keep_member_bot() from public, anon, authenticated;

drop trigger if exists family_members_keep_member_bot on public.family_members;
create trigger family_members_keep_member_bot
  after insert or update of is_active, role on public.family_members
  for each row execute function public.family_members_keep_member_bot();

-- ── existing members get their bot ──────────────────────────────────────────
insert into public.family_os_member_bots (family_id, member_id, display_name, permission_level)
select m.family_id, m.id,
       left(coalesce(nullif(split_part(btrim(coalesce(m.display_name, '')), ' ', 1), '') || '''s Bubaly', 'Bubaly'), 40),
       public.member_bot_role_default(m.role::text)
  from public.family_members m
 where m.is_active is true
on conflict (member_id) do nothing;

-- A bot whose member already left is retired.
update public.family_os_member_bots b
   set paused = true, retired_at = coalesce(b.retired_at, now()), share_free_busy = false
  from public.family_members m
 where m.id = b.member_id and m.is_active is not true and b.retired_at is null;

-- ── 5. pictures members bring for their bot ─────────────────────────────────
-- Private, WebP only, 512 KB. No policies on storage.objects for this bucket:
-- signed-in users cannot list, read or write it directly. The server writes
-- with the service role and signs short-lived links (lib/member-bots/image.ts).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('member-bot-avatars', 'member-bot-avatars', false, 524288, array['image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = 524288, allowed_mime_types = array['image/webp'];
