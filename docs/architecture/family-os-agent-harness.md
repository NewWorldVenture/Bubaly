# Family OS: the harness around Bubaly's bots

December 18, 2026. Draws on two public guides the owner shared that day: one on
running a team of bots with clear roles and handoffs, one on the "harness, loop
and graph" around an agent. This page records what those ideas mean for
Bubaly, what the family OS already did, and what `lib/family-os/harness` adds.

## The mapping

| Idea from the guides | In Bubaly |
| --- | --- |
| A Coordinator that organizes work and brings decisions back | The family Chief of Staff (Bubaly) |
| One owner per task | Each member's bot owns the work for its member |
| Work handed down, results reported up, no side channels | Chief of Staff to member bot and back; bot-to-bot messages can't be stored (`family_os_messages`, #1239) |
| Researcher / Planner / Operator roles | The ten specialist agents (#1230) |
| Reviewer checks results against the brief | Checks before booking (slot recheck), report checks (this PR) |
| Decisions that stay with the person | Approvals; `ACTIONS_NEEDING_A_PERSON` in this PR |
| Permissions outside the prompt | Trust engine and `executeTool` gate; model output parsed as untrusted (`parseFamilyIntent`) |
| State outside the conversation | Workflows, steps and audit in Supabase (#1226) |

## Already in place before this PR

- Model output is validated, never trusted (`lib/family-os/engine.ts`).
- Approvals use compare-and-set, approving twice returns the same event, and the
  time is rechecked before anything is written.
- Every step is recorded on the workflow and in the audit log.
- Bots only talk through the Chief of Staff, enforced in the database.

## What this PR adds (`lib/family-os/harness`)

1. **Work orders and reports** (`work-orders.ts`). The handoff the guide
   describes: task, one owner, the actual inputs, what is done, open questions,
   expected output, definition of done, what is forbidden, where to stop and
   ask, and limits. `validateWorkOrder` refuses a weak handoff or an unfilled
   `[insert ...]` placeholder. `checkReport` refuses a report from a bot that
   doesn't own the task, a report on an older version of the order, "ready"
   with no result, and "blocked" with no reason. `statusBoard` gives one line
   per task (owner, status, next action, needs a person), moves a task only on
   a report that passes, and lists what needs a person first.
2. **The repair loop** (`loop.ts`). Attempt, check, repair. The producer never
   declares itself done; a separate check does. A failed attempt passes its
   draft and its exact defects to the next one. Every run ends `accepted`,
   `blocked` (needs a person, which is correct behaviour, not a failure) or
   `exhausted` (out of tries, out of tool budget, or stalled because the same
   defects came back on an unchanged draft). Running out of tries never turns
   the last draft into an accepted result.
3. **Reading a request with repair** (`interpret.ts`). Splits today's single
   `unsupported` outcome in two: the engine saying it can't, or a missing
   detail, stops and asks the person; a malformed answer goes back to the
   engine once with its exact defect. The repaired answer still goes through
   `parseFamilyIntent`, so a retry can't produce anything the first try
   couldn't.
4. **Safe retries for outside actions** (`actions.ts`). Prepare and commit are
   separate. An action's id comes from what it is, so preparing it twice is the
   same action, and the id can be the provider's idempotency key. A send that
   didn't report back is `unknown` and must be reconciled with the provider
   before anyone tries again. Actions on the person-decides list don't commit
   without a recorded yes. This is the base for real email and phone sends
   (#1224), which must never double-send.
5. **Approval packages** (`approval-package.ts`). What a parent sees: the exact
   version being approved, the versions of its inputs, which checks passed on
   that exact version, and caveats. `packageState` marks it stale if the plan
   or any input changed, and `invalidatedBy` lists only the steps that depended
   on the change, so the rest isn't redone.

Nothing in the app imports the harness yet, so production behaviour is
unchanged. No migration.

## Next steps (for the threads that own these parts)

- Chief of Staff (#1239): use `interpretWithRepair` in place of a single
  `interpret` call, and send `WorkOrder`s down the `chief_to_bot` edge with
  `WorkReport`s coming back on `bot_to_chief`.
- Specialist agents (#1230): run each turn inside `runRepairLoop` with the
  agent's limits as the budget.
- Member bot identities (#1224): route every outside email and text through
  `ActionLedger` before a provider is chosen.
- Dashboard (#1227): show `statusBoard` rows as "what Bubaly is working on",
  with the tasks that need a parent at the top.
- A Supabase-backed action ledger and approval package store, with a
  migration reviewed before production.
- Routines: keep scheduled bot runs to a few times a day at most; each run
  costs model usage.
- A regression set of family requests (clear, missing day, malformed engine
  answer, provider timeout, double approval) run on every engine or model
  change, measured as cost per accepted result rather than cost per call.
