import json,collections,glob,sys
S=sys.argv[1]; cur=int(sys.argv[2]); nxt=cur+1
items=[];non={};st=collections.Counter()
for n in range(12):
    o=json.load(open(f'{S}/wave{cur}/out-{n}.json'))
    cov=[]
    for c in o['controls']:
        st[c['status']]+=1
        if c['status']=='covered': cov.append({'id':c['id'],'it':c.get('it',''),'note':c.get('note','')})
        else: non[c['id']]={'test':o['test'],'status':c['status'],'note':c.get('note','')}
    items.append({'component':o['file'],'test':o['test'],'controls':cov})
print(st)
json.dump(non,open(f'{S}/wave{cur}/noncovered.json','w'),indent=1)
items.sort(key=lambda i:-len(i['controls']))
groups=[[] for _ in range(4)];sz=[0]*4
for it in items:
    k=sz.index(min(sz));groups[k].append(it);sz[k]+=len(it['controls'])
print(sz)
for k,g in enumerate(groups):
    json.dump(g,open(f'{S}/wave{cur}/rev-{k}.json','w'),indent=1)
    for L in 'AB':
        p=open(f'{S}/wave7/revp-{k}-{L}.md').read().replace('/home/user/w7',f'/home/user/w{cur}').replace('wave7',f'wave{cur}')
        open(f'{S}/wave{cur}/revp-{k}-{L}.md','w').write(p)
m=json.load(open(S+'/ctrl-map.json'))
done=set()
for w in range(1,nxt):
    for f in glob.glob(f'{S}/wave{w}/in-*.json'):
        try: done.add(json.load(open(f))['file'])
        except Exception: pass
skip=('find-time','event-detail-modal','reports-toolbar','inbox-module','documents-module','routines-panel','calendar','reminder','messag','fleet','crm','blog','app-lock','files','wallet-dashboard','app-shell')
rest=sorted([k for k in m if k not in done and not any(s in k.lower() for s in skip)],key=lambda k:-len(m[k]))
picked=rest[:12]
tpl=open(S+'/wave9/p-0.md').read()
for i,k in enumerate(picked):
    json.dump({'file':k,'controls':m[k]},open(f'{S}/wave{nxt}/in-{i}.json','w'),indent=1)
    p=tpl.replace('/home/user/w/c0',f'/home/user/w/c{i}').replace('ctrl-sweep-w9-0',f'ctrl-sweep-w{nxt}-{i}').replace('wave9/in-0.json',f'wave{nxt}/in-{i}.json').replace('wave9/out-0.json',f'wave{nxt}/out-{i}.json').replace('from the wave 8 branch',f'from the wave {cur} branch')
    open(f'{S}/wave{nxt}/p-{i}.md','w').write(p)
    print(i,k,len(m[k]))
print(len(rest)-12,'left; done',len(done))
