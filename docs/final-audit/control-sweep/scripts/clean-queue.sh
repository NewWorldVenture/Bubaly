#!/bin/bash
# Cancel queued pull_request runs whose commit is no longer the head of any open PR.
R=repos/NewWorldVenture/Bubaly; S=/tmp/claude-0/s/151868435629/scratchpad
H=$(mktemp); for p in 1 2; do gh api "$R/pulls?state=open&per_page=100&page=$p" --jq '.[].head.sha' >> $H 2>/dev/null; done
[ "$(wc -l < $H)" -ge 20 ] || { rm -f $H; exit 0; }
for st in queued pending in_progress; do for p in 1 2 3; do gh api "$R/actions/runs?status=$st&per_page=100&page=$p" --jq '.workflow_runs[]|select(.event=="pull_request")|"\(.id) \(.head_sha)"' 2>/dev/null; done; done | sort -u | while read id sha; do
  grep -q "^$sha$" $H && continue
  # A branch pushed after the list above was read: ask again for this one commit
  # before cancelling, and leave the run alone if the answer does not come back.
  live=$(gh api "$R/commits/$sha/pulls" --jq "[.[]|select(.state==\"open\" and .head.sha==\"$sha\")]|length" 2>/dev/null) || continue
  [ "$live" = 0 ] || continue
  { gh api -X POST $R/actions/runs/$id/cancel >/dev/null 2>&1; gh api -X POST $R/actions/runs/$id/force-cancel >/dev/null 2>&1; } && echo "$(date -u +%H:%M) cancelled $id $sha" >> $S/clean-queue.log
done
rm -f $H
