-- Bubaly :: 20261219023230 - a child's worry about a helper goes to the parents
-- ----------------------------------------------------------------------------
-- When a child or teen tells their own bot something worrying about the helper
-- in charge (scared, hurt, "keep a secret", left alone, the wrong code word),
-- the server tells the parents and writes one row of the new kind
-- 'child_concern' to that pass's log (lib/helpers/kid-bot-runtime.ts).
--
-- Its own kind, not 'note': the helper reads the 'note' rows back on their
-- card as their own shift notes (readHelperNotes in lib/helpers/server.ts), so
-- a child's words logged as a note would reach the very person they are about.
-- Nothing on the helper's side reads 'child_concern'; the parents read it in
-- the pass's activity, as they read every other kind.
--
-- Only the CHECK on helper_pass_events.kind changes. Rows, grants, policies
-- and the follow-the-pass trigger stay as 20261218162646 left them; the log is
-- still written only by the service role and read only by managers.
--
-- Idempotent: the constraint is dropped if it exists and added again.

alter table public.helper_pass_events
  drop constraint if exists helper_pass_events_kind_check;

alter table public.helper_pass_events
  add constraint helper_pass_events_kind_check
  check (kind in ('opened', 'asked', 'forwarded', 'emergency', 'note',
                  'ended_by_helper', 'created', 'extended', 'revoked', 'link_rotated',
                  'child_concern'));
