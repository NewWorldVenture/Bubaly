import json,re,sys
path=sys.argv[1]; pr=sys.argv[2]; sha=sys.argv[3]
v=json.load(open('/tmp/claude-0/s/151868435629/scratchpad/final-verdicts.json'))
close={i:f for i,f in v['close']}; hold=v['hold']
out=[];nc=nh=0
for line in open(path):
    m=re.match(r'\| ((?:ACTION|API|JOB)-[0-9A-F]{12}) \|',line)
    if m and (m.group(1) in close or m.group(1) in hold):
        cells=line.rstrip('\n').split(' | ')
        i=m.group(1)
        if i in close and cells[3].strip()!='✅ PASS':
            cells[3]='✅ PASS'
            cells[5]=f'Call-level test {close[i]} (landed in #{pr} at main {sha[:9]}) passes whole in UTC, America/Los_Angeles and Asia/Tokyo; two independent readers (assertion strength and correct behaviour; no empty-green path) both found it sound on 2026-12-18'
            nc+=1
        elif i in hold:
            h=hold[i]; r=[]
            for k in 'AB':
                if h[k]['verdict']!='sound': r.append(('assertion reader: ' if k=='A' else 'empty-green reader: ')+h[k]['reason'].replace('|','/'))
            note=' Held open 2026-12-18 after the two-reader review of '+h['file']+': '+' '.join(r)
            cells[-1]=cells[-1].rstrip(' |')+note+' |' if cells[-1].endswith('|') else cells[-1]+note
            nh+=1
        line=' | '.join(cells)+'\n'
    out.append(line)
open(path,'w').writelines(out); print('closed',nc,'held',nh)
