-- ============================================================================
-- Guest passes: a family shares its referral link, and a NEW family that signs
-- up through it gets extra free trial days. Each family has a limited number
-- of passes. The reward to the sharer when the guest family subscribes is the
-- existing referral reward (0039 + the Stripe webhook); nothing here pays it.
--
-- guest_pass_redemptions  one row per pass given: who shared it, which family
--                         used it, which account signed up, and the trial
--                         before and after. The row is the pass count.
-- redeem_guest_pass(...)  the only writer. Server-only (service_role), under a
--                         per-sharer lock so two signups cannot both take the
--                         last pass, and it checks every abuse rule in one
--                         transaction with the trial extension it guards.
--
-- The pass count and trial length are settings the server passes in (from
-- marketing_settings `guest_passes`), bounded here as well so a bad setting
-- cannot hand out a year of free access.
--
-- Additive and idempotent: a new table and a new function, no change to any
-- existing row. Reads are family-scoped like `referrals`; there are no client
-- write policies and no client write grants.
-- ============================================================================

create table if not exists public.guest_pass_redemptions (
  id                 uuid primary key default gen_random_uuid(),
  referral_id        uuid unique references public.referrals(id) on delete set null,
  referrer_family_id uuid not null references public.families(id) on delete cascade,
  -- Kept (as NULL) when the guest family is deleted, so the pass stays spent
  -- and `redeemed_by` still answers "has this account had one already".
  referred_family_id uuid unique references public.families(id) on delete set null,
  redeemed_by        uuid references auth.users(id) on delete set null,
  trial_days         integer not null check (trial_days between 1 and 30),
  trial_ends_before  timestamptz,
  trial_ends_after   timestamptz not null,
  created_at         timestamptz not null default now(),
  constraint guest_pass_not_own_family check (referred_family_id is null or referred_family_id <> referrer_family_id)
);
create index if not exists idx_guest_pass_redemptions_referrer on public.guest_pass_redemptions (referrer_family_id, created_at desc);
create index if not exists idx_guest_pass_redemptions_redeemed_by on public.guest_pass_redemptions (redeemed_by);

alter table public.guest_pass_redemptions enable row level security;
revoke insert, update, delete, truncate on table public.guest_pass_redemptions from public, anon, authenticated;
revoke all on table public.guest_pass_redemptions from anon;
grant select on table public.guest_pass_redemptions to authenticated;
grant all on table public.guest_pass_redemptions to service_role;

-- The sharing family reads how many passes it has given; the guest family
-- reads its own pass. Same audience as the `referrals` row it hangs off.
drop policy if exists guest_pass_redemptions_select on public.guest_pass_redemptions;
create policy guest_pass_redemptions_select on public.guest_pass_redemptions
  for select to authenticated using (
    public.is_family_member(referrer_family_id)
    or (referred_family_id is not null and public.is_family_member(referred_family_id))
  );

create or replace function public.redeem_guest_pass(
  p_referred_family_id uuid,
  p_redeemed_by        uuid,
  p_passes_per_family  integer,
  p_trial_days         integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ref       record;
  v_family    record;
  v_used      integer;
  v_new_end   timestamptz;
begin
  if p_referred_family_id is null
     or p_passes_per_family is null or p_passes_per_family < 0 or p_passes_per_family > 20
     or p_trial_days is null or p_trial_days < 1 or p_trial_days > 30 then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  if p_passes_per_family = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_passes_left');
  end if;

  -- The pass hangs off the family's referral, made when it signed up through a
  -- link (or typed a code). No signed-up referral, no pass.
  select r.id, r.referrer_family_id, r.status
    into v_ref
    from public.referrals r
   where r.referred_family_id = p_referred_family_id
   for update;
  if not found or v_ref.status <> 'signed_up' then
    return jsonb_build_object('ok', false, 'reason', 'no_referral');
  end if;

  -- One lock per sharing family: the count below and the insert after it are
  -- one decision, so two families signing up at once cannot both take the last pass.
  perform pg_advisory_xact_lock(hashtextextended('guest_pass:' || v_ref.referrer_family_id::text, 0));

  if exists (select 1 from public.guest_pass_redemptions g where g.referred_family_id = p_referred_family_id) then
    return jsonb_build_object('ok', false, 'reason', 'already_used');
  end if;
  if p_redeemed_by is not null
     and exists (select 1 from public.guest_pass_redemptions g where g.redeemed_by = p_redeemed_by) then
    return jsonb_build_object('ok', false, 'reason', 'account_already_used');
  end if;

  -- No self-referral: nobody who is, or ever was, in the sharing family may be
  -- in the guest family, and the account signing up may not be one of them.
  if exists (
       select 1
         from public.family_members a
         join public.family_members b on b.user_id = a.user_id
        where a.family_id = v_ref.referrer_family_id
          and b.family_id = p_referred_family_id
          and a.user_id is not null
     )
     or (p_redeemed_by is not null and exists (
       select 1 from public.family_members m
        where m.family_id = v_ref.referrer_family_id and m.user_id = p_redeemed_by
     )) then
    return jsonb_build_object('ok', false, 'reason', 'same_household');
  end if;

  select f.trial_ends_at, f.closed_at
    into v_family
    from public.families f
   where f.id = p_referred_family_id
   for update;
  if not found or v_family.closed_at is not null or v_family.trial_ends_at is null then
    -- Missing, closed, or a grandfathered family with no trial clock.
    return jsonb_build_object('ok', false, 'reason', 'not_new');
  end if;
  if exists (
       select 1 from public.subscriptions s
        where s.family_id = p_referred_family_id
          and s.plan <> 'free'
          and s.status::text in ('active', 'trialing', 'past_due')
     ) then
    return jsonb_build_object('ok', false, 'reason', 'not_new');
  end if;
  if v_family.trial_ends_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'trial_over');
  end if;

  select count(*) into v_used
    from public.guest_pass_redemptions g
   where g.referrer_family_id = v_ref.referrer_family_id;
  if v_used >= p_passes_per_family then
    return jsonb_build_object('ok', false, 'reason', 'no_passes_left');
  end if;

  -- The pass ADDS its days to the trial the family already has.
  v_new_end := greatest(v_family.trial_ends_at, now()) + make_interval(days => p_trial_days);

  update public.families set trial_ends_at = v_new_end where id = p_referred_family_id;

  insert into public.guest_pass_redemptions
    (referral_id, referrer_family_id, referred_family_id, redeemed_by, trial_days, trial_ends_before, trial_ends_after)
  values
    (v_ref.id, v_ref.referrer_family_id, p_referred_family_id, p_redeemed_by, p_trial_days, v_family.trial_ends_at, v_new_end);

  return jsonb_build_object(
    'ok', true,
    'trial_ends_at', v_new_end,
    'passes_left', greatest(p_passes_per_family - v_used - 1, 0)
  );
end;
$fn$;

revoke all on function public.redeem_guest_pass(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.redeem_guest_pass(uuid, uuid, integer, integer) to service_role;

comment on table public.guest_pass_redemptions is
  'One row per guest pass given. Written only by redeem_guest_pass (service role). The row count per referrer_family_id is the passes that family has used.';
comment on function public.redeem_guest_pass(uuid, uuid, integer, integer) is
  'Server-only. Grants one guest pass (extra trial days) to a newly referred family, enforcing the per-family pass count and the abuse rules under a per-sharer lock.';
