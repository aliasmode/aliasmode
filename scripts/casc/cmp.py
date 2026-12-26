# cmp.py <folder>: every setting against the English Mac's own picks
import collections, os, sys
def load(name):
    rows = {}
    for line in open(os.path.join(sys.argv[1], name), encoding="utf-8"):
        *base, c, font = line.rstrip("\n").split(" "); rows[" ".join(base), int(c, 16)] = font
    return rows
def show(name, x, to):
    y = load(name); d = [k for k in x if x[k] != y.get(k)]
    emoji = [k for k in d if "Emoji" in x[k] or "Emoji" in (y.get(k) or "")]
    print(f"{name} against {to}: {len(x)} picks, {len(d)} differ, {len(emoji)} of them emoji")
    groups = collections.defaultdict(list)
    for k in d:
        if k not in emoji: groups[k[0], x[k], y.get(k)].append(k[1])
    for (base, one, two), cs in sorted(groups.items(), key=lambda i: -len(i[1]))[:6]:
        print(f"    {base}: {one} -> {two}: {len(cs)}, as {' '.join('%x' % c for c in cs[:4])}")
names = sorted(n for n in os.listdir(sys.argv[1]) if "." in n and not n.endswith((".txt", ".err")))
en = load("en.implicit")
for n in names:
    if n != "en.implicit" and not n.split(".", 1)[1].startswith("volatile-zh"): show(n, en, "en.implicit")
tw = load("tw.implicit")
for n in names:
    if n.split(".", 1)[1].startswith("volatile-zh"): show(n, tw, "tw.implicit")
