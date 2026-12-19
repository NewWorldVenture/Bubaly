-- ── Chief of Staff hands requests to specialists (20261218200000) ──────────
--
-- Companion to 20261218200000_family_os_chief_of_staff_hands_requests_to_specialists.
-- Asserts, as the table owner (what the service role does):
--   * a workflow of kind specialist_request can be saved and can end answered;
--   * the existing kind and states still save;
--   * any other kind or state is still refused (23514).
--
--   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=bubaly \
--     psql -v ON_ERROR_STOP=1 -f docs/audit/family-os-chief-of-staff-hands-requests-to-specialists-check.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000f261', 'fosd-parent@example.com')
on conflict do nothing;
insert into public.families (id, name, created_by) values
  ('00000000-0000-4000-8000-00000000f2f1', 'Desk House', '00000000-0000-4000-8000-00000000f261')
on conflict do nothing;
update public.family_members set id = '00000000-0000-4000-8000-00000000f2a1', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000f2f1' and user_id = '00000000-0000-4000-8000-00000000f261';

do $$
declare
  fam constant uuid := '00000000-0000-4000-8000-00000000f2f1';
  who constant uuid := '00000000-0000-4000-8000-00000000f2a1';
  refused boolean;
begin
  insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, state, steps)
  values ('00000000-0000-4000-8000-00000000f2b1', fam, 'specialist_request', 'What is on the grocery list?', who, 'received', '[]');
  update public.family_os_workflows set state = 'answered' where id = '00000000-0000-4000-8000-00000000f2b1';
  if (select state from public.family_os_workflows where id = '00000000-0000-4000-8000-00000000f2b1') <> 'answered' then
    raise exception 'FAIL: a specialist request did not end answered';
  end if;

  insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, state, steps)
  values ('00000000-0000-4000-8000-00000000f2b2', fam, 'schedule_family_event', 'Family dinner next Friday', who, 'awaiting_approval', '[]');

  refused := false;
  begin
    insert into public.family_os_workflows (id, family_id, kind, request_text, requested_by_member_id, state, steps)
    values ('00000000-0000-4000-8000-00000000f2b3', fam, 'bot_to_bot', 'x', who, 'received', '[]');
  exception when check_violation then refused := true;
  end;
  if not refused then raise exception 'FAIL: an unknown workflow kind was saved'; end if;

  refused := false;
  begin
    update public.family_os_workflows set state = 'done' where id = '00000000-0000-4000-8000-00000000f2b2';
  exception when check_violation then refused := true;
  end;
  if not refused then raise exception 'FAIL: an unknown workflow state was saved'; end if;

  raise notice 'PASS: specialist requests save and end answered; unknown kinds and states are refused';
end $$;

rollback;
