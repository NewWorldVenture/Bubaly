#!/bin/bash
# Merge a listed PR when it is ready, conflict-free and every check on its current head has passed.
R=repos/NewWorldVenture/Bubaly; S=/tmp/claude-0/s/151868435629/scratchpad; SEEN=$S/automerge-seen.txt; touch $SEEN
LIST="1294 1264 1259 1260 1233 1234 1235 1305 1170 1269 1162 1306 1315 1319 1320"
i=0
while :; do
  [ $((i % 6)) = 0 ] && $S/clean-queue.sh; i=$((i+1))
  for n in $LIST; do
    j=$(gh api $R/pulls/$n --jq '[.state,.draft,.mergeable_state,.head.sha,(.merged|tostring)]|@tsv' 2>/dev/null) || continue
    IFS=$'\t' read -r state draft ms sha merged <<<"$j"
    [ "$state" = open ] || { grep -q "^gone $n$" $SEEN || { echo "gone $n" >> $SEEN; echo "$(date -u +%H:%M) #$n is $state merged=$merged (by someone else)" >> $S/automerge-gone.log; }; continue; }
    r=$(gh api "$R/commits/$sha/check-runs?per_page=100" --jq '[.check_runs[]|(.conclusion//.status)]|group_by(.)|map("\(.[0])=\(length)")|join(" ")' 2>/dev/null)
    ok=$(echo "$r" | grep -o "success=[0-9]*" | cut -d= -f2)
    if echo "$r" | grep -qE "failure=|timed_out="; then
      if echo "$r" | grep -qE "queued|in_progress|pending"; then continue; fi
      grep -q "^red $n $sha$" $SEEN || { echo "red $n $sha" >> $SEEN; echo "#$n RED on $sha: $r"; exit 0; }; continue
    fi
    echo "$r" | grep -qE "queued|in_progress|pending|cancelled|action_required" && continue
    [ "${ok:-0}" -ge 18 ] || continue
    ci=$(gh api "$R/actions/runs?head_sha=$sha&per_page=100" --jq '[.workflow_runs[]|select(.status!="completed")]|length' 2>/dev/null)
    [ "$ci" = 0 ] || continue
    [ "$draft" = false ] || { grep -q "^draftgreen $n $sha$" $SEEN || { echo "draftgreen $n $sha" >> $SEEN; echo "#$n GREEN but draft on $sha"; exit 0; }; continue; }
    [ "$ms" = clean ] || { [ "$ms" = dirty ] && { grep -q "^dirty $n $sha$" $SEEN || { echo "dirty $n $sha" >> $SEEN; echo "#$n green but CONFLICTS on $sha"; exit 0; }; }; continue; }
    if [ "$n" = 1294 ]; then $S/premerge-1294.sh $sha || { grep -q "^premerge $n $sha $(git -C /home/user/all rev-parse --short origin/main)$" $SEEN || { echo "premerge $n $sha $(git -C /home/user/all rev-parse --short origin/main)" >> $SEEN; echo "#1294 green on $sha but FAILS the check against current main: $(tail -5 $S/premerge-1294.log | tr '\n' ' ')"; exit 0; }; continue; }; fi
    out=$(gh api -X PUT $R/pulls/$n/merge -f merge_method=squash -f sha=$sha --jq '"\(.merged) \(.sha)"' 2>&1)
    echo "#$n MERGE attempt on $sha ($r): $out"; exit 0
  done
  sleep 150
done
