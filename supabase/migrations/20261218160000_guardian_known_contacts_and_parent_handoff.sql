-- Guardian: known contacts reach a member directly, and the bot handles the rest.
--
-- Two settings on each member's Guardian profile:
--
--   known_contacts_reach_directly   the member's own preference. On (the
--       default): people in the family's trust graph ring the phone and reach
--       the inbox directly, and the member's bot screens everyone else. Off: the
--       bot handles everything, known contacts included, like a personal
--       assistant. On a phone this is "forward when I don't answer" versus
--       "forward all calls" to the member's bot number.
--
--   teen_unknown_callers_may_connect   a parent's control for a teen. Off (the
--       default): the bot never puts an unknown caller through to a teen; it
--       takes a message. Children never get unknown callers, whatever is set.
--
-- Profile writes stay manager-only (0318, 0345, 0453). An adult member may
-- still set their OWN preference, through guardian_set_my_known_contacts_preference
-- below, which writes that one column and nothing else; teens and children
-- follow what their parents set.
--
-- Additive: two columns with defaults and one function. The previous release
-- never reads them, so it keeps working while this applies.

alter table public.guardian_member_profiles
  add column if not exists known_contacts_reach_directly boolean not null default true,
  add column if not exists teen_unknown_callers_may_connect boolean not null default false;

create or replace function public.guardian_set_my_known_contacts_preference(p_family_id uuid, p_value boolean)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_member_id uuid;
  v_role public.member_role;
begin
  if auth.uid() is null or p_family_id is null or p_value is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select fm.id, fm.role into v_member_id, v_role
  from public.family_members fm
  where fm.family_id = p_family_id
    and fm.user_id = auth.uid()
    and fm.is_active
  limit 1;

  -- Teens and children follow their parents' settings; a guest has no Guardian line.
  if v_member_id is null or v_role in ('teen', 'child', 'guest') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  insert into public.guardian_member_profiles (family_id, member_id, known_contacts_reach_directly)
  values (p_family_id, v_member_id, p_value)
  on conflict (family_id, member_id)
  do update set known_contacts_reach_directly = excluded.known_contacts_reach_directly;

  return p_value;
end;
$$;

revoke all on function public.guardian_set_my_known_contacts_preference(uuid, boolean) from public, anon;
grant execute on function public.guardian_set_my_known_contacts_preference(uuid, boolean) to authenticated;
