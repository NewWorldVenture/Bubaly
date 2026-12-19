# Boundary probes

Each `*-check.sql` in this directory asserts a database-level invariant with
`RAISE EXCEPTION`, so under `psql -v ON_ERROR_STOP=1` a broken boundary is a
non-zero exit rather than a paragraph nobody reads.

**These run on every pull request** (`.github/workflows/ci.yml`, the `database`
job): every migration is replayed into a real Postgres 16, then every probe runs
against it. Before that they existed but nothing executed them —
`tests/rls-isolation-sweep.test.ts` reads a probe file and checks it still
contains its assertions, which guards the guard rather than running it.

## Running them by hand

```bash
bash docs/audit/verify-pg.sh up        # throwaway PG16 + shims + all migrations + seed
bash docs/audit/verify-pg.sh probes    # every *-check.sql
bash docs/audit/verify-pg.sh psql      # poke at it
bash docs/audit/verify-pg.sh down
```

`verify-pg.sh` starts a local server and then calls `pg-bootstrap.sh`, which is
the same script CI runs against its service container. One definition on purpose:
a second copy in the workflow would drift, and the drift is invisible — CI would
be proving something nobody can reproduce.

`0237` does `create extension vector`, so a plain Postgres cannot apply the
migrations. Locally: `sudo apt-get install postgresql-16-pgvector`. In CI:
`pgvector/pgvector:pg16`.

## Adding a probe

Name it `<something>-check.sql` and drop it here. `run-probes.sh` globs, so it is
enforced on the next PR with no workflow edit — a hand-kept list is a list
someone forgets to add to.

Two failure modes worth designing against, both of which have already bitten a
probe in this directory:

- **Passing on an empty table.** "User B read 0 rows" proves nothing if nobody
  has rows. `rls-isolation-check.sql` now counts as the owner first and fails if
  a table it names is empty.
- **Only checking one direction.** Every leak probe is satisfied by a *missing*
  policy, because default-deny is what they assert. `0118` exists because
  production had RLS on with its family policies missing and pages silently
  returned zero rows — a leak probe stays green through exactly that.
  `family-self-read-check.sql` covers the other direction.

## What is here

| probe | asserts |
|---|---|
| `rls-isolation-check.sql` | Family B can neither read nor write family A's rows; every family-scoped table has RLS on; definer RPCs reject cross-family and cross-user callers. |
| `family-self-read-check.sql` | Every family-scoped table the anchor family has rows in is readable **by that family** — the other half of the 0118 failure. |
| `money-write-boundary-check.sql` | Ledger writes stay behind the manager boundary. |
| `wallet-write-rls-check.sql` | A child cannot mint money; `wallet_audit_logs` is append-only. |
| `wallet-overspend-check.sql` | Holds are counted and spending cannot exceed the balance. |
| `document-vault-boundary-check.sql` | Vault documents stay inside their boundary. |
| `family-facts-provenance-check.sql` | A memory records where it came from. |
| `ai-surface-role-privacy-check.sql` | A child cannot read or create AI plans, memory or routines; the asking parent still can. |
| `dead-letter-reconcile-check.sql` | A dead-lettered run leaves no step, request or legacy status claiming success. |
| `approval-dedupe-check.sql` | A resent request cannot file a second *pending* approval card; a re-ask after a decision still can. |
| `wallet-side-table-write-check.sql` | The five wallet side-tables whose server actions gate on `isManager` (`babysitter_profiles`, `babysitter_payments`, `gift_links`, `gift_payments`, `compliance_disclosures`) refuse a child's writes and still accept a manager's — 0322. |
| `safety-record-write-check.sql` | Emergency contacts, emergency plans and Guardian suggestions are manager-written, and a child cannot retarget a pending suggestion so that a parent's approval applies the child's value — 0323. |
| `pay-id-and-goal-write-check.sql` | A child cannot repoint, deactivate or release a `pay_handles` row — the one `/pay/<handle>` resolves with the service role to decide whose gift link an outsider lands on — nor author a `wallet_goals` row; the full deputy chain is reproduced, because `wallet_fund_goal` debits the wallet the GOAL names. The service-role resolution and the manager's own funding call are asserted as positive controls — 0324. |
| `dashboard-and-twin-write-check.sql` | `family_digital_twin_profiles` and `family_dashboard_settings` are manager-written (the second holds the very flags `canCustomizeDashboard()` reads), while `dashboard_layouts` is NOT blanket-restricted: a member keeps their own `scope='user'` row and cannot reach the family default or another member's — 0325. |
| `chore-dispute-resolution-check.sql` | A member still raises, withdraws and deletes their own chore dispute; only a manager may resolve one, un-resolve it, or stamp `resolution`/`resolved_by`/`resolved_at` — 0326. |
| `autopilot-suggestion-write-check.sql` | A member still appends to and resolves the Autopilot queue as themselves (the scan and the resolve action are plan-gated, never role-gated); no client role erases a row, nobody records a resolution in someone else's name, and the service role keeps its retention reach — 0327. |
| `wallet-audit-actor-check.sql` | A wallet audit row names the member who actually appended it: a child cannot sign one as the parent or leave it actor-less, a parent cannot sign for the child, and 0224's append-only property still holds — 0328. |
| `a-calendar-event-names-who-made-it-check.sql` | A calendar event names the person who made it, or nobody: a child cannot be born-forged into a parent's name, nor rewrite or erase an author afterwards (by UPDATE or by `ON CONFLICT DO UPDATE`), while unattributed imports, a child's own events, a child's edit of a parent's event, and a **manager naming another member** all still work — that last one asserted POSITIVELY, because it is the approval-replay path and the rejected draft's probe asserted its opposite. Also asserts the column's `ON DELETE SET NULL` still fires, which an unconditional preserve silently reverts — 0339. |
| `an-erasure-actually-erases-check.sql` | 0338's attribution freeze still refuses an application rewrite of `logged_by`/`created_by`, while the columns' own `ON DELETE SET NULL` now fires — so erasing an account clears the name instead of leaving it attached to rows a renderer still draws. Also asserts no trigger issues a nested UPDATE against the four ledgers, which is what would make `pg_trigger_depth() = 1` stop covering every application write. Negative control restores the unconditional preserve and requires the erasure to break — 0340. |
| `a-child-cannot-spend-the-same-dollar-twice-check.sql` | **Two parts.** PART 1 RACES it: two real connections fire two $8 spends at one $10 wallet, held at a `pg_advisory_lock` starting gate and released together — the parent polls `pg_locks` until both are provably parked, so "simultaneous" is evidence rather than hope and non-overlap is a bug in the probe, FAILED rather than skipped. Exactly one may be approved, $8.00 debited not $16.00, the balance never negative, the loser told `insufficient_funds` with the cents that are left. PART 2 asserts what a race cannot reach, on one connection in one rolled-back transaction: a live card hold counts against an in-app spend (`bucketBalanceCents` totals `completed` only), the exact remainder still posts, a held request stays inert, `forbidden` holds for a stranger a child and another family, the key is idempotent only when complete, the audit row is inside the transaction. **Both halves carry a negative control that must fire**: part 1 replaces `wallet_debit_spend_bucket`'s body with the pre-0342 read-then-insert, runs the SAME race through the SAME gate and REQUIRES two approvals and -$6.00, then restores the real body and verifies the restore byte for byte against the definition it saved; part 2 replays the same shape inline on its own bucket. Mutation-tested: a de-locked RPC that still carries the words `for update` **in a comment** passes 0342's own source-shape guard and is caught only here — 0342. |
| `rls-sweep-check.sql` | The 2026-10-10 RLS sweep (0481), both directions for every high and medium finding: the forbidden action is refused for the offending role (guest, caregiver or child) and the parent/owner action still lands, across ~27 household tables (medication doses, tax documents, chore disputes and submissions, behaviour logs, expense splits and shares, announcements, family dates, polls, health visits, immunizations, meal votes, pets, member locations, wishlists, trip memories, care log, dining out, dashboard layout events, food scores, onboarding, places, homework). kid_progress, calendar_feeds and reward_redemptions are not asserted: 0481 defers them to the held 0496, 0498 and 0500, each proven by its own held probe and negative-control workflow. Each attempt runs in its own rolled-back subtransaction — 0481. |
| `a-parent-is-made-unmade-and-invited-only-by-a-parent-check.sql` | 33 probes as the roles PostgREST would use: an adult cannot make themselves or anyone a parent, demote, deactivate or delete a parent, or move a member between families; a family that has a parent keeps one (service role included, 23514); a parent invite needs a parent and nobody invites above their rank; a client's invite terms (status, inviter, token, expiry) are forced by the server and only pending→revoked is allowed; a removed child-login founds no household; a removed member's sync rows are disabled and tokens cleared. The 18 allowed writes land with the state named. accept_invite is not probed: a returning member's role is the held 0495's to fix — 0482. |
| `a-live-hold-counts-and-an-order-names-both-families-check.sql` | 49 cases across five families: a live card hold counts against a spend approval and a transfer; a cross-family auction winner or Buy-It-Now buyer reads, proposes and completes their own order and pickup while a non-party sibling cannot; a child places invest orders on their own wallet only; a leading bidder raising their max is not raised against themselves and the reserve counts the leader's max; Buy-It-Now closes at the first bid; bidding, buying, offering, countering, circle create/join and sharing are manager-only; circle owners remove, block, unblock and rotate; the circle feed view hides the seller family's private columns; a pending gift's text is the parents' to read first — 0483. |
| `a-trip-links-a-document-once-check.sql` | 0484's preflight, `vacation_documents_duplicates_refuse()`, refuses to build the unique `vacation_documents (vacation_id, document_id)` index while any pair is linked more than once (23505, naming the count and a sample of the pairs) and deletes nothing: with the index dropped inside the transaction and one document linked twice to one trip, the refusal fires and BOTH rows are still there; the index cannot be built over them; with one removed by hand the preflight passes and it builds. On the released schema the index exists with exactly those two columns, the first link lands, a second identical link is refused by 23505, and two rows with no `document_id` coexist. Rolled back — 0484. |
| `an-autopilot-card-is-read-by-its-audience-check.sql` | 178 checks, each as the reader's own session reading `title, detail, payload`: nine readers by eleven cards, then whole-family totals. A guest reads no subscription charge, unused-subscription flag or renewal copy, and no insurance card but one naming them; a teen, a caregiver and a child read no insurance card that does not name them; a parent and an adult read every card; the member a policy names reads its card; every member, the guest included, reads an ordinary card; another family's parent, an inactive member and `anon` read nothing. Resolving (`update … returning`) lands for a reader and matches no row otherwise; an insert that reads its row back lands for a card its writer may read and is refused 42501 otherwise, which is why a member's own scan skips such a draft. **The update guard and the pin (RV486-2):** each write followed in the same session by a read of the card it must not reach — a column-free UPDATE (no WHERE, `where true`, `returning 1`, a SET from `auth.uid()`, PostgREST's unfiltered PATCH) by the unnamed teen, the guest or the caregiver neither touches nor exposes a card they may not read; no reader relabels a card out of its audience (the named child moving hers to her brother or to nobody, the teen turning the subscription charge into an 'other' card for the guest, a kind rewrite by anyone, a manager included); **no client moves a card into another family it also belongs to (RV486-2-FAMILY)** — Ava (a child here and in her co-parent's household) by id, Sam (a teen in both) by PostgREST's filtered PATCH and with no WHERE, the guest into the household she runs, and a manager who is an adult in the co-parent's: each refused by the pin, the card still read by this family's own reader and not by the other family's; a manager's reassignment (the scan's refresh) lands and moves the reader; readers' resolves and the named member's archive land; 0327's author pin and delete guard still hold. **The backfill:** a legacy insurance card naming nobody is unread by the child its policy names, then 0486 is re-applied with `\ir` in the transaction: the child reads it, the teen and guest still do not, a card whose policy names nobody, one sourced from another family's policy and one already naming someone are untouched, and a second re-apply rewrites no row (ctid). Negative controls, each drop adding to the last: the pin alone, with both policies in place (the family moves land, the other family's reader reads the card and this family's adult no longer does, and the reader's widening lands and the guest reads it), then the update guard (the teen's and the named child's column-free relabels land and are read), then the read policy (the leak is back). Replayed with 0486 as bd57dd0c3 had it, it fails on exactly the 15 RV486-2 lines that the read rule alone cannot hold, the 8 family-move lines and the 2 backfill lines (25 of 178); with 0486 as 0bb434c22 had it (the pin on `kind` and `source_kind` only), on exactly the 8 family-move lines. Rolled back — 0486. |
| `bubaly-runtime-erasure-check.sql` | Runtime operations cascade with their account/family; account admission cascades only with its account. Another member/family survives; late acknowledgment, effect insertion and retry cannot resurrect an erased parent. |
| `a-child-cannot-unmark-a-sensitive-memory-check.sql` | The member a sensitive family memory is about (a child) cannot set `is_sensitive` false (42501) and a guest still cannot read it; the child can still rewrite its content and mark a memory sensitive, a parent can unmark one (and the guest then reads it), and the service role is not asked — 20261219001000. |
