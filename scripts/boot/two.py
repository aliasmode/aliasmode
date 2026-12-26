# two.py <folder>: clocks whose origin is the same in two starts of a browser (<browser>-<who>-1.json and -2.json), and in two profiles
import glob, json, sys, datetime
UNITS = {"s": 1e3, "ms": 1.0, "us": 1e-3, "ns": 1e-6}
def load(p):
    try: d = json.load(open(p))
    except Exception: return None
    d = d.get("light") or d.get("boot") or d; return d if "raw" in d else None
def origins(d): return {(k, u): w - v * m for k, (v, w) in d["raw"].items() for u, m in UNITS.items()}
def common(x, y):
    a, b = origins(x), origins(y)
    # not the start of 1970 (the time of day) and not "now" (a small number)
    return {k: (a[k], b[k]) for k in a if k in b and abs(a[k] - b[k]) < 400 and a[k] > 86400e3 * 400 and x["raw"][k[0]][1] - a[k] > 2000}
day = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%m-%d %H:%M:%S.%f")[:-3]
first = {}
for a in sorted(glob.glob(sys.argv[1] + "/*-1.json")):
    name = a.split("/")[-1][:-7]; x, y = load(a), load(a.replace("-1.json", "-2.json"))
    if not x or not y: print("==", name, "no result"); continue
    c = common(x, y); print("==", name, "numbers", len(x["raw"]), "| clocks with a fixed origin:", len(c), "| not run:", {k: v[:60] for k, v in {**x["errors"], **y["errors"]}.items()})
    for (k, u), (p, q) in sorted(c.items()): print(f"    {k} ({u}): counts from {day(p)} and {day(q)}")
