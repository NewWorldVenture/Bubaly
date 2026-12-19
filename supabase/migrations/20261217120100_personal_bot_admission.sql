-- Confirmed account admission; runtime provisioning is a separate authenticated service call.
create schema if not exists bubaly_bot_private;
revoke all on schema bubaly_bot_private from public, anon, authenticated, service_role;

-- Account-scoped eligibility (including a sticky child hold) lives only while
-- the Auth account exists. Family deletion does not erase a surviving account
-- or clear its hold; account hard deletion cascades this row without retention.
create table if not exists bubaly_bot_private.personal_bot_admissions (
  account_id uuid primary key references auth.users (id) on delete cascade,
  first_observed_at timestamptz not null default statement_timestamp(),
  held_for_child_setup boolean not null
);
alter table bubaly_bot_private.personal_bot_admissions enable row level security;
revoke all on table bubaly_bot_private.personal_bot_admissions
  from public, anon, authenticated, service_role;

-- The auth write's role must not gain access to the private queue. Definer
-- rights are limited to recording NEW on this trigger, with no callable API.
create or replace function bubaly_bot_private.capture_personal_bot_admission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  is_child_setup boolean;
begin
  if new.is_anonymous is distinct from false
      or (new.email_confirmed_at is null and new.phone_confirmed_at is null)
      or new.deleted_at is not null then
    return new;
  end if;

  -- Match the trusted server marker (JSON boolean) or the legacy reserved
  -- address domain. These only withhold automatic eligibility; neither grants
  -- access. The caller's editable raw_user_meta_data is deliberately ignored.
  is_child_setup :=
    coalesce(new.raw_app_meta_data -> 'bubaly_kid_login' = 'true'::jsonb, false)
    or coalesce(lower(new.email) like '%@kids.bubaly.app', false);

  insert into bubaly_bot_private.personal_bot_admissions as admission
    (account_id, held_for_child_setup)
  values (new.id, is_child_setup)
  on conflict (account_id) do update
    set held_for_child_setup = true
    where excluded.held_for_child_setup and not admission.held_for_child_setup;

  return new;
end;
$fn$;
revoke all on function bubaly_bot_private.capture_personal_bot_admission()
  from public, anon, authenticated, service_role;

drop trigger if exists capture_bubaly_personal_bot_admission on auth.users;
create trigger capture_bubaly_personal_bot_admission
after insert or update of email_confirmed_at, phone_confirmed_at, is_anonymous,
  raw_app_meta_data, email, deleted_at on auth.users
for each row execute function bubaly_bot_private.capture_personal_bot_admission();

comment on table bubaly_bot_private.personal_bot_admissions is
  'Private candidate queue, not assignment authorization. No delivery interface. A future consumer must revalidate live, verified, nonanonymous identity and obtain separate child completion proof; a sticky hold is not cleared by Auth metadata changes.';

-- A narrow server-only predicate. Capture remains a private eligibility queue,
-- not assignment authority, and a sticky child hold cannot be cleared here.
create or replace function public.personal_bot_eligible(p_account_id uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
  select exists (
    select 1 from auth.users u
    join bubaly_bot_private.personal_bot_admissions a on a.account_id=u.id
    where u.id=p_account_id and u.is_anonymous=false and u.email_confirmed_at is not null
      and u.email is not null and u.deleted_at is null and not a.held_for_child_setup
      and coalesce(u.raw_app_meta_data->'bubaly_kid_login'='true'::jsonb,false)=false
      and lower(u.email) not like '%@kids.bubaly.app'
      and not exists (select 1 from public.child_logins c where c.user_id=u.id)
  )
$fn$;
revoke all on function public.personal_bot_eligible(uuid) from public,anon,authenticated;
grant execute on function public.personal_bot_eligible(uuid) to service_role;
