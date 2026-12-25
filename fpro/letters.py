# letters.py <dir>: which visits got the same visitor ID (letters only; the ID itself is never printed)
import json, os, re, sys
seen = {}
for n in sorted(f for f in os.listdir(sys.argv[1]) if re.match(r"\d\d-.*\.json$", f)):
    d = json.load(open(os.path.join(sys.argv[1], n), encoding="utf-8")); t = d["text"]
    m = re.search(r"Visitor ID is\s+(\w{20})", t) or re.search(r'visitor_id: "?(\w{20})', t)
    g = lambda k: (re.search("^" + k + ": (.+)$", t, re.M) or [None, ""])[1].replace('"', "")
    letter = "-" if not m else seen.setdefault(m[1], "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[len(seen)])
    print(n[:-5].ljust(26), letter, "| found", g("visitor_found"), "| cores", g("hardware_concurrency"), "mem", g("device_memory"), "fonts", g("font_hash")[:6], "touch", g("max_touch_points"), g("touch_start"), "|", d.get("seen"), d.get("errors") or "", len(t))
