#!/bin/bash
# Keep the handover branch current: copy new sweep and review results into it, and push finished wave parts.
S=/tmp/claude-0/s/151868435629/scratchpad; H=/home/user/handover; D=$H/docs/final-audit/control-sweep; R=/home/user/Bubaly
once() {
  for w in 31 32 33; do for pat in 'out-*.json' 'rev-*.json' 'revp-*.md' 'verdict-*.json' 'noncovered.json' 'final-w*.json'; do cp $S/wave$w/$pat $D/wave$w/ 2>/dev/null; done; done
  cp $S/fixrev/v-*.json $D/fixrev/ 2>/dev/null
  cp $S/deferred-tests.txt $S/atrisk.txt $S/renames.txt $D/ 2>/dev/null
  cp $S/build-b16.py $S/premerge-1294.sh $S/automerge.sh $S/sync-handover.sh $D/scripts/ 2>/dev/null
  if [ -n "$(git -C $H status --short)" ]; then
    git -C $H add -A docs/final-audit/control-sweep
    git -C $H commit -q -m "Handover data: results so far ($(ls $D/fixrev/v-*.json 2>/dev/null | wc -l) of 140 fix-review verdict files; wave 32 $(ls $D/wave32/out-*.json 2>/dev/null | wc -l)/12, wave 33 $(ls $D/wave33/out-*.json 2>/dev/null | wc -l)/10)" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01KP9rt5rVQ9jDMpZp2xBy3K"
    git -C $H push -q origin claude/control-sweep-handover 2>/dev/null && echo "$(date -u +%H:%M) pushed handover data"
  fi
  base=$(git -C $R rev-parse claude/control-sweep-wave31)
  refs=""
  for i in 0 1 2 3 4 5 6 7 8 9 10 11; do b=claude/ctrl-sweep-w32-$i; [ "$(git -C $R rev-list --count $base..$b 2>/dev/null)" -gt 0 ] && [ -f $S/wave32/out-$i.json ] && [ "$(git -C $R rev-parse $b)" != "$(git -C $R rev-parse -q --verify refs/remotes/origin/claude/control-sweep-w32-part$i)" ] && refs="$refs $b:claude/control-sweep-w32-part$i"; done
  for i in 0 1 2 3 4 5 6 7 8 9; do b=claude/ctrl-sweep-w33-$i; [ "$(git -C $R rev-list --count $base..$b 2>/dev/null)" -gt 0 ] && [ -f $S/wave33/out-$i.json ] && [ "$(git -C $R rev-parse $b)" != "$(git -C $R rev-parse -q --verify refs/remotes/origin/claude/control-sweep-w33-part$i)" ] && refs="$refs $b:claude/control-sweep-w33-part$i"; done
  [ -n "$refs" ] && git -C $R push -q origin $refs 2>/dev/null && git -C $R fetch -q origin 'refs/heads/claude/control-sweep-w3*:refs/remotes/origin/claude/control-sweep-w3*' && echo "$(date -u +%H:%M) pushed parts:$(echo $refs | tr ' ' '\n' | sed 's/.*control-sweep-//' | tr '\n' ' ')"
}
if [ "$1" = loop ]; then while :; do once; sleep 600; done; else once; fi
