-- Family OS: the Chief of Staff hands requests that are not a family event to
-- the specialist agents (spec §4; owner's diagram, December 18: specialists
-- work for the Chief of Staff, never for a member's bot directly).
--
-- Such a request is recorded as its own workflow kind, and it ends `answered`:
-- the specialists looked something up or proposed changes, which wait for a
-- person's yes where the specialists keep them. Nothing else about the table
-- changes, and the existing kinds and states stay valid.

alter table public.family_os_workflows drop constraint if exists family_os_workflows_kind_check;
alter table public.family_os_workflows
  add constraint family_os_workflows_kind_check
  check (kind in ('schedule_family_event', 'specialist_request'));

alter table public.family_os_workflows drop constraint if exists family_os_workflows_state_check;
alter table public.family_os_workflows
  add constraint family_os_workflows_state_check
  check (state in ('received','awaiting_approval','completed','rejected','expired','failed','refused','answered'));
