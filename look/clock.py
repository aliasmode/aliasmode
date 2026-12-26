# clock.py <cts_runner> <out.json>: the clock of WebGPU as in stock and for two ages of the computer
import ctypes, json, os, subprocess, sys, time
exe, out = sys.argv[1:3]; here = os.path.dirname(os.path.abspath(__file__)); seen = {}
up = ctypes.WinDLL("kernel32").GetTickCount64 if os.name == "nt" else None
if up: up.restype = ctypes.c_uint64
real = lambda: up() * 10**6 if up else time.monotonic_ns()
H = 3600 * 10**9
for name, shown in (("stock", 0), ("5 hours", 5 * H + 123456789), ("70 hours", 70 * H + 987654321), ("4 minutes", 240 * 10**9 + 555555555), ("no computer", 7 * H)):
    env = dict(os.environ); now = real()
    # "no computer": as if this computer had run for 30 days more than its card
    if shown: env["AGE"] = f"{shown},{shown - now - (30 * 24 * H if name == 'no computer' else 0)}"
    r = subprocess.run([exe, os.path.join(here, "clock.js")], env=env, capture_output=True, text=True, timeout=200)
    line = [l for l in r.stdout.splitlines() if l.startswith("RESULT ")]
    if not line: print("::", name, r.returncode, r.stdout[-400:], r.stderr[-1200:]); continue
    d = seen[name] = json.loads(line[0][7:]); d["real"] = now
    if "work" not in d: print(name, "no timestamp-query", d["adapter"], "device", d.get("device"), "errors", d["errors"], "| log", [x[:160] for x in r.stderr.splitlines() if "hader" in x or "rror" in x][:3]); continue
    v = [int(x) for x in d["work"]["values"]]; e = [int(x) for x in d["empty"]["values"]]; l = [int(x) for x in d["later"]["values"]]
    print(f"{name:12} shows {v[0] / H:12.4f} h (computer {now / H:.4f} h) | ordered {v[:-2] == sorted(v[:-2])} span {(v[-3] - v[0]) / 1e6:.3f} ms, {(l[0] - v[0]) / 1e6:.0f} ms in {d['later']['at'] - d['work']['at']} ms | unwritten {v[-2:]} | empty passes {[x if x in (0, 2**64 - 1) else 'ok' for x in e[:2]]} | errors {d['errors']}")
    steps = [b - a for a, b in zip(v[:-2], v[1:-2])]
    print("             rests of 32, 100, 125:", sorted({x % 32 for x in v[:-2]})[:9], sorted({x % 100 for x in v[:-2]})[:9], sorted({x % 125 for x in v[:-2]})[:9], "steps", sorted(set(steps))[:8])
json.dump(seen, open(out, "w"))
