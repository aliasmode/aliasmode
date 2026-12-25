# touch.py <out folder> name=exe[|flag…] … : what a page reads about pointers with and without a (synthetic) touch screen
import ctypes, json, os, subprocess, sys, tempfile, time, urllib.request
from ctypes import wintypes
import websocket
user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.CreateSyntheticPointerDevice.argtypes = [wintypes.DWORD, wintypes.ULONG, wintypes.DWORD]; user32.CreateSyntheticPointerDevice.restype = wintypes.HANDLE
metrics = lambda: ("digitizer", hex(user32.GetSystemMetrics(94)), "touches", user32.GetSystemMetrics(95), "mouse", user32.GetSystemMetrics(19))
READ = """JSON.stringify({points: navigator.maxTouchPoints, start: 'ontouchstart' in window, TouchEvent: typeof TouchEvent,
  any: ['none','coarse','fine'].filter((v) => matchMedia(`(any-pointer: ${v})`).matches).join('+'), primary: ['none','coarse','fine'].filter((v) => matchMedia(`(pointer: ${v})`).matches).join('+'),
  anyHover: ['none','hover'].filter((v) => matchMedia(`(any-hover: ${v})`).matches).join('+'), hover: ['none','hover'].filter((v) => matchMedia(`(hover: ${v})`).matches).join('+'), platform: navigator.platform})"""
def ask(exe, flags, n):
    d = tempfile.mkdtemp(prefix="touch-"); port = 31000 + n
    p = subprocess.Popen([exe, f"--user-data-dir={d}", "--no-first-run", "--no-default-browser-check", f"--remote-debugging-port={port}", "--remote-allow-origins=*", *flags, "about:blank"])
    try:
        for _ in range(60):
            time.sleep(0.5)
            try: t = [x for x in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list")) if x["type"] == "page"][0]; break
            except Exception: pass
        ws = websocket.create_connection(t["webSocketDebuggerUrl"]); time.sleep(1.5)
        ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {"expression": READ, "returnByValue": True}}))
        while True:
            m = json.loads(ws.recv())
            if m.get("id") == 1: return m["result"]["result"].get("value")
    finally: subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
runs = [(a.split("=", 1)[0], a.split("=", 1)[1].split("|")) for a in sys.argv[1:]]; n = 0
print("without", *metrics(), flush=True)
for name, (exe, *flags) in runs: n += 1; print("  ", name.ljust(16), ask(exe, flags, n), flush=True)
device = user32.CreateSyntheticPointerDevice(2, 10, 1); time.sleep(1); print("with", bool(device), ctypes.get_last_error(), *metrics(), flush=True)
if not user32.GetSystemMetrics(95): print("injection", user32.InitializeTouchInjection(10, 1), *metrics(), flush=True)
for name, (exe, *flags) in runs: n += 1; print("  ", name.ljust(16), ask(exe, flags, n), flush=True)
