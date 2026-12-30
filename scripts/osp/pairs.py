"""pairs.py <result.json>…: how far apart the times of two events of one act are, per browser: the same, on a grid, or free."""
import json, sys, collections
PAIRS = [('keydown','keypress'),('keydown','beforeinput'),('keydown','input'),('keypress','beforeinput'),('beforeinput','input'),('keydown','copy'),('keydown','paste'),('keydown','selectionchange'),('keydown','scroll'),
         ('pointerdown','mousedown'),('pointerup','mouseup'),('mouseup','click'),('click','dblclick'),('mouseup','auxclick'),('pointerdown','contextmenu'),('mousedown','contextmenu'),('mouseup','contextmenu'),('pointermove','mousemove'),
         ('mousedown','selectstart'),('mousedown','focus'),('mousedown','focusin'),('wheel','scroll'),('pointerover','pointermove'),('mouseover','mousemove'),('pointermove','dragstart'),('mousedown','dragstart'),('pointerdown','gotpointercapture'),('pointerup','lostpointercapture')]
cols = []
for f in sys.argv[1:]:
    d = json.load(open(f, encoding='utf-8')); got = collections.defaultdict(list); all_ts = collections.defaultdict(list)
    for name, evs in d.get('seen', {}).items():
        if name.endswith('~path'): continue
        for i, e in enumerate(evs):
            if 'ts' in e: all_ts[e['t']].append(e['ts'])
        for a, b in PAIRS:
            # the nearest a before each b in the same step
            for i, e in enumerate(evs):
                if e.get('t') != b or 'ts' not in e: continue
                for j in range(i - 1, -1, -1):
                    if evs[j].get('t') == a: got[(a, b)].append(round(e['ts'] - evs[j]['ts'], 2)); break
    cols.append((f, got))
def show(v):
    if not v: return '-'
    same = sum(abs(x) < 0.011 for x in v); rest = sorted(x for x in v if abs(x) >= 0.011)
    return f"{same}/{len(v)} same" + (f" rest {rest[0]:g}…{rest[-1]:g} med {rest[len(rest)//2]:g}" if rest else '')
names = [f.split('/')[-2] + '/' + f.split('/')[-1][:-5] if '/' in f else f for f, _ in cols]
print(' ' * 28 + ' | '.join(n[-34:].ljust(38) for n in names))
for p in PAIRS:
    if any(g.get(p) for _, g in cols): print(f"{p[0]}->{p[1]}".ljust(28) + ' | '.join(show(g.get(p, [])).ljust(38) for _, g in cols))
