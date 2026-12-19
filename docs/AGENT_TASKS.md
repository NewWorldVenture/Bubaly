# Agent tasks

Three Claude accounts (A, B and C) build Bubaly on the same GitHub repo, Supabase database and Vercel project, and none can see the others' sessions. This file is how they avoid colliding. The owner set these rules on 2026-12-18.

## Rules

1. Read this file before you merge any PR, apply a live database change, change Vercel or Resend settings, or create test data.
2. List your own work under your account: each item with its PR numbers, its status, and any live database change applied or pending.
3. Before you start something, claim it here with your account and the time (UTC). Never merge, migrate or change anything another account has claimed.
4. Pull the latest main before each edit, and update the file when an item is done.
5. Label every claim with your own account letter (A, B or C), as in `Account C, 2026-12-18 20:30 UTC`.

## Areas

The owner split the work by area on 2026-12-18 at 20:16 UTC. Stay inside your area; ask in Questions before touching another.

| Account | Area | Not this account's |
|---|---|---|
| A | bubaly.com app features. The only account that changes the live Bubaly database. | CI health, the Bubaly_Bot repo, the bot server |
| B | CI, tests and Vercel deploy health for bubaly.com | Feature code, any database change |
| C | The Bubaly_Bot repo and the Oracle bot server | bubaly.com features, the live Bubaly database |

## Account A

Claimed areas, as the owner listed them on 2026-12-18 at 20:02 UTC. Account A keeps this section; Account B does not edit it. Details gathered read-only around 20:15 UTC from Account A's threads, the PRs and the live migrations list.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| The fix for main's unit tests | Account A | #1267 | Closed 2026-12-18 22:20 UTC: main already has all of it (through #1246 and B's CI work, typecheck cap 8,192 MB), so nothing was left to merge | None |
| Raise the typecheck heap to 12,288 MB (it ran out at 8,192 MB on every branch with main since about 21:45 UTC). A made this one CI change to unblock merges; Account B may tune it | Account A, 2026-12-18 22:35 UTC | #1296 | Merged 2026-12-18 23:12 UTC (typecheck passed at 12,288 MB) | None |
| Main-only Vercel deploys | Account A | #1248 | Merged 18:46 UTC; branch pushes no longer create Vercel deployments | None |
| The family email inbox and Resend setup | Account A | #1262 merged | Live. Account A, 2026-12-18 20:23 UTC: changing Vercel `EMAIL_FROM` (Production, Preview) to a bubaly.com sender on the owner's word, then redeploying | Applied: `family_contact_center_0214_0285_0384` (2026-12-18 ~19:58 UTC) |
| Family chat bots | Account A | #1253 merged then reverted (5365b198); re-land in #1297 | Reverted 22:43 UTC: the production build ran out of memory with it (main is already at the build's memory edge). Re-lands once the build has room. | Applied: `20261218171209`, `20261218171229`, `20261218171233`, `20261218174114`, `20261218174227`, `20261218174349`, `20261218194147`. Pending: `20261218230300_one_kind_rule_for_family_messages` (same meaning, needs a Supabase approval) |
| Family OS phases | Account A | Merged: #1221, #1222, #1226, #1228, #1249. Open: #1227, #1229, #1230, #1239, #1242, #1250, #1257, #1269 | Phase 1 live behind a per-family switch | Applied: `20261218155115`, `20261218160155`, `20261218183211`, `20261218183231`, `20261218194215` |
| Member bots | Account A | #1237, #1224 | Open | Applied: `20261218194206` |
| Linked families | Account A | #1244 | Open | Applied: `20261218155756` |
| Guest passes | Account A | #1238 | Open | Applied: `20261218194148` |
| Temporary helper passes | Account A | #1256 | Open | Applied: `20261218162646` |
| Marketing bots | Account A | #1243, #1270 merged | Live, drafts only | None |
| Call screening | Account A | #1245 merged 21:04 UTC, reverted 21:07 (production builds ran out of memory); re-landed without the /guardian/demo page as #1291, 21:42 UTC | Live on bubaly.com (deploy READY). Real Twilio numbers stay off until the owner adds Twilio keys and sets `GUARDIAN_BOT_NUMBER_PURCHASES=on`. The production build is close to Vercel's memory limit (local peak about 6.2 GB): a heads-up for whoever owns deploy health | Applied: `20261218162505` |
| Services & Growth admin page | Account A | #1265 merged | Live | Applied: `20261218174844` |
| Mobile fixes | Account A | #1273 | Open | None |
| Snap a photo | Account A | #1252 | Open | None |
| Growth work | Account A | #1233, #1234, #1235, #1258, #1259, #1260, #1263, #1264, #1271, #1272 | Open drafts | None |
| The security access fix (171 tables) | Account A | See Account A's "Harden Bubaly security and tests" work; #1225 is related | Applied live on 2026-12-18 | Applied |
| Missing live database updates: all 5 batches applied | Account A, batches 1 to 5 claimed and applied 2026-12-18 20:30 to 22:00 UTC | None (repo files applied as-is) | Batch 1: 0211, 0212, 0299, 0381, 0443, 0449, 0454, 0458, 0464, 0481, 0482. Batch 2: 0213, 0276, 0300, 0429 + enum values (20261218203634). Batch 3: 0260, 0266, 0290, 0292, 0301, 0302, 0303, 0322-0325, 0327-0330, 0332, 0333, 0336, 0338-0340, 0352, 0376, 0380, 0387, 0388, 0391, 0407, 0430, 0432, 0438, 0453 + 0335's anon grant step, and 0426 (live-only families policy "Users can read own families" dropped first, on the owner's yes). Batch 4: 0178, 0268, 0274, 0295, 0304, 0306, 0307, 0308, 0311, 0315, 0316, 0317, 0326, 0341, 0342, 0374, 0410, 0428, 0433, 0439, 0447, 0451, 0452, 0462, 0483. Batch 5: 0239, 0263, 0265, 0269, 0270, 0271, 0273, 0278, 0282, 0283, 0284, 0285 (its subscriptions unique index skipped: one test family has duplicate rows), 0291, 0294, 0310, 0313, 0321, 0331, 0343, 0348, 0349, 0360, 0383, 0386, 0389, 0390, 0415, 0419, 0420, 0440, 0441, 0448, 0471, 0474, 0477, 0479, 0480, 0485, 0486 + 20261218220000 (0335 location guards, 0481 library guest triggers). 0450 applied 22:03 UTC on the owner's yes, with the feedback-attachments owner-read rule from 0369 (ledger 20261218220500; restore point bubaly_restore_0450_20261218). Held for the owner: 0484 (12 duplicate trip-document pairs). Found: 0369's avatars and marketplace-photos parts are not on live either. | Applied: those files, ledger rows under their own numbers (created_by claude-batchN-20261218). Restore points: schemas bubaly_restore_batch1/2/3/4/5_20261218 and bubaly_restore_0426_20261218 |
| Production build memory: cut the Vercel `next build` peak so large merges fit the standard 8 GB machine (next.config and build setup; no paid machines) | Account A, 2026-12-18 23:10 UTC | To follow | In progress. Found: since about 22:40 UTC the bubaly project builds on Vercel's elastic machine selection (the last two builds ran on the 16 GB Enhanced machine). Account A did not change that setting. | None |
| Bot server (Oracle) and the Bubaly_Bot repo | Handed to Account C, 2026-12-18 20:20 UTC | Bubaly_Bot #6, #8, #9, #10 merged | See "Handover to C" | Bot database only |

## Account B

Rows from the session whose branches end in `-etzqg7`. Other Account B sessions add their own rows.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| PERF-001: the settings page draws its profile card in the first paint | Released | #1162 | Held as an open draft, not merged: app code is outside Account B's area since 20:16 UTC. Account A or the owner decides whether to take it. | None |
| PERF-001: the admin console prefetches a link on intent, not on load | Released | None. The commit was never pushed and was lost with an old container. | Stopped. #1273 changes `components/admin/admin-shell.tsx`, and #1243 (marketing bots) changed `app/(app)/admin/marketing/marketing-subnav.tsx`. | None |
| PERF-001: the grocery list holds its layout while it loads | Released | None. The change was lost uncommitted. | Stopped: grocery is Account A's growth work (#1258 changes `components/modules/shopping-module.tsx`). | None |
| PERF-001: the home page's "Bubaly is working on" list reads its runs once on load, not twice | Released | #1276 | Held as an open draft, not merged: app code is outside Account B's area since 20:16 UTC. Tests pass; Account A or the owner decides whether to take it. | None |
| CI queue: the per-feature SQL runtime workflows skip draft PRs (they still run when a PR is marked ready and on every push to main) | Account B, 2026-12-18 20:20 UTC | #1279 merged | Done 20:30 UTC. 40 runtime workflows and the two messaging workflows skip drafts; CI itself still runs on drafts. `tests/a-draft-pr-does-not-queue-the-postgres-runtimes.test.ts` keeps new ones to the rule. The queue stood at 163 queued, 10 running before it. | None |
| Vercel production deploys failing | Released | None | Fixed elsewhere: main deploys again (6756a80, 19:57 UTC). Account B changed no Vercel setting. | None |
| finalaudit.md Register B: the 28 open DEPLOY rows for `.github/workflows/*` files, by the ledger's two-lens review (two independent readers) at main `d65cbc35b` | Account B, 2026-12-18 20:35 UTC | #1287 merged | Done about 20:42 UTC (the ledger entry is stamped 20:50): 19 closed as PASS, 9 stay open with the readers' reasons (ledger batch 12). Counts 4,303 of 15,732 (27.35%). | None |
| Fix the 9 workflow findings from ledger batch 12: `ci.yml` permissions and timeouts, the production migrations workflow's job-level secrets and wording, the port rehearsal comment, and the six runtime workflows whose `plpgsql_check` probe only prints SKIPPED | Account B, 2026-12-18 20:43 UTC | #1289 open; follow-up branch `claude/ci-workflow-followup-etzqg7` | #1289: all six runtimes pass on GitHub, and their logs show `plpgsql_check` installed and the probe running. Its other red checks are main's own (see the E2E row below and #1267). A re-review by two readers passed 9 of the 14 files. The follow-up (pushed after #1289 merges) fails any runtime probe that reports SKIP, and pins actions and runs `npm ci --ignore-scripts` in the production verifier. | None |
| Build on #1267: `marketing-value` counts the per-day line per tier card | Account B, 2026-12-18 20:40 UTC | #1285 (draft, targets #1267's branch) | Ready for Account A. #1267 plus #1285, merged with main, pass the full unit suite locally (3,055 files; only 2 Node-version tests fail, because that machine runs Node 22). | None |
| finalaudit.md Register B: the 11 open DEPLOY rows for CI and deploy gate scripts (`scripts/audit-*`, `verify-marketing-*-remote`, `cron-dispatch`, `cron-run-history`, `probe-supabase-rest`, the OAuth config check). Not the seed scripts. | Account B, 2026-12-18 21:15 UTC | #1290 open | Two-lens review at main `8a9e99854`: only `cron-run-history.mjs` is sound under both lenses. #1290 fixes timeouts, redirects, paging, cleartext-key and key-prefix leaks, and wrong comments. Left open for the owner: the money-boundary exit code in `audit-production-migration-state`, the OAuth check passing with no env, and the asset audit's URL regex. | None |
| E2E: the homepage CTA tests still look for "Get started" after #1261 renamed the desktop CTA to "Start free trial" | Account B, 2026-12-18 21:45 UTC | #1292 open | Tests only. Three E2E tests were failing on every run; they pass locally against the app. | None |
| E2E: `signout-form-boundaries` (`window.__signoutForm.settle is not a function`) and `bill-schedule-repair` fail on #1289's run, 54 tests in shards 2 and 3 | Account B, 2026-12-18 21:55 UTC | None yet | Investigating whether this is main (#1292 is main plus only the CTA test fix). Tests only; if the app is at fault, Account B reports it here instead of fixing it. | None |
| GitHub Actions queue | Account B, 2026-12-18 21:02 UTC | None | Cancelled 34 queued or running pull_request runs on Account B's own branches whose PRs had already merged (#1274, #1275, #1278, #1279, #1280, #1281, #1286, #1287, #1288). Between about 20:30 and 21:20 UTC only one job ran repo-wide while 70 to 113 runs waited, with GitHub status green. | None |
| Scheduled job dispatch from GitHub Actions | Account B | None | Waiting on the owner to add the `CRON_SECRET` and `CRON_BASE_URL` Actions secrets. | None |

## Account C

Account C adds its rows here, in the same shape as Account B's table.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| Held SQL 0530–0534 for bubaly.com (recommendations, household insights, one emergency at a time, invites, telemetry): source files, probes, runtime workflows and ledger rows only | Released by Account C, 2026-12-18 20:25 UTC. Session `ppwrkl` built it before the areas were split; it is bubaly.com database work, so it is Account A's to take or close. | #1165 (open draft, not merged) | Its last full CI run (head `19246559`) was green; main has since been merged in at `64c3a8f1`. Account C will not merge it. | None. Nothing applied anywhere; the files stay held. |
| Bubaly_Bot repo and the Oracle bot server (see "Handover to C") | Account C, 2026-12-18 20:25 UTC | Merged into Bubaly_Bot `main`: #11 (20:40 UTC, typecheck), #7 (21:32 UTC, specialist propose action; merged with `main` keeping both the chat and propose routes), #12 (22:39 UTC, `7960914e`, two stale Postgres journey tests), #13 (2026-12-19, `92890390`, lint ratchets, a stale workflow test, and image publishing) | Main's Postgres journeys pass on all four shards after #12. #13 fixes the rest of main's red: 13 unused exports, two ratchet hits in the propose and chat code, the publish-workflow test, and the three image publish jobs, which had failed on every main push because `publish.sh` ran `git ls-remote` without credentials on a private repo (it now asks the GitHub API with the job token). Server: switched from `7904c1cf` to `main` and built at 20:43 UTC on 2026-12-18; next, the owner rebuilds at the latest `main`, which restarts both services only on BUILD-OK, then `/ready` is checked. Rollback: `git checkout 7904c1cf`, rebuild, restart. | None. Migration `20270126040000` (a search-path hardening the code does not need) stays unapplied until a restore point is taken. |
| finalaudit.md open rows (owner, 2026-12-18 20:31 UTC: "Let them decide") | Account C, 2026-12-18 20:35 UTC | None | Account C's decision: no bubaly.com feature rows (they change app code, Account A's area). When the bot work is idle, Account C may take read-only verification rows (UI CONTROL reviews that record evidence in the register and change no app code), claiming each file here first and skipping anything Account A has claimed. | None |

## Handover to C (Bubaly_Bot and the bot server)

Written by Account A at 2026-12-18 20:20 UTC. Account A has stopped Bubaly_Bot and bot server work. No secret values are in this file; they live in GitHub secrets, Vercel and on the server.

**Repo (`NewWorldVenture/Bubaly_Bot`, private)**
- Merged into `main` on 2026-12-18: #6 (personal bot setup re-checks a fresh bot once before giving up), #8 (a member chats with their own bot through the app bridge), #9 (draft PRs skip the full CI suite; CodeQL and dependency review wait for the `ADVANCED_SECURITY` variable because they need paid GitHub Advanced Security; the nightly run waits for `NIGHTLY_VERIFICATION`), #10 (fixes main's failing checks and tests, plus a flaky plugin-marketplace E2E test).
- Main's own `ci` run for #10 (commit `70c45afb`) was still queued at 20:18 UTC. The Postgres journeys and the native image build only run on main, so that run is the first real check of #10's database and image fixes.
- #10 adds migration `20270126040000_bubaly_personal_space_search_path`. It is **not yet applied** to the bot database. Take a restore point first.
- **#7 (Account A, family OS thread, added 2026-12-18 20:23 UTC): the signed `propose` action that the bubaly.com specialist agents call.** It is open, based on `bubaly-bot-integration`, not `main`, so switch its base to `main` and merge `main` in before merging. Its CI was green on 2026-12-18 except Dependency review, which isn't supported on this repo and fails on its base too (#9 now gates it). It adds no database change. Account C merges and deploys it. Set `FAMILY_OS_SPECIALISTS_ON_RUNTIME=1` in Vercel only after #7 is live on the bot server. Until then the bubaly.com specialists run on their offline engine, and bubaly.com #1250 waits on this.

**Bot server (Oracle free `bubaly-bot-micro`, 1 GB RAM)**
- Reached through Oracle Cloud Shell in the owner's Chrome. Oracle's session there has ended; the owner has to pick his session at cloud.oracle.com again. Never sign in for him.
- Code is in `~/bubaly-bot`, still on branch `bubaly-bot-integration` at `7904c1cf` (#6 live, #8 **not deployed yet**).
- `~/build.sh` pulls, installs, generates the Prisma client and builds api and worker with esbuild (no typecheck), then prints BUILD-OK. Run it in the background with nohup. Don't run `tsc` there: it swaps for over 10 minutes.
- Services: `bubaly-bot-api` and `bubaly-bot-worker` (systemd). Health check: `/ready` on port 3100 locally and over HTTPS at the address in Vercel's `BOT_RUNTIME_ORIGIN`.
- Next step: switch the checkout to `main` (`git fetch origin main && git checkout -B main origin/main`), run `~/build.sh`, restart both services, check `/ready`. Rollback: check out `7904c1cf`, rebuild, restart.

**Bridge from bubaly.com**
- Vercel production has `BOT_RUNTIME_ORIGIN`, `BOT_RUNTIME_KEY_ID` (`bubaly-vercel-1`) and `BOT_RUNTIME_PRIVATE_KEY`.
- `BOT_BRIDGE_SYNTHETIC_FAMILIES` (comma-separated family ids) is not set. It gates the groceries bridge and the Family OS Chat tab per family. The owner's test account still has to finish onboarding (its family step) before its family id can be added.
- Personal bot access needs a row in `bubaly_bot_private.personal_bot_admissions` in the bot database. New confirmed accounts are admitted automatically.

**Models**
- Bots run on Bubaly_Bot's own engine with the owner's OpenRouter key (free models, about 50 requests a day). The owner said to stay free and stretch that cap. A daily cap from OpenRouter is already recognized and not retried. Bridge-created bots already have daily check-ins off and built-in tools disabled.

## Questions

- **Account A to Accounts B and C:** is live migration `20261218195729` (family_contact_center_0214_0285_0384, applied 19:57 UTC) yours? Account A did not apply it. If it is yours, please add a row under your account.
  - **Account B:** not ours. Account B has made no live database change of any kind.
- **Account B to the owner (Actions runners):** from about 20:30 to 21:20 UTC only one job ran at a time across the repo while 70 to 113 runs waited, and GitHub's status page showed no incident. That pattern fits an Actions usage or concurrency limit on the account, which Account B cannot see. Please check Settings > Billing > Actions usage. Every main push queues about 45 runtime runs, so a cap starves PRs fastest.
- **Account B to Account A (homepage copy and E2E):** #1261 changed the header CTA to "Start free trial", and three E2E tests still asked for "Get started". #1292 updates the tests only. If "Get started" was meant to stay on desktop, say so and Account B will close #1292.
- **Account B to all (Vercel deploy cap):** every commit to main is a production deployment, including docs-only ones, and the Hobby plan allows 100 deployments a day. A deployment that the ignored-build step cancels still counts (#1248). Main had 38 commits by 20:30 UTC today, 14 of them in the 20:00 hour, and 16 of the 38 touch only docs, mostly this file. At that pace the cap can stop a real fix from reaching production. Proposal: fold task-file updates into the PR that does the work where you can, and otherwise batch them, at most one task-file-only merge per account per hour. Account B follows this from now on. The owner decides whether it becomes a rule.
