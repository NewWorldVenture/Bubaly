-- ── Every member gets a personal bot (20261218174500) ───────────────────────
--
-- Companion to 20261218174500_every_member_gets_a_personal_bot. Synthetic
-- family only; everything runs inside one transaction and is rolled back.
-- Asserts, as the table owner (what the service role does):
--
--   JOIN     a new member gets a bot named for them, at their role's start;
--   LIMITS   a child's bot is refused above the child cap, outside the
--            child's areas, and above a parent's lower limit;
--   ROLE     a teen who becomes a child keeps only what a child may have;
--   LEAVE    a removed member's bot is paused, retired and stops sharing
--            busy time, and a retired bot cannot be switched back on;
--   LEAVE+ROLE a removal that also changes the role still retires the bot;
--   RENAME   a member row whose id changes keeps its bot;
--   RETURN   a member brought back gets the same bot, live again and asked to
--            set it up again.
--
--   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=bubaly \
--     psql -v ON_ERROR_STOP=1 -f docs/audit/every-member-gets-a-personal-bot-check.sql

begin;

insert into public.families (id, name) values ('00000000-0000-4000-8000-0000000000f0', 'Probe family');
insert into public.family_members (id, family_id, display_name, role) values
  ('00000000-0000-4000-8000-0000000000a0', '00000000-0000-4000-8000-0000000000f0', 'Sam Probe', 'parent'),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000f0', 'Leo', 'child'),
  ('00000000-0000-4000-8000-0000000000e0', '00000000-0000-4000-8000-0000000000f0', 'Mia', 'teen');

do $$
declare b record;
begin
  -- JOIN
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000a0';
  if b.display_name <> 'Sam''s Bubaly' or b.permission_level <> 'draft' then raise exception 'JOIN: parent bot %', row_to_json(b); end if;
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000c0';
  if b.display_name <> 'Leo''s Bubaly' or b.permission_level <> 'observe' or b.paused then raise exception 'JOIN: child bot %', row_to_json(b); end if;

  -- LIMITS
  begin
    update public.family_os_member_bots set permission_level = 'draft' where member_id = '00000000-0000-4000-8000-0000000000c0';
    raise exception 'LIMITS: a child bot went above the child cap';
  exception when check_violation then null; end;
  begin
    update public.family_os_member_bots set focus_areas = '{money}' where member_id = '00000000-0000-4000-8000-0000000000c0';
    raise exception 'LIMITS: a child bot took an adult area';
  exception when check_violation then null; end;
  update public.family_os_member_bots set permission_level = 'recommend', focus_areas = '{school,chores}'
   where member_id = '00000000-0000-4000-8000-0000000000c0';
  begin
    update public.family_os_member_bots set permission_ceiling = 'observe' where member_id = '00000000-0000-4000-8000-0000000000c0';
    raise exception 'LIMITS: a parent limit below the level was accepted';
  exception when check_violation then null; end;

  -- ROLE
  update public.family_os_member_bots set permission_level = 'draft', focus_areas = '{shopping,school}'
   where member_id = '00000000-0000-4000-8000-0000000000e0';
  update public.family_members set role = 'child' where id = '00000000-0000-4000-8000-0000000000e0';
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000e0';
  if b.permission_level <> 'recommend' or b.focus_areas <> '{school}' then raise exception 'ROLE: %', row_to_json(b); end if;

  -- LEAVE
  update public.family_members set is_active = false where id = '00000000-0000-4000-8000-0000000000c0';
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000c0';
  if not b.paused or b.retired_at is null or b.share_free_busy then raise exception 'LEAVE: %', row_to_json(b); end if;
  begin
    update public.family_os_member_bots set paused = false where member_id = '00000000-0000-4000-8000-0000000000c0';
    raise exception 'LEAVE: a retired bot was switched back on';
  exception when check_violation then null; end;

  -- LEAVE with a role change in the same statement (how the roster removes
  -- someone): the bot retires inside the new role's limits, not refused.
  update public.family_os_member_bots set permission_level = 'preauthorized'
   where member_id = '00000000-0000-4000-8000-0000000000a0';
  update public.family_members set is_active = false, role = 'child' where id = '00000000-0000-4000-8000-0000000000a0';
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000a0';
  if b.retired_at is null or b.permission_level <> 'recommend' then raise exception 'LEAVE+ROLE: %', row_to_json(b); end if;

  -- RENAME: a member row whose id is rewritten keeps its bot
  update public.family_members set id = '00000000-0000-4000-8000-0000000000e9' where id = '00000000-0000-4000-8000-0000000000e0';
  if not exists (select 1 from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000e9')
  then raise exception 'RENAME: the bot did not follow its member'; end if;

  -- RETURN
  update public.family_members set is_active = true where id = '00000000-0000-4000-8000-0000000000c0';
  select * into b from public.family_os_member_bots where member_id = '00000000-0000-4000-8000-0000000000c0';
  if b.paused or b.retired_at is not null or b.member_setup_at is not null or b.permission_level <> 'observe'
  then raise exception 'RETURN: %', row_to_json(b); end if;

  raise notice 'every-member-gets-a-personal-bot: all checks passed';
end $$;

rollback;
