-- ── Linked families plan together (20261218190000) ──────────────────────────
--
-- Companion to 20261218190000_linked_families_plan_together. Three families:
-- A hosts a birthday party, B is linked to A (and holds the care subject,
-- "Dad"), C is linked to no one live (its link with B was revoked). Asserts,
-- as each member's own session under RLS (`role authenticated` and the JWT
-- claims PostgREST sets):
--
--   OTHERS     C's parent reads nothing of the A<->B link, its messages or
--              grants; a child reads no link, message or grant at all;
--   OWN TERMS  each family reads only its OWN grant on a link (the label is
--              private to that side);
--   ADDRESSES  the guest family (B) cannot read the host's outside guests;
--   SURPRISE   the host family (A) cannot read who claimed which gift; the
--              claiming family can;
--   CARE       a care grant is read by the subject and the subject family's
--              managers, not by the asking family; a check-in is read by the
--              subject, the subject family's managers and the asker only;
--   NOTICES    a notice is read by the one member it is addressed to: not by
--              another member of the same family (a manager included), not by
--              another family;
--   NO WRITES  no member can insert, update or delete any row (the server
--              writes with the service role); anon reads nothing.
--
-- And, as the table owner (what the service role does):
--   * a message between families with no active link is refused, over a
--     pending link, a revoked link, or another pair's link (23514);
--   * a message is not edited; a care.access_request message goes over an
--     active link;
--   * a link is accepted only by a member of the invited family, a second
--     live link for the same pair is refused, and an ended link stays ended;
--   * a kin grant belongs to one side of its link;
--   * a received invite comes over an active link, from its other family;
--   * a care grant naming an asker outside the asking family is refused, and
--     so is a grant or a check-in over a revoked link;
--   * a non-subject adult cannot grant for another adult, an adult who is
--     not a parent cannot grant for a child, and a parent can;
--   * a gift is claimed only by a linked guest family of the event, and the
--     host's own event row cannot carry a gift's claimer;
--   * a notice goes only to a member of its own family, its body is not
--     edited, and marking it read works.
--
--   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=bubaly \
--     psql -v ON_ERROR_STOP=1 -f docs/audit/linked-families-plan-together-check.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000c051', 'kin-parent-a@example.com'),
  ('00000000-0000-4000-8000-00000000c052', 'kin-adult-a@example.com'),
  ('00000000-0000-4000-8000-00000000c053', 'kin-child-a@example.com'),
  ('00000000-0000-4000-8000-00000000c054', 'kin-parent-b@example.com'),
  ('00000000-0000-4000-8000-00000000c055', 'kin-dad-b@example.com'),
  ('00000000-0000-4000-8000-00000000c056', 'kin-parent-c@example.com')
on conflict do nothing;

insert into public.families (id, name, created_by) values
  ('00000000-0000-4000-8000-00000000c0f1', 'Host House',    '00000000-0000-4000-8000-00000000c051'),
  ('00000000-0000-4000-8000-00000000c0f2', 'Linked House',  '00000000-0000-4000-8000-00000000c054'),
  ('00000000-0000-4000-8000-00000000c0f3', 'Outside House', '00000000-0000-4000-8000-00000000c056')
on conflict do nothing;
-- handle_new_family made the owners' rows; give them fixed ids.
update public.family_members set id = '00000000-0000-4000-8000-00000000c0a1', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000c0f1' and user_id = '00000000-0000-4000-8000-00000000c051';
update public.family_members set id = '00000000-0000-4000-8000-00000000c0a4', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000c0f2' and user_id = '00000000-0000-4000-8000-00000000c054';
update public.family_members set id = '00000000-0000-4000-8000-00000000c0a6', role = 'parent'
  where family_id = '00000000-0000-4000-8000-00000000c0f3' and user_id = '00000000-0000-4000-8000-00000000c056';
insert into public.family_members (id, family_id, user_id, display_name, role, is_active) values
  ('00000000-0000-4000-8000-00000000c0a2', '00000000-0000-4000-8000-00000000c0f1', '00000000-0000-4000-8000-00000000c052', 'Adult A', 'adult', true),
  ('00000000-0000-4000-8000-00000000c0a3', '00000000-0000-4000-8000-00000000c0f1', '00000000-0000-4000-8000-00000000c053', 'Child A', 'child', true),
  ('00000000-0000-4000-8000-00000000c0a5', '00000000-0000-4000-8000-00000000c0f2', '00000000-0000-4000-8000-00000000c055', 'Dad',     'adult', true)
on conflict do nothing;

do $$
declare
  fam_a constant uuid := '00000000-0000-4000-8000-00000000c0f1';
  fam_b constant uuid := '00000000-0000-4000-8000-00000000c0f2';
  fam_c constant uuid := '00000000-0000-4000-8000-00000000c0f3';
  pa constant uuid := '00000000-0000-4000-8000-00000000c0a1';  -- parent, A
  aa constant uuid := '00000000-0000-4000-8000-00000000c0a2';  -- adult, A
  ca constant uuid := '00000000-0000-4000-8000-00000000c0a3';  -- child, A
  pb constant uuid := '00000000-0000-4000-8000-00000000c0a4';  -- parent, B
  db constant uuid := '00000000-0000-4000-8000-00000000c0a5';  -- adult, B (the care subject)
  pc constant uuid := '00000000-0000-4000-8000-00000000c0a6';  -- parent, C
  link_ab constant uuid := '00000000-0000-4000-8000-00000000c0b1';
  link_ac constant uuid := '00000000-0000-4000-8000-00000000c0b2';  -- pending: C never redeemed it
  link_bc constant uuid := '00000000-0000-4000-8000-00000000c0b3';  -- revoked
  ev      constant uuid := '00000000-0000-4000-8000-00000000c0e1';
  slot    constant jsonb := '{"startsAt":"2027-01-09T18:00:00Z","endsAt":"2027-01-09T20:00:00Z","label":"Sat 1 PM"}';
  failures text[] := '{}';
  n int;
  wrong_id uuid;
  sess record;
  t text;
begin
  -- ── fixtures, as the owner (the service role's path) ──
  -- A invites B; B's parent redeems the code.
  insert into public.family_os_kin_links (id, inviter_family_id, code_hash, code_expires_at, created_by_member_id)
    values (link_ab, fam_a, repeat('a', 64), now() + interval '1 day', pa);
  update public.family_os_kin_links
    set invitee_family_id = fam_b, accepted_by_member_id = pb, accepted_at = now(), status = 'active'
    where id = link_ab and status = 'pending';
  insert into public.family_os_kin_links (id, inviter_family_id, code_hash, code_expires_at, created_by_member_id)
    values (link_ac, fam_a, repeat('b', 64), now() + interval '1 day', aa);
  insert into public.family_os_kin_links (id, inviter_family_id, code_hash, code_expires_at, created_by_member_id)
    values (link_bc, fam_b, repeat('c', 64), now() + interval '1 day', pb);
  update public.family_os_kin_links
    set invitee_family_id = fam_c, accepted_by_member_id = pc, accepted_at = now(), status = 'active'
    where id = link_bc;
  update public.family_os_kin_links
    set status = 'revoked', ended_by_family_id = fam_c, ended_at = now()
    where id = link_bc;

  insert into public.family_os_kin_grants (link_id, family_id, label, scopes, auto_answer_availability, updated_by_member_id) values
    (link_ab, fam_a, 'Cousins', array['availability','invites','attendee_names'], true, pa),
    (link_ab, fam_b, 'Uncle''s family', array['availability','invites'], false, pb);

  insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key) values
    (link_ab, fam_a, fam_b, 'event.poll',
     jsonb_build_object('kind','event.poll','eventId',ev,'title','Birthday party','hostLabel','Cousins',
                        'slots',jsonb_build_array(slot),'audience','everyone','answerBy','2027-01-02T00:00:00Z'), 'poll-1'),
    (link_ab, fam_b, fam_a, 'event.poll_answer',
     jsonb_build_object('kind','event.poll_answer','eventId',ev,'answers',jsonb_build_array('works')), 'answer-1');
  -- A asks B's subject for care access, over the active link.
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ab, fam_a, fam_b, 'care.access_request',
              jsonb_build_object('kind','care.access_request','topic','medication_taken_today',
                                 'subjectRef','Dad','askerRef',aa,'askerName','Adult A'), 'access-1');
  exception when check_violation then
    failures := array_append(failures, 'a care.access_request message was refused over an active link');
  end;
  -- A retried send is stored once.
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ab, fam_a, fam_b, 'event.poll', jsonb_build_object('kind','event.poll'), 'poll-1');
    failures := array_append(failures, 'a retried message (same sender, same idempotency key) was stored twice');
  exception when unique_violation then null; end;

  insert into public.family_os_shared_events (id, host_family_id, title, audience, duration_min, candidate_slots, chosen_slot,
                                              state, guests, extras, answer_by, rsvp_by, created_by_member_id)
    values (ev, fam_a, 'Birthday party', 'everyone', 120, jsonb_build_array(slot), slot, 'invited',
            jsonb_build_array(jsonb_build_object('familyId', fam_b, 'linkId', link_ab, 'label', 'Cousins', 'pollAnswers', null, 'rsvp', null)),
            jsonb_build_object('potluck', '[]'::jsonb,
                               'gifts', jsonb_build_array(jsonb_build_object('id','g1','label','Building blocks','claimedByFamilyId',null),
                                                         jsonb_build_object('id','g2','label','Paint set','claimedByFamilyId',null)),
                               'carpool', jsonb_build_object('offers','[]'::jsonb,'requests','[]'::jsonb)),
            now() + interval '7 days', now() + interval '14 days', pa);
  insert into public.family_os_shared_event_outside_guests (event_id, host_family_id, name, channel, address, token_hash, token_expires_at)
    values (ev, fam_a, 'Family friend', 'email', 'friend@example.com', repeat('d', 64), now() + interval '30 days');
  insert into public.family_os_shared_event_gift_claims (event_id, host_family_id, item_id, claimed_by_family_id)
    values (ev, fam_a, 'g1', fam_b);
  insert into public.family_os_received_invites (family_id, link_id, host_family_id, event_id, title, host_label, audience, slots, slot, state)
    values (fam_b, link_ab, fam_a, ev, 'Birthday party', 'Uncle''s family', 'everyone', jsonb_build_array(slot), slot, 'invited');

  -- ── the database's own checks ──
  -- Messages only over an active link, between its two families.
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ab, fam_a, fam_c, 'care.ask', '{"kind":"care.ask","topic":"medication_taken_today","subjectRef":"x"}', 'x-1');
    failures := array_append(failures, 'a message reached a family with no link, over another pair''s link');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ac, fam_a, fam_c, 'care.ask', '{"kind":"care.ask","topic":"medication_taken_today","subjectRef":"x"}', 'x-2');
    failures := array_append(failures, 'a message travelled over a link that was never accepted');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_bc, fam_b, fam_c, 'care.ask', '{"kind":"care.ask","topic":"medication_taken_today","subjectRef":"x"}', 'x-3');
    failures := array_append(failures, 'a message travelled over a revoked link');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ab, fam_a, fam_b, 'care.ask', '{"kind":"care.answer"}', 'x-4');
    failures := array_append(failures, 'a message''s payload kind disagreed with its kind column');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
      values (link_ab, fam_a, fam_b, 'event.update',
              jsonb_build_object('kind','event.update','note', repeat('x', 20000)), 'x-5');
    failures := array_append(failures, 'a message payload over 16 KB was stored');
  exception when check_violation then null; end;
  begin
    update public.family_os_kin_messages set payload = payload where idempotency_key = 'poll-1';
    failures := array_append(failures, 'a stored message was edited');
  exception when check_violation then null; end;

  -- Links.
  begin
    insert into public.family_os_kin_links (inviter_family_id, code_hash, code_expires_at, created_by_member_id)
      values (fam_a, repeat('e', 64), now() + interval '1 day', pb);
    failures := array_append(failures, 'a link was created by a member of another family');
  exception when check_violation then null; end;
  begin
    update public.family_os_kin_links
      set invitee_family_id = fam_c, accepted_by_member_id = pb, accepted_at = now(), status = 'active'
      where id = link_ac;
    failures := array_append(failures, 'a link was accepted by a member of a family it does not join');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_links (inviter_family_id, invitee_family_id, code_hash, code_expires_at,
                                            created_by_member_id, accepted_by_member_id, accepted_at, status)
      values (fam_b, fam_a, repeat('f', 64), now() + interval '1 day', pb, pa, now(), 'active');
    failures := array_append(failures, 'two families got a second live link');
  exception when unique_violation then null; end;
  begin
    update public.family_os_kin_links set status = 'active', ended_at = null where id = link_bc;
    failures := array_append(failures, 'a revoked link was reopened');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_links (inviter_family_id, code_hash, code_expires_at, created_by_member_id)
      values (fam_a, repeat('a', 64), now() + interval '1 day', pa);
    failures := array_append(failures, 'two links share a code hash');
  exception when unique_violation then null; end;

  -- Grants and received invites stay on their link.
  begin
    insert into public.family_os_kin_grants (link_id, family_id, label, scopes, updated_by_member_id)
      values (link_ab, fam_c, 'Not ours', '{}', pc);
    failures := array_append(failures, 'a family not on a link wrote terms for it');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_grants (link_id, family_id, label, scopes, updated_by_member_id)
      values (link_bc, fam_b, 'Scoped', array['care'], pb);
    failures := array_append(failures, 'a kin grant took a scope outside availability, invites and attendee names');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_received_invites (family_id, link_id, host_family_id, event_id, title, host_label, audience, state)
      values (fam_c, link_ab, fam_a, ev, 'Birthday party', 'x', 'everyone', 'invited');
    failures := array_append(failures, 'a family received an invite over another pair''s link');
  exception when check_violation then null; end;

  -- Care grants.
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_b, db, db, link_ab, fam_a, array[aa, pc], 'medication_taken_today', 'Dad')
      returning id into wrong_id;
    failures := array_append(failures, 'a care grant named an asker from outside the asking family');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_b, db, pb, link_ab, fam_a, array[pa], 'medication_taken_today', 'Dad')
      returning id into wrong_id;
    failures := array_append(failures, 'a parent granted a care check-in about another adult');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_a, pa, aa, link_ab, fam_b, array[pb], 'medication_taken_today', 'Parent')
      returning id into wrong_id;
    failures := array_append(failures, 'an adult granted a care check-in about another adult');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_a, ca, aa, link_ab, fam_b, array[db], 'medication_taken_today', 'Kiddo')
      returning id into wrong_id;
    failures := array_append(failures, 'an adult who is not a parent granted a care check-in about a child');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_b, pb, pb, link_bc, fam_c, array[pc], 'medication_taken_today', 'Parent')
      returning id into wrong_id;
    failures := array_append(failures, 'a care grant was made over a revoked link');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_b, pb, pb, link_ab, fam_a, array[pa], 'diagnosis', 'Parent')
      returning id into wrong_id;
    failures := array_append(failures, 'a care grant took a topic other than medication taken today');
    delete from public.family_os_care_grants where id = wrong_id;
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_checkins (family_id, subject_member_id, asker_family_id, asker_member_id, topic, answer)
      values (fam_b, db, fam_c, pc, 'medication_taken_today', 'not_shared');
    failures := array_append(failures, 'a care check-in was recorded from a family whose link was revoked');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_care_checkins (family_id, subject_member_id, asker_family_id, asker_member_id, topic, answer)
      values (fam_b, db, fam_a, pc, 'medication_taken_today', 'not_shared');
    failures := array_append(failures, 'a care check-in named an asker outside the asking family');
  exception when check_violation then null; end;

  -- The care fixtures come after the refused grants above, so a refused grant
  -- is refused by the subject/granter/asker rules and not by the one-live-grant
  -- index.
  -- Dad (an adult in B) lets Adult A ask whether he took his medicine today.
  insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                            asker_member_ids, topic, subject_ref)
    values (fam_b, db, db, link_ab, fam_a, array[aa], 'medication_taken_today', 'Dad');
  -- A parent may grant for their child.
  begin
    insert into public.family_os_care_grants (family_id, subject_member_id, granted_by_member_id, link_id, asker_family_id,
                                              asker_member_ids, topic, subject_ref)
      values (fam_a, ca, pa, link_ab, fam_b, array[pb], 'medication_taken_today', 'Kiddo');
  exception when check_violation then
    failures := array_append(failures, 'a parent could not grant a care check-in for their own child');
  end;
  insert into public.family_os_care_checkins (family_id, subject_member_id, asker_family_id, asker_member_id, topic, answer)
    values (fam_b, db, fam_a, aa, 'medication_taken_today', 'taken');

  -- Gift claims: the claimer is a linked guest of this event; the host's row
  -- never names a claimer.
  begin
    insert into public.family_os_shared_event_gift_claims (event_id, host_family_id, item_id, claimed_by_family_id)
      values (ev, fam_a, 'g2', fam_c);
    failures := array_append(failures, 'a family that is not a linked guest claimed a gift');
  exception when check_violation then null; end;
  begin
    update public.family_os_shared_events
      set extras = jsonb_set(extras, '{gifts,0,claimedByFamilyId}', to_jsonb(fam_b::text))
      where id = ev;
    failures := array_append(failures, 'the host''s event row recorded who claimed a gift');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_shared_event_outside_guests (event_id, host_family_id, name, channel, address, token_hash, token_expires_at)
      values (ev, fam_b, 'Wrong host', 'email', 'x@example.com', repeat('9', 64), now());
    failures := array_append(failures, 'an outside guest was filed under a family that does not host the event');
  exception when check_violation then null; end;

  -- Notices: what a family's own Chief of Staff tells one of its members.
  insert into public.family_os_kin_notices (id, family_id, to_member_id, body, about) values
    ('00000000-0000-4000-8000-00000000c0d1', fam_b, db, 'Adult A asked to check in on today''s medicine.', 'care'),
    ('00000000-0000-4000-8000-00000000c0d2', fam_a, ca, 'The cousins are coming to the party.', 'event');
  begin
    insert into public.family_os_kin_notices (family_id, to_member_id, body) values (fam_b, pa, 'Not yours');
    failures := array_append(failures, 'a notice was addressed to a member of another family');
  exception when check_violation then null; end;
  begin
    insert into public.family_os_kin_notices (family_id, to_member_id, body) values (fam_b, db, '   ');
    failures := array_append(failures, 'a notice with a blank body was stored');
  exception when check_violation then null; end;
  begin
    update public.family_os_kin_notices set body = 'Rewritten' where id = '00000000-0000-4000-8000-00000000c0d1';
    failures := array_append(failures, 'a notice''s body was edited');
  exception when check_violation then null; end;
  begin
    update public.family_os_kin_notices set to_member_id = pb where id = '00000000-0000-4000-8000-00000000c0d1';
    failures := array_append(failures, 'a notice was readdressed');
  exception when check_violation then null; end;
  begin
    update public.family_os_kin_notices set read_at = now() where id = '00000000-0000-4000-8000-00000000c0d2';
    get diagnostics n = row_count;
    if n <> 1 then failures := array_append(failures, 'marking a notice read touched no row'); end if;
  exception when check_violation then
    failures := array_append(failures, 'a notice could not be marked read');
  end;

  -- ── reads and writes as each member ──
  for sess in
    select * from (values
      --  who               uid                                       link_ab links msgs grants events outside claims invites care_g care_c notices
      ('A''s parent',   '00000000-0000-4000-8000-00000000c051'::uuid, 1, 2, 3, 1, 1, 1, 0, 0, 1, 0, 0),
      ('A''s adult',    '00000000-0000-4000-8000-00000000c052'::uuid, 1, 2, 3, 1, 1, 1, 0, 0, 1, 1, 0),
      ('A''s child',    '00000000-0000-4000-8000-00000000c053'::uuid, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1),
      ('B''s parent',   '00000000-0000-4000-8000-00000000c054'::uuid, 1, 2, 3, 1, 0, 0, 1, 1, 1, 1, 0),
      ('Dad (B)',       '00000000-0000-4000-8000-00000000c055'::uuid, 1, 2, 3, 1, 0, 0, 1, 1, 1, 1, 1),
      ('C''s parent',   '00000000-0000-4000-8000-00000000c056'::uuid, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    ) as v(who, uid, link_ab, links, msgs, grants, events, outside, claims, invites, care_g, care_c, notices)
  loop
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', sess.uid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', sess.uid, 'role', 'authenticated')::text, true);

    select count(*) into n from public.family_os_kin_links where id = link_ab;
    if n <> sess.link_ab then failures := array_append(failures, format('%s reads %s of the A<->B link, expected %s', sess.who, n, sess.link_ab)); end if;
    select count(*) into n from public.family_os_kin_links;
    if n <> sess.links then failures := array_append(failures, format('%s reads %s links, expected %s', sess.who, n, sess.links)); end if;
    select count(*) into n from public.family_os_kin_messages;
    if n <> sess.msgs then failures := array_append(failures, format('%s reads %s kin messages, expected %s', sess.who, n, sess.msgs)); end if;
    select count(*) into n from public.family_os_kin_grants;
    if n <> sess.grants then failures := array_append(failures, format('%s reads %s kin grants, expected %s', sess.who, n, sess.grants)); end if;
    -- Only ever the reader's own side's terms.
    select count(*) into n from public.family_os_kin_grants g where not public.can_manage_family(g.family_id);
    if n <> 0 then failures := array_append(failures, format('%s reads the other family''s private terms for a link', sess.who)); end if;
    select count(*) into n from public.family_os_shared_events;
    if n <> sess.events then failures := array_append(failures, format('%s reads %s shared events, expected %s', sess.who, n, sess.events)); end if;
    select count(*) into n from public.family_os_shared_event_outside_guests;
    if n <> sess.outside then failures := array_append(failures, format('%s reads %s outside guests (names and addresses), expected %s', sess.who, n, sess.outside)); end if;
    select count(*) into n from public.family_os_shared_event_gift_claims;
    if n <> sess.claims then failures := array_append(failures, format('%s reads %s gift claims, expected %s', sess.who, n, sess.claims)); end if;
    select count(*) into n from public.family_os_received_invites;
    if n <> sess.invites then failures := array_append(failures, format('%s reads %s received invites, expected %s', sess.who, n, sess.invites)); end if;
    select count(*) into n from public.family_os_care_grants;
    if n <> sess.care_g then failures := array_append(failures, format('%s reads %s care grants, expected %s', sess.who, n, sess.care_g)); end if;
    select count(*) into n from public.family_os_care_checkins;
    if n <> sess.care_c then failures := array_append(failures, format('%s reads %s care check-ins, expected %s', sess.who, n, sess.care_c)); end if;
    select count(*) into n from public.family_os_kin_notices;
    if n <> sess.notices then failures := array_append(failures, format('%s reads %s notices, expected %s', sess.who, n, sess.notices)); end if;
    -- Never a notice addressed to someone else, whatever the reader's role.
    select count(*) into n from public.family_os_kin_notices k where not public.is_self_member(k.to_member_id);
    if n <> 0 then failures := array_append(failures, format('%s reads a notice addressed to someone else', sess.who)); end if;

    foreach t in array array['family_os_kin_links','family_os_kin_grants','family_os_kin_messages','family_os_shared_events',
                              'family_os_shared_event_outside_guests','family_os_shared_event_gift_claims',
                              'family_os_received_invites','family_os_care_grants','family_os_care_checkins',
                              'family_os_kin_notices'] loop
      begin
        execute format('delete from public.%I', t);
        failures := array_append(failures, format('%s may delete from %s', sess.who, t));
      exception when insufficient_privilege then null; end;
    end loop;
    begin
      update public.family_os_kin_links set status = 'active' where id = link_bc;
      failures := array_append(failures, format('%s may update a link directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      update public.family_os_care_grants set revoked_at = null;
      failures := array_append(failures, format('%s may update a care grant directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      insert into public.family_os_kin_messages (link_id, from_family_id, to_family_id, kind, payload, idempotency_key)
        values (link_ab, fam_b, fam_a, 'care.answer',
                '{"kind":"care.answer","topic":"medication_taken_today","subjectRef":"Dad","answer":"taken"}', 'forged');
      failures := array_append(failures, format('%s may write a kin message directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      insert into public.family_os_care_checkins (family_id, subject_member_id, asker_family_id, asker_member_id, topic, answer)
        values (fam_b, db, fam_a, aa, 'medication_taken_today', 'taken');
      failures := array_append(failures, format('%s may write a care check-in directly', sess.who));
    exception when insufficient_privilege then null; end;
    begin
      update public.family_os_kin_notices set read_at = now();
      failures := array_append(failures, format('%s may mark a notice read directly', sess.who));
    exception when insufficient_privilege then null; end;

    perform set_config('role', 'postgres', true);
  end loop;

  -- anon reads nothing
  perform set_config('role', 'anon', true);
  foreach t in array array['family_os_kin_links','family_os_kin_grants','family_os_kin_messages','family_os_shared_events',
                            'family_os_shared_event_outside_guests','family_os_shared_event_gift_claims',
                            'family_os_received_invites','family_os_care_grants','family_os_care_checkins',
                            'family_os_kin_notices'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      failures := array_append(failures, format('anon may read %s', t));
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('role', 'postgres', true);

  if cardinality(failures) > 0 then
    raise exception E'the linked-families boundary does not hold:\n  - %', array_to_string(failures, E'\n  - ');
  end if;
  raise notice 'linked-families boundary holds';
end $$;

rollback;
