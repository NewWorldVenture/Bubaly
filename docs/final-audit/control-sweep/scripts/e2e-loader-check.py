import re,sys,os
root=sys.argv[1]
for s in ['notes-modal-completion','notes-save-rejection','shopping-list-modal-lifetime','todo-modal-completion']:
    t=open(f'{root}/tests/e2e/{s}.spec.ts').read()
    files=re.findall(r"'((?:components|lib|app)/[^']+\.tsx?)'",t.split('\n')[9] if s.startswith('shopping') else t)
    m=re.search(r"const files=\[([^\]]*)\]",t); files=re.findall(r"'([^']+)'",m.group(1)) if m else files
    D={'@/'+re.sub(r'\.tsx?$','',f) for f in files}|set(re.findall(r"'(@/[^']+)'\s*:",t))
    miss=set()
    for f in files:
        src=open(f'{root}/{f}').read()
        for imp in re.finditer(r"^import\s+(type\s+)?([^;]*?)\s+from\s+'(@/[^']+)'",src,re.M):
            if imp.group(1): continue
            names=imp.group(2)
            if re.fullmatch(r"\{\s*(type\s+\w+\s*,?\s*)+\}",names): continue
            if imp.group(3) not in D: miss.add((imp.group(3),f))
    print(s, sorted(miss) or 'ok')
