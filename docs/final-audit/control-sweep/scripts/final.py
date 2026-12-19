import json,sys
S=sys.argv[1]; w=sys.argv[2]; D=f'{S}/wave{w}'
close=[];hold=[]
for k in range(4):
    items=json.load(open(f'{D}/rev-{k}.json'))
    A=json.load(open(f'{D}/verdict-{k}-A.json'));B=json.load(open(f'{D}/verdict-{k}-B.json'))
    for it in items:
        for c in it['controls']:
            i=c['id'];a=A.get(i);b=B.get(i)
            assert a and b, i
            if a['verdict']=='sound' and b['verdict']=='sound': close.append([i,it['test']])
            else: hold.append([i,{'test':it['test'],'A':a,'B':b}])
non=json.load(open(f'{D}/noncovered.json'))
defects=[[i,v] for i,v in non.items() if v['status']=='defect']
json.dump({'close':close,'hold':hold,'defects':defects},open(f'{D}/final-w{w}.json','w'),indent=1)
print(len(close),len(hold),len(defects),'unmapped/not-ex:',sum(1 for v in non.values() if v['status']!='defect'))
