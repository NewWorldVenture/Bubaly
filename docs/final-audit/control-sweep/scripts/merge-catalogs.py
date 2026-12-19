# Resolve message-catalogue conflicts: main's file, plus this branch's own changes,
# with the branch's new keys in one block away from the end of the file.
import json, subprocess, sys
LOCS = ['de-DE', 'en-US', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT']
def text(ref, p): return subprocess.check_output(['git', 'show', f'{ref}:{p}']).decode('utf8')
pairs = lambda s: json.loads(s, object_pairs_hook=lambda kv: kv)
base_ref = subprocess.check_output(['git', 'merge-base', 'HEAD', 'origin/main']).decode().strip()
anchor = None
for loc in ['en-US'] + [l for l in LOCS if l != 'en-US']:
    p = f'lib/i18n/messages/{loc}.json'
    tt = text('origin/main', p); t = pairs(tt); o = pairs(text('HEAD', p)); b = pairs(text(base_ref, p))
    assert json.dumps(dict(t), indent=2, ensure_ascii=False) + '\n' == tt, (loc, 'main does not round-trip')
    bd, od, td = dict(b), dict(o), dict(t)
    added = [(k, v) for k, v in o if k not in bd]
    changed = {k: v for k, v in o if k in bd and bd[k] != v}
    removed = [k for k in bd if k not in od]
    clash = [k for k in changed if k in td and td[k] != bd[k] and td[k] != changed[k]]
    both = [k for k, v in added if k in td and td[k] != v]
    assert not clash and not both, (loc, clash[:5], both[:5])
    if anchor is None:
        bk = [k for k, _ in b]
        frac = float(sys.argv[1]) if len(sys.argv) > 1 else 0.5
        anchor = bk[int(len(bk) * frac)]
    assert anchor in td and anchor in bd, (loc, anchor)
    out = []
    for k, v in t:
        if k in removed: continue
        out.append((k, changed.get(k, v)))
        if k == anchor:
            out.extend((ak, av) for ak, av in added if ak not in td)
    res = dict(out)
    assert len(res) == len(out), (loc, 'duplicate key')
    assert set(res) == (set(td) | set(od)) - set(removed), loc
    open(p, 'w', encoding='utf8').write(json.dumps(res, indent=2, ensure_ascii=False) + '\n')
    print(loc, 'main', len(t), 'added', len(added), 'changed', len(changed), 'removed', len(removed), '=', len(res), 'anchor', anchor)
