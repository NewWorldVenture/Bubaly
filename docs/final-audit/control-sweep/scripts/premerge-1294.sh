#!/bin/bash
# Before #1294 merges: merge the current main into its head in a scratch worktree and run
# every test file the PR changes plus every test file main changed since the PR last merged main.
# Exit 0 only when the merge is clean and all of them pass.
S=/tmp/claude-0/s/151868435629/scratchpad; sha=$1; W=/home/user/all; L=$S/premerge-1294.log
export PATH=/opt/nvm/versions/node/v24.21.0/bin:$PATH
cd $W || exit 2
git fetch -q origin main || exit 2
git merge --abort 2>/dev/null; git checkout -q --detach $sha || exit 2
git merge -q --no-edit origin/main > $L 2>&1 || { echo "merge conflict" >> $L; git merge --abort 2>/dev/null; exit 1; }
{ git diff --name-only origin/main...$sha; git diff --name-only $sha...origin/main; } | grep -E '^tests/.*\.test\.tsx?$' | sort -u | while read f; do [ -f "$f" ] && echo "$f"; done > $S/premerge-list.txt
changed=$(git diff --name-only $sha...origin/main | grep -E '^(components|app|lib)/' | sed 's|.*/||; s|\.tsx\?$||' | sort -u | head -400 | paste -sd'|')
[ -n "$changed" ] && grep -lE "($changed)" $(git diff --name-only origin/main...$sha | grep -E '^tests/.*\.test\.tsx?$') 2>/dev/null >> $S/premerge-list.txt
sort -u $S/premerge-list.txt -o $S/premerge-list.txt
echo "main $(git rev-parse --short origin/main), $(wc -l < $S/premerge-list.txt) test files" >> $L
TZ=UTC timeout 1500 npx vitest run --maxWorkers=3 $(tr '\n' ' ' < $S/premerge-list.txt) 2>&1 | grep -E "Test Files|Tests |FAIL" | head -40 >> $L
grep -q "Test Files .* passed" $L && ! grep -qE "failed|FAIL" $L
