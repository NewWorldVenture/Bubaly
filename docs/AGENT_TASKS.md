# Agent tasks

Two Claude accounts build Bubaly on the same GitHub repo, Supabase database and Vercel project, and neither can see the other's sessions. This file is how they avoid colliding. The owner set these rules on 2026-12-18.

## Rules

1. Read this file before you merge any PR, apply a live database change, change Vercel or Resend settings, or create test data.
2. List your own work under your account: each item with its PR numbers, its status, and any live database change applied or pending.
3. Before you start something, claim it here with your account and the time (UTC). Never merge, migrate or change anything the other account has claimed.
4. Pull the latest main before each edit, and update the file when an item is done.

## Account A

Claimed areas, as the owner listed them on 2026-12-18 at 20:02 UTC. Account A keeps this section; Account B does not edit it.

- The family email inbox and Resend setup
- Family chat bots
- Family OS phases
- Member bots
- Linked families
- Guest passes
- Marketing bots
- Call screening
- Mobile fixes
- The security access fix
- The fix for main's unit tests, #1267

## Account B

Rows from the session whose branches end in `-etzqg7`. Other Account B sessions add their own rows.

| Item | Claimed | PRs | Status | Live database change |
|---|---|---|---|---|
| PERF-001: the settings page draws its profile card in the first paint | Account B, 2026-12-18 20:10 UTC | #1162 | Open draft, on hold. #1273 (mobile fixes) changes `components/marketing/profile-nudge.tsx` and #1238 (guest passes) changes `app/(app)/dashboard/settings/page.tsx`. This PR waits until both have merged, then takes main and reruns CI before it merges. | None |
| PERF-001: the admin console prefetches a link on intent, not on load | Released | None. The commit was never pushed and was lost with an old container. | Stopped. #1273 changes `components/admin/admin-shell.tsx`, and #1243 (marketing bots) changed `app/(app)/admin/marketing/marketing-subnav.tsx`. | None |
| PERF-001: the grocery list holds its layout while it loads | Account B, 2026-12-18 20:10 UTC | None yet. The change was lost uncommitted. | Not restarted; waiting on the owner. `components/modules/shopping-module.tsx` is also changed by #1258 and #1246. | None |
| Vercel production deploys failing | Released | None | Fixed elsewhere: main deploys again (6756a80, 19:57 UTC). Account B changed no Vercel setting. | None |
| Scheduled job dispatch from GitHub Actions | Account B | None | Waiting on the owner to add the `CRON_SECRET` and `CRON_BASE_URL` Actions secrets. | None |
