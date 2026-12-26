# cmp2.py <folder>: a language set for the process against a Mac in that language
import os, sys
sys.argv = [sys.argv[0], sys.argv[1]]; src = open(os.path.join(os.path.dirname(__file__), "cmp.py"), encoding="utf-8").read().split("names = sorted")[0]; exec(src)
for n in sorted(os.listdir(sys.argv[1])):
    if n.startswith("en.volatile-") and not n.endswith(".err"):
        l = n[len("en.volatile-"):]; show(n, load(l + ".implicit"), l + ".implicit"); show(l + ".implicit", load("en.implicit"), "en.implicit")
