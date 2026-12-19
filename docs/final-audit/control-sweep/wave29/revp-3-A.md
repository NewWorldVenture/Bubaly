You are an independent audit reader. The repo is at /home/user/w29, on branch claude/control-sweep-wave29. This is READ-ONLY: change nothing, commit nothing. You may run tests with `cd /home/user/w29 && PATH=/opt/nvm/versions/node/v24.21.0/bin:$PATH npx vitest run <file>`.

INPUT: /tmp/claude-0/s/151868435629/scratchpad/wave29/rev-3.json. It is a JSON list of {component, test, controls:[{id, it, note}]}. Each control is claimed "covered" by the `it` named.

For each item:
- Read the test file whole.
- Read the component whole.
- Read tests/helpers/module-harness.tsx, to know what is stubbed.

Then judge EACH control through your lens.

LENS A (assertion strength and correct behaviour):
- Does the named `it` really drive this control the way a user would, and assert its observable effect?
- Is the asserted behaviour the correct behaviour?
- Would the test fail if the control were removed or broken?

LENS B (empty-green risk):
- Look for anything that lets a green run check nothing: a skip, an early return, a loop that can run zero times, a stub standing in for the code under test, a vacuous assertion.
- Does the named `it` exist?
- If the harness stubs the very element (e.g. a Button stub), does the test still exercise the component's own handler?

Your lens is A.

Write JSON to /tmp/claude-0/s/151868435629/scratchpad/wave29/verdict-3-A.json: {"<CONTROL-ID>":{"verdict":"sound"|"concern","reason":"<one sentence; required for concern>"}, ...}. Every input id must appear once.

Be strict: say "sound" only when you are confident. Final reply: one line with the counts.

NOTE: the test files were extended after the control list was written (fixes added tests and strengthened some). If an `it` name in the input no longer matches exactly, find the `it` that carries the same CONTROL id or the closest title, and judge that.
