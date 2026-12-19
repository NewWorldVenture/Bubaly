#!/usr/bin/env python3
# Build the batch 16 ledger entry (sweep waves 2 and 11 to 30) on top of the current main ledger.
# Run it only after #1294 has merged, from a checkout of main:
#   python3 -I <this file> finalaudit.md <squash sha of #1294> <ISO stamp> <path of that main checkout>
# It rewrites finalaudit.md in place: the rows, the entry at the top and the five summary lines.
# Then run the tests that read finalaudit.md in UTC, America/Los_Angeles and Asia/Tokyo before pushing.
import json,sys,re,subprocess,os
path,sha,stamp,tree=sys.argv[1:5]
S=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # docs/final-audit/control-sweep
deferred=set(open(f'{S}/deferred-tests.txt').read().split())
renames=dict(l.split() for l in open(f'{S}/renames.txt') if l.strip())
WAVES=[2]+list(range(11,31))
GONE={'CONTROL-985A017AA8EF'}  # the sidebar lock button, removed by #1325 with the plan tiers
wave_of={}; kind_of={}
for w in WAVES:
    d=json.load(open(f'{S}/wave{w}/final-w{w}.json'))
    for k in ('close','hold','defects'):
        for rid,_ in (d[k] if isinstance(d[k],list) else d[k].items()):
            wave_of[rid]=w; kind_of[rid]=k
# b16-rows.json: row id -> {base: the row on main when the review was recorded, new: the row with its verdict}
_rows=json.load(open(f'{S}/b16-rows.json',encoding='utf-8'))
base={r:v['base'] for r,v in _rows.items()}; changed={r:v['new'] for r,v in _rows.items()}
def overlay(mainrow,baserow,newrow):
    # Another lane may have touched the row since. Apply only the columns this review changed;
    # keep the other lane's note after ours.
    m,b,n=mainrow.split(' | '),baserow.split(' | '),newrow.split(' | ')
    assert len(m)==len(b)==len(n),mainrow[:120]
    assert '✅' not in m[3] and '🛠' not in m[3],('already closed on main',mainrow[:120])
    for i,(x,y) in enumerate(zip(b,n)):
        if x==y: continue
        if i==len(n)-1 and m[i]!=b[i] and m[i].rstrip(' |').strip():
            m[i]=y.rstrip(' |').rstrip()+' Earlier note from another lane: '+m[i].rstrip(' |').strip()+(' |' if mainrow.rstrip().endswith('|') else '')
        else: m[i]=y
    return ' | '.join(m)
def cited(l):
    m=re.search(r'Rendered test (tests/\S+)',l); return m.group(1) if m else None
L=open(path,encoding='utf-8').read().split('\n')
cur={l.split(' | ')[0][2:]:i for i,l in enumerate(L) if l.startswith('| CONTROL-')}
overlaid=0; n={'close':0,'hold':0,'defects':0}; per={}; skipped={'deferred':0,'gone':0}; skipped_closed=0; missing=[]
for rid,l in changed.items():
    t=cited(l); assert t,(rid,l[:200])
    if t in deferred:
        skipped['deferred']+=1; skipped_closed+= '✅ PASS' in l; continue
    t2=renames.get(t,t)
    f=os.path.join(tree,t2)
    if not os.path.exists(f): missing.append((rid,t2)); continue
    if rid in GONE:
        # the control was removed from the product after the review, and its test case with it
        assert rid not in open(f,encoding='utf-8').read()
        skipped['gone']+=1; skipped_closed+= '✅ PASS' in l; continue
    if L[cur[rid]]!=base[rid]: l=overlay(L[cur[rid]],base[rid],l); overlaid+=1
    l=l.replace(t,t2)
    l=l.replace('(lands in #1294 with this entry; branch commit 8b275c7af)',f'(#1294 at main {sha})').replace('(#1294, branch commit 8b275c7af)',f'(#1294 at main {sha})')
    assert '8b275c7af' not in l,(rid,l[:300])
    L[cur[rid]]=l
    k=kind_of[rid]; n[k]+=1
    if k=='close': per[wave_of[rid]]=per.get(wave_of[rid],0)+1
assert not missing,missing[:5]
open(path,'w',encoding='utf-8').write('\n'.join(L))
out=subprocess.run(['node','scripts/audit-register-counts.mjs'],cwd=os.path.dirname(os.path.abspath(path)),capture_output=True,text=True).stdout
m=re.search(r'(\d+) rows = (\d+) NOT STARTED \+ (\d+) IN PROGRESS \+ (\d+) PASS \+ (\d+) FIXED \+ PASS \+ (\d+) BLOCKED; closed (\d+) \(([\d.]+)%\)',out); assert m,out
tot,ns,ip,pa,fp,bl,cl,pct=[m.group(i) for i in range(1,9)]
c=lambda x:f'{int(x):,}'
s='\n'.join(L)
def sub(pat,rep):
    global s
    s,k=re.subn(pat,rep,s,count=1); assert k==1,pat
sub(r'- Not Started: \*\*[\d,]+\*\*',f'- Not Started: **{c(ns)}**')
sub(r'- In Progress: \*\*[\d,]+\*\*',f'- In Progress: **{c(ip)}**')
sub(r'- Passed: \*\*[\d,]+\*\*',f'- Passed: **{c(pa)}**')
sub(r'- Verified closure coverage: \*\*[\d.]+%\*\* \([\d,]+ / [\d,]+\)',f'- Verified closure coverage: **{pct}%** ({c(cl)} / {c(tot)})')
sub(r'adopted formula: \*\*[\d.]+%\*\* \(\([\d,]+ verified closures',f'adopted formula: **{pct}%** (({c(cl)} verified closures')
ws=[w for w in WAVES if per.get(w)]
parts=[f"{per[w]} {'rows ' if i==0 else ''}from wave {w}" for i,w in enumerate(ws)]
closed_list=', '.join(parts[:-1])+' and '+parts[-1]
entry=f"""## Register B closures, batch 16: rendered CONTROL tests from sweep waves 2 and 11 to 30 — {stamp}

- Last Updated: {stamp}

Sweep waves 2 and 11 to 30 landed on main in #1294 (squash `{sha}`). The wave 2 PR (#1231) and the waves 11 to 24 PR (#1301) were closed in favour of it. Each wave wrote rendered tests for one slice of the CONTROL rows. Each test was then read by two independent readers: one judged how strong the assertions are and whether the behaviour is correct, and the other looked for any way the test could pass without testing anything. A row closes only when both readers found it sound. Every test file a row cites is on main at that commit, and all of #1294's CI checks were green on its final head.

- **Closed ({c(n['close'])}):** {closed_list}. Each row names its test file.
- **Open, held by review ({c(n['hold'])}):** a test covers the control, but at least one reader did not find it sound. Each row keeps the readers' reasons.
- **Open, defect found ({c(n['defects'])}):** the test exercises the control and found a real product defect. Each row records the defect. Many of these defects are already fixed in the same waves; a row closes only once its fix is reviewed.
- **Not in this entry ({skipped['deferred']+skipped['gone']} rows, {skipped_closed} of them sound):** {skipped['deferred']} rows cite the tests of twelve components that #1294 held back because other PRs rewrote them (command bar, upgrade modal, services hub and category, onboarding wizard, profile nudge, insight hero, family record actions, guardian number form, selected plan review, weekly briefing, sidebar) or of the assistant orb, whose sheet #1325 removed. {skipped['gone']} more names the sidebar lock button that #1325 removed with the plan tiers; its two test cases went with it, and the sidebar nav and account card tests were updated for the new shell after their review. These rows are unchanged here. The held-back tests are rewritten for the new components in the follow-up PR.
- Counts after this change: {c(cl)} of {c(tot)} closed ({pct}%): {c(pa)} PASS and {c(fp)} FIXED + PASS. {c(ip)} rows are in progress, {c(bl)} blocked and {c(ns)} not started.
"""
head='# Final Production Audit\n\n'
assert s.startswith(head)
s=head+entry+'\n'+s[len(head):]
open(path,'w',encoding='utf-8').write(s)
print(n,per,skipped,'sound skipped',skipped_closed,'rows another lane had touched',overlaid,out.strip())
