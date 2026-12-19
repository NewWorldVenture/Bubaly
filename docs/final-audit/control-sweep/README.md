# Control sweep: working data and runbook

This branch (`claude/control-sweep-handover`) is not for merging. It holds the working data of the audit session that ran the control sweep, so that another session can finish the work. The entry at the top of `finalaudit.md` on main ("Handover") says where everything stands; this file says how to do each step.

Written 2026-12-19 about 04:10 UTC. Paths inside the scripts and briefs point at the old session's scratch folder (`/tmp/claude-0/s/151868435629/scratchpad`) and worktrees (`/home/user/w…`). Replace them with your own.

## What the sweep is

Register B in `finalaudit.md` has one CONTROL row for each button, link, form, select and dialog that was in the app on 2026-09-12. The sweep closes them like this:

1. **One agent per component** writes one test file that renders the real component and drives each control the way a member would. It records each control as `covered`, `defect`, `unmapped` (the control no longer exists) or `not_exercisable`. The brief is `wave*/p-*.md`; the input is `wave*/in-*.json`; the result is `wave*/out-*.json`.
2. **Two independent readers per test** (briefs `wave*/revp-<group>-A.md` and `-B.md`): reader A judges how strong the assertions are and whether the behaviour is correct; reader B looks for any way the test could pass without testing anything. Verdicts are `wave*/verdict-<group>-A.json` and `-B.json`.
3. **A row closes as PASS only when both readers found it sound.** `scripts/final.py` scores a wave into `wave*/final-w<N>.json`: `close` (row id and test file), `hold` (a reader did not find it sound, with reasons) and `defects` (the test found a real product defect).
4. **The ledger entry is written only once the tests it cites are on main**, as a commit that changes only `finalaudit.md` (and `docs/AGENT_TASKS.md` if needed). CI ignores those two paths, so run the tests that read `finalaudit.md` yourself in UTC, America/Los_Angeles and Asia/Tokyo, and run `node scripts/audit-register-counts.mjs`, before pushing.

`ctrl-map.json` maps each of the 390 component files to its CONTROL rows. Waves 1 to 33 cover all of them except the areas another agent owns (reminders, family messaging, calendar, the Files hub, fleet, CRM, blog, App Lock, the app shell).

## Where things stand

| Work | Where it is | State |
|---|---|---|
| Waves 1, 3 to 10 | main, #1246; ledger batch 13 | Done. 2,466 rows closed. |
| Waves 2, 11 to 30: tests and the fixes they found | #1294, branch `claude/roadmap-implementation-ld8bon` | Open, waiting for CI. Merge when every check on its current head is green **and** the local check below passes. |
| Ledger entry for waves 2, 11 to 30 (batch 16) | `b16-rows.json` and `scripts/build-b16.py` here | Ready. Apply after #1294 merges. 1,220 rows close: 8,004 of 15,732 (50.88%). |
| Twelve components held back from #1294, with their tests | branch `claude/control-sweep-deferred-src` (the full pre-split tree, commit `2cd9fa04f`); lists in `atrisk.txt` and `deferred-tests.txt` | To redo against main: other PRs rewrote these components (#1325 the shell, #1259 onboarding, #1162 and #1317 others). |
| Wave 31 | branch `claude/control-sweep-wave31` (23 commits on wave 30) | Tests written and fixes made. The two-reader review had not finished; no verdict files yet. |
| Wave 33 (10 components) | branch `claude/control-sweep-wave33`: wave 31 plus wave 33's seven components with commits (14 commits) | Sweep finished 04:10 UTC. Three components are dead code (`kitchen-mode-band`, `handled-ledger`, `first-brief-band`: nothing mounts them), so their rows are `not_exercisable`. Two controls are covered and five have a recorded defect; the two-reader review and the fix review of these were started (`wave33/`, `fixrev/g-72.json`). |
| Wave 32 (12 components) | branches `claude/control-sweep-w32-part*`, each one component on top of wave 31 | In progress when this was written. A part with no branch here was not finished. Cherry-pick the parts onto `claude/control-sweep-wave33` to get one branch with waves 31 to 33. |
| Fix review of the 543 open "defect found" rows | `fixrev/` | Started. `g-*.json` are the 70 groups; `v-<group>-A.json` and `-B.json` are verdicts, where present. |
| The 292 "held by review" rows | `fixrev/held.json` | Not started. Each row carries the readers' reasons. |

## How to finish each piece

### 1. Merge #1294

Main's own CI is hours behind (the Actions queue), so a green PR can still break main when it meets a PR that merged after its CI started. That happened once: #1325 rewrote the app shell and five of this PR's test files failed against it. So before merging:

```bash
git fetch origin main
git checkout --detach <#1294 head>
git merge --no-edit origin/main          # must be clean
# run every test file #1294 changes, and every test file main changed since it last merged main
TZ=UTC npx vitest run $( { git diff --name-only origin/main...<head>; git diff --name-only <head>...origin/main; } | grep -E '^tests/.*\.test\.tsx?$' | sort -u )
```

`scripts/premerge-1294.sh` does this. If a test fails, fix it on the PR branch (merge main in, fix, push) and wait for CI again. Then squash-merge.

### 2. Ledger batch 16

From a checkout of main after the merge:

```bash
git show origin/claude/control-sweep-handover:docs/final-audit/control-sweep/scripts/build-b16.py > /tmp/build-b16.py   # or check this branch out somewhere
python3 -I <this folder>/scripts/build-b16.py finalaudit.md <squash sha of #1294> <ISO time now> <path of the main checkout>
node scripts/audit-register-counts.mjs
for tz in UTC America/Los_Angeles Asia/Tokyo; do TZ=$tz npx vitest run $(git grep -l -i -E "finalaudit|audit-register|AGENT_TASKS|final-audit|register-counts" -- 'tests/*.test.ts' 'tests/*.test.tsx'); done
```

The script must run from this folder (it reads `b16-rows.json`, `deferred-tests.txt`, `renames.txt` and `wave*/final-w*.json` next to it). It writes the rows, the entry and the summary lines. It leaves out 103 rows whose tests were held back and one row whose control #1325 removed. If another lane has touched a row since, it applies only the columns this review changed and keeps the other note. If #1294 changes again before it merges (another test held back or renamed), add the test to `deferred-tests.txt` or the rename to `renames.txt` first.

Commit only `finalaudit.md` (with the task-file row if you update it) and push to main.

### 3. The follow-up PR: waves 31 to 33 and the held-back components

1. Start a branch from main after #1294 merged.
2. Cherry-pick the wave 31 commits (`git log claude/control-sweep-wave30..claude/control-sweep-wave31`; wave 30's tip is `da22d5bd6`, already inside #1294), then each `w32-part*` and `w33-part*` branch's commits (`git log claude/control-sweep-wave31..<part>`). Catalogue conflicts between parts: `scripts/merge-catalogs.py` keeps main's keys and inserts the branch's new keys mid-file.
3. For each held-back component, compare `claude/control-sweep-deferred-src` with main and redo the fix and the test against main's version. Some controls are gone (the sidebar locks, the assistant orb's sheet); their rows cannot close with a test and stay open with a note.
4. Run the two-reader review on every new test (`scripts/prep.py` builds the four review groups for a wave; `scripts/final.py` scores it).
5. Run the whole unit suite in the three zones, `tsc`, lint on changed files, `npm run i18n:gate`, `npm run db:audit:queries`, `npm run marketing:audit:assets` and `node scripts/generate-mobile-assistant-messages.mjs --check`.
6. After it merges, write its ledger entry the same way as batch 16 (`scripts/apply-rows.py` applies a `final-w<N>.json`).

### 4. Fix review ("defect found" rows)

Each group file lists components and their open defect rows. Two readers who do not see each other's verdicts judge each row: `fixed_and_tested`, `fixed_not_tested`, `fix_wrong`, `not_fixed`, `not_a_defect`, `unsure` (briefs: `fixrev/lens-A.md`, `fixrev/lens-B.md`). The tree they read was #1294's head `42d1a8798`.

- Both say `fixed_and_tested`: the row closes as FIXED + PASS in a ledger entry, after #1294 is on main.
- Anything else: the row stays open. `not_fixed`, `fix_wrong` and `fixed_not_tested` rows are the work list for a fix PR.

### 5. Held rows

`fixrev/held.json` has each row with its test and the readers' reasons. Strengthen the test as the reasons say, re-review with two readers, and close what both find sound.

## Rules that held throughout

- Never weaken or skip a test to get green. Never close a row on one reader.
- A ledger entry cites only tests that are on main.
- No live database change, no schedule or provider change. Owner SQL goes in files numbered 0535 or higher.
- Do not push to another session's branch unless it has been quiet for two hours (`docs/AGENT_TASKS.md`).
- Every commit to main is a production deployment and the plan allows 100 a day. Batch ledger and task-file pushes.
