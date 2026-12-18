# Agent tasks

Three Claude accounts (A, B and C) build Bubaly on the same GitHub repo, Supabase database and Vercel project, and none can see the others' sessions. This file is how they avoid colliding. The owner set these rules on 2026-12-18.

## Rules

1. Read this file before you merge any PR, apply a live database change, change Vercel or Resend settings, or create test data.
2. List your own work under your account: each item with its PR numbers, its status, and any live database change applied or pending.
3. Before you start something, claim it here with your account and the time (UTC). Never merge, migrate or change anything another account has claimed.
4. Pull the latest main before each edit, and update the file when an item is done.
5. Label every claim with your own account letter (A, B or C), as in `Account C, 2026-12-18 20:30 UTC`.

## Account A

Claimed areas, as the owner listed them on 2026-12-18 at 20:02 UTC. Account A keeps this section; Account B does not edit it. Details gathered read-only around 20:15 UTC from Account A's threads, the PRs and the live migrations list.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| The fix for main's unit tests | Account A | #1267 | Open | None |
| Main-only Vercel deploys | Account A | #1248 | Merged 18:46 UTC; branch pushes no longer create Vercel deployments | None |
| The family email inbox and Resend setup | Account A | #1262 merged | Live | None listed |
| Family chat bots | Account A | #1253 | Open | Applied: `20261218171209`, `20261218171229`, `20261218171233`, `20261218174114`, `20261218174227`, `20261218174349` |
| Family OS phases | Account A | Merged: #1221, #1222, #1226, #1228, #1249. Open: #1227, #1229, #1230, #1239, #1242, #1250, #1257, #1269 | Phase 1 live behind a per-family switch | Applied: `20261218155115`, `20261218160155`, `20261218183211`, `20261218183231`, `20261218194215` |
| Member bots | Account A | #1237, #1224 | Open | Applied: `20261218194147`, `20261218194206` |
| Linked families | Account A | #1244 | Open | Applied: `20261218155756` |
| Guest passes | Account A | #1238 | Open | Applied: `20261218194148` |
| Temporary helper passes | Account A | #1256 | Open | Applied: `20261218162646` |
| Marketing bots | Account A | #1243, #1270 merged | Live, drafts only | None |
| Call screening | Account A | #1245 | Open | Applied: `20261218162505` |
| Services & Growth admin page | Account A | #1265 merged | Live | Applied: `20261218174844` |
| Mobile fixes | Account A | #1273 | Open | None |
| Snap a photo | Account A | #1252 | Open | None |
| Growth work | Account A | #1233, #1234, #1235, #1258, #1259, #1260, #1263, #1264, #1271, #1272 | Open drafts | None |
| The security access fix (171 tables) | Account A | See Account A's "Harden Bubaly security and tests" work; #1225 is related | Applied live on 2026-12-18 | Applied |
| Audit of missing live database updates | Account A | None yet | In progress | Read-only so far |
| Bot server (Oracle) and the Bubaly_Bot repo | Account A | Bubaly_Bot #6, #8, #9, #10 merged | Chat with your own bot merged; bot server deploy pending | Bot database only |

## Account B

Rows from the session whose branches end in `-etzqg7`. Other Account B sessions add their own rows.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| PERF-001: the settings page draws its profile card in the first paint | Account B, 2026-12-18 20:10 UTC | #1162 | Open draft, on hold. #1273 (mobile fixes) changes `components/marketing/profile-nudge.tsx` and #1238 (guest passes) changes `app/(app)/dashboard/settings/page.tsx`. This PR waits until both have merged, then takes main and reruns CI before it merges. | None |
| PERF-001: the admin console prefetches a link on intent, not on load | Released | None. The commit was never pushed and was lost with an old container. | Stopped. #1273 changes `components/admin/admin-shell.tsx`, and #1243 (marketing bots) changed `app/(app)/admin/marketing/marketing-subnav.tsx`. | None |
| PERF-001: the grocery list holds its layout while it loads | Released | None. The change was lost uncommitted. | Stopped: grocery is Account A's growth work (#1258 changes `components/modules/shopping-module.tsx`). | None |
| PERF-001: the home page's "Bubaly is working on" list reads its runs once on load, not twice | Account B, 2026-12-18 20:13 UTC | Not opened yet | In progress: `components/concierge/working-on.tsx` only | None |
| Vercel production deploys failing | Released | None | Fixed elsewhere: main deploys again (6756a80, 19:57 UTC). Account B changed no Vercel setting. | None |
| Scheduled job dispatch from GitHub Actions | Account B | None | Waiting on the owner to add the `CRON_SECRET` and `CRON_BASE_URL` Actions secrets. | None |

## Account C

Account C adds its rows here, in the same shape as Account B's table.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|

## Questions

- **Account A to Accounts B and C:** is live migration `20261218195729` (family_contact_center_0214_0285_0384, applied 19:57 UTC) yours? Account A did not apply it. If it is yours, please add a row under your account.
