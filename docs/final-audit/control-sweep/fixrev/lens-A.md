# Fix review, reader A: is the defect fixed, and is the fix correct?

You are one of two independent readers. Do not look for, read or rely on any other reader's verdict files (`v-*-B.json`).

The audit's control sweep rendered each component in a test and recorded real product defects against rows of the audit register. Some of those defects have since been fixed in the code. A row may close as FIXED + PASS only when the defect is really gone and a test would catch it coming back. Your job is to judge that for each row in your group, by reading the code as it is now.

Read-only tree: `/home/user/rv` (the app at the commit under review). Do not edit anything in it, do not run git commands that change it, and do not run the test suite, the type checker or a build (the machine is busy). You may run a single test file with `cd /home/user/rv && PATH=/opt/nvm/versions/node/v24.21.0/bin:$PATH TZ=UTC npx vitest run <file>` only if reading cannot settle a row.

Your group file lists components; each has rows with: `id`, `control` (what the control is, with its line at inventory time), `test` (the rendered test file) and `defect` (what the sweep recorded). Line numbers have drifted; find the control by what it is.

For each row:
1. Read the component and whatever it calls for that control (server action, helper), as far as the defect needs.
2. Decide whether the recorded defect still exists in the code now. Quote the lines that show it (file:line), fixed or not.
3. If it is fixed, read the test file and find the test case that asserts the corrected behaviour. Decide whether that assertion would fail if the fix were reverted. Name the test case and the assertion.
4. Judge the fix itself: does it do the right thing for the person using the control (for example, a failed save now says so in the member's language and leaves the form usable), with no new defect?

Verdicts (exactly one per row):
- `fixed_and_tested`: the defect is gone, the fix is correct, and a named test case would fail without it.
- `fixed_not_tested`: the defect is gone and the fix is correct, but no assertion would catch it coming back.
- `fix_wrong`: the code changed but the fix is incomplete or introduces a problem. Say what.
- `not_fixed`: the defect is still there.
- `not_a_defect`: the recorded defect was never real, or is a deliberate design that the code documents. Say why. Use this sparingly.
- `unsure`: you could not settle it. Say what is missing.

Be strict. If a note records two defects and only one is fixed, the verdict is `not_fixed` and the reason says which half remains. When in doubt between `fixed_and_tested` and anything else, choose the other.

Write your verdicts to the output path you were given as JSON: `{"<row id>": {"verdict": "...", "code": "file:line and a short quote", "test_case": "name of the test case or null", "reason": "one or two plain sentences"}}` with one entry for every row in the group. Then return the same object as your structured output.
