# Production release status and historical feature inventory

## Candidate code versus production evidence — 2026-10-08

The next candidate batch repairs ongoing Home/Kids/Display/briefing spans,
complete meal-library inputs, schedule-only bill recovery and failed calendar
export completeness probes. It preserves the same allocation map and rollout
holds. The receipt below belongs to the earlier published head; current batch
validation is recorded separately in `finalaudit.md` and does not establish
production acceptance.

`finalaudit.md` is the current audit ledger. Main remains
`82f2db1fcd0dca59179d2b391a76acfd459e480b`; #969 is the sole open PR.
Its published `b1f36efea` includes complete calendar/sidebar and bill reads,
owner-bound callback repairs, and complete meal-calendar dinner intervals.
The frozen local matrix passes 2,083 cases in each of three time zones, plus
web TypeScript/lint and 23 synthetic finance browser checks. Hosted acceptance
for that head is separate and still running; these receipts do not qualify a
main merge, actual provider execution or production deployment.

The candidate also contains a guarded source-calendar archive, parser,
coherent snapshot reader, subscribed-feed publication path and web/mobile
span rendering. `CALENDAR_SOURCE_ARCHIVE_ENABLED` remains **false** in code.
Its disabled legacy feed path still refuses unsupported timed/complex series;
that restriction is not a description of what the guarded archive can parse.
Remaining source consumers, alternate ingress/export and existing-data repair
remain incomplete. Held0490 storage/publication tests do not activate the
source model or establish production schema/ACL/FK acceptance.

Preserve the owner's allocation map below. No resequencing, filler or held
migration promotion is authorized by local/hosted green checks. The retained
192-entry ledger/high-water0176 observation is neither a contiguous migration
history nor permission to replay all missing versions. Offline rollout remains
`REVIEW_REQUIRED_NOT_APPLY_READY`; Production Ready remains **NO**.

## Current rollout review update — 2026-10-08 01:42 UTC

The [prepared bill/chat/source metadata preflight](final-audit/messaging-bill-readonly-preflight.sql)
now includes all reserved0490 source tables, public RPC overloads and private
helpers, plus explicit missing-object rows and effective role/default ACLs.
The earlier production snapshot did not query the new archive/read objects;
their absence or safety remains unverified. The expanded query has **13 synthetic
PostgreSQL 17.10 controls** in the [local fixture receipt](final-audit/source-catalog-preflight-fixture-20261008.json).
Reproduce only against a new owned local cluster with
`node scripts/verify-source-catalog-preflight.mjs --bin "C:/Program Files/PostgreSQL/17/bin"`.
The verifier accepts no connection URL or external host and stops its own cluster.
This proves prepared-query coverage and observable unsafe grant controls, not
production schema compatibility, safe privileges or permission to apply0490.

[Review package](final-audit/rollout-20261008/README.md): fresh metadata confirms missing allowance manager/reference and investment decision/economics guards. Aggregate-only preflight finds existing family/wallet and investment amount inconsistencies; the counts and qualifications are retained without individual records. Source0304/0306/0311/0447 are pinned review inputs, not an apply list. An unallocated composite-reference candidate passes an isolated structural PostgreSQL fixture while preserving historical rows; it remains outside every apply workflow. Data provenance/disposition, full dependency/role/trigger rehearsal and separate production approval remain required. No production write, migration allocation change or financial action occurred. Earlier observations below remain historical.

## Read-only catalog observation — 2026-10-08

The Supabase connector successfully read Bubaly metadata at 00:12 UTC; the
earlier HTTP 401 reports remain historical evidence for their access path.
The exact [SELECT](final-audit/catalog-snapshot-20261008.sql) and
[receipt](final-audit/catalog-snapshot-20261008.json) are retained. No application
rows were read or written, and no production configuration or DDL changed.

- The migration ledger has 192 entries and lexical high-water `0176`. None of
  `0254`, `0475`, `0476`, `0488`, `0490`, `0492`, `0493`, `0494` is recorded.
  This is not proof that their schema changes are absent: the wallet guards
  below demonstrate catalog/ledger divergence.
- All four held runtime functions are absent: `calendar_feed_apply_sync`,
  `count_family_ai_requests_month`, `ensure_sync_pull_container`, and
  `create_sync_pull_item`. `bills.due_day` is absent too. Existing rollout holds
  remain necessary; no allocation is promoted.
- `wallet_transactions` has RLS enabled and all three restrictive authenticated
  manager write guards. Their expressions call `can_manage_family(family_id)`;
  that helper checks `auth.uid()`, active membership, and parent/adult role.
  The old permissive member policy remains, but its presence alone does not
  demonstrate the child-mint vulnerability while these restrictive guards apply.
  This supersedes the unresolved-expression/current-missing-guard implication
  in the historical wallet narrative below, without claiming a live write test.
- `anon` retains INSERT/UPDATE/DELETE table grants, unlike the repository probe's
  expected grant closure. All observed wallet policies target `authenticated`,
  and `anon` does not inherit that role; grants alone do not establish an RLS
  bypass. Grant reconciliation still needs separately reviewed production work.
- `family-media` remains public. This observation does not authorize changing it.

This bounded snapshot is not full production catalog/ACL/FK acceptance, a
deployment receipt, or permission to replay migrations against the ledger.

The subsequent [declared-schema catalog check](final-audit/schema-prerequisites-20261008.json)
projects all 52 repository `SCHEMA_CHECKS` into a metadata-only
[SELECT](final-audit/schema-prerequisites-20261008.sql): **11 complete, 41
incomplete**, comprising **34 absent tables** and missing runtime columns on six
existing tables (plus the separate column check on absent `ai_requests`). Missing
tables include the six AI runtime tables, feature tables introduced in 0240–0248,
and `routine_runs`. Existing AI conversation/message, approval, automation
rule/run and home-brief tables lack the requested runtime columns. The receipt
lists every exact name. This is actual schema absence, not an authentication
failure. The authorized audit cannot remedy it by applying held production DDL.
No REST exposure, full FK/ACL acceptance, live CRUD or migration replay is inferred.

## Current allocation and rollout holds — 2026-10-07

The owner confirmed preservation of main's allocation map. Messaging occupies
0475–0476. No other candidate is promoted into the runnable sequence. These
source allocations are not evidence that production applied any migration.

| Generation | Source file | Release dependency |
|---|---|---|
| 0475 | `0475_messaging_conversation_privacy_and_delivery.sql` | Original recorded audience unions; separate empty Family Chat; actor locks, idempotent send and participant operations. |
| 0476 | `0476_messaging_notifications_preferences.sql` | Typed notification keys, private mute preferences and participant delivery. |
| 0477 | `0477_an_assistant_key_is_minted_and_revoked_only_by_the_server.sql` | 2026-10-10 audit. Client INSERT/UPDATE on `assistant_links` revoked; keys are minted and revoked by server actions. |
| 0478 | `0478_a_family_goal_is_shaped_by_the_household_and_removed_by_its_managers.sql` | 2026-10-10 audit. `goals`: guests and caregivers read only; delete is a manager's. |
| 0479 | `0479_a_reminder_or_a_to_do_is_deleted_by_a_manager_or_its_author.sql` | 2026-10-10 audit. `family_reminders` / `todo_items` DELETE is a manager's or the author's. |
| 0480 | `0480_an_approval_says_who_filed_it_and_only_the_server_can_say_otherwise.sql` | 2026-10-10 audit. Filer, linkage, domain and dedupe key of an approval request are pinned after insert; a member's own row carries no dedupe key; the concierge write-back ledger is not a member's to erase. |
| 0481 | `0481_the_rls_sweep_narrows_the_household_tables_to_their_roles.sql` | 2026-10-10 RLS sweep over ~27 household tables (guest writes, member-only rows, manager decisions). Probe `rls-sweep-check.sql`. kid_progress, calendar_feeds and reward_redemptions deferred to the held 0496, 0498 and 0500: their negative-control workflows need the released schema to still show each defect, so 0481 leaves those three tables as main has them. |
| 0482 | `0482_who_may_make_unmake_and_invite_a_parent.sql` | 2026-10-10 audit. Only a parent makes, unmakes or invites a parent; a family that has a parent keeps one; invite terms are the server's; a removed member's sync links are disabled; a child login founds no household. accept_invite is not changed: a returning member's role is deferred to the held 0495 (invite-rejoin-role-runtime.yml is its negative control); the inviter-still-active re-check follows 0495. |
| 0483 | `0483_a_live_hold_counts_and_an_order_names_both_families.sql` | 2026-10-10 audit. Live card holds count against the spend; `marketplace_orders.buyer_family_id`; party-only hand-offs; proxy-bid and reserve fixes; manager-only cross-family actions; circle remove/block/rotate and the `marketplace_circle_listings` view. Ship with the app half (audit/economy-fix), which works on both schemas. |
| 0484 | `0484_a_trip_links_a_document_once_and_a_guest_does_not_file_paperwork.sql` | 2026-10-10 audit. Unique `vacation_documents (vacation_id, document_id)`, built only when no pair is linked twice: the preflight `vacation_documents_duplicates_refuse()` refuses with 23505 (count and a sample of the pairs) and deletes nothing, so the owner dedupes by hand and re-runs; `paperwork_items` joins 0464's guest guard. Probe `a-trip-links-a-document-once-check.sql`. |
| 0485 | `0485_a_device_is_found_by_its_key.sql` | 2026-10-10 audit. Index on `push_devices (device_key)` for the sign-in takeover read. |
| 0486 | `0486_an_autopilot_card_is_read_by_its_audience.sql` | 2026-10-12 family-life audit (#1031), the next free number. **Not applied**; the owner applies it in the normal manual release. One RESTRICTIVE `FOR SELECT TO authenticated` policy on `autopilot_suggestions`, `lib/autopilot/audience.ts`'s rule over existing helpers: an insurance card (`source_kind` `family_insurance_policies` or `kind` `insurance`) is read by `can_manage_family` or `is_self_member(member_id)`, the member the policy names; a finance card, or one copied from `subscriptions_tracked` or `renewals`, by anyone whose `family_role` is not guest (0481's test on those two tables); any other card by the family, as under 0085. **The same rule on writes (RV486-2):** Postgres applies a SELECT policy to an UPDATE only when the statement names a column (WHERE, RETURNING or a SET expression), so a column-free `update … set member_id = '<own id>'` (no WHERE, `where true`, `returning 1`, PostgREST's unfiltered PATCH with return=minimal) let an unnamed teen or a guest name themselves on a card they could not read and then read it; a PATCH with any filter was already held. A second RESTRICTIVE `FOR UPDATE TO authenticated` policy, `autopilot_suggestions_audience_update_guard`, applies the same CASE as USING (a non-reader cannot touch a card) and WITH CHECK (the card left behind is still one its writer may read: a named child cannot move her card to a sibling or to nobody; a manager may reassign it), and a BEFORE UPDATE trigger, `autopilot_suggestions_keep_their_audience` (`autopilot_suggestion_keeps_its_audience()`, security invoker, not client-executable, bypassed by RLS-bypassing roles as 0480's), pins the columns that decide who reads a card, `kind`, `source_kind` and `family_id`, for every client, so a reader cannot widen a card (the teen turning the subscription charge into an 'other' card for the guest) or narrow one, and (RV486-2-FAMILY) a member of two families cannot move a card into the other one, where that family's readers read it and its own family loses it (Ava, a child here and in her co-parent's household, moving her insurance card there by id; Sam, a teen in both, moving the subscription charge by a filtered PATCH; a guest here who runs her own household moving an ordinary card into it: each passed 0085's WITH CHECK, the update guard on both rows and 0327 before the pin covered `family_id`); no app path writes any of the three. **Backfill, before the policies:** an insurance card written before the scan stored the policy's member (`member_id` null) gets `family_insurance_policies.member_id` where `source_id = id` and `family_id` match and the policy names someone; idempotent (only null members), and the only trigger it fires is 0085's `set_updated_at` (resolveSuggestion's concurrency token moves once). Its self-check asserts no such card is left. Without it the member a policy names could not read their own card under the read rule and their own scan met 23505 on every open. 0085's membership policy, INSERT and DELETE, and 0327's guards unchanged. Ships with the scan half: a member's own on-demand scan (`app/api/autopilot/scan`, the caller's client) now skips a card it may not read back, which would otherwise be refused 42501 and fail the scan; and it refreshes a prior insurance card's `member_id` when its policy now names someone else (or the card still names nobody), on the nightly scan and on a manager's own scan only, by id and family and confirmed, nothing else touched (`tests/an-insurance-card-follows-its-policy-to-the-member-it-now-names.test.ts`). Remaining window: from a reassignment until the next nightly scan (or a manager's, for a card nobody else resolved: 0327 keeps `resolved_by` the resolver's, so a manager's scan leaves another member's resolved card to the nightly run) the newly named member cannot read the card (their own scan takes the 23505 path) and the previously named one still can; and a card is refreshed only while its draft is still built (an active policy renewing within 30 days), so a policy reassigned after its renewal day or after deactivation leaves its card naming the old member. The refresh writes only while the card still names the member the scan read (an overlapping scan cannot restore an older member), and never rewrites an accepted card (`executed`/`approved`), whose reminders' tags are minted from its `member_id`: the card and its reminders keep the member it was accepted under. **Release dependency (met in the same change):** the reminders a card makes (`reminders`, `family_reminders`) still read family-wide, and `lib/autopilot/reminder-cards.ts` hides them by reading the card; under 0486 a reader the card is not for cannot find it. The lookup now reads every `create_reminder` card its reader may read (an everyone card's too, so a refill's reminder is still found) and answers a reminder that looks like a card's whose card it does not find as the managers' alone, so a guest is not shown "Renew Passport" and a teen the policy does not name is not shown its renewal under either schema (`tests/a-cards-reminder-stays-with-its-readers-when-the-card-is-not-theirs-to-read.test.ts`). Ship that app change before or with 0486, never after. The reminder rows themselves still need a read rule of their own. The insurance source itself (`family_insurance_policies`, 0416) stays family-wide until the held 0517. Probe `an-autopilot-card-is-read-by-its-audience-check.sql`. |
| 0488 held | `0488_a_month_end_bill_keeps_its_day.sql` | Nullable original bill anchors; older-schema writes refuse losing a chosen anchor. |
| 0490 held | `0490_a_calendar_feed_sync_writes_only_while_it_holds_its_claim.sql` | Atomic fenced feed writes; missing RPC refuses writes. |
| 0492 held | `0492_approval_requests_private_read.sql` | Requester/manager approval reads; production policies unverified. |
| 0493 held | `0493_ai_copy_private_read_and_quota.sql` | Private AI copies and count-only usage; missing receipt refuses capped-Free requests. |
| 0494 held | `0494_sync_atomic_pull.sql` | Service-only admission and atomic item/map creation; missing RPC preserves cursor and refuses writes. |
| 0495 held | `0495_a_member_invited_back_gets_what_the_invite_grants.sql` | A returning member gets the invite's role; an active member's role is unchanged; a kid login cannot accept another family's invite. Reserved for #981 above every preserved allocation (confirmed in #981 comment 6089092821). |
| 0496 confirmed, held | `0496_a_childs_xp_is_awarded_by_a_parent.sql` | Only a manager or the service role can award a child XP or rewrite streaks through 0341's functions. Requested for #981 on #771 (comment 6089394563); confirmed as a held source and probe reservation in #981 comment 6092383149, which is not an installation approval. |
| 0497 confirmed, held | `0497_a_childs_wallet_and_guardian_number_stay_in_one_family.sql` | 0311's same-family guard on Guardian profiles, gift links, pay handles, child wallets and medication schedules. Requested for #981 on #771 (comment 6092501825); confirmed as a source-only reservation in #981 comment 6092625435, which is not an installation approval. |
| 0498 confirmed, held | `0498_a_guest_cannot_feed_the_calendar_or_rewrite_a_grocery_list.sql` | 0464's guest guard on `calendar_feeds` and `grocery_lists`. Requested for #981 on #771 (comment 6094699645); confirmed as a held source and probe reservation in #981 comment 6094770726, which is not an installation or production approval. |
| 0499 confirmed, held | `0499_a_stored_file_answers_to_its_own_familys_rows.sql` | The `documents` bucket's upload, update and delete policies follow the row of the object's own family that names the file: insurance card images (managers), a household document's bytes (not a guest), a sensitive document's path (managers); another family's rows no longer count, and the family is read with the policies' own uuid cast. Requested for #981 on #771 (comment 6094859264); confirmed as a held source and probe reservation in #981 comment 6094986591, which is not an installation approval. |
| 0500 confirmed, held | `0500_a_reward_request_is_the_rewards_own_snapshot.sql` | 0308's ticket guard completed: a reward request names a reward and a member of its own family at that reward's price and title, and keeps them and its family and member (the foreign key's set-null on a deleted reward excepted); 0428's token-economy guard also checks the title. Requested for #981 on #771 (comment 6094977772, economy scope 6095050742); confirmed as a held source and probe reservation in #981 comment 6095082508, which is not an installation or financial approval. |
| 0501 confirmed, held | `0501_one_member_one_vote_in_two_households.sql` | 0311's same-family guard on `member_id` of `family_poll_votes`, `meal_vote_ballots`, `watchlist_votes` and `event_rsvps`: a member of two families votes once in each. Requested for #981 on #771 (comment 6095180270); confirmed as a held source and probe reservation for these four bindings in #981 comment 6095247473, which is not an installation approval. |
| 0502 confirmed, held | `0502_a_chore_with_assignments_is_a_managers_to_remove.sql` | A signed-in caller who does not manage the chore's family deletes it only while it has no assignments, and does not move it to another family at all, so its cascade cannot remove assignments 0374 reserves to a manager. Requested for #981 on #771 (comment 6097049650); confirmed as a held source and probe reservation in #981 comment 6097190516, which is not an installation or production policy approval. |
| 0503 proposed, held | `0503_a_trip_item_stays_with_its_trips_family.sql` | A signed-in caller changes a trip item's family only if they manage both the family it leaves and the family it joins, and an item names only its own family's trip (0311's binding), so a member of two families cannot move the first family's packing items out. Requested on #771 (comments 6097696125 and 6097700163); not yet confirmed. |
| 0504 proposed, held | `0504_a_kid_login_mapping_is_the_servers_to_write.sql` | `child_logins` is written only by the server: 0297's manager write policy is dropped and client INSERT/UPDATE/DELETE revoked; the members' read is kept. Decided by the account holder on the lead in #771 comment 6092615411; requested on #771 (comment 6100826185), not yet confirmed. |
| 0505 proposed, held | `0505_a_listing_others_hold_records_of_is_withdrawn_not_erased.sql` | A signed-in caller's delete of a marketplace listing that has any order, offer, question, bid, negotiation or round, handoff or report is refused; such a listing is withdrawn instead, and nothing other families hold is erased by the cascade. Decided by the account holder on the lead in #771 comment 6097101249; requested on #771 (comment 6100826185), not yet confirmed. |
| 0506 proposed, held | `0506_a_health_record_is_read_by_a_manager_or_its_own_member.sql` | A row of `symptom_logs`, `health_metrics`, `health_goals`, `health_visits`, `immunizations`, `sleep_logs`, `sleep_checkins` or `nutrition_logs` is read by a manager of its family, the member it is about, or its author, all inside `is_family_member(family_id)`; every other member no longer reads it. Writes unchanged. Decided by the account holder on the lead in #771 comment 6092825901; requested on #771 (comment 6100826185), not yet confirmed. |
| 0507 proposed, held | `0507_a_kid_login_does_not_start_a_household.sql` | 0482's `is_child_login_account()` also reads the kid-login mark the server writes (`app_metadata.bubaly_kid_login`), as 0495's `accept_invite` does, so a kid login whose address moved off the synthetic domain cannot start a household through `families_insert`. Found by Support (#771 comment 6100987720); requested on #771 (comment 6101311405), not yet confirmed. |
| 0508 proposed, held | `0508_tax_documents_are_a_managers.sql` | `tax_documents` is read and written only by a parent or adult of the family (four `can_manage_family` policies replacing 0481's, whose teen/child self-read goes; 0391's step-up guards kept), and a restrictive `storage.objects` policy withholds the documents bucket's tax files (the family's `tax/` folder, or a file a `tax_documents` row of that family names) from anyone who does not manage the family or has not cleared the rows' step-up. Decided by the account holder on PROD-002; requested on #771 (comment 6101674181), not yet confirmed. |
| 0509 proposed, held | `0509_a_guest_does_not_read_the_households_most_sensitive_areas.sql` | A guest of a family reads none of its rows, but the ones about themselves, in 59 tables: locations (6), money and cards (34), medical and insurance (10), Guardian and the household inbox (9). One RESTRICTIVE read policy per table over `is_family_guest(family_id)`; every other role, the service role and session-less readers unchanged. Decided by the account holder on ROLE-SCOPE-001; requested on #771 (comment 6101674181, scope 6101807525), not yet confirmed. |
| 0510 proposed, held | `0510_a_note_about_a_member_is_read_by_managers_its_author_and_caregivers.sql` | A row of `behavior_logs` or `care_log` is read by a manager of its family, its author (`logged_by`, `created_by`) or a caregiver, all inside `is_family_member(family_id)`; a teen or a child no longer reads the notes others wrote, including the ones about them. Writes unchanged. Decided by the account holder; requested on #771 (comment 6103909775), not yet confirmed. |
| 0511 proposed, held | `0511_a_medication_is_read_by_managers_its_member_and_caregivers.sql` | A row of `medications` is read by a manager of its family, the member it is for, or a caregiver, inside `is_family_member(family_id)` (one saved with no member, the form's default, by a manager or a caregiver); a `medication_schedules` row exactly when its medication is. Writes and `medication_doses` unchanged. The autopilot refill names the drug only to those readers. Decided by the account holder (0434's filed read; takes over the closed #674's candidate); requested on #771 (comment 6104294318), not yet confirmed. |
| 0512 proposed, held | `0512_a_kid_login_is_never_a_parent_or_adult.sql` | A member whose account is a kid login (the synthetic kid address or the server's `bubaly_kid_login` mark; not a mapping alone, for 0495's reason) is refused a parent or adult role when the role or the login changes, and a kid-login mapping is refused for a parent or adult member or an account that is one in any family (42501, every caller). Nothing stored is changed. Decided by the account holder ("refuse until the PIN login is gone"); requested on #771 (comment 6104294318), not yet confirmed. |
| 0513 proposed, held | `0513_a_removed_member_keeps_no_social_raise.sql` | When a member is removed (`is_active` to false) or their row deleted, their `social_access_permissions` grant in that family is deleted if its social role carries any permission their role's default lacks; a restriction stays. Adds `social_role_permissions(social_role)`, the matrix as a set. Decided by the account holder ("drop raises, keep limits"); requested on #771 (comment 6104294318), not yet confirmed. |
| 0514 proposed, held | `0514_household_money_is_a_parents_or_adults.sql` | A row of `financial_accounts`, `family_wallets`, `stripe_connected_accounts`, `stripe_financial_accounts`, `billing_customers`, `checkout_sessions` or `babysitter_payments` is read by a manager of its family; a `transactions` row also by the member it is tagged to; a `home_warranties`, `auto_insurance_policies`, `vehicle_registrations` or `paperwork_items` row also by whoever added it; all inside `is_family_member(family_id)`. Writes unchanged. Decided by the account holder (the audit's open sensitive-table finding, household-money group, with the transactions and added-by follow-ups); requested on #771 (comment 6109587749, transactions in 6110569862), not yet confirmed. |
| 0515 proposed, held | `0515_a_childs_money_is_read_by_managers_and_that_child.sql` | A row of `child_wallets`, `wallet_cards`, `wallet_passes`, `wallet_rewards` or `stripe_cardholders` is read by a manager of its family or the member it is for; a row of `stripe_issuing_cards`, `stripe_authorizations`, `wallet_transactions`, `invest_holdings`, `invest_orders`, `pay_handles`, `wallet_buckets`, `wallet_goals`, `wallet_rules`, `allowance_rules` or `gift_links` by a manager or the child whose wallet it is on, through `is_own_child_wallet_in_family()` (SECURITY DEFINER, pinned to the row's family); all inside `is_family_member(family_id)`. Writes unchanged (`allowance_rules`' FOR ALL split per command). Decided by the account holder (the audit's open sensitive-table finding, child-money group); requested on #771 (comment 6109587749), not yet confirmed. |
| 0516 proposed, held | `0516_location_history_is_read_by_managers_the_member_and_caregivers.sql` | A row of `location_events`, `safety_check_ins` or `driving_trips` is read by a manager of its family, the member it is about, or a caregiver, inside `is_family_member(family_id)`. Live location keeps its own rule; writes unchanged. Decided by the account holder (the audit's open sensitive-table finding, location group); requested on #771 (comment 6109587749), not yet confirmed. |
| 0517 proposed, held | `0517_a_personal_record_is_read_by_managers_and_its_member.sql` | A row of `insurance_policies`, `family_insurance_policies`, `vacation_documents` or `voice_commands` is read by a manager of its family or the member it is about, inside `is_family_member(family_id)`; `vacation_medical_information` and `health_providers` also by a caregiver. The two travel tables' FOR ALL policies are split so their member-wide writes stay exactly as they were. Decided by the account holder (the audit's open sensitive-table finding, personal-records group); requested on #771 (comment 6109587749), not yet confirmed. |
| 0520 proposed, held | `0520_a_guest_does_not_read_the_front_desks_call_history_or_the_hub.sql` | A row of `call_logs` or `family_communications` is not read by a guest of its family: 0509's restrictive guard, `not is_family_guest(family_id)`, on the two tables behind guest-withheld pages that 0509's list left out. Needs 0509 first. Follows the account holder's decision on ROLE-SCOPE-001; requested on #771 (comment 6402247950), not yet confirmed. |
| 0521 proposed, held | `0521_a_call_in_the_front_desk_history_is_written_by_no_member.sql` | `call_logs` is written by no member: 0092's member insert and update policies dropped, INSERT and UPDATE revoked from anon and authenticated; the members' read and the managers' delete unchanged. Requested on #771 (comment 6402247950), not yet confirmed. |
| 0522 proposed, held | `0522_a_guest_does_not_change_the_households_tasks_and_reminders.sql` | 0464's guest guard (`household_write_is_not_a_guests()`, BEFORE INSERT, UPDATE and DELETE) on `todo_lists`, `todo_items`, `reminder_lists` and `family_reminders`. Follows ROLE-M03; KIDS-O01's two triggers and Support's reminder DB half. Requested on #771 (comment 6402500834), not yet confirmed. |
| 0523 proposed, held | `0523_a_member_changes_only_the_rows_they_can_read.sql` | `a_row_you_cannot_read_is_not_yours_to_change()` (SECURITY INVOKER) BEFORE UPDATE OR DELETE and AFTER UPDATE on `home_warranties`, `vehicle_registrations`, `vacation_documents`, `voice_commands`, `wallet_cards`, `wallet_passes`, `wallet_rewards`, `auto_insurance_policies`, `home_locations`, `utility_bills`, `vacation_medical_information` and `family_communications`: a signed-in caller changes only rows they read. Follows the held read rules; requested on #771 (comment 6402627160), not yet confirmed. |
| 0524 proposed, held | `0524_a_guest_adds_nothing_to_the_areas_withheld_from_them.sql` | 0464's guest guard on `auto_insurance_policies`, `driving_trips`, `family_communications`, `home_locations`, `utility_bills`, `vacation_medical_information`, `wallet_cards`, `wallet_passes` and `wallet_rewards`. Follows ROLE-M03 and ROLE-SCOPE-001; requested on #771 (comment 6402627160), not yet confirmed. |
| 0525 proposed, held | `0525_a_closed_vote_takes_no_more_ballots.sql` | `a_meal_ballot_is_cast_while_its_vote_is_open()` and `a_poll_vote_is_cast_while_its_poll_is_open()`, BEFORE INSERT OR UPDATE on `meal_vote_ballots` and `family_poll_votes`: a ballot is cast or changed only while its vote is open, read in the row's family FOR SHARE. Support's database half of 6137789822; requested on #771 (comment 6402862474), not yet confirmed. |
| 0526 proposed, held | `0526_what_the_library_streams_is_added_by_a_parent_or_adult.sql` | `a_library_feed_is_added_by_a_parent_or_adult()` and `a_library_items_audio_is_added_by_a_parent_or_adult()`, BEFORE INSERT OR UPDATE on `library_feeds` and `library_items`: only a parent or adult adds or changes a subscription's `feed_url` or family, or an item's `media_url`, `feed_id` or family; `created_by` names the writer. KIDS-O02; requested on #771 (comment 6420549131), not yet confirmed. |
| 0527 proposed, held | `0527_a_post_on_the_idea_board_is_the_callers_own.sql` | `a_feedback_comment_is_the_callers_own()` and `a_feedback_idea_starts_as_the_callers_own()`, BEFORE INSERT on `feedback_comments` and `feedback_ideas`: a signed-in caller posts no team reply, a new idea starts under review with no note, pin, counts or tracker link, `author_name` is the caller's own, and an author files no more than five ideas a minute or twenty a day on the database's clock. CALHUB-O1 and CALHUB-O5; requested on #771 (comment 6421813855), not yet confirmed. |
| 0528 proposed, held | `0528_a_budget_drift_signal_is_a_parents_or_adults.sql` | A RESTRICTIVE SELECT and `a_budget_drift_signal_is_written_by_a_parent_or_adult()` (BEFORE INSERT, UPDATE and DELETE) on `family_signals`: a budget-drift signal is read and written only by a parent or adult. OPSD-O05; requested on #771 (comment 6422105432), not yet confirmed. |
| 0529 proposed, held | `0529_the_households_day_is_written_by_a_parent_or_adult.sql` | `a_household_day_is_written_by_a_parent_or_adult()`, BEFORE INSERT, UPDATE and DELETE on `family_operating_index`, `reasoning_snapshots` and `workload_snapshots`: only a parent or adult writes the household's day. OPSD-O06 and COORD-O01; requested on #771 (comment 6422372306), not yet confirmed. |
| 0530 proposed, held | `0530_a_pending_recommendation_is_a_parents_or_adults_decision.sql` | `a_recommendation_is_decided_by_a_parent_or_adult()`, BEFORE INSERT, UPDATE and DELETE on `family_ai_recommendations`: only a parent or adult files, decides or removes a recommendation. CALHUB-O3; requested on #771 (comment 6422815707), not yet confirmed. |
| 0531 proposed, held | `0531_a_households_document_renewal_and_autopilot_insights_are_a_parents_or_adults.sql` | A RESTRICTIVE SELECT on `daily_insights`: a row of the `document`, `renewal` or `autopilot` kind is read by a parent or adult of its family, or by the member whose reading it is; every other kind is unchanged. OPSD-O08 with the reviewer's corrected policy (OPSD-O09); requested on #771 (comment 6560944423), not yet confirmed. |
| 0532 proposed, held | `0532_one_emergency_at_a_time_per_household.sql` | `one_emergency_at_a_time()`, BEFORE INSERT and UPDATE on `emergency_sessions`: a write that would open a second live session in a household is refused (23505), and a household's activations queue on one advisory lock. OPSD-O03; requested on #771 (comment 6561084910), not yet confirmed. |
| 0533 proposed, held | `0533_invites_are_read_by_their_managers.sql` | `invites_select` becomes `can_manage_family(family_id)` or the invitee's own email (the register's owner action): only a household's managers, and the person invited, read an invite and its token. COVER-O1 and DB-TBL-194's read matrix; requested on #771 (comment 6561178776), not yet confirmed. |
| 0534 proposed, held | `0534_telemetry_is_dated_by_the_server_and_written_by_its_signed_in_writer.sql` | `telemetry_row_is_stamped_by_the_server()` stamps `id` and `created_at` on `onboarding_events`, `activation_events` and `journey_events` for any role that does not bypass RLS; anon loses its writes to the first two; their insert policies name the signed-in writer (TEL-O1); `onboarding_events_per_account_limit()` caps an account at 200 rows a day (TEL-O8). TEL-O1, TEL-O10 and TEL-O8's limit as one file; requested on #771 (comment 6561275883), not yet confirmed. |
| 20261218162646 applied | `20261218162646_helper_passes.sql` | 2026-12-18, helper passes (babysitter, grandparent, tutor, house sitter). **Applied to production 2026-12-18** on the owner's yes as version `20261218162646` (`helper_passes`), the same version as this file (renamed from 20261218160000, which the guardian contacts migration also used); the security advisor shows nothing on these tables. Three new tables, nothing existing changed: `helper_passes` (read, created and edited by `can_manage_family`; no client delete, a parent revokes), `helper_pass_events` (server-written log; managers read) and `helper_pass_questions` (server-filed; managers read and answer). RLS on all three, anon revoked. Guard triggers for client callers raise 42501: the author and the server-only marks are pinned on insert; family, kind, start, author, token hash, `last_opened_at` and `ended_by_helper_at` are frozen; a revoke is one-way and stamped now() and the caller's; a revoked pass is frozen; the window stays within the kind's ceiling (24 hours, 14 days, 4 hours, 30 days, as `TEMPLATE_SPECS.maxMinutes`); covered members are active members of the same family; a question's answer alone is written, stamped with the caller. Ships with the `/h/<token>` server routes and the helper screens (`lib/helpers/`), which read and write these tables with the service role; apply this before those routes go live. Probe `helper-passes-check.sql`; static test `tests/a-helper-pass-is-a-parents-to-make.test.ts`. |

Held files remain in `supabase/reserved/`; normal migration replay and
`supabase db push` do not load them. Reserved gaps must be fulfilled by their
actual owners before promotion. No filler migrations or resequencing.
Failure controls do not prove held privacy policies or production RPCs exist.
Actual catalog, ACL, FK and migration-ledger acceptance remain rollout gates.
The production migration workflow checks `--require-runnable-rpcs` before an
explicit apply request; held dependencies stop SQL application. Metadata-only
verification remains available. This does not configure Vercel deployment gates.
Complete source-consumer integration and production acceptance remain open.
With the source capability disabled, legacy feed snapshots with timed/complex recurrence, exception identities or
EXDATE/RDATE refuse before event writes or deletions. Only singles, bare
cancelled masters and verified all-day exact DAILY/WEEKLY rules are admitted.
Existing stored lossy series are not repaired by that refusal; reviewed source
metadata and data reconciliation are still needed. The guarded archive
foundation described above is not enabled by this candidate.

#970 merged into main at `82f2db1fcd0dca59179d2b391a76acfd459e480b`.
Current #969 composition repairs newly reviewed bill regressions and selects
reviewed #971 messaging/calendar changes without editing its author branch.
Prior cfa receipts certify that historical source, not this new composition.
See `finalaudit.md` for evidence and production holds.

## Historical wallet mint finding — superseded live-policy inference

The 2026-10-08 resolved metadata observation above supersedes this section's
earlier live vulnerability and apply-only remedy inference. Restrictive manager
guards were observed despite the absent0254 ledger entry. The synthetic probes
below remain evidence for their tested policy shapes, not evidence of current
production exploitation, complete grant closure or permission to apply SQL.

A production metadata audit reported that `public.wallet_transactions` still
carries a **permissive INSERT policy** alongside the intended manager-only one:
the shape that lets any family member — a child account included — submit a
`completed` `credit` and create spendable wallet funds. The audit returned
policy hashes rather than expressions, so the exact live condition is still
unverified, and nothing in it showed exploitation or money movement.

`0254_wallet_write_policy_drift.sql` contains the repository's restrictive-guard
repair. Its version is absent from the retained ledger; its guard effects were
nevertheless observed in the live catalog. Reconcile the catalog and ledger
before proposing any application; an absent ledger entry alone does not prove
the repair is unapplied or make replay the whole remedy.

Why 0254 is sufficient even though its `drop policy` list is a list of *known
names* — a stray policy under some other name would survive those drops:
permissive policies OR together, but 0254 also creates **restrictive** guards
(`wallet_transactions_manager_insert_guard` and siblings), and a restrictive
policy ANDs with the union of the permissive ones. No permissive policy can
grant past it, whatever it is called or whoever it is granted to.

That is a claim about Postgres semantics on a money path, so it is now tested
rather than reasoned about. `docs/audit/wallet-write-rls-check.sql` injects the
drift against the replayed schema and asserts a child still cannot mint, in two
shapes:

| Injected permissive INSERT policy | Result |
|---|---|
| `to authenticated with check (is_family_member(family_id))` — the audited shape | child mint **rejected**, 42501, 0 rows |
| `to public with check (true)` — no role limit, no condition | child mint **rejected**, 42501, 0 rows |

The guards are `to authenticated`, which would not AND with a `to public` policy
for an *anonymous* request — so the probe also asserts the grant layer closes
that path: `anon` holds no INSERT privilege on `wallet_transactions`, so the
question never reaches RLS.

Verified not to be vacuous: dropping `wallet_transactions_manager_insert_guard`
and re-running makes the probe fail with a child having **minted** the row
(`blocked=f, rows=1`). The probe runs in CI's Database job, which globs
`docs/audit/*-check.sql`.

**Still human-owned, and deliberately not done here:** applying 0254 to
production. Agents must not apply migrations to prod. Two things also remain
unverified from here — the exact live policy expression (the audit gave hashes),
and whether card issuing is reachable. Both need someone with production access.

The one-time, hash-pinned `0240-0254` atomic release is defined in
[PRODUCTION_FORWARD_RELEASE.md](PRODUCTION_FORWARD_RELEASE.md) and
[supabase-forward-release.yml](../.github/workflows/supabase-forward-release.yml).
**Preview run `33987762363` passed for `0240-0254`, but that release is HELD.**
Do not apply the previewed bundle: requester-privacy and core-execution findings
and the required traceability/review evidence remain unresolved. `0255`
(`0255_ai_runtime_lockdown.sql`) implements runtime INSERT lockdown,
conversation/message ownership and client-request deduplication. It is not the
broader raw request/context/plan/run/tool/event privacy closure; that gap requires
a separate reviewed follow-up and is not implemented by this migration.
`0256` (`0256_idempotency_keys.sql`) adds `idempotency_key` plus family-scoped
partial unique indexes to the six tables Bubaly writes, and `fingerprint` /
`source` / `receipt_document_id` to `transactions`; `0257`
(`0257_family_ai_settings.sql`) adds the per-family AI settings row, seeds it
from `handle_new_family()` and backfills existing families. Both are additive
and both default to today's behaviour — `0257`'s `behavior` default is
`execute` precisely so applying it changes no household's experience.

**⚠️ `0256` is now coupled to app code on a path every family uses.** It always
was on the assistant's side: `lib/services/calendar`, `.../reminders` and
`.../tasks` name `idempotency_key` in their inserts, so on unmigrated schema
PostgREST rejects the payload on the column name and Bubaly cannot add an event,
a reminder or a to-do. §7's calendar tranche routes the **module's own** Add
Event, Find a time and Edit through that same service
(`app/(app)/dashboard/calendar/actions.ts`), which is the point — one write path,
one duplicate guard — but it also means the blast radius of not applying `0256`
grows from "the AI's calendar tool" to "the family's Save button". Apply `0256`
before the deploy that ships that tranche. As with `0265` and `0268`, the column
is written unconditionally and deliberately so: a one-off tolerance for it would
be a code path that is dead the moment the migration lands.

The same now applies to the **chores board's Add**. `createChore` keys the chore
and its assignment as one unit, so a create carrying a submission id names
`idempotency_key` on the assignment insert. `assignChore` writes the column only
when a key was actually supplied — which is not a schema tolerance but the
difference between "no key" and "a null key": the assistant's standalone assign
tool passes none and stays unaffected. Note what `0256` buys on this path
specifically: the PROBE half (a retried Add finds the first assignment) works on
either schema, but the RACE half — two simultaneous taps, where the partial
unique index is what refuses the second assignment and triggers the rollback that
prevents an orphan chore — needs the index. Until `0256` is applied, two truly
simultaneous Adds can still leave a chore nobody is assigned to.

`0255` through `0268` are all outside the unchanged pinned bundle. Code
presence and prior test reports do not establish completed review or production
application.

The ten that landed after `0259`, for the record and in the order they must be
applied. **Read the deploy-coupling column before shipping code:** two of them add
columns the application writes unconditionally, so deploying that code first breaks
the feature until the migration lands.

| # | What it changes | Shape | Deploy coupling |
|---|---|---|---|
| `0260_trust_ledger_lockdown` | Drops the member INSERT policy on the trust audit ledger, narrows its read to `can_manage_family`, and gives `emergency_sessions` an `expires_at` (backfilled to `activated_at + 4h` for sessions still open) | Policies + one added column, both idempotent | Safe before apply — nothing writes the new column until it exists |
| `0261_home_briefs_kind_uniqueness` | Widens the saved-brief unique key to include `kind` | Index | Safe before apply |
| `0262_home_briefs_quarantine` | RESTRICTIVE deny-all on `home_briefs`: a saved snapshot mixes sources whose access cannot be revalidated when it is read back later. The store helpers refuse to save, load or claim, so no code path depends on it | One policy | Safe before apply — the store helpers already refuse |
| `0263_dead_letter_reconcile` | `create or replace` on `claim_ai_runs` so a dead-lettered run also settles its steps, its legacy status column and its request ledger. Every write bounded to rows the same statement just dead-lettered | One function | Safe before apply |
| `0264_ai_surface_role_privacy` | The role boundary the AI layer already enforced, in the database: `ai_plans`, `ai_plan_steps`, `ai_run_events` to the requester or a manager; `family_automation_rules` writes to managers; `family_facts` per role; `home_briefs` writes to the service role. Deliberately does NOT narrow the finance and document tables — named in its own header | Policies dropped and recreated by name | Safe before apply — the app layer is already stricter |
| `0265_family_facts_provenance` | `source`, `confidence` and `expires_at` on `family_facts`, with a backfill classifying existing rows by the `Learned by Bubaly` note prefix they carry today. Additive; changes no existing row's meaning | Three added columns, two check constraints, two indexes | **⚠️ Coupled with app code.** `rememberConfirmed` writes `source`, `confidence` and `expires_at` on `family_facts` unconditionally (`lib/services/memory/index.ts`), so on unmigrated schema PostgREST rejects the payload on the column name and **every memory write fails** — a person's own "remember that…" included. Apply before the deploy that ships it |
| `0266_document_vault_boundary` | Makes the Secure Vault real. `documents` SELECT/INSERT/UPDATE/DELETE and the three `documents` storage-bucket policies now consult `is_sensitive_document(is_secure, category)` and `can_manage_family`. **Closes a live leak**: before this, any member — including a child with a PIN login — could read every vault row (with its `storage_path`), fetch the bytes, move a file out of the vault, or delete it | Four table policies + three storage policies recreated, one new function, one index | Safe before apply, but the leak stays open until it lands. The client refuses the writes it can see; the database does not |
| `0267_money_write_boundary` | `financial_accounts`, `transactions`, `budgets`, `bills`, `savings_goals`: INSERT/UPDATE/DELETE move to `can_manage_family`; SELECT deliberately unchanged. **Also drops 0006's `"Members can manage <table>"` `FOR ALL` policy**, which 0109 left in place beside the four named ones — permissive policies are OR'd, so that one had been the effective rule all along and 0109's "repair" was decoration | Five policies dropped, twenty recreated, per table via the 0109 loop shape | Safe before apply, same caveat — a teen can still delete the household bank account until it lands |
| `0268_suggestion_expiry` | `expires_at` on `family_playbook_suggestions`, so a suggestion offered with a deadline keeps it through acceptance instead of becoming a permanent fact. Additive and nullable | One added column | **⚠️ Coupled with app code.** `rememberUnconfirmed` writes `expires_at` on `family_playbook_suggestions` unconditionally and `confirmFact` reads it back, so on unmigrated schema **every AI-sourced memory write fails** and nothing reaches the review inbox. Apply before the deploy that ships it |
| `0269_realtime_liveness_tranche` | Adds ten tables to `supabase_realtime` — `calendar_events`, `chore_assignments`, `family_conversations`, `family_messages`, `grocery_items`, `grocery_lists`, `marketplace_bids`, `notifications`, `todo_items`, `todo_lists` — and sets `replica identity full` on the five of them the client hard-deletes from (`calendar_events`, `chore_assignments`, `grocery_items`, `notifications`, `todo_items`). Without FULL, a DELETE's old tuple carries only the primary key, so the `family_id=eq.` filter every subscription uses can never match and deletes are dropped server-side — live INSERT/UPDATE and a silently stale list. **Grants no new read access**: the filter predicate is the SELECT policy predicate for nine of the ten, and for `notifications` the policy is *narrower* than the filter, which Realtime's per-subscriber RLS check enforces | Guarded `ALTER PUBLICATION ADD TABLE` (0250's array shape) + five `replica identity full`, both idempotent; nothing dropped | Safe in **either** order — the two halves are independently inert. `lib/realtime/published-tables.ts` gates the client, so shipping the code first just leaves today's behaviour (no channel opened) until the migration lands; applying the migration first publishes tables the old client already subscribed to. Neither half breaks the other |

`0265` and `0268` are the two that must land BEFORE their code. Both add a column the
memory service names in an insert payload, and PostgREST rejects an insert naming a
column the schema cache does not have — the value being null does not help, because it
is the name that fails. The failure is loud rather than silent (the write errors, it
does not quietly drop the field), which is the right direction, but it means the memory
feature is down for the window between deploy and apply. Neither is written
conditionally, and deliberately so: the same is already true of every other coupled
migration in this document, and a one-off tolerance for one column would be a code path
that is dead the moment the migration lands.

`0266` and `0267` are the first two migrations in this range that **take capability away from a role**. Both are proved behaviourally against a real Postgres as an `authenticated` session — `docs/audit/document-vault-boundary-check.sql` and `docs/audit/money-write-boundary-check.sql` — and both proofs fail without their migration. The money proof also asserts the *whole* policy set rather than only the policies it wrote, which is the check that caught the `FOR ALL` survivor; without it `0267` would have applied cleanly and changed nothing.

Each applies clean through the full local replay. `0262`, `0266` and `0267` are
the ones that take something away: saved-brief reads, the children's access to
sensitive documents, and the children's ability to write household money. All
three are deliberate, and the last two close gaps a family would not have
expected to exist. The rest are additive or tighten a policy that was wider
than the application layer already assumed. A separately
reviewed hash-pinned release, a new successful preview, the required matrix and
review evidence, and explicit parent authorization are required before any
production apply. No future release range is authorized by this inventory.

`0253` closes AI worker grant drift and `0254` closes wallet RLS drift in the
reviewed code. Their presence on main and passing code/CI checks do not establish
that those production controls have been applied or resolve the new findings.

Parent owns commits, pushes, production deployments, credentials, and goal
controls. Credential availability is a capability fact, not authorization for
an agent to change production. This document records status and dependencies;
the linked forward release runbook and workflow define the release procedure.

**Blueprint scope:** the current goal is the full 113-section `goal-objective.md`
(handoff SHA-256 `9d279dd1d614ffd6376492b6f8d3b3d44fa4e5dfe6516ea51e2100c91e2441c3`).
The full requirement-to-code/test traceability matrix required by sections 19,
30, and 113 was not completed. Matrix generation did not complete; the gate
before further feature implementation remains unresolved.
This file is a bounded release-status correction and historical feature
inventory, not that matrix or a claim that the expanded blueprint is complete.
Under sections 9, 96, 111, and 113, requirement PASS claims need the applicable
implementation, migration/RLS, automated-test, and executed staging/customer
journey evidence. This documentation change and the passed release preview do
not establish those results or production application.

## Production procedure and evidence

- **Release held:** do not apply the previewed `0240-0254` bundle. Before any
  apply, parent must have a corrected hash-pinned release reflected in the
  runbook and workflow, a new successful preview, review evidence addressing
  requester privacy and core execution, and the completed traceability matrix.
  Explicit parent authorization is still required. `0255` and its combined
  regression guards are code under PR reconciliation, not evidence of complete
  requester privacy or production application. Parent owns validation of the
  reconciled changes; the pinned bundle does not include `0255`. Preserve the
  corrected release's atomicity; this inventory is not an execution sequence.
- The original `supabase-production-migrations.yml` workflow deliberately
  blocks historical replay against the incomplete ledger. Its block must not
  be bypassed or treated as a missing-credentials failure.
- **Re-pinning the forward release is now a manifest change, not a code
  change.** `scripts/apply-production-forward-release.mjs` used to state the
  pinned range in three hardcoded literals as well as in
  `supabase/production-forward-release.json`; the manifest is now the only
  statement of it. Checksum verification, the project-ref check and the
  filename constraint are unchanged, and the range must additionally be
  contiguous and duplicate-free.
  This removes the code edit from a re-pin. It does **not** remove anything
  else the corrected release needs: `boundary` is a snapshot of production's
  live catalogue and `newTables` must be verified absent from production, so a
  corrected manifest still requires a credentialed read, a new successful
  preview, and the explicit parent authorization required above. An agent
  cannot produce or approve one.
- Do not use a blind `supabase db push`, `--include-all`, production resets,
  blanket migration repair/stamping, historical SQL bundle pastes, or replay
  of historic migrations or seeds to reconcile the ledger. Guards such as
  `IF NOT EXISTS` and local idempotency tests do not make replay safe against
  existing production schema, policies, or data.
- Code review, tests, PG16 harness results, and the successful preview are
  code/CI evidence. Production application requires a successful authorized
  apply run and the production verification evidence required by the runbook.
  Record the applied revision/hashes and run evidence before changing the
  status above; do not infer application from a merge, preview, or page refresh.
- Runtime dependencies such as `CRON_SECRET` still matter, but their names in
  this inventory do not establish that they are currently missing. Parent
  owns credential configuration; checks and reports must not expose values.

## Security controls requiring production evidence

Historical identifiers below explain the risks and their original fixes. They
are not instructions to replay those files or proof of current production
exposure. Consult the linked PLA/LB entries in `docs/PRODUCT_LAUNCH_AUDIT.md` for
recorded behavioral evidence, keeping its environment distinct from production.
Write/delete regression scenarios belong in isolated tests; production checks
must follow the approved forward release procedure.

| Reference | Risk addressed | Required control / useful security note |
|-----------|----------------|-----------------------------------------|
| `0217`, forward `0254` | **Wallet money-minting** (LB-010/PLA-0580): child/member writes could mint completed credits. | Manager-gated ledger writes; `0254` closes wallet RLS drift. Confirm production policies through the forward release verification. |
| `0224` | **Wallet audit trail tampering** (PLA-0622). | Members may SELECT/INSERT audit entries; client UPDATE/DELETE is denied. Service-role retention remains available. |
| `0219` | **Cross-tenant PII exposure** on `support_tickets` and `admin_users` (LB-011/PLA-0600). | Client roles default-deny; service-role access stays behind the super-admin application gate. |
| `0221` | **Marketplace bid-as-any-family IDOR** (LB-012/PLA-0610). | `authenticated` cannot execute `marketplace_place_bid_unchecked`; the checked wrapper remains the client entry point. Coupled marketplace authorization code is required. |
| `0222`, `0223` | **Forged chore decisions** (PLA-0612/0613). | Decision guards restrict approval/rejection to managers or trusted service paths; `submitProofAction` service-role routing is coupled code. |
| `0216` | **Family-media write isolation** (LB-009). | Family-folder write RLS is required. Reads remain public pending the signed-URL decision and stored-URL migration. |
| `0249` | **Family deletion failure** caused by `family_model_dirty_family_id_fkey`. | `mark_model_dirty()` skips vanished families during cascades. Confirm function state through approved verification; do not delete production families as a smoke test. |
| `0218`, `0220` | **Economy token / investing ledger minting** (PLA-0590/0600). | Manager-only ledger writes; member requests remain distinct from manager approval. |
| Forward `0253` | **AI worker grant drift**. | Include the grant closure and its verification in the atomic release. Preview success alone does not establish production protection. |

## Historical feature inventory (reference only)

Preserved entries describe feature dependencies and recorded development/test
results, not a reliable production pending-migration ledger. Throughout this
inventory, "PG16-verified", "idempotent", seed counts, and test counts refer to
the recorded test context unless separate production apply evidence is cited.
"Safe before apply" describes an application's fallback, not a security
clearance. Historical apply, seed, backfill, and environment notes are not
current production instructions; the procedure and pending status above govern.
Do not replay referenced seeds or infer empty production tables from this list.

| # | File | Adds | Feature it unblocks |
|---|------|------|---------------------|
| 0118 | `0118_rls_drift_repair.sql` | Historical RLS repair: re-enables RLS and restores family-scoped SELECT/INSERT/UPDATE/DELETE policies | Explains silently-empty pages caused by RLS drift. Do not replay this broad historical repair over existing production policies; use the approved forward release. |
| 0119 | `0119_family_credentials.sql` | `family_credentials` (Wi-Fi & passwords vault) | Family Vault `/dashboard/passwords` |
| 0120 | `0120_marketplace.sql` | `marketplace_listings`, `marketplace_offers` | Marketplace `/dashboard/marketplace` |
| 0121 | `0121_voice_commands.sql` | `voice_commands` history log | Voice Control `/dashboard/voice` recent-commands |
| 0122 | `0122_routine_templates.sql` | `routine_templates`, `routine_template_items` | Recurring-routine templates (calendar right rail) |
| 0123 | `0123_family_facts.sql` | `family_facts` durable-knowledge store | Family Knowledge Base `/dashboard/knowledge` (+ knowledge-graph fact nodes) |
| 0124 | `0124_journey_events.sql` | `journey_events` append-only telemetry | Experience Scorecard `/dashboard/journeys` |
| 0125 | `0125_family_operating_index.sql` | `family_operating_index` daily snapshots (composite + dimensions + suggestions) | Family Operating Index `/dashboard/family-operating-index` (the page renders live even before apply; the table only backs the day-over-day **trend**) |
| 0126 | `0126_family_playbook.sql` | `family_playbook_suggestions` | Family Playbook `/dashboard/playbook` |
| 0127 | `0127_agent_activity.sql` | `agent_activity` | Family Assistant / agents `/dashboard/agents` + Calm inbox |
| 0128 | `0128_family_connections.sql` | `family_connections` | Connections hub `/dashboard/connections` |
| 0129 | `0129_family_graph.sql` | `graph_entities`, `graph_edges` | Knowledge/Reasoning Graph `/dashboard/graph` + twin projector + graph-aware Chief of Staff |
| 0130 | `0130_family_decisions.sql` | `family_decisions`, `decision_options` | Decision Engine `/dashboard/decisions` |
| 0131 | `0131_prep_plans.sql` | `prep_plans`, `prep_plan_steps` | Prep Plans `/dashboard/prep-plans` + Life Readiness horizon rollup |
| 0132 | `0132_network_consent.sql` | `network_consent` | Intelligence Network consent `/dashboard/intelligence` |
| 0133 | `0133_onboarding_events.sql` | `onboarding_events` | Onboarding funnel `/dashboard/onboarding-funnel` (super-admin) |
| 0134 | `0134_model_dirty.sql` | `family_model_dirty` + `mark_model_dirty()` triggers | Event-driven twin/prep refresh (the `model-refresh` cron; also needs `CRON_SECRET`) |
| 0135 | `0135_network_aggregates.sql` | `network_contributions`, `network_aggregates` | Intelligence Network insights `/dashboard/intelligence` (the `network-aggregate` cron; also needs `CRON_SECRET`) |
| 01371 | `01371_child_login_throttle.sql` | `child_login_throttle` (per-username brute-force lockout) | Hardens **Kid Logins** (`/kid-login`) — child PIN sign-in is rate-limited/locked after repeated failures. If the table is absent, sign-in still works without this durable throttle; that fallback is not a security clearance. Production control status requires production evidence. |
| 01381 | `01381_onboarding_imports.sql` | `onboarding_imports` | Records the **value-first onboarding** first-brief moment (T1): the imported calendar's event/conflict/action/time-saved counts + brief summary. Seeds the TTFV metric (T10). Safe before apply: onboarding still works and imported events still land in `calendar_events`; only the durable import record is skipped (best-effort insert) until the table exists. |
| 01380 | `01380_demo_sessions.sql` | `demo_sessions` (shared "Bubaly Demo" account session + 5-min clock) | Powers the **one-click live demo** (pricing → "Demo Account"): tracks each running demo + its `expires_at` so the top-left countdown and auto-reset work. Self-scoped RLS (a visitor reads only their own session row; all writes go through the service role). **Historical numbering conflict:** this inventory lists `0138` for both demo sessions and onboarding imports; it is not a production execution ledger. Do not work around ledger discrepancies with manual historical SQL, renumbering, or stamping. Related feature dependency: `0161`. If the table is missing, `app-frame` treats the session as "not a demo". Recorded PG16 evidence: idempotent ×2; not production apply evidence. |
| 0139 | `0139_meal_ideas.sql` | `meal_ideas` (curated dinner catalog, reference data) | Powers the **3 dinner ideas** in the first-run briefing (T2). Reference data, readable by any signed-in user; populated by `seed_meal_ideas.sql` (500 rows). Safe before apply: the briefing simply shows no dinner ideas until the table exists + is seeded (best-effort read). |
| 0140 | `0140_home_briefs.sql` | `home_briefs` (daily home outcome snapshot) | Powers the **outcome-first home** (T3): when the home would otherwise be empty, it shows readiness + next-best steps + dinner ideas, and persists a daily snapshot (home-side TTFV signal). Family-scoped; seeded by `seed_home_briefs.sql` (500 days). Safe before apply: the outcome still renders live; only the durable snapshot upsert is skipped (best-effort) until the table exists. |
| 0141 | `0141_daily_insights.sql` | `daily_insights` (the one insight of the day) | Powers the **insight of the day** (T4): the home surfaces one ranked proactive insight above the fold; dismissing sticks and the next-best surfaces. Family-scoped; seeded by `seed_daily_insights.sql` (500 rows). Safe before apply: the home simply shows no insight hero (wrapped in try/catch) until the table exists. |
| 01420 | `01420_family_signals.sql` | `family_signals` (hard-signal family intelligence) | Powers **Family Intelligence / R10** (`/dashboard/family-signals`): the harder-to-copy behavioral signals (ignored reminders, stress windows, chore friction, routines that don't stick), transparent + editable (acknowledge/dismiss). Recomputed on demand + by the `model-refresh` cron. Family-scoped; seeded by `seed_family_signals.sql` (500 rows). Safe before apply: detection no-ops until the table exists (Refresh returns an error only inside the page). |
**Why four of the versions above have five digits.** `01371`, `01380`, `01381` and `01420` are not typos. Four migrations shared a version prefix with an earlier file, and `supabase db push` treats one version as one migration and applies it once — so a trailing digit was appended to make each unique. This table went on naming the ORIGINAL four-digit filenames long after that rename, so all four pointed at files that do not exist. Applying the directory would have worked and hidden it; applying by the filename this table gave you would have failed on every one. `tests/a-document-does-not-name-a-migration-that-is-not-there.test.ts` is the guard that keeps this table and `finalaudit.md` honest about it.

| 0147 | `0147_twin_simulations.sql` | `twin_simulations` (saved Digital Twin projections) | Powers **R8** — the full activity projection on `/dashboard/family-digital-twin` ("if Emma joins travel soccer…" across schedule/travel/cost/family-time/homework/meals/vacation). Projection is a pure no-write what-if; this stores SAVED scenarios. Family-scoped; seeded by `seed_twin_simulations.sql` (500 rows). Safe before apply: projecting still works; only Save/list is disabled until the table exists. |
| 0148 | `0148_moment_activations.sql` | `moment_activations` (Moments organizing-layer log) | Powers **R12** — the "Right now" life-moment band atop `/dashboard/moments` (Morning/School/Dinner/Weekend/Vacation/Birthday…), logging which moments surfaced + engage/dismiss. Family-scoped; seeded by `seed_moment_activations.sql` (500 rows). Safe before apply: the band is best-effort (wrapped in try/catch), so it just doesn't render until the table exists. |
| 0149 | `0149_reasoning_snapshots.sql` | `reasoning_snapshots` (unified Family Reasoning Engine log) | Powers **R7** — the one reasoning engine on `/dashboard/reasoning` (Family Reasoning) that answers the six questions every surface consumes (what matters most · forgotten · decide next · auto-complete · who needs help · what next) by composing the FOI orchestrator, graph insights (R2) and hard signals (R10). Stores one snapshot per day so the answers trend. Family-scoped; seeded by `seed_reasoning_snapshots.sql` (500 rows). Safe before apply: the page reasons live; only the daily snapshot upsert is skipped (best-effort try/catch) until the table exists. |
| 0150 | `0150_marketplace_matches.sql` | `marketplace_matches` (marketplace supply↔demand matches) | Powers the **Marketplace match intelligence** strip on `/dashboard/marketplace/browse`: connects open `wanted` requests to the supply already on the board (`sell`/`free`/`rent`/`borrow`), scored + reasoned, with Got-it / Dismiss (dismissals preserved). Family-scoped; seeded by `seed_marketplace_matches.sql` (500 rows, needs the marketplace itself seeded first). Safe before apply: the strip is best-effort (try/catch), so it just doesn't render until the table exists. |
| 0151 | `0151_marketplace_v2.sql` | `marketplace_stores`, `marketplace_follows`, `marketplace_saves`, `marketplace_collections`(+`_items`), `marketplace_orders`, `marketplace_reviews`; widens listing kinds with `swap`/`donate` | Powers **Marketplace V2** — the AI-first marketplace home at `/dashboard/marketplace` (hero, action grid, AI Picks, activity feed, Top Creators, Trust Score, Popular Collections, Safety) plus the Saved / Orders / Reviews / Collections / Creators / My Store pages. Family-scoped; seeded by `seed_marketplace_v2.sql` (~1,200 rows; needs `seed_marketplace.sql` first). Safe before apply: every V2 read is best-effort, so the home renders with empty rails and the module still works on the 0120 tables. |
| 0154 | `0154_marketplace_ownership.sql` | `marketplace_member_id()`; **per-member** RLS on listings/stores/saves/follows/offers/reviews/orders; `marketplace_accept_offer` / `marketplace_decline_offer` / `marketplace_set_listing_status` RPCs; offer→pending trigger; partial unique index `uq_marketplace_offers_open` | **Security hardening (audit SEC-1/SEC-2/REL-1/RACE-1).** Ties marketplace writes to the acting member (was family-scoped only), moves the offer hand-off + listing status changes into ownership-checked, atomic `SECURITY DEFINER` RPCs, and makes "I'm interested" idempotent. **⚠️ Coupled with app code** — the marketplace module now calls these RPCs and relies on the tightened policies; apply this together with the deploy that ships it, else owner accept/withdraw/complete will error. Idempotent; dedupes any pre-existing duplicate open offers before creating the unique index. PG16-verified: all 152 migrations apply, RLS/RPC/trigger/index behaviors confirmed, `seed_marketplace.sql` still seeds 500 with no dup open offers. |
| 0155 | `0155_wallet_auth_holds.sql` | `wallet_reserve_card_auth()` — atomic per-child sufficient-funds check + `processing` hold keyed by the Stripe authorization id | **Security (audit PAY-1).** Stops concurrent card authorizations from each approving against the same SPEND balance (overspend). **⚠️ Coupled with app code** — `lib/stripe/webhook.ts` calls this RPC on `issuing_authorization.request` and releases the hold on capture/reversal; apply with the deploy that ships it, else authorizations won't reserve. Idempotent; service-role only. PG16-verified: all 172 migrations apply, 2nd concurrent auth declined, capture reconciles the hold with no double-count. |

| 0156 | `0156_rate_limits.sql` | `rate_limits` table + `rate_limit_hit()` / `rate_limit_prune()` RPCs | **Security (audit AI-2).** Durable, cross-instance fixed-window rate limiting for public model-backed endpoints (`/api/ai/gift`), replacing the per-instance in-memory limiter that a serverless fleet could multiply. Safe before apply: `rateLimitDb` **fails open** (allows) until the RPC exists, and the in-memory limiter still caps each instance. Service-role only; idempotent. PG16-verified (4th hit in a 3/window bucket declined with retry_after). |
| 0157 | `0157_family_signals_budget_drift.sql` | Widens `family_signals.kind` CHECK with `budget_drift` | Adds the 5th **hard signal** (R10): a budget category over its cap this period (stronger when the prior period was over too), surfaced on `/dashboard/family-signals`. Additive/idempotent — just re-creates the CHECK. Safe before apply: detection skips writing `budget_drift` rows until the constraint allows the value (the other four kinds are unaffected). PG16-verified. |
| 0158 | `0158_concierge_plan_actions.sql` | `concierge_plan_actions` (concierge deeper write-back audit) | Powers the **AI Concierge deeper write-back**: an accepted plan materializes into real records across surfaces (calendar event · reminder · prep task) via `/dashboard/concierge`, each logged here so the flow is idempotent (never double-applies) + auditable. Family-scoped; seeded by `seed_concierge_plan_actions.sql` (500 rows). Safe before apply: the write-back buttons no-op the audit until the table exists (the underlying calendar/reminder writes still work). |
| 0159 | `0159_onboarding_progress.sql` | `onboarding_progress` (one durable row per account: onboarding lifecycle + marketing signal) | Powers the **onboarding lifecycle + marketing layer**: makes the previously-invisible "needs setup" cohort (accounts auto-provisioned by `ensureActiveFamily` that skipped the wizard) queryable, drives the `/dashboard/setup` re-onboarding surface + reset flow, and feeds marketing segments first-class columns (value_engaged / source / status / goals / completeness) instead of a JSON blob in `crm_contacts.notes`. Self-scoped RLS (a user reads/writes only their own row; cross-account aggregation is service-role). Lifecycle rows are generated only by real Auth activity; the former synthetic Auth seed is retired. Safe before apply: every write is best-effort and degrades silently (`recordOnboardingProgress` swallows a missing table), so onboarding + the setup page still work — the marketing signal just isn't persisted until applied. PG16-verified (idempotent ×2; cascade, CHECK, unique, trigger, RLS all confirmed). |
| 0160 | `0160_visitor_consent.sql` | `mkt_consent_events` (append-only, versioned, revocable visitor consent ledger) | **Privacy — visitor intelligence.** Adds the consent layer the tracker lacked: `/api/mkt/track` now records first-party analytics **only with consent** (denied/GPC visitors acknowledged but not profiled), and `/api/mkt/consent` writes granular decisions (necessary/analytics/personalization/marketing_email/marketing_sms). Latest decision per category wins; GPC honored; `necessary` always on. Service-role only (RLS enabled, no policies), keyed by `anonymous_id` + optional `crm_contacts` link. **⚠️ Coupled with app code** — apply with the deploy, else `/api/mkt/track` and `/api/mkt/consent` error on the missing table. Idempotent. PG16-verified: all 177 migrations apply, latest-per-category resolves, bad categories rejected by CHECK. |
| 0161 | `0161_demo_session_email_gate.sql` | Makes `demo_sessions.expires_at` nullable + adds `email` | Completes the **email-gated live demo**: the app opens behind a blurred email-capture pop-up and the 5-minute countdown doesn't start until the visitor submits it (`expires_at = null` means "provisioned, clock not started"), capturing the address in `email`. **Requires `01380_demo_sessions.sql` first** (it alters that table). Additive/idempotent (`drop not null` is a no-op when already nullable; `add column if not exists`). Safe before apply: without it the email gate can't defer the clock, but the demo account itself still exists. PG16-verified (idempotent ×2, applied on top of 0138). |
| 0162 | `0162_demo_email_uses.sql` | `demo_email_uses` (one durable row per email that has used a demo) | Enforces **one 5-minute demo per email**: when an email starts a demo it's stamped here with that demo's expiry; once expired, re-entering the same email routes to the `/demo/upgrade` plan-choice page instead of starting a new clock (paid plan → signup → billing). Service-role only (RLS enabled, no policies). Additive/idempotent. Safe before apply: the gate check is wrapped so a missing table simply doesn't gate (every email can still demo) until applied. PG16-verified (idempotent ×2; RLS on, expiry check confirmed). |
| 0163 | `0163_messages_audio_read_fix.sql` | Widens `family_messages.kind` CHECK (+`'audio'`) + `mark_conversation_read(uuid)` RPC | **Fixes two live Messages bugs.** (1) Voice notes NEVER saved: the recorder inserts `kind='audio'` but the 0014 CHECK didn't allow it — every voice message failed. (2) Read receipts wiped each other: mark-as-read *replaced* `read_by` with just the reader; the RPC appends instead (SECURITY INVOKER — family RLS still governs). Safe before apply: the client falls back to a correct per-row merge for receipts, but **voice notes stay broken until applied**. Additive/idempotent. PG16-verified (idempotent ×2; audio accepted, bogus kind rejected, RPC appends without clobber and is idempotent). |

| 0184 | `0184_marketplace_auction_authorization.sql` | Authenticated bid identity checks, removal of direct bid inserts, and atomic `marketplace_buy_now()` RPC | **Security and consistency repair for 0183.** Requires the bid member to belong to the authenticated family, keeps bid writes on the guarded RPC, and performs the Buy-It-Now listing claim plus order creation in one locked transaction. Apply with `0183` and the auction code. Additive/idempotent. |
| 0185 | `0185_marketplace_auction_close_transaction.sql` | Service-role-only `marketplace_close_auction()` RPC | **Consistency repair for expired auctions.** Locks and settles the listing, winner order, and bid statuses in one transaction so an order failure rolls the settlement back for retry. Apply with `0183`, `0184`, and the auction cron. Additive/idempotent. |
| 0187 | `0187_harden_marketplace_negotiations.sql` | Negotiation family separation, amount/message bounds, and below-ask round trigger | **Security and integrity hardening for 0186.** Prevents same-family self-deals, keeps negotiation values within a bounded range, rejects oversized notes, and ensures offer/counter/accept rounds stay below the listing ask. Apply after `0186` and the negotiation deploy. Additive/idempotent. |
| 0190 | `0190_marketplace_handoffs.sql` | `marketplace_handoffs` (pickup coordination, one per order) + family-scoped RLS + `updated_at` trigger | **New feature — closes the transaction loop with a Pickup & Hand-off Coordinator.** After a deal is struck (accepted offer / won auction / claimed listing → `marketplace_orders`), nothing coordinated the actual exchange — eBay leans on shipping labels, Craigslist on "text me". This adds it on **`/marketplace/orders`**: one side proposes a time + a **SAFE public meetup spot** (police safe-exchange zone, grocery entrance, library…), the other **confirms** (which drops it on the **family calendar** and mints a short **hand-off code**), and the exchange is **completed in person by entering the code** — so "completed" means the item actually changed hands, and the order advances to completed atomically with it. Pure engine `lib/marketplace/handoff.ts` (safe spots · meet-time slots · code gen/normalize/match · turn gating, **11 tests**). Family-scoped RLS via `is_family_member`; both buyer and seller members drive it from their side. Seeded by `seed_marketplace_handoffs.sql` (160 orders + 160 hand-offs across all four statuses + 40 backing calendar events ≈ 520 rows, in `SEED_ALL.sql`). Safe before apply: the Orders page reads best-effort and simply shows no pickup panel until the table exists. Additive/idempotent. Requires 0151. **PG16-verified** (idempotent ×2; 4 RLS policies + trigger; seed idempotent ×2 = 160/160/160/40 with 40 per status). |
| 0191 | `0191_marketplace_price_history.sql` | `marketplace_price_history` + an `AFTER UPDATE OF price_cents` trigger that logs the change and notifies watchers on a drop | **New feature — price-drop watch (eBay's "price reduced on an item you're watching").** Today the Saved (♥) heart is static: a buyer who hearts an item never hears when the seller cuts the price; Craigslist has nothing. This adds an append-only price-change log and a trigger that fires on **any** path that edits a listing's price (quick-post, module edit, seed, admin) — writing the history row and, when the price **drops** on a still-available listing, inserting a notification for **every family watching it** (♥). The item page shows a **"Price dropped X%"** badge, a **"Lowest ever"** flag, and an expandable **price history**. Pure engine `lib/marketplace/price-history.ts` (drop % · lowest-ever · recent-drop badge · history lines, **8 tests**). Family-scoped RLS via `is_family_member`; the trigger is `SECURITY DEFINER` so watcher notifications land regardless of who edits. Seeded by `seed_marketplace_price_history.sql` (130 listings + ~390 history rows + 65 watcher saves ≈ 585 rows, in `SEED_ALL.sql`). Safe before apply: the item page reads best-effort and shows no badge/history until the table exists. Additive/idempotent. Requires 0120 + 0151. **PG16-verified** (idempotent ×2; trigger logs every change + notifies exactly on drops [raise logged, not notified]; seed idempotent ×2 = 130/389/65, ladders end at current price, all latest changes are drops). |
| 0192 | `0192_marketplace_returns.sql` | Additive `marketplace_orders` columns (`due_reminder_sent_at`, `overdue_notified_at`, `returned_at`) + a partial due-date index | **New feature — rent/borrow returns + overdue tracking (a family lending library).** The marketplace already supports `rent`/`borrow` listings and orders carry `ends_on` (the return due date), but nothing closed that loop: no "due back Friday" nudge, no overdue flag when the ladder never comes home. This adds return-state intelligence: the Orders page shows a **due-soon / due-today / overdue / returned** badge per rent/borrow order, and the **`return-reminders` cron** (daily 08:00) sends each family one due-soon nudge and one overdue alert (deduped by the new stamps). Pure engine `lib/marketplace/returns.ts` (`returnStatus` · `daysUntilDue` · `returnLabel` · cron `needsDueReminder`/`needsOverdueAlert`, **8 tests**). Purely additive — no new table; existing return flow (the `returned` order status) is unchanged. Seeded by `seed_marketplace_returns.sql` (250 rent/borrow listings + 250 orders across all five return states, 50 each ≈ 500 rows, in `SEED_ALL.sql`). **Also needs `CRON_SECRET`** (return-reminders). Safe before apply: the badge/cron simply don't run until the columns exist (the Orders page still renders). Additive/idempotent. Requires 0151. **PG16-verified** (idempotent ×2; seed idempotent ×2 = 250/250 with an even 50-per-bucket spread). |
| 0193 | `0193_marketplace_reports.sql` | `marketplace_reports` (report a listing) + reporter-family-scoped RLS + anti-spam unique index | **New feature — Trust & Safety (report a listing).** Safety is exactly where Craigslist fails; paired with the safe-meetup hand-off (0190) this makes "safer than Craigslist" real. A member flags a listing (prohibited / scam / miscategorized / offensive / spam / duplicate / other) with optional details, routed to the **super-admin moderation queue at `/admin/marketplace/reports`** (open-first) where it's **actioned** (optionally withdrawing the listing) or **dismissed** with a note. Reporter-family reads/inserts via RLS; resolutions are written only by the super-admin via the service role (no public UPDATE policy). A partial unique index blocks a member from stacking open reports on one listing. Pure engine `lib/marketplace/reports.ts` (reason/status vocab · `canReport` · `summarizeReports`, **7 tests**); report dialog on the item page (non-owners); moderation controls (start-review / action+withdraw / dismiss). Seeded by `seed_marketplace_reports.sql` (500 reports across all 7 reasons × 4 statuses, one per listing, in `SEED_ALL.sql`). Safe before apply: the Report button/queue read best-effort and stay dormant until the table exists. Additive/idempotent. Requires 0120. **PG16-verified** (idempotent ×2; 2 RLS policies + trigger + anti-spam index; seed idempotent ×2 = 500 with even 125-per-status spread). |

| 0194 | 0194_marketplace_photos_bucket.sql | Public marketplace-photos Storage bucket with a 10 MB image allowlist and authenticated owner-scoped writes. Additive and idempotent; apply with the marketplace photo upload UI. |
| 0195 | `0195_dashboard_layout_upsert_constraint.sql` | Non-partial `UNIQUE NULLS NOT DISTINCT (family_id, user_id, device_context)` index on `dashboard_layouts` | **Fixes a live bug: "there is no unique or exclusion constraint matching the ON CONFLICT specification"** on every pin / dashboard-customize save. The 0089 unique indexes are **partial** (`WHERE scope=… AND deleted_at IS NULL`), which supabase-js's bare column-list `onConflict` cannot target. This adds a non-partial unique index (targetable by the column list) that serves both write paths — user layouts (`user_id` set) and the family default (`user_id` NULL, deduped via `NULLS NOT DISTINCT`); the two never collide. **⚠️ Coupled with app code** — `saveFamilyDefaultLayoutAction` now upserts on `family_id,user_id,device_context`; apply with the deploy. Deletes are hard (no soft-delete writer), so the non-partial index is safe; a defensive dedupe runs first. Additive/idempotent. Requires 0089. **PG16-verified** (reproduced the exact error against the partial index; after the fix both user + family upserts succeed and coexist; idempotent ×2). |
| 0197 | `0197_feedback_ideas.sql` | `feedback_ideas`, `feedback_votes`, `feedback_comments` (+ vote/comment counter triggers) and the public `feedback-attachments` Storage bucket | **Feedback / Idea Board `/feedback`** (the Gift icon in the home top bar). A platform-wide product-feedback board: any signed-in member posts an idea, upvotes (one vote per user per idea), and comments; statuses move through the roadmap (under_review → planned → in_progress → shipped). RLS: authenticated read on all three tables; insert-your-own on ideas/votes/comments; delete-your-own vote; **no public UPDATE** on ideas (status changes are super-admin service-role only). `vote_count` / `comment_count` are denormalized and kept exact by `SECURITY DEFINER` triggers. Additive/idempotent. Requires `families`, `set_updated_at`. **PG16-verified** (clean apply, idempotent ×2, counter triggers increment/decrement correctly). Seed: `supabase/SEED_ALL.sql` (500 ideas + votes + comments, marker `[seed:feedback]`). |
| 0200 | `0200_display_settings.sql` | `settings jsonb` column on `display_layouts` | **Kitchen Display `/display`** world-class upgrade. Adds a per-family display-preferences blob (clock 12/24h, seconds, °F/°C, background theme, ambient wash, burn-in protection) persisted alongside the tile layout on the same one-row-per-family table. Written by the existing family-scoped upsert (onConflict `family_id` — the UNIQUE from 0026); validated/rendered by `lib/display/ambient.ts` (pure + tested). Additive/idempotent (`ADD COLUMN IF NOT EXISTS`, default `'{}'`). Requires 0026. **PG16-verified** (idempotent ×2; settings upsert round-trips). No seed needed (the display is a live view over existing family data; settings default cleanly). |

| 0201 | `0201_blog_engagement.sql` | `blog_posts` hero-image columns + `blog_post_likes` (anonymous ♥, one per post+visitor) + `blog_subscribers` (email opt-ins with unsubscribe token) | **Blog engagement layer.** Backs the article ♥ button (`/api/blog/like`), the working subscribe forms (`/api/blog/subscribe`), and one-click unsubscribe (`/api/blog/unsubscribe`). Both new tables are service-role only (RLS on, no client policies — the rate-limited API routes are the single path). Safe before apply: hearts/subscribes fail gracefully; the blog still renders. Additive/idempotent. **PG16-verified** (idempotent ×2). |
| 0202 | `0202_blog_articles.sql` | Full content for **20 blog articles** (9 stubs fleshed out in place + 11 new) with topic-matched free-license Unsplash hero photos | **The blog, fully written.** Every cover-story stub becomes a complete, fun article; coverage is now 3–4 per category across all 6 categories; exactly one featured post. Idempotent upsert by slug (`ON CONFLICT DO UPDATE`), so re-running refreshes content harmlessly. Requires 0201 (image columns). **PG16-verified** (idempotent ×2; 20 posts, all with hero images, one featured). |
| 0203 | `0203_service_descriptions.sql` | `service_descriptions` (super-admin overrides for the "All Services" tooltips, keyed by nav route) | **Editable service tooltips.** The All Services picker now shows a hover tooltip explaining each service; copy defaults live in code (`lib/services/descriptions.ts`) and a super admin can override any of them at **`/admin/services`**. World-readable (tooltips render for members), writes service-role only (RLS denies clients). Safe before apply: tooltips fall back to the code defaults and the editor’s saves surface an error until the table exists. Additive/idempotent. **PG16-verified** (idempotent ×2; upsert + 400-char check + RLS read policy). |
| 0206 | `0206_feedback_github_tracker.sql` | `feedback_ideas.kind` (idea/bug) + GitHub issue link columns; `admin_notifications` (super-admin platform feed) | **Feedback → GitHub tracker + super-admin alerts.** `/feedback` now accepts **bugs** as well as ideas; each submission notifies the super admin (feed + email) and is mirrored to a GitHub issue tracker with two label-driven lists (`bug` / `enhancement`). A cron bot (`/api/cron/feedback-github-sync`) backfills + reconciles issue state back onto each idea and relays a digest. `admin_notifications` is service-role only (the super-admin-gated console reads it). **Owner keys (optional — the GitHub half is dark until set):** `GITHUB_TOKEN` (a fine-grained PAT with Issues: read+write) and `GITHUB_FEEDBACK_REPO` (`owner/repo`). Without them, submissions still notify the super admin — only the GitHub mirroring is skipped. Also relies on `CRON_SECRET` (bot) and `RESEND_API_KEY` (email). Safe before apply: submissions still insert; the notify/sync degrade best-effort until the table + keys exist. Additive/idempotent. **PG16-verified** (idempotent ×2; kind check + service-role RLS). |
| 0207 | `0207_admin_notification_kinds.sql` | Widens `admin_notifications.kind` to admit `support_ticket` + `marketplace_report` | **Super Admin Notification Center.** The admin-console bell is now the whole super-admin front door: besides feedback/GitHub, it surfaces **new support tickets** (contact form) and **marketplace Trust & Safety reports**, each written to `admin_notifications` (service-role) and deep-linked. Just a CHECK widening — safe before apply (the new-kind inserts are best-effort and simply no-op until it lands). Additive/idempotent. **PG16-verified** (idempotent ×2; new kinds accepted, bad rejected). Requires 0206. |
| 0209 | `0209_admin_growth_kinds.sql` | Widens `admin_notifications.kind` to admit `family_signup` + `subscription` | **Founder growth alerts.** The admin bell now also fires on a **new family completing onboarding** (`finalizeOnboardingAction`) and a **new paid conversion** — trial/free → paid+active, detected in the Stripe webhook via the pure `isNewPaidConversion` (fires once on the transition, never on renewals). Both best-effort/service-role. Just a CHECK widening — safe before apply. Additive/idempotent. **PG16-verified** (idempotent ×2). Requires 0206/0207. |
| 0213 | `0213_admin_churn_kind.sql` | Widens `admin_notifications.kind` to admit `subscription_churn` | **Founder churn alerts (the other half of the growth ledger).** The admin bell + digest now also fire when a **paying family cancels or downgrades to free** — was paid+active → now canceled/unpaid/expired or on the free plan, detected in the Stripe webhook via the pure `isChurn` (fires once on the loss, never on a tier change that stays paid, never on transient `past_due`). Best-effort/service-role. Just a CHECK widening — safe before apply (churn inserts no-op until it lands). Additive/idempotent. **PG16-verified** (idempotent ×2; churn kind accepted, bogus rejected). Requires 0206/0207/0209. |
| 0214 | `0214_family_contact_center.sql` | `family_contact_channels` (one per family: `@bubaly.com` local-part + dedicated Twilio number + AI-concierge config) + `family_inbox_messages` (unified inbox) | **Family Operations Center (Family+).** Every Family+ family gets ONE central contact identity — a `@bubaly.com` address and a dedicated phone number — and inbound calls/texts/emails all route into `family_inbox_messages`, where the AI concierge triages them (summary + intent, urgent → SMS the human fallback, otherwise a courteous auto-reply). Family-scoped RLS reads; all writes are privileged (provisioning + webhooks use the service role; the controls at `/dashboard/contact-center` are parent-gated). **Owner keys (dark until set):** `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` (already used by Guardian) buy + wire numbers; without them a number request is saved as `pending`. Inbound **email** to `@bubaly.com` additionally needs an inbound-email provider pointed at `/api/contact-center/*` (owner DNS/infra) — the address is assignable now; email routing lights up when that's connected. AI triage uses the existing provider and degrades to a deterministic classifier without it. Additive/idempotent. **PG16-verified** (idempotent ×2; CI-unique email local-part, provider-ref dedup, channel/status checks, 2 RLS policies). |


### Opportunity modules (0240–0248) — Top-50 everyday problems → Bubaly

All additive + idempotent, family-scoped RLS via `is_family_member`, `updated_at`
triggers, realtime publication. Each has a matching `npm run db:seed:<module>`
script that loads 250 rows per table for the target family (idempotent, tagged
`[seed:<module>]`). These are isolated-development fixture descriptions, not
production apply or seed instructions; the production release remains HELD.

| # | File | Adds | Feature it unblocks |
|---|------|------|---------------------|
| 0240 | `0240_closet_outfits.sql` | `wardrobe_items`, `outfits`, `outfit_logs` | Closet & Outfits `/dashboard/closet` (`db:seed:closet`) |
| 0241 | `0241_family_watchlist.sql` | `watchlist_titles`, `watchlist_votes`, `watch_sessions` | Family Watchlist `/dashboard/watchlist` (`db:seed:watchlist`) |
| 0242 | `0242_home_inventory.sql` | `home_locations`, `inventory_items`, `inventory_moves` | Home Inventory `/dashboard/inventory` (`db:seed:inventory`) |
| 0243 | `0243_sleep_coach.sql` | `sleep_logs`, `bedtime_routines`, `sleep_checkins` | Sleep Coach `/dashboard/sleep` (`db:seed:sleep`) |
| 0244 | `0244_declutter.sql` | `declutter_zones`, `declutter_missions`, `declutter_sessions` | Declutter Missions `/dashboard/declutter` (`db:seed:declutter`) |
| 0245 | `0245_move_planner.sql` | `moves`, `move_tasks`, `move_boxes` | Move Planner `/dashboard/moving` (`db:seed:moving`) |
| 0246 | `0246_home_projects.sql` | `home_projects`, `project_materials`, `project_quotes` (links `home_contractors`) | Home Projects `/dashboard/projects` (`db:seed:projects`) |
| 0247 | `0247_career_hub.sql` | `career_profiles`, `job_applications`, `resume_versions` | Career Hub `/dashboard/career` (`db:seed:career`) |
| 0248 | `0248_language_practice.sql` | `language_goals`, `language_sessions`, `vocab_cards` | Language Practice `/dashboard/language` (`db:seed:language`) |
| — | (no migration) | Hydration presets + count logging use the existing `habits` / `habit_logs` | Habits `/dashboard/habits` (`db:seed:hydration`) |

> **Data API grants.** These tables rely on the project's default privileges
> (tables created by `postgres` are granted to `anon` / `authenticated` /
> `service_role`), like every migration since 0002. The production project was
> created under that legacy default, so nothing extra is needed there. A project
> created after 2026-05-30, or a local stack without `[api] auto_expose_new_tables
> = true` in `supabase/config.toml`, revokes those defaults and would need explicit
> `GRANT`s — see the comment in `config.toml`.

### AI runtime core (0250–0251, forward 0252–0255) — the Family OS concierge spine

Additive + idempotent, verified on a Postgres 18 (PGlite) harness: the full
ordered migration set applies clean, 0250/0251 re-apply as a no-op, `claim_ai_runs`
never hands the same run to two callers, and a teen session is blocked from step
injection, run-event forgery and self-approval. Guard: `tests/ai-runtime-schema.test.ts`.

| # | File | Adds | Feature it unblocks |
|---|------|------|---------------------|
| 0250 | `0250_ai_runtime_core.sql` | `ai_requests`, `ai_request_context`, `ai_plans`, `ai_plan_steps`, `ai_run_events`, `ai_tool_calls`; extends `family_automation_runs` into the run + continuation queue (`state`, `run_type`, `request_id`/`plan_id`, lease + attempt columns, `idempotency_key`); extends `ai_conversations`/`ai_messages` (`state`, `structured_content`, `model`, `usage`, `request_id`, `sender_member_id`); `claim_ai_runs(int, int)` RPC (service-role only); realtime on `ai_run_events`, `ai_plan_steps`, `family_automation_runs` | The concierge run pipeline: request → plan → steps → executed run with a live timeline (`/dashboard/concierge`, run detail, "Working on" / "Completed by Bubaly"), the §30 duplicate guard, and per-family AI usage accounting |
| 0251 | `0251_ai_trust_hardening.sql` | `approval_requests` run/step linkage + `consequences`, `evidence`, `edited_payload`, `payload_kind`, `reviewed_by`, `review_note`, 48h `expires_at` default (+ backfill of pending rows); widened `trust_audit_logs.decision` CHECK; manager-only UPDATE/DELETE RLS on `approval_requests`, `family_automation_runs` and `parent_approvals`, plus a requester-only self-cancel policy | Approval cards with real consequences and an Edit flow, expiring approvals, and the write-side lockdown that stops a signed-in child approving their own request or marking a run `executed` |
| 0252 | `0252_ai_insert_authority.sql` | Pins what a member's INSERT may claim on `family_automation_runs` (queued, unlinked, unleased), `approval_requests` (pending, undecided, unexecuted), `parent_approvals` (pending, undecided) and `ai_requests` (own, queued, unaccounted) | A client INSERT can no longer manufacture executor authority (a ready run, a decided approval, a completed request). Guard: `tests/ai-insert-authority.test.ts` |
| 0253 | `0253_ai_worker_execute_lockdown.sql` | Revokes `claim_ai_runs(int, int)` from `public`, `anon` and `authenticated`; grants it to `service_role` only, and verifies | Only the server worker (`/api/cron/ai-runs`) can claim the global run queue. Guard: `tests/production-security-boundaries.test.ts` |
| 0254 | `0254_wallet_write_policy_drift.sql` | Drops the legacy permissive wallet write policies and adds restrictive manager guards on the five wallet tables | Closes the wallet RLS drift (LB-010/PLA-0580) so a child cannot mint completed credits. Guard: `tests/production-security-boundaries.test.ts` |
| 0255 | `0255_ai_runtime_lockdown.sql` | Runtime INSERT lockdown preserving main's pending-decision, accounting, active-member, current-step, lease-expiry and idempotency guards; approvals require a non-null active caller member and no request/run/step/payload linkage; adds `ai_requests.client_request_id` + unique `(family_id, client_request_id)`; makes `ai_conversations`/`ai_messages` owner-only | **HELD.** This is runtime write-lockdown with conversation/message ownership, not the previously planned broader requester-privacy fix. The raw request/context/plan/run/tool/event privacy gap requires a separate reviewed follow-up and is not implemented here. No production apply is authorized; the pinned release bundle remains unchanged and held. |
| 0256 | `0256_idempotency_keys.sql` | `idempotency_key` + partial unique `(family_id, idempotency_key)` on `calendar_events`, `family_reminders`, `todo_items`, `chore_assignments`, `meal_plans`, `grocery_items`; `fingerprint`, `source`, `receipt_document_id` (+ partial unique fingerprint) on `transactions` | §30/§45 duplicate protection stops being a probe the app hopes to win: a retried tool call cannot create a second event, reminder or to-do, and a receipt scanned twice cannot become two charges. Guards: `tests/0256-idempotency.test.ts`, `tests/duplicate-protection.test.ts` |
| 0257 | `0257_family_ai_settings.sql` | `family_ai_settings` (one row per family: `enabled`, `behavior`, `category_behavior`, `risk_overrides`, `child_channels`, `memory_enabled`, quiet hours), member-read/manager-write RLS, seeded by `handle_new_family()` and backfilled | §11/§12: Settings → Bubaly AI. A family dials autonomy per category and can raise a tool's risk tier; money and documents keep `medium` as a floor in code. Defaults reproduce today's behaviour exactly. Guards: `tests/0257-ai-settings-seed.test.ts`, `tests/ai-settings.test.ts` |
| 0258 | `0258_home_briefs_kind.sql` | `home_briefs.kind` ('daily'/'evening'), `handled` jsonb, `delivered_at`, and a unique `(family_id, as_of_date, kind)` | §49: the morning brief and the evening recap can coexist, "Bubaly handled" carries the runs that really completed, and a retried delivery cron tells the family once. Guards: `tests/0258-home-briefs.test.ts`, `tests/briefing-store.test.ts` |
| 0259 | `0259_routine_schedules.sql` | `family_automation_rules` gains `schedule_kind` (cron/relative), `schedule_expr`, `anchor_key`, `offset_days`, `at_hour`, `next_run_at`, `said`, `source_request_id`, a due index and shape CHECKs; new `routine_runs` (unique on `(rule_id, due_at)`, member-read, no client write) | §19/§58: "every Sunday plan our meals" and "two days before every trip" become rows `/api/cron/family-routines` fires exactly once per occurrence. A routine files an `ai_request` — the trust gate and `family_ai_settings` still decide what happens. Guards: `tests/0259-routine-schedules.test.ts`, `tests/cron-family-routines.test.ts`, `tests/routines-schedule.test.ts` |

**Read the RLS change before applying.** 0251 replaces the permissive `FOR ALL
is_family_member` policies on `family_automation_runs` (0022) and
`parent_approvals` (0088) with select/insert for members and update/delete for
managers. Every app writer was checked first and each decision path is already
manager-gated in code (the migration header lists them file by file), so no live
UI path changes behaviour — but a custom script that PATCHes either table with a
member's token will start failing and must move to the service client.

Post-apply checks:

```sql
select to_regclass('public.ai_requests'), to_regclass('public.ai_plan_steps'),
       to_regclass('public.ai_run_events'), to_regclass('public.ai_tool_calls');
select has_function_privilege('service_role', 'public.claim_ai_runs(integer,integer)', 'EXECUTE');
select polname, cmd from pg_policies
 where tablename in ('approval_requests','family_automation_runs','parent_approvals');
select count(*) from public.approval_requests where status = 'pending' and expires_at is null; -- 0
```

This historical inventory is not a replay plan. Do not use a full push or an
incomplete production ledger to infer that older migrations should run again.
Idempotency does not establish replay safety; the HELD status and parent-owned
reviewed forward-release procedure above govern production changes.

## ⚠️ Note for whoever maintains the migration folder

Several version prefixes are **duplicated** by parallel work streams. They are
preserved as historical filenames because renaming one after production has
recorded it can create migration drift. The complete known set is enforced by
`npm run db:audit:migrations` and includes: `0010`, `0026`, `0042`, `0043`,
`0073`, `0080`, `0089`, `0090`, `0095`, `0098`, `0105`, `0108`, `0109`,
`0110`, `0137`, `0138`, and `0142`. Supabase orders colliding files by their
full filename in the SQL-editor bundle, but a future migration must not reuse a
taken prefix. Next free number: **0226**. `npm run db:push` runs this guard
before contacting Supabase and fails if a new or changed collision appears.

## Environment variables (set alongside the migrations)

- **`CRON_SECRET`** — required to activate the Vercel crons, including
  `model-refresh` (event-driven twin + prep-plan refresh), `network-aggregate`
  (daily Intelligence Network aggregation — nothing publishes until ≥100 families
  opt in), **`close-auctions`** (every 5 min — closes expired marketplace
  auctions: winner → order + notify, reserve-not-met → withdrawn + notify), and
  **`return-reminders`** (daily 08:00 — due-soon nudges + overdue alerts for
  borrowed/rented marketplace items), and **`admin-digest`** (daily 12:30 UTC —
  emails super admins a growth-first rollup of the last 24h of `admin_notifications`;
  reuses `RESEND_API_KEY`, sends only on days with activity, dark without the key).
  Without it those endpoints return 401, auctions never auto-close, borrowers get
  no return reminders, and the daily digest never sends.
- **`CHILD_LOGIN_SECRET`** — required for **Kid Logins** (username + PIN, no email).
  It's mixed into the child's derived auth password so a 4-digit PIN can't be
  brute-forced offline. Without it, `/kid-login` and "create child login" report
  "not configured yet" and no child accounts can be created or signed in. Use a
  long random value; changing it later invalidates existing child passwords (a
  parent PIN reset re-derives them).
- Optional keys that light up already-built, key-gated paths: **VAPID/FCM** (push),
  **Maps/ETA** (leave-by travel buffer), **Giphy/Tenor** (Messages GIF picker),
  **Stripe Issuing** (real-time Wallet card balances).
- **`CONTACT_CENTER_INBOUND_SECRET`** — shared secret for the **Family Operations
  Center** inbound-email webhook (`/api/contact-center/email`). Point an inbound-email
  provider (SendGrid Inbound Parse, Cloudflare Email Routing → webhook, Mailgun…) for
  `@bubaly.com` at that route with `?key=<secret>` (or the `x-inbound-secret` header).
  Fail-closed: with the secret set, mismatches are rejected; without it set, the route
  rejects in production (never an open relay). SMS/voice for the dedicated number reuse
  the existing `TWILIO_*` pair (see Guardian).
- **`GITHUB_TOKEN` + `GITHUB_FEEDBACK_REPO`** (`owner/repo`) — mirror `/feedback`
  submissions (bugs + ideas) to a GitHub issue tracker with two label-driven lists
  (`bug` / `enhancement`), reconciled by the `feedback-github-sync` cron. Fine-grained
  PAT with Issues: read+write. Dark until set — submissions still notify the super
  admin without it (feed + email).
- **`MICROSOFT_SYNC_CLIENT_ID` / `MICROSOFT_SYNC_CLIENT_SECRET`** (+ optional
  `MICROSOFT_SYNC_TENANT`, `MICROSOFT_SYNC_REDIRECT_URI`, `MICROSOFT_SYNC_SCOPES`) — flip on **live
  Microsoft / Outlook two-way sync** (R9). The whole adapter + generic engine is built and tested
  offline; without these keys `isConfigured()` is false and `/api/sync/run` returns 503 for Microsoft
  (Google sync is unaffected). Same pattern as the existing `GOOGLE_SYNC_*` pair.

## Test data (optional, after migrations)

**One-paste option:** `supabase/SEED_ALL.sql` runs all 46 paste-ready seeds in
dependency order — one paste fills every user-facing surface with ≥500 rows for
the resolved family. Idempotent (re-run safe); validated on PG16. Requires the
migrations above to be applied first.

Per-feature **500-row seeds** live in `supabase/seed_*.sql` — paste-ready,
idempotent, resolve the family by email. Coverage now spans every user-facing
surface (see the Seed-coverage tracker in `todo.md`): core content, all 9 North
Star pillars, Messages/Chores/Meals/Documents/Location/Finance/Memories/Autopilot/
Vault, the Knowledge Graph, Decisions, Prep Plans, and the Onboarding funnel
(`seed_onboarding_events.sql`). Older paths also expose `db:seed:wallet-ledger`,
`db:seed:voice`, and the in-app **Copy SQL** screens (Marketplace, Knowledge Base).
| 0164 | `0164_family_trial_and_close.sql` | `families.trial_ends_at` + `closed_at` (5-day trial clock + soft account closure) | **Monetization model change.** New families get 5 days of full **Family Basic** then the app locks (`TrialPaywallGate`) until they buy Family Basic or Family+ — no permanent free tier. **Existing families are grandfathered** (structural: column added with NO default → existing rows NULL → never locked; then a `now()+5d` default applies to new rows only). `closed_at` powers soft account closure (nothing deleted, reopenable). **⚠️ Coupled with app code** — `(app)/layout.tsx` gate + `resolveFamilyPlanLevel` read these; apply with the deploy. (Renumbered from 0161 to avoid the `0161_demo_session_email_gate` collision.) Additive/idempotent. PG16-verified: existing family NULL, new family = 5 days, `closed_at` present, idempotent ×2. |
| 0174 | `0174_workload_snapshots.sql` | `workload_snapshots` (household workload balancing + analytics) | Renumbered forward from skipped `0166`; production capability probes confirmed the table was absent while `0168`–`0172` were live. Idempotent and seeded by `seed_workload.sql` (500 rows). |
| 0175 | `0175_independence_milestones.sql` | `independence_milestones` (child independence progression ladder) | Renumbered forward from skipped `0167`; production capability probes confirmed the table was absent. Idempotent and seeded by `seed_independence.sql` (500 rows). |
| 0176 | `0176_marketplace_circles.sql` | Community Marketplace circles, memberships, listing shares, RLS, and lifecycle RPCs | Renumbered forward from skipped `0173`; production capability probes confirmed the tables were absent. Idempotent and seeded by `seed_marketplace_circles.sql` (exactly 500 rows). |
| 0177 | `0177_remove_synthetic_auth_users.sql` | Removes only retired `onb[0-9]+@seed-onb.bubaly.test` and `person[0-9]+@seed.bubaly.test` Auth fixtures | **Production Auth repair (LB-001 / PLA-B001).** Direct `auth.users` inserts in retired seeds violated GoTrue invariants and caused the Admin Users endpoint to return HTTP 500. A plain delete failed in prod on a **non-cascading FK** (`23503`, `game_results.created_by`); the migration now first clears every row referencing the synthetic users through any single-column FK to `auth.users(id)`, then deletes the users one-by-one (a single stubborn reference can't abort the run) — real accounts are untouched. Aborts above 1,000 matches; idempotent. **PG16-verified** (reproduced the exact `game_results` FK block, then removed the synthetic user + its blocking rows while preserving the real user; re-run is a clean no-op). Apply before re-running `npm run db:audit:auth`. |
| 0179 | `0179_harden_rate_limit_rpc_grants.sql` | Restricts durable limiter RPC execution and scopes authenticated buckets to `auth.uid()` | **Security hardening.** Removes anonymous/public execution from `rate_limit_hit`, makes `rate_limit_prune` service-role only, and preserves authenticated server calls only for user-scoped keys. Apply with the route-key changes; idempotent. |
| 0180 | `0180_resend_webhook_dedup.sql` | `resend_webhook_events` durable Svix event ledger | **Webhook replay protection.** Stores signed Resend event IDs, keeps the ledger service-role only, and lets failed/stale processing retry without double-applying completed events. Apply with the webhook code; idempotent. |
| 0181 | `0181_guardian_callback_replay.sql` | `guardian_callback_events` durable Twilio callback ledger | **Guardian replay protection.** Claims bounded SMS, WhatsApp, voice, screening, and voicemail callback IDs before AI, notifications, or telephony side effects. Service-role only; stale crashed claims can be reclaimed; idempotent. |
| 0182 | `0182_stripe_webhook_claims.sql` | `stripe_webhook_events.processing_started_at` and `claim_token` claim fields plus index | **Stripe concurrency protection.** Prevents concurrent deliveries from both processing an active event; ownership tokens prevent stale workers from overwriting reclaimed claims, while failed and stale abandoned claims remain retryable. Additive and idempotent. |
| 0186 | `0186_marketplace_negotiations.sql` | `marketplace_negotiations` + `marketplace_negotiation_rounds` + `marketplace_negotiation_offer()` / `marketplace_negotiation_respond()` RPCs | **New feature — the eBay "Best Offer" gap: real back-and-forth negotiation.** Today a buyer can send ONE offer amount and the seller can only accept/decline it; this adds a proper two-sided thread — buyer opens, either party **counters**, and the seller (or buyer) **accepts / declines / withdraws**, with a strict turn model. Both RPCs are `SECURITY DEFINER` and lock the listing `FOR UPDATE`, verifying the caller is the buyer (in their family) or the listing owner (in theirs) — so two families racing can't both win the same item. **Accept is atomic**: it claims the listing, writes a confirmed `marketplace_orders` row at the agreed price, and closes every competing thread + open offer (same pattern as `marketplace_accept_offer`). Pure engine `lib/marketplace/negotiation.ts` (turn/actions/suggestions/human lines, **14 tests**). Surfaced on the item page's realtime **NegotiationPanel** (offer/counter/accept/decline/withdraw + thread timeline) and the **`/marketplace/negotiations`** inbox (Your move / Waiting / Settled) + nav entry. RLS: a thread is readable by the buyer's family OR the seller's; all writes go through the RPCs. Seeded by `seed_marketplace_negotiations.sql` (100 sale listings + 100 threads across every status + ~320 rounds + 20 orders ≈ 540 rows, in `SEED_ALL.sql`). Safe before apply: the panel + inbox read best-effort and show nothing until the tables exist. Additive/idempotent. Requires 0120 + 0151 + 0154. **PG16-verified** (idempotent ×2; full offer→counter→counter→accept flow + own-listing/turn/competing-thread/claimed/withdraw/decline guards; seed idempotent ×2 = 100/100/320/20). |
| 0183 | `0183_marketplace_auctions.sql` | Auction columns on `marketplace_listings` (sale_format/starting_bid/reserve/buy_now/current_bid/anti_snipe…) + `marketplace_bids` + `marketplace_place_bid()` RPC | **New feature — the eBay-beating gap: real proxy-bid auctions.** Turns the marketplace into a live auction house: eBay-style **max (proxy) bidding** — a bidder submits their ceiling and the system reveals only enough to lead, with tiered minimum increments, a hidden **reserve**, optional **Buy-It-Now**, and **anti-sniping** (a late bid extends the clock). Bidding runs through `marketplace_place_bid()` (`SECURITY DEFINER`, `SELECT … FOR UPDATE` row-lock → no race can double-lead or under-bid); the pure engine `lib/marketplace/auction.ts` (11 tests) mirrors the SQL increment/reserve/status math. Surfaced at **`/marketplace/auctions`** (live board, soonest-ending first) and the item page's realtime **AuctionPanel** (ticking countdown, proxy-bid + quick-bid ladder, Buy-It-Now, live bid history via Supabase Realtime). Expired auctions are closed by the **`close-auctions` cron** (winner → confirmed `marketplace_orders` + bids won/lost + notify; reserve-not-met → withdrawn + notify). Family-scoped RLS via `is_family_member` (bidders see their own + the owner's rows). Seeded by `seed_marketplace_auctions.sql` (60 auctions + ~456 bids ≈ 516 rows, in `SEED_ALL.sql`). Safe before apply: the auctions board + panel read best-effort and simply show nothing until the table exists. Additive/idempotent. **Also needs `CRON_SECRET`** (close-auctions). **PG16-verified** (idempotent ×2; proxy/reserve/anti-snipe RPC scenarios; seed idempotent ×2 = 60 lots / 456 bids). |
| 0172 | `0172_crm_lead_scores.sql` | `crm_lead_scores` (Transparent lead scores) | **Visitor-intelligence gap #14 — lead scoring with a transparent ledger.** Persists a per-contact 0–100 `score` + `band` (cold/warm/hot/qualified) + itemized `factors` jsonb. `lib/marketing/contact-score.ts` (pure, **7 tests**) turns signals into a score where every point is an attributable, named factor; `lib/marketing/contact-score-compute.ts` gathers the signals (mkt_visitors sessions/recency, conversion touchpoints, marketing/analytics consent, demo starts, progressive-profile completeness, lifecycle) and upserts. Surfaced at **`/admin/marketing/lead-scores`** (super-admin only) — ranked contacts, expandable "why" ledger, and a **Recompute** action (`recomputeAllContactScores`). Admin/service-role only (RLS on, no public policy); indexed by `score desc`. Seeded by `seed_crm_lead_scores.sql` (500 rows across all four bands, ledgers that sum to the score, in `SEED_ALL.sql`). Safe before apply: the page shows an empty state until the table exists. Additive/idempotent. **PG16-verified** (idempotent ×2; RLS + index; seed 500 idempotent ×2; ledger-sums-to-score check = 0 mismatches). |
| 0171 | `0171_crm_contact_profile.sql` | `crm_contact_profile` (Progressive-profiling store) | **Visitor-intelligence gap #13 — progressive-profiling capture.** One-question-at-a-time enrichment (role → priority → household → kids → interests) via `lib/marketing/progressive-profile.ts` (pure engine, **10 tests**) surfaced as a `ProfileNudge` card on `/dashboard/settings`. Answers upsert a structured per-contact profile (with `extra.skipped[]` so dismissed questions aren't re-asked); server actions resolve/create the user's `crm_contacts` lead (service-role, identity-verified) and feed segmentation/personalization. Owner-scoped RLS (`crm_contacts.owner_id = auth.uid()`); `updated_at` trigger. Seeded by `seed_crm_contact_profile.sql` (500 rows across varied completeness, in `SEED_ALL.sql`). Safe before apply: the card renders nothing until the table exists (best-effort hydrate). Additive/idempotent. **PG16-verified** (idempotent ×2; RLS policy + trigger; seed 500 idempotent ×2). |
| 0170 | `0170_contact_interactions.sql` | `contact_interactions` (Relationship CRM — per-contact touches) | **New feature — deepens industry-first #5 (household relationship CRM).** `/dashboard/contacts/[id]` (linked from every contact card): a per-person **relationship timeline** merging logged touches (visit/call/message/gift/favor/note — this table) with inbox `family_communications` and birthdays (`lib/contacts/timeline.ts`, **8 tests**), plus a **relationship-health** read: last touch vs. this relationship's natural cadence (median gap, needs ≥3 touches) → fresh / due / overdue with a plain-language reconnect nudge. Log/delete interactions via server actions; gifts carry dollar amounts. Family-scoped RLS via `is_family_member`. Seeded by `seed_contact_interactions.sql` (500 rows across ≤25 contacts — creates 8 starter contacts if none, in `SEED_ALL.sql`). Safe before apply: the timeline page renders comms + birthdays only (best-effort read) until the table exists. Additive/idempotent. **PG16-verified** (idempotent ×2; seed 500 idempotent ×2 across 8 contacts / 6 kinds; 4 RLS policies; `updated_at` trigger). |
| 0169 | `0169_paperwork_items.sql` | `paperwork_items` (Paperwork Inbox — AI form/paperwork triage) | **New feature — deepens industry-first #4 (AI handles forms & paperwork).** `/dashboard/paperwork` (linked from the Communications Hub): paste any slip/form/flyer and the deterministic triage brain (`lib/paperwork/triage.ts`, **9 tests**) classifies the kind (permission slip / school notice / medical form / sports / bill / event flyer), extracts the ACTION ITEMS a parent must do (sign/pay/rsvp/schedule/provide) with due dates + dollar amounts pulled from prose, and ranks urgency. Each action **materializes one-tap** into a real calendar event or family reminder — the materialization is stamped back onto the row (idempotent, auditable; all-actions-done auto-completes the item). Family-scoped RLS via `is_family_member`. Seeded by `seed_paperwork.sql` (500 rows across all 7 kinds × 4 statuses, in `SEED_ALL.sql`). Safe before apply: the page renders an empty inbox (best-effort read) until the table exists. Additive/idempotent. **PG16-verified** (idempotent ×2; seed 500 idempotent ×2; 4 RLS policies; `updated_at` trigger). |
| 0168 | `0168_money_timeline_insights.sql` | `money_timeline_insights` (Financial Copilot — schedule↔money insights) | **New feature — deepens industry-first #8 (schedule↔money↔life-event linkage).** `/dashboard/money-timeline` (the **Financial Copilot**, linked from the Finances hub) fuses bills + savings-goal target dates + recurring costs + calendar events + liquid balances into ONE forward, week-bucketed cash-flow timeline with a running projected balance, "heavy week" detection, and ranked plain-language insights (`lib/finance/timeline.ts`, 8 tests). The **timeline itself is computed live** — this table persists the copilot's generated insights so a family can **acknowledge/dismiss** them and the state survives a recompute (sync upserts content by a stable `dedupe_key`, never overwriting status). Family-scoped RLS via `is_family_member`. Seeded by `seed_money_timeline.sql` (500 rows across the 4 week-bearing kinds × 125 weeks, in `SEED_ALL.sql`). Safe before apply: the page renders live and the acknowledge/dismiss state simply doesn't persist until the table exists (page + actions wrapped best-effort). Additive/idempotent. **PG16-verified** (idempotent ×2; seed 500 idempotent ×2; 4 RLS policies; `updated_at` trigger; status-preserving upsert confirmed — a dismissed insight survives a content refresh). |
| 0173 | `0173_concierge_calls.sql` | `concierge_calls` (outbound AI calls — "Bubaly calls for you") | **New feature — closes roadmap gap #2 (outbound AI phone calls).** The OUTBOUND counterpart to AI Front Desk: the AI places calls ON BEHALF of the family (book/reschedule/cancel/confirm/inquire/follow-up) with an auto-generated call brief (opening · talking points · questions · success criteria · fallback), full lifecycle status, and outcome/transcript once placed. Telephony is **provider-gated** (`TWILIO_*`): without a key, requests queue and `/api/concierge-calls/place` flips them to `action_needed` with an honest note — the brief + UI are fully usable without a phone provider, and light up when one is added. Family-scoped RLS via `is_family_member`; linked from AI Front Desk (no global-nav change). Seeded by `seed_concierge_calls.sql` (500 rows across every task_kind/status). Safe before apply: the page/actions degrade cleanly until the table exists. Additive/idempotent. PG16-verified (idempotent ×2; 4 RLS policies; seed 500 idempotent ×2). |
| 0165 | `0165_family_app_store.sql` | `family_apps` (catalog) + `family_app_installs` (family-scoped RLS) | **Family App Store** (`/dashboard/app-store`) — the industry-first #10 gap: an open catalog of one-tap AI extensions families install into their workflows. Catalog readable by any signed-in user; installs family-scoped. Seed `seed_family_apps.sql` (500 apps across 12 categories) in `SEED_ALL.sql`. Additive/idempotent. Safe before apply: the page reads best-effort (empty catalog until seeded). PG16-verified (184 migrations apply, 500 rows, RLS on, idempotent re-seed). |
| 0215 | `0215_safety_write_rls_hardening.sql` | Manager-only WRITE RLS on `family_places` + `guardian_routing_rules` | **Defense-in-depth for the child-safety authz bugs (PLA-0470/0520).** These safety tables shipped with `is_family_member` FOR ALL, so RLS alone did not stop a signed-in child from deleting/disabling the geofences and call/message-screening rules protecting them — the app-level gate was the only barrier. Keeps SELECT open to all members (a child device must read geofences to detect arrivals) but restricts INSERT/UPDATE/DELETE to `can_manage_family()` (parent/adult). Service-role writes (AI learning) bypass RLS, unaffected; `member_locations` (self) + `chore_submissions` (child inserts) intentionally untouched. Additive/idempotent (`drop policy if exists` → create). **PG16-verified** (applies fail=0; live proof on `family_places`: child read OK, INSERT→RLS error, UPDATE/DELETE→0 rows, parent write OK, 0 survivors; guardian rules use the identical policy shape). Guard test `tests/safety-write-rls-hardening.test.ts` (5). |
| 0216 | `0216_family_media_bucket.sql` | `family-media` Storage bucket + family-folder write RLS on `storage.objects` | **Brings a live-only bucket into version control (LB-009/PLA-0461).** Photos, Create-Memory, Message attachments, and Reminder attachments all upload to `family-media`, but it was created out-of-band in the dashboard — so a fresh project / the PG16 harness had NO bucket and every upload failed. Idempotent bucket create (`on conflict do nothing`; 25 MB limit; **public=true** to preserve the `getPublicUrl` contract that the app + already-stored URLs depend on) + family-folder write RLS (insert/update/delete + authenticated select scoped to `is_family_member(foldername[1])`), mirroring the private `documents` bucket (0007). **PG16-verified** (applies + idempotent ×2; cross-family write PROVEN blocked — family A member allowed into A's folder, blocked from B's; authenticated select family-scoped). Safe before apply: prod already has the bucket, and `on conflict do nothing` never mutates it — the migration only adds/refreshes the write policies. **Residual (LB-009, owner):** reads stay public; a private+signed-URL switch needs a data-migration of stored public URLs. Guard `tests/a11-family-media-bucket.test.ts`. |
| 0217 | `0217_wallet_ledger_write_lockdown.sql` | Manager-only WRITE RLS on the wallet money tables | **CRITICAL money-integrity fix (PLA-0580 / LB-010).** `wallet_transactions` (and the wallet_* tables) shipped `is_family_member` FOR ALL, so a signed-in child could INSERT a `completed` `credit` via PostgREST and MINT spendable money. 0217 keeps SELECT open to members but restricts INSERT/UPDATE/DELETE to `can_manage_family()`; trusted writes (cron/webhooks/reserve RPC + chore auto-approve, now routed via service-role) bypass RLS. **Forward `0254` closes wallet RLS drift; production apply remains pending.** Recorded **PG16** evidence (child mint→RLS error, manager+service writes OK, idempotent ×2) is not proof of production policy state. Guard `tests/wallet-ledger-write-rls.test.ts`. |
| 0218 | `0218_economy_ledger_write_lockdown.sql` | Manager-only WRITE RLS on the family ECONOMY (token) ledger | **Money-integrity fix (PLA-0590), sibling of 0217.** `currency_transactions` (+ economy tables) shipped `is_family_member` FOR ALL, so a child could INSERT a token `credit` via PostgREST and mint currency redeemable for parent-defined rewards. 0218 restricts currency ledger + config + rewards writes to `can_manage_family()`; token debits go via the manager action or the service-role `loyalty_redeem_reward` RPC. **Exception**: `economy_redemptions` keeps member INSERT (a child requests a pending redemption); only approve/deny (UPDATE/DELETE) are manager-only. Historical relationship to `0217`, not a replay instruction. **PG16-verified** (child mint→RLS error, child redemption request→OK, manager award→OK, idempotent ×2). Guard `tests/economy-ledger-write-rls.test.ts`. |
| 0219 | `0219_admin_tables_service_role_rls_lockdown.sql` | Service-role-only RLS on `admin_users` + `support_tickets` | **P1 tenant-isolation fix (PLA-0600 / LB-011).** Migration 0010 created both tables with policies `using(true) with check(true)` and NO `to service_role`, so they defaulted to `TO public` — any signed-in user could read every family's support tickets (requester name/email + issue text) and the full admin roster (`admin_users`: emails/roles/permissions), and tamper with `admin_users`. 0219 recreates both `service_role_all` policies `to service_role` (client roles ⇒ default deny). The admin console uses the service-role client (BYPASSRLS) behind an `isSuperAdmin` gate, so nothing user-facing changes. **PG16-verified** (idempotent ×2; family-A member read 11→0 tickets, 12→0 admins, INSERT blocked; service-role still full access). Guard `tests/admin-tables-service-role-rls.test.ts`. Production policy state requires separate evidence through the approved release verification; this entry is not a historical replay instruction. |
| 0220 | `0220_invest_ledger_write_lockdown.sql` | Manager-only WRITE RLS on the KID INVESTING ledger | **Money-integrity fix (PLA-0600), 3rd of the ledger trilogy (0217 wallet / 0218 economy / 0220 invest).** `invest_holdings` shipped `is_family_member` FOR ALL, so a child could INSERT holdings and mint shares. 0220 restricts invest_holdings writes to `can_manage_family()` (the SECURITY DEFINER `invest_decide_order` RPC bypasses RLS, so approvals work). Exception: `invest_orders` keeps member INSERT (a child places a pending order); approve/cancel are manager-only. Historical relationship to `0217`/`0218`, not a replay instruction. **PG16-verified** (child holdings-mint→RLS error, child order placement→allowed, idempotent ×2). Guard `tests/invest-ledger-write-rls.test.ts`. |
| 0221 | `0221_revoke_place_bid_unchecked_from_authenticated.sql` | Revoke EXECUTE on `marketplace_place_bid_unchecked` from `authenticated` | **P2 marketplace-integrity IDOR (PLA-0610 / LB-012).** 0184 renamed the raw bid fn → `_unchecked` + added a checked `marketplace_place_bid` wrapper, but the rename carried 0183's `authenticated` grant and `revoke ... from public` didn't drop it — so any signed-in user could call `_unchecked` directly (SECURITY DEFINER) with a spoofed `p_bidder_member_id`/`p_bidder_family_id` and bid AS another family, bypassing the wrapper's `auth.uid()` checks. 0221 revokes it from `authenticated` (service_role + the definer wrapper only). **PG16-verified** (direct member call permitted pre-0221 → "permission denied" post; checked wrapper still works ×2). Guard `tests/marketplace-bid-unchecked-revoke.test.ts`. Production grants require separate evidence through the approved release verification; this entry is not a historical replay instruction. |
| 0224 | `0224_wallet_audit_log_append_only.sql` | Makes `wallet_audit_logs` append-only for clients (member SELECT+INSERT; no UPDATE/DELETE) | **A-08 money-audit integrity (PLA-0622).** `wallet_audit_logs` shipped `"Members manage" FOR ALL is_family_member` (0088) and was missed by the 0217 ledger lockdown, so a child could UPDATE/DELETE money-audit rows — rewriting/erasing the history a parent reviews (no money moves; the ledger is locked by 0217). Drops the FOR-ALL policy, keeps `is_family_member` SELECT + INSERT (all ~10 app appends still work), grants no UPDATE/DELETE to `authenticated` (service-role retention only). Additive/idempotent. **PG16-verified** (child SELECT+INSERT OK; child UPDATE/DELETE → 0 rows; service-role UPDATE/DELETE OK). Guard `tests/wallet-audit-log-append-only.test.ts`. |
| 0225 | `0225_pin_definer_search_path.sql` | Pins `set search_path = public` on the last 2 SECURITY DEFINER functions | **Definer-function hardening (linter compliance + defense-in-depth).** An audit of all 61 SECURITY DEFINER functions found 59 already pin search_path; only 0014's `sync_album_photo_count` + `update_conversation_last_message` did not (the Supabase `function_search_path_mutable` lint). Both are safe today (all table refs schema-qualified; only built-ins called), so this is defense-in-depth, not a live exploit — but it closes the class and a ratchet (`tests/definer-search-path-pinned.test.ts`) keeps any future definer function from omitting it. `create or replace` preserves the trigger bindings. Additive/idempotent. **PG16-verified** (both now `proconfig={search_path=public}`; the photo-count trigger still fires 0→1). |
| 0223 | `0223_chore_assignment_decision_guard.sql` | BEFORE INSERT/UPDATE trigger on `chore_assignments` restricting `approved`/`rejected` to managers/service-role | **A-07 integrity defense-in-depth (PLA-0613), sibling of 0222.** `chore_assignments` shipped `is_family_member` FOR ALL, so a child could `update ... set status='approved'` directly and forge the COMPLETION of their own chore (the status the dashboard reads as done/approved). Mints no money (reward is credited in `finalizeApproval` under 0217). The only decision-status writers already run as service-role/manager, so the trigger breaks no legitimate flow; members keep `todo`/`in_progress`/`submitted`/`done`. Additive/idempotent. **PG16-verified** (child approved+rejected → blocked; child in_progress → OK; manager + service-role approved → OK). Guard `tests/chore-assignment-decision-guard.test.ts`. |
| 0222 | `0222_chore_submission_decision_guard.sql` | BEFORE INSERT/UPDATE trigger on `chore_submissions` restricting decision statuses to managers/service-role | **A-07 integrity defense-in-depth (PLA-0612).** `chore_submissions` shipped `is_family_member` FOR ALL, so a child could `update chore_submissions set status='approved'` directly via PostgREST and forge an approval of their own proof (the app action was already role-gated in PLA-0450; this closes the direct-DB path). The trigger blocks any transition **into** a decision status (`approved`/`rejected`/`needs_improvement`/`parent_review`) unless the caller is the service role, an unauthenticated server/migration/seed context (`auth.uid() is null`), or a family manager; members keep submit (`pending`) + dispute (`disputed`). **Coupled with the app fix** in the same increment — `submitProofAction` now routes the AI-verdict / auto-approve / decision-status writes (and the `chore_ai_validations` insert, which was RLS-broken for every user) through the service role, so legitimate flows are unaffected. Additive/idempotent (`to_regclass`-guarded, `drop trigger if exists` → create). **PG16-verified** (child self-approve UPDATE+INSERT → blocked; child submit/dispute → OK; manager approve → OK; service-role auto-approve → OK; seed still applies fail=0). Guard `tests/chore-submission-decision-guard.test.ts`. |
| 0226 | `0226_blog_500_articles.sql` | 525 new `public.blog_posts` rows (public marketing blog content) | **Blog content expansion (PLA-0780).** Grows the public /blog from ~20 to 545 articles across 9 category tabs — each a unique topic with a full multi-section body, free-license Unsplash hero photo, #hashtags (incl #bubaly), SEO excerpt, and a bubaly.com back-reference. Generated deterministically by `scripts/generate-blog-posts.mjs`. Idempotent `ON CONFLICT (slug) DO UPDATE` (re-runnable; never dupes). Reads are public (0010 RLS: published=true world-readable). Safe before apply: the blog simply shows fewer posts until applied. **PG16-verified** (INSERT 0 525 + idempotent ×2; full bootstrap fail=0, 545 public rows across 9 categories). Guard `tests/blog-articles-contract.test.ts` (11). |
| 0227 | `0227_blog_post_saves.sql` | `blog_post_saves` (per-user article bookmarks) + own-rows-only RLS | **Sign-in-gated blog save (PLA-0780).** The blog heart is now an account feature: clicking requires sign-in and persists a per-user save. New table with RLS `user_id = auth.uid()` on select/insert/delete (`TO authenticated`); the aggregate save count on the heart is produced by the service role only (no cross-user exposure). Backs `/api/blog/save` (401 for signed-out POSTs) + the reworked `HeartButton` (routes signed-out readers to `/login?redirect=…`). Additive/idempotent. **PG16-verified** (table + 3 own-rows policies; RLS on; full bootstrap fail=0). Guard `tests/blog-save-auth-gate.test.ts` (4). |
| 0228 | `0228_marketing_public_aeo_and_content_registry.sql` | Public SELECT on published `marketing_aeo_questions` + register blogs in `marketing_content_items` | **Marketing closed loop (PLA-0790).** (1) Published AEO questions become world-readable (published only; drafts stay admin-only) so the public FAQ/Knowledge Center + blog FAQ blocks + FAQPage schema render the same answers the admin AEO console manages. (2) Registers every published, non-synthetic blog post as a content item (kind='blog', idempotent by metadata slug) so the whole blog is listed + wired in /admin/marketing/content. Additive/idempotent. **PG16-verified** (public sees 754 published, drafts hidden; 545 blogs registered; re-run 0 dupes). |
| 0229 | `0229_seed_marketing_aeo_seo.sql` | Seed 754 themed AEO questions (published) + 191 SEO keywords + 19 SEO pages | **Marketing AEO/SEO seed (PLA-0790).** On-brand, deterministic (scripts/generate-marketing-seed.mjs) content positioning Bubaly as "The AI Family Operating System": AEO Q&A across 24 topics × personas × patterns, head/long-tail/semantic keyword clusters, and per-route SEO records for every public page + blog category tab. Idempotent (seed-tag delete + ON CONFLICT). Feeds the public FAQ/Knowledge Center + every blog article. **PG16-verified** (754/191/19; idempotent x2). Safe before apply: public pages just show fewer answers until applied. |
| 0230 | `0230_blog_per_post_aeo_and_seo_public_read.sql` | Per-post blog AEO (auto) + public read on `marketing_seo_pages` | **Marketing engine, part 2 (PLA-0795).** (1) Every published blog post gets its own AEO questions (source_path=/blog/<slug>), derived in-DB from title+excerpt (1,090 rows; idempotent seed tag blog_aeo_v1); the admin publish action generates the same for new posts. (2) `marketing_seo_pages` active rows become public-readable so 7 marketing routes drive title/description from the admin SEO store (code fallback). **PG16-verified** (bootstrap fail=0; 1090 per-post AEO; policy present). Historical inventory note: 0229 was regenerated to 2,344 AEO / 1,603 keywords. These are recorded development counts, not production targets or authorization to re-run that historic seed. |
| 0234 | `0234_blog_500_more_articles.sql` | +503 new blog articles (batch 2) + self-wire into content registry & per-post AEO | **Blog batch 2 (PLA-0810).** 503 brand-new, distinct-topic articles (0 slug overlap with batch 1; ON CONFLICT DO NOTHING never overwrites). Stores NO hero URL — renders the bespoke `<BlogCover>` (free, unique, on-brand), consistent with the LoremFlickr-removal (0231). Self-wires: re-runs the content-registry + per-post-AEO INSERT…SELECT (idempotent) so the new posts appear in /admin/marketing/content + the AEO Knowledge Center. Additive/idempotent. **PG16-verified** (bootstrap fail=0; 1,048 published / 1,048 registered / 2,096 per-post AEO). |
| 0235 | `0235_blog_batch2_hero_photos.sql` | Real free (CC0) Lorem Picsum hero photo for every image-less (batch-2) article | **Batch-2 hero photos (PLA-0820).** Sets each NULL-hero published post's image to `picsum.photos/seed/<slug>/1600/900` (real, CC0, always-resolves, one distinct URL per post) so batch-2 no longer renders the identical generated cover. Same CC0 source batch-1 uses as fallback. Idempotent (only fills NULL heroes). **PG16-verified** (1,048 published / 0 null-hero / 1,048 distinct URLs). Not topic-curated (image sources are network-blocked in the build env) — upgradeable to matched photos via the batch-1 pattern when image access / an API key is available. |
| 0236 | `0236_seed_blog_seo_registry.sql` | Register all 1,048 blog articles in the SEO Page Registry (marketing_seo_pages) | **SEO Page Registry buildout (PLA-0830).** One registry row per published blog post (path=/blog/<slug>) with SEO title, bounded meta description, score, index policy, and metadata (category/cluster, keyword cluster from hashtags, canonical, search_intent, BlogPosting type). Registry grows 19 → 1,067 pages. The article generateMetadata resolves through the registry (admin edits override the rendered page). Idempotent (ON CONFLICT (path) DO UPDATE). **PG16-verified** (1,067 pages / 1,048 blogs / all keyworded; public RLS read OK). |
| 0237 | `0237_marketing_platform_spine.sql` | Canonical marketing page registry, durable regeneration queue, embeddings, provider observations, and media provenance | **Marketing engine spine.** Versioned canonical pages, durable edit queue, provider-health observations, vector storage, public published-only route families, and service-role Super Admin control-center actions. Canonical marketing routes depend on the corresponding schema; confirm production readiness through the approved forward release evidence. |
| 0238 | `0238_blog_image_provenance.sql` | Blog hero-image license, attribution, source URL/hash, trigger validation, and unique-source indexes | **Blog asset integrity.** Enforces HTTPS source URLs, approved free-use licenses, attribution, and source-level uniqueness for public blog hero images. Historical tooling reference: `marketing:backfill:image-provenance`; this inventory does not authorize a production backfill. |
| 0272 | `0272_rsvp_is_first_person.sql` | Replaces `event_rsvps`'s single FOR ALL policy with four per-verb policies; writes require `is_self_member(member_id) or can_manage_family(family_id)` | **An RSVP is a statement about a person, and only the app was enforcing that.** `0047` shipped `event_rsvps` with one `FOR ALL` policy gated on `is_family_member(family_id)` and no member predicate on either side, so any member — teen, child, guest — could INSERT an `accepted` row carrying a **parent's** `member_id`, or UPDATE/DELETE a sibling's reply. `event_rsvps_once UNIQUE (event_id, member_id)` makes the write an upsert, so a second answer **replaced** the first silently. Nothing in the product does this (the event modal writes only `selfMemberId`; `rsvpToEvent` takes `member_id` from `scope.memberId`), so app behaviour is unchanged — this moves the rule into RLS where it cannot be forgotten. Adds the SECURITY DEFINER helper `public.is_self_member(uuid)` (search_path pinned). SELECT stays open to all members (seeing who is coming is the point). The manager branch is required, not laxity: `performApproved` runs under the approving parent's client while writing the asker's `member_id`, so a self-only rule would break the approval replay. Additive/idempotent (`drop policy if exists` → create). **Verified on real Postgres** (PGlite, migration applied verbatim, acting under `set role authenticated`): teen answers for themselves ALLOW; teen answers for the parent DENY (RLS error); child answers for a sibling DENY; child answers for themselves ALLOW; parent answers for the child ALLOW; teen overwrites or deletes the parent's reply DENY (0 rows — a failing USING clause filters rather than raises); parent corrects their own reply ALLOW; child sees who is coming ALLOW. A mutant restating the `0047` bug fails two of those cases. `notes`/`goals` share the same shape and are deliberately untouched (a product decision, recorded in the gap ledger). Guard `tests/rsvp-first-person-rls.test.ts` (9). Not applied to production. |
| 0273 | `0273_approval_requests_pending_once.sql` | `approval_requests.dedupe_key` + partial unique index on `(family_id, dedupe_key) where status='pending' and dedupe_key is not null` | **A resent chat message filed TWO pending approvals for one intent.** `openApprovalRequest` is an unguarded INSERT and nothing on the table stopped a second identical row, so a flaky connection mid-answer, a double-tapped send, a reloaded tab or Bubaly's own retry put two identical cards in a parent's inbox; approving both writes the resource twice. This is where a gated family's duplicate actually comes from — the tool ledger's idempotency reservation cannot help, because `executeTool` returns `pending_approval` at step 3, **before** the reservation at step 4. The application now computes `dedupe_key` over (domain, capability, asker, full payload) and returns the existing pending row instead of filing a second; the index makes that correct under a race (23505 → return the winner). Both partial predicates are load-bearing: `status='pending'` so a family can ask again for something already approved, and `dedupe_key is not null` so every pre-0273 row (and any caller supplying no key) keeps exactly today's behaviour instead of colliding with every other keyless row in the family. Additive/idempotent. **Verified on real Postgres** (288 migrations apply fail=0; resend refused by the index; re-ask after approval allowed; another family with the same key allowed; two keyless rows coexist; probe fails with the index dropped). Guards `tests/approval-pending-once.test.ts` (11) + probe `docs/audit/approval-dedupe-check.sql`, which runs on every PR. Not applied to production. |

Marketing coverage and image-provenance backfills can change production data.
Do not run historical backfills or seeds merely because the ledger is incomplete
or a local verification passed. Any necessary production reconciliation belongs
to a separately scoped, parent-owned procedure; the current release scope and
verification are defined in `docs/PRODUCTION_FORWARD_RELEASE.md` and
`.github/workflows/supabase-forward-release.yml`. Preview run `33987762363`
passed; production application of the atomic `0240-0254` release remains pending.

## Migrations added since this document's stated baseline (2026-09-12)

The status line at the top of this file is dated **2026-09-05** against main
`01881fb2`. **64** migration files have landed since, `0255` through
`0321`, and none of them appear anywhere above. (This read "thirty-one, `0255`
through `0285`" until 2026-09-13, "seventy-one, `0255` through `0295`" until
2026-09-15, and "forty-five, `0255` through `0302`", "46, `0255` through `0303`"
and "49, `0255` through `0306`" until 2026-09-16; the range
keeps growing past the sentence. The count is the number
of files in that range, which is what `ls supabase/migrations` reports — the
earlier "seventy-one" did not match its own stated range.)

### `0318`-`0321`, arriving from the audit branch — all unapplied

- **`0318_guardian_safety_config_is_manager_only.sql`** closes **AUTHZ-005**.
  `guardian_contacts` (per-contact trust levels) and `guardian_member_profiles`
  (per-band routing modes) carried `FOR ALL TO authenticated USING
  (is_family_member(family_id))` from `01370`, so the rule deciding who may
  change a **child's call screening** asked only whether the caller was in the
  household. `app/(app)/guardian/actions.ts` gates on `isManager` and says in its
  own header that RLS does not — a PATCH to `/rest/v1/guardian_contacts` never
  passes through it. Writes now require `can_manage_family()`; reads unchanged.
- **`0319_social_access_delete_matches_grant.sql`** closes **AUTHZ-003**.
  `0034` gated INSERT and UPDATE on `social_access_permissions` behind admin but
  left DELETE at bare membership, and removing an override restores the higher
  default — so a member pinned to `read_only` could lift their own restriction
  back to `marketing_manager`, which carries publish and manage-settings on the
  family's connected accounts.
- **`0320_audit_logs_says_who_wrote_it.sql`** pins `actor_id = auth.uid()` on the
  household trail, which previously pinned only `family_id`.
- **`0321_family_erasure_indexes.sql`** — **do NOT apply as-is**; see its own
  section above. It adds erasure-path indexes and must go through
  `docs/audit/family-erasure-indexes-concurrently.sql` in production, because a
  migration runs in a transaction and `create index concurrently` cannot.

These were numbered `0296`-`0301` on the audit branch and collided six ways with
main's own `0296`-`0301`; the merge renumbered the three that survived. **Three
were dropped rather than renumbered, because main had already fixed the same
subjects and in two cases went further:** `family_credentials` (main's `0296`
closes the READ half too, which closes **O-02**), sensitive tables including
`child_logins` (main's `0297`), and `invites` (main's `0298`). A fourth,
covering `allowance_rules`, was written during the merge and dropped the same
way — main's `0306` already had it, with *restrictive* policies, which is the
stronger mechanism.

Nothing here authorizes applying any of them; this section exists so the gap is
visible rather than inferred from the absence of a row.

### `0322`-`0328`, the write-boundary sweep — all unapplied

Seven more, from the class census that measured **170 tables** carrying a
role-blind permissive `FOR ALL` write policy. Every one repairs a table where
the **application** enforces a manager-only rule and the **database** does not —
and a server action is not a boundary against a JWT holder, because children
have real logins and a request to `/rest/v1/<table>` never passes through
`app/`.

- **`0322_wallet_side_tables_are_manager_written.sql`** closes **AUTHZ-007**.
  `0088` created fourteen wallet tables in one `DO` loop with the same
  role-blind policy; nine were narrowed one at a time since, and these five were
  never reached — `babysitter_profiles`, `babysitter_payments`, `gift_links`,
  `gift_payments`, `compliance_disclosures`. The one that costs a real person
  money is `gift_payments`: the approval queue lists `status = 'pending'`, so a
  child flipping a gift to `completed` makes a grandparent's gift **leave the
  queue uncredited and unannounced**. It mints nothing — `wallet_approve_gift`
  is `SECURITY DEFINER` and checks the manager predicate.
- **`0323_safety_records_are_manager_written.sql`** closes **AUTHZ-006**, and
  this is the one to read. `0318` closed `guardian_contacts` and **it holds**.
  But `guardian_suggestions` did not, and `guardian_review_suggestion` (0198) is
  `SECURITY DEFINER`, correctly checks `can_manage_family`, and on approval
  copies **the suggestion's own fields** into `guardian_contacts`. A child
  rewrites the pending proposal — including the `title` the parent reads — the
  parent approves in the product's own UI, and a `suspected_spam` caller becomes
  `immediate_family`. The child never wrote the forbidden table; they wrote the
  row telling a privileged function what to write there. Also covers
  `family_emergency_contacts` and `family_emergency_plans`.
- **`0324_pay_ids_and_savings_goals_are_manager_written.sql`** closes
  **AUTHZ-010** and **AUTHZ-009**. `pay_handles` is the one that reaches
  **outside the family**: `/pay/<handle>` resolves with `createServiceClient()`
  — RLS off, correctly, since a public payment page cannot carry the visitor's
  session — reads `child_wallet_id` and redirects to that wallet's newest gift
  link. A child repointing it sends a grandparent following a Pay ID to a
  different child's gift link. `wallet_goals` is AUTHZ-006's shape in the money
  domain: `wallet_fund_goal` reads the goal's own `child_wallet_id` to decide
  whose Save bucket to debit, so a child's goal aimed at a sibling's wallet
  drains it on a parent's click.
- **`0325_dashboard_and_twin_writes_match_the_app.sql`** covers
  `family_digital_twin_profiles` (what Bubaly "knows" about a person, read by
  the AI surfaces) and `family_dashboard_settings` (which holds the very flags
  `canCustomizeDashboard()` consults, so writing it turns the rule off).
  `dashboard_layouts` gets a **scope-shaped** rule, not a blanket one — a member
  legitimately writes their own `scope='user'` row; only the family default is
  manager-only.
  **One accepted cost, stated rather than hidden:** the autopilot scan's
  digital-twin trait writes will no-op for a non-manager-triggered scan. They
  are explicitly best-effort in the code and the nightly cron redoes them on the
  service client.
- **`0326_chore_dispute_resolution_is_a_managers_call.sql`** is a **`BEFORE`
  trigger, not a policy**, following `0222`/`0295` — because raising a dispute
  has no role gate at all and its rollback paths delete the row on the same
  client, so INSERT and DELETE must stay open. Only movement into `'resolved'`
  and writes to the four resolution columns are guarded, **including clearing
  them**, because the approval path's failure branch clears the same fields.
- **`0327_autopilot_suggestions_are_not_erasable.sql`** is deliberately
  **narrow, and the reason is a correction**. This table was recorded as a
  defect and is not one: the autopilot scan runs on the **caller's own
  RLS-bound client** behind a gate that is **plan-level, not role-level**, and
  fires automatically on page open for any member — so a manager-only guard
  would return 500 from `/dashboard/autopilot` for every child in a Plus family.
  It therefore closes only what the app never does: DELETE refused for every
  client role, and `resolved_by` pinned to `auth.uid()` so a child cannot record
  that a *parent* dismissed a suggestion. **Its header states that the
  policy-suggestion deputy chain remains open** — RLS cannot distinguish a
  child's `kind='policy'` row from the one the scan writes, same member, same
  client, same columns. That fix is an application decision, not a migration.
- **`0328_wallet_audit_logs_say_who_wrote_them.sql`** applies `0320`'s treatment
  to the wallet trail, which never got it: a child could insert a wallet audit
  row naming a **parent** as `actor_user_id`. No UPDATE/DELETE policy exists, so
  the existing trail could be polluted but not erased.

`SELECT` is untouched on every table in this set, and each read path was named
before anything was restricted — the wallet pages, the family-emergency page
(which shows the meeting point to every member on purpose), the Guardian page,
and the home dashboard, which reads **both** layout scopes for the whole family
in one query. Each migration has a probe under `docs/audit/` carrying a
**negative control** that drops only the new guard and requires the escalation
to succeed again; all were proved red before green.

**Read this next line against production, not against the repository.** These
seven are files. Until they are applied, the Pay ID redirect, the savings goal
that drains a sibling, and the Guardian suggestion are **live**. The same
applies to the audit's own notes: where `finalaudit.md` says a path is
"defeated by `0322`", that is true of this tree and not yet of production.

The same caution as the rest of this document applies without exception: a
missing ledger entry does not establish that the schema is absent, and a local
verification is not production evidence. Production's ledger records only
`0001-0003`.

### `0329`-`0333`, the census's second tranche — all unapplied

Five more from the same class census, one subject each, none of them renumbering
anything. All five were **measured on a replayed database before a line of SQL
was written**, and each carries a probe under `docs/audit/` with a negative
control that drops only the new guard and requires the escalation to work again.

- **`0329_automation_runs_pin_what_a_member_may_queue.sql`** closes
  **AUTHZ-012**. `0251` split `0022`'s `FOR ALL` on `family_automation_runs`
  because, in its own words, "any member could set `status='executed'` on a run
  they never approved" — and narrowed **UPDATE and DELETE**. `0252` and `0255`
  then pinned what a member's INSERT may claim, but both pinned the **§10
  `state` column**; the original `status text NOT NULL DEFAULT 'pending'` from
  `0022` — which still carries **no CHECK** — was never pinned, and neither were
  `trigger_type`, `metadata`, `summary`, `approved_by` or `approved_at`. A
  child's insert therefore landed in the parent's "Pending approvals" list
  carrying the child's own `summary`, and the "Do it" button stamped whichever
  `approval_requests` row that row's **own metadata** named. The repair pins
  **who may INSERT** rather than another column, because `status`'s default is
  itself a queue value — an insert naming no status at all still lands in the
  list. Every writer was enumerated first, by bare table name across `app/`,
  `lib/`, `components/`, `hooks/`, `mobile/` and `scripts/`: **no application
  path inserts on a member's RLS-bound client**, so plan acceptance by a teen or
  child is unaffected. The blocker `0251` recorded for exactly this tightening —
  *"until that app change lands"* — landed in `7a33b9cb`.
- **`0330_playbook_suggestions_cannot_smuggle_a_sensitive_fact.sql`** closes
  **AUTHZ-013**, and it is the **confused-deputy pattern for the third time**.
  `family_playbook_suggestions` carries `0126`'s role-blind `is_family_member`
  on all four verbs, written through a `format()` loop and never narrowed.
  `0264` bars a non-manager from writing a `'medical'` or `'account'`
  `family_facts` row; `confirmFact` is manager-gated and copies the
  **suggestion's own** category, label, value and evidence into that table, so
  the parent's session carries the child's fact past the rule. Measured both
  ways in one rolled-back transaction: the direct insert is **refused (42501)**,
  the identical fact through the side table **lands**.
- **`0331_ai_score_is_not_the_childs_to_write.sql`** closes **AUTHZ-014**.
  `chore_assignments.ai_score` was added by `00430` and has not appeared in a
  migration since; the table's BEFORE trigger guards the decision `status`
  (`0223`) and the two award amounts (`0305`) and nothing else, so a child could
  set the score in the same statement that legitimately moves their own
  assignment to `done`. `approveSubmissionAction` falls back to
  `assignment.ai_score`, and for an `ai_cash` chore that scales the payout —
  written in the **parent's** session, which is how it satisfies `0305`. The
  repair extends the trigger rather than adding a policy, for the reason `0326`
  gives: raising the submission is the designed child action, only the number is
  not theirs.
- **`0332_a_child_does_not_choose_the_number_bubaly_dials.sql`** closes
  **AUTHZ-015**, deliberately **before** the exposure becomes real.
  `concierge_calls` has `0173`'s role-blind policies on all four verbs; all four
  server actions gate on `isManager`, and `tests/concierge-calls-authz.test.ts`
  pins that gate as the first executable statement in each. It does not land
  today only because `app/api/concierge-calls/place/route.ts` has no voice
  provider and parks every due row as `action_needed`. The day one is
  integrated, this is a child choosing the number a parent's click dials.
- **`0333_a_request_says_who_actually_filed_it.sql`** closes **AUTHZ-016**, and
  is **stated smaller than the brief that found it**. `parent_approvals` is
  otherwise well pinned — `0251` leaves the decision to managers, `0252` forces
  the row to be born pending and undecided — but `requested_by` was never
  pinned, so a child could file a request signed with the parent's uid, a
  sibling's, or nobody's. **Nothing in the product SELECTs that column**, so no
  screen shows a parent the wrong name; what is defective is the stored record,
  which is the AUDIT-002 class. Filing stays open to every member on purpose.
  The guard is **restrictive rather than a restatement** of
  `parent_approvals_insert`, because that policy belongs to `0252` and two
  source-level ratchets read it — recreating it here would leave them describing
  a policy that is no longer live.

**Verified together, on a database built from nothing:** `docs/audit/pg-bootstrap.sh`
applied **346 migrations, 0 failed**, and `docs/audit/run-probes.sh` then passed
**58 of 58** boundary probes against it — the five new ones included. That is
evidence about this tree. It is **not** evidence about production, which still
records only `0001-0003`.

### `0335`, `0336`, `0338` — and the two numbers deliberately left empty

A census measured **247 tables** still taking a write from any household member
(`docs/audit/role-blind-write-census.sh`, which is re-runnable rather than
quoted) and triaged **41** as suspect because a file that writes them also
carries an `isManager` gate. Five were then verified one at a time, and the
outcome matters more than the count:

- **`0335_a_location_says_who_was_actually_there.sql`** (AUTHZ-018).
  `member_locations` and `location_events` carry `00420`'s single role-blind
  policy each, while `updateMyLocation`'s own header says *"Strictly self-only
  — a member can only post their own location"*. Measured as a child: taking a
  parent off the family map with one UPDATE, filing an `arrived` event in the
  parent's name at chosen coordinates, and deleting the whole household's live
  positions in one call (500 rows on the seed family). Sized as a **falsified
  and erasable safety display, not a privilege escalation**, and the gap is
  **self-only vs role-blind — NOT manager-only**: `0215` had already hardened
  `family_places` and its header says *"self-location (member_locations) …
  intentionally NOT changed"*, so a manager gate here would have contradicted a
  deliberate decision and broken every child's own location post.
- **`0336_only_a_manager_adds_edits_or_bins_an_asset.sql`** (AUTHZ-019).
  `home_assets` carries `0004`'s role-blind four. `components/modules/home-module.tsx`
  states a manager rule **three times** — the Add button, the per-asset delete
  button, and `warranty_until` rendered `disabled={!manager}` with Save hidden —
  and **there is no server action for asset create, update or delete at all**,
  so the client writes straight through RLS and all three gates are decoration
  against anyone not using the UI.
- **`0338_a_care_entry_names_who_actually_logged_it.sql`** (AUTHZ-017), and it
  is **sharper than `0333`**, which is why the two are worth reading together.
  Four household ledgers — `care_log`, `behavior_logs`, `screen_time_entries`,
  `medication_doses` — each carry one `FOR ALL … is_family_member` policy
  pinning no column, so `logged_by` was the writer's choice. Unlike
  `parent_approvals.requested_by`, **this one is rendered**:
  `care-module.tsx:253` draws `by {memberName(e.logged_by)}` under every entry,
  and a child's entry of type `medication` reading *"Gave Grandma her tablets"*
  came back as **`by Dad`**. All four stay open to every member — logging is
  what the product is for — and only the name is pinned. NULL stays accepted on
  `care_log` because the module writes `selfMember?.id ?? null` and the renderer
  shows no name for a NULL rather than the wrong one.

**`0334` and `0337` are permanently unused, on purpose.** `wallet_cards` and
`family_decisions` were on the triage list and are **not defects**:
`addCardAction` carries no role gate at all, so the application never claimed
the rule the census inferred, and `family_decisions` has exactly one writer, a
client module with no manager rule anywhere. A gap in the numbering says *this
was looked at and refused*; a renumber would have said nothing. CENSUS-002 is
what happens when a name on a triage list is taken for a verdict.

**The boundary-proof suite is now re-runnable, and was not before.** 36 of the
60 probes committed everything they seeded, two of them under the same fixed
family id, so a **second** run of `run-probes.sh` against one database failed
with `child_logins_member_id_fkey` — a foreign-key error wearing the costume of
a broken boundary. CI never saw it because the Database job bootstraps a fresh
container every time. Fixed by de-duplicating the committing probes' ids and
wrapping the two whose seeds were not idempotent against themselves, and pinned
by `tests/boundary-probes-are-rerunnable.test.ts`. Proved from nothing: a fresh
bootstrap of **349 migrations, 0 failed**, then **61 of 61 probes, three runs in
a row**.

### Three of them gate features that are already merged and live in the app

These shipped today (PRs #513 and #515) and their UI is deployed. Until the
tables exist, each page renders but does nothing — which is the honest failure
mode, not a silent one, because every read fails closed and says so.

| Migration | What it creates | What stays inert without it |
|---|---|---|
| `0282_marketing_recurring_ads.sql` | `marketing_recurring_ads`, `marketing_recurring_ad_runs`; widens `marketing_social_posts.platform` from six platforms to the nine `lib/social/capabilities.ts` declares | Super Admin → Marketing → Social → Recurring, and the `/api/cron/marketing-social` run loop (it queries a table that is not there and returns a 500 the cron dispatcher logs) |
| `0283_assistant_links.sql` | `assistant_links`, `assistant_link_events`; a column-level GRANT that withholds `token_hash` from `authenticated` | `/dashboard/assistants`, and both `/api/assistant` and `/api/assistant/alexa` — every request answers 401 because no token can resolve |
| `0284_library_books_podcasts.sql` | `library_feeds`, `library_items`, `library_progress` | `/dashboard/library` — subscribing, streaming, saved items and per-person progress |

Two details in these three are worth a reviewer's eye before they are applied,
because both are unusual for this repository and neither is exercised by the
CI migration replay in the way production would exercise it:

- **`0283` uses a column-level GRANT**, not just RLS: `revoke select ... from
  authenticated, anon` followed by `grant select (<named columns>)`. RLS is
  row-level and cannot withhold a column, and `token_hash` must never be
  readable by a family member even though it is a hash. Confirm PostgREST
  behaves as expected against the live schema — a client selecting `*` on a
  table with a partial column grant is the case to check.
- **`0284`'s uniqueness index is expression-based**:
  `(family_id, coalesce(feed_id::text, 'manual'), guid)`, so that hand-added
  books (which have no `feed_id`) do not all collide on NULL. The feed refresh
  upserts against it by name. ~~worth confirming on the live schema~~ —
  **confirmed broken, and fixed by `0285`.** Postgres cannot infer an
  `ON CONFLICT` column list from an expression index, so every feed ingest
  failed with `42P10` at planning time. `0285` adds a stored generated column
  and moves the index onto it; apply `0285` with `0284` (see below).

### `0295` closes the last of three self-approval forgeries — unapplied

Authored 2026-09-13 during the Pass A audit (finding **F21**) and **not
applied**: applying it needs the same credentialed operator as the two steps at
the top of this document, in the same order.

`reward_redemptions` shipped in `0028` with a single policy —
`FOR ALL … USING is_family_member(family_id) WITH CHECK is_family_member(family_id)`
— and no trigger. Both of its write paths are **direct browser writes** that
choose `status` and `decided_by` client-side:

| Path | Write |
|---|---|
| `components/modules/chores-module.tsx` → `redeem()` | insert, `status` = 'approved' when the client believes the member is a manager |
| `components/modules/rewards-module.tsx` → `requestReward()` | insert, same choice |
| `components/modules/rewards-module.tsx` → `decide()` | update, `status` straight from the caller |

The choice was the client's. A child calling PostgREST directly could insert a
redemption already marked `approved` with `decided_by` pointing at themselves,
or update one sitting in the queue — self-granting a reward no parent agreed to.

This is the **third** of three decision surfaces in the chores and rewards
economy. `0222` closed the submission forge and `0223` the assignment-status
forge; this is their sibling and the only one still open. Like them it **mints
no money** — the points economy is separate from the wallet, which is
manager-only under `0217` — so it is an accountability forgery rather than a
financial one.

Guarded: `approved`, `rejected`, `fulfilled`. Left to the member: `requested`
and `pending` (asking) and `cancelled` (withdrawing your own ask, which needs no
parent). No legitimate flow breaks: the only code that sets a guarded status is
a manager's own click in the two modules above, and the service role.

**Proven before it was written down.** `docs/audit/reward-redemption-decision-check.sql`
runs as a real `authenticated` session under RLS and asserts both directions —
child insert-as-approved, approve-from-queue and mark-fulfilled all blocked;
child request and cancel allowed; parent approve and fulfil allowed. It was run
against a local PG16 with the trigger present (passes) and absent (fails on the
first case). CI replays it against the fully bootstrapped schema on every pull
request, because `run-probes.sh` globs rather than lists.

Until it is applied, the forgery is live in production.

### `0285` repairs five upserts that could never have run

Reproduced by replaying all 300 migrations into a Postgres 16 and issuing the
exact statement PostgREST emits: all five raised `42P10`, and a control upsert
against a plain index succeeded.

| Table | The `ON CONFLICT` target | Why no index could satisfy it | What was broken |
|---|---|---|---|
| `calendar_events` | `(feed_id, external_uid)` | `uniq_calendar_events_feed_uid` is **partial** | every ICS / Google feed sync |
| `marketing_automation_runs` | `(workflow_id, subject_key)` | `uniq_mkt_runs_workflow_subject` is **partial** | automation run de-duplication |
| `family_inbox_messages` | `(channel, provider_ref)` | `uq_inbox_provider_ref` is **partial** | contact-centre inbox de-duplication |
| `library_items` | `(family_id, feed_id, guid)` | `uq_library_item_guid` is an **expression** index | every podcast feed ingest |
| `subscriptions` | `(family_id)` | there was **no unique index on `family_id` at all** | every `customer.subscription.*` Stripe webhook |

A partial unique index is inferable only when the statement repeats the index
predicate, and PostgREST has no syntax to emit one — so a bare column list can
never target it. For the first three the predicate was redundant anyway (a
default unique index already treats NULLs as distinct), so `0285` replaces each
with an equivalent total index: **the set of rows that conflict does not
change**. Verified in replay — feed events still collapse to one row, manual
events with a NULL `feed_id` still stay independent.

**This is the second time.** `0195` (above) fixed exactly this failure on
`dashboard_layouts` and its row already spells the rule out. The knowledge was
in this document and enforced nowhere, so it recurred five times. It is now a
check: `scripts/check-conflict-targets.mjs` runs against the real catalog in the
CI Database job, after the replay, and `scripts/audit-supabase-queries.mjs`
reports the same finding from the migration files on every pull request.

Two notes for whoever applies it:

- **`subscriptions` is attempted, not forced.** One row per family is an
  invariant the app already relies on (`use-billing-subscription.ts` reads it
  with `.maybeSingle()`, which errors on a second row), but a migration must not
  delete rows from a billing table to make an index fit. If any family holds two
  subscription rows the index is skipped and the migration raises a **warning**
  naming the count — watch for it in the apply output. The application does not
  depend on the index either way: the webhook now updates-then-inserts.
- **`library_items` gains a column.** `feed_key text generated always as
  (coalesce(feed_id::text, 'manual')) stored`. It is derived, never written by
  the app, and PostgREST will not accept a value for it. Apply `0285` together
  with `0284`, since the app now names `feed_key` as its conflict target.

### The remaining twenty-seven

`0255`-`0281` are listed here by number only, deliberately: this document's
existing rows carry verification evidence, and writing rows without it would
make the inventory look more complete than it is.

```
0255 0256 0257 0258 0259 0260 0261 0262 0263 0264 0265 0266 0267 0268 0269
0270 0271 0272 0273 0274 0275 0276 0277 0278 0279 0280 0281
```

`0272`, `0273` and `0275` already have full entries in the historical inventory
above. The others do not, and the honest summary is that this document stopped
being a complete picture at `0254`.


### `0300` takes the paywall out of the browser — unapplied

Authored 2026-09-15. **Not applied**, and it needs the same credentialed
operator as every step above, in the same order.

`lib/server/entitlement.ts` decides what a family may use from three facts: the
maximum plan across `active`/`trialing` rows in `subscriptions`, and
`families.trial_ends_at` and `families.closed_at`. All three were writable from
the browser with the public anon key.

`subs_manage` was `FOR ALL … USING is_family_admin(family_id) WITH CHECK
is_family_admin(family_id)`, and Supabase grants every table in `public` to
`authenticated`, so the policy was the only thing in the way and it agreed.
`handle_new_family()` seeds each new family with a `free`/`trialing` row, so the
row to edit is already there:

| Statement, as an ordinary signed-in parent | Result |
|---|---|
| `update subscriptions set plan='plus_annual', status='active' where family_id=…` | 1 row — `planLevel` 2, `effectiveLevel` 2, `locked` false |
| `update families set trial_ends_at=null where id=…` | 1 row — NULL is the GRANDFATHERED case, never locked |
| `insert into families (name, created_by, trial_ends_at) values (…, null)` | created grandfathered; the column carried a 5-day default, not a refusal |
| `update families set closed_at=null where id=…` | 1 row |
| `update billing_customers set customer_ref='cus_…' where family_id=…` | 1 row — and `/api/billing/portal` hands that value to Stripe |

Family+ in full, for nothing, without Stripe being contacted. None of it needs a
server action, so nothing in `app/api/billing/*` could have stopped it:
PostgREST is a first-class client and RLS is the only boundary it answers to.

`0300` drops both `FOR ALL` policies, revokes client DML on `subscriptions` and
`billing_customers`, and narrows the `families` grant to the columns the product
actually writes — `name`, `address`, `timezone`, `cover_url`, `avatar_url`. A
table-level grant cannot be narrowed by revoking one column, so the grant is
dropped and re-issued. Reads are untouched: `subs_select` and `billing_select`
stay, so the billing page still shows the plan.

No legitimate write is lost. Every write to `subscriptions` in the product
already used `createServiceClient()`; `billing_customers` had two upserts on the
user-scoped client and the same commit moves them to the service client, in
routes that already resolve the family from `requireUserContext()` and take the
customer id from Stripe's own response. Closing and reopening an account stay a
parent's decision through `app/(app)/account/actions.ts`, which already uses the
service client.

**Measured, not argued.** `docs/audit/entitlement-write-boundary-check.sql` runs
as a real `authenticated` session under RLS. Five of its assertions fail against
the previous schema, naming each statement above; all pass after `0300`; and it
asserts the other direction too — a parent can still rename their family and
still read their own plan, so a revoke that broke the product would not read as
a pass. Each attempt is judged on the row count as well as the refusal, because
an UPDATE that RLS filters to no visible row changes nothing and raises nothing.
CI replays it against the fully bootstrapped schema on every pull request.

Until it is applied, a signed-in parent can give their own family Family+ for
nothing, in one request, in production.


### `0301` decides who may address and rewrite a notification — unapplied

Authored 2026-09-15. **Not applied**, same credentialed operator as everything
above, same order.

`notifications` is not an in-app list. The cron reads it with the service role
and turns each row into an email from Bubaly's own sender
(`lib/server/notification-emails.ts`) and a device push (`lib/server/push.ts`).
Its write policies were written for a list.

`notif_insert` checked only `is_family_member(family_id)`; `user_id` was a plain
FK to `auth.users` with no family constraint. The email cron selects on
`sent_at is null`, `user_id is not null` and `send_at <= now()` — **no family
filter** — so the `family_id` a row claims never reaches the delivery decision.
Measured as a CHILD of one family, with a control proving a non-member is
refused the same statement:

| Statement | Result |
|---|---|
| `insert into notifications (family_id, user_id, …) values (<my family>, <a user in ANOTHER family>, …)` | 1 row, matching the cron's selection exactly |
| `update notifications set title='Rent is CANCELLED this month', body='— Bubaly' where user_id is null` | 1 row — any member rewrites a notice the product generated |
| `update notifications set sent_at=null, pushed_at=null where user_id=<me>` | 1 row — the stamps are the only thing making delivery once-only |

`notif_update` had a `USING` clause and no `WITH CHECK`, so Postgres reused
`USING` as the new-row test, and its second branch is the family-wide row.

`0301` pins the recipient — `user_id` must be NULL or an **active member of the
row's own family**, which is exactly what `resolveRecipients` already builds —
and narrows the table's UPDATE grant to `is_read`, the only column the browser
writes (`components/modules/notifications-module.tsx`). `sent_at` and
`pushed_at` are stamped by the cron under the service role. Both rewrite and
re-delivery close together, without touching who may mark a notice read.

**Not closed, and stated rather than implied.** A member can still file a
notification with an arbitrary title and body for someone in their **own**
family, which the cron will email from Bubaly's sender. That cannot be decided
at the RLS layer: the legitimate paths look identical — the AI notify tool, the
trip-disruption report and the geofence alert all insert member-authored text
through the caller's own session. Closing it means routing every `notify()`
write through the service client, which touches the AI run executor, and that is
a change to make deliberately rather than as a rider.

**Measured, not argued.** `docs/audit/notification-authorship-check.sql` runs as
a real `authenticated` child session under RLS. Its three attack assertions fail
against the previous schema, naming each statement; all pass after `0301`; and
it asserts the other direction too — marking read, addressing an in-family
recipient, and filing the family-wide row all still work, so a revoke that broke
the product would not read as a pass. CI replays it on every pull request.


### `0302` keeps one live system policy per family, per name — unapplied

Authored 2026-09-15. **Not applied**, same credentialed operator as everything
above, same order.

`trust_policies` had exactly one unique index: the primary key on `id`.
`setConciergeAutopilotAction` is a check-then-insert over
`(family_id, name='Concierge autopilot')`, and it did not destructure the read
error. That is what made this self-worsening rather than merely racy. Measured
on a replayed database:

| Step | Result |
|---|---|
| insert two rows, same name, effects `allow` and `deny`, both priority 10 | accepted — no constraint objects |
| the single-row read the action performs | matches 2 rows, which PostgREST rejects |

With the error discarded, `existing?.id` is undefined and the action takes its
INSERT branch — adding a **third** row. Every later change to the dial adds
another. `components/concierge/autopilot-panel.tsx` read the same row the same
way, checked only the run feed's error, and rendered `dialLevel(undefined)`:
the default. A parent's control over whether Bubaly executes accepted plans on
its own silently stopped taking effect and stopped reporting its own state.

**What is not claimed.** Which duplicate governs is undefined by contract —
`lib/trust/engine.ts` sorts by `priority` alone and `loadTrustInputs` issued no
`ORDER BY` — but the order was **not observed to flip** in this harness (an
index scan served both reads), so no such claim is made. The ordering is fixed
anyway, because which policy governs should not depend on a query plan.

`0302` adds a partial unique index on `(family_id, name) where is_system and
enabled`, scoped to `is_system` so a family's own hand-written policies may
still share a name across domains. The repair **disables** superseded rows
rather than deleting them: `loadTrustInputs` filters `enabled = true`, so a
disabled row leaves the engine at once, and no household loses a row to make an
index fit. The survivor in each group is the most recently updated — the
parent's latest intent. A replay disables nothing.

The action now checks its read error and treats a racing `23505` as "someone
else created it, apply my level over it". The panel's read is narrowed to the
one live row the index permits, which is what stops the wrong level rendering;
its error is logged rather than swallowed, and it still falls back to the
default rather than saying "unknown", because saying so needs copy in eleven
languages and inventing those is worse than the gap it closes.

**Measured, not argued.** `docs/audit/system-policy-uniqueness-check.sql`
asserts the refusal, that a superseded row can still be kept alongside the live
one, that the engine sees exactly one, that the index does **not** reach a
family's own policies, and that the repair keeps the latest intent. Its first
assertion fails against the previous schema, naming the count. CI replays it on
every pull request.


### `0303` closes the document vault's second half — unapplied

`0266` closed the vault in two places. The ROW half works: a child cannot see a
sensitive document, so they cannot learn its `storage_path`. The BYTES half was
meant to hold the line anyway — its own comment says "a path learned before
today (or guessed) still does not open the file" — and it did not.

All three of its `storage.objects` policies guard with
`not exists (select 1 from public.documents d where d.storage_path = ...)`.
A policy expression is evaluated as the CALLING user, so that read of
`public.documents` is itself subject to `documents_select`, the very policy that
hides sensitive rows from a child. The child cannot see the row, the subquery
finds nothing, `not exists` is TRUE, and the guard admits exactly the object it
exists to refuse. The two halves are the same predicate pointed in opposite
directions: the stricter the row half gets, the wider this opens.

**Measured, not argued.** `docs/audit/document-bytes-boundary-check.sql` runs
against a replayed database with every migration applied, acting as a child of
the family, and judges on ROW COUNTS rather than on whether an error was raised
— an UPDATE or DELETE matching no visible row changes nothing and raises
nothing, so an exception-only assertion would pass while the bytes walked out.
Both controls pass first: the child cannot see the document row, and CAN see an
ordinary object, so the bucket is not simply shut. Against the current
production schema the child then **read**, **renamed** and **deleted** the
storage object for a sensitive document — one row each time. A family's passport
scan, downloadable and destroyable by someone who was never allowed to know it
existed.

`0303` asks the question with the row visible: a SECURITY DEFINER
`public.document_object_is_restricted(text)` reads `public.documents` as its
owner, so the lookup no longer depends on the caller being allowed to see what
it is looking up. It still answers about the CALLER — `can_manage_family`
resolves `auth.uid()` inside, which SECURITY DEFINER does not change — and it
returns a boolean and nothing else, so it cannot become a way to read the vault
it protects. The UPDATE policy gains the explicit `with check` its row-level
sibling already documents.

Until this is applied, production carries the breach as measured above.

### `0304` guards the fourth and fifth decision surfaces — unapplied

`0295` closed `reward_redemptions` and called itself "the last of the three
decision surfaces to be guarded" (after `0222`'s chore submissions and `0223`'s
chore assignments). It was not the last. Two tables carry the same shape — a
`status` defaulting to pending, a `decided_by`, a `decided_at`, and an INSERT
policy open to any family member — and neither was guarded:

    public.economy_redemptions   insert policy: is_family_member(family_id)
    public.invest_orders         insert policy: is_family_member(family_id)

Their siblings constrain the same insert to the undecided state
(`parent_approvals_insert` requires `status = 'pending'` and `decided_by is
null`; `approval_requests_insert` likewise). These two constrain nothing.

**Measured, not argued.** `docs/audit/economy-invest-decision-check.sql` runs
on a replayed database with every migration applied, acting as a child of the
family, and judges on row counts as well as refusals — an insert blocked by
nothing simply lands, and an exception-only assertion would report a boundary
that is not there. It asserts membership and non-management before measuring,
so a probe acting as a stranger cannot pass vacuously. Against the current
production schema the child inserted **an approved `economy_redemptions` row**
and **a filled `invest_orders` row**, one each, with `decided_by` naming a
parent who never saw them.

What it costs differs between the two, and the difference is worth stating:

* `economy_redemptions` — the debit lives in `economy_decide_redemption`, whose
  own comment is "Approval debits the ledger". A row inserted already-approved
  never goes through it, so the reward is recorded as granted and the tokens
  are never taken. The points economy is separate from the wallet (`0217` keeps
  that manager-only), so no money is minted — but a reward is taken for free.
* `invest_orders` — `invest_decide_order` is what moves the wallet and writes
  the holding, so a forged `filled` creates neither. It is an accountability
  forgery rather than a transfer.

In BOTH cases the forgery cannot be corrected through the product: each RPC
begins by refusing a row it did not find pending (`if v_redemption.status <>
'pending' then return 'already_decided'`, and the same line in
`invest_decide_order`), so a parent who notices can neither approve nor reject
it. The row is stuck in the state the child chose.

`0304` mirrors `0295` exactly — the trusted server and family managers pass, a
plain member setting a decision status is refused with `42501` — as a shared
`public.decision_status_guard()` taking its guarded statuses as a trigger
argument, so the three tables share one implementation. Asking (`requested`,
`pending`) stays open, which the probe asserts as a positive control alongside
a manager still being able to decide.

Until this is applied, production carries both forgeries as measured above.

### `0305` prices a chore the way it decides one — unapplied

`0223` guards the chore-assignment STATUS: a child cannot move their own
assignment into `approved` or `rejected`, and that holds. It says nothing about
the two columns that record what the approval was WORTH:

    chore_assignments.points_awarded
    chore_assignments.cash_awarded_cents

A child may legitimately tick their own chore `done` — a chore needing no
approval is theirs to close — and `done` is not a guarded status, so both
amounts could be written in that same statement.

**Measured, not argued.** `docs/audit/chore-award-amount-check.sql`, acting as
a child on a replayed database with every migration applied, with the positive
control passing first (ticking the chore `done` still works):

    update … set points_awarded = 9999                        -> 1 row
    update … set cash_awarded_cents = 500000                  -> 1 row
    update … set status='done', both amounts                  -> 1 row
    insert … carrying its own amounts                         -> 1 row
    displayed points total afterwards                         -> 19,998

The two columns differ in what they reach, and the difference is the point:

* `points_awarded` — the SPENDABLE balance counts only `approved` rows
  (`lib/rewards/points.ts` skips anything else) and a real approval overwrites
  the column server-side, so this mints nothing spendable. It inflates every
  DISPLAY that counts `done`: the kids page, the per-member standings in
  `lib/chores/dashboard.ts`, the 30-day figure on the profile, and the chore
  numbers fed to a model in `lib/ai/insights.ts`.
* `cash_awarded_cents` — read by a PAYOUT. `payChoreRewardAction` credits a
  child's wallet with `assignment.cash_awarded_cents ?? chore.cash_cents`. That
  action is manager-gated and idempotent per assignment, and the chores board
  hides its Pay button while the column is truthy
  (`canPay = … && !a.cash_awarded_cents`), so the ordinary click path does not
  currently pay a forged amount. **That is an accident of a condition written
  for idempotency, not a boundary.** A number a child wrote is trusted by a
  money path, and a server action is directly invocable; the day that display
  rule changes, the mitigation is gone.

`0305` extends `0223`'s own trigger in place rather than adding a second one, so
there is one guard on this table and one place to read what it allows: the
trusted server and family managers may set the amounts, a plain member may not.
Ticking a chore `done` without touching them passes exactly as before, which the
probe asserts as a positive control alongside a manager still being able to
approve and award.

Until this is applied, production carries the forgery as measured above.

### `0306` guards two money instructions the sweeps' lists missed — unapplied

`0254` added restrictive manager guards to the money tables and `0275` swept
the stray permissive policies off them "by shape rather than by name", because
"the previous three attempts each fixed the instance and left the class open".
Both enumerate the tables they cover, and a hardcoded list is the very thing
`0275`'s header warns about. Two tables that move real money are not on it.

**`allowance_rules`** has one policy — `Members manage allowance_rules FOR ALL …
is_family_member` — no role check, no restrictive guard. The nightly cron reads
it and calls `creditChildWallet(…, amountCents: rule.amount_cents)`. The row is
not a record of a payment; it is the reason one happens, on a schedule, with
nobody in the loop.

Measured, acting as a child with both controls passing: the child **created an
allowance rule of 100,000 cents a week pointing at their own wallet**, and
**raised an existing one**. The next cron run pays it. Nothing legitimate
breaks — both writers in the product (`saveAllowanceRuleAction`,
`toggleAllowanceRuleAction`) already refuse a non-manager in application code;
this only makes the database agree with the rule the application states, which
is what matters for anyone calling PostgREST directly.

**`invest_orders`** — `invest_decide_order` debits the wallet with the order's
stored `amount_cents` and credits its stored `shares`, checking neither against
the other nor against the asset. Measured: the child **priced their own order
below the asset** and **bought 1,000 shares for one cent**.

The invest guard is CONSISTENCY, not authorship, because authorship is not the
problem: `placeInvestOrderAction` legitimately inserts as the child and already
derives both numbers server-side (`price_cents: asset.price_cents`,
`amount = orderAmountCents(shares, asset.price_cents)`). Requiring the stored
economics to match the asset refuses the forged insert and lets the real one
through — asserted as a positive control, alongside a manager still being able
to set an allowance.

Until this is applied, production carries both as measured above.

### `0307` guards the chore's own price, which `0305` did not reach — unapplied

`0305` closed `chore_assignments.cash_awarded_cents`, the override a manager
writes at approval. The payout reads that column with a fallback:

```
app/(app)/wallet/actions.ts:206
  const amount = assignment.cash_awarded_cents ?? chore?.cash_cents ?? 0;
```

An ordinary chore carries no override, so the number a parent's Pay click
credits is `chores.cash_cents` — and `chores` has four permissive policies whose
entire condition is `is_family_member(family_id)`.

This is worse than the column `0305` fixed, not the same. There, the chores
board's `canPay = … && !a.cash_awarded_cents` happened to hide the Pay button
once the column was set, so the ordinary click path did not pay a forged amount.
Here the button's condition is
`manager && done && (a.chore?.cash_cents ?? 0) > 0 && !a.cash_awarded_cents`
(`components/modules/chores-module.tsx:554`) — exactly the state a child can
manufacture: create the chore, price it, assign it to yourself, tick it done.
The parent is then shown "Pay $5,000.00" on a chore their child wrote and
priced. No accident stands in the way this time; this is the happy path.

Measured, acting as a child with both positive controls passing: the child
**created a chore paying 500,000 cents**, **raised a manager's chore from 500 to
500,000**, set its cash range, and **re-priced it in points**. Five breaches,
`docs/audit/chore-price-check.sql`.

Cash is manager-only to set or change; points are guarded on CHANGE only, so a
member may still create a chore carrying points — that is the assistant path
(`lib/services/tasks/index.ts` inserts `points: input.points ?? 10` through the
calling user's client), and a guard on INSERT would have closed a working
feature rather than a hole. Points reach a balance only through an approval a
manager makes with the number in front of them, and `0305` already owns
`points_awarded`.

Shipped alongside it, and live independently of the ledger: `createChoreAction`
— whose own comment reads "Parent creates a chore" — carried no manager check,
unlike the two actions beside it in the same file. It now refuses a submission
that carries pricing from a non-manager.

Until this is applied, production carries the forgery as measured above.

### `0308` puts the reward catalogue back in a manager's hands — unapplied

`rewards` is written **straight from the browser**:
`components/modules/rewards-module.tsx` calls
`sb.from('rewards').insert/update/delete` with the viewer's own JWT, with no
server action in between. The only thing standing between a child and the
family's reward catalogue is `canManage = isManager(role)` deciding whether a
button renders (lines 146, 233, 251). A hidden button is not a boundary; the
table's policies are `is_family_member(family_id)` and nothing else.

Measured, acting as a child with the positive control passing: the child
**re-priced "New bike" from 5000 points to 5**, **added a reward costing
nothing**, **deleted a reward the parent had set up**, and **requested a
5000-point reward for 1 point**. Five breaches,
`docs/audit/reward-catalogue-price-check.sql`.

`requestRedemptionAction` copies `rewards.cost_points` into the redemption
server-side, so re-pricing the shelf re-prices the ticket a parent is asked to
approve — the queue shows a 5-point request for the bike. Restrictive manager
guards close that.

The second half is `reward_redemptions.cost_points`. That table has one policy
(`Members can manage … FOR ALL … is_family_member`) and `0295`'s trigger guards
the **decision** on it, not the amount — so a direct insert could name its own
price without touching the shelf at all, exactly as `invest_orders` could before
`0306`. As there, the guard is consistency rather than authorship: a child
legitimately requests a reward and the action already derives the cost
server-side, so requiring the ticket to carry the shelf's price refuses the
forged insert and leaves the real one untouched. A manager-only rule there would
stop a child asking for a reward at all.

`lib/rewards/points.ts` deducts `cost_points` at `approved` and `fulfilled`, so
both numbers are the spendable balance the whole chores economy settles in — the
ledger `0222`, `0223`, `0295` and `0305` exist to keep honest.

Until this is applied, production carries all five as measured above.

### `0309` puts the prescription back in a manager's hands — unapplied

`components/modules/medications-module.tsx` declares `canEdit = isManager(role)`
and then writes `medications` and `medication_schedules` **straight from the
browser** with the viewer's own JWT (lines 205, 216, 223, 236, 251). There is no
server action in between; `canEdit` only decides whether a button renders (284,
368, 399, 419).

Its neighbours in the same area *are* enforced — `medical_profiles`,
`health_providers` and `insurance_policies` each carry three manager-checked
write policies. The three medication tables carry none.

What these columns reach is not a display. `lib/server/notifications.ts` reads
`medications.{name,dosage,member_id,is_active}` and
`medication_schedules.{time_of_day,days_of_week,starts_on,ends_on}` to raise the
family's "dose due today" reminder, so these rows decide **what a parent is told
to administer and when** — and `is_active = false` drops the medication from
that read entirely, so nobody is told at all.
`app/api/ai/health/coach/route.ts` feeds `dosage` and `instructions` to a model
as fact.

Measured, acting as a child with both controls passing: the child **changed
their own prescribed dosage from 10 mg to 40 mg**, **rewrote the instructions**,
**deactivated the medication so the reminder stops**, **moved the dosing
schedule to 23:59 one day a week**, and **deleted a schedule and a medication
outright**. Eight breaches,
`docs/audit/medication-record-boundary-check.sql`.

`medication_doses` — the "I took it" tick — is deliberately left writable by any
member, and the probe asserts that as a positive control: the module leaves dose
logging ungated for everyone (lines 166-172), exactly as a child may tick their
own chore done.

Until this is applied, production carries all six as measured above.

### `0310` enforces four more UI-only manager gates — unapplied

`0308` and `0309` each closed one instance of a shape found by sweeping every
`'use client'` component that writes a table and cross-checking the table's
policies against the gate the component claims. This closes the rest of that
set. Each module declares `canEdit = isManager(role)` and then writes its table
**straight from the browser** with the viewer's own JWT:

| module | table | where the gate is |
| --- | --- | --- |
| `rides-module.tsx` | `rides` | add/edit/delete/mark-completed, all inside `canEdit` (247) |
| `renewals-module.tsx` | `renewals` | add/edit/delete/mark-renewed (210) |
| `signups-module.tsx` | `opportunities` | add/edit/delete/mark-registered (235) |
| `trips-module.tsx` | `trips` | add/edit/delete (223) |
| | `trip_items` | add (255), remove (277) |

None carried a manager-checked or restrictive write policy. Measured, acting as
a child with both controls passing: the child **rescheduled and cancelled a
ride**, **deleted a renewal reminder**, **registered the family for a signup**,
**changed the family trip's destination and dates**, and **rewrote, added and
deleted trip items**. Nine breaches,
`docs/audit/ui-only-manager-gate-check.sql`.

These reach no money, payout, prescription or credential — which is why they are
one migration behind `0307`-`0309` rather than folded in with them. What they
reach is a family coordinating: a cancelled ride nobody drives to, a renewal
reminder that never fires again.

**`trip_items` is not a straight manager table.** Its done-tick, `toggleItem` at
line 267, sits *outside* `canEdit`: any member may check a packing item off, and
a blanket guard would have closed that. So INSERT and DELETE are manager-only and
UPDATE is guarded **by column** — `is_done` is anyone's, the item's content is a
manager's. The probe asserts the tick as a positive control for exactly this
reason.

Nothing legitimate breaks: the modules already refuse a non-manager everything
guarded here, so this only makes the database agree with the rule the application
states — which is what matters for anyone calling PostgREST directly.

Until this is applied, production carries all nine as measured above.

### `0311` keeps a row's references inside its own family — unapplied

Every family-scoped INSERT policy in this schema checks the row's **own**
`family_id` and nothing else, and the foreign keys beside them name `parent(id)`
alone, because that is the parent's primary key. So a member may write a row
carrying *their* `family_id` and a reference into *somebody else's* family, and
both the policy and the constraint are satisfied.

The repo already knows the class — `lib/services/tasks/index.ts` guards one
instance by hand:

> "Confirm the chore belongs to this family before writing an assignment that
> would otherwise carry a foreign family's chore_id under our family_id."

Application code is not a boundary for anyone calling PostgREST. Measured,
acting as a manager of family A who is not a member of family B, all three
landed: a chore assignment under A **pointing at B's chore**, one **assigned to
B's member**, and an allowance rule under A **pointing at B's child wallet**.
Five breaches counting the re-point and the integrity check,
`docs/audit/cross-family-reference-check.sql`.

**Reads were never the hole**, and the probe asserts that in both directions: A
still cannot `SELECT` B's chore, with or without the guard. What this reaches is
the code that *acts* on the reference.

#### The half that is live on merge

The nightly cron credits `rule.child_wallet_id`. `creditChildWallet` resolves
buckets by `(family_id, child_wallet_id)`, so a foreign wallet matches none and
the credit fails "not fully provisioned" — it does **not** pay another family.
The damage was what the route did with that failure:

```ts
if (!res.ok) { …rollback…; throw new Error(`Allowance credit failed: ${res.error}`); }
```

The outer catch turned that into a 500. Because the rollback restores
`next_run_on`, the same rule was due again the next night and threw at the same
point — and the rules are read `.order('id')`, so every rule after it was never
reached. **One row stopped allowances for every family after it, permanently**,
with nothing in the response naming the cause. Reaching that state is ordinary:
any wallet missing a bucket does it, no cross-family reference required.

The route now counts the failure, logs it, leaves the rule retryable and returns
502 — the contract the repo's other four batch crons already follow, and which
`tests/cron-batch-failure-status.test.ts` already pinned for them. The money one
simply was not on its list.

The **schedule-claim** error in the same loop (`if (scheduleError) throw
scheduleError;`) was the other half of the identical defect and was missed by the
first pass of this fix. A scan of all 24 cron routes for a `throw` inside a
per-item loop found it — `wallet-allowance` was the only route in the repo with
one, and it had two. Nothing is written when the claim fails, so that rule stays
due and retries on its own; it now takes the same isolated path instead of ending
the run. `if (subscriptionsError) throw subscriptionsError;` is deliberately left
alone: it sits *before* the loop, and if plan gating cannot be read then every
rule would be mis-gated, so failing the run is correct there. `wallet-allowance` is now on it, and
`tests/allowance-cron-isolates-one-bad-rule.test.ts` asserts the behaviour
itself: the rule ordered *after* the failing one is paid. That test was
calibrated against the old route — three of its four cases fail there.

`tests/cron-wallet-allowance-persistence.test.ts` asserted the `throw` as its
proxy for "the failure is not swallowed". The assertion was retargeted rather
than deleted: the failure must still be recorded and surfaced, it just must not
end the run.

#### Scope

Deliberately narrow — the three references measured above, guarded by trigger.
A composite foreign key would need a `(family_id, id)` unique constraint on every
parent table and a rewrite of **454** constraints; that is a schema project for
when the ledger is healthy, not a boundary fix. The shared
`public.reference_shares_family()` helper takes the column and parent table as
trigger arguments, so the next reference costs one line — which is what `0275`'s
header asks for, "by shape rather than by name".

Each wired reference is **validated where it is wired**, because the failure mode
of a mis-wired one is quiet in exactly the place it matters. The helper
early-returns for the trusted server, so a parent table with no `family_id`
column installs happily during a migration replay — which runs with no JWT, so
`auth.uid()` is null and the guard never reaches its query — and then raises
`42703` on **every authenticated write** to that table in production. Measured
both ways: as `postgres` the mis-wired insert succeeds silently, as an
authenticated user it fails `42703`. The wiring loop now asserts that the child
has `family_id` and the named column and that the parent has `family_id`, so the
mistake fails during replay, where CI catches it.

Until this is applied, production carries the cross-family writes as measured
above. The allowance-run outage is fixed in the route and takes effect on merge.

### The manual allowance run could pay twice — fixed in the app, live on merge

`tests/allowance-cron-idempotency.test.ts` locks the nightly cron's schedule
claim so it *"can't regress to a blind (double-crediting) update"*. The manual
**Run due allowances** button — `runDueAllowancesAction` in
`app/(app)/wallet/actions.ts` — is the sibling path that test does not cover, and
it was exactly that blind update:

```ts
.update({ next_run_on: next, last_run_on: today })
.eq('id', rule.id).eq('family_id', familyId).select('id').single()
```

No `.lte('next_run_on', today)` predicate, so the update always matched. Both
paths select due rules the same way, so two overlapping runs — a double-click, or
a click racing the cron, whose own claim *is* predicated — both read the rule as
due, both advanced it, and **both credited the child's wallet**.

The claim now carries the predicate and reads with `.maybeSingle()`, and a rule
that matched no row is skipped rather than treated as an error — the cron's
pattern exactly. `tests/manual-allowance-run-claims-like-the-cron.test.ts`
asserts it and was calibrated against the old code, where three of its four cases
fail.

`tests/wallet-allowance-persistence.test.ts` pinned the old statement verbatim,
including `.single()`. Its intent — the advance is checked before the credit and
rolled back if the credit fails — is kept and strengthened rather than deleted:
it is now a claim.

This needs no migration and takes effect on merge.

### `0312` makes the sensitive-document rule match what people type — unapplied

`documents.category` is a **free-text folder name** the person types
(`components/modules/documents-module.tsx` sets
`category: form.category.trim() || 'general'`), and that upload path never sets
`is_secure`. So for anything filed through Documents, the category *is* the
whole boundary.

`0266`'s classifier tested **exact membership** of a seventeen-word list.
Measured on a replayed database against the folder names a parent actually
types:

| filed as | sensitive? |
| --- | --- |
| `medical` | yes |
| **`Medical Records`** | **no** |
| **`Tax Returns`** | **no** |
| **`Bank Statements`** | **no** |
| **`Passports & IDs`** | **no** |
| **`Wills & Estate`** | **no** |
| **`Health Insurance`** | **no** |

The last two show it was a matching bug rather than a vocabulary gap: every word
in them was already on the list. A plural or a second word was enough to turn
the guard off.

This reaches further than one predicate. `documents_select/insert/update/delete`
(`0266`) and `document_object_is_restricted` (`0303`, the storage-bytes guard)
all decide through this function — so a passport scan filed under "Passports &
IDs" was readable by every child in the family, **bytes included**, which is
exactly what `0303` was written to stop.

Measured consequence, acting as a child with both controls passing: **12
assertions failed** under the old rule, including *"a child can read 11
documents filed under sensitive folder names"*. Zero after `0312`.
`docs/audit/document-category-classifier-check.sql`.

**The change.** Match per **word** rather than on the whole string: lowercase,
split on non-alphanumerics, test each word against the list, also trying it with
one trailing `s` removed. Stripping the `s` is what lets "Wills" reach "will";
doing it on *words* rather than substrings is what keeps "Kids Art", "Videos"
and "Ideas" ordinary — a substring match on the bare `id` would have hidden all
three from the family that filed them. A short phrase list carries what no
single word does, and the vocabulary gains the terms a family vault obviously
holds.

Over-classification is the safe direction and is chosen deliberately: a gym
membership filed under "Health Club" becoming adults-only is a smaller harm than
a child reading a diagnosis.

It remains a list, and a list is what let this through. What changed is that it
now matches the language people write in.

**A test that was guarding a ghost.** `tests/document-vault-boundary.test.ts`
held the SQL and TypeScript copies in parity by reading
`supabase/migrations/0266_…sql` *by name*. The moment a newer migration
redefined the function, it would have compared TypeScript against a definition
the database had already replaced. It now resolves the newest migration that
defines the classifier, and asserts the phrase list too.

Until this is applied, production carries the classifier gap as measured above.

### `0313` keeps the meal-plan grocery RPC inside one family — unapplied

`public.grocery_from_meal_plan(p_family_id, p_from, p_to, p_list_id)` from
`0005` is `SECURITY DEFINER` and granted `execute` to `authenticated`. It
checked `is_family_member(p_family_id)` on the way in and then trusted
everything else it was handed.

**The join.** `join public.meals m on m.id = mp.meal_id` — the `where` scoped
the *plan*, nothing scoped the *meal*. `0311` established that a member may
write a row carrying their own `family_id` beside a reference into another
family, so a `meal_plans` row planted under family A pointing at family B's
meal made the RPC copy B's ingredient names onto A's own grocery list, where A
can read them. Measured on a replayed database, acting as a parent of A who is
not a member of B and who provably cannot `select` B's meals:

```
control: A member of B?                     f
control: rows A can SELECT from B's meals:  0
meal_plan under A pointing at B's meal:     1 row
items A can now READ on their own list:     2 -> PRIVATE-kosher-brisket,
                                                 PRIVATE-insulin-syringes
```

Ingredient lists carry religious practice, allergies and medical supplies.

`0311`'s own header said of this class: *"Reads still hold — A cannot SELECT
B's chore, so this is not a read leak. What it reaches is the code that ACTS on
the reference."* This function is that code, and acting on the reference made
it a read leak after all. A `SECURITY DEFINER` routine is where a plantable
reference stops being harmless, because it is the one place RLS is not looking.

**The list.** `p_list_id` was used as given, so rows landed on another family's
list (measured: rows carrying A's `family_id` sitting on B's list). B cannot
see them — `grocery_items` RLS is family-scoped — so this is corruption rather
than an injection B would read.

`0313` fixes both levels: the function validates every id it is handed, and
`meal_plans.meal_id → meals` and `grocery_items.list_id → grocery_lists` join
`0311`'s validated trigger loop, which `0311` said would cost one line each.

Held by `docs/audit/meal-plan-grocery-boundary-check.sql`: four assertions
failed before, none after, with both controls — A's own meal plan still fills
A's own list, and A can still add to it — passing in both directions.

Until this is applied, production carries both holes as measured above.

### `0314` makes circle join codes typeable — unapplied

`marketplace_create_circle` builds the 8-character code a family shares with
the neighbours they lend things to, and says what it is for:

```sql
-- 8-char human-friendly code (no 0/O/1/I), retried on the rare collision.
v_code := upper(substr(translate(
  encode(gen_random_bytes(8), 'base64'), '0O1Il+/=', 'ABCDEFGH'), 1, 8));
```

`translate` runs **before** `upper`, and the from-set names only the uppercase
`O` and `I`. base64 emits lowercase letters too, so a lowercase `o` or `i`
passes through untouched and `upper()` turns it back into exactly the character
the line exists to remove.

Measured over 20,000 generated codes:

```
codes containing 0 or 1 : 0        (the digits really are excluded)
codes containing O or I : 4,568    -- 22.8%

OWSBVEFD   YYEQDIBA   THOLKTVA   TNEIEAWB
```

The asymmetry is what makes it a dead end rather than a coin flip: because a
stored code can never contain a digit `0` or `1`, a parent who reads
`OWSBVEFD` off a screen and types a zero gets *"no circle with that code"*
every time, with nothing telling them they are one character away.

`0314` fixes both halves. The generator's from-set now names both cases of
every ambiguous letter — the alphabet becomes
`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, verified over 50,000 codes with zero `0`,
`1`, `O` or `I`. And the lookup reads a typed `0` as `O` and a typed `1` as
`I`, which is unconditionally safe *because* no stored code contains those
digits — so the 22.8% of codes already issued stay joinable rather than being
rotated out from under the families who wrote them down.

`lib/marketplace/community.ts` carries the browser-side copy of the same
normalisation and was updated to match; the two are pinned to each other in
`tests/marketplace-community.test.ts`, which reads the rule out of this
migration by name rather than restating it.

Held by `docs/audit/circle-join-code-check.sql`: three assertions failed
before, none after, with the controls — an unknown code is still rejected, and
a member of one family still cannot join on behalf of another — passing in
both directions.

Until this is applied, production keeps minting codes that one family in four
cannot read aloud.

### `0315` sells one item once — unapplied

`marketplace_accept_offer` is `SECURITY DEFINER` and checked two things: that
the caller owns the listing, and that the **offer** is still open.

```sql
if v_offer.status <> 'open' then raise exception 'Offer is no longer open'; end if;
```

It never checked the **listing**. The guard was on the piece of paper, not on
the thing being sold.

Nothing stops a second offer against a claimed listing — `marketplace_offers_insert`
requires only family membership and that the offer is made in the member's own
name — and a backup offer is a reasonable thing for a family to make. Accepting
one, though, sold the item twice. Measured on a replayed database with **no
concurrency at all**, acting as the listing's own owner:

```
accepted buyer one -> listing=claimed, orders=1
buyer two could place an offer on a CLAIMED listing: t
accepted buyer two -> listing=claimed, orders=2
                      (Buyer one @40, Buyer two @45)
```

Two confirmed orders for one balance bike, two families each told it is theirs,
and `claimed_by` silently rewritten from the first buyer to the second while the
first keeps a confirmed order. `marketplace_orders` carries no unique index on
`listing_id`, so the schema does not catch it either.

`0315` puts the precondition **in the UPDATE** that claims the listing rather
than in an `if` above it. An `if` would fix only the sequential case; carrying
the condition in the write makes the row lock do the work, so two genuinely
concurrent accepts serialise and the second matches zero rows. Same shape as
the allowance rule the cron re-credited and the social target that published
twice: the write that is supposed to be the claim has to be the thing that is
exclusive.

Offers are deliberately left alone — a family may still register interest in
something already claimed; what changes is that accepting it cannot sell the
item a second time. That is asserted as a control, so the fix is not quietly
widened.

Held by `docs/audit/listing-claimed-once-check.sql`: two assertions failed
before, none after, with three controls — the first sale still works, a backup
offer is still accepted, and a different available listing still sells — passing
in both directions.

Until this is applied, production can sell one item to two families.

### `0316` pays a chore once — unapplied

`payChoreRewardAction` states the invariant in its own comment:

```ts
// Already paid? (one wallet credit per assignment)
const { data: existing } = await supabase.from('wallet_transactions').select('id')
  .eq('family_id', familyId).eq('related_type', 'chore_assignments').eq('related_id', assignment.id).limit(1);
if ((existing ?? []).length > 0) return { ok: false, error: '…already paid' };
```

and then enforced it with a SELECT followed by an INSERT. Nothing in the schema
backed it — `wallet_transactions` carried no unique index on those columns at
all. Two "Pay" clicks arriving together both read zero rows and both credited
the child's wallet. Real money, minted twice.

**The obvious key is wrong twice over**, and both were found by reading the
writers rather than the guard:

1. `related_type = 'allowance_rules'` is **recurring** — a rule credits every
   week carrying the same `related_id`. A unique index on
   `(family_id, related_type, related_id)` would break allowances on the second
   payment.
2. `creditChildWallet` writes **one row per bucket** for a single credit, all
   sharing `related_id`. Measured, for a 4,000¢ payout under the default
   40/40/10/10 split:

   ```
   parts: {"spend":1600,"save":1600,"give":400,"invest":400}
   ledger rows written: 4
   ```

   So even scoped to `chore_assignments`, a three-column index would reject the
   **first** payout, not the second.

`0316` therefore creates a partial unique index on
`(family_id, related_id, bucket_id)` where `related_type = 'chore_assignments'`.
The rows of one payout go in as a single multi-row INSERT, so a second payout
collides on its first bucket and the whole statement is refused — there is no
half-credited wallet. The migration counts pre-existing violations first and
raises with the count rather than repairing a money ledger on its own; on a
replay from zero there are none.

`creditChildWallet` now returns `duplicate: true` for a `23505`, and
`payChoreRewardAction` reports it with the same "already paid" message its own
read uses, so the loser of the race sees that rather than a constraint name.

Held by `docs/audit/chore-paid-once-check.sql`: two assertions failed before,
none after, with four controls passing in both directions — the first
multi-bucket payout still lands, a different assignment still pays, **a weekly
allowance still credits the same rule repeatedly**, and `spend_request` debits
carrying no `related_id` are untouched. The middle two are the ones that would
have caught the wrong index.

Until this is applied, production can pay one chore twice.

### `0317` makes the listing state machine decide from a locked row — unapplied

`marketplace_set_listing_status` is the seller's state machine: withdraw,
complete, relist, mark pending. It read the listing with **no lock** and wrote
with **no predicate**, so the transition was judged against a row another
transaction may already have changed.

Of the twenty-two `SECURITY DEFINER` functions in this schema that read a row
and then update it, this was the **only** one with neither mechanism — every
other one takes `for update`, predicates its write, or both. `marketplace_buy_now`,
its immediate neighbour, does all three.

**Measured with two real concurrent sessions.** The transition that exposes it
is one the state machine forbids (`pending` is legal only from `available`):

```
before:  seller: (no error — the forbidden transition was accepted)
         listing=pending  claimed_by=<buyer>  confirmed_orders=1

after:   seller: ERROR: Cannot move listing from claimed to pending
         listing=claimed  claimed_by=<buyer>  confirmed_orders=1
```

The seller read `available`, decided `available → pending` was legal against
that stale value, then blocked on the buyer's row lock and wrote anyway. The
listing goes back on the market as `pending` while carrying a confirmed order
and the buyer's `claimed_by` — a second buyer can be pointed at an item that is
already sold.

**What this is not:** `claimed → withdrawn` is legal from both the stale and the
fresh read, so a seller withdrawing a just-claimed listing is not this defect —
it is the product working as designed, and the probe asserts it still does. Only
a transition the state machine rejects from the true status shows the stale read.
The first scenario tried here was that one, and it demonstrated nothing; it is
recorded because the distinction is the whole point.

Held by `docs/audit/listing-status-machine-check.sql`, which reads the mechanism
out of `pg_get_functiondef` rather than a file (so it cannot pass against a
definition a later migration replaced) and **re-runs the sweep that found this
one**, so the next function to drop both mechanisms is caught at replay rather
than by a buyer. Three assertions failed before, none after, with four controls
— the two legal transitions, the forbidden one, and the non-owner — passing in
both directions.

Until this is applied, production can put a sold item back on the market.

## Security-relevant migrations awaiting production

Added after this document's inventory stopped being complete, and listed here
because their value is zero until they are applied:

- **`0406_social_tokens_service_role_only.sql`** (renumbered from `0300`, which
  `main` took for the entitlement fix above; from `0318`, which `main` took for
  the guardian safety config; and from `0361`, which `main`'s #579 took for the
  vote-owner pin — the ten below moved with it each time) — drops the four
  `can_manage_family` policies `0297` added to `public.social_account_tokens`.
  `0034` created that table with no policy and a comment saying never to add
  one; `0297` added them on the stated premise that "every policy was
  is_family_member", when there were none. Until `0406` is applied, any family
  manager can `select` the OAuth token rows through PostgREST. The columns hold
  ciphertext and no code writes the table yet, which bounds the exposure; it
  does not remove it. Verified locally against a full replay (313 migrations
  applied, 0 failed) and by `docs/audit/sensitive-role-boundary-check.sql`,
  which was amended in the same change — it previously asserted the opened
  state as a requirement. Audit C3-S5-01.

- **`0407_no_truncate_for_the_public_roles.sql`** — revokes `truncate` on every
  table in `public` from `anon` and `authenticated`, and sets the matching
  default privilege so a future table does not arrive with it. `truncate` is not
  filtered by row-level security: a policy that correctly limits which rows a
  member may `delete` says nothing about a `truncate`, which empties the table
  for every family at once. No application path uses it. Its assertion lives in
  `docs/audit/no-truncate-for-public-roles-check.sql` rather than a Vitest file
  because `tests/migrations-are-additive.test.ts` forbids the bare word in a
  migration outside a privilege list, which is exactly the rule that makes this
  one safe to read. Audit C1-S5-04.

- **`0408_household_secrets_are_not_child_readable.sql`** — replaces the single
  `"Members manage household_info"` policy (`for all using
  is_family_member(family_id)`) with four that add
  `and (not is_sensitive or can_manage_family(family_id))` on select, insert,
  update-using, update-with-check and delete. The binder carries alarm codes and
  wifi keys behind an `is_sensitive` flag, and `components/modules/binder-module.tsx`
  masks such a value behind an eye toggle — but the row reached the browser in
  full, so the mask hid a value the client already held. Measured before the fix:
  a child read `hunter2-alarm-4417` in the clear. The `with check` half matters
  independently: without it a child clears the flag, reads the value and sets it
  back. `docs/audit/household-binder-boundary-check.sql` asserts both, and that a
  parent still sees the whole binder. Audit C1-S6-06.

- **`0409_marketplace_parties_are_not_editable.sql`** — makes `family_id`,
  `listing_id` and the party columns of `marketplace_orders` /
  `marketplace_offers` immutable after insert, via a `BEFORE UPDATE` trigger that
  fires only when `row_security_active()`, and tightens the two `with check`
  clauses `0154` left as a bare family test. `0154` tied every marketplace UPDATE
  to the row owner in its `using` clause only, so the ownership rule governed the
  row you started from and not the row you produced: measured, the **buyer** on a
  completed order could set `seller_member` to themselves, and the count that
  `marketplace/item/[id]/page.tsx:87` and `marketplace/creators/[id]/page.tsx:58`
  display as a seller's completed-sales record moved with it. Tightening
  `with check` to match `using` is **not** sufficient and was tried first — the
  predicate is symmetric, and RLS cannot see the old row. Nothing legitimate
  loses access: every write to either table in the tree either updates `status`
  alone or runs as `SECURITY DEFINER` / the service role.
  `docs/audit/marketplace-ownership-update-check.sql` asserts both refusals and
  both permitted writes. Audit C1-S6-08.

- **`0410_a_review_belongs_to_whoever_wrote_it.sql`** — scopes the
  `marketplace_reviews` / `marketplace_saves` / `marketplace_follows` UPDATE
  policies to the row's owner, and makes the columns around the authorship
  column immutable. `0154` pinned `reviewer_member` (resp. `member_id`) on INSERT
  so a trust score could not be forged, and left an UPDATE policy of
  `is_family_member(family_id)` on both clauses — not scoped to the author at
  all. Measured: the member a review was *about* rewrote its rating, and `rating`
  is aggregated by `reviewee_member` on four screens. Nothing in the tree updates
  any of the three tables, so no behaviour is lost; the policies are scoped
  rather than dropped because "edit your own review" is what they evidently meant
  to say. Also replaces `0409`'s table-branching trigger function with
  `columns_are_immutable()`, which takes its column list from the trigger
  definition and raises on a column that does not exist rather than silently
  guarding nothing. `docs/audit/marketplace-review-authorship-check.sql` asserts
  all of it, including that typo guard. Audit C1-S6-09.

- **`0411_deleting_a_review_is_rewriting_it.sql`** — scopes the DELETE policies
  on `marketplace_reviews` / `marketplace_offers` / `marketplace_saves` /
  `marketplace_follows`, which `0154` left family-wide. `0410` stopped a member
  rewriting another member's review; deleting it achieves the same thing, and on
  offers it is worse in kind — any member could remove a competing offer on a
  listing they have nothing to do with. Offers go to the two parties their UPDATE
  policy already names; saves and follows to the owner, which is a no-op for the
  two toggle actions that are the only deletes in the tree; reviews to the author
  **or** a family manager who is not the reviewee, so a parent can still moderate
  an abusive review without any adult being able to erase one about themselves.
  `docs/audit/marketplace-delete-authorship-check.sql` asserts both the refusals
  and the four things that must still work. Audit C1-S6-10.

- ~~`0324_a_social_restriction_is_not_self_service.sql`~~ — **DROPPED on the merge that brought `main`'s 0318–0343 in (Audit C1-S9-89):** `0319_social_access_delete_matches_grant.sql` on `main` creates the identical DELETE policy, scoped `to authenticated`; renumbered after it, this one would have re-created the policy without that scope. The finding below stands and is fixed by `0319`. *Original entry, kept for the record:* gives
  `social_access_permissions_delete` the predicate its INSERT and UPDATE policies
  already carry. `social_role_for()` falls back to a default derived from the
  family role when no explicit row exists, so a row restricting someone *below*
  that default could be deleted by the person it restricted, who then fell back
  **up**: measured, an `adult` set to `read_only` deleted their own restriction
  and became `marketing_manager`, gaining `publish_posts`, `manage_settings` and
  `connect_accounts` on the family's connected social accounts. Nothing in the
  tree deletes from this table — `grantAccessAction` upserts behind
  `requireSocialPermission`, and revocation is a `status` change the UPDATE
  policy guards — so no behaviour is lost.
  `docs/audit/social-access-self-service-check.sql` asserts the refusal, the
  fallback that would have followed it, and that a family admin can still revoke.
  Audit C1-S6-11.

- ~~`0325_where_a_child_went_is_not_theirs_to_rewrite.sql`~~ — **DROPPED on the merge (Audit C1-S9-89):** superseded by `0335_a_location_says_who_was_actually_there.sql` on `main`, which refuses every attack this entry lists (and `docs/audit/location-trail-boundary-check.sql` still asserts them against it). Stacking both broke `0335`'s own negative control. The one check this entry added and `0335` does not — that a location row's member belongs to the row's family — is recorded as OPEN (LOW) in `finalaudit.md`. *Original entry, kept for the record:* replaces the two
  `FOR ALL … is_family_member(family_id)` policies `00420` shipped on
  `location_events` and `member_locations`. `0215` hardened the geofences
  (`family_places`) against exactly this threat and said so in its header, but it
  protected the INPUT to the geofence system and left the OUTPUT — the
  arrival/departure timeline a parent reads — untouched; `location_events` is not
  mentioned in `0215` at all. It also recorded `member_locations` as
  "self-location", which `is_family_member` never made it. Measured as a
  signed-in child against a replayed schema: the child DELETEd their own 02:00
  "left home" event, moved a **sibling's** live pin, switched a **sibling's**
  sharing off, re-pointed their own location row at another member, and filed an
  event in a sibling's name. `00420`'s claim that "location sharing is strictly
  opt-in (`member_locations.is_sharing`)" is only true after this migration. The
  fix reuses `public.is_self_member()`, which `0272` added for the identical
  shape on `event_rsvps`. No UPDATE or DELETE path is granted on
  `location_events` — nothing in the tree uses one, and this document already
  records what an unwired policy is worth (`call_logs`).
  `docs/audit/location-trail-boundary-check.sql` asserts all six refusals plus
  the four paths that must keep working: the member's own upsert,
  `setLocationSharing(false)`, `deletePlace()`'s `ON DELETE SET NULL` against a
  table with no UPDATE policy, and the family-delete cascade. Audit C1-S8-02.

- **`0414_a_health_record_is_written_by_a_parent.sql`** — restrictive manager
  guards on `immunizations` and `health_visits`, the two health tables `0309`
  did not reach. `0309` gated the medication tables, named the class ("a class
  fixed where somebody remembered and left open where nobody did") and listed
  the neighbours it had checked — `medical_profiles`, `health_providers`,
  `insurance_policies` — but not these two, which kept `0068`/`0069`'s
  `FOR ALL … is_family_member`. They render on `/dashboard/medical` directly
  beneath `MedicalRecordsModule`, so one page carried two boundaries; the
  free-text `medical_profiles.immunizations` blob was manager-only while the
  structured ledger `0069` wrote to replace it was not. Measured as a signed-in
  child: rewrote a sibling's mental-health visit `outcome`, deleted that visit,
  back-dated a sibling's MMR and cleared `next_due_date`, deleted the
  vaccination record. Neither module carried a role check either, so this was
  not even a hidden button — the fix ships the UI half
  (`canEdit = isManager(role)`) with the migration.
  Reading stays family-wide (M23 owns per-member read scoping) and
  `medication_doses` stays open exactly as `0309` left it; the probe asserts
  both as positive controls, plus `0309`'s own boundary and a manager's full
  create/edit/delete. `docs/audit/health-record-boundary-check.sql`.
  Audit C1-S8-03.

- **`0415_a_paperwork_stamp_does_not_rewrite_its_siblings.sql`** — adds
  `public.paperwork_stamp_action(uuid, int, text, text)`, a `SECURITY INVOKER`
  function that stamps ONE element of `paperwork_items.actions` and refuses one
  already stamped. `materializePaperworkActionAction` promised in its own doc
  comment that "tapping twice never double-creates" and kept it with a
  read-modify-write over the whole array, so two overlapping taps each erased
  the other's stamp and the next tap created a second calendar event or
  reminder. Not a rare interleaving: the module renders one button per action
  and disables only the busy one, and its single `busyKey` re-enables the first
  button when the second tap starts. `status` is recomputed from the row rather
  than from the caller's copy, so a sibling stamp that lands in between counts
  toward `done`. The function changes no authorization — the probe asserts a
  child of the family may still stamp and a stranger may not.
  `docs/audit/paperwork-stamp-concurrency-check.sql` reproduces the OLD
  semantics beside the new function and fails if they stop reproducing the
  defect. Audit C1-S8-05.

- **`0416_a_private_journal_is_private.sql`** — self-scoped RLS on
  `journal_entries`, and manager-gated writes on `family_insurance_policies`.
  `0087` gave the journal `is_private boolean NOT NULL DEFAULT true` and a single
  `FOR ALL … is_family_member` policy; `is_private` is referenced nowhere in
  `app/`, `components/` or `lib/`, so the module's `.eq('member_id', memberId)`
  was a query filter rather than a boundary. Measured as a signed-in child: read
  a sibling's entry, rewrote it, deleted it, and wrote one in the sibling's
  name. SELECT is now self **or** a family manager when `is_private` is false —
  the owner-or-manager rule `main`'s `0364` landed first for this table and
  `docs/audit/private-journal-check.sql` pins (a sibling never reads another
  member's entry; a parent reads only one its owner marked not private). **A
  private entry is not a parent's window**, and the probe asserts that refusal.
  `family_insurance_policies` (policy numbers, premiums, agent phones, document
  paths) was `FOR ALL … is_family_member` while its twin `insurance_policies`
  had manager-gated writes all along — the third instance of that twin-table
  pattern after `0309` and `0414`. Reading stays family-wide on both, matching
  `insurance_policies`. `insurance-module.tsx` had no role check of any kind, so
  the UI half ships with this migration.
  `docs/audit/journal-and-policy-boundary-check.sql` asserts six refusals, that
  a member keeps full control of their OWN journal, that every member still
  reads the policies, that a parent keeps the pen on them, and that a parent
  still cannot read a child's journal. Audit C1-S8-07.

- ~~`0329_a_record_about_you_is_not_yours_to_rewrite.sql`~~ — **DROPPED on the merge (Audit C1-S9-89), a POLICY DISAGREEMENT for the owner:** it made `behavior_logs` writes manager-only, matching the screen (`behavior-module.tsx` shows Log/Delete only to managers); `main`'s `0338_a_care_entry_names_who_actually_logged_it.sql` and its probe require that a child CAN log behaviour in their own name. Both cannot hold. `0338` is in the tree; this one and `docs/audit/observation-log-boundary-check.sql` are recoverable from the branch history. See `finalaudit.md`. *Original entry, kept for the record:* two tables whose
  own column comments separate the subject from the author, and two DIFFERENT
  fixes, because the reason they differ is in each table's header.
  `behavior_logs` (`member_id … -- the child`, `logged_by`) is "per-child
  behavior observations … Powers parenting insights" with `concern` notes and a
  signed `points` column; measured as a child, it erased a concern logged about
  them and inserted `points = 99` in their own favour. Manager-gated writes via
  restrictive guards, `0254`'s mechanism and `0309`'s shape.
  `care_log` is NOT the manager class and gating it that way would break the
  feature — `0032` says the log exists "so the whole family can see who last
  checked in", so family-wide reads and inserts are the intent. It gets the
  `0410`/`0411` treatment instead: UPDATE and DELETE belong to the author or a
  manager, and `member_id`/`logged_by` are immutable through the shared
  `columns_are_immutable()` trigger, so not even a parent may rewrite who
  recorded what (measured: one could).
  READS stay family-wide on both — whether a child should see the concerns
  logged about them is a product decision, and the probe asserts both logs stay
  readable so changing it has to be deliberate. Both modules' controls ship with
  the migration. `docs/audit/observation-log-boundary-check.sql`. Audit C1-S8-09.

- **`0418_a_public_bucket_serves_what_you_put_in_it.sql`** — pins
  `allowed_mime_types` on the public `family-media` bucket. Three of the four
  public buckets have pinned theirs since creation (`00890`, `0194`, `0197`);
  `0216` set `public = true` and a size limit and no type list, on the bucket
  that takes the widest range of uploads (six browser paths, no server-side
  path), so an `image/svg+xml` or `text/html` upload became a page served from
  the project's own Supabase domain with no session. This is NOT `F-E03` again:
  that one is deferred as `LB-009` because signed URLs need a data migration of
  every stored URL, and an allowlist needs none — the expensive fix was covering
  a cheap one.
  **THIS CHANGES UPLOAD BEHAVIOUR IN PRODUCTION**, so the permitted list is
  stated here in full and is read off the six modules' own `accept` attributes:
  `image/jpeg|png|webp|gif|avif|heic|heif`, `video/mp4|quicktime|webm`,
  `application/pdf`, `application/msword`, the two OOXML word/spreadsheet types,
  `application/vnd.ms-excel`, `text/plain`. HEIC/HEIF are included although no
  `accept` names them, because `image/*` is what the picker says and an iPhone
  photo arrives as HEIC. Nothing the product offers is refused, and
  `tests/a-public-bucket-allows-only-what-the-ui-offers.test.ts` fails if a file
  picker ever gains a type the bucket would refuse.
  It does NOT make the bucket private and does NOT touch stored objects.
  Unlike `0216`'s `on conflict do nothing`, it UPDATEs — the production bucket
  already exists, so an insert would no-op.
  `docs/audit/public-bucket-mime-check.sql` asserts the general rule: every
  public bucket pins a list, and none allows a type a browser executes.
  Audit C1-S8-10.

### `0339` makes a calendar event name who actually made it — unapplied

`01050_calendar_events_rls_repair.sql` is the whole of this table's policy set,
and every verb of it is the same sentence — `public.is_family_member(family_id)`
— which is role-blind **and** identity-blind. So a child member may INSERT an
event carrying a parent's uid in `created_by`, and, because UPDATE is the same
sentence, may afterwards rewrite an existing row's author to anyone, or to NULL.

It reaches a screen. `app/(app)/dashboard/workload/page.tsx` is the only select
list in the tree that names this column, and `lib/workload/balance.ts` scores
each organized event as 12 minutes of "invisible labour" — so the forgery moves
a real number attributing real effort to the wrong parent.

**Why this is not `created_by = auth.uid()`**, which three earlier drafts
carrying the numbers `0339`/`0340`/`0342` all used and were rejected for:
`lib/services/approvals/index.ts` `scopeForApprovedWork` deliberately runs
approved work as the **ASKER** while the database session stays the approving
parent's, so a bare identity pin breaks the approval-replay path it claims to
protect. This migration instead copies the shape **already shipped and
test-pinned** by `0272_rsvp_is_first_person.sql` on `event_rsvps`, a table the
same replay writes:

```
created_by is null or created_by = auth.uid() or can_manage_family(family_id)
```

as a **RESTRICTIVE** INSERT policy, so `01050` keeps owning its own policies and
no future permissive INSERT can grant past this one. The NULL branch is required,
not tolerated: the ICS paste import and the subscribed-feed sync both write rows
with no `created_by` key at all on an RLS-applying client, and two of the audit's
own probes insert without it.

**The UPDATE half is a trigger, not a policy, and its `pg_trigger_depth() = 1`
guard is load-bearing.** No calendar writer sends `created_by` on UPDATE, so a
checking policy would refuse a member legitimately editing someone else's event;
a preserving trigger costs those paths nothing. But an *unconditional* preserve
also reverts the column's own `ON DELETE SET NULL` referential action, which
Postgres performs as an ordinary UPDATE. Measured both ways: in autocommit that
**commits a dangling reference with no error at all**, and inside a transaction
it raises a foreign key violation. The depth guard lets the constraint through at
depth 2 while still freezing application UPDATEs at depth 1 — including
`INSERT … ON CONFLICT DO UPDATE`, which an INSERT `WITH CHECK` never sees and
which `.upsert()` emits.

**Verified on a database built from nothing:** `docs/audit/verify-pg.sh up`
applied **350 migrations, 0 failed**, and `docs/audit/run-probes.sh` then passed
**62 of 62** boundary probes against it, the new
`a-calendar-event-names-who-made-it-check.sql` included. That probe carries a
negative control that puts **both** halves of the defect back inside its own
transaction and fails itself if the forgery does not land or if `ON DELETE SET
NULL` still fires — so it is a boundary rather than decoration. That is evidence
about this tree. It is **not** evidence about production, which still records
only `0001-0003`.

**Known residue, recorded rather than implied.** `0339` closes INSERT and freezes
the author; it does **not** close DELETE, and the manager branch is unconstrained
by the roster, so a manager may still name an `auth.users` id outside the family
— `0272`'s `member_id` shape prevents that for free and this column's
`auth.users` reference cannot. Both are in the migration's own header.

Until this is applied, any household member can sign a calendar event with
another member's name, and rewrite or erase the author of one already there.

### `0340` makes an erasure actually erase — unapplied

`0338` froze the attribution columns on four household ledgers with a BEFORE
UPDATE trigger that **preserves** rather than refuses — correct, because the app
never sends those columns on UPDATE and a checking policy would block a member
legitimately editing somebody else's entry. It preserves **unconditionally**,
and that is the defect.

Five of those columns are `ON DELETE SET NULL`, read from `pg_constraint`
(`confdeltype = 'n'`) with the **referenced** table included — the first version
of that query omitted it and misread `care_log.logged_by` as pointing at
`auth.users` when it points at `family_members`:

| table | column | references |
|---|---|---|
| `behavior_logs` | `logged_by` | `auth.users` |
| `care_log` | `created_by` | `auth.users` |
| `care_log` | `logged_by` | `family_members` |
| `medication_doses` | `logged_by` | `auth.users` |
| `screen_time_entries` | `logged_by` | `auth.users` |

Postgres performs a referential action as an ordinary UPDATE against the
referencing row, so the trigger fires on it and puts the deleted id straight
back.

**Two symptoms, and production gets the silent one.** Measured holding schema,
constraint and trigger fixed and varying nothing but the transaction mode: in
**autocommit** the revert is silent and a dangling reference is **committed**; in
a **transaction** the foreign key check fires and the delete is **refused**.
`admin.auth.admin.deleteUser` issues one DELETE in its own transaction, so a real
erasure takes the first row — the account goes, the name stays, and nothing
reports it. The visible error is what a *probe* sees, because every probe here
rolls back. Recording only the error would have described the instrument.

`pg_trigger_depth() = 1` is an application UPDATE; a referential action arrives
at depth 2. Guarding the preserve on depth 1 keeps every freeze `0338` shipped —
its own probe still passes — while letting the constraint do the job it declares.

This also closes **AUTHZ-022**: `logged_by` was assigned unconditionally while
`created_by` had a presence test, so the function raised `42703` on any table
lacking `logged_by` while its own `comment on function` called itself shared and
general. `logged_by` now gets the same test. That changes nothing on the four
tables `0338` attaches it to — but NOT for the reason the first draft gave. "All four carry both columns" is **false**, measured: all four carry `logged_by`, and only `care_log` carries `created_by`. So `created_by`'s presence test is **load-bearing on three of the four today**, which is why `0338` worked at all, while `logged_by`'s is defensive. It is the
comment that was wrong, and a function whose comment lies is how AUTHZ-022
happened. Both repairs are one line on the same function, so they are one
migration rather than two replacing it in sequence.

**Verified on a database built from nothing:** 350 migrations applied / 0 failed,
`0340` applied on top, then **63 of 63** boundary probes passed. The identical
autocommit erasure that left a dangling reference before the repair clears the
column after it, and an application rewrite of both columns is still refused.
`docs/audit/an-erasure-actually-erases-check.sql` holds it, and was **shown to
fail before being trusted**: exit **3** against the unguarded function, exit
**0** against the repaired one.

**Scope.** `0338` is itself unapplied, so this is a repair before shipping rather
than after, and no shipped product path reaches the defect today — the three
`admin.auth.admin.deleteUser` call sites are rollbacks on a just-created child
user. What is exposed is deletion from the Supabase dashboard or admin API, and
any future account-deletion or GDPR-erasure feature.

**The one a future edit is most likely to undo:** dropping the depth condition
makes the preserve unconditional again and silently reopens this. The migration
and the probe both re-assert it, and both also re-ask whether any trigger issues
a nested UPDATE against these four tables — because that, not the guard itself,
is what would make `depth = 1` stop covering every application write.

Until this is applied *together with* `0338`, erasing an account leaves that
person's name on household ledger rows the care timeline still renders.

### `0341` makes two approvals for one kid both land — unapplied

`0341_two_approvals_for_one_kid_both_land.sql` (CONC-001).
`applyCompletionRewards` in `lib/chores/server.ts` read `kid_progress`, added
the XP in TypeScript, and wrote the total back by id — a read-modify-write with
**neither a lock nor a predicate**:

```
const progress = await ensureProgress(supabase, opts.familyId, opts.memberId);
const xp = progress.xp + gainedXp;                      // <- READ
await supabase.from('kid_progress')
  .update({ xp, level, current_streak: streak, longest_streak: longest, last_activity: today })
  .eq('id', progress.id).eq('family_id', opts.familyId);  // <- blind WRITE
```

Two chores approved for one child at the same moment — two parents, one parent
with two tabs, or the auto-approve path landing while a parent presses Approve —
both read `xp=100` and both write `120`. One award is silently lost and the
child is told 120 twice. `level`, `current_streak` and `longest_streak` come off
the **same stale read** and go out in the same statement, so all four are lost
together; that is why this moves all four and not just the XP. A fix that made
only the XP relative would leave the level decided from a total the row no
longer holds, and a wrong level looks deliberate.

**This is not the idempotency contract.** The engine's docstring says
idempotency is the caller's ("call once per approval") and that stays true — it
is about one approval submitted twice. This is two **different** approvals
arriving together, which no caller-side rule can prevent and which are both
supposed to count. The contract is unchanged by this migration.

**Measured, with two real concurrent sessions**, two medium chores (20 XP each)
approved with two seconds of deliberate overlap, against a replay of 352
migrations:

```
-- a child on 100 XP --
  BLIND  shape — read, then UPDATE by id (the defect)
    xp=120  level=2  current_streak=2  longest_streak=2
  LOCKED shape — kid_progress_apply_completion (0341)
    xp=140  level=2  current_streak=2  longest_streak=2

-- a child on 270 XP, where the lost award is also a lost level-up --
  BLIND  shape — read, then UPDATE by id (the defect)
    xp=290  level=2  current_streak=2  longest_streak=2
  LOCKED shape — kid_progress_apply_completion (0341)
    xp=310  level=3  current_streak=2  longest_streak=2
```

Same two sessions, same seconds, same row. The second pair is why "it is only
XP" is not a fair summary: at 270 the lost award is the level the child was
shown they had reached. Preserved as
`docs/audit/two-approvals-for-one-kid-both-land-race.sh` — a race, so
deliberately outside the `*-check.sql` set `run-probes.sh` globs, the same
posture as `docs/audit/allowance-double-pay-race.sh`.

**What closes it** is the shape `0317_listing_status_decides_from_a_locked_row`
used for the listing state machine and `0208_atomic_wallet_goal_funding` uses
for goal funding: `kid_progress_apply_completion` reads the row `for update`, so
the values the arithmetic is done from are the values that will be written, and
the award becomes **relative to the locked row** rather than absolute against a
snapshot taken before it. `kid_progress_level_for_xp` mirrors `levelForXp`
because the level has to be recomputed inside that lock.

**The rollback is half the fix, and was the same defect pointing the other
way.** The engine restores the progress row when the badge work after the award
fails, and it did that by writing the pre-award values back **absolutely** — so
a concurrent approval that landed in between was erased by the rollback of an
unrelated one. `kid_progress_revert_completion` subtracts under the same lock
and restores the streak columns **only while the row still carries what that
award wrote**, reporting `streak_restored: false` rather than clobbering a
streak another approval has since decided.

**It is not a new authorization boundary.** `kid_progress` carries `00430_chore_missions`'s
single role-blind policy (`is_family_member(family_id)` FOR ALL), so any family
member could already write this row directly; `SECURITY DEFINER` bypasses RLS,
so the functions **restate** that policy rather than inventing one. Tightening
it to managers is a separate decision with its own call sites (auto-approve runs
as the service role, parent approval as the approving manager). What they do add
is the cross-family guard the table never had — `kid_progress` is not one of
`0311_family_scoped_references`'s guarded references, so nothing stopped a row
naming this family beside another family's member.

**Verified on a database built from nothing:** **352 migrations applied, 0
failed**, and `0341` re-applies onto that schema unchanged (every statement is
`create or replace`). `docs/audit/two-approvals-for-one-kid-both-land-check.sql`
holds the boundary in CI — 16 assertions including the blind shape performed on
the same row as its own negative control, the `for update` read out of
`pg_get_functiondef` rather than out of a file (so it cannot pass against a
definition a later migration replaced), and a reader control proving that check
can still say no. It was **shown to fail before being trusted**: exit **3**
against a mutated expectation, exit **0** as written.

In the application, `tests/two-approvals-for-one-kid-both-land.test.ts` drives
the real `applyCompletionRewards` against a stub that HOLDS the first approval
open and asserts mid-flight that both approvals reached the database and neither
had written — so the interleaving is a fact the test establishes rather than a
coincidence it waits for. Reverting the fix turns it red at `expected 120 to be
140`.

Until this is applied, the two RPCs do not exist, so **`applyCompletionRewards`
throws `Could not save chore progress` on every approval** — this migration and
the application change ship together, which is the one ordering constraint on
this row.

### `0342` stops a child spending the same dollar twice — unapplied

`0342_a_child_cannot_spend_the_same_dollar_twice.sql` (Q-01, CONC-002).
`debitSpendBucket` in `lib/wallet/server.ts` was the **last money path in this
product that wrote the ledger from TypeScript**, and it did it as a read, a
decision and then a write — two PostgREST round trips with nothing held in
between:

```
const { bucketId, available } = await bucketBalanceCents(supabase, …);  // <- READ
if (!params.requiresApproval && amount > available) return …;           // <- DECIDE
await supabase.from('wallet_transactions').insert({ … });               // <- WRITE
```

Two $8 spends arriving together against $10 — one parent with two tabs, two
parents in the same minute, a double-submitted form — both read `available =
1000`, both passed the check, and both posted a `completed` debit. The ledger
ends at **-$6.00 and stays there**, because the wallet ledger is immutable: a
correction is a new credit, never an edit.

Nothing stood behind that check, and each half was read off the replayed
database rather than assumed: the only partial unique index on
`wallet_transactions` is `0316`'s `uq_wallet_txn_chore_payout`, scoped `where
related_type = 'chore_assignments'`; the only non-internal trigger is
`trg_wallet_transactions_updated_at`; and the only relevant CHECK is
`amount_cents >= 0`, which puts the sign in `direction` — so a negative balance
is perfectly representable.

The **paging** half of that read was already repaired (`bucketBalanceCents` goes
through `readAll`), and that is a different property. Paging makes a read
complete; it does not make it a decision. `readAll` issues N requests in N
snapshots, and by the time the insert is sent the number is a memory.

**What closes it** is `0155_wallet_auth_holds`'s shape, which has held the card
path since PAY-1 rather than anything new: `wallet_debit_spend_bucket` takes
`FOR UPDATE` on the child's `spend` bucket — one row, the natural per-child
mutex — as the first statement after its guards, totals the ledger **inside**
that lock, refuses, and writes the debit and its `wallet_audit_logs` row in the
same transaction. This was the one money mutation in the database that did not
already do that; `wallet_credit_child_ledger`, `wallet_transfer`,
`wallet_approve_gift`, `wallet_decide_spend`, `wallet_decide_allowance`,
`wallet_fund_goal` and `wallet_reserve_card_auth` all take their lock first.

It totals `('completed', 'processing')`, exactly as `0155` does, which closes a
second defect on the same path: `bucketBalanceCents` counts `completed` only, so
a **live card hold was invisible to an in-app spend** and a child could tap
their card at a shop for $8 and have an $8 in-app spend approved against the
same $10 in the same second. `requires_parent_approval` is deliberately **not**
counted and a held request is deliberately **not** refused on balance — a held
debit moves nothing and `wallet_decide_spend` re-sums under this same lock
before it ever posts, so counting it would let a request a parent has not yet
seen block one they are about to decline.

**Authorization restates the table's own policy rather than inventing one.**
`SECURITY DEFINER` skips RLS, so the function has to say what RLS said:
`wallet_transactions` carries `wallet_transactions_mng_insert` and the
restrictive `wallet_transactions_manager_insert_guard`, both `with check
(can_manage_family(family_id))`, and `can_manage_family` is role-aware
(`role in ('parent','adult') and is_active`) — the same set as `isManager`. So
the opening guard is `wallet_decide_spend`'s own line, character for character.
**Named rather than quietly decided:** a CHILD filing a spend request is refused
here, and is refused by that policy today for the same reason, even though
`requestSpendAction` is written as though a child can ask. Letting a non-manager
create a held ledger row is a product decision with its own approval and is not
this migration's to make; what changes is that the refusal now arrives as
`forbidden` instead of a raw policy error.

**Verified on the audit database** (352 migrations replayed): applied cleanly —
`CREATE FUNCTION / COMMENT / REVOKE / GRANT` and the verification block's
`0342 OK` notice — and **re-applies unchanged**, every statement being `create or
replace` plus idempotent grants. Live grants afterwards are
`{postgres=X/postgres,authenticated=X/postgres}`: `authenticated` only, matching
every `0205`/`0208` money RPC, and deliberately **not** `service_role` (the one
caller is a cookie-bound server action; the webhook keeps
`wallet_reserve_card_auth` and `debitCardSpend`).

`docs/audit/a-child-cannot-spend-the-same-dollar-twice-check.sql` holds it, and
was **shown to fail before being trusted**: exit **0** as written, exit **3**
against a mutated definition with the `for update` removed and the total
narrowed to `completed` ("an $8 in-app spend was approved while an $8 card hold
already reserved the money"). Its negative control replays the pre-`0342`
read-then-insert shape on its own $10 bucket, through the same RLS the old path
went through — snapshot taken, another spend lands, write issued from the
snapshot — and **requires** the overdraft to land and the bucket to end at
**-600 cents**, failing loudly if it does not. It is a single-connection probe
and says so in its own header: it demonstrates that the decision and the write
are one statement over the current ledger, not that the lock serializes. The
two-connection race for the card path is `docs/audit/wallet-concurrency-check.sql`,
and a spend-path twin of it belongs beside this one.

**Ships with its application change.** `debitSpendBucket` now calls the RPC
instead of reading and inserting, and the `wallet_audit_logs` write moved out of
TypeScript into the function so money cannot move without a trail. Until this is
applied the RPC does not exist, so every spend returns "Could not post that
wallet debit." — this migration and `lib/wallet/server.ts` go together, which is
the one ordering constraint on this row. The external signature and return shape
of `debitSpendBucket` are unchanged, including the exact "Only $X available in
Spend." sentence, so `app/(app)/wallet/actions.ts` is untouched.

### `0343` makes "only a parent hands out an assistant key" true in the database — unapplied

`0343_only_a_parent_mints_or_revokes_an_assistant_key.sql` (SRV-001 lead `m9`).
An assistant key is a standing bearer grant over the household: whoever holds
one can have `POST /api/assistant` read the family's calendar, tasks and
shopping list aloud and, with the `capture` scope, write events, notes,
groceries and to-dos back. The app says only a parent may hand one out —
`canManage` in `app/(app)/dashboard/assistants/actions.ts` is `isAdmin(role)` —
and `0283`'s own header says the same in words. `0283`'s policies said
something else: they were written against `can_manage_family()`, which is
`role in ('parent','adult')` (`0003`), rather than `is_family_admin()`, which
is the parent-only predicate two definitions further down. And because both of
the action's writes go through the service-role client, which is `BYPASSRLS`,
the parent-only rule was a TypeScript `if` on the app's own path while
`/rest/v1/assistant_links` stayed open to any member's JWT under the weaker
predicate.

So an **adult** — the one role on which the two predicates disagree — could,
with their own browser client: mint a live key whose secret only they knew,
stamped as the parent's; widen the parent's read-only kitchen speaker to one
that writes; revoke a parent's key and then un-revoke it; or delete it, which
cascades `assistant_link_events` and erases the "every use is recorded" trail
the page promises. A child was already refused.

**What closes it** is three `RESTRICTIVE` policies (insert, update, delete) on
`is_family_admin(family_id)` — `0254`'s mechanism, as reaffirmed by `0306`,
`0310`, `0322` and `0325` — so no permissive policy, present or added later,
can grant past them. `SELECT` is deliberately untouched: members are meant to
see that a speaker is connected. The migration ends with a block that raises if
the three guards are not in force, rather than "applying" against a table
still open to an adult.

**Nothing legitimate breaks, and that was checked rather than assumed.** The
only writers of `assistant_links` in the application are the two in
`assistants/actions.ts` and the `last_used_at` touch in
`lib/assistant/service.ts`, and all three run on the service-role client
(`app/api/assistant/route.ts` builds its client with `createServiceClient()`),
which bypasses RLS.

**Evidence.** `tests/only-a-parent-mints-or-revokes-an-assistant-key.test.ts`
replays every `create`/`drop policy` and `grant`/`revoke` on the table across
the whole corpus and evaluates each request the way Postgres does — grant,
then any permissive, then every restrictive — with the predicates parsed from
the migration that defines them. It was **shown to fail before being trusted**:
with the migration absent it is red (6 of 9), with it present green.

**Two things this entry does not close, named so they are not assumed closed.**
`0343` ships no `docs/audit/*-check.sql` probe yet, unlike `0340`-`0342`, so a
production pre-flight cannot tell whether it ran; one is being written. And
`resolveAssistantLink` (`lib/assistant/service.ts:54-60`) matches on the token
alone — a key keeps working if the parent who minted it later leaves the family.
Whether a key belongs to the person or to the household is a product question,
and it is recorded here rather than decided.

### `0349` keeps one saved copy of a provider recipe per family — unapplied

`0349_one_saved_copy_of_a_provider_recipe_per_family.sql` (SRV-001 lead
`m31`). "Save to vault" in `app/(app)/dashboard/recipes/discover/actions.ts`
de-duplicates by probing `(family_id, source_provider, source_recipe_id)`
before it inserts. `0054` indexed that triple but never made it unique, so the
probe is a best-effort look: two members tapping Save on the same TheMealDB
recipe in the same second, or one member on a phone and a laptop, both probe
empty and both insert, and the vault carries two identical cards from then on.
A check in a server action is a check a second concurrent request steps
straight over; only the database can close that window.

**What closes it** is a partial unique index on the triple, `where
source_recipe_id is not null and source_provider is not null and
source_provider <> 'bubaly_ai'`. Partial on purpose:
`app/api/recipes/transform/route.ts` writes several rows sharing `(family_id,
'bubaly_ai', <vault recipe id>)`, one per AI variant of the same recipe, and a
blanket index would refuse the second variant. Hand-typed recipes carry no
source and are outside it too. On a database that already holds a duplicate
pair the migration names the rows and stops, because collapsing them is a data
decision: a stale copy may already be a meal-vote option or sit in a meal-plan
slot.

**Ships with its application half, and each half stands alone.** The action now
reports a failed vault probe instead of reading it as "not saved yet", and saves
under a category the vault accepts (`m31`). Until 0349 is applied, the race
above can still produce a second card.

**Evidence.**
`docs/audit/a-family-vault-holds-one-saved-copy-of-a-provider-recipe-check.sql`
runs its negative control first (a member's first save, a save with the recipe
id flipped, and a second member saving a different recipe all land), then
requires the second save of the same recipe, the second member's save of it,
and an UPDATE that repoints a saved row onto it to be refused by
`uq_family_recipes_source` by name. Without the migration it is red on the
race assertion ("BOTH saves landed"); with the write grant revoked it is red on
the control; with the right index under another name it is red on attribution.

### `0352` stops a child clearing the household's money warnings — unapplied

`0352_a_child_cannot_clear_the_households_money_warnings.sql` (SRV-001 lead
`m26`). `money_timeline_insights` holds the Financial Copilot's advisories and,
per row, whether the family has acknowledged or dismissed each one. `0168` gave
all four commands to `is_family_member` (membership, not role), and nothing
since has narrowed it: `0267` and `0275` list the finance tables by name, and
this one is not on either list. The row is family-wide by construction
(`unique (family_id, dedupe_key)`), so one write decides what the whole
household sees. Replayed on a throwaway Postgres, a member with role `child`
sent the exact upsert the Dismiss button sends and cleared the `urgent`
low-balance advisory from the parents' page too, and a `guest` deleted the row
outright. The page does not step a child up (`needsStepUp` is manager-only), and
the module has no view of what was dismissed, so a parent could not see or undo
it.

**What closes it** is `insert`/`update`/`delete` re-created on
`can_manage_family(family_id)`, plus the three `RESTRICTIVE` manager guards
`0275` gives the finance group, a sweep of stray permissive write policies by
their shape, and an end-state assertion that raises. `select` stays on
`is_family_member`, for `0267`'s stated reason: a member reading the forecast is
a product decision. `anon` loses its write grant on this one table (`0290`'s
treatment).

**Ships with its application half, and each half stands alone.** The actions in
`app/(app)/dashboard/money-timeline/actions.ts` refuse a non-manager with a
sentence rather than a bare policy error, validate the client's payload against
`0168`'s own checks, and report a refused write instead of revalidating as if it
had landed (`m27`). The module shows a child the forecast without the Dismiss
buttons. Until 0352 is applied, `/rest/v1` still lets a child write.

**Evidence.** Two probes, both run by CI's database job after replaying every
migration. `docs/audit/a-child-cannot-clear-the-households-money-warnings-check.sql`
fails with 11 named breaches on the `0168` state and passes after 0352 (applied
twice). `docs/audit/only-a-parent-or-an-adult-clears-the-households-money-warnings-check.sql`
runs its negative control first (a parent and an adult making the same writes
must land) and went red on that control when the write grant was revoked with
0352 in place.

### `0360` takes a head-out reminder off the calendar with its departure plan — unapplied

`0360_a_head_out_reminder_goes_with_its_departure_plan.sql` (SRV-001 lead
`m41`). Smart Departure writes a "🚗 Head out for …" calendar event for each
plan and links it from the plan (`departure_plans.reminder_event_id`); the link
runs plan → event only. `00981` made `departure_plans.event_id` `ON DELETE
CASCADE`, so deleting the event a plan was for — the calendar's Delete button,
the bulk delete, the assistant's delete tool — deletes the plan and leaves its
reminder on every member's calendar, where the daily notifications run turns it
into a push and an email for a trip that no longer exists. With the plan gone,
nothing in Trip Intel can move or remove it.

**What closes it** is an `AFTER DELETE FOR EACH ROW` trigger on
`departure_plans` that deletes the plan's reminder, fenced by `family_id =
old.family_id`. It is `SECURITY INVOKER`: on the cascade path it fires as the
member who deleted the event (measured on the replayed schema), so
`calendar_events` RLS still decides what it may delete. Neither foreign key
changes: deleting a reminder by hand still leaves its plan, which a refresh
repairs.

**Ships on its own.** The application does not call anything 0360 creates.
The app-side halves of the same audit — a save that validates the plan's limits
before writing the reminder and takes a just-written reminder back if the plan
is refused (`m39`), and a Remove that fails closed on a failed read or a
refused reminder delete (`m40`), both in `app/(app)/dashboard/trip-intel/actions.ts`
— are live on merge. Until 0360 is applied, deleting the event a plan was for
still strands its reminder.

**Evidence.** `docs/audit/a-head-out-reminder-goes-with-its-departure-plan-check.sql`
deletes the event as a signed-in member and requires the plan and its reminder
gone, a same-titled hand-typed event untouched, the Remove button's order still
working, and the family fence holding for an owner-level delete. It was **shown
to fail before being trusted**: without 0360 it is red (the reminder stays), and
with 0360's family term removed it is red (the other household's event is
deleted); its own negative controls repeat both inside the transaction.
`tests/a-head-out-reminder-never-outlives-its-departure-plan.test.ts` covers
the application halves against a fake that enforces 00981's CHECKs and both
foreign-key actions.

**Not closed, named so they are not assumed closed.** Reminders already
stranded in production are not swept — telling one from an event a person typed
with the same title would be a guess. Notifications already created for one are
not removed (`notifications.related_id` has no foreign key). And the save in
`m39` is compensated, not atomic: if the request dies between writing the
reminder and writing the plan, or the compensating delete also fails (logged,
and the family is told), the reminder stays. Making it atomic means moving both
writes into one database function that every save depends on, which cannot ship
while production cannot take migrations.

### `0381` makes "two parents" mean two parents in the database too — unapplied

`0381_two_parents_means_two_parents_in_the_database_too.sql` (SRV-001 leads
`m7+m8`). Settings → Trust & Permissions offers "Just one parent or adult",
"Two parents" and "Every parent and adult", and the whole point of the second
and third is that ONE person cannot authorise the thing alone. That rule lived
in TypeScript only — `thresholdOf` / `decide` / `editAndApprove` in
`lib/services/approvals/index.ts`. The surviving UPDATE policy for a manager on
`approval_requests`, 0251's `approval_requests_decide`, names no column, so any
signed-in adult could `PATCH /rest/v1/approval_requests?id=eq.<id>
{"status":"approved"}` with the browser session and the database said yes: the
request closed, the second parent could never vote, and `trust_audit_logs` got
no decision row because `auditDecision` only runs inside `decide()`.

**What closes it**: `approval_votes_satisfy(family, model, required, approvals)`
mirrors `lib/approvals/threshold.ts` in SQL; a BEFORE UPDATE trigger,
`approval_requests_decision_is_earned`, refuses a move into `approved` or
`modified` unless the row's own `approvals` satisfy its `approval_model` and
`required_approvals`, refuses a vote signed as someone else, and refuses
removing another decider's vote; `approval_requests_rule_is_immutable` refuses
changing the model, the threshold or the requester on a pending row. Both
functions are `revoke all … from public, anon, authenticated` and run only from
their triggers. Replay-safe (`drop trigger if exists` before `create`).

**Ships on its own.** The application half is live on merge: the approval card
shows what an earlier approver changed (`approval.alreadyChangedByAnApprover`),
the concierge panel's Approve and Dismiss route an approval-backed run through
`decide()` — one decision surface instead of two — and a finished plan is
stamped `state = 'completed'` with `completed_at`, so it counts in the family's
week. Until 0381 is applied, a single adult with the browser session can still
close a two-parent request over `/rest/v1`.

**Evidence.** `docs/audit/two-parents-means-two-parents-check.sql` — its
negative control runs first (the same adult's vote on a `single` request, and
their second vote on a `two_parents` request, both LAND), then one adult's flip
of a two-parent request to `approved`, a vote signed as the other parent, and a
rewrite of the model on a pending row must each be refused by 0381's named
trigger. Mutation-tested three ways on private clones of a HEAD template with
the migration applied: as written (exit 0), the guard loosened (red on a
refusal), a decoy refusing every write with the guard intact (red on the
control). `tests/one-adult-cannot-approve-what-the-family-said-needs-two.test.ts`
covers the service half and the panel's routing.

**Recorded rather than closed.** (1) A `rejected` decision is not final in the
database: on a `single` row another manager may remove the rejecting vote and
add their own — before 0381 any manager could flip anything, so this is not a
regression, but it is not closed. (2) `lib/ai/runs/executor.ts` still runs the
raw `edited_payload` of `plan_steps` rows with `skipTrust`; the comments now say
so, and a manager can still PATCH that column on a pending row. (3)
`executeQueuedRunAction` routes through `decide()` only when the run's own
`metadata.approval_id` is set, and `family_automation_runs_update` (0251) is
bare `can_manage_family` with no column pin — an adult can PATCH the metadata to
drop `approval_id` and then tap "Do it", materialising the plan with no vote
while the two-parent approval stays pending. The rows it creates are ones an
adult can already write directly, so the severity is low; recorded under
SRV-001 as an open lead for a follow-up migration that pins the column.

### `0382` makes a password alone unable to delete the family's budget — unapplied

`0382_a_password_alone_does_not_delete_the_familys_budget.sql` (SRV-001 leads
`m10+m11`; `O-03` from the database side). Two-step sign-in is an opt-in control
a family turns on so that a stolen password cannot reach the money. Nine money
pages send an `aal1` manager to `/auth/step-up`, and that was the whole
enforcement: no policy anywhere read the JWT's `aal` claim, and the money
tables' write policies (0275, superseding 0267) are `can_manage_family`, a
ROLE, which a parent on a password-only session satisfies completely. Someone
who has the password and not the authenticator holds a valid `aal1` session,
and the anon key plus that session's JWT reach PostgREST directly — `DELETE
/rest/v1/budgets?id=eq.<id>` — with no page rendered and no server action run.
The same hole was open through the browser on `/dashboard/billing`, where
`deleteBill` / `markBillPaid` / `deleteAccount` wrote straight to PostgREST.

**What closes it**: `session_cleared_step_up()` mirrors `needsStepUp`
(`lib/auth/mfa.ts`) exactly — true when the session is `aal2`, OR when the user
has no verified TOTP factor enrolled, so a family that never set up an
authenticator sees no change — and a RESTRICTIVE insert, update and delete
guard per money table uses it: `budgets`, `savings_goals`, `bills`, the tables
written only from the step-up-guarded money area (`transactions` and
`financial_accounts` are left out for the reasons in the header). Restrictive,
so it ANDs with whatever permissive policy drift has left and cannot be
satisfied by adding a broad policy beside it. Replay-safe.

**Ships on its own.** The application half is live on merge: every money
action in `app/(app)/dashboard/billing/actions.ts` requires `aal2` where the
money pages already did, the billing page itself sends an `aal1` manager to
step-up with a return path (`returnPathWith`), and the twelve client call sites
route a refusal through `reportRefusal` (`lib/auth/step-up-client.ts`), which
sends the family to the step-up page instead of showing a bare error
(`actions.moneyNeedsYourCodeAgain`). Until 0382 is applied, a password-only
session can still reach the money tables over `/rest/v1`.

**Evidence.** `docs/audit/a-password-alone-does-not-delete-the-familys-budget-check.sql`
— control first (an `aal2` manager, and a manager with no factor enrolled, both
write), then an `aal1` manager with a verified factor is refused a delete and an
insert on `budgets` and an update on `savings_goals` and `bills`, and the
function's grants are read back. Mutation-tested three ways on private clones
of a HEAD template with the migration applied (as written 0, guard loosened
red on a refusal, decoy red on the control).
`tests/a-password-alone-does-not-empty-the-family-finances.test.ts` and
`tests/require-aal2.test.ts` cover the action and page halves.

### `0383` makes an archived page take its public answers with it — unapplied

`0383_an_archived_page_takes_its_public_answers_with_it.sql` (SRV-001 leads
`m1` and `m2+m3`). Generated FAQ answers do not live in the page row: they are
rows in `marketing_aeo_questions`, world-readable on one predicate (0228's
`status = 'published'`) with no join back to their source page. So when a page
left the public set — archived, deleted, renamed, or a blog post unpublished —
its own route went dark but its answers kept rendering: on /faq's Knowledge
Center tab and in its FAQPage structured data, in every still-live article of
the same category, and with a body that ends "Read the full guide at
/blog/<slug>" for a URL that now answers 404. Nothing self-healed it: 0237's
regeneration trigger is switched off for exactly this case, and the hand-retry
paths select the page `.is('deleted_at', null)`.

**What closes it**: four AFTER … FOR EACH ROW triggers on `marketing_pages` and
`blog_posts`, bound to two SECURITY DEFINER functions with a pinned
`search_path` (`retire_marketing_aeo_on_page_hidden`,
`retire_marketing_aeo_on_post_unpublished`; EXECUTE revoked from public, anon
and authenticated), that move the page's PUBLISHED answers to `answered` — the
status `runQuestions` itself writes for an unpublished page — inside the same
transaction as the take-down, so there is no window. Only published rows move;
an `opportunity` or `drafting` row an admin is mid-way through keeps its
status, and the editorial text survives for a later re-publish. **This
migration rewrites rows on apply**: answers already orphaned by pages that are
archived, deleted or unpublished today are moved to `answered` first, and
re-pointed or blanked `blog_aeo_v1` rows are handled by the same backfill (its
first cut refused to apply over exactly that drifted data; the probe below
re-applies it over both shapes).

**Ships on its own.** The application half is live on merge: the take-down
actions (`archivePlatformPage`, `updatePlatformPage`, `archiveContentAction`,
`unpublishBlogPostAction`, the legacy bridge's three paths) retire the answers
themselves, so the fast path is closed before the migration; a brand rule can be
corrected after it is saved and a retry re-queues the job it was clicked on
(`m2+m3`). Until 0383 is applied, a take-down that bypasses the actions — the
cron worker, `scripts/backfill-*.mjs`, the SQL editor — still leaves the answers
public.

**Evidence.** `docs/audit/an-archived-page-takes-its-public-answers-with-it-check.sql`
(control first: the super admin and service role can still write every column
the take-downs write; then archive, delete, rename and unpublish each retire
exactly their page's published answers and no sibling's; no role may EXECUTE
the trigger functions) and
`docs/audit/a-renamed-page-leaves-no-public-answer-behind-check.sql` (a rename
of a live page retires the old path's answers and no sibling's, and step 3
re-applies 0383 over re-pointed and blanked rows). Both mutation-tested three
ways on private clones of a HEAD template with the migration applied.
`tests/an-archived-page-takes-its-public-answers-with-it.test.ts` covers the
actions and guards the CI wiring that executes the probes.

### `0384` stores the urgent fallback number the only way it can be used — unapplied

`0384_the_urgent_fallback_number_is_stored_the_only_way_it_can_be_used.sql`
(SRV-001 leads `m13+m14`). `family_contact_channels.forward_to_phone` is the
number the family says to call or text when something at their Contact Center
line is urgent. 0214 created it with the comment "optional human fallback
(E.164)" and no constraint, and the write path stored whatever was typed —
while every consumer requires E.164 and none can say so: `sendSmsWithReceipt`
refuses anything else as `invalid_message` (the urgent text never left the
server, and the receipt's error is rendered on no screen), and `twimlDial`
interpolates the value into a `<Dial>` element, so a stored `&` or `<` made the
TwiML unparseable and the caller heard an application error. The field's own
placeholder was "+1 555 123 4567" — with spaces — so typing exactly what the UI
taught produced a fallback number that never once worked.

**What closes it**: the column gets the CHECK its comment already claimed
(`forward_to_phone is null or forward_to_phone ~ '^\+[1-9][0-9]{7,14}$'`),
added only if absent. **This migration rewrites rows before it constrains
them**: every value that is not already E.164 is copied to a new
`forward_to_phone_legacy` column, then normalized the way
`lib/contact-center/phone.ts` does it — a `+`-prefixed number with spaces,
dots, dashes or parentheses becomes its digits behind the `+`; anything else
becomes NULL. No country code is guessed: a bare ten digits is not read as +1,
because an Italian or Mexican mobile typed the local way would become a valid
American number and the urgent text would be delivered to a stranger. Nothing a
parent typed is destroyed; the legacy column keeps it, and the app never reads
that column. Replay-safe: `add column if not exists`, the UPDATE matches only
rows still outside the pattern, the CHECK is added inside a `pg_constraint`
guard.

**Ships on its own.** The application half is live on merge: the server
action normalizes through `normalizeFallbackPhone` and refuses with a sentence
that says the form the number needs (`actions.enterTheFallbackNumberIn`); the
one-number-per-family provisioning path no longer leaves a second billed number
behind. There is no client INSERT or UPDATE policy on this table (0214 grants
SELECT only) and every write goes through the service role, so this is defence
in depth for the next write path rather than a boundary a client can route
around today.

**Evidence.** `docs/audit/the-urgent-fallback-number-is-stored-the-only-way-it-can-be-used-check.sql`
— control first (the service role stores an E.164 number and a NULL, both
land), then a spaced, a letter-bearing and a `<`-bearing value must each be
refused by the named constraint, and a legacy row planted before the migration
is shown normalized with its original kept. Mutation-tested three ways on
private clones of a HEAD template with the migration applied (as written 0,
constraint dropped red on a refusal, decoy red on the control).
`tests/the-urgent-fallback-number-a-parent-types-still-reaches-their-phone.test.ts`
covers the normalizer and the action, `tests/one-family-keeps-one-number-and-nothing-is-left-billing.test.ts`
the provisioning path.

### `0385` gives family_facts the member rule the service already applied — unapplied

`0385_a_member_only_rewrites_their_own_memory.sql` (SRV-001 lead `m21`). 0264
narrowed `family_facts` UPDATE and DELETE by CATEGORY only — `medical` and
`account` to managers — so on the seven ordinary categories any member of the
household could rewrite or delete any row, including the household-level facts
(`member_id` null, the Add form's default "The family") a parent entered for
everyone. The service (`lib/services/memory/index.ts`) has carried the member
rule since the knowledge module shipped, but `knowledge-base-module.tsx` and
`life-events-module.tsx` read `family_facts` from the browser on the caller's
own RLS-bound client, so the same client could issue the UPDATE directly; and
`rememberConfirmed` probed by (family_id, ilike label, member_id) and UPDATEd
whatever it found — re-typing "Emergency contact" into Add replaced the parent's
number, no id needed.

**What closes it**: `family_facts_update` and `family_facts_delete` are
re-created with `mayChangeFact`'s rule — `can_manage_family(family_id) OR
is_self_member(member_id) OR created_by = auth.uid()` — on top of 0264's
category clause; SELECT and INSERT untouched. `drop policy if exists` before
`create policy`, so a replay is clean.

**Ships on its own.** The application half is live on merge (`m21`):
`mayChangeFact` is applied on the create path as well as the pencil,
`rememberConfirmed`'s label probe refuses a row the caller may not write, and
Add applies the sensitive-category rule. Until 0385 is applied, a member with
the browser client can still rewrite a parent's household fact over `/rest/v1`.

**Evidence.** `docs/audit/a-member-only-rewrites-their-own-memory-check.sql` —
its negative control runs first (the same teen rewrites HER OWN ordinary memory
with the very statement the refusals use, and it must land), then the teen's
UPDATE, `created_by` claim, `member_id` re-point and DELETE of the household's
and her sibling's memories must each be refused, with SELECT shown still open
to the household. Mutation-tested three ways on private clones: as written
(exit 0), the policy loosened to 0264's shape (red on a refusal), a decoy
refusing every write with the guard intact (red on the control).
`tests/the-add-form-is-not-a-way-around-the-memory-edit-gate.test.ts` covers the
service half and reads this file's text for the rule it mirrors.

**Not closed, named so it is not assumed closed.** Ownership keys on
`created_by`, which is set on INSERT only: a manager who corrects a fact a teen
filed does not take it over, so the teen can still rewrite the corrected value
(recorded under SRV-001 as a residual). And INSERT stays open on the ordinary
categories with no uniqueness on (family_id, member_id, label), so a second
"Emergency contact" row can be filed beside the parent's over `/rest/v1`; the
app's Add path refuses it, RLS does not.

### `0386` lets a family subscribe to a calendar URL once — unapplied

`0386_a_family_subscribes_to_a_calendar_url_once.sql` (SRV-001 lead `m36`).
0045 created `calendar_feeds` with `url text not null` and no uniqueness on it.
`addCalendarFeed` inserted the row, committed it, then tried the first sync;
when that sync failed (a school calendar behind a login, a timeout, a file over
1 MiB) the row stayed and the panel kept the URL in the form, so the next press
inserted a second row for the same URL, and the next a third. Once the URL
answered, each row imported the same events under its own `feed_id` —
`uq_calendar_events_feed_uid` (0285) is keyed on (feed_id, external_uid) — so
every school event sat on the family calendar two or three times.

**What closes it**: `create unique index if not exists
uq_calendar_feeds_family_url on calendar_feeds (family_id, url)`, the shape
`weekend_feeds` (0072) and `library_feeds` (0284) already carry. Before building
it the migration looks for a family that already holds two rows for one URL and
stops, naming each row with its status and event count, rather than letting
Postgres's terse error say nothing: collapsing them is a data decision, because
every duplicate owns its own imported events (`calendar_events.feed_id … on
delete cascade`, 0045) and a member may have edited the copy that would go.

**Ships on its own.** The application half is live on merge (`m36`):
`addCalendarFeed` looks for the family's row for the URL first and re-syncs it,
refuses a normalized URL over 2048 characters before it reaches the index,
removes a row it created whose first sync failed (and says so when it cannot),
and catches 23505 from the index by re-reading and syncing the winner's row.
Until 0386 is applied, two members adding the same calendar in the same moment
can still both insert.

**Evidence.** `docs/audit/a-family-subscribes-to-a-calendar-url-once-check.sql`
— its negative control runs first (the same member inserts a URL their family
does not hold, and updates their own feed's URL to another the family does not
hold; both must land), then the second insert of a URL the family holds, and an
UPDATE that would make two rows share one, must each be refused with 23505 by
`uq_calendar_feeds_family_url` and by nothing else.
`tests/a-calendar-that-failed-to-add-is-not-a-subscription.test.ts` covers the
action: a failed first sync leaves no row and is retried against one
subscription, an already-subscribed URL is re-synced rather than added, the
loser of a same-moment race syncs the winner's row, a failed lookup adds
nothing, and an over-long link is refused before anything is saved.

### `0387` puts the publish lock and a trip's document link in the database — unapplied

`0387_a_child_cannot_lift_the_publish_lock_or_link_a_document_they_cannot_read.sql`
(AUTHZ-011). Three guards, one migration:

- **`social_settings`**: three RESTRICTIVE policies (insert, update, delete) on
  `social_has_permission(family_id, 'manage_settings')`, the same rule
  `updateSettingsAction` applies. Until it is applied, any member can turn off
  `require_approval` (the family's stop on publishing) or delete the row over
  `/rest/v1`. SELECT stays open because `needsPublishApproval` reads it on the
  publisher's own client.
- **`vacation_documents.document_id`**: a SECURITY INVOKER BEFORE trigger. A
  trip may link a document only if the caller can read it (through
  `documents_select`) and it belongs to the trip's household. The Trip →
  Documents form never writes the column and is unaffected.
- **`documents.family_id`**: a SECURITY DEFINER BEFORE UPDATE OF `family_id`
  trigger that refuses to move a document to another household while a trip
  links it. EXECUTE is revoked from public, anon and authenticated.

**Data it changes on apply.** Any `vacation_documents.document_id` that already
points at another household's document is set to NULL, and a NOTICE reports how
many. A pointer at a sensitive document of the row's own household is left
alone: `created_by` is supplied by the client, so a link a child planted cannot
be told apart from one a parent made.

**Ships on its own.** No application code changes with it. It ends with a DO
block that raises unless all five guards are in force as described.

**Evidence.**
`docs/audit/a-child-cannot-lift-the-publish-lock-or-link-a-document-they-cannot-read-check.sql`
tests each guard behind its own negative control. It passes on a full replay.
It fails on a replay with the guards dropped, and it fails with only the
documents trigger dropped. `tests/a-child-cannot-lift-the-publish-lock-or-link-a-document-they-cannot-read.test.ts`
replays the migration corpus and evaluates the policies and triggers.

**Not closed, named so they are not assumed closed.** An upsert
(`INSERT … ON CONFLICT DO UPDATE`) into `vacation_documents` that re-sends an
unchanged sensitive pointer is checked as an INSERT and refused for a caller who
cannot read the document. No writer upserts this table. `vacation_flights` and
`vacation_tickets` carry the same `document_id` column with the same FK, and
this migration does not guard them. Nothing in `app/`, `lib/` or `components/`
writes either column or follows it today.

### `0389` makes a decision, once made, stay made — unapplied

`0389_a_decision_once_made_stays_made.sql` (SRV-001, the residual the m7+m8
re-review recorded: "a rejection is not final in the database"). 0381 put the
approval model into the database — a vote is the voter's own, a move INTO
approved/modified needs the yeses the row's model asks for, the rule columns
are frozen — and, deliberately, gated nothing after the decision. That left the
other direction open: `approval_requests_decide` (0251) is `can_manage_family`
on USING and WITH CHECK with no status predicate and no column pin, so on a row
a parent has DECLINED any manager can, with the browser session and one PATCH
over `/rest/v1`, re-open it (`{"status":"pending","approvals":[]}` — rule A
permits taking votes away, rule B does not run), or on a `single` /
`first_available` / `sequential` row approve it outright with their own yes,
or on a `two_parent` row where the other parent approved swap their own "no"
for a "yes" and flip. The same door works approved → rejected, expired →
pending and cancelled → pending. The application never leaves a decided status
(`openForDecision` refuses with "This request was already decided."; every
status writer predicates on `status = 'pending'`).

**What closes it**: one BEFORE UPDATE trigger, `approval_requests_decision_is_final`
(function `approval_decision_is_final`, SECURITY INVOKER, EXECUTE revoked from
public, anon and authenticated), for callers subject to row-level security:
rule D — once `status` is anything but `pending`, `status`, `approvals`,
`edited_payload`, `decided_by` and `decided_at` cannot change; rule E — `payload`,
the ask the votes are votes on, cannot change for the life of the row. What the
application still writes to a decided row (`executed_at` / `execution_result`
from `stampExecution` on both paths and the private-purchase result stamp;
`consequences`, `request_id`, `payload_kind` attached after filing) is untouched.
errcode 42501. 0251's policy and 0381's three rules are left exactly as written.
Replay-safe (`create or replace`, `drop trigger if exists` before `create`).

**Ships on its own.** The application half is live on merge: the run executor
now derives what it runs through the same `effectiveArgsOf` the approval card
and `decide()` use (`approvedArgsFor` in `lib/ai/runs/executor.ts`), so a value
written to `edited_payload` directly cannot reach a tool from that side either.
Until 0389 is applied, a manager with the browser session can still re-open or
flip a decided request over `/rest/v1`.

**Evidence.** `docs/audit/two-parents-means-two-parents-check.sql`, extended:
the re-open of a declined two-parent row, the declined `single` → approved flip
in one PATCH (passes 0381's A and B; only 0389 refuses), the un-expire, the
approved → rejected reversal, the post-decision edit and the payload rewrite on
a pending row are each refused by the named trigger; the execution stamp on a
DECLINED row and the existing stamps LAND; the negative control drops ONLY
`approval_requests_decision_is_final` (0381's triggers still in force) and
requires the flip and the re-open to land. `tests/a-decision-once-made-stays-made.test.ts`
reads the migration for the exact rule and the probe for its cases.

### `0390` keeps a queued run's gate where the server put it — unapplied

`0390_a_queued_run_keeps_the_gate_it_was_born_with.sql` (SRV-001, the residual
"an adult can PATCH `family_automation_runs.metadata` to drop `approval_id`").
When an accepted concierge plan lands on the family's "ask first" dial, the
action files an approval and a `family_automation_runs` row whose
`metadata.approval_id` records that a vote stands between the line and the
calendar. The "Do it" button read that key and branched on it — present →
`decide()`, absent → materialise the plan directly. `family_automation_runs_update`
(0251) is `can_manage_family` with no column pin and the table's one trigger is
`set_updated_at`, so an adult could PATCH the key away and tap "Do it": the plan
was materialised with no vote while the two-parent approval stayed pending. The
lead was WIDER than recorded: 0255/0329 also let a manager INSERT a fresh run
row with no approval at all, so a pin on UPDATE alone could never be the fix.

**What closes it** is in the ACTION, live on merge: `executeQueuedRunAction`
and `dismissQueuedRunAction` resolve the governing approval from
`approval_requests` by the plan it names (`payload->>'plan_id'`, which 0389
freezes) and never from the run's metadata; a run that claims an approval
Bubaly cannot find, or whose approval is already decided, does nothing and
says so (three sentences, seven locales). **What this migration does** is keep
the cache honest for the rows the server wrote: rule F — for RLS-subject
callers, once `metadata->>'approval_id'` or `metadata->>'plan_id'` is non-null
it cannot be removed or changed; every other key stays writable. No user
session updates `metadata` today, so it refuses no live path. Deliberately not
attempted: refusing `status = 'executed'` while a pending approval names the
plan, because the approve path closes the run on the deciding parent's own
session after the flip and a second pending approval for the same plan would
make that honest close fail. errcode 42501. Replay-safe.

**Evidence.** `docs/audit/automation-runs-pin-what-a-member-may-queue-check.sql`,
extended: a manager dropping `approval_id` or pointing it elsewhere is refused
by the named trigger; the same manager adding an unrelated key LANDS; the
negative control drops ONLY this trigger and requires the scrub to succeed.
`tests/scrubbing-a-runs-metadata-does-not-skip-the-vote.test.ts` drives the
action against a run whose metadata was scrubbed and against a row born without
an approval, and asserts nothing is materialised until the vote passes.

### `0391` gives the document vault's step-up a counterpart in the database — unapplied

`0391_a_password_alone_does_not_open_the_familys_vault.sql` (O-03, the
document half). Eight document pages ask a parent who enrolled two-step
verification for their code (`requireAal2(ctx, 'documents', …)`), and until
now that page guard was the whole enforcement: every policy on the tables
behind them is a membership or role check, so the same parent's password-only
(aal1) session could read every stored password, alarm code and tax
document, and change or delete them, over `/rest/v1`.

**What closes it**: reusing 0382's `session_cleared_step_up()` (no new
helper), RESTRICTIVE insert, update and delete guards on `family_credentials`,
`household_info`, `tax_documents` and `paperwork_items`, and a RESTRICTIVE
select guard on the first three (the step-up on passwords, binder and tax is a
read gate — the point is not to SEE the secret). Every guard is
`session_cleared_step_up() or not can_manage_family(family_id)`, the rule the
page applies: only a parent or adult is ever asked for a code, so a child or
teen who enrolled an authenticator for their own account is left to the
table's own policies rather than locked out of pages that never offer them a
code. The update guard carries the clause on both halves. Replay-safe.

**Ships on its own.** The application half is live on merge: the paperwork
server actions now ask for the code before touching a row (`paperworkScope`,
mirroring the money actions), send a refused family to the step-up page, and
confirm that a status change and the "marked as handled" stamp actually
landed (a filtered update no longer reports success, and a created calendar
event whose stamp did not land says so instead of inviting a duplicate).

**Deliberately NOT covered**: `public.documents` and the `documents` storage
bucket, the table the finding is named after. `/dashboard/home` writes and
deletes documents rows with no step-up, and a dozen surfaces outside the vault
(the home dashboard's expiring passports, household search, the chat
assistant, which signs file URLs) read sensitive rows on a password-only
session, so a guard would either break them silently or lie ("nothing
expiring"). Closing it needs three owner decisions, recorded in finalaudit's
O-03 row: whether enrolled managers are asked for the code at sign-in; what
the home page may do to vaulted documents; and how to guard stored files
with no documents row.

**Evidence.** `docs/audit/a-password-alone-does-not-open-the-familys-vault-check.sql`:
a control that the only thing refusing is the assurance clause; an enrolled
parent at aal1 reads nothing from the three secret tables and every write on
the four is refused; the same parent at aal2, and a never-enrolled family,
read and write; an ENROLLED CHILD at aal1 keeps exactly what the base
policies allow; the catalogue holds exactly fifteen guards, each carrying the
role clause, and none on documents; and a negative control that drops the
guard (or its role half) and requires the refused read to land. The two
existing credential probes now exclude these guards by what they are
(restrictive and calling the helper), not by name.


### `0419` retires the assistant keys of a parent who leaves the family — unapplied

`0419_a_departed_parent_keeps_no_assistant_key.sql` (SRV-001 l12). An
assistant key (`assistant_links`) is a standing bearer grant over the
household: Siri or Alexa, holding its secret, has `/api/assistant` read the
family's calendar, open tasks and lists aloud and, with the `capture` scope,
file events, notes, groceries and to-dos. Only a parent can mint one (0343),
and the key carries that parent's user_id. Removing a member only sets
`family_members.is_active = false`, and demoting one only changes `role`;
neither touched the key, and the resolver matched on the token hash and
`revoked_at` alone. So a co-parent removed from the household kept a working
key until someone found it on `/dashboard/assistants` (which does not say whose
key each one is) and pressed Revoke.

**What closes it**: an AFTER UPDATE (`is_active`, `role`, `user_id`,
`family_id`) OR DELETE trigger on `family_members`. Whenever the old
(family, user) pair no longer has an active parent row, it stamps
`revoked_at` on that pair's live keys in that family. SECURITY DEFINER with a
pinned search_path, because an adult may remove a parent (0211) but is refused
writes on `assistant_links` by 0343; EXECUTE revoked from the API roles. A
one-time backfill retires the keys already orphaned the same way; it touches
only `revoked_at`, and only on keys whose owner is not an active parent of the
key's family. Replay-safe.

**Ships on its own.** The application half is live on merge:
`resolveAssistantLink` resolves a key only while its owner is an active parent
of its family, and a failed membership read refuses. So production is closed
before this is applied; the migration retires the keys rather than only
refusing them.

**Evidence.** `docs/audit/a-departed-parent-keeps-no-assistant-key-check.sql`:
a parent removed by another parent (with that parent's own JWT), a parent
demoted, and a parent's row deleted each lose their live key; the remover's
own key, the removed parent's key in another household, an already-retired
key's stamp, a child's removal and an unchanged re-save are untouched; the
catalogue carries the trigger for UPDATE and DELETE and a definer function
the API roles cannot execute; and a negative control that drops only the
trigger leaves the removed parent's key live. Measured red with the migration
absent and with a trigger function that does nothing.

### `0420` lets only a released app be installed — unapplied

`0420_only_a_released_app_installs.sql` (SRV-001 l8). `family_apps.status` is
published, beta, coming_soon or retired, and the App Store page drew no
Install button for a coming-soon app — that was the whole rule. 0165's install
policies are `is_family_member(family_id)` and nothing else, so any member,
a child included, could install an unreleased app through the action or over
`/rest/v1`, and the card then showed "Unavailable" with nothing to press.

**What closes it**: two RESTRICTIVE policies on `family_app_installs`, for
INSERT (WITH CHECK) and UPDATE (USING and WITH CHECK), requiring the row's app
to be published or beta, `to authenticated, anon`. DELETE is deliberately left open, so an
install whose app later moved back to coming-soon can always be removed.
Existing rows are untouched. Replay-safe.

**Ships on its own.** The application half is live on merge: `installAppAction`
reads the app's status (strictly — a failed read refuses) and refuses anything
but published or beta with a sentence in seven locales, and an installed app
keeps its Remove control whatever its status now says. In production the
catalogue is empty (no migration seeds `family_apps`) and `/dashboard/app-store`
is linked from nowhere, so this is a boundary set before it is needed.

**Evidence.** `docs/audit/only-a-released-app-installs-check.sql`: a member
installs a published and a beta app; a coming-soon and a retired app are
refused with 42501 and nothing is written; an install cannot be re-pointed at
an unreleased app; an install whose app went back to coming-soon can still be
removed; exactly two restrictive guards and none on delete; negative control:
with the guards dropped the coming-soon install lands. Measured red without
the migration (five named failures).
### `0426`–`0443`, PR #548's block — all unapplied, and four numbers deliberately left empty

PR #548 numbered this block `0318`–`0338`, then `0361`–`0382`, and each time
`main` landed the same numbers first (its own `0318`–`0360`, then #579's
`0344`–`0380` and #581's `0381`–`0387`). It now sits at `0426`–`0443`, in the
range assigned to the PR, in its original order. Fourteen files:

| # | Subject |
|---|---|
| `0426_a_policy_should_say_what_it_checks` | Blanket family-member policies restated with the predicate they check — skipped wherever `main` has already replaced the blanket policy |
| `0428_a_reward_costs_what_the_parent_set` | An economy redemption names a reward and is charged that reward's price; `economy_decide_redemption` (0196) replaced in place |
| `0429_a_family_cannot_write_its_own_entitlement` | `subscriptions` and `billing_customers` are not the family's to write |
| `0430_a_health_record_is_not_a_siblings_to_rewrite` | Nine health tables |
| `0432_a_guardian_number_belongs_to_one_family` | A unique index on the Guardian phone number |
| `0433_the_terms_of_a_deal_are_fixed_when_it_is_struck` | Marketplace offer/order terms fixed once struck |
| `0434_a_prescription_is_a_parents_to_write` | Medications |
| `0435_a_childs_own_record_is_not_theirs_to_rewrite` | `grades` and `screen_time_limits` |
| `0438_a_diagnosis_is_not_the_familys_to_browse` | `medical_profiles` reads, and `family_allergies()` for the household's allergies |
| `0439_a_reward_is_paid_for_with_points_that_exist` | A reward-balance trigger on `reward_redemptions` |
| `0440_a_device_is_buzzed_once_per_notification` | `push_deliveries` |
| `0441_an_email_event_is_counted_once` | `apply_resend_campaign_counter()` |
| `0442_a_childs_milestones_are_a_parents_to_mark` | `independence_milestones` |
| `0443_a_family_gets_one_default_list` | `ensure_default_grocery_list()` / `ensure_default_todo_list()` (DATA-007) |

**Deploy coupling, where it was checked.** `0438` is **coupled with app code**:
`addFromMealPlan` (`lib/services/groceries`) and the meal service
(`lib/services/meals`) read allergies through `family_allergies()` with no
missing-function fallback, so on a schema without `0438` both fail closed
("Could not read …") — apply it before, or with, the deploy that ships this
code. `0441` and `0443` are safe before apply: their callers take `PGRST202` as
"not migrated yet" and use the path that ran before. The other files' deploy
order is not asserted here.

**`0427`, `0431`, `0436` and `0437` are deliberately empty.** Each was this
PR's fix for a subject `main` had since closed, and each, laid after `main`'s,
replaced or widened `main`'s rule. They are recorded rather than renumbered, as
`0334` and `0337` are:

| Empty | Was | Duplicates | Shown by |
|---|---|---|---|
| `0427` | a driving score | `main`'s `0365` | `driving-score-write-boundary-check.sql`: with it, a teen erases the trip they logged |
| `0431` | safety check-ins | `main`'s `0379` | `locator-write-boundary-check.sql` step 6: with it, a child files a check-in naming no member (and a parent can no longer file one for a child) |
| `0436` | behaviour-note authorship | `main`'s `0377` | `access-record-write-boundary-check.sql`: with it, a child rewrites a note they logged |
| `0437` | journals | `main`'s `0364` | `private-journal-check.sql` (main's): 2 failures with it |

**Evidence.** A private PG16 database replayed from empty: 412 migrations
applied, 0 failed; `docs/audit/run-probes.sh` twice on it, 137 of 137 passed,
none skipped. Each empty number's file was then put back on a copy of that
database and the probe named above went red.
## Ported from the audit branch — `0447`–`0458`, all unapplied

These twelve were written on `claude/logged-in-pages-supabase-7q6vtf`, whose
own numbering (`0318`–`0336`) collided with migrations main had already applied
to its ledger. They are re-applied here one fix at a time, each against main as
it stands, and numbered after main's highest (`0443`, #583; #583 keeps `0444`
and `0445` for itself). Every one was checked for an equivalent already on main
first; where main already covered part of a finding the migration was reduced
to the remainder, and each entry says so under **On main**. Five were not
carried at all, because main already carries the same rule:

- The branch's circle fix (the port's `0446`, `marketplace_create_circle`'s
  search_path reaching `extensions`) is main's `0444`, which arrived with #609
  while #586 was open and installs the identical function. The port's file is
  removed; the analysis below is kept under that heading because it is still
  the explanation of what `0444` fixes.

- The branch's `0329` (SEC-017: gift links, gift payments, Pay-IDs and savings
  goals were member-writable) — main's `0350` and `0378` had already rebuilt
  every write policy on those four tables as a manager write. Its probe,
  `docs/audit/money-decision-rows-check.sql`, is carried and passes against
  main's policies; it also holds the general rule that no money function reads
  a row a non-manager can rewrite.
- The branch's OAuth token store fix (the port's `0393`) is main's `0406`
  (`social_account_tokens` service-role only); `docs/audit/sensitive-role-boundary-check.sql`
  holds it, with the port's service-role leg kept.
- The branch's vault step-up (the port's `0395`) is main's `0391`, which guards
  the same three secret tables and `paperwork_items`, and asks only a manager
  for the code, as the app does; `docs/audit/a-password-alone-does-not-open-the-familys-vault-check.sql`
  holds it.
- The branch's profile visibility fix (the port's `0404`, PRIV-002) is main's
  `0426`, which installs the identical `profiles_select_self`;
  `docs/audit/profile-visibility-ends-with-membership-check.sql` and
  `tests/profile-visibility.test.ts` now hold `0426`.

**None of these is applied to production**, for the same reason as everything
from `0318` on (see the top of this file). With main merged in after #583, all
thirteen replay cleanly on the harness from nothing (441 migrations, none
failing) and all 173 probes pass there, `plpgsql-bodies-resolve-check.sql`
included.

**Deploy ordering.** The application on main is correct before and after each
of these, so none gates a deploy:

| Migration | Needs code? | Before it is applied |
|---|---|---|
| `0447` investment approval | no | approving an order raises 42804 (as today) |
| `0448` single-choice poll | no | a forged extra vote is accepted |
| `0449` family timezone | no | the app refuses a bad zone; the table does not |
| `0450` feedback bucket private | yes, in this change; reads both forms | screenshots readable by URL |
| `0451` chore disputes | no | a sibling can file a dispute in another child's name |
| `0452` proxy-bid ceiling | yes, in this change; reads both schemas | rivals can read a leader's ceiling |
| `0453` Guardian call history | no | a member can write a call record |
| `0454` onboarding claim | the action's own check ships with it | the action refuses; the RPC does not |
| `0455` concierge backfill | no | runs decided earlier stay on Needs-you |
| `0456` service-only functions | no | two server functions are callable with the anon key |
| `0457` auction close | no | no auction closes (as today) |
| `0458` member login link | no | a manager can write a stranger's login onto a member row |

### The port's `0446`, now main's `0444` — a sharing circle could never be created

*Not carried: main's `0444` installs the identical function. The analysis stands.*

`marketplace_create_circle` is `security definer` and pinned
`set search_path = public`. Pinning is the correct instinct for a definer
function — an inherited search_path lets a caller shadow an unqualified object
and have the definer execute it with elevated rights. But **Supabase installs
pgcrypto into the `extensions` schema, not `public`**, so this pin excluded the
one function the body calls:

```
NOTICE:  marketplace_create_circle -> FAILS:
         function gen_random_bytes(integer) does not exist (42883)
```

Measured directly on the schema:

```
set search_path = public;              select gen_random_bytes(8);  -- ERROR 42883
set search_path = public, extensions;  select gen_random_bytes(8);  -- \x9f4c...
```

**This is not a recent regression.** `0176_marketplace_circles.sql:133` declared
the same bare pin when the function was born, so **no family has ever created a
sharing circle** — the feature has been dead since it shipped. `0314` then fixed
a genuine ambiguous-character bug in the code generator (`translate` runs before
`upper`, so a lowercase `o`/`i` was uppercased back into the character the line
existed to remove) inside a generator that never reached the point of generating.

The fix pins `public, extensions`, matching the working precedent already in the
tree: `0238`'s `sync_blog_image_provenance` pins the same pair and calls
`digest()` happily. **Adding `extensions` does not loosen the pin** — the schema
holds extension functions, is not writable by `authenticated`, and so cannot be
used to shadow anything in `public`. `marketplace_join_circle` and
`marketplace_leave_circle` keep their bare `public` pin, because they call
nothing from `extensions` and a search_path should name what the body needs and
no more.

**What this is not:** `invites.token` (`0002_tables.sql:71`) also calls
`gen_random_bytes`, but as a COLUMN DEFAULT. A default's function references
resolve to OIDs when the column is declared, so the search_path in force at
insert time is irrelevant and that call site is sound. Function bodies resolve
at call time; that is the whole difference, and it is why a grep for the call
finds two sites and only one of them is broken.

Held by `tests/definer-search-path-pinned.test.ts`, which already asserted that
every definer function *pins* a search_path — a rule this function passed while
being broken. It now also asserts that a pinned search_path **reaches what the
body calls**, resolving each function's effective (last `create or replace`)
definition so it judges the database as it stands rather than flagging `0176`
forever. Reverting `0444` turns it red.

Verified end to end against a local stack with all 318 migrations applied:

```
NOTICE:  created circle 016a65fc-5db8-4909-856b-12c489407a81 with code JRQAKE2C
```

Until this is applied, production's marketplace circles cannot be created at all.

### `0447` — a parent could reject an investment order and never approve one

`invest_decide_order` has two outcomes and only one of them has ever worked.
Measured as a manager against a funded wallet and a pending buy:

```
invest_decide_order(APPROVE) FAILS: column "direction" is of type
                             wallet_txn_direction but expression is of type text (42804)
invest_decide_order(REJECT)  -> {"ok": true, "status": "rejected"}
```

The ledger insert on the approval path writes `direction` from a CASE:

```
case when v_order.side = 'buy' then 'debit' else 'credit' end,
```

A bare string literal is of type `unknown` and Postgres coerces it to the target
enum — which is why `'adjustment'` and `'completed'` on the two lines directly
above it are fine. **A CASE over two such literals is not `unknown`**: it
resolves to `text`, and there is no implicit cast from `text` to an enum:

```
insert into t(direction) values ('debit');                          -- OK
insert into t(direction) values (case when true then 'debit'
                                      else 'credit' end);           -- 42804
```

So `type` and `status` on adjacent lines of the same INSERT are correct and
`direction` is not, which is the whole reason it survived review: the line reads
exactly like its neighbours.

**The asymmetry is why nobody noticed.** Rejection returns before that INSERT, so
it works — a parent can decline a child's investment for ever and the feature
looks alive. Only approval throws, and it has thrown since `0196` created the
function. The definition was never replaced, so no child has ever had a buy or
sell order filled.

`0447` adds the cast and changes nothing else; the rest is `0196`'s text
verbatim, so it reviews as a one-line diff.

Held by two probes. `docs/audit/invest-order-fill-check.sql` exercises BOTH
branches — `buy` takes 'debit', `sell` takes 'credit', and a fix casting only one
would leave half the feature broken while a buy-only probe called it green — and
asserts on the ledger balance and the shares on the books rather than on the
returned `{"ok": true}`, which is a claim rather than an outcome.
`docs/audit/plpgsql-bodies-resolve-check.sql` is the general one: it resolves
every plpgsql body in `public` (70 functions, trigger bodies checked against each
relation that fires them) against the live catalogue. That is what found this,
and it is what would have found the circle bug (`0444`) — a plpgsql function binds its SQL at CALL
time, so a body can be catastrophically wrong and still install, deploy and pass
CI cleanly.

Until this is applied, no investment order can be filled in production.

### `0448` — a single-choice poll would take every choice

`family_polls.kind` is `single` or `multi`, and `voting-module.tsx` enforces the
difference in the browser:

```
if (poll.kind === 'single' && mine.size > 0) {
  // Clear the prior selection first; if this fails, do NOT insert or the
  // single-choice poll ends up with two votes for this member.
```

The comment is exactly right about the consequence. It was also the only thing
enforcing it: `family_poll_votes` carries `UNIQUE (option_id, member_id)` — one
vote per OPTION, correct for a `multi` poll and no rule at all for a `single`
one — and the table is client-reachable.

**Measured, as a child of the family:**

```
SINGLE-choice poll: one member cast 3 votes across 3 options
```

`voterCount` and the result bars read straight from these rows, so the poll
reports a result the family never gave.

**A trigger, not an index**, because the rule depends on `family_polls.kind` in
another table and a unique index cannot reach across one. That also changes how
pre-existing rows are handled, deliberately: `0316` had to REFUSE to apply while
duplicates existed, because a unique index cannot be created over rows that
violate it. A trigger governs new writes only, so `0448` installs regardless,
leaves existing rows untouched, and REPORTS what is already in the data as a
notice — silently deleting a family's recorded votes is not a migration's
business either.

It takes `for update` on the poll row, because a trigger that only SELECTs
before it INSERTs is `0317`'s defect again: two simultaneous votes each read "no
existing vote" and both land. It fires on UPDATE as well as INSERT, because
without that arm a member votes once legally and then re-points a second row at
the same poll — a path the probe confirms is real.

Held by `docs/audit/poll-single-choice-check.sql`, whose six controls are
load-bearing in both directions: a guard that simply forbade a second vote would
break MULTI polls, and one keyed on `poll_id` alone would stop a second MEMBER
voting.

Until this is applied, a single-choice poll can be stuffed in production.

### `0449` — a family timezone had no constraint, and a typo meant Greenwich

`families.timezone` decides which local day a routine belongs to, what "today"
means, and the day bounds the medication reminder uses.
`components/modules/family-module.tsx` states the failure above the field:
`Intl` throws on an unknown zone, every call site catches and degrades to UTC by
design, so a typo saved silently and left the family on Greenwich time while the
form said "Family profile updated".

Both application paths refuse a bad zone now. `families` carried **no constraint
of any kind**, and `families_update` is reachable by any manager's JWT.

**The guard had to accept exactly what `Intl` accepts**, and getting that wrong
was the real risk here. A guard checking `pg_timezone_names` alone would be
STRICTER than the application and would reject `CST` and `PST`, which the form
offers — closing the product rather than the hole. Postgres keeps IANA names and
legacy abbreviations in two catalogues and `Intl` accepts both:

```
zone              names  abbrevs  union   Intl
CST               f      t        yes     accepted
PST               f      t        yes     accepted
EST               t      t        yes     accepted
US/Central        t      f        yes     accepted
America/Chicago   t      f        yes     accepted
Etc/GMT+5         t      f        yes     accepted
UTC / GMT         t      t        yes     accepted
Amercia/Chicago   f      f        NO      REJECTED
```

The union agrees with `Intl` on every case measured, so the union is the rule.
`CST` being accepted is not an oversight — it is a fixed offset with no DST, so a
family in Chicago choosing it is an hour out for half the year, but `Intl`
accepts it and the form offers it. Which zones to OFFER is a product question;
it is not a reason for the table to disagree with the app.

**A trigger, not a CHECK**: a CHECK may only call IMMUTABLE functions, and
reading `pg_timezone_names` is not immutable — the zone database changes with the
server's tzdata. Declaring a function IMMUTABLE when it is not survives until a
`pg_dump`/restore revalidates every CHECK against a differently-versioned
catalogue.

Held by `docs/audit/family-timezone-exists-check.sql`, whose controls are the
point: five accepted zones plus `CST` and `PST` are exactly what a names-only
guard would wrongly reject. With the trigger dropped it reports 4 failures.

Until this is applied, a direct write can still put a family on Greenwich time.

### `0450` — a feedback screenshot was readable by the whole internet

`supabase/migrations/0450_a_feedback_screenshot_is_not_world_readable.sql`

**On main.** Reduced to the bucket flag. Main's `0369` (a public bucket is not a public listing) had already dropped the unscoped read policy described below and installed "Users read their own feedback-attachments" — the owner's folder, for `authenticated`. What it kept was `public = true`, and the public path is the whole remaining hole, so `0450` flips the flag and re-drops the old policy idempotently. The `owner OR is_super_admin()` policy described below is **not** installed: the admin console reads through the service role, so a JWT-level admin read would be access nothing uses. **Deploy order:** none. The code below reads either a stored public URL or a bare path, and signs through the service role, which works on a public bucket too.

`feedback-attachments` was `public = true` **and** carried an unscoped read
policy:

```
objects | Feedback attachments are publicly readable | SELECT | (bucket_id = 'feedback-attachments')
```

So every object was readable twice over — by the public path, which does not
consult `storage.objects` RLS at all, and by the authenticated path, whose
policy asked only which bucket the object was in. Writes were already scoped
correctly (`auth.uid()::text = (storage.foldername(name))[1]`); reads were not
scoped at all.

These are screenshots taken at the moment something in the product went wrong,
which is to say screenshots of a real family's calendar, children's names,
balances or documents. Object names are UUID-based so they are not enumerable,
and that was the only thing limiting this. An unguessable name is not an access
control, and a URL leaks the ordinary ways.

Measured against the running stack — the same object, the same path, no
credentials of any kind:

```
upload as the service role              -> HTTP 200
unauthenticated GET, bucket public      -> HTTP 200, 67 bytes
unauthenticated GET, bucket private     -> HTTP 400, "Bucket not found"
unauthenticated GET of a signed URL     -> HTTP 200, 67 bytes
```

**Why this one could be closed when `family-media` (SEC-001) still cannot.**
Exactly one surface renders these objects: `components/admin/feedback-admin.tsx`,
behind the super-admin gate, reading through the service role. The public Idea
Board selected `image_url` and never drew it. So there was no fleet of
`getPublicUrl` consumers to migrate — only one page to teach to sign, which it
now does with a 10-minute signed URL.

**Code that ships with it** (in this change, and required for the
migration to be safe):

- `lib/storage/feedback-attachment-signing.ts` — signs each distinct object once
  per page render.
- `app/(app)/admin/feedback/page.tsx` — resolves before rendering.
- `app/(app)/feedback/page.tsx` — stops selecting `image_url` altogether.
- `app/(app)/feedback/feedback-attachment-upload.tsx` — records the storage
  **path**; `getPublicUrl` on a private bucket returns a string that resolves to
  nothing, and storing one would record a value that looks usable and is not.
- `lib/storage/feedback-attachments.ts` — `feedbackAttachmentPath` reads either
  form, so rows written before this migration are **not rewritten** and keep
  working.

The policy that replaces the blanket one is `owner OR is_super_admin()`. The
reasoning needed checking first: the Idea Board is deliberately cross-user
(`feedback_ideas_select` is `auth.uid() IS NOT NULL` — see AUTHZ-006), so a
reader-scoped policy *would* have broken the product if the board drew these
images. It does not.

Held by `docs/audit/feedback-attachment-is-not-world-readable-check.sql`, whose
controls are the point: the uploader must still read their own attachment, or
the fix has taken it away from them. Flipping the bucket back turns it red on
the flag; restoring the blanket policy turns it red twice, on the policy and on
another signed-in user actually reading the row.
`docs/audit/bucket-visibility-is-declared-check.sql` reported `DECLARATION
STALE` the moment the flag changed — which is what it was written to do — and
its declared list now names three buckets, not four.

Until this is applied, every feedback screenshot ever uploaded is readable by
anyone who obtains its URL.

### `0451` — a chore proof named whose chore it was, and anyone could name it

`supabase/migrations/0451_a_chore_proof_belongs_to_whose_chore_it_is.sql`

**On main.** Reduced to `chore_disputes`. Main's `0375` (chore proof is the submitter's) had already rebuilt every permissive policy on `chore_submissions` on the same own-or-manager rule, so the submissions half below is closed there and not restated. `chore_disputes` was untouched on main and still answered only `is_family_member`. The probe asserts both tables: its submissions legs hold `0375`, its dispute legs hold `0451`.

`chore_submissions` and `chore_disputes` were each governed by one policy:

```
chore_submissions | chore_submissions_all | ALL | is_family_member(family_id)
chore_disputes    | chore_disputes_all    | ALL | is_family_member(family_id)
```

`is_family_member` answers "is this user in the family" and says nothing about
**which member the row names**. So any member could insert a submission against
another child's chore assignment, or open a dispute the row attributed to that
child.

The app layer had the same gap, and it is fixed alongside this migration:
`submitProofAction` and `disputeSubmissionAction` loaded their row filtered on
`family_id` only and then wrote `member_id: assignment.member_id` — the
assignee, not whoever sent the form. A sibling could complete a child's chore
for them, file a failing photo against it and have the parent's queue reject it
in their name, or raise a dispute the event log said that child had raised.

**The rule is the row's own member OR a manager**, not managers-only.
Submitting proof of your own chore *is* the child's half of the product — the
kids page exists for it — and a parent submitting on a child's behalf is a real
case that is kept. Same shape `0335` gives `member_locations`.

Restrictive, so it ANDs with the family policy already there; INSERT and UPDATE
both carry it, because without the UPDATE half a member could insert a correctly
attributed row and then re-point it.

`0222` already stops a member moving a submission INTO a manager-decision
status, and deliberately lets members submit (pending) and dispute (disputed).
This narrows **whose** submissions and disputes they may create; it does not
touch that.

Held by `docs/audit/chore-proof-ownership-check.sql`. Measured against the
pre-migration schema:

```
BREACH: a sibling submitted proof against another child's chore (rows: 1)
BREACH: a sibling re-attributed an existing submission (rows: 1)
```

and the control that matters more — making the rule managers-only instead
reports **"CONTROL FAILED: the assignee was refused their own submission — the
fix took the kids page away"**.

**Code that ships with it** (in this change): the assignee-or-manager
check in both actions, the dispute event log corrected to name the actual actor
rather than the assignee, and the same rule added to two more actions the new
`tests/a-family-action-says-whose-row-it-is.test.ts` found —
`requestAllowanceAction` (any member could raise an allowance request against
any child's wallet) and `requestRedemptionAction` (any member could spend
another child's tokens, since `memberId` was caller-supplied and only checked to
be in the family).

Until this is applied, a direct PostgREST call with a child's session can still
submit and dispute in a sibling's name, even though the product path cannot.

### `0452` — a proxy bid's ceiling was readable by the people bidding against it

`supabase/migrations/0452_a_proxy_bid_ceiling_is_secret.sql`

**On main — deploy order: none, and that is deliberate.** The application reads the reserve facts through `lib/marketplace/reserve-view.ts`, which asks for the two new columns and, only when Postgres says one of those columns does not exist (42703), reads `reserve_cents` instead and derives the same two facts with `reserveMet()`. So the app is correct on a database this has not reached (production today) and on one it has. Held by `tests/a-reserve-read-works-before-and-after-0452.test.ts`.

> **Deploy-coupled, in both directions.** The code on this branch selects
> `has_reserve` and `reserve_met`, which exist only after 0452; code from before
> this branch selects `reserve_cents`, which 0452 refuses. Apply 0452 **with**
> the deploy that carries this code — not before it, not after it. Deploying
> the code first breaks the auction board and the item page (`42703 column does
> not exist`); applying the migration first breaks them the other way (`42501
> permission denied`). Every other surface is unaffected.

`marketplace_place_bid` runs a proxy auction, and 0183's own column comments
call two values secret:

```
reserve_cents      bigint,                      -- hidden floor
highest_max_cents  bigint not null default 0,   -- current leader's hidden proxy max
```

Nothing hid them. `marketplace_listings` granted table-level SELECT to
`authenticated`, and the circle read policy lets every family in a sharing
circle read every listing shared there — so every rival bidder could read both.
`marketplace_bids_select` let the seller's family read each bidder's `max_cents`.

Measured over PostgREST with three real accounts in one circle:

```
Alice bids "up to $500"          -> leading, price $10.00
Bob selects highest_max_cents    -> 50000   (reserve_cents -> 20000)
seller selects max_cents         -> [50000]
Bob bids exactly 50000           -> leading: false, current_cents: 50000
```

Alice still wins — at her **entire** maximum. The engine's "does not beat the
standing proxy" branch prices a challenger at `least(highest_max_cents, p_max +
increment)`, so bidding the leader's ceiling exactly sets the price to it. That
is shill bidding with perfect information; the seller had it by default. A blind
$300 bid would have left the price at $300.50.

**The fix is column privileges.** Table-level SELECT is revoked from `anon` and
`authenticated` and re-granted on every column except the secrets; the column
list is computed inside the migration. The bid engine is SECURITY DEFINER and
keeps full access; INSERT and UPDATE grants are untouched (a seller still sets a
reserve); the service role keeps everything. Realtime's `apply_rls` filters each
column through `has_column_privilege`, so the live bid feed stops carrying
`max_cents` as well. The UI's two needs — is there a reserve, has it been met —
become stored generated columns mirroring `reserveMet()`.

**A trap this sets, stated so it is not discovered in production:** a column
grant does not extend to columns added later. Any future migration that adds a
column to `marketplace_listings` or `marketplace_bids` must `grant select
(<column>) … to anon, authenticated`, or every client read naming that column
fails with `42501`. The migration's self-check and the probe both assert the
selectable set is exactly "every column minus the secrets", so the omission
fails CI rather than a user.

Held by `docs/audit/proxy-bid-ceiling-is-secret-check.sql`. Against the
pre-migration grants it reports four findings, including
`BREACH: a rival read the leader's proxy ceiling (50000)` and
`BREACH: the seller read the bidders' maxima (50000)`; withholding `reserve_met`
as well reports `CONTROL FAILED: … the fix took the reserve badge away`; and
adding a column without its grant reports
`REGRESSION: ordinary columns are not selectable`.

**Code that ships with it** (in this change): the item page, the auction
panel and the auction board read `has_reserve` / `reserve_met` instead of the
figure — the board had been serialising `reserve_cents` into every viewer's page
props; `components/modules/marketplace-module.tsx` names its columns instead of
`select('*')`, which would now fail; `AuctionView` in
`lib/marketplace/auction.ts` is the client's type, with no `reserveCents`.

Until this is applied, any member of a sharing circle can read the ceiling of
every auction shared there, and any seller can read every bidder's maximum.

### `0453` — Guardian's screening decisions were anyone's (closes AUTHZ-005)

`supabase/migrations/0453_guardian_screening_is_the_parents_decision.sql`

**On main.** Reduced to `guardian_communications`. Main's `0318` and `0345` had already rebuilt the write policies on `guardian_contacts`, `guardian_member_profiles` and `guardian_suggestions` as manager writes, which closes the six breaches below. They left `guardian_communications` with a permissive INSERT for any member ("Service can insert guardian_communications" checks only `is_family_member`), so a child could still write a call or text record into the history the learning run reads. `0453` guards that table's INSERT, UPDATE and DELETE and nothing else.

Not deploy-coupled: no application code changed with it, and every product
writer of these tables was already parent-only or the service role.

Guardian screens a family's calls and texts. `guardian_routing_rules` was
already manager-only, but the tables that actually decide who rings through
were `FOR ALL is_family_member`: `guardian_contacts` (each caller's trust
level), `guardian_member_profiles` (each member's handling per trust level, and
whether screening is on at all) and `guardian_suggestions` (proposals a parent
approves — `guardian_review_suggestion` applies whatever `proposed_*` the row
holds at that moment). AUTHZ-005 recorded this from the policy source and asked
for a reproduction before a repair. Reproduced as a child on the local stack:

```
BREACH: a child rewrote a pending suggestion before a parent approved it
BREACH: a child raised a blocked caller to immediate_family
BREACH: a child added a trusted contact
BREACH: a child deleted a blocked caller's record
BREACH: a child deleted a parent's manager-only routing rule by deleting the contact it names (cascade)
BREACH: a child fabricated a call record, which the learning run reads
BREACH: a child switched off their own call screening
```

The cascade is the one the policy source could not show:
`guardian_routing_rules.condition_contact_id` is `ON DELETE CASCADE`, so a
member who could delete a contact could delete the manager-only rule attached
to it without touching the rules table.

**The fix**: RESTRICTIVE manager-only insert/update/delete guards on
`guardian_contacts`, `guardian_member_profiles`, `guardian_suggestions` and
`guardian_communications`, in 0217's shape, plus `revoke insert, update, delete
… from anon`. SELECT untouched — a child still sees the family's contacts.
Every product writer was already parent-gated (`upsertContactAction`,
`updateContactTrustAction`, `deleteContactAction`, `upsertMemberProfileAction`,
`updateContextAction`, `assignGuardianPhoneAction`,
`generateGuardianSuggestionsAction`) or the service role (the provider webhooks,
the learning cron).

Held by `docs/audit/guardian-authority-check.sql`: seven findings against the
pre-migration policies, clean after; making contacts manager-only to READ as
well reports `CONTROL FAILED: the child cannot see the family's contacts`.

Until this is applied, a child can undo any screening decision a parent made
about their own calls.

### `0454` — a stranger could onboard into your family as its parent

`supabase/migrations/0454_onboarding_resumes_only_your_own_family.sql`

**Severity: critical.** **Safe in either order** relative to a deploy: the
code on this branch refuses the takeover by itself, and this migration refuses
it by itself. Apply it anyway — it also closes the removed-creator variant the
code check does not.

`onboarding_claim_family` lets an interrupted wizard land on the family it
already started, by resuming from `onboarding_progress.family_id`. That row is
the user's own to write (`user_id = auth.uid()`), and nothing constrained its
`family_id`. The onboarding action then upserts the caller into whatever family
the claim returns **as a parent, with the service role**. Reproduced with real
sessions:

```
fresh account, no family
upserts its own onboarding_progress: family_id = <victim family>   -> allowed
onboarding_claim_family -> {"family_id": <victim>, "created": false}
parent membership upsert                                             -> ok
in its own session: role in the victim family                        -> parent
the victim family's password vault                                   -> [{"label":"Home wifi","secret":"the-real-wifi-password"}]
```

The prerequisite is the family's id. Every family sharing a marketplace circle
with it can read that from `marketplace_circle_members`; every past member
already knows it.

`prepareCalendarFamily` has always refused this (`'Family owner changed'`).
The main onboarding action did not. Three layers now:

1. **The action** (in this change) reads `families.created_by` for a
   resumed claim and refuses it unless it is the caller, *before* writing the
   membership. This protects production from the moment the code deploys.
2. **The function** resumes only a family the caller created and that has no
   other login member. The second condition also stops a creator removed from
   their own family re-onboarding back in as a parent — which the code check
   alone would allow, since they did create it. A progress row that fails the
   check is replaced by the new family rather than coalesced behind it.
3. **The row**: clients lose INSERT on `onboarding_progress` and UPDATE on its
   `family_id` (and `id`, `user_id`, `created_at`); every writer of `family_id`
   is the service role. `prepareCalendarFamily`'s own update of `source` and
   `status` keeps its columns.

Held by `docs/audit/onboarding-claim-ownership-check.sql`: five findings
against the pre-0331 function and grants (the takeover, the removed creator,
both row writes, a progress row left naming the victim); two when only the
function is fixed; and revoking the calendar path's columns as well reports
`CONTROL FAILED: the calendar setup path lost the columns it updates`.

As with 0452, a column grant does not extend to columns added later: a future
migration adding a column to `onboarding_progress` that clients must update
needs its own `grant update (<col>)`.

### `0455` — decided concierge runs stayed on "Needs your decision"

`supabase/migrations/0455_decided_concierge_runs_leave_needs_you.sql`

**Data only. Apply with, or after, the deploy that carries DATA-018's code.**
No schema change and no deploy coupling in either direction. Runs the old code
decides after 0455 runs would still be stuck, and re-running its `UPDATE` by
hand is safe and idempotent.

A concierge run queued for approval is written with `status = 'pending'` and
`state = 'awaiting_approval'`. Approving or dismissing it wrote `status` only,
so `state` never moved. The Needs-you page lists runs by `state`, and
`displayRunState` prefers `state` whenever it isn't the default. So every run
a parent ever decided this way is still listed as waiting on them. On the local
database, as a parent, after one dismissal and one approval:

```
Waiting for approval: Dinner [status=dismissed, state=awaiting_approval]
Dinner planned              [status=executed,  state=awaiting_approval]
```

The concierge actions now write both columns, claim the run before applying
it, and hand it back to the queue if applying fails. 0455 moves the rows
decided before that, using the mapping the code already defines
(`LEGACY_RUN_STATUS_TO_STATE`: executed → completed, dismissed → cancelled). It
touches only the contradictory pair: a status that says decided and a state that
says awaiting approval. No writer produces that pair on purpose. It ends with a
self-check that raises if any such row remains.

Verified locally: two stuck rows moved (`dismissed → cancelled`,
`executed → completed`), a genuinely pending control untouched, and a
second application exits 0.

### `0456` — two server-only functions were callable with the anon key

`supabase/migrations/0456_service_only_functions_are_service_only.sql`

**Severity: high. Safe in either order** relative to a deploy: both app callers
already use the service client.

`wallet_reserve_card_auth` (0155) places a `processing` debit hold on a child's
spend bucket. `marketplace_place_bid_unchecked` (0184) is the raw bid engine
behind the checked `marketplace_place_bid` wrapper. Neither checks its caller,
because both were meant for the server only. Their migrations revoked EXECUTE
from `public`, which is how vanilla Postgres is locked down. On Supabase, the
default privileges grant EXECUTE on every new function **directly** to `anon` and
`authenticated`, and a revoke from `public` leaves those grants in place. 0221
found this for `authenticated` on the bid function and revoked that one role;
`anon` kept it.

Measured on the local Supabase stack with **only the public anon key**:

```
wallet_reserve_card_auth(<family>, <child wallet>, 2000, …)  -> true   spendable 2000 -> 0
marketplace_place_bid_unchecked(<listing>, <another family's member>, <that family>, 5000000)
                                                            -> {"ok":true,"leading":true}
```

After 0456: both refused with `42501` for anon and for a signed-in member. The
Issuing webhook's service-role hold still works (2000 → 1500), and a member
bidding as themselves through the checked wrapper still works.

**After applying, consider auditing production for forged holds and bids:**
`wallet_transactions` rows with `type = 'card_spend', status = 'processing'`
whose `stripe_ref` matches no Stripe Issuing authorization, and
`marketplace_bids` whose bidder family never had a member place them. The
function records no caller, so neither can be told apart from genuine rows
from the database alone.

### `0457` — no auction could ever close

`supabase/migrations/0457_an_auction_can_close.sql`

**Severity: high (a feature that has never worked). Safe in either order.**

`marketplace_close_auction` (0185) began with
`if current_user <> 'service_role' then raise exception 'forbidden'`. Inside a
SECURITY DEFINER function `current_user` is the owner, so this refused every
call, including the settlement cron's. Called exactly as
`app/api/cron/close-auctions` calls it, through the service client, it answered
`{"code":"P0001","message":"forbidden"}`. The cron logs "settlement failed;
leaving it retryable" and moves on, so every ended auction has stayed
`available`: no winner claimed, no order, no notification, and new bids are
refused as `ended`.

0457 re-creates the function from its live definition with only that line
changed. It now tests `auth.role()`, which reads the request's JWT, the same
test the chore and reward guards use. It also revokes the client roles.
Verified locally: the cron's call now claims the listing for the highest bidder
and creates a confirmed order, and `anon` gets `42501`.

**Operational note:** the first settlement run after 0457 closes *every*
auction that ended while the function was dead, up to the cron's batch size per
run, and notifies each winner and seller, possibly about auctions that ended
long ago. Review the backlog before applying if that would surprise families:
`select count(*) from marketplace_listings where sale_format = 'auction' and
status = 'available' and auction_ends_at < now();`. Also check whether any of
those auctions' leading bids came through the SEC-024 hole (0456) before
letting the backlog settle.

### `0458` — any account could link a stranger's login into its own family

`supabase/migrations/0458_only_the_server_links_a_login_to_a_member.sql`

**Severity: high. Safe in either order** relative to a deploy: nothing in the app
writes `family_members.user_id` from the browser.

`fm_insert` and `fm_update` let a family's parent or adult write every column
of their own family's member rows, `user_id` included, and every account is the
parent of the family it made. Writing another user's id onto a member row made
that user a co-member, and `profiles_select_self` shows co-members' profiles to
each other. The feedback board shows every idea's `author_id` and every vote's
`user_id` to any signed-in account, so the ids were there to take.

Measured on the local database as a signed-in parent, before 0458:

```
insert a member row carrying another user's id         -> succeeded
update an existing member row to another user's id     -> succeeded
select from profiles where id = <that user>            -> email, full name, date of birth, phone
update a co-parent's row to user_id = null             -> succeeded
```

0458 adds a SECURITY INVOKER trigger that refuses a change to `user_id` when
the statement runs as `authenticated` or `anon`. The server (service role) and
the database's own definer functions (`accept_invite`, `handle_new_family`,
`ensure_family_for_user`) run as other roles and are unaffected. After 0458
all four are refused with `42501`. Adding, editing and removing members, a new
family's creator becoming its parent, and the service role linking a child
login all still work. `docs/audit/member-login-link-check.sql` proves both
halves (58/58 on the local stack and on the exact CI image, and the migration
re-applies cleanly onto an existing schema).

**After applying, consider checking production for links planted before it:**
member rows whose `user_id` has no matching accepted invitation, is not the
family's `created_by`, and is not a child login the server created. The row
records no writer, so the database alone cannot tell a planted link from a
real one; the check narrows the list for a person to review.

## `0459` — a family's photos were readable by anyone holding the link (SEC-001)

`supabase/migrations/0459_family_media_is_read_by_the_family.sql`

**Severity: critical (private family media on the open internet). Deploy order:
apply after a release in which every reader signs, which production already
serves** (`0c62fb4c`, "Every family photo is read through the viewer's own
signature", merged 2026-09-26 and live since; every production revision since
has carried it). On a database serving an older build, photos would show as
broken images, not leak.

`family-media` holds Photos, Create-Memory, Message attachments, Reminder
images, Closet and Inventory. `0216` created it `public = true`, so the public
path served every object to any request with no session, and 0216's
member-scoped SELECT policy governed only the authenticated API. The object's
URL was its only credential, and it outlived the row and the member's removal.

0459 changes only the flag. 0216's "Family members can read their media" policy
then decides every read: every reader signs through `signFamilyMediaRefs` with
the viewer's own session, which Storage refuses unless the viewer belongs to
the family in the path's first segment. Stored rows are not rewritten; the
readers accept a stored public URL or a bare path.

Measured on the local stack (real Storage API over HTTP), one photo uploaded by
a member of family A:

```
anonymous GET of its public URL, bucket public   -> 200, the photo's bytes
anonymous GET of its public URL, bucket private  -> 400 "Bucket not found"
family A member: createSignedUrl, then GET       -> 200, the photo's bytes
family B parent: createSignedUrl / download      -> refused ("Object not found")
anonymous:       createSignedUrl                 -> refused
```

`docs/audit/family-media-answers-to-the-family-check.sql` holds the policy half
(red on the flag before 0459, green after; a member of another family and an
anonymous caller read nothing, the uploader and another member of the family
read the photo); `docs/audit/bucket-visibility-is-declared-check.sql` no longer
declares `family-media` internet-readable.

**After applying:** open a photo, a message attachment and a reminder image as
a member (they render through signed URLs) and fetch one stored
`/storage/v1/object/public/family-media/…` URL with no session (it answers 400).

## `0462` — a family that could not see a listing could still buy it (DB-RPC-M01)

`supabase/migrations/0462_a_listing_is_acted_on_only_by_who_can_see_it.sql`

**Severity: high (another family's listing taken off the market). Deploy
order: any; no application change is needed.** Every caller already maps the
refusal (`not_found` → "that listing no longer exists").

A marketplace listing is visible to its own family and to the families in a
circle it is shared into. The three SECURITY DEFINER functions that act on a
listing never asked that, and the offers INSERT policy checked only the row's
own family. Measured on the local stack as a parent of a family in no circle
the listing was shared with, who could SELECT neither listing, given its id:

```
marketplace_place_bid(auction, …)        -> {"ok": true, "leading": true}
marketplace_negotiation_offer(sale, …)   -> {"ok": true, …}
marketplace_buy_now(auction, …)          -> {"ok": true, "order_id": …}   listing 'claimed'
insert into marketplace_offers (…)       -> INSERT 1                      listing 'pending'
```

0462 adds `marketplace_listing_visible_to(listing, family)`, which checks it in
the three functions. It puts `0311`'s same-family reference guard on
`marketplace_offers`, because an offer is the in-family flow. It also adds a
restrictive visibility insert policy on questions, saves and collection items.
`docs/audit/a-listing-is-acted-on-only-by-who-can-see-it-check.sql` shows 15
findings before and 0 after, with controls that a circle member still bids,
negotiates, asks, saves and buys, and the seller's own family still files an
offer.

**After applying:** as a member of a circle, open a shared auction and place a
bid, which should succeed. Then check production for orders, negotiations,
bids and offers whose family could not see the listing when the row was
written. The rows record no visibility at write time, so this narrows the list
for a person to review rather than proving anything.

## `0463` — a member could rewrite another member's read receipts and reactions (DB-RPC-M02)

`supabase/migrations/0463_a_read_receipt_is_the_readers_own.sql`

**Severity: medium (chat integrity inside a family). Deploy order: any.** The
product's writers already change only the caller's own entry.

`0367` left `read_by`, `reactions` and `is_pinned` on `family_messages` open to
every member, because other members legitimately change them, and never said
whose entry. Measured as a child: one update removed Dad's read receipt and his
reaction from Mom's message. 0463 adds a trigger on INSERT and on any UPDATE of
either column that lets only the caller's own id enter or leave `read_by` or
any emoji's list, and keeps `reactions` an object of arrays. `is_pinned` and the
service role are unaffected. `docs/audit/a-read-receipt-is-the-readers-own-check.sql`
shows 6 findings before and 0 after, with controls that the reader still marks
read, reacts, unreacts and pins.

**After applying:** open a conversation as one member and react to a message.
The unread badge clears and the reaction shows for the other members.

## `0464` — an invited guest could rewrite the household (ROLE-M03)

`supabase/migrations/0464_a_guest_views_the_household.sql`

**Severity: high (an extended-family invite could delete the family's calendar,
chores, documents and more). Deploy order: any.** A guest who tries to write now
gets "You don't have permission …" (42501) instead of a change.

The invite form, `/family/permissions` and the trust engine all describe the
`guest` role as view-only, but nothing enforced it. Measured on the local stack
as an active guest: C R U D on `calendar_events`, `chores`, `documents`,
`grocery_items`, `meals`, `notes` and `reminders`, and C R on
`chore_assignments`. 0464 adds a BEFORE INSERT/UPDATE/DELETE guard trigger on
those eight tables that refuses a caller whose role in the row's family is
`guest`. Reads, the service role and every other role are unaffected.
`docs/audit/a-guest-views-the-household-check.sql` requires a guest's measured
access to equal the page's guest row: 8 findings before, 0 after.

**Related to ROLE-SCOPE-001 (the owner's call on what a guest and a caregiver may see).** 0464 implements only the piece every description agrees on, that a guest does not write. Skip it if the owner decides guests should write.

**After applying:** as a guest, open the calendar and try to add an event. It
should be refused with the permission message. As a parent, add and delete one,
which should succeed.

## Numbering from `0475` on — retired holes, and the order a release applies

Production applies migrations with `supabase db push`, in version order, and
the CLI refuses a file numbered below the last version the remote ledger
records unless it is given `--include-all`, which the production workflow does
not pass. So a number below main's high-water mark that no file holds cannot
be released after a higher one. Branches had been reserving such numbers ahead
of landing, and they collided: #834 and #890 both held `0475`/`0476`, #958
waited on `0477` behind them, and `0482`–`0490` were spread over branches that
each had to wait on the lower ones. All of those PRs closed unmerged.

As of 2026-10-04 the 43 holes at or below `0474` are **retired**
(`RETIRED_MIGRATION_VERSIONS` in `scripts/audit-migration-versions.mjs`): no
file may take one, and the reservations that left them — `0465`–`0470`,
`0472`, `0473` among them — are released. Above `0474` the sequence has no
gaps. `npm run db:audit:migrations` fails on either. Nothing below changes
what is already applied: the retained production observation contains192
entries with lexical high-water `0176`, not proof of a contiguous `0001`–`0176`
history or complete correspondence between catalog and ledger.

**Owner decision, 2026-10-04: existing allocations above `0474` are
preserved.** It is recorded on #771 (5985652062) and was confirmed in the Claude
session on #970. A branch that holds a reserved number keeps it; the number is
not reassigned to whichever branch lands first. The preserved map:

| Number | Holder |
|---|---|
| 0475, 0476 | messaging (#834): `messaging_conversation_privacy_and_delivery`, `messaging_notifications_preferences` |
| 0477 | Surge (#892) |
| 0478 | Meals atomic slot writes |
| 0479 | Daniel |
| 0480 | Surge |
| 0481 | Meals delegated actor |
| 0482, 0483 | Daniel |
| 0484, 0485 | Support |
| 0486 | voice read |
| 0487 | card hold |
| 0488 | bill anchor: `a_month_end_bill_keeps_its_day` |
| 0489 | notification once per occurrence |
| 0490 | calendar feed claim: `a_calendar_feed_sync_writes_only_while_it_holds_its_claim` |

Still unresolved: #958's `0477` and the two `0491` candidates. Closing those PRs
did not release the numbers.

**Owner decision, 2026-10-10:** the SQL halves of the 2026-10-10 audit are
assembled as `0477`–`0485`, consecutively from the next free number (see the
allocation table above). The holders the preserved map lists for `0477`–`0487`
take the next free number when they land; `0486` and `0487` are free. `0488`,
`0490` and `0492`–`0494` stay held in `supabase/reserved/`.

**2026-10-12:** the next landing took the next free number, `0486`
(`an_autopilot_card_is_read_by_its_audience`, #1031's follow-up; see the
allocation table above). `0487` is now the next free number. The preserved map,
the holders it names and every file held in `supabase/reserved/` are unchanged.

A migration whose reserved number is above the next free one cannot be released
yet, for two reasons:
- the guard refuses a skipped generation;
- `supabase db push` refuses an out-of-order one.

Such a file is **held** in `supabase/reserved/`, and its probe in
`docs/audit/reserved/`. Neither the replay nor `db push` reads those
directories. The file moves into `supabase/migrations/` under its reserved
number when the sequence reaches it. Code that uses a held migration must work
without it. `0488` is held this way; its entry is below.

### Published branch candidates that are not on main (2026-10-04)

Retiring a hole does not delete anything. These migration files remain on their branches as published candidates, read from all 604 branches on 2026-10-04. Several of them collide with each other. None is on main, and if one lands it takes the next free number then. Names are given without the file extension.

| Number | Candidate | Branches |
|---|---|---|
| 0465 | a_child_reads_only_their_own_prescriptions | claude/f-g09-child-prescriptions |
| 0466 | a_members_language_is_kept_on_their_profile | claude/i18n-001-member-language |
| 0472 | a_babysitter_payment_names_its_own_familys_sitter_and_event | claude/babysitter-payment-reference-guard-7q6vtf |
| 0475 | meal_plan_slot_writes_are_atomic | codex/meal-atomic-writes-20261003 |
| 0475 | messaging_conversation_privacy_and_delivery | claude/f19-messaging-composition-45d8k6, codex/chat-834-ci-replay-repair-20261003, codex/chat-canonical-history-20261003, codex/chat-messaging-goal-20261002 |
| 0476 | meal_plan_delegated_actor_rpcs | codex/meal-atomic-writes-20261003 |
| 0476 | messaging_notifications_preferences | claude/f19-messaging-composition-45d8k6, codex/chat-834-ci-replay-repair-20261003, codex/chat-canonical-history-20261003, codex/chat-messaging-goal-20261002 |
| 0477 | ai_requests_admission_is_atomic | claude/f19-atomic-admission-45d8k6 |
| 0477 | family_memory_sensitive_text_read_rls | codex/family-facts-private-text-20261004 |
| 0478 | meal_plan_slot_writes_are_atomic | claude/notifications-on-meals-composition-20261004, codex/final-meal-composition-20261003, codex/meal-receipt-row-lock-20261003, codex/meal-stable-retry-ui-20261003 |
| 0479 | a_run_with_no_attempts_left_is_abandoned_not_reclaimed | claude/ai-runs-claim-ceiling-20261003, claude/ai-runs-human-restart-budget-20261003 |
| 0480 | a_request_text_is_its_requesters | claude/ai-request-text-privacy-45d8k6 |
| 0482 | a_series_remembers_the_occurrences_it_gave_up | claude/calendar-recurrence-exceptions-20261003, claude/google-sync-exception-dates-20261003, claude/outlook-series-mirror-20261003, claude/outlook-series-push-20261003 |
| 0483 | a_mirrored_series_remembers_the_occurrences_its_source_gave_up | claude/google-sync-exception-dates-20261003, claude/outlook-series-mirror-20261003, claude/outlook-series-push-20261003 |
| 0484 | a_card_refund_is_credited_once | claude/card-hold-reconcile-7q6vtf, claude/card-hold-settles-7q6vtf, claude/card-hold-timeout-release-7q6vtf, claude/issuing-refund-credits-7q6vtf |
| 0485 | a_card_capture_is_debited_once | claude/card-hold-reconcile-7q6vtf, claude/card-hold-settles-7q6vtf, claude/card-hold-timeout-release-7q6vtf, claude/issuing-refund-credits-7q6vtf |
| 0486 | voice_history_is_the_speakers_and_link_logs_are_managers | claude/voice-link-privacy-45d8k6 |
| 0487 | a_card_hold_follows_what_was_captured | claude/card-hold-reconcile-7q6vtf, claude/card-hold-settles-7q6vtf, claude/card-hold-timeout-release-7q6vtf |
| 0488 | a_month_end_bill_keeps_its_day | claude/a-paid-recurring-bill-comes-due-again-20261003, claude/a-subscriptions-next-charge-rolls-on-20261003 |
| 0489 | a_notification_is_written_once_per_occurrence | claude/a-notification-is-written-once-per-occurrence-20261004, claude/notifications-on-meals-composition-20261004 |
| 0490 | a_calendar_feed_sync_writes_only_while_it_holds_its_claim | claude/apple-sync-series-master-20261003, claude/calendar-feed-fidelity-20261003, claude/calendar-recurrence-exceptions-20261003, claude/google-sync-exception-dates-20261003, claude/outlook-series-mirror-20261003, claude/outlook-series-push-20261003 |
| 0491 | a_card_hold_and_a_top_up_do_not_deadlock | claude/wallet-lock-order-45d8k6 |
| 0491 | preserve_recurring_bill_anchor | codex/audit-goal-followups-20261004 |

The colliding pairs are 0475 (meal-plan slot writes, messaging privacy), 0476 (meal-plan delegated actors, messaging notifications), 0477 (AI request admission, family-memory text) and 0491. Two published candidates hold 0491, neither allocation confirmed: #964 at 6e250a00b928970982855fc1e856ea6d5ceba09d (card hold and top-up deadlock, closed unmerged) and draft #969 at 854a990bd24906976231024eeb6c5943ae977da7 (recurring bill anchor). #969 also covers the month-end bill and calendar items below.

Historical evidence, superseded: a landing map proposed in the Claude session on 2026-10-04 would have renumbered the month-end bill, calendar feed and messaging migrations to 0475, 0476, 0477 and 0478 (from 0488, 0490 and 0475/0476). The owner did not adopt it; the decision above preserves the original reservations. Under it, messaging lands as `0475`/`0476`, and the bill anchor (`0488`) and feed claim (`0490`) are held in `supabase/reserved/` until their turn.

## `0495` (reserved, held) — a member invited back came back with their old role

`supabase/reserved/0495_a_member_invited_back_gets_what_the_invite_grants.sql` —
**held**: reserved as `0495` for #981 (confirmed in its comment 6089092821), above the owner's preserved allocations
(`0477`–`0491`) and the held `0492`–`0494`. It stays outside
`supabase/migrations/` until every number below it has landed, so neither the
replay nor `db push` applies it. Its probe is held with it in
`docs/audit/reserved/`.

**Severity: high (authorization). Deploy order: any.** Removing a member sets
`is_active = false` and keeps the row's role. `accept_invite` (0136) then
reactivates that row with `on conflict ... do update set is_active = true` and
never reads the invite's role. So a parent who was removed and later invited
back as a **guest** came back as a **parent**, with every manager power and the
parent-only ones. A removed child invited back as an adult stayed a child.
Measured on a replay of every runnable migration: the removed parent's
`can_manage_family` answered yes.

0495 gives a caller who was not an active member (no row, or an inactive one)
exactly the invite's role. An active member's role does not move, so accepting
a parent invite addressed to oneself cannot promote anyone. Everything else in
0136 is unchanged.

**Second rule, same function: a kid login does not join another family
(child safety).** A kid login's address is synthetic and deterministic from
its username (`child.<username>@kids.bubaly.app`), and any household's parent
or adult may write an invite to any address. So a child who opened a
stranger's join link while signed in was enrolled in that household, where its
adults could message them and the child's own parents could not see it
(reproduced on the same replay). 0495 reads kid identity from the account
itself, in `auth.users`, which only the server writes: its address is on that
domain, or its `app_metadata` carries `bubaly_kid_login: true`, which
`createChildLoginAction` now sets on every kid login it creates. Only the service
role can write `app_metadata`, so the mark survives a later change of address.

It does **not** read kid identity from `child_logins` or from membership. A
household's parent can write a `child_logins` row (0297's policy is
`can_manage_family(family_id)` and nothing more) naming any user, including an
ordinary-email caregiver or guest of their own household, active or not. Owner
reviews 6089395851 and 6092383149 showed that trusting either would let a
household stop that adult from ever accepting another household's invitation.
The replay reproduced it against the earlier predicates. `user_metadata` is not
used, because its owner can edit it.

The same provenance now guards the PIN reset in code (`resetChildPinAction`,
owner review 6092410939). Before any credential is touched, the target
account's address must be exactly `syntheticChildEmail(username)`, read from
the auth server. Otherwise a parent's mapping of a caregiver's or guest's own
account let the reset replace that person's real password.

The join page refuses an account on the synthetic domain before calling the
function, which protects most children while 0495 is held. It is not
protection against a direct RPC call. If the owner wants a kid login in two
households (co-parenting), that should be a parent-to-parent action, not a
child's click.

Remaining limit, recorded rather than smoothed over: a kid login created
before the `app_metadata` mark, whose address was later moved off the synthetic
domain, is not recognised. Its PIN sign-in, which uses the synthetic address,
no longer works either. Making `child_logins` server-written is a separate
proposed policy change (#981 comment 6092615411), not part of this rule.

**Proof:** `.github/workflows/invite-rejoin-role-runtime.yml` replays every
runnable migration. It then requires the held probe
`docs/audit/reserved/a-member-invited-back-gets-the-invited-role-check.sql` to
fail on the defect, applies 0495 twice, and requires the probe to pass. The
passing run covers:
- the kid cases: synthetic with and without a mapping, and an ordinary address
  with the server's mark;
- six adults who must still accept: five mapped by a household's parent,
  including an active caregiver and an inactive guest of that household, and
  one whose own `user_metadata` says child.

Mutation controls: without the address clause, or without the mark clause,
that clause's kid gets in. Trusting `child_logins` instead refuses the mapped
caregiver. With 0495
applied, all 182 other boundary probes still pass.

**Not changed:** SEC-026 (the owner's decision on who may make a parent),
and explicit `social_access_permissions` rows, which also outlive a removal
and may be elevations or restrictions. Those rows are recorded as a lead.

**After approved release:** remove a test parent, invite them back
as a guest, accept as them, and confirm they cannot open family settings. Then
invite a test kid login's address from another test family and confirm the
kid's acceptance is refused. Confirm a test adult who is not anyone's kid login
can still accept an invitation.

## `0496` (confirmed, held) — a child could award themselves XP

`supabase/reserved/0496_a_childs_xp_is_awarded_by_a_parent.sql` —
**held**: `0496`, the first number above `0495`, for #981. It was requested on
#771 in comment 6089394563 and confirmed as a held source and probe reservation
in #981 comment 6092383149, which is not an installation approval. It stays
outside `supabase/migrations/` until every number below it has landed. Its
probe is held with it in `docs/audit/reserved/`.

**Severity: medium (integrity of the chore game; no money moves). Deploy
order: any.** 0354 made `kid_progress` writes manager-only, because "a child
could simply write their own level 50 and every badge"; a child's direct
`UPDATE` now changes nothing. But 0341 had moved every award into two
`SECURITY DEFINER` functions, which RLS does not reach, and their caller check
was still 00430's `is_family_member`. Measured on a replay of every runnable
migration, as a child's session: `kid_progress_apply_completion(family, own
member, 999999, today)` answered `ok: true`, level 141, and
`kid_progress_revert_completion` let the same child set their own current and
longest streak (to 365 in the probe's fixture). A teen, a caregiver and a guest
of the family could do the same. Badges are awarded from those levels and
streaks on the next real approval.

0496 changes only that predicate in both functions, to 0354's
`can_manage_family`, beside the existing service-role branch. Their only caller
is `lib/chores/server.ts`, reached from `finalizeApproval`: with the service
client on auto-approval and with a manager's session in
`approveSubmissionAction`, after `isManager`. So no legitimate award changes.

**Proof:** `.github/workflows/kid-progress-award-runtime.yml` replays every
runnable migration, requires the held probe
`docs/audit/reserved/a-childs-xp-is-awarded-by-a-parent-check.sql` to fail on
the defect, applies 0496 twice, and requires the probe to pass. The probe's
controls: a parent's award and the service path's still land, another family's
child is still refused, and under 0341's predicate the child's self-award lands.

**After approved release:** as a test child, call
`kid_progress_apply_completion` for your own member and confirm `forbidden`;
then approve a test chore as a parent and confirm the XP lands.

## `0497` (confirmed, held) — a family's row could name another family's child

`supabase/reserved/0497_a_childs_wallet_and_guardian_number_stay_in_one_family.sql` —
**held**: `0497`, the first number above `0496`, for #981. It was requested on
#771 in comment 6092501825 and confirmed as a source-only reservation in #981
comment 6092625435, which is not an installation approval. Its probe is held
with it in `docs/audit/reserved/`.

**Severity: medium (privacy and child contact). Deploy order: any.** 0311
named the class: each family-scoped write policy checks only the row's own
`family_id`, so a family may write its id beside another family's member or
wallet. Most such references are inert, because the code that acts on them
also keys by the caller's family. A replay counts 447 single-column foreign
keys between family-scoped tables, 6 of them guarded. The notification roster,
the wallet balance sums and the card hold were checked and are double-keyed.
These five are not, and a service-role consumer acts on the foreign id by
itself:

| Reference | Consumer acting on it |
|---|---|
| `guardian_member_profiles.member_id` | The Guardian voice and screening callbacks dial that member's phone and greet with their name. |
| `gift_links.child_wallet_id` | The public gift page and its AI name that wallet's child. |
| `pay_handles.child_wallet_id` | It resolves to a gift link, so the same page. |
| `child_wallets.member_id` | `issueCardAction` sends that member's name to Stripe as the cardholder. |
| `medication_schedules.medication_id` | The morning brief (notifications cron, service role) embeds `medications(name, …)` through it. The delivered notification does not carry the name (only the count headline and decision titles), but it counts the other family's dose: "2 due today" for 1. The name sits in the brief's internal digest. A session read hides it; the service-role embed does not. |

As family A's parent under RLS, every one of the five writes landed on the
replay. For the schedule, A's parent read 0 of B's medications, yet the
service-role embed returned B's medication name into the brief's internal
digest. The emitted notification carries only its effect on the count, as
`tests/a-foreign-medication-reaches-only-the-briefs-internals.test.ts` pins
(owner review 6092976873). The Guardian and gift consumers are already fixed in code in #981.
0497 makes the database refuse the row, using 0311's existing helper and no
new function. In-app writers use only the family's own members and wallets,
and the helper exempts the service role and session-less writers (migrations,
seeds, backfills). Rows written before it are left alone.

**Proof:** `.github/workflows/family-reference-wave-two-runtime.yml` replays
every runnable migration. It requires the held probe
`docs/audit/reserved/a-childs-wallet-and-guardian-number-stay-in-one-family-check.sql`
to fail with each of the five foreign writes landing, applies 0497 twice, and
requires the probe to pass. The passing run shows:
- the five foreign writes, and an update moving a gift link onto another
  family's wallet, are refused;
- the family's own five still land, and a session-less write is still exempt;
- all five triggers run the helper;
- negative control: with the gift link trigger disabled, the foreign link lands.

`docs/audit/wallet-write-rls-check.sql` is re-pointed so it reads past this one
helper on `child_wallets`; any other `BEFORE INSERT` trigger still trips it.
That is a no-op on the released schema. With 0497 (and 0496) applied, all 183
boundary probes pass.

**After approved release:** as a test parent, try to save a Guardian profile
for another test family's member through PostgREST and confirm 42501; then
save one for your own member and confirm it lands.

## `0498` (confirmed, held) — a guest could still feed the calendar and rewrite grocery lists

`supabase/reserved/0498_a_guest_cannot_feed_the_calendar_or_rewrite_a_grocery_list.sql` —
**held**: `0498`, the first number above `0497`, for #981. It was requested on
#771 in comment 6094699645 and confirmed as a held source and probe reservation
in #981 comment 6094770726. That confirmation is not an installation or
production approval. Its probe is held with it in `docs/audit/reserved/`.

**Severity: low to medium. Deploy order: any.** 0464 (ROLE-M03) refuses a
guest's writes on the eight resources `/family/permissions` names. Two tables
sit just outside that list:
- **`calendar_feeds`:** its only policy is `ALL` for `is_family_member`, so a
  guest subscribed the family to any ICS URL. On the replay that landed 1 row,
  while the same guest's direct event insert was refused. The in-app sync runs
  on the guest's session and is refused at `calendar_events`. The nightly
  `app/api/cron/calendar-feeds` sync uses the service client, which 0464
  exempts, so it can import that feed's events into the family calendar. It
  can do so only once the held 0490's `calendar_feed_apply_sync` exists. On
  this candidate, without it, the importer refuses every event write. It also
  needs the fetch and parse to succeed and the importer's own requirements to
  be met. The SQL proof covers the feed and list rows, not that import chain.
- **`grocery_lists`:** the parent of the guarded `grocery_items`. A guest
  created, renamed and deleted lists (1 row each). Deleting a list that has
  items already failed, through the cascade.

0498 wires 0464's own trigger function onto both tables. There is no new
function, and 0464's eight tables do not change. Every other role writes both
tables as before, and the service role and session-less writers stay exempt.
Only the tables are guarded; the calendar lane's importer, feed actions and the
held 0490 are untouched, and 0490's probe passes with and without 0498.

**Residual, recorded:** feeds a guest already added are not removed by 0498 and
stay eligible for a later service-role sync. Cleaning them up, and any importer
follow-on, belongs to the calendar importer's owner. No production cleanup is
done or proposed here.

**Proof:** `.github/workflows/guest-household-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-guest-cannot-feed-the-calendar-or-rewrite-a-grocery-list-check.sql`
to fail with the guest's writes landing, applies 0498 twice, and requires the
probe to pass. The passing run shows:
- the guest's insert, rename and delete on both tables are each refused with
  0464's own sentence (42501), and nothing changes;
- the guest still reads both tables;
- a parent and a child still insert, update and delete both;
- negative control: with the `grocery_lists` guard disabled, the guest's list
  lands.

Leaving `grocery_lists` unwired in the source fails exactly its five lines.

**After approved release:** as a test guest, try to add a calendar feed and to
rename a grocery list through PostgREST and confirm 42501; then do both as a
test child and confirm they land.

## `0499` (confirmed, held) — a stored file did not answer to the row that names it

`supabase/reserved/0499_a_stored_file_answers_to_its_own_familys_rows.sql` —
**held**: `0499`, the first number above `0498`, for #981. It was requested on
#771 in comment 6094859264 and confirmed as a held source and probe reservation
in #981 comment 6094986591, which is not an installation approval. Its probe is
held with it in `docs/audit/reserved/`.

**Severity: medium (integrity of health and household records; a narrow
cross-family lock-out). Deploy order: any.** The `documents` bucket's four
policies (0007 upload; 0303 read, update, delete) ask only whether the caller
belongs to the folder's family and whether a sensitive `documents` row of any
family restricts the object. storage-api runs upload-with-upsert, update, move
and remove as SQL under the caller's RLS, so these policies are the whole rule.
Measured on a replay of every runnable migration, one row each, rolled back:
- **Insurance card images.** `medical-records-module` uploads them to
  `{family}/insurance/…` and saves the path on `insurance_policies`, whose
  writes are managers' only. A child, teen, caregiver and guest each replaced,
  moved and removed both images.
- **A household document's bytes.** 0464 refuses a guest at the `documents`
  row; the guest replaced, moved and removed the file behind it.
- **A sensitive document's path.** 0007's upload policy never checked
  sensitivity, so where a sensitive document's file was missing, a teen, child,
  caregiver or guest uploaded bytes at its path, which the parent's vault would
  then open.
- **Across families.** A parent of family A inserted, in A, a sensitive
  `documents` row whose `storage_path` names a file of family B. Nothing ties
  the path to the row's family, and 0303's lookup counts any family's row, so
  B's own parent and child then read 0 of their file. It needs the exact path,
  so it is narrow.

0499 changes functions and policies only, with no table, trigger or data
change:
1. `document_object_is_restricted` counts only rows of the object's own family.
   That family is read by a new helper, `document_object_family(name)`, exactly
   as the policies read it: the first folder cast to uuid. Braces, no hyphens
   and upper case all resolve to the same family, and a first folder that is
   not a uuid resolves to null, which both row helpers refuse (fail closed).
   It is a plain SQL function that checks the shape with a pattern accepting
   exactly what the cast accepts before casting, so a storage listing pays no
   subtransaction per object (an exception block would).
   The review of the first cut (6094986591) found it compared the path's text
   instead, so a sensitive document stored under `{family id}` became
   readable and writable by every non-manager; the probe now stores real
   objects under each spelling.
2. A new SECURITY DEFINER helper, `document_object_write_is_refused(name)`,
   bound the same way, is true when an `insurance_policies` row of that family
   names the object and the caller cannot manage the family, or a `documents`
   row of that family names it and the caller is its guest.
3. The upload, update and delete policies gain that clause in every half that
   governs a write; the upload policy also gains 0303's
   `not document_object_is_restricted(name)`. They keep their names, PERMISSIVE
   and `to authenticated`, so the bucket keeps exactly four policies. The read
   policy is unchanged.

**Not changed:** tax-vault and trip-memory files keep their rows' rule, any
member (PROD-002 / ROLE-SCOPE-001, the owner's decision). O-03's step-up for
stored files (D1, D3) stays the owner's. Every other bucket, family-media
included, is untouched. **Recorded lead:** the run executor's
`documents.readDocument` and the super admin's sign and delete use the service
role on a row-supplied `storage_path` without checking that it lies in the
row's family; that is the AI-runs and admin owners' call.

A refused update, move or remove is a filter (0 rows), as 0303's already is:
storage-api answers a refused remove with an empty list, which
`lib/storage/confirm-removal.ts` reads as "not removed". A refused upload or
move onto a guarded path gets storage-api's row-level security error.

**Proof:** `.github/workflows/stored-file-rows-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-stored-file-answers-to-its-own-familys-rows-check.sql`
to fail on the released schema with those writes landing, applies 0499 twice,
and requires the probe to pass. It then re-runs the bucket's released probes
(`document-bytes-boundary`, `document-vault-boundary`,
`document-category-classifier`, `bucket-visibility-is-declared`) over the
re-created policies. The passing run shows, for six roles and an outsider on
six files (read, replace, move away, move onto, remove, upload):
- only a parent or adult replaces, moves, removes or re-uploads an insurance
  card image, and every role still reads it;
- everyone but the guest writes a household document's bytes;
- tax files are unchanged for every role;
- only a manager reads, writes or uploads at a sensitive document's path;
- another family's planted rows neither hide the file nor block its family,
  including for a member who is a guest of that other family;
- the same holds for a sensitive document, an insurance card image and a
  household document stored under braces, no-hyphen and upper-case spellings
  of the family id, and a first folder that is not a uuid fails closed (a
  read finds no row or is refused by the policies' own uuid cast, 22P02,
  exactly; an upload is refused by that cast or a policy; any other error
  fails the probe);
- four mutation controls (the delete policy without the clause, the update
  policy's USING half without it, and each function without its own-family
  binding) each turn a refusal back into a landing.

Source mutations checked locally, each turning the probe red with the
matching line: removing the guest clause, the insurance clause, the upload
policy's sensitivity check, or the clause from the update USING, update CHECK
or delete policy; removing either function's own-family binding (each of the
three); comparing the family as text (the first cut); and letting a malformed
first folder resolve to a family or count as unrestricted. 184 of 184 released
probes pass with and without 0499.

**After approved release:** as a test child, try to replace and to remove a
test insurance card image through the Storage API and confirm both are
refused; then do both as a test parent and confirm they land. As a test guest,
try to remove the file behind an ordinary test document and confirm it stays.

## `0500` (confirmed, held) — a child could forge the reward request a parent approves

`supabase/reserved/0500_a_reward_request_is_the_rewards_own_snapshot.sql` —
**held**: `0500`, the first number above `0499`, for #981. It was requested on
#771 in comment 6094977772, with the economy scope added in 6095050742, and
confirmed as a held source and probe reservation in #981 comment 6095082508,
which is not an installation, live financial or production policy approval. Its
probe is held with it in `docs/audit/reserved/`.

**Severity: medium (the parent approves a request whose title and price the
child wrote). Deploy order: any.** 0308 made a redemption carry the shelf's
price, and its header says that refuses a child's "5000-point reward for 1
point". Its guard looked the reward up by `reward_id` alone, returned early
when `reward_id` was null and on an UPDATE that left `cost_points` alone, and
never read `reward_title`, which is what `rewards-module` shows the parent.
Measured as an active child, with "New bike" at 5000 and "Sticker" at 1:
- a ticket naming no reward, titled "New bike", at 1 point: landed;
- a ticket naming another family's 1-point reward: landed;
- the family's own sticker titled "New bike": landed;
- a real bike request re-priced to 1 point by clearing `reward_id`: 1 row;
- a real sticker request retitled "New bike": 1 row.

Each reaches the parent's queue as "Kid wants New bike · 1 pts", the same as a
real request, and one approval spends 1 point on it.

0500 replaces the body of 0308's `reward_redemption_cost_guard`, with the same
name and trigger, still SECURITY DEFINER. For a signed-in caller:
- **INSERT:** `reward_id` must name a reward of the ticket's family;
  `cost_points` must be its price (0308's sentence) and `reward_title` its
  title.
- **INSERT:** `member_id` is a member of the ticket's family. The insert
  policy's `is_self_member` is not bound to a family.
- **UPDATE:** `family_id` and `member_id` never change, and those three stay.
  The review of the first cut (6095082508) found that a member of two families
  could move their own requested ticket, with its snapshot, into the other
  family under their member there, because the own-request policies allow both
  sides; the probe now runs that as a person who is a child in one family and
  a parent in the other. The foreign key's `ON DELETE SET NULL` after the
  reward is deleted is the one change allowed, with family and member
  unchanged, so the ticket keeps the title and price it was made with (0028).
  Decisions, withdrawals and notes are untouched.

**The token economy has the same title hole.** 0428's
`economy_redemption_request_guard` binds a non-manager's request to a reward of
the family, at its cost and in its currency, and refuses later updates, but
never reads `economy_redemptions.title`, which `/economy` shows the parent.
Measured: the 1-token sticker titled "New bike" landed. 0500 replaces that
function's body with the same body plus a title check (42501). The function,
trigger, SECURITY INVOKER and exemptions are unchanged.

The service role and session-less writers (seeds) stay exempt. Each table's
only writer, `requestRedemptionAction` (rewards and economy), already writes
exactly this, so nothing legitimate changes. A parent renaming or re-pricing a reward in the
instant between that action's read and its insert now gets a refusal; 0308
already refused the re-pricing half of that race.

**Released probe changed with it:** `docs/audit/reward-redemption-decision-check.sql`
wrote every ticket with `reward_id` null so 0308's guard would stay silent. It
now names a real reward of each family at that reward's title and price, which
keeps the guard silent on both schemas. It passes with and without 0500.

**Proof:** `.github/workflows/reward-snapshot-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-reward-request-is-the-rewards-own-snapshot-check.sql`
to fail on the released schema with the forged requests landing, applies 0500
twice, and requires the probe to pass. It then re-runs the released probes that
write redemptions. The passing run shows:
- the real requests land;
- each forgery is refused with 0500's sentences (23514), or with 0308's for
  the re-priced bike;
- the child's own pending requests cannot be cleared, re-priced, retitled or
  re-pointed;
- a withdrawal and a parent's approval still land, and deleting a reward
  leaves its ticket as made;
- the service role and a session-less writer are exempt;
- in the token economy, the real request lands and the sticker under the
  bike's title is refused;
- a member of two families can neither move a request across, onto their
  other member, nor file one against their other family's member;
- seven mutation controls each let a forgery back in.

Six source mutations were checked locally: removing the family clause, the
title check, the update refusal, the delete allowance or the economy title
check, or restoring 0308's null early return. Each turns the probe red with the matching line. 184 of 184
released probes pass with and without 0500.

**After approved release:** as a test child, try to insert a redemption with
no `reward_id` through PostgREST and confirm 23514; then request a real reward
through the app and confirm it lands.

## `0501` (confirmed, held) — a member of two families could vote twice

`supabase/reserved/0501_one_member_one_vote_in_two_households.sql` —
**held**: `0501`, the first number above `0500`, for #981. It was requested on
#771 in comment 6095180270 and confirmed as a held source and probe
reservation for these four bindings in #981 comment 6095247473, which is not an
installation or production change approval. Unrelated poll, option, event and
title references, rows already written and the sixteen tables below stay
outside it. Its probe is held with it in `docs/audit/reserved/`.

**Severity: low to medium (the integrity of a family's polls, dinner votes,
watchlist and RSVP counts). Deploy order: any.** Twenty-three tables let a
member write as themselves with `is_family_member(family_id) and
is_self_member(member_id)`. `is_self_member` asks whether the member row is the
caller's in any family, so a person active in two families can file a row in
one under their member id from the other (the pattern the owner's review of
0500, 6095082508, named). Where it counts: these four tables are unique per
(option, member), and every tally reads its own family's rows. Measured as a
child of two households, in one of them:
- a second vote for the same poll option: landed (2 votes from one child);
- a second dinner ballot, a second watchlist vote and a second RSVP: landed.

0501 wires 0311's own `reference_shares_family('member_id', 'family_members')`
onto the four tables, exactly as 0497 wires it, after validating each table and
its parent. There is no new function. The service role and session-less
writers stay exempt, and the in-app writers use the active family's own
member, so a member of two families still votes once in each.

**Not changed, recorded:** 16 more tables use the same unbound
`is_self_member` where the second member id only files the person's own data
under their other membership and nothing is counted twice:
`announcement_reads`, `chore_disputes`, `chore_submissions` (a payout follows
`chore_assignments`, which 0311 binds), `driver_licenses`, `family_facts`,
`health_goals`, `health_metrics`, `journal_entries`, `location_events`,
`marketplace_reports`, `member_locations`, `nutrition_logs`,
`safety_check_ins`, `sleep_checkins`, `sleep_logs` and `symptom_logs`. Each is
one more line of 0501's loop if the owner wants it.

**Proof:** `.github/workflows/one-member-one-vote-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/one-member-one-vote-in-two-households-check.sql` to fail
on the released schema with the second votes landing, applies 0501 twice, and
requires the probe to pass. It then re-runs the released `vote-owner`,
`poll-single-choice`, `meal-ballot-is-per-option` and `cross-family-reference`
probes. The passing run shows, for each table, as the child of two
households:
- their vote in one household as their member there lands;
- the same vote again under their other member, re-pointing their vote at
  that member, and moving their vote into the other household are each
  refused with the guard's own sentence for that table's column
  (`<table>.member_id points at a row in another family`, 42501, matched
  exactly), and the household holds one;
- they still vote in the other household's own poll as their member there
  (1 row);
- the service role (carrying a user id, so only the guard's service-role
  branch can exempt it) and, separately, a session-less writer with a null
  `auth.uid()` each store the refused row (1 row each); removing either
  exemption fails exactly its own control;
- negative control: with the poll-vote guard disabled, the second vote lands
  as one row.

The counted controls and the exact sentence were added at the owner's request
(6095247473) as probe strengthening, not a new failure of the bindings.

Dropping any one table's trigger turns the probe red on that table. 184 of
184 released probes pass with 0501.

**After approved release:** as a test user who is a member of two test
families, try to vote in one family's poll under their member id from the
other family and confirm 42501; then vote as their own member there and
confirm it lands.

## `0525` (proposed, held) — a closed vote still took ballots

`supabase/reserved/0525_a_closed_vote_takes_no_more_ballots.sql`
— **held**: requested on #771 in comment 6402862474. Not yet confirmed.

**Severity: low (a member's ballot after a meal vote or poll closed could
change a decided result; no data crosses a household). Deploy order: any.**
`meal_vote_ballots` and `family_poll_votes` check who votes, never whether the
vote is open; the screens ask first, but a page left open, a second device, a
direct request or a close racing the screen's own read goes through. Measured
with every held file through 0524 applied, as a child: a ballot on a closed
meal vote, a vote on a closed poll and a vote past a poll's `closes_at`, `OK 1`
each. This is the database rule Support left for the owner in 6137789822.

**Database.** `a_meal_ballot_is_cast_while_its_vote_is_open()` and
`a_poll_vote_is_cast_while_its_poll_is_open()` (one per table, so each body
resolves against its table), SECURITY DEFINER with a pinned search_path,
BEFORE INSERT OR UPDATE on both tables: it reads the
row's vote or poll, in the row's family, `FOR SHARE` (so a close in flight is
waited for, then seen), and refuses with 42501 ("That vote is closed") unless
`meal_votes.status = 'open'`, or for a poll `status = 'open'` and no
`closes_at` at or before now (`isPollClosed`'s rule). A missing vote, or one in
another family, is not open. The service role is exempt; deletes, reads and
every other rule are unchanged; reopening takes ballots again.

**Proof:** `.github/workflows/closed-vote-runtime.yml` requires the held probe
`docs/audit/reserved/a-closed-vote-takes-no-more-ballots-check.sql` to fail on
the released schema on the defect, with no control failing, then applies 0525
twice and requires it to pass, then re-runs six released probes over the
ballot tables. The passing run shows the child's ballot and ballot change on
the closed meal vote and their votes on the closed and past-deadline polls
refused; open votes, a poll closing tomorrow and one with no deadline taking
ballots; the reopened meal vote taking one; the guard's wiring (a FOR SHARE
read); **N1** (triggers disabled): the closed vote takes the ballot; **M1**
(the poll rule on status alone): the vote past the deadline lands. The share
lock's wait on a concurrent close needs two sessions and is not run.

All 189 released probes pass with 0525 applied, and with every held file
applied twice.

**After approved release:** close a test meal vote and confirm a direct
`meal_vote_ballots` insert for it answers 42501.

## `0523` (proposed, held) — a member rewrote and deleted rows they could not read

`supabase/reserved/0523_a_member_changes_only_the_rows_they_can_read.sql`
— **held**: requested on #771 in comment 6402627160. Not yet confirmed.
**Takes effect with the held read rules** (0509, 0514, 0515, 0517, 0520):
without them every member reads every row and it refuses nothing.

**Severity: medium (a child deleted a parent's warranties, registrations,
travel documents and voice commands, and a teen's wallet cards; a guest
deleted the household's bills and insurance, all without reading one). Deploy
order: after the read rules.** Those read rules are SELECT policies. An UPDATE
or DELETE with no WHERE and no column read, which PostgREST sends for an
unfiltered `PATCH` or `DELETE`, is checked against its own command's policies
only, and on these twelve tables those are still `is_family_member(family_id)`.
Measured with every held file through 0522 applied, one unfiltered statement
each: the child (0514, 0515, 0517 tables) and the guest (0509, 0520 tables),
reading 0 rows, updated and deleted `OK 1` throughout (the Hub's delete is a
manager's).

**Database.** `a_row_you_cannot_read_is_not_yours_to_change()`, SECURITY
INVOKER with a pinned search_path, asks as the caller whether they read the row
being changed (BEFORE UPDATE OR DELETE) and the row an update leaves (AFTER
UPDATE), and refuses a no with 42501 ("A record you cannot see is not yours to
change"). The table's own read decides, so it follows whatever read rule is
installed. A trigger rather than restrictive policies, for 0464's reasons: a
raise a screen can show, and `gated-write-tables` and the client guard keep
their inventory unchanged. The service role and session-less writers are
exempt; a definer function or a cascade runs as the owner. Nothing widens, no
read changes, inserts are untouched.

**Proof:** `.github/workflows/blind-writes-runtime.yml` applies the five read
rules, requires the held probe
`docs/audit/reserved/a-member-changes-only-the-rows-they-can-read-check.sql`
to fail on the defect with no control or precondition failing, applies 0523
twice and requires it to pass, then re-runs the five read rules' held probes
and five released probes over these tables. The passing run shows:
- the child and the guest, reading none of the rows, are refused an
  unfiltered update and delete (42501), and every row reads as written;
- the teen's unfiltered update cannot hand their own card to the child (with a
  WHERE the read rule already holds the new row), and the teen still renames
  it;
- the parent updates and deletes each row by id; the service role updates
  every row;
- **wiring:** 24 triggers, the guard SECURITY INVOKER, search_path pinned, not
  executable by PUBLIC or anon;
- **N1** (triggers disabled): the child deletes the parent's warranty;
- **M1** (the guard SECURITY DEFINER): the child's delete lands;
- **M2** (no AFTER UPDATE trigger): the teen hands the card on.

All 189 released probes pass with the read rules and 0523, and with every held
file applied twice.

**After approved release:** as a test child, send an unfiltered `DELETE` to
`/rest/v1/home_warranties` and confirm 42501 and that a parent's warranty
remains.

## `0524` (proposed, held) — a guest added to areas withheld from them

`supabase/reserved/0524_a_guest_adds_nothing_to_the_areas_withheld_from_them.sql`
— **held**: requested on #771 in comment 6402627160. Not yet confirmed.

**Severity: low to medium (a guest who cannot see the household's bills,
insurance or wallet could still plant rows the parents read as their own).
Deploy order: any.** The held 0509 and 0520 withhold these areas from a guest;
nine of their tables still took a guest's INSERT (`OK 1` each, measured with
every held file through 0522 applied): `auto_insurance_policies`,
`driving_trips`, `family_communications`, `home_locations`, `utility_bills`,
`vacation_medical_information`, `wallet_cards`, `wallet_passes`,
`wallet_rewards`.

**Database.** 0464's `household_write_is_not_a_guests()` on the nine, as 0498
and the held 0522 did elsewhere: `trg_<table>_not_a_guests`, BEFORE INSERT,
UPDATE and DELETE, 42501. No new function; every other role writes as before.
No application change: every page over these tables is withheld from a guest.

**Proof:** `.github/workflows/guest-withheld-writes-runtime.yml` requires the
held probe
`docs/audit/reserved/a-guest-adds-nothing-to-the-areas-withheld-from-them-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0524 twice and requires it to pass, then re-runs 0464's probe and three
released probes over these tables. The passing run shows the guest's insert
refused by 0464's guard in all nine and no guest row landing; the parent and
the child still adding one each; the guard wired on all nine; **N1** (guards
disabled): the guest's insert lands in all nine; **M1** (`utility_bills`'
guard off INSERT): the guest's bill lands.

All 189 released probes pass with 0524 applied, and with every held file
applied twice.

**After approved release:** as a test guest, try to insert a `utility_bills`
row and confirm 42501.

## `0534` (proposed, held) — telemetry took any date, user, step and family its writer sent

`supabase/reserved/0534_telemetry_is_dated_by_the_server_and_written_by_its_signed_in_writer.sql`
— **held**: requested on #771 in comment 6561275883. Not yet confirmed.

**Severity: low to medium (the funnel, the TTFV clock and /dashboard/journeys
count what a writer sent: a member could backdate their own household's
milestone, forge `ms_since_signup`, file rows for a household they are not in,
or date journey rows in the future so they stay in every window). Deploy
order: any.** TEL-O1 (N1, N2, N4, N16), TEL-O10 (N17, corrected) and the limit
half of TEL-O8, as one file: applied as the register writes them, TEL-O1 and
TEL-O10 define `telemetry_row_is_stamped_by_the_server()` twice, with
different bodies and under two sets of trigger names, which would leave two
stamping triggers on a table each calling whichever body was created last.
Measured on a replay of main, each landing as sent: anon filed an onboarding
row and an activation row; a signed-in user filed an onboarding row with no
user dated 2020, one with a step the wizard has not got and a `meta`, an
activation for a household they are not in with `session_index` 9,
`ms_since_signup` -5 and a 2020 date, and a journey row dated 2099.

**Database.** `telemetry_row_is_stamped_by_the_server()` (SECURITY INVOKER, as
the register writes it) sets `id` and `created_at` for any role that does not
bypass row-level security, so the service role and the seeds keep theirs; one
`<table>_stamped_by_the_server` BEFORE INSERT trigger on each of the three
tables, and TEL-O10's `<table>_created_at_is_the_servers` is dropped if it is
there. anon loses insert, update, delete and truncate on `onboarding_events`
and `activation_events`. `onboarding_events_insert` and
`activation_events_insert` become TEL-O1's, for `authenticated`: the writer's
own `user_id`, one of the wizard's seven steps, no `meta`, a duration within a
week; and the household the writer is in, `session_id = family_id`,
`session_index` 1 to 3, no negative clock, no `meta`.
`onboarding_events_per_account_limit()` (TEL-O8) refuses an account's 201st
onboarding row within a day, with its `(user_id, created_at)` index. Not
TEL-O8's second, restrictive insert policy: its one-day duration bound would
refuse a wizard left open overnight, and TEL-O1's policy already names the
writer. Reads are unchanged. No application change: the wizard, both
activation writers and `useJourney` already send what this allows, and a row
with no user is never counted.

**Proof:** `.github/workflows/telemetry-writer-runtime.yml` requires the held
probe `docs/audit/reserved/telemetry-is-dated-by-the-server-check.sql` to fail
on the released schema on the defect, with no control failing, then applies
0534 twice and requires it to pass, then re-runs eight released probes
(an-erasure-actually-erases, definer-functions-check-their-caller,
family-delete-cascade, family-erasure-leaves-nothing, family-scoped-index,
plpgsql-bodies-resolve, privileged-rpc-grants, rls-sweep). The passing run
shows anon's two rows and each of the fourteen out-of-bounds rows refused,
the 201st onboarding row in a day refused, and onboarding and activation rows
sent as 2020 and a journey row sent as 2099 stored with `now()`, the
onboarding row under a new id; the wizard's row, both activation writers'
rows (one read back) and `useJourney`'s row landing; the 200th row in a day
landing beside another account's 200; the server keeping its own date; the
wiring; **N1** (the stamp disabled): a 2020 activation row keeps its date;
**M1** (the step list taken out): a made-up step lands. Eleven hand mutants
are each caught (no journey stamp, stamping anon only, no `meta` clause, no
duration bound, any family, any session, any `session_index`, a negative
clock, no limit, the limit one higher, the client's `id` kept). Counting every
account in the limit is not a mutant: the function runs as the writer, whose
reads 0133 already confines to their own rows.

All 189 released probes pass with 0534 applied, and with every held file
applied twice.

**After approved release:** sign up a test account and finish the wizard,
then confirm its `onboarding_events` rows carry the server's time; open
Outcomes in a test household and confirm its activation row lands; try an
anon insert into `onboarding_events` and confirm it is refused. Optional
owner step, not in the migration (it deletes production rows): `delete from
public.onboarding_events where created_at < '2000-01-01' or created_at > now()
+ interval '1 day';` and the same for `activation_events` and
`journey_events`.

## `0533` (proposed, held) — any member read every invite and its token

`supabase/reserved/0533_invites_are_read_by_their_managers.sql`
— **held**: requested on #771 in comment 6561178776. Not yet confirmed.

**Severity: low (both verifiers: the invitee's email and the household's
invite roster, not an account takeover, since `accept_invite` pins the JWT
email and the re-mail route refuses non-managers). Deploy order: any.**
COVER-O1 (N9), with the per-role read matrix DB-TBL-194 leaves as Remaining.
`invites_select` (0004, recreated by 0118) is `is_family_member(family_id)` or
the invitee's own email. Measured on a replay of main, as a teen, a child, a
caregiver and a guest: each read the household's invite to Nana and its
invite to Olive, each with its bearer `token`. The app shows the list to
managers only, and every user-client reader is a manager's: Home's referral
count, `PendingInvites`, `/api/email/invite` and the invite form's
insert-and-return; the join, onboarding, member-invite and admin paths read
through the service client.

**Database.** Exactly the register's owner action: `drop policy if exists
invites_select on public.invites; create policy invites_select on
public.invites for select using (public.can_manage_family(family_id) or
lower(email) = lower(coalesce(auth.jwt()->>'email','')));`, with a self-check
that the policy has that qual and is the only permissive read on `invites`.
The invitee-email arm keeps the join preview working; `invites_insert`,
`invites_update` and `invites_delete` are untouched. No application change.

**Proof:** `.github/workflows/invite-reading-runtime.yml` requires the held
probe `docs/audit/reserved/invites-are-read-by-their-managers-check.sql` to
fail on the released schema on the defect, with no control failing, then
applies 0533 twice and requires it to pass, then re-runs eight released probes
(a-parent-is-made-unmade-and-invited-only-by-a-parent,
an-erasure-actually-erases, family-delete-cascade,
family-erasure-leaves-nothing, invite-cannot-rewrite-what-it-grants,
invite-role-escalation, invite-terms-boundary, rls-sweep). The passing run
records the per-role read matrix: the teen, the child, the caregiver and the
guest each read neither Nana's nor Olive's invite; the parent and the adult
read all three of the household's invites and none of another household's;
the teen reads only the invite to their own address (matched
case-insensitively); Olive, in no household, reads hers and no other (the join
preview); Ned, invited nowhere, reads none; the server reads all four; the
parent files an invite and reads it back, and revokes one; the wiring; **N1**
(back to `is_family_member`): the child reads Nana's invite; **M1** (the
invitee's arm dropped): Olive reads none. Four hand mutants (any member, the
email matched case-sensitively, no invitee arm, parents only) are each caught.

All 189 released probes pass with 0533 applied, and with every held file
applied twice.

**After approved release:** as a test child, select from `invites` for your
household and confirm no rows; as a parent, open Settings and confirm the
pending invites still list; open a join link while signed in as the invitee
and confirm the preview shows.

## `0532` (proposed, held) — two managers could open two emergencies at once

`supabase/reserved/0532_one_emergency_at_a_time_per_household.sql`
— **held**: requested on #771 in comment 6561084910. Not yet confirmed.

**Severity: low to medium (two live emergency sessions elevate the union of
their domains while the console names one; emergency elevation outranks every
deny, policy and risk tier). Deploy order: any.** OPSD-O03 (N10).
`activateEmergencyAction` keeps one emergency at a time with a read and then an
insert, and `emergency_sessions` (0093, 0260) carries no rule of its own.
Measured on a replay of main, `OK 1` each beside a parent's open emergency: an
adult's second activation, an adult reopening yesterday's ended emergency by
PATCHing `ended_at` back to null, and the service role opening a second; and an
adult's activation sent from another session while the parent's was still in
flight went straight through.

**Database.** `one_emergency_at_a_time()`, SECURITY DEFINER with a pinned
search_path, BEFORE INSERT and UPDATE: when the new row is open (`ended_at`
null, `expires_at` after `now()`) and the old row was not the same open
session, the household's activations queue on one transaction-scoped advisory
lock, and an open session already there refuses the write (23505, "Emergency
mode is already on for this household"). PostgREST runs READ COMMITTED and the
guard is VOLATILE, so the check after the lock sees an earlier activation once
it commits. Every writer is held to it, the service role too: it is a rule of
the data, not a permission. Ending a session, an expired session, a change
that keeps the same session open, reads and the rows already there are
unchanged, and nothing in the data changes. Not the partial unique index the
register suggested: an index predicate cannot read `now()`, so an
expired-but-unended session would block every new activation unless production
rows were ended first, and the index would not build where the race has
already left two open sessions. No application change: a racing second
activation is refused instead of opening a second session.

**Proof:** `.github/workflows/emergency-session-runtime.yml` requires the held
probe `docs/audit/reserved/one-emergency-at-a-time-per-household-check.sql` to
fail on the released schema on the defect, with no control failing, then
applies 0532 twice and requires it to pass, then re-runs ten released probes
(an-erasure-actually-erases, definer-functions-check-their-caller,
family-delete-cascade, family-erasure-leaves-nothing, family-scoped-index,
gated-write-tables, plpgsql-bodies-resolve, privileged-rpc-grants,
realtime-anon-stream, rls-sweep). The passing run shows the three writes above
refused by 0532's guard, and the second session's activation waiting while the
parent's is in flight (dblink); the parent activating beside an ended, an
expired and another household's open emergency; the adult ending the parent's
emergency and activating a new one; the parent changing their open emergency's
reason; the server activating where none is open; the wiring; **N1** (guard
disabled): the adult's second activation lands; **M1** (the guard on INSERT
only): the adult's reopening lands. Five hand mutants (no advisory lock, an
expired session counted, the service role exempt, any household's session
counted, no same-session pass for an update) are each caught.

All 189 released probes pass with 0532 applied, and with every held file
applied twice.

**After approved release:** with emergency mode on in a test household, try to
insert a second `emergency_sessions` row as another parent and confirm 23505;
end the first, activate again and confirm it lands.

## `0531` (proposed, held) — a child read the household's document, renewal and Autopilot insights

`supabase/reserved/0531_a_households_document_renewal_and_autopilot_insights_are_a_parents_or_adults.sql`
— **held**: requested on #771 in comment 6560944423. Not yet confirmed.

**Severity: low to medium (a child, a teen, a caregiver or a guest could read
the parents' insight of the day for a document 0266 keeps from them, an
insurance renewal and its amount, or a manager-only Autopilot suggestion).
Deploy order: any.** OPSD-O08 (N9-S2-AT-REST), with the reviewer's corrected
policy, OPSD-O09. `daily_insights` (0141) keeps one row per family, day and
kind, and `daily_insights_select` is `is_family_member(family_id)`. Since N9-S2
the insight of the day shows a non-manager only their own reading, but the
household's rows (`member_id` null) are a parent's or adult's reading. Measured
on a replay of main, as a child and as a guest, each read "Mum's passport
expires in 6 days", "Car insurance renews in 3 days" ($1,240) and "Refinance the
mortgage", and the child dismissed the household's document insight.

**Database.** A RESTRICTIVE select policy for `authenticated`, "A document,
renewal or Autopilot insight is a manager's": `kind not in ('document',
'renewal', 'autopilot') or can_manage_family(family_id) or (member_id is not
null and is_self_member(member_id))`. 0141's policies are untouched, so every
other kind, inserts and the service role are as before. An UPDATE filtered on
the table's columns is held to the select policies too, so a non-manager no
longer dismisses the household's row of those kinds either (a slice of
OPSD-O07). No function or trigger. No application change: a non-manager's own
candidate of one of those kinds is not shown once the household has that day's
row (their `ignoreDuplicates` insert conflicts silently, and the re-read finds
no row of that kind), the degradation the finding's body accepts.

**Proof:** `.github/workflows/daily-insight-reading-runtime.yml` requires the
held probe `docs/audit/reserved/a-households-document-renewal-and-autopilot-insights-are-a-parents-or-adults-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0531 twice and requires it to pass, then re-runs five released probes
(an-erasure-actually-erases, family-delete-cascade,
family-erasure-leaves-nothing, gated-write-tables, rls-sweep). The passing run
shows, as the teen, the child, the caregiver and the guest, each of the
household's three rows reading as none, the child's own reading hidden from
the teen, and the child's dismissal by kind and the guest's by id changing no
row; parents and adults reading all six rows; every member still reading the
household's meal and conflict insights; the child reading and dismissing their
own reading and dismissing the household's meal insight; the app's writes as
before (a parent's upsert keeps the household's row, the child's
`ignoreDuplicates` insert of a kind the household has changes nothing and
raises nothing, and a kind the child starts is theirs until a parent's upsert
makes it the household's); the server reading all six; the wiring; **N1** (the
policy dropped): the child reads the household's document insight; **M1**
(autopilot left out): the child reads the household's Autopilot insight. Six
hand mutants (renewal left out, no own-reading branch, no parent-or-adult
branch, `is_family_member` for `can_manage_family`, permissive, for `anon`)
are each caught.

All 189 released probes pass with 0531 applied, and with every held file
applied twice.

**After approved release:** as a test child, read `daily_insights` for today
and confirm no household row of the document, renewal or autopilot kind comes
back; as a parent, confirm Home still shows the insight of the day.

## `0530` (proposed, held) — a child decided the parents' pending recommendations

`supabase/reserved/0530_a_pending_recommendation_is_a_parents_or_adults_decision.sql`
— **held**: requested on #771 in comment 6422815707. Not yet confirmed.

**Severity: low to medium (a non-manager could take a decision off every
parent's Needs You queue unseen, or plant one there). Deploy order: any.**
CALHUB-O3, the database half of CALHUB-02. `family_ai_recommendations` (0022)
has one policy, FOR ALL `is_family_member(family_id)`. The app makes every
write a parent's or adult's, or the server's: `setRecommendationStatus`
refuses anyone but `isManager`, the generic record actions list the table in
`MANAGER_ONLY`, and the planner files its cards through the run ledger's
service client. Measured on a replay of main, as the teen, the child, the
caregiver and a guest (`is_family_member` admits every active member), `OK n`
each: dismissing the parents' pending card by id and unfiltered, deleting it,
and planting a high-priority pending card.
`sameAppHref` already keeps a planted `cta_href` inside the app.

**Database.** `a_recommendation_is_decided_by_a_parent_or_adult()`, SECURITY
DEFINER with a pinned search_path, BEFORE INSERT, UPDATE and DELETE: for a
signed-in caller, a write needs `can_manage_family` of the row's family, old
and new (42501). INSERT is covered as well as the finding's UPDATE and DELETE,
since the app never files one as a non-manager. The service role is exempt,
and so are two cascades that may run in a signed-in session: the household's
deletion once its family row is gone (Postgres runs the cascades from
`families` in constraint-trigger-name order, which is not fixed, so its members
may be gone first), and a member's removal emptying `member_id` (`on delete set
null`) once their row is gone and nothing else changes. Reads are unchanged. A trigger, as
0464 reasoned, so `gated-write-tables` and the client guard keep their
inventory. No application change.

**Proof:** `.github/workflows/recommendation-decision-runtime.yml` requires the
held probe `docs/audit/reserved/a-pending-recommendation-is-a-parents-or-adults-decision-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0530 twice and requires it to pass, then re-runs six released probes
(an-erasure-actually-erases, family-delete-cascade,
family-erasure-leaves-nothing, gated-write-tables, plpgsql-bodies-resolve,
rls-sweep). The passing run shows every write above refused by 0530's guard;
parents and adults dismissing, accepting, deleting and filing; the teen, the
child and the caregiver still reading; the server filing; a child's member row removed in their session and
the household deleted in the parent's session, and in a session that is not
its parent's (which forces the cascade order that leaves no parent); the
wiring; **N1** (guard disabled): the child's dismiss and planted card land;
**M1** (the guard checking the new row only): the child's delete lands. Four
hand mutants (no household exemption, no member-removal exemption, no new-row
clause, the new-row clause loosened to any member but a guest) are each
caught.

All 189 released probes pass with 0530 applied, and with every held file
applied twice.

**After approved release:** as a test child, try to update a pending
`family_ai_recommendations` row and confirm 42501; as a parent, accept one from
Needs You and confirm it leaves the queue.

## `0529` (proposed, held) — a child rewrote the household's day

`supabase/reserved/0529_the_households_day_is_written_by_a_parent_or_adult.sql`
— **held**: requested on #771 in comment 6422372306. Not yet confirmed.

**Severity: low to medium (a non-manager could rewrite the trend the parents
read: the Operating Index, the reasoning report's "since yesterday" and who
carried the household's work, or delete the workload history). Deploy order:
any.** OPSD-O06 (0125's `family_operating_index` and 0149's
`reasoning_snapshots`) and COORD-O01 (`workload_snapshots`). Their policies are
`is_family_member(family_id)`. The app writes them only from a household-reach
load, a parent's or adult's (`readsHouseholdMoney`, which is `isManager`), or
from the service role: `loadOperatingIndex` upserts only when `reach` is
`household`, `loadAndSnapshotReasoning` returns early for `member`, and
`saveWorkloadSnapshotAction` returns unless `isManager`. Measured on a replay of
main, as the teen, the child and the caregiver, `OK 1` each: rewriting today's
index to 100 "thriving" and filing tomorrow's, rewriting the reasoning snapshot
to all clear and filing another, rewriting the workload share to 90%, filing a
workload row and deleting the history.

**Database.** `a_household_day_is_written_by_a_parent_or_adult()`, SECURITY
DEFINER with a pinned search_path, BEFORE INSERT, UPDATE and DELETE on all
three: for a signed-in caller, a write needs `can_manage_family` of the row's
family, old and new (42501). The service role is exempt, and so are two
cascades that may run in a signed-in session: the household's deletion once its
family row is gone (Postgres runs the cascades from `families` in
constraint-trigger-name order, which is not fixed, so its members may be gone
first), and a member's removal cascading into their `workload_snapshots` rows
(`on delete cascade`). The body reads `member_id` through
`to_jsonb(old)`, so it resolves on every table. Reads are unchanged. No
application change.

**Proof:** `.github/workflows/household-day-runtime.yml` requires the held
probe `docs/audit/reserved/the-households-day-is-written-by-a-parent-or-adult-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0529 twice and requires it to pass, then re-runs six released probes
(an-erasure-actually-erases, family-delete-cascade,
family-erasure-leaves-nothing, gated-write-tables, plpgsql-bodies-resolve,
rls-sweep). The passing run shows every write above refused by 0529's guard
(the two tables with no member delete policy answer OK 0); parents and adults
rewriting, filing and deleting on all three; everyone still reading them; the
server filing them; a child's member row removed in their session, the
household deleted in the parent's session, and in a session that is not its
parent's (which forces the cascade order that leaves no parent); the wiring;
**N1** (guards disabled): the child's rewrites land; **M1** (the guard checking
the new row only): the child's workload delete lands. Three hand mutants (no
household exemption, no member-removal exemption, no new-row clause) are each
caught.

All 189 released probes pass with 0529 applied, and with every held file
applied twice.

**After approved release:** as a test child, try to update
`family_operating_index` for the family and confirm 42501; then open the
Operating Index as a parent and confirm today's snapshot is written.

## `0528` (proposed, held) — a child read and rewrote the household's budget drift

`supabase/reserved/0528_a_budget_drift_signal_is_a_parents_or_adults.sql`
— **held**: requested on #771 in comment 6422105432. Not yet confirmed.

**Severity: low to medium (a non-manager read the household's spend against
each budget, and could dismiss, delete or forge the drift the parents rely
on). Deploy order: any.** OPSD-O05, and DB-TBL-138's per-role check for
`family_signals`. 01420 gives select, insert, update and delete to
`is_family_member(family_id)`; a budget drift (0157) carries a budget's spend
and limit. The app keeps it a parent's or adult's (`readsHouseholdMoney`, which
is `isManager`): the signals page, the reasoning report and the AI context drop
it for anyone else, and a non-manager's Refresh detects and deletes none.
Measured on a replay of main, as the teen, the child and the caregiver, `OK n`
each: reading both drifts, dismissing one by id, an unfiltered dismiss and
delete, planting a drift and turning a reminder signal into one.

**Database.** A RESTRICTIVE SELECT policy, "A budget drift signal is read by
a parent or adult": `kind <> 'budget_drift' or can_manage_family(family_id)`.
And `a_budget_drift_signal_is_written_by_a_parent_or_adult()`, SECURITY
DEFINER with a pinned search_path, BEFORE INSERT, UPDATE and DELETE: for a
signed-in caller, a write whose old or new row is a budget drift needs a parent
or adult of that row's family (42501), which also covers the unfiltered write
a restrictive read cannot filter. Every other kind stays any member's (the
member-reach detection, Restore and Dismiss). The service role is exempt, and
so are two cascades that may run in a signed-in session: the household's
deletion once its family row is gone (Postgres runs the cascades from
`families` in constraint-trigger-name order, which is not fixed, so its members
may be gone first and its parent no longer its parent), and a member's removal
emptying `member_id` once their row is gone and changing nothing else. No
application change.

**Proof:** `.github/workflows/budget-drift-signal-runtime.yml` requires the
held probe `docs/audit/reserved/a-budget-drift-signal-is-a-parents-or-adults-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0528 twice and requires it to pass, then re-runs six released probes
(an-erasure-actually-erases, family-delete-cascade,
family-erasure-leaves-nothing, gated-write-tables, plpgsql-bodies-resolve,
rls-sweep). The passing run shows the drifts reading no row for the teen, the
child and the caregiver and every write above refused (a dismiss by id matching
none); parents and adults reading, dismissing, planting and deleting drifts;
everyone else still reading, dismissing, adding and refreshing other signals;
the server filing and deleting; a child's member row removed in their session,
the household deleted in the parent's session, and in a session that is not
its parent's (which forces the cascade order that leaves no parent); the
wiring; **N1** (read rule dropped, guard disabled): the child reads, dismisses
and plants; **M1** (guard off DELETE): the child's unfiltered delete lands.
Four hand mutants (no household exemption, no old-row clause, no
member-removal exemption, the read rule without its kind test) are each
caught.

All 189 released probes pass with 0528 applied, and with every held file
applied twice.

**After approved release:** as a test child, read `family_signals` where
`kind = 'budget_drift'` and confirm no row; as a parent, confirm the drift
still shows on the signals page.

## `0527` (proposed, held) — anyone could post on the Idea Board as the Bubaly Team

`supabase/reserved/0527_a_post_on_the_idea_board_is_the_callers_own.sql`
— **held**: requested on #771 in comment 6421813855. Not yet confirmed.

**Severity: medium (a signed-in user of any household could post, to every
family's board, a reply rendered as the team's, or a roadmap entry already
"shipped", pinned and voted up, signed "Bubaly Team"). Deploy order: any.**
CALHUB-O1, the database half of CALHUB-01, and CALHUB-O5's per-author insert
throttle. The board is shown to every family
and 0197's insert policies check only `author_id = auth.uid()`. Measured on a
replay of main, as an ordinary signed-in parent, `OK 1` each: an idea filed as
"Bubaly Team" with status `shipped`, pinned, an `admin_note`, `vote_count`
9999, `comment_count` 42 and a GitHub issue; a comment with `is_team = true`.

**Database.** `a_feedback_comment_is_the_callers_own()` and
`a_feedback_idea_starts_as_the_callers_own()`, SECURITY DEFINER with a pinned
search_path, BEFORE INSERT, 42501 with their own sentences: for a signed-in
caller, `is_team` is false; a new idea's `status` is `under_review`, its
`admin_note` null, `pinned` false, `vote_count` and `comment_count` 0 and its
four `github_*` columns null; and `author_name` is one of the caller's own
names by `authorNameFor()`'s rule (a `family_members.display_name` of theirs,
trimmed as JavaScript's `trim()` trims: TAB, LF, VT, FF, CR, space, NBSP and
the other Unicode spaces and line separators, not `btrim()`'s spaces alone;
their email's local part; or the default `A Bubaly family`), checked by
`feedback_name_is_the_callers_own(text)`, which no client may call, and never
the team's name, however it is spaced or cased (trimmed the same way, each run
of that whitespace inside it read as one space); and an author posts no more
ideas than the board's own limits, five a minute and twenty a day (CALHUB-O5:
each idea opens a GitHub issue with the bot token, so a scripted loop of direct
inserts spent its allowance), counted on the database's clock (the guard stamps
`created_at` with `now()`, so a caller's backdated idea still counts) and one
admission at a time per author (a transaction-scoped advisory lock on the
author, so a second insert in flight waits and then counts the first). The
service role is exempt, so the admin console, the step-up team
reply, the GitHub sync and the seeds write as before. INSERT only:
there is no client UPDATE or DELETE policy, and the counters move through
0197's SECURITY DEFINER triggers. No application change.

**Proof:** `.github/workflows/idea-board-authorship-runtime.yml` requires the
held probe `docs/audit/reserved/a-post-on-the-idea-board-is-the-callers-own-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0527 twice and requires it to pass, then re-runs six released probes
(an-erasure-actually-erases, definer-functions-check-their-caller,
family-erasure-leaves-nothing, plpgsql-bodies-resolve, privileged-rpc-grants,
rls-sweep). The passing run shows each forged column, a team reply, and posts
signed as the team or as another person refused, the team's name refused even
where the caller named herself that in another household; a sixth idea within a
minute and a twenty-first within a day refused, one under each limit and one
after thirty the day before landing; the same two refused when the caller
herself backdates each idea's `created_at`, and her idea stamped with the
database's time; a second insert of hers, sent from another session while her
first is in flight, waiting for it; the team's name refused however it is
spaced, as a display name stored between a tab and a newline, trimmed, with a
no-break space for its space, and as an email's local part between a tab and a
newline; the caller still posting as her trimmed display name, her email's
local part and the default, and two members whose display names are wrapped in
a tab and a newline and in a no-break space and an em space posting under them
as JavaScript's `trim()` leaves them; a user in no household commenting as
himself; a vote moving the count; the
server posting a team reply and shipping an idea; the wiring; **N1** (guards
disabled): the team reply and the shipped idea land; **M1** (the name check
answering yes): a comment signed as another person lands. Thirteen hand
mutants are each caught: no team-name clause, untrimmed display name, no email
branch, one `github_*` column dropped, each limit one higher; and, after the
review on #1126 (comment 6423282757), the display name trimmed with
`btrim()`'s default, the team's name trimmed with it, no inner-whitespace
collapse, no case folding, NBSP dropped from the whitespace set, `created_at`
not stamped, and no admission lock. The probe also fails on the PR's earlier
head, 53e9f3217, on both of that review's findings.

All 189 released probes pass with 0527 applied, and with every held file
applied twice.

**After approved release:** as a test user, try to insert a
`feedback_comments` row with `is_team = true` and confirm 42501; then post a
reply as the team from the admin console and confirm it lands.

## `0526` (proposed, held) — a child could add what every child's library streams

`supabase/reserved/0526_what_the_library_streams_is_added_by_a_parent_or_adult.sql`
— **held**: requested on #771 in comment 6420549131. Not yet confirmed.

**Severity: medium (a child could put any audio address, or any podcast feed,
in the whole family's library, where the media route streams it from Bubaly's
own origin past a parent's host filter, and could make a parent's audiobook
play another address). Deploy order: with or after the Refresh change below
(it is in the same PR).** KIDS-O02. The library actions let only a parent or
adult subscribe or attach an audio address, and the places that fetch ask who
added the row (`lib/library/curator.ts`), but 0284's policies are `for all
using is_family_member(family_id)` and `created_by` is whatever the writer
says. Measured on a replay of main, one PostgREST statement each, `OK 1` every
time, as the teen, the child and the caregiver: adding a subscription,
retargeting the parent's, adding a book with an audio address, filing an
episode under the parent's subscription, rewriting the audio address of the
parent's audiobook, filing it under another subscription, emptying
`created_by` on a subscription the child planted (the curator check lets an
empty one through) and filing a book under the parent's name; the teen, a
parent of another household, moving the parent's audiobook there. A guest is
already refused, by 0481.

**Database.** `a_library_feed_is_added_by_a_parent_or_adult()` and
`a_library_items_audio_is_added_by_a_parent_or_adult()` (one per table, so
each body resolves against its table), SECURITY DEFINER with a pinned
search_path, BEFORE INSERT OR UPDATE, named to fire after 0481's guest guard:
for a signed-in caller, a subscription's insert and any change to its
`feed_url` or family, and an item with a `media_url` or `feed_id` or any
change to those or its family, need `can_manage_family` (of both families for
a move), 42501. `created_by` is the writer or null on insert, and later
changes only to the caller (a parent or adult) or to null once that account is
gone (0284's `on delete set null`). A title and a page link stay anyone's, as
do a subscription's description, `last_fetched_at` and `last_error`. The
service role is exempt; deletes are unchanged (a non-manager's direct
unsubscribe is left as its own item).

**Application (same PR).** Refresh is anyone's, and it ingested on the
presser's own session. Human Refresh keeps that caller client through the
episode writes, after the family-pinned feed and curator checks, so released
membership and guest guards still apply if permission changes during the
external fetch. It does not escalate to the service role. A guest is also
refused before any read, and the page offers a guest no Refresh. Trusted
background ingest retains its existing service client. No held object is called.

**Refresh rollout dependency:** applying 0526 will refuse a child's episode
publication through their own client. The action must report that refusal
honestly; do not bypass the caller's policy to force success. Child Refresh
under that future schema needs a separately approved atomic trusted refresh
operation that checks current caller, family, feed and curator authorization
at publication. The earlier service-writer design and its passing fixed-role
tests do not establish this revocation boundary.

**Proof:** `.github/workflows/library-curation-runtime.yml` requires the held
probe
`docs/audit/reserved/what-the-library-streams-is-added-by-a-parent-or-adult-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0526 twice and requires it to pass, then re-runs six released probes
over these tables, their triggers and the deletes that cascade into them
(an-erasure-actually-erases, definer-functions-check-their-caller,
family-delete-cascade, gated-write-tables, plpgsql-bodies-resolve, rls-sweep).
The passing run shows every write above refused by 0526's guard; the parent
filing a subscription under another adult's name, and emptying `created_by` on
a live account, refused; the parent and the adult still adding and changing
subscriptions, audiobooks and episodes; everyone else still adding a title and
a link, describing a subscription and renaming a book; the server still filing
and describing; a guest still answered by 0464's guard; a parent of both
households moving a book; an adult's account deleted in a signed-in session
emptying `created_by`; the guards wired after the guest guard; **N1** (guards
disabled): the child's writes land; **M1** (the items guard off UPDATE): the
audio rewrite lands.

All 189 released probes pass with 0526 applied, and with every held file
applied twice.

**After approved release:** as a test child, try to insert a `library_items`
row with a `media_url` and confirm 42501; then press Refresh on a parent's
subscription as that child and confirm new episodes arrive.

## `0522` (proposed, held) — a guest changed the household's tasks and reminders

`supabase/reserved/0522_a_guest_does_not_change_the_households_tasks_and_reminders.sql`
— **held**: requested on #771 in comment 6402500834. Not yet confirmed.

**Severity: medium (an invited guest renamed and deleted the family's to-do
and reminder lists, added tasks and reminders, and ticked or completed other
members'). Deploy order: any.** 0464 (ROLE-M03) refuses a guest's writes on
the eight resources `/family/permissions` names, and the held 0498 on
`calendar_feeds` and `grocery_lists`; every model of the product says a guest
views ("Guest: View the shared calendar, lists and plans"). The household's
tasks and reminders were outside both lists. Measured on a replay of main with
every held file through 0521 applied, as an active guest: `todo_lists` and
`reminder_lists` insert, rename and delete `OK 1`; `todo_items` and
`family_reminders` insert and another member's tick or completion `OK 1`
(their deletes are already filtered by 0479). This is KIDS-O01's "two
triggers" and the database half of Support's 6370895638 (a).

**Database.** 0464's own function on the four tables, as 0498 did:
`trg_<table>_not_a_guests`, BEFORE INSERT, UPDATE and DELETE, raising 42501
("A guest can see the household but not change it"). No new function. Every
other role writes as before under the policies already there; the service role
and session-less writers stay exempt. `ensure_default_todo_list` (0443) is
SECURITY INVOKER, so a guest's first capture is refused at the insert.

**App:** `app/(app)/dashboard/todos/actions.ts` already refuses a guest; a
guest's reminder write answers 42501 ("You don't have permission") until
Support's reminder app half lands.

**Proof:** `.github/workflows/guest-tasks-runtime.yml` requires the held probe
`docs/audit/reserved/a-guest-does-not-change-the-households-tasks-and-reminders-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0522 twice and requires it to pass, then re-runs 0464's
`a-guest-views-the-household` probe and the seven released probes over these
tables. The passing run shows:
- as an active guest, inserting and changing each of the four are refused by
  0464's guard (42501, its own sentence), deleting the two lists too (the task
  and the reminder are filtered by 0479 first), and nothing changes;
- the guest still reads all four;
- the parent inserts, updates and deletes a row of their own in each; the teen,
  the child and the caregiver each insert and update one;
- **wiring:** each table carries the guard before insert, update and delete;
- **N1** (the four guards disabled): the guest's insert lands in all four;
- **M1** (`todo_items`' guard on INSERT alone): the guest ticks the task.

All 189 released probes pass with 0522 applied, and with every held file
applied twice.

**After approved release:** sign a test guest in and try to add a task and a
reminder, and to rename a list; confirm each is refused with "You don't have
permission" and nothing changes.

## `0520` (proposed, held) — a guest read the front desk's call history and the Hub

`supabase/reserved/0520_a_guest_does_not_read_the_front_desks_call_history_or_the_hub.sql`
— **held**: requested on #771 in comment 6402247950. Not yet confirmed.
**Needs the held 0509 first** (its `is_family_guest()`); the file refuses to
run without it.

**Severity: medium (a guest read the household's call transcripts, voicemail
links and AI call summaries, and the Communications Hub's messages). Deploy
order: after 0509; the screens ship first.** The owner's decision on
ROLE-SCOPE-001 withholds the household inbox from a guest on three pages
(`lib/auth/guest-scope.ts`: the inbox, the Contact Center and the AI Front
Desk). 0509 guards the Contact Center's table, `family_inbox_messages`, but not
the other two those pages read: `call_logs` (the front desk's history) and
`family_communications` (the Hub on `/dashboard/inbox`). Both read with any
active membership and are in the realtime publication. Measured on a replay of
main with every held file through 0518 applied: a guest read the household's
row in both.

**Database.** Each table gets 0509's guard by 0509's name: "A guest does not
read <table>", RESTRICTIVE SELECT to authenticated, USING
`not is_family_guest(family_id)` (neither table has a `member_id`). It narrows
the members' read and widens nothing; every other role reads as before, and a
guest here who is a parent elsewhere reads that household's rows.
`paperwork_items`, the inbox's third source, is already narrowed by 0514.

**App, shipping with the source:** the three pages already send a guest away;
the home dashboard stops offering a guest its Front Desk and Inbox tiles,
which linked to two of them and showed the household's unread counts.

**Proof:** `.github/workflows/front-desk-guest-runtime.yml` requires the held
probe `docs/audit/reserved/a-guest-does-not-read-the-front-desks-call-history-check.sql`
to fail on the released schema on the defect, with no control failing; applies
0509 and requires the same failure (0509 alone leaves both tables open); applies
0520 twice and requires a pass; then re-runs 0509's held probe and the released
`gated-write-tables`, `realtime-anon-stream` and `member-scope-crossing`
probes. The passing run shows:
- the guest reads neither Front Desk House row;
- the parent, the adult, the teen, the child and the caregiver read both;
- the guest reads both rows of the household they are a parent of;
- the removed adult and a stranger read neither; the service role, with and
  without a user id, reads both;
- **wiring:** 0520's guard with its exact predicate and no other restrictive
  read; `is_family_guest` SECURITY DEFINER with a pinned search_path, not
  executable by PUBLIC or anon;
- **N1** (both guards dropped): the guest reads both;
- **M1** (each guard made permissive): the guest reads both.

All 189 released probes pass with 0509 and 0520 applied, and with every held
file applied twice.

**After approved release:** sign a test guest in and confirm that the Front
Desk and Inbox tiles are gone from their home dashboard, and that a direct
read of `call_logs` or `family_communications` for that household returns no
rows.

## `0521` (proposed, held) — any member could add a call or rewrite a transcript

`supabase/reserved/0521_a_call_in_the_front_desk_history_is_written_by_no_member.sql`
— **held**: requested on #771 in comment 6402247950. Not yet confirmed.

**Severity: medium (a child, a caregiver or a guest could plant a call that
looks like telephony, or rewrite the transcript or AI summary of a call the
parents read). Deploy order: any.** `call_logs` is the front desk's history
from before the Contact Center; the application reads it and writes nothing
to it ("No mark-read, no delete, no hand-entered call: `call_logs` is frozen
history now", `components/modules/front-desk-module.tsx`), and no SQL
function writes it. 0092's `call_logs_insert` and `call_logs_update` still
admitted any active member. Measured on a replay of main with every held file
through 0518 applied: the parent, the adult, the teen, the child, the
caregiver and the guest each added a call and rewrote a doctor's voicemail
transcript (`OK 1`).

**Database.** Drops `call_logs_insert` and `call_logs_update`, and revokes
INSERT and UPDATE on `call_logs` from anon and authenticated. The members'
read, the managers' `call_logs_delete` (`can_manage_family`) with its DELETE
privilege, and the service role are unchanged. No application change: nothing
writes the table.

**Proof:** `.github/workflows/call-history-writes-runtime.yml` requires the
held probe `docs/audit/reserved/a-call-in-the-front-desk-history-is-written-by-no-member-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0521 twice and requires it to pass, then re-runs the released
`gated-write-tables` and `realtime-anon-stream` probes. The passing run shows:
- none of the six members adds a call or rewrites the transcript, which reads
  as filed;
- the parent, the teen, the child and the caregiver still read it;
- the child's delete removes nothing and the parent's removes the call
  (`OK 1`);
- the service role adds and rewrites a call (`OK 1` each);
- **wiring:** no permissive insert or update policy and no INSERT or UPDATE
  privilege for a client role; the read and the managers' delete in place;
- **N1** (0092's insert put back): the child adds a call;
- **M1** (0092's update alone put back): the child rewrites the transcript.

All 189 released probes pass with 0521 applied, and with every held file
applied twice.

**After approved release:** as a test child, try to insert a `call_logs` row
and to update one's transcript and confirm 42501; as a test parent, confirm the
front desk's history still lists the calls.

## `0515` (proposed, held) — every member read every child's money

`supabase/reserved/0515_a_childs_money_is_read_by_managers_and_that_child.sql`
— **held**: requested on #771 in comment 6109587749. Not yet confirmed.

**Severity: medium (a sibling, a caregiver or a guest read every child's
balance, ledger, goals, allowance, cards, investments, gift links and
Pay-IDs). Deploy order: any; the screens ship first.** Sixteen tables of a
child's money read with `is_family_member(family_id)`. Measured on a replay of
main through 0486, in Piggy House: the teen, the child, the caregiver and the
guest each read other members' rows in **all 16 tables**.

**Database.** One read per table, "A child's money is read by a manager or
that child", inside `is_family_member(family_id)`:
- `child_wallets`, `wallet_cards`, `wallet_passes`, `wallet_rewards`,
  `stripe_cardholders`: `can_manage_family(family_id) or is_self_member(member_id)`;
- the eleven wallet tables: `can_manage_family(family_id) or
  is_own_child_wallet_in_family(child_wallet_id, family_id)`. The helper reads
  `child_wallets` as its owner (SECURITY DEFINER, pinned search_path, not
  executable by PUBLIC or anon) and is pinned to the row's family, so a row
  naming a child's wallet in another household is not theirs.

A row on no member or no wallet is a manager's. `allowance_rules`' FOR ALL
policy is split per command with its own expressions first, and every other
write policy is untouched (the migration raises if a table's count changes).
The held 0509's guest guards and the 0254/0275 manager guards are kept.
`gift_payments` is left alone (0483 §9).

**App, shipping with the source** (`lib/wallet/own-wallets.ts`, the same
rule):
- activity, allowance, cards, gift and Pay-ID, goals, send and settings read a
  non-manager's own wallet, narrowed in the query before any range, and say so
  in seven locales;
- a sibling's wallet page, child coach and invest mentor answer a child as a
  wallet that is not there;
- the treasury (every child's total) and the family coach are a parent's or
  adult's;
- the wallet hub reads a member's own cards, passes and rewards, and what a
  teen or child adds is filed on them.

**Released probes made rule-aware** (each passes with and without 0515):
- `money-decision-rows-check.sql`: under 0515 the brother reads no sibling
  goal, and the same forgery tried on a goal of his own is refused by the write
  rule;
- `pay-id-and-goal-write-check.sql`: a child reads no sibling goal or Pay-ID.

The held 0509 probe counts the fifteen guest-guarded tables as already closed
under 0515. `wallet-write-rls-check.sql`'s 0275 re-run leaves the reads as it
found them (0514's change).

**Proof:** `.github/workflows/child-money-runtime.yml` requires the held probe
`docs/audit/reserved/a-childs-money-is-read-by-managers-and-that-child-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0515 twice and requires it to pass, then re-runs the thirty released
probes over these tables and the held probe once more. The passing run shows:
- the teen and the child read their own rows and no other (counted), and the
  child not the Piggy House row naming their wallet in another household; the
  caregiver and the guest read only their own cards, passes and rewards;
- the parent and the adult read every row; the teen reads the household they
  manage;
- the removed adult and a stranger read nothing;
- the service role, with and without a user id, reads every row;
- the teen's own wallet card and a parent's goal for the child come back from
  `insert … returning` (`OK 1`);
- **wiring:** the exact predicate for each rule, the helper's definer and
  grants, and `allowance_rules`' member-wide writes;
- **N1** (the family-wide read put back): the child reads the ward's row in all
  sixteen;
- **M1** (the helper unpinned from the row's family): the child reads the row
  naming their other household's wallet.

**After approved release:** sign a test child in and confirm the wallet
activity, goals and gift pages show only their own wallet, and that a
sibling's wallet link answers "not here".

## `0514` (proposed, held) — every member read the household's money

`supabase/reserved/0514_household_money_is_a_parents_or_adults.sql`
— **held**: requested on #771 in comment 6109587749 (transactions added in
6110569862). Not yet confirmed.

**Severity: medium (a child read the household's bank balances, every
purchase, the Stripe account rows and the babysitter payouts). Deploy order:
any; the screens ship first.** Twelve tables of the household's money and
money papers read with `is_family_member(family_id)` (`billing_customers`
also with a manager's read beside it). Measured on a replay through 0485, in
Coin House: the teen, the child, the caregiver and the guest each read the
household's row of every managers table, 6 transactions not tagged to them,
and 5 records added by someone else in each added-by table.

**Database.** One permissive read per table, "Household money is read by a
parent or adult", inside `is_family_member(family_id)`:
- `financial_accounts`, `family_wallets`, `stripe_connected_accounts`,
  `stripe_financial_accounts`, `billing_customers`, `checkout_sessions`,
  `babysitter_payments`: `can_manage_family(family_id)`;
- `transactions`: `can_manage_family(family_id) or is_self_member(member_id)`
  (untagged spending is the managers');
- `home_warranties`, `auto_insurance_policies`, `vehicle_registrations`,
  `paperwork_items`: `can_manage_family(family_id) or created_by = auth.uid()`.

No table carried a FOR ALL policy, and every write policy is left as it was
(the migration refuses to finish if a table's count of write policies
changes). Postgres applies a table's read to an UPDATE or DELETE that names a
row, so a member changes or removes an added-by record only when it is theirs.
The held 0509's guest guards and the paperwork step-up guards are kept.

**App, shipping with the source** (`lib/finance/household-money.ts`, the same
rule):
- the Family CFO page, the billing page's finances views and the home page's
  Family Finances card are a parent's or adult's, and tell anyone else whose
  they are; the plan view the upgrade gate sends a child to shows the plan
  alone, without asking for the household's accounts or spending;
- the payments, budgets and wallet views read a non-manager's own
  transactions, narrowed before their limits, and say so; the wallet hub does
  not ask for the accounts;
- the paperwork inbox, warranties, vehicle registrations and auto insurance
  read what a non-manager added, narrowed in the query, and say so;
- whether the family wallet is on is read by the server
  (`lib/wallet/family-wallet-status.ts`), so a child's wallet pages do not
  call an active wallet inactive;
- copy in seven locales.

**Released probes made rule-aware** (each passes with and without 0514):
- `money-write-boundary-check.sql` expects the teen to read no account under
  0514, its write wiring loop still holding every write to `can_manage_family`;
- `wallet-side-table-write-check.sql` expects a child to read no babysitter
  payment under 0514;
- `paperwork-stamp-concurrency-check.sql` has the child stamp a slip of their
  own, and the parent's stamp nothing, under 0514;
- `a-password-alone-does-not-open-the-familys-vault-check.sql` has the
  enrolled child change their own paperwork, so 5b stays about the step-up
  role clause;
- `wallet-write-rls-check.sql` re-runs 0275, which re-creates the family-wide
  reads on its ten tables; it now records the reads before and removes any the
  re-run added, so every probe after it sees the schema it was given.

The held 0509 probe counts the eight guest-guarded tables as already closed to
a guest under 0514.

**Proof:** `.github/workflows/household-money-runtime.yml` requires the held
probe `docs/audit/reserved/household-money-is-a-parents-or-adults-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0514 twice and requires it to pass, then re-runs the fourteen released
probes over these tables and the held probe once more. The passing run shows:
- the teen, the child, the caregiver and the guest read no row of a managers
  table, only the transaction tagged to them and only the records they added
  (a guest not an auto policy where the held 0509 is installed);
- the parent and the adult read every row; the teen reads the household they
  manage;
- the removed adult and a stranger read nothing;
- the service role, with and without a user id, reads every row;
- the child's own paperwork item, the teen's own warranty and a parent's
  transaction come back from `insert … returning` (`OK 1`); the child changes
  their own paperwork item (`OK 1`) and not the parent's (`OK 0`);
- **wiring:** the exact predicate for each rule, the added-by tables'
  member-wide writes and the money tables' manager ones;
- **N1** (the family-wide read put back): the child reads the household's row
  in all twelve;
- **M1** (a caregiver clause on `transactions`): the caregiver reads the ward's
  transaction.

**After approved release:** sign a test teen in and confirm the Family CFO and
billing pages say whose the money is, the payments view lists only their own
purchases, and the paperwork inbox only what they filed.

## `0517` (proposed, held) — every member read every member's personal records

`supabase/reserved/0517_a_personal_record_is_read_by_managers_and_its_member.sql`
— **held**: requested on #771 in comment 6109587749. Not yet confirmed.

**Severity: medium (a child read a parent's policy numbers and passport
details, and the household's verbatim voice commands). Deploy order: any; the
screens ship first.** Six tables of records about one member read with
`is_family_member(family_id)`. Measured on a replay through 0485, in Paper
House (one row per table about each member, and one about nobody): the teen,
the child and the guest each read **6 rows that are not theirs in each
table**; the caregiver read 6 in each of the four personal tables.

**Database.** One permissive read per table, "A personal record is read by a
manager or its member":
- `insurance_policies`, `family_insurance_policies`, `vacation_documents`,
  `voice_commands`: `is_family_member(family_id) and (can_manage_family(family_id) or is_self_member(member_id))`;
- `vacation_medical_information`, `health_providers`: the same `or
  family_role(family_id) = 'caregiver'`, as the owner decided for medical
  detail.

A row about nobody is a manager's (and, for the medical two, a caregiver's).
`vacation_documents` and `vacation_medical_information` each had one FOR ALL
policy; its write half is re-created per command with that policy's own
expressions before the read is narrowed, so writes are exactly as they were.
The held 0509's guest guards are kept.

**App, shipping with the source** (`lib/records/personal-scope.ts`, the same
rule):
- the insurance hub, the medical and dental records pages, the trip documents
  and travel medical sections, the trip emergency summary and the voice
  history show each viewer the rows the rule gives them, and the insurance
  summaries are of what is shown;
- a viewer who reads only their own is told so, and the trip forms offer them
  only themselves as the record's member, so what they file stays readable to
  them;
- copy in seven locales.

**Released probes made rule-aware:**
- `journal-and-policy-boundary-check.sql` expects a household policy that
  names nobody to be a manager's under 0517;
- `health-write-gate-check.sql` and
  `a-child-cannot-lift-the-publish-lock-or-link-a-document-they-cannot-read-check.sql`
  make their fixture rows the teen's and the child's own, so their controls
  stay about the write rule.

All three pass with and without 0517. The held 0509 probe counts the four
guest-guarded tables as already closed to a guest under 0517.

**Proof:** `.github/workflows/personal-records-runtime.yml` requires the held
probe
`docs/audit/reserved/a-personal-record-is-read-by-managers-and-its-member-check.sql`
to fail on the released schema on the defect, with no control failing, then
applies 0517 twice and requires it to pass. The passing run shows:
- the teen, the child and the guest read their own row and no other, in all
  six;
- the caregiver reads their own only in the four personal tables, and every
  row in the two medical ones;
- the parent and the adult read every row; the teen reads the household they
  manage;
- the removed caregiver and a stranger read nothing;
- the service role, with and without a user id, reads every row;
- the child's own travel document, travel medical detail and voice command come
  back from `insert … returning`, and the child updates and deletes their own
  travel document (`OK 1` each);
- **wiring:** the exact predicates, and the travel tables' member-wide writes;
- **N1** (the family-wide read put back): the child reads the ward's row in
  all six;
- **M1** (a caregiver clause on `voice_commands`): the caregiver reads the
  ward's command.

**After approved release:** sign a test teen in and confirm the insurance hub,
the medical records page and a trip's documents show only what names them.

## `0516` (proposed, held) — every member read every member's location history

`supabase/reserved/0516_location_history_is_read_by_managers_the_member_and_caregivers.sql`
— **held**: requested on #771 in comment 6109587749 (numbers `0514`–`0517`
for the four groups of the audit's open sensitive-table finding). Not yet
confirmed.

**Severity: medium (a child read a sibling's or parent's arrivals,
coordinates and driving record). Deploy order: any; the screens ship first.**
`location_events`, `safety_check_ins` and `driving_trips` read with
`is_family_member(family_id)`. Measured on a replay of every runnable
migration through 0485, in Trail House (one row per table about each member):
the teen, the child and the guest each read **5 or 6 rows about other members
in each table**.

**Database.** One permissive read per table, "History is read by a manager, the
member or a caregiver":
`is_family_member(family_id) and (can_manage_family(family_id) or is_self_member(member_id) or family_role(family_id) = 'caregiver')`.
A row about nobody is a manager's or a caregiver's. The restrictive guards
(0509's guest guard, the no-client update and delete guards) are kept; writes
are unchanged. Live location (`member_locations`) keeps its own sharing rule.

**App, shipping with the source** (`lib/location/history-scope.ts`, the same
rule): the locator's history and arrival alerts, the check-in feed and the
driving log show each viewer the rows the rule gives them. A viewer who reads
only their own is told so, in seven locales.

**Released probes made rule-aware:**
- `a-location-says-who-was-actually-there-check.sql` expects a child to read
  every member's history before 0516, and only their own after.
- `locator-write-boundary-check.sql` checks the refused delete against the
  stored row, read as the owner.

Both pass with and without 0516. The held 0509 probe counts the three tables as
already closed to a guest under 0516.

**Proof:** `.github/workflows/location-history-runtime.yml` requires the held
probe
`docs/audit/reserved/location-history-is-read-by-managers-the-member-and-caregivers-check.sql`
to fail on the released schema (the teen's, the child's and the guest's reads
and the wiring), with no control failing, then applies 0516 twice and requires
it to pass. The passing run shows, in each table:
- the teen, the child and the guest read their own row and no other;
- the parent, the adult and the caregiver read every row, and the teen reads
  the household they manage;
- the removed caregiver and a stranger read nothing;
- the service role, with and without a user id, reads every row;
- the child's own arrival and check-in and the teen's own trip come back from
  `insert … returning` (`OK 1`);
- **N1** (the family-wide read put back): the child reads the ward's row;
- **M1** (the outer `is_family_member` taken off): the removed caregiver does.

**After approved release:** sign a test child in and confirm the locator's
history, the check-ins and the driving log show only their own.

## `0513` (proposed, held) — a member invited back got their old social raise

`supabase/reserved/0513_a_removed_member_keeps_no_social_raise.sql` —
**held**: proposed as `0513`, the first number above `0512`. The account holder
decided "drop raises, keep limits", recorded and requested on #771 in comment
6104294318. Not yet confirmed.

**Severity: low (nothing is granted while the member is away; the old role
comes back with them). Deploy order: any.** `social_access_permissions` rows
are keyed by `(family_id, user_id)` and `social_role_for` prefers them over
the role's default. Removal left them in place. Measured on a replay through
0485: a teen made `admin` of the family's social accounts, removed by the
parent and reactivated as a teen, resolved to **admin** again.

**Database.**
- `social_role_permissions(social_role)`: the permission matrix as a set per
  role. It mirrors `social_has_permission` (0348) and `lib/social/roles.ts`.
- `a_removed_member_keeps_no_social_raise`: an AFTER UPDATE OF `is_active` OR
  DELETE trigger on `family_members` (SECURITY DEFINER, pinned search_path,
  executable by no client role). On a row going from active to inactive, or
  deleted, it deletes that user's grant in that family when the grant's
  permissions are not a subset of the role default's. The defaults are parent
  `admin`, adult `marketing_manager`, teen `content_creator`, and everyone
  else `read_only`.
- A grant within the default (a restriction, which 0344 keeps a member from
  lifting) stays. One that adds and removes (an `analyst` teen) counts as a
  raise.

A self-check requires every role's set to be non-empty and
`social_role_for` to still fall back to those defaults.

**No app change.** The member editor's removal already writes
`REMOVED_MEMBER_PATCH`; the trigger does the rest.
`tests/social-permission-matrix-matches-the-database.test.ts` now also holds
`social_role_permissions` to the app's matrix, role by role.

**Proof:** `.github/workflows/social-raise-runtime.yml` requires the held
probe `docs/audit/reserved/a-removed-member-keeps-no-social-raise-check.sql`
to fail on the released schema on the defect (every raise survives removal;
the returning teen is `admin`), with no control failing. It applies 0513 twice,
requires the probe to pass, and re-runs eight released probes over social
access and member removal. The passing run shows:
- **Cleared.** The parent's removal clears the `admin` teen's, the `approver`
  child's and the `analyst` teen's grants. The server's delete of a row
  clears that member's `social_manager` grant.
- **Kept.** The `read_only` restriction and an adult's grant at their
  default.
- **Invited back.** The `admin` teen resolves to `content_creator`; the
  restricted teen is still `read_only`.
- **Untouched.** An active member's grant survives a rename and a role
  change. The removed teen's grant in their other household stays.
- **Wiring.** The trigger is enabled, pinned and closed to clients.
  `social_role_permissions` agrees with `social_has_permission` for every
  role and permission, checked as a member holding each role in turn.
- **Negative control.** N1 (the trigger dropped): the grant survives removal.
- **Mutation control.** M1 (a rule clearing only `owner` and `admin`): the
  `approver` child's grant survives, so the probe catches a rule narrower than
  "any permission the default lacks".

**After approved release:** in a test household, give a test teen an explicit
`admin` social role, remove and re-invite them, and confirm they come back as
a content creator.

## `0512` (proposed, held) — a kid PIN could end up guarding a manager

`supabase/reserved/0512_a_kid_login_is_never_a_parent_or_adult.sql` —
**held**: proposed as `0512`, the first number above `0511`. The account holder
decided "refuse until the PIN login is gone", recorded and requested on #771 in
comment 6104294318. Not yet confirmed.

**Severity: medium (a 4-digit PIN in front of an account that reaches the
household's money, vault and members). Deploy order: any; the editor and the
removal action ship first.** #981 stops the app creating a PIN login for a
parent or adult. The other order was open. Measured on a replay through 0485,
as the household's parent through PostgREST's role: promoting a child who has a
PIN login to adult returned **UPDATE 1**, and the child's session then passed
`can_manage_family`.

**Database.** Two guards, one per table, both SECURITY DEFINER with a pinned
search_path and executable by no client role:
- `a_kid_login_is_never_a_manager` (BEFORE INSERT OR UPDATE OF `role`,
  `user_id` on `family_members`) refuses `parent` or `adult` for a member
  whose account is a kid login, as the account itself says: the synthetic kid
  domain (the only address the PIN sign-in reaches), or the
  `bubaly_kid_login` app_metadata mark only the server writes, as 0495 reads
  it. Not a `child_logins` row, for 0495's reason: a household's parent can
  write one onto any account (0297), and trusting it would let one household
  keep another's adult from ever being an adult. It fires only on insert or
  when the role or the login changes, so a row already stored that way can
  still be renamed.
- `a_manager_is_never_a_kid_login` (BEFORE INSERT OR UPDATE OF `member_id`,
  `user_id` on `child_logins`) refuses a mapping for a parent or adult member,
  or for an account that is a parent or adult in any family.

Both refuse with 42501 and a sentence saying what to do, for every caller,
the service role included. A kid login is an account, so the rule holds in
every family.

**App change, shipping with the source:**
- **Member editor.** For a member with a kid login, adult and parent are not
  offered (`rolesForAKidLogin`), and a hint says to remove the kid login in
  Kid Logins first.
- **Kid Logins.** "Remove login" (`removeChildLoginAction`) deletes the
  mapping, the member's link and the PIN account, through the create action's
  confirmed rollback. Before touching anything it checks what a PIN reset
  checks: the mapping and the member row agree, and the account is this kid
  login's synthetic address.
- Copy in the seven base locales.
- `tests/a-kid-login-is-never-a-parent-or-adult.test.ts` drives the removal
  through its refusals and its success.

**Released probe adjusted:** `sensitive-role-boundary-check.sql`'s negative
control files its kid login as a parent of a second household, which 0512
refuses. Where 0512 is installed, that one row is written with triggers held
off, as an older release could have left it. The probe passes with and
without 0512.

**Proof:** `.github/workflows/kid-login-manager-runtime.yml` requires the held
probe `docs/audit/reserved/a-kid-login-is-never-a-parent-or-adult-check.sql`
to fail on the released schema on the defect (every promotion and mapping
lands, no guards), with no control failing. It applies 0512 twice, requires
the probe to pass, and re-runs eight released probes over member roles and
kid logins. The passing run shows:
- **Refused (42501).** The parent's promotion of the PIN kid to adult and to
  parent. The promotion of a kid known only by the mark, and of one known only
  by the address. The service role's promotion. A mapping onto the parent, and
  one for an account that is a parent of another household.
- **Allowed (OK 1).** Promoting a teen with their own email (with a kid-login
  mapping written onto that ordinary account) and a ward with no login. Making the PIN kid a teen and renaming them. Renaming an adult
  already stored with a kid login. Mapping a kid login onto a child. After the
  server removes the login, the parent's promotion.
- **Wiring.** Both guards enabled, pinned, and not executable by anon or
  authenticated.
- **Negative control.** N1 (the `family_members` trigger dropped): the
  promotion lands.
- **Mutation control.** M1 (the mark test removed): the kid known only by the
  mark is promoted.

**After approved release:** in a test household, open a child with a PIN login
in the member editor and confirm adult and parent are not offered; remove the
login in Kid Logins and confirm the promotion then saves.

## `0511` (proposed, held) — every member read every prescription

`supabase/reserved/0511_a_medication_is_read_by_managers_its_member_and_caregivers.sql`
— **held**: proposed as `0511`, the first number above `0510`. The account
holder decided the read 0434 filed ("READS ARE UNCHANGED … Filed for an owner
decision"), recorded and requested on #771 in comment 6104294318. It takes
over the closed #674's candidate (`a_child_reads_only_their_own_prescriptions`,
F-G09), whose finding on rows with no member the owner then confirmed. Not yet
confirmed.

**Severity: medium (a child read a parent's antidepressant, its dosage and
refill date; a refill reminder named it to the whole family). Deploy order:
any; the page and autopilot changes ship first and are correct either side.**
`medications_select` and `medication_schedules_select` are
`is_family_member(family_id)`. Measured on a replay of every runnable
migration through 0485, in Pill House (five medications, each with a
schedule: the parent's saved with no member, the parent's own, the ward's,
the teen's and the child's): the teen and the child each read **4
medications and 4 schedules that are not theirs**, the parent's with no member
among them, and the guest 5 and 5.

**The decision:**
- a parent or adult, a caregiver (who may give it) and the member a
  medication is for read it;
- one saved with no member is read by a parent, an adult or a caregiver. The
  form defaults "For" to "Whole family", so a parent's own prescription is
  often stored that way (#674 found a parent's sertraline filed so);
- a schedule is read exactly when its medication is.

0511 replaces each table's permissive read with one:

```sql
-- medications
is_family_member(family_id)
and (can_manage_family(family_id) or is_self_member(member_id)
     or family_role(family_id) = 'caregiver')
-- medication_schedules
is_family_member(family_id)
and exists (select 1 from medications m
             where m.id = medication_id and m.family_id = family_id)
```

The schedule's subquery runs under the caller's RLS on `medications`, so one
rule decides both. Writes (0434: managers only) and `medication_doses` (0481:
a manager or the member) are unchanged; the held 0509's guest guard is kept.
A self-check requires exactly the one permissive read per table.

**App change, shipping with the source:**
- `lib/medications/readers.ts`: `readsEveryMedication(role)` and
  `medicationReaderIds(...)`, the same rule.
- **Autopilot refill.** The card and the reminder it creates are read by the
  whole household, so they say "a prescription". The notification goes to the
  medication's readers by member id and names the drug. If the members cannot
  be read, it goes to the managers, never the family.
- **Medicines page.** A caregiver reads the household's medicines and
  schedules, with the member filter, as a manager does. Doses, their buttons
  and the adherence ring stay built from the viewer's own (0481). Anyone else
  sees the medicines prescribed to them, as before.
- Copy in the seven base locales.
- `tests/a-medication-is-read-by-managers-its-member-and-caregivers.test.ts`
  runs the scan against an in-memory database and holds the page to the rule.

**Released probe made rule-aware:** `prescription-write-boundary-check.sql`
gives the child a medication of their own. It expects the child to read both
medications before 0511 and only their own after; the child's dose is ticked
on their own. It passes with and without 0511. The held 0509 probe counts
`medications` and `medication_schedules` as already closed to a guest under
0511.

**Proof:** `.github/workflows/medication-reads-runtime.yml` requires the held
probe
`docs/audit/reserved/a-medication-is-read-by-managers-its-member-and-caregivers-check.sql`
to fail on the released schema (the teen's, the child's and the guest's reads
and the wiring), with no control failing. It applies 0511 twice, requires the
probe to pass, and re-runs the eight released probes over the two tables. The
passing run shows, on both tables:
- **The teen and the child.** Each reads only their own medication and its
  schedule (counted).
- **The guest.** Reads none.
- **Everyone who reads every one.** The parent, the adult and the caregiver
  read all five and their schedules. The teen reads the household they
  manage.
- **Gone or outside.** The removed caregiver and a stranger read nothing.
- **Server.** The service role, with and without a user id, reads every row.
- **Writes.** The parent's new medication and schedule come back from
  `insert … returning`, and the child ticks their own dose (`OK 1` each).
- **Wiring.** One permissive read per table with the exact predicates; no
  restrictive read but a guest's.
- **Negative controls.** N1 (the medication read put back): the child reads
  the parent's prescription with no member and its schedule. N2 (the schedule
  read put back): the schedule alone.
- **Mutation control.** M1 (the outer `is_family_member` taken off): the
  removed caregiver reads the ward's medication.

**After approved release:** sign a test child in and confirm `/dashboard/medications`
and a direct `medications` read return only their own; sign a test caregiver
in and confirm the household's medicines show. Let a test refill fall due and
confirm the family's Autopilot card says "a prescription" and only the readers
are notified by name.

## `0510` (proposed, held) — every member read every note about every other

`supabase/reserved/0510_a_note_about_a_member_is_read_by_managers_its_author_and_caregivers.sql`
— **held**: proposed as `0510`, the first number above `0509`. The account
holder decided who reads a behaviour or care note as "managers, author,
caregivers", recorded and requested on #771 in comment 6103909775. Not yet
confirmed. It answers the question 0506's header left open and 0481's FIX 2
deferred.

**Severity: medium (a sibling read "Concern: focus, -1" about a brother, and a
child the notes a parent wrote about them). Deploy order: any; the screen
change ships first and shows the same notes before and after.**
`behavior_logs_select` and `care_log_read` are `is_family_member(family_id)`,
so a teen or a child reads every behaviour note and every care note in the
household. `lib/ai/context/policy.ts` already lists both as sensitive.
Measured on a replay of every runnable migration through 0485, in Note House
(one note about the ward and one about each other member, by the parent, plus
each member's own and the caregivers'): the teen and the child each read
**8 notes they did not write in each table**, the parent's note about them
among them.

For each table, 0510 replaces every permissive read with one,
"A note is read by a manager, its author or a caregiver":

```sql
is_family_member(family_id)
and (can_manage_family(family_id) or <author> = auth.uid()
     or family_role(family_id) = 'caregiver')
```

The author is `behavior_logs.logged_by` and `care_log.created_by`, the user ids
each table's attribution guard pins to the writer. The outer
`is_family_member` keeps it to active members (`family_role` does not read
`is_active`). The restrictive reads already there (0481's
`care_log_not_a_guests_read`, the held 0509's guest guard) are kept. Writes
are unchanged: 0481's insert guard still keeps a non-manager logging only
about themselves. A self-check requires exactly the one permissive read.

**App change, shipping with the source:**
- `lib/care/note-scope.ts`: `readsEveryNote(role)` (a parent, an adult, a
  caregiver) and `notesInScope(...)`, the same rule.
- **Care log.** Shows each reader the notes the rule gives them. A reader of
  only their own notes sees a line saying so and no summary cards: a "last
  contact" or average built from part of the log would read as the whole.
- **Behaviour.** Logging is a manager's, so a teen or a child would find an
  empty page. They are told the notes are kept by the parents and caregivers.
- Copy in the seven base locales.
- `tests/a-note-about-a-member-is-read-by-managers-its-author-and-caregivers.test.ts`
  ties the screens and the migration to the rule.

**Released probes made rule-aware:**
- `member-scope-crossing-check.sql`'s attribution pin credits 0510's policy
  on `behavior_logs` by name and exact predicate, as it does 0506's on
  `symptom_logs`.
- `a-care-entry-names-who-logged-it-check.sql` reads the stored attribution as
  the table owner, and expects a child to read their own notes and, under
  0510, not the parent's.

Both pass with and without 0510. The held 0509 probe counts `behavior_logs`
among the tables already closed to a guest where 0510 is installed, so it
passes on 0509 alone and on the stack.

**Proof:** `.github/workflows/member-notes-runtime.yml` requires the held probe
`docs/audit/reserved/a-note-about-a-member-is-read-by-managers-its-author-and-caregivers-check.sql`
to fail on the released schema (the teen's and the child's reads, the guest's
behaviour notes, and the wiring), with no control failing. It applies 0510
twice, requires the probe to pass, and re-runs the nine released probes over
the two tables. The passing run shows, in both tables:
- **The teen and the child.** Read no note they did not write, not even the
  parent's note about them (counted), and each reads the note they wrote.
- **The guest.** Reads no note.
- **Everyone who reads every note.** The parent, the adult and the caregiver
  read every note. The teen reads the note in the household they manage.
- **Gone or outside.** The removed caregiver reads nothing, not even the note
  they wrote; a stranger reads nothing.
- **Server.** The service role, with and without a user id, reads every note.
- **Writes.** The screens' inserts and edits come back to their writer: the
  child's own care note, the caregiver's care note for the ward, the child's
  edit of their own, and the parent's and the child's behaviour notes
  (`OK 1` each).
- **Wiring.** One permissive read per table with the exact predicate; no
  restrictive read but a guest's.
- **Negative control.** N1 (the family-wide read put back): the child reads
  the ward's note in both.
- **Mutation control.** M1 (the outer `is_family_member` taken off): the
  removed caregiver reads the note they wrote in both.

**After approved release:** sign a test teen in, open `/dashboard/care`, and
confirm only the notes they logged are listed; open `/dashboard/behavior` and
confirm the notice. Confirm a test caregiver still sees the whole care log.

## `0509` (proposed, held) — a guest read the household's most sensitive areas

`supabase/reserved/0509_a_guest_does_not_read_the_households_most_sensitive_areas.sql`
— **held**: proposed as `0509`, the first number above `0508`. The account
holder decided ROLE-SCOPE-001 as "narrow guests; fix the copy", recorded and
requested on #771 in comment 6101674181. The exact scope was posted before any
SQL in 6101807525; that post said 57 tables, and the sections it lists add up
to 59. Not yet confirmed.

**Severity: medium (a neighbour or grandparent invited as Guest read the
children's whereabouts and the family's finances). Deploy order: any; the route
gate and copy ship first.** `/family/permissions` and the FAQ described a guest
as seeing "limited shared events only", and B15 measured a real guest reading
the whole household. Measured on a replay of every runnable migration through
0485, as a guest of Guest House, with one row about the ward in each table:
the guest reads it in **51 of 59** tables. 0481's sweep already closes
`care_log`, `expense_split_shares`, `expense_splits`, `family_places`,
`gift_payments`, `medication_doses`, `member_locations` and
`subscriptions_tracked` to a guest.

0509 adds `is_family_guest(family_id)` (SECURITY DEFINER, pinned search_path,
not executable by PUBLIC or anon): the caller's active membership in that
family is `guest`, exactly, one row per family and user. Each of the 59 tables
gets one RESTRICTIVE SELECT policy, "A guest does not read <table>", for
authenticated: `not is_family_guest(family_id)`, plus
`or is_self_member(member_id)` where the table has a `member_id`. Restrictive,
so it narrows the permissive reads already there and widens nothing. 0509's
guard also stands on the eight tables 0481 closes, so a permissive read added
later cannot reopen them. A self-check requires all 59.

The tables:
- **Locations:** `member_locations`, `location_events`, `safety_check_ins`,
  `driving_trips`, `family_places`, `home_locations`.
- **Money and cards:**
  - allowances and payments: `allowance_rules`, `babysitter_payments`,
    `billing_customers`, `bills`, `budgets`;
  - wallets and accounts: `child_wallets`, `family_wallets`,
    `financial_accounts`;
  - splits, gifts and investments: `expense_splits`, `expense_split_shares`,
    `gift_payments`, `pay_handles`, `invest_holdings`, `invest_orders`;
  - loyalty: `loyalty_accounts`, `loyalty_transactions`;
  - ledgers: `money_timeline_insights`, `savings_goals`,
    `subscriptions_tracked`, `transactions`, `utility_bills`;
  - Stripe: `stripe_authorizations`, `stripe_cardholders`,
    `stripe_connected_accounts`, `stripe_financial_accounts`,
    `stripe_issuing_cards`;
  - wallet internals: `wallet_audit_logs`, `wallet_buckets`, `wallet_cards`,
    `wallet_goals`, `wallet_passes`, `wallet_rewards`, `wallet_rules`,
    `wallet_transactions`.
- **Medical and insurance:** `medications`, `medication_schedules`,
  `medication_doses`, `health_providers`, `insurance_policies`,
  `family_insurance_policies`, `auto_insurance_policies`, `care_log`,
  `behavior_logs`, `vacation_medical_information`.
- **Guardian and the household inbox:** `guardian_communications`,
  `guardian_audit_log`, `guardian_contacts`, `guardian_escalations`,
  `guardian_member_profiles`, `guardian_routing_rules`,
  `guardian_screening_sessions`, `guardian_suggestions`,
  `family_inbox_messages`.

**Kept for a guest, deliberately:**
- the family chat and their own conversations (`family_messages` reads through
  `family_conversations`, which admits only participants);
- calendar, lists, meals, chores and the other shared areas (0464 keeps them
  view-only);
- rides, and the emergency contacts and plans;
- gift links, and the kid economy's points;
- trip budgets;
- `subscriptions`, the plan row feature gating reads.

A caregiver is untouched.

**App change, shipping with the source:**
- **Route gate.** `lib/auth/guest-scope.ts` lists the pages over those areas.
  `requireFeature` and every page in the list that resolves its context
  another way send a guest to `/dashboard/grandparent-portal`:
  - locator, check-in and driving safety;
  - autopay, billing, bills, budgets, expenses, family CFO, money timeline,
    payments, savings and subscriptions, and all of `/wallet`;
  - medical, medications, health, family health, care, behaviour, insurance
    and auto insurance;
  - all of `/guardian`, and the inbox.

  The Tax Vault answers every non-manager under 0508.
- **Navigation.** The sidebars, the mobile tabs and the navigation settings
  stop offering those links to a guest (`isNavItemVisibleToRole`, from the
  same list).
- **Copy.** The caregiver and guest descriptions, the two FAQ answers and the
  permission matrix's caption now say what each role sees, in the seven base
  locales. The caption no longer claims "enforced by database row-level
  security" for the whole matrix; the guest row is enforced (0464, this), and
  for other roles each area applies its own rules.
- **Test.** `tests/a-guest-does-not-read-the-households-most-sensitive-areas.test.ts`:
  - walks every page under the listed prefixes and holds each to the gate;
  - drives `refuseGuest` for every role;
  - ties the migration's 59 tables to the probe's;
  - checks the copy.

**Released probes made rule-aware:**
- `member-scope-crossing-check.sql`'s attribution pin admits 0509's guard on
  `behavior_logs` by name and exact predicate. 0481's FIX 2b deferred that
  guard for exactly this pin.
- The money-warnings probe expects a guest to read no warning where 0509 is
  installed.

Both pass with and without 0509.

**Proof:** `.github/workflows/guest-scope-runtime.yml` requires the held probe
`docs/audit/reserved/a-guest-does-not-read-the-households-most-sensitive-areas-check.sql`
to fail on the released schema (51 of 59, and no guard), with no control
failing. It applies 0509 twice, requires the probe to pass, and re-runs five
released probes over guests and these tables. The fixture is one generic row
per table, written by the table owner (required columns filled by type,
foreign keys deferred for the seed only), about the ward and, where there is a
`member_id`, about the guest. The passing run shows, in every table:
- **The guest.** Reads no row that is not about them, reads the rows about
  themselves, and 0509 takes none of those away.
- **Everyone else.** With 0509's 59 policies taken away, the caregiver and
  the parent read exactly what they read with them, so 0509 changes no one but
  a guest. The parent reads every row.
- **Per-family.** The guest reads the location row in the household they are
  a parent of.
- **Server.** The service role, with and without a user id, reads every row.
- **Wiring.** 59 guards with the exact predicate, and the helper is checked.
- **Negative control.** N1 (the 59 policies dropped): the guest reads the
  ward's row in every table the released schema leaves open, and in none of
  the eight it closes.
- **Mutation control.** M1 (`is_family_guest` unbound from the row's family):
  the guest loses their own household's row.

188 of 188 released probes pass with 0509, and with every held migration
through 0509 applied twice.

**After approved release:** sign a test guest in, open `/dashboard/locator`
and `/wallet`, and confirm they land on the guest page; through the API,
confirm `transactions` and `member_locations` return nothing about others.
Confirm a test caregiver still sees the locator.

## `0508` (proposed, held) — the household's tax files were every member's

`supabase/reserved/0508_tax_documents_are_a_managers.sql` — **held**: proposed
as `0508`, the first number above `0507`. The account holder decided PROD-002's
`tax_documents` item as "managers only", recorded and requested on #771 in
comment 6101674181. Not yet confirmed.

**Severity: medium (tax filings readable and erasable by a child or a guest,
and by an enrolled manager without the second factor). Deploy order: any; the
page change ships first and changes nothing for a manager.** 0481 (released,
#989) replaced `tax_documents`' member policy with a manager's read and write,
plus a teen's or child's read of a document about themselves. 0391's step-up
still binds a manager on the rows. The files were left open: the documents
bucket serves `{family}/tax/<year>/…` to every member, because
`document_object_is_restricted` reads only `documents`. Measured on the replay
through 0485:
- every one of a teen, child, caregiver and guest lists all three tax files
  (OK 3), moves the W-2's file and uploads under `tax/` (OK 1);
- the child reads a tax document about themselves (OK 1);
- a parent with a verified factor at aal1, whom 0391 refuses the rows, reads
  all three files (OK 3), and moves, deletes and uploads them.

0508:
- **Rows.** Drops every permissive policy on `tax_documents` (0481's four,
  with the teen/child self-read) and creates four, one per command, each
  `can_manage_family(family_id)` for authenticated. 0391's four restrictive
  step-up guards stay. The self-read goes because the decision was "only a
  parent or adult reads and writes them"; restoring it is one policy if the
  owner wants it.
- **Files.** Adds `tax_file_is_withheld(name)` (SECURITY DEFINER, pinned
  search_path, not executable by PUBLIC or anon) and one RESTRICTIVE policy on
  `storage.objects`, "Tax files are a manager's", for every command, to
  authenticated: `bucket_id <> 'documents' or not tax_file_is_withheld(name)`.
  - An object counts as a tax file if it sits under its family's `tax/` folder
    (where the Tax Vault uploads, a file whose row is not written yet
    included), or if a `tax_documents` row of the object's own family names it.
  - Such a file is withheld unless the caller manages that family and has
    cleared the step-up 0391 asks of the rows (`session_cleared_step_up()`: no
    verified factor, or aal2). That last clause is the #999 review (6101849884).
  - The family is the object's first folder, cast as the bucket's policies
    cast it (0499's rule). A row planted in another family withholds nothing.
  - 0303's and 0499's four permissive policies are not touched, and the policy
    names no `bucket_id = 'documents'`, so 0499's inventory is unchanged.

**App change, shipping with the source:** `/dashboard/tax-vault` tells a
non-manager the vault is kept by the household's parents
(`taxVault.keptByParents*`, seven locales) before the step-up guard and the
module. `tests/tax-documents-are-a-managers.test.ts` pins it.

**Released and held probes made rule-aware:**
- `a-password-alone-does-not-open-the-familys-vault-check.sql` (an enrolled
  child reads 0 under 0508);
- 0499's held probe (a non-manager is refused all six verbs on the W-2's file
  under 0508);
- `document-bytes-boundary-check.sql`, which credits 0508's restrictive policy
  by name and exact predicate.

**Proof:** `.github/workflows/tax-documents-runtime.yml` requires the held
probe to fail on the released schema on those lines, with no control failing.
It applies 0508 twice and requires the probe to pass, then re-runs the vault,
bucket, document-vault and gated-write probes. The fixture is laid again
before each role. The passing run shows:
- **Non-managers.** The teen, child, caregiver and guest each read 0 rows (the
  child's own included) and 0 files. Their row writes change 0 rows or are
  refused (42501), their file moves, replaces and deletes change 0 rows, and
  their upload under `tax/` (upper-cased family id) is refused by the tax-file
  policy. The rows and files are unchanged, counted.
- **Their controls.** Each still reads the receipt and uploads outside `tax/`.
- **Managers.** The parent and the adult read the three rows and files,
  annotate, file, upload under `tax/` and remove the in-flight file.
- **Step-up.** The enrolled parent at aal1 reads 0 rows and 0 files. Their
  move of the 1099's file (outside `tax/`) and delete of the W-2's change 0
  rows, and their upload at a new path under `tax/` is refused. At aal2 they
  read, upload and remove.
- **Others.** A stranger reads nothing, and a tax row planted in Next Door
  withholds nothing of Tax House's.
- **Server stand-ins.** The service role reads the rows. The table owner with
  no session reads the files; that stands in for storage-api as SQL, and no
  download or signed URL is exercised.
- **Negative control.** N1 (0481's read back, bucket open): the child reads
  their own row and the files, and the enrolled parent at aal1 the files.
- **Mutation controls.** M1 (each helper branch removed) lets the child read
  the 1099's file or the in-flight file. M2 (step-up term removed) lets the
  enrolled parent at aal1 read the files.

184 of 184 released probes pass with 0508, and with every held migration
applied twice.

**After approved release:** as a test child, open `/dashboard/tax-vault` and
confirm the parents-only message. As a test parent with a second factor at
aal1, confirm the step-up is asked before the vault and that a tax file's
signed link is refused until it is cleared. As a test parent at aal2, confirm
the vault is unchanged.

## `0507` (proposed, held) — a kid login known by the server's mark could start a household

`supabase/reserved/0507_a_kid_login_does_not_start_a_household.sql` —
**held**: proposed as `0507`, the first number above `0506`. Support found it
and left it for the owner (#771 comment 6100987720). It was claimed, measured
and requested on #771 in comment 6101311405 and is not yet confirmed. Recut on
main through 0485 (#989), whose 0482 closed most of it.

**Severity: low after 0482 (a narrow residual of a child-safety door). Deploy
order: any.** `families_insert` checks `created_by = auth.uid()`, and
`on_family_created` files the creator as the new household's parent. A kid
login that does that can invite a stranger into a household its parents cannot
see, the harm 0495 closes at `accept_invite`. 0482 (released) now also requires
`not is_child_login_account()`, which is true for an account with a
`child_logins` row or an address on the synthetic kid domain. It does not read
the third mark the server writes, `app_metadata.bubaly_kid_login`, which
`createChildLoginAction` sets with the service role and 0495 reads. Measured on
the replay through 0485, as a kid login known only by that mark (its address
moved off the domain, no mapping): it creates a family (**OK 1**, parent) and
invites a stranger (**OK 1**). A kid login on the domain or with a mapping is
refused.

0507 replaces `is_child_login_account()` with 0482's body plus that one test,
read from `auth.users` exactly as 0495 reads it (`user_metadata` is not read).
0482's search path and grants are kept. A self-check requires all three tests
and that `families_insert` still asks the function.

**Recorded limits (not closed here):**
- the server's own provisioning: `ensureActiveFamily` provisions through the
  service role, which RLS does not bind. It refuses a child login it recognises
  by a `child_logins` row or `user_metadata.child`. That is the membership
  lane's repair (#771 6088720897, 6092045838, 6094677336, 6100987720), and an
  orphaned or removed kid's provisioning test belongs with it (#999 review
  6101404893);
- households a kid login already created are left as they are;
- a legacy kid login with no mark, no mapping and an address off the domain
  is recognised by no test.

**Proof:** `.github/workflows/kid-household-runtime.yml` requires the held
probe to fail on the released schema on exactly the mark-only kid, applies 0507
twice, requires the probe to pass, and re-runs seven released probes over
family creation and invitations. The passing run shows:
- three kid logins (domain and mark, mark only, address only) are each refused
  with `42501: new row violates row-level security policy for table
  "families"`, exact, and belong to no other household (counted);
- an adult, and an adult whose `user_metadata` says child, each start a
  household as its parent;
- the service role with the kid's id, and a session-less writer, each create
  a family;
- the wiring is checked;
- N1 (0482's body back): the mark-only kid's household and its invitation to
  the stranger land;
- M1 (`families_insert` no longer asking): the domain kid's household lands.

**After approved release:** as a test kid login whose address is off the
domain, try to create a family through the API and confirm 42501.

## `0506` (proposed, held) — every member read every member's health record

`supabase/reserved/0506_a_health_record_is_read_by_a_manager_or_its_own_member.sql`
— **held**: proposed as `0506`, the first number above `0505`. The account
holder decided it on the lead in #771 comment 6092825901 ("own record;
caregivers too"). It was requested on #771 in comment 6100826185 and is not yet
confirmed.

**Severity: medium (health records read across the household). Deploy order:
any; the screen changes ship first and change nothing for a manager.**
`symptom_logs`, `health_metrics`, `health_goals`, `sleep_logs`,
`sleep_checkins` and `nutrition_logs` each read with
`is_family_member(family_id)` (`nutrition_logs` twice, one policy granted to
public). Since 0481 (#989), `health_visits` and `immunizations` read
family-wide for every role but a guest or caregiver; 0481 left "the child/teen
half of this finding" to this owner decision (M23). So a teen and a child read
every other member's symptoms, measurements, goals, visits, vaccinations, sleep
and meals, and a caregiver and a guest all but the visits and vaccinations.
`lib/ai/context/policy.ts` already lists all eight as sensitive, and 0438's
header named `symptom_logs` as "the same per-member shape … a separate
change". Measured on a replay of every runnable migration through 0485, as each of
those roles, the Health House records about another member each reads: a teen
and a child in 8 of 8 tables, a caregiver and a guest in 6 of 8 (5 to 7 rows a
table).

0506 drops every permissive policy that reads each table and creates one:
`is_family_member(family_id) and (can_manage_family(family_id) or
is_self_member(member_id) or created_by = auth.uid())`. **The author term is a
policy exception beyond the decision as worded ("own record") and needs the
owner's confirmation** (#999 review 6101355094): whoever wrote an entry about
someone else keeps reading that whole row, later edits by others included, for
as long as they are a member. It is there because these tables' own update and
delete policies already treat the author as entitled to their row, because an
insert that returns its row (PostgREST's) needs it, and because 0481 adopted
the same term for `health_visits` and `immunizations`. The outer
`is_family_member(family_id)` stays, so a member who has left reads nothing,
not even what they wrote. A row with no member (`health_visits`,
`immunizations` and `nutrition_logs` allow it) is a manager's or its author's.
Writes are unchanged. A self-check refuses the migration unless each table ends
with exactly that one read policy.

**App change, shipping with the source, the same before and after release**
(`lib/health/record-scope.ts`, the #999 review 6101355094):
- anyone may still log a night, a check-in or a meal for any member, so a
  caregiver still logs a ward's;
- a manager, or the member themselves, sees the whole history and the
  summaries built from it;
- anyone else sees only the entries they logged for that member, labelled as
  such, with no summary built from part of a record;
- the visits and immunisation filters offer a non-manager their own member.

For a manager nothing changes. The AI insights route reads through the caller's
session, so RLS narrows it, and the health coach already grounds a non-manager
on their own record.
`tests/a-health-record-is-read-by-a-manager-or-its-own-member.test.ts` drives
the helper as a caregiver with a ward, as the member, as a manager, and across
role changes, against rows as the database returns them before release.

**Released probes made rule-aware:** `health-record-boundary-check.sql` (0414)
and `health-record-write-boundary-check.sql` (0430) asserted that a child
reads the family's health records, which this changes; under 0506 they assert
the child reads none of a sibling's and does read their own.
`member-scope-crossing-check.sql`'s attribution pin credits 0506's policy by
name and exact predicate when it is installed; the stranger's zero is still
the outer `is_family_member(family_id)`. All three pass with and without 0506.

**Not changed, recorded:** `behavior_logs` and `care_log` (notes about a
member written by others; whether that member reads them is a separate
decision) and the medication tables (with the 0465 candidate's owner).

**Proof:** `.github/workflows/health-records-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-health-record-is-read-by-a-manager-or-its-own-member-check.sql`
to fail on the released schema, with the teen and the child each reading other
members' records in 8 of 8 tables and the caregiver and the guest in 6 of 8,
and no control failing. It applies 0506 twice, requires the probe to pass, and re-runs the
four released probes over these tables. The passing run shows, in every table:
- the teen, the child, the caregiver and the guest read no record about
  another member (counted), and each reads their own; the caregiver also reads
  what they wrote about the ward;
- the parent and the adult read every record, and the teen reads the record
  in the household they manage (so the row's family decides);
- a removed caregiver reads nothing, including what they wrote, and a
  stranger reads nothing;
- the service role, with the child's user id and without one, reads every
  record;
- the child's own symptom and the caregiver's meal for the ward come back from
  an insert with returning (OK 1), and the child's night upserts onto their
  own (OK 1);
- negative control N1 (the family-wide read put back) lets the child read the
  ward's record in all eight, and mutation M1 (0506 without its outer
  `is_family_member`) lets the removed caregiver read what they wrote in all
  eight.

Source mutations, each failing its own controls: the policy without
`is_self_member` (the caregiver's own record, and the insert returning) and
without the author term (each non-manager's own record, and the upsert). 184
of 184 released probes pass with and without 0506.

**After approved release:** as a test child, open Sleep and Nutrition and
confirm only their own tab shows; as a test parent, confirm every member's
records still show.

## `0505` (proposed, held) — a seller's Remove erased other families' records

`supabase/reserved/0505_a_listing_others_hold_records_of_is_withdrawn_not_erased.sql`
— **held**: proposed as `0505`, the first number above `0504`. The account
holder decided it on the lead in #771 comment 6097101249. It was requested on
#771 in comment 6100826185 and is not yet confirmed.

**Severity: medium (other families' records and moderation evidence erased).
Deploy order: any; the app change ships first and is a no-op until then.**
`marketplace_listings_delete` lets a listing's own seller delete it, and the
marketplace module offers that hard delete as "Remove". Every table recording a
dealing with the listing cascades on `listing_id`: orders, offers, questions,
bids, negotiations and their rounds, handoffs and reports. Those rows are other
families'. A report carries the reporter's family, so the seller cannot even
see it. Measured as Seller House's parent, on a listing where Buyer House has a
confirmed order and a "scam" report: the delete is 1 row, and the order and
the report are gone.

0505 adds `marketplace_listing_keeps_others_records`, BEFORE DELETE, SECURITY
DEFINER. A signed-in caller's delete of a listing that has any of those
records is refused (42501, its own sentence). A listing with none still
deletes. Reviews already survive a delete (`ON DELETE SET NULL`). The service
role, session-less writers and a family deletion cascade are unaffected (0502's
family-gone branch). A DELETE's row lock waits for any record being inserted
alongside, which 0502's two-session probe shows for the same shape.

**App change, shipping with the source** (`lib/marketplace/remove-listing.ts`,
the #999 review 6101040142):
- Remove deletes the row first, reading back the removed row's `photo_url`,
  and deletes the photo only once the row is really gone. A listing 0505 keeps
  keeps its photo, whatever happens after.
- On 0505's refusal it always asks `marketplace_set_listing_status`
  (0317, which locks the row) to withdraw, and treats 0317's "Cannot move
  listing from withdrawn/completed to withdrawn" as already kept. So the
  decision is the server's from the row as it is now: a listing another tab
  relisted is withdrawn, and one already withdrawn is reported as kept, not
  changed.
- A removed listing whose photo cannot be deleted says so
  (`marketplaceModule.removedButPhotoLeft`, seven locales).

Until 0505 is released the refusal never comes, and Remove deletes as before,
photo last. `tests/a-listing-others-hold-records-of-is-withdrawn.test.ts`
drives these cases against a fake that answers as 0505 and 0317 do:
- the refusal, and a failed withdrawal (no photo loss in either);
- an already-withdrawn or completed listing;
- a relisted listing behind a stale screen;
- a filtered delete;
- a failed photo cleanup.

It also ties the module to both functions' exact sentences.

**Recorded, not changed:** a family that has sold something on an order cannot
be deleted by its own owner today. The family deletion sets the order's
`seller_member` to null, which the order-terms guard refuses ("seller_member is
a term of the deal…"). That is measured on the released schema, independent of
0505.

**Proof:** `.github/workflows/marketplace-records-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-listing-others-hold-records-of-is-withdrawn-not-erased-check.sql`
to fail on the released schema, with the seller's six deletes landing and their
records gone. It applies 0505 twice, requires the probe to pass, and re-runs
the six released probes that delete listings. The passing run shows:
- the seller's delete of a listing with an order and a report, an offer, a
  question, a bid, a negotiation with its round, and one with only a report
  they cannot see is each refused with the guard's sentence (42501, exact),
  and every listing and record remains (counted);
- the seller withdraws a listing with an order and a report, and both remain;
- a listing nobody dealt with still deletes (OK 1);
- **recorded limits, not a preservation guarantee** (pinned so a change is
  seen; the retention policy's owner's to decide): the service role (carrying
  a user id) and, separately, a null-uid writer each delete a listing with
  records, and a family's own deletion still takes its listing and the offer
  and report other families hold of it;
- mutation M1 (the guard without its reports clause) and negative control N1
  (the guard disabled) each let the refused delete land.

Source mutations, each failing exactly its own control: the family-gone branch
removed, the service-role exemption removed, the null-uid exemption removed. 184
of 184 released probes pass with and without 0505.

**After approved release:** as a test seller with a test order on a listing,
press Remove and confirm the listing is withdrawn and the order is still there.
On a listing nobody has dealt with, confirm Remove deletes it.

## `0504` (proposed, held) — a kid login mapping is the server's to write

`supabase/reserved/0504_a_kid_login_mapping_is_the_servers_to_write.sql` —
**held**: proposed as `0504`, the first number above `0503`. The account holder
decided it on the lead in #771 comment 6092615411. It was requested on #771 in
comment 6100826185 and is not yet confirmed.

**Severity: low (a recorded limit of 0495 closed at the root). Deploy order:
any.** `child_logins` maps a kid login's username to its synthetic auth user.
0297 left a manager write policy on it ("Managers manage child_logins", FOR
ALL), and the client roles kept every DML grant. Nothing in the application
uses either: every mapping is written through the service role
(`app/(app)/family/child-login-actions.ts`), and the one session read
(`/dashboard/family-access`) is covered by the members' read policy.

What the policy still allowed is 0495's recorded limit. Measured on the replay
as a household's parent:
- writing a mapping onto one of its own grown-ups, demoted to a non-manager
  role: 1 row;
- repointing the kid's login at the parent's own account: 1 row;
- deleting the kid's login: 1 row.

Once a mapping names a grown-up, that grown-up's invitations elsewhere are
refused as a kid login's.

0504 drops the manager write policy and revokes INSERT, UPDATE and DELETE from
`anon` and `authenticated`. SELECT and the members' read policy are unchanged,
and the service role writes as before.

**Released probes changed with it**, each now reading which rule is installed
and passing under both:
- `child-login-mapping-is-managers-only-check.sql` restates the client grants
  only under 0297. Under 0504 it asserts that the child, in the family they
  manage, and the parent are each refused outright ("permission denied for table
  child_logins", exact), and that reads stay open.
- `sensitive-role-boundary-check.sql` turns its child_logins control legs and
  the adult's leg into the same refusal under 0504; the control row is cleaned
  up by the owner.
- `access-record-write-boundary-check.sql` accepts the privilege refusal beside
  0297's zero-row filter.
- `gated-write-tables-check.sql` drops `child_logins` from the member-filtered
  list when no client role holds a write on it.

**Proof:** `.github/workflows/kid-login-mapping-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-kid-login-mapping-is-the-servers-to-write-check.sql` to
fail on the released schema with the parent's three writes landing. It applies
0504 twice, requires the probe to pass, and re-runs the four probes above. The
passing run shows:
- the parent's mapping onto the demoted grown-up, their repoint and delete of
  the kid's login, and the kid's own rename and delete are each refused with
  `42501: permission denied for table child_logins` (exact);
- no mapping reaches the grown-up, and the kid's login is unchanged (counted);
- the parent and the kid still read the family's logins;
- the service role (carrying a user id) writes, renames and removes a second
  kid's mapping (1 row each);
- no client write policy or grant remains, and the members' read is kept;
- negative control: with 0297's rule put back, the parent's mapping onto the
  grown-up lands.

Mutations: dropping only the policy (grants kept) turns the refusals into an RLS
refusal and fails every write line plus the grant line; revoking only the
grants (policy kept) fails the policy line alone. 184 of 184 released probes
pass with and without 0504.

**After approved release:** as a test parent, try to insert a `child_logins`
row through PostgREST and confirm 42501; create a kid login through the app and
confirm it still works.

## `0503` (proposed, held) — a trip item left its family through a move

`supabase/reserved/0503_a_trip_item_stays_with_its_trips_family.sql` — **held**:
proposed as `0503`, the first number above `0502`. It was requested on #771 in
comments 6097696125 and 6097700163 and is not yet confirmed. Its probe is held
with it in `docs/audit/reserved/`.

**Severity: medium (a manager-only delete bypassed). Deploy order: any.**
`trip_items` is manager-only to delete (restrictive), and
`trip_item_content_guard` lets only a family manager change an item's content,
family included. The guard authorises with `can_manage_family(NEW.family_id)`
only, though, and the update policy is `is_family_member(family_id)` on both
halves. Measured as a teen of Trip House who is a parent of their own house:
- deleting a packing item: 0 rows; rewriting its label in place: refused;
- moving it to their own house, relabelled, family only, or together with a
  trip of their own house: 1 row each. Trip House then holds none of them.

Binding `trip_id` alone (0311) does not close it: the last move takes a trip of
the new family with it.

0503 adds two things to `trip_items`:
- **`trip_item_family_change_guard`**, BEFORE UPDATE OF family_id, SECURITY
  DEFINER. A signed-in caller changes an item's family only if they manage both
  the family it leaves and the family it joins (42501, its own sentence), the
  shape `home_asset_manager_field_guard` already has.
- **0311's own `reference_shares_family('trip_id', 'trips')`**, BEFORE INSERT
  OR UPDATE OF trip_id, family_id, as 0497 and 0501 wire it. An item names only
  its own family's trip, so even a manager of both families moves an item
  together with a trip of the new family.

The service role and session-less writers are exempt. Nothing in the
application moves a trip item or names another family's trip; ticking an item
done still lands for every member. `trips` are already manager-only to update
on both halves.

**Recorded, not changed** (the 6097700163 census): the other seven guards that
ask only the new family are bounded on their tables:
- `chores` by 0502;
- `reward_redemptions` by 0500;
- `chore_assignments` by 0311;
- `economy_redemptions` and `invest_orders` by manager-only update RLS on both
  halves;
- `chore_disputes` and `chore_submissions` by owner-only rows;
- `family_playbook_suggestions` by sensitive-row visibility.

**Proof:** `.github/workflows/trip-item-family-runtime.yml` replays every
runnable migration. It requires the held probe
`docs/audit/reserved/a-trip-item-stays-with-its-trips-family-check.sql` to fail
on the released schema with the teen's three moves and the manager's
cross-family moves landing. It applies 0503 twice, requires the probe to pass,
and re-runs the released probes over `trip_items` and 0311's references. The
passing run shows:
- the teen still ticks an item done (OK 1);
- the teen's three moves are each refused with the move guard's sentence
  (42501, exact), and Trip House holds all three items unchanged (counted);
- a manager of both families moves an item together with a trip of the new
  family (OK 1);
- that manager's move keeping Trip House's trip, and their insert against the
  other family's trip, are each refused with 0311's sentence for
  `trip_items.trip_id`;
- Trip House's parent files against its own trip (OK 1);
- the service role (with a user id) and, separately, a null-uid writer each
  move an item (1 row each);
- both triggers are wired exactly;
- mutation M1 (the guard without its old-family clause) and negative controls
  N1 and N2 (each trigger disabled) each let the refused write land.

Source mutations checked locally, each turning exactly its own lines red:
- the move guard's trigger removed;
- the binding removed;
- the guard asking only the new family;
- the service-role exemption removed;
- the null-uid exemption removed.

184 of 184 released probes pass with and without 0503, and the combined held
stack (0488–0503) applies in order, twice.

**After approved release:** as a test teen who is a parent of a second test
family, try to move a test trip item there through PostgREST and confirm 42501;
then move it as a parent of both families together with a trip of the second
family and confirm it lands.

## `0502` (confirmed, held) — deleting a chore cleared the assignments 0374 protects

`supabase/reserved/0502_a_chore_with_assignments_is_a_managers_to_remove.sql` —
**held**: `0502`, the first number above `0501`, for #981. It was requested on
#771 in comment 6097049650 and confirmed as a held source and probe reservation
in #981 comment 6097190516 (no installation or production policy approval).
Its two probes are held with it in `docs/audit/reserved/`.

**Severity: medium (F20, rated High, reopened through a cascade). Deploy
order: any.** 0374 made deleting a chore assignment a manager's only, closing
"a child could delete a sibling's approved assignment (and the points with
it)". F20's ledger row notes that foreign-key cascades are unaffected, and
they are the way around it: `chores` keeps DELETE for any member and
`chore_assignments.chore_id` is `ON DELETE CASCADE`, which RLS does not gate.
Measured as an active child, with a sibling's approved 50-point assignment on a
chore:
- deleting the sibling's assignment directly: 0 rows (0374 holds);
- deleting the chore: 1 row, and the sibling's approved assignment is gone.

Points are summed from approved assignments (`lib/rewards/points.ts`, 0439),
so a child erases a sibling's earned points or clears the board this way.

0502 adds a BEFORE DELETE OR UPDATE OF family_id guard on `chores`, SECURITY
DEFINER so it sees every assignment. A signed-in caller who does not manage the
chore's own family may delete it only while it has no assignments, and may not
move it to another family at all (42501, a sentence for each). The move
matters: `chores`' update policy is membership on both sides, and on the first
cut (`e55bc1e74`) a child of this family who is a parent of another moved the
chore there (1 row), deleted it as that family's manager (1 row), and the
sibling's approved assignment went with it. The second cut (`a29d25220`)
refused that move only while an assignment was visible. The owner's review
(6097190516) pointed out that this cannot see an assignment insert still in
flight: a `family_id` change is a non-key update, so its row lock (FOR NO KEY
UPDATE) does not wait for the insert's foreign-key KEY SHARE, and 0311 reads
the chore's family without a lock. A two-session test reproduced it on the
second cut's rule, in both orders. With the insert open, the move landed. With
the move open, the insert landed beside it. Either way the chore ended up in
the other family with the sibling's approved assignment, and the child, as that
family's parent, deleted both. So the move is now refused whatever the session
sees; nothing in the application moves a chore between families. A DELETE is
different: its FOR UPDATE row lock waits for the insert, and the trigger then
sees the committed assignment, so the empty-chore rule stays for deletes. The
probe now runs that person. The application deletes chores only to
roll back one it just created after the assignment insert failed (missions'
`createChoreAction`, `lib/services/tasks`, the assistant tool), when it has no
assignments, so those still land. Managers, the service role and session-less
writers are unchanged. A family deletion still cascades, because by the time
it reaches a chore the family row is gone; without that branch the admin's own
family delete is refused, which the probe's control shows.

**Released probe changed with it:** `docs/audit/chore-price-check.sql`
inventories the triggers on `chores` exactly to attribute its refusals to
0307. It now counts only triggers that can fire on its own statements: INSERT
triggers, and UPDATE triggers with no column list or one naming a column it
updates (title, points, cash). A trigger on DELETE, or on UPDATE OF
`family_id` only, cannot refuse one. It passes with and without 0502 and still
fails when an extra INSERT trigger or UPDATE OF a price column is added.

**Recorded, not changed:** `vacations` is member-deletable and cascades into
six manager-only tables (0347's append-only `vacation_audit_logs` among them),
but nothing in the application writes any of those six (0461), so today that
cascade erases nothing.

**Proof:** `.github/workflows/chore-cascade-runtime.yml` replays every runnable
migration. It requires the held probe
`docs/audit/reserved/a-chore-with-assignments-is-a-managers-to-remove-check.sql`
to fail on the released schema with the child's deletes landing. It requires
the two-session probe
`docs/audit/reserved/a-chore-move-cannot-race-an-assignment-check.sql` to fail
there on the insert-first and move-first timings. It applies 0502 twice,
requires both probes to pass, then re-runs the released chore probes over the
added trigger. The passing runs show:
- as the child, deleting the chore holding a sibling's approved assignment and
  the one holding their own open assignment are each refused with the guard's
  sentence, and both assignments remain;
- as the same child, who is also a parent of another family, moving either
  chore there, or an empty chore, is refused with the move sentence and all
  three stay home, while a title edit still lands;
- in two sessions (the child; the parent filing an approved 50-point
  assignment for the sibling), each timing on its own chore. Every step is
  recorded with its exact outcome (`OK <rows>`, or the SQLSTATE, constraint
  and message), and each timing's whole sequence must equal the expected one,
  so an unexpected error anywhere is a failure (owner review 6097308389):
  - insert first: with the insert open (OK 1), the child's move is refused
    with 42501 and the move sentence; after the insert commits, one approved
    assignment is there with its chore at home (counted);
  - move first: the move is refused the same way at once, and the parent's
    insert then lands (OK 1) at home (counted);
  - with an insert open, the child's delete of the empty-looking chore is shown
    waiting on a lock (`pg_locks`), then refused with 42501 and the delete
    sentence, and the assignment stays;
  - the rollback shape still works: the child's delete of an empty chore
    commits (OK 1); the parent's insert waits on it, then fails with 23503 on
    `chore_assignments_chore_id_fkey`, exactly; no assignment or chore is left;
  - negative control: with the second cut's "refuse only if visible" move rule
    swapped in, both timings must reproduce the race step for step. The insert
    and every commit succeed, one approved assignment exists with its chore in
    the other family before anything is deleted, the delete there is OK 1, and
    nothing is left afterwards. The real guard is then restored and compared
    byte for byte. The workflow also breaks only that control's insert fixtures
    three ways (an unknown member, a member of the other family, a status that
    is not one); each turns the control red and nothing else;
  - cleanup: the fixtures, including the four synthetic auth users, are removed
    at the start and the end and verified gone. An error inside the
    negative-control block restores the guard and removes the fixtures through
    its autocommitting connection before re-raising. A run killed inside that
    block leaves a marker that the next run reverses first. Disposable
    databases only;
- the child still deletes a chore with no assignment (1 row);
- a parent deletes a chore with its assignment, and the admin deletes the
  family with all of it (counted);
- the service role (carrying a user id) and, separately, a null-uid
  session-less writer each delete a chore with assignments (1 row each);
- negative control: with the guard disabled, the child's delete takes the
  sibling's assignment.

Each branch of the guard was removed in turn (the family-deletion branch, the
manager branch, each exemption, the assignment check) and each turns exactly
its own control or check red; asking for a manager of the NEW family instead
of the chore's own (the first cut's shape) fails the move lines, and the
first cut itself fails them too. 184 of 184 released probes pass with and without
0502.

**After approved release:** as a test child, try to delete a test chore that
has an assignment through PostgREST and confirm 42501; as a test child who is a
parent of a second test family, try to move a test chore there and confirm
42501; then delete the first chore as a test parent and confirm the chore and
its assignment are gone.

## `0471` and `0474` — the admin digest's delivery store, and a removed admin is not sent it

`supabase/migrations/0471_an_admin_digest_reaches_each_admin_once.sql`,
`supabase/migrations/0474_a_removed_admin_is_not_sent_the_digest.sql`

**Severity: low until a route uses it. Deploy order: `0471`, then `0474`.**
`0471` creates `admin_digest_deliveries` and the four functions behind
`lib/admin/digest-delivery.ts` (freeze, claim, begin send, complete): one row
per (occurrence, recipient), frozen before anything is sent, so a second tick
or a retry does not send the digest again. `0474` extends `0471` without
rewriting it: eligibility (the code allowlist plus `super_admins`) is decided
at dispatch admission inside `admin_digest_begin_send`, and a recipient no
longer eligible becomes the terminal status `withdrawn` instead of being sent
a digest frozen before their removal. Both are proven in CI's Database job by
`docs/audit/an-admin-digest-reaches-each-admin-once-check.sql` and
`docs/audit/a-removed-admin-is-not-sent-the-digest-check.sql`.

**After applying:** nothing visible changes until the digest route is
switched to the per-recipient engine; the route keeps its current behaviour.

## `0488` (reserved, held) — a month-end bill lost its day to a short month (#932)

`supabase/reserved/0488_a_month_end_bill_keeps_its_day.sql` — **held**: reserved as `0488`, not
in `supabase/migrations/` until `0475`–`0487` have landed, so neither the replay
nor `db push` applies it. Its probe is held with it in `docs/audit/reserved/`.

**Rollout hold:** older-schema payments cannot retain an anchor through a
clamped month. The nullable checked `bills.due_day` column has no default or
historical backfill; null means the original day is unknown. Month-based
legacy dates on days28–30 require an explicit day. A stale snapshot or absent
row stamp refuses before mutation. A missing due_day column may retry only
when the resulting date itself keeps a proven original anchor; it never
silently adopts the short month's last day as a new recurring schedule.

The dialog keeps a user's explicit choice, but refuses a payment if the old
schema would lose that choice. Applying held0488 is required to persist
month-end anchors durably. The reserved probe checks the column and constraint;
synthetic browser/unit controls check the actual callbacks and stale-write
behavior. Neither is production compatibility evidence.

**After approved release:** verify the actual column/default/check and rollout
prerequisites, then test a31st-day bill through February and back to March31
using synthetic data in the designated acceptance environment.

### `20261218150000` — the family OS runs behind a family switch — applied 2026-12-18

Applied live on 2026-12-18 (ledger `20261218155115`). Its member trigger body, `family_os_keep_members_in_family()`, was re-applied in the jsonb form this file now carries on 2026-12-18 at about 18:32 UTC (ledger name `family_os_keep_members_in_family_reads_jsonb`); it checks the same columns on the same five tables. The pre-change definitions are saved in `family_os_restore_20261218`.

`20261218150000_family_os_runs_behind_a_family_switch.sql` (roadmap phase 1 of
`docs/architecture/family-os-bubaly-bot.md`). Adds seven tables for Bubaly, the
family Chief of Staff, and each member's bot: `family_os_settings` (the
per-family switch, off by default; the migration writes no row),
`family_os_member_bots` (a bot's level, pause and the member's consent to share
busy time), `family_os_workflows`, `family_os_approvals`,
`family_os_event_links` (which plan made a `calendar_events` row and who it is
for), `family_os_notifications` and `family_os_audit`. Members only read
(settings: the family; bots: managers and the member; plans, approvals and
links: managers and the members named; notices: managers and the recipient;
audit: managers); every write is the server's, through the service role, after
`lib/family-os/policy.ts` has authorized the member. Triggers refuse a row that
names a member or links a plan or event of another family. Additive only: no
existing table, policy or function changes. Timestamp-named so it cannot take a
legacy number another change is waiting for. Probe:
`docs/audit/family-os-runs-behind-a-family-switch-check.sql` (passes on the
local harness, and fails when the member-family trigger, the write revoke or
the audit read rule is removed). Nothing turns the family OS on until a
`family_os_settings` row is written with `enabled = true` for a family.

### `20261218190000` — family OS bots talk only through the Chief of Staff — applied 2026-12-18

Applied live on 2026-12-18 at about 19:42 UTC (ledger name `family_os_bots_talk_only_through_the_chief_of_staff`), on the owner's yes and after the restore point `family_os_restore_20261218`. Row security, the one read policy, the trigger and the write revoke were confirmed afterwards.

`20261218190000_family_os_bots_talk_only_through_the_chief_of_staff.sql`
(roadmap phase 2 of `docs/architecture/family-os-bubaly-bot.md`, §2a). Needs
`20261218150000` first. Adds `family_os_messages`, the family hub's message
path: each row names one member (whose bot it is) and one of four edges,
`member_to_bot`, `bot_to_member`, `bot_to_chief` or `chief_to_bot`, so a
bot-to-bot message cannot be stored. A trigger refuses a row naming another
family's member or workflow and refuses any change after a message is sent.
Members only read: their own talk with their bot is theirs alone; what passes
between their bot and the Chief of Staff is also read by the family's
managers. Every write is the server's, through the service role. Additive only.
Probe: `docs/audit/family-os-bots-talk-only-through-the-chief-of-staff-check.sql`
(passes on the local harness, and fails when the trigger, the edge check or
the write revoke is removed; a negative control widens the read rule).

### `20261218200000` — family OS Chief of Staff hands requests to specialists — applied 2026-12-18

Applied live on 2026-12-18 (ledger name `family_os_chief_of_staff_hands_requests_to_specialists`), with the restore point `family_os_restore_20261218` saved first. Both checks were confirmed afterwards.

`20261218200000_family_os_chief_of_staff_hands_requests_to_specialists.sql`
(roadmap phase 3 of `docs/architecture/family-os-bubaly-bot.md`). Needs
`20261218150000` first. Widens two checks on `family_os_workflows`: the kind
may also be `specialist_request` (a request that is not a family event, handed
to the specialist agents), and the state may also be `answered`. The existing
kinds and states stay valid, so rows already saved are untouched. Additive only.
Probe: `docs/audit/family-os-chief-of-staff-hands-requests-to-specialists-check.sql`
(passes on the local harness, and fails when the kind check is widened to an
unknown kind).

### `20261218184500` — a digital twin remembers only what its person may see — unapplied

`20261218184500_a_twin_remembers_only_what_its_person_may_see.sql` (spec
section 9, digital twin memory). **Not applied**; the owner applies it in the
normal manual release. New table `member_memories`: family, private and
guardians scopes, the spec's ten memory categories, consent state (an agent's
memory always starts as a proposal), confidence, source, expiry, corrections by
`supersedes_id`, an `agent_ids` allow-list, and `extensions.vector(384)`
embeddings with an HNSW cosine index (needs pgvector, which production already
has in the `extensions` schema). RLS through `may_read_member_memory`,
`may_change_member_memory` and `may_add_member_memory`: a parent does not read
another adult's or a teen's private memory, and a child's personal memory is
the guardians' too. A trigger keeps family, owner, source and author in place
and refuses an agent row born confirmed. `match_member_memories` is security
invoker (RLS decides what it returns) and ranks within one family and one
embedding model; `touch_member_memories` stamps recall. Additive only: nothing
existing changes. Timestamp-named, like the other family OS migrations, so it
takes no legacy number another change is waiting for (`0487` stays the card
hold's). Service: `lib/family-os/memory/`.
