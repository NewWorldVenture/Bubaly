# Bubaly security checklist

Read against production (Supabase project `ltcxlbipiihclxwioyqj`, Vercel
deployment of main `3512fb8`) and the repos on 2026-12-18. Maps the
security parts of the product spec (sections 9, 10, 12 and phase 8) to where
things stand. "Live" means the production database or site as it runs today.

Status words: **Done** (in place and checked), **Fix ready** (written and
tested here, waiting on the owner to apply), **Open** (not done), **Owner**
(a setting or decision only the owner can make).

## What changed on production today

On the owner's yes (2026-12-18, about 13:05 UTC), main's 0219 and 0456 were
applied to production and recorded in its ledger:

- **Support inbox and admin list** (`support_tickets`, 517 rows; `admin_users`,
  12 rows) were readable and writable with the public key. Now server-only.
  Checked: the public key sees 0 rows, the server still sees all; the contact
  page still loads.
- **Card hold and unchecked bid functions** (`wallet_reserve_card_auth`,
  `marketplace_place_bid_unchecked`) were callable with the public key and do
  no caller check. Now server-only. Checked: the public key gets
  "permission denied".

Restore point: `bubaly_restore_20261218.security_0219_0456_*` (policies and
grants as they were).

Later the same day, on the owner's yes to the named list (about 13:15 UTC),
`supabase/production-catchup/2026-12-18_security_catchup.sql` was applied to
production after a second restore point
(`bubaly_restore_20261218.security_catchup_*`). Checked live, inside
transactions that were rolled back: a child making themselves a parent is
refused; the public key is refused on the rate limiter and the job claim; a
signed-in member's own rate-limit key still works; the verify query shows
every gap closed; the home and log-in pages load; no new runtime errors.
It is not recorded in the migration ledger, because it is not a file in
`supabase/migrations/`; the verify query is the record.

## Findings, by severity

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Critical | Support inbox and admin list open to the public key | **Done** (applied today) |
| 2 | Critical | A child or teen can make themselves a parent; an adult can make themselves a parent, demote or remove the parent, or add a parent (`fm_update` has no column rules) | **Done** (applied today catch-up item 1) |
| 3 | High | Card hold and unchecked bid functions callable with the public key | **Done** (applied today) |
| 4 | High | Private journals readable and editable by the whole family (one open policy ignores `is_private`) | **Done** (applied today catch-up item 2) |
| 5 | High | Medical and account memory readable and editable by every member, children included | **Done** (applied today catch-up item 3) |
| 6 | Medium | Public key can call the rate limiter with any key (can lock someone out of sign-in) | **Done** (applied today catch-up item 4) |
| 7 | Medium | Public key can call the marketing job claim, which does no caller check | **Done** (applied today catch-up item 5) |
| 8 | Medium | Inbound email trusts a sender-written authentication header and fails open (`lib/contact-center/inbound-mail.ts:141-153, 190-216, 293-305`) | Fixed in #1316: only Resend's own DMARC verdict counts; an unverified sender gets no auto-reply and no contact match |
| 9 | Medium | A text from a member's phone number is treated as that member, with no PIN or approval (`lib/contact-center/server.ts:388-418, 496-514`) | Fixed in #1314: the text is filed with a generic reply and acted on only after a parent or adult presses Handle it |
| 10 | Medium | Urgent alerts from strangers are shown to every member, children and guests included (`lib/contact-center/urgent-delivery.ts:157`) | Owner (product decision) |
| 11 | Medium | No CAPTCHA on phone sign-up and sign-in (`components/auth/phone-auth.tsx:143`) | Skipped by owner decision, 2026-12-18 |
| 12 | Medium | Leaked-password protection is off in Supabase Auth | Skipped by owner decision, 2026-12-18 |
| 13 | Low | Links built from `x-forwarded-host` (`app/(app)/money/actions.ts:35-40`, `app/(app)/wallet/gift/page.tsx:70`) | Fixed in #1312: links use `appBaseUrl()` |
| 14 | Low | Inbound-mail secret accepted in the query string; rate limiter is per instance; client IP trusts `X-Forwarded-For` | Query-string secret refused in #1316; client IP from `x-real-ip`, then `x-vercel-forwarded-for`, then the right-most `X-Forwarded-For` entry in #1312. Per-instance limiter still open |
| 15 | Low | 8 functions with a mutable search path; `pg_trgm` and `moddatetime` in `public` (Supabase advisor) | Search path **Done** live 2026-12-19 (set to `public, pg_temp`; prior settings, all empty, saved in `bubaly_restore_20261218.search_path_lock_prior`). Extensions in `public` left as is: moving them can break callers |
| 16 | High | On 171 older tables production lets any member, children and guests included, change or delete what main limits to parents, owners or the server: bills, budgets, bank accounts, the password vault, child logins, insurance, emergency contacts, every Guardian call-screening table (allowlist, rules, transcripts, audit log), investing, gifts, location history, social and calendar sync, AI plans. 20 of them are also readable by everyone in the family (password vault, medical profiles, tax documents, licences, location). Same family only: no table leaks across families | **Done** (applied live 2026-12-18 on the owner's yes, see Policy parity) |
| 17 | High | A member's chat bot acts for anyone who writes in the family chat, and anyone who wrote the message can undo its work (review of #1297) | **Done** live 2026-12-19 for undo (`undo_family_chat_bot_action`: only the member or a parent or adult; the writer can only withdraw a request still waiting for a parent). App side in #1318: a sibling's request waits for a parent |
| 18 | High | The member a sensitive memory is about (a child, say) can clear `is_sensitive`, which shows it to every member (review of #1228) | **Done** live 2026-12-19 (`member_memory_keeps_its_place`: only a parent or adult can clear it; rolled-back check: a child gets 42501). Code and probe in #1323 |
| 19 | High | Mail to `smith+dan@bubaly.com` reaches dan's family whatever the `smith` part says (review of #1262, `parseRecipientLocal`) | Fix in another thread's #1232 |
| 20 | Low | Event comments readable by every member (review of #1272) | Open |

Not a gap (checked): a member moving their own row to another family is
already refused on production by the existing row rule; the catch-up adds an
explicit refusal anyway. 77 tables with row security on and no policy are
deny-all, which is safe.

## The catch-up (applied to production 2026-12-18)

`supabase/production-catchup/2026-12-18_security_catchup.sql` closes items
2, 4, 5, 6 and 7 on production's actual schema. It ports main's own fixes
(0482 A1, 0416, 0272, 0264, 0385, 0179, 0292) without depending on any
migration production lacks. It runs in one transaction, is re-runnable, and
checks itself before committing.

Proof, on a local database built from production's ledger
(`docs/security/build-production-shape-db.sh`):

```
before catch-up: 21 of 43 checks show an open gap
after catch-up: 43/43 pass            (applied twice)
after rollback: 21 of 43 checks show an open gap again
rollback restores the exact pre-catch-up behaviour
```

The 43 checks include 13 controls that must keep working (a parent changing a
child's role, an adult removing a child, a child editing their own name and
journal, a parent reading medical facts, server calls).

Behaviour changes a person would notice after it is applied:

- A parent no longer sees a child's private journal. On production today one
  family has 496 private entries for members with no login of their own;
  after the catch-up only the server can read those.
- A child or teen no longer sees medical or account facts.
- Only a parent can make, unmake or remove a parent; an adult still manages
  everyone else.

Check production at any time with the read-only
`docs/security/production-catchup-verify.sql`. Undo with
`supabase/production-catchup/2026-12-18_security_catchup_ROLLBACK.sql`.

## Policy parity (applied to production 2026-12-18, about 20:00 UTC)

`docs/AGENT_TASKS.md` on main records this fix ("The security access fix (171 tables)") as
applied live on 2026-12-18. Like the catch-up it is not a file in `supabase/migrations/`,
so it is not in the migration ledger; `docs/security/policy-parity-probe.sql` (read-only)
shows whether production has it.

Production's migration ledger stops well before main, so it never got main's role rules on
171 older tables. Found by replaying every migration on main into a local database and
comparing each table's policies with production's (`docs/security/generate-policy-parity.py`).

- What it does: on those 171 tables only, replaces production's policies with main's, which
  is what the live app (main's code) already expects. It adds five helper functions main's
  policies call. Two policies are adapted to columns production lacks (marketplace orders
  have no buyer family; health metrics have no creator).
- How to apply: `supabase/production-catchup/policy-parity-parts/part-0.sql` (restore point
  and helpers) then parts 1 to 5. Each part is one transaction that checks its own result,
  and any part can be re-run.
- How to undo: `supabase/production-catchup/2026-12-18_policy_parity_ROLLBACK.sql` puts back
  the policies saved by part 0 in `bubaly_restore_20261218.policy_parity_policies`.
- Proof: `docs/security/run-policy-parity-probe.sh` (also in CI). Before: 10 of 21 checks
  show an open gap on the local copy. After: 21 of 21 pass, including controls that parents
  can still add bills and contacts, children still see bills and log their own location.
  Re-running parts changes nothing, and the rollback restores the starting policies exactly.
- Nobody has two-factor sign-in turned on today, so main's step-up checks on money tables
  change nothing for anyone yet.

- Applied on the owner's "Apply the fix": part 0 at about 18:45 UTC (restore point of 494 policies, five helpers), parts 1 to 5 at about 20:00 UTC. Each part checked its result against the tested copy (count and a fingerprint of the policy text) before committing. After: 705 policies on the 171 tables, row security on. Rolled-back live checks: a child can no longer add a bill or a Guardian contact and sees no password-vault rows, and can still read bills; a parent can still add a bill and a Guardian contact; the public key sees no bills. The login page loads.

## Still valid on main as of 2026-12-19

Main's migrations added after this work (`20261218150000` to `20261218230300`) do not
change the policies of the 171 parity tables or any object the catch-up touches
(`family_members` guard, `journal_entries`, `family_facts`, `rate_limit_hit`,
`claim_marketing_generation_jobs`, `is_self_member`). The only overlap is two new columns on
`guardian_member_profiles` (`20261218160000`), which its policies don't read. Re-checked
locally after merging main: catch-up 43/43 and parity 21/21 pass, both re-runnable, both
rollbacks exact.

## Spec mapping

| Spec | Requirement | Status |
|---|---|---|
| §12 | Every tenant record carries a family id; row security on | Done for the tables checked. Cross-family reads and writes refused in every probe. |
| §10 | Multi-tenancy isolation | Done (probe: other family reads 0 members, journals, facts) |
| §10 | Role-based access, guardian roles, child restrictions | Done (item 2). App-side checks in `app/(app)/family/member-actions.ts` already match. |
| §9 | Memory scoped by family, member and permission; children's private data protected | Done (items 4, 5) |
| §9 | Chief of Staff has no blanket access to private memory | Done in code: `lib/ai/context/policy.ts` keeps journals, health, location, messages and credentials out of AI context. No Chief of Staff agent exists yet; it must use the signed-in member's client, never the service role, to inherit these rules. |
| §10 | Webhook validation | Done (Stripe, Svix/Resend, Twilio, Alexa signatures checked) |
| §3, §10 | Inbound email validated and processed safely | Fixed in #1316 (item 8); recipient parsing in #1232 (item 19) |
| §10 | Prompt-injection defences | Done for chat (`lib/ai/safety/untrusted.ts` fences untrusted text). SMS identity fixed in #1314 (item 9). |
| §10 | Rate limiting | Partly: limiter exists; item 6 done; per-instance (item 14) |
| §10 | Secrets handling | Done for what was checked: service key only on the server, webhook secrets in env |
| §10 | MFA, CAPTCHA, leaked-password protection | CAPTCHA and leaked-password protection skipped by owner decision, 2026-12-18 (items 11, 12); MFA not checked in this pass |
| §10 | Audit logging | Done for admin actions (`adminAuditLog`), role changes (trust ledger) |
| §10 | Approval for high-risk actions; bots identify as AI | Not checked in this pass |
| §10 | Deletion, export, consent | Not checked in this pass. Bubaly_Bot has no erasure route yet. |
| Phase 8 | Security testing, data-isolation tests | Done for production's shape (this folder, CI job `production-catchup-probe.yml`). Main's own probes live in `docs/audit/`. |

## Bubaly_Bot (read-only review)

No critical or high findings. Medium: under family opt-in any `family_id` is
admitted and one signing key authorizes every dispatch
(`apps/api/src/bubaly/dispatch-api.ts:29-32`); the lifecycle login holds the
row-security bypass key; no retire or erasure route, and task prompts store
personal details.

## Other open pull requests (read-only review)

- Bubaly #1048, medium: its 0487 `create_card_legacy_reminder` is granted to
  signed-in users and lets any member forge reminders, including for another
  family's source.
- Bubaly #1219, low: teen and child roles fail once runtime routing is on
  (`lib/bubaly-runtime/dispatch-client.ts:127`); one parent's switch covers
  other adults' data.
- Bubaly #1204 and #1196: each workflow is named "CI" and shadows the main
  check.
- #1165, #1190, #1164, #1162, #1220, #1170: no security issue found.
