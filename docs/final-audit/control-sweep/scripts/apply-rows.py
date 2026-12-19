import json,sys,re
# usage: apply.py finalaudit.md final.json PR SHA STAMP BATCH TITLE
path,fj,pr,sha,rdate=sys.argv[1:6]
d=json.load(open(fj))
close=dict(d['close']) if isinstance(d['close'],list) else d['close']; hold=dict(d['hold']) if isinstance(d['hold'],list) else d['hold']; defects=dict(d['defects']) if isinstance(d['defects'],list) else d['defects']
def clean(s): return re.sub(r'\s+',' ',str(s).replace('|','/')).strip()
L=open(path,encoding='utf-8').read().split('\n')
n={'close':0,'hold':0,'defect':0}; frm={}
for i,l in enumerate(L):
    if not l.startswith('| CONTROL-'): continue
    c=l.split(' | ')
    rid=c[0][2:]
    if rid in close: kind='close'
    elif rid in defects: kind='defect'
    elif rid in hold: kind='hold'
    else: continue
    frm[c[3]]=frm.get(c[3],0)+1
    if '✅' in c[3] or '🛠' in c[3]: raise SystemExit('already closed '+rid)
    if kind=='close':
        c[3]='✅ PASS'
        c[5]=f"Rendered test {close[rid]} (lands in #{pr} with this entry; branch commit {sha}) renders the real component and exercises this control; it passes whole in UTC, America/Los_Angeles and Asia/Tokyo, and two independent readers (assertion strength and correct behaviour; no empty-green path) both found it sound on {rdate}"
    elif kind=='hold':
        h=hold[rid]; c[3]='🔄 IN PROGRESS'
        rs=[clean(h[k]['reason']) for k in ('A','B') if isinstance(h.get(k),dict) and h[k].get('verdict')!='sound' and h[k].get('reason')]
        c[5]=f"Rendered test {h['test']} (#{pr}, branch commit {sha}) covers this control, but the two-reader review on {rdate} did not find it sound, so the row stays open"
        note='Held by review: '+' / '.join(rs) if rs else 'Held by review.'
        c[-1]=note+' |' if l.rstrip().endswith('|') else note
    else:
        h=defects[rid]; c[3]='🔄 IN PROGRESS'
        c[5]=f"Rendered test {h['test']} (#{pr}, branch commit {sha}) exercises this control and records a defect, so the row stays open"
        note='Defect found: '+clean(h['note'])
        c[-1]=note+' |' if l.rstrip().endswith('|') else note
    n[kind]+=1
    L[i]=' | '.join(c)
print(n,frm, file=sys.stderr)
assert n['close']==len(close) and n['hold']==len(hold) and n['defect']==len(defects),(len(close),len(hold),len(defects))
open(path,'w',encoding='utf-8').write('\n'.join(L))
