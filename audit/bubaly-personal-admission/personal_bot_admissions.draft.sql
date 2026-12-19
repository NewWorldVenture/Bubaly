-- Draft: allocate through the Bubaly migration ledger before placing in
-- supabase/migrations/. Capture only; no backfill, worker, API, or runtime I/O.

create schema bubaly_bot_private;
revoke all on schema bubaly_bot_private from public, anon, authenticated, service_role;

create table bubaly_bot_private.personal_bot_admissions (
  account_id uuid primary key references auth.users (id) on delete cascade,
  first_observed_at timestamptz not null default statement_timestamp(),
  held_for_child_setup boolean not null
);
alter table bubaly_bot_private.personal_bot_admissions enable row level security;
revoke all on table bubaly_bot_private.personal_bot_admissions
  from public, anon, authenticated, service_role;

-- The auth write's role must not gain access to the private queue. Definer
-- rights are limited to recording NEW on this trigger, with no callable API.
create function bubaly_bot_private.capture_personal_bot_admission()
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

create trigger capture_bubaly_personal_bot_admission
after insert or update of email_confirmed_at, phone_confirmed_at, is_anonymous,
  raw_app_meta_data, email, deleted_at on auth.users
for each row execute function bubaly_bot_private.capture_personal_bot_admission();

comment on table bubaly_bot_private.personal_bot_admissions is
  'Private candidate queue, not assignment authorization. No delivery interface. A future consumer must revalidate live, verified, nonanonymous identity and obtain separate child completion proof; a sticky hold is not cleared by Auth metadata changes.';
