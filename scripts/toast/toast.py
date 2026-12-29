# toast.py <label> <chrome|firefox> <exe> <out dir> [flags or pref=value …]: does a notification of a page show, does a click on it reach the page, and what does a click start after the browser is closed
import json, os, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import uiautomation as ua
from PIL import ImageGrab
label, kind, exe, out, *more = sys.argv[1:]
exe = os.path.abspath(exe); events = []; order = [""]
PAGE = b"""<!doctype html><title>Shop</title><h1>Shop</h1><script>
const tell = (e) => fetch("/ev?" + e, { method: "POST" });
const show = (n) => { const x = new Notification("AliasMode toast " + n, { body: "body " + n, tag: "t" + n, requireInteraction: true });
  for (const e of ["show", "click", "close", "error"]) x.addEventListener(e, () => tell(n + "-" + e)); window["x" + n] = x; };
tell("page-" + Notification.permission);
(async () => { for (;;) { const o = await (await fetch("/order")).text(); if (o) show(o); await new Promise((r) => setTimeout(r, 500)); } })();
</script>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def answer(self, body, kind="text/html"):
        self.send_response(200); self.send_header("content-type", kind); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/order": o, order[0] = order[0], ""; return self.answer(o.encode(), "text/plain")
        self.answer(PAGE if self.path == "/" else b"")
    def do_POST(self): events.append(self.path.split("?")[1]); self.answer(b"")


server = ThreadingHTTPServer(("127.0.0.1", 8911), H); threading.Thread(target=server.serve_forever, daemon=True).start()
folder = tempfile.mkdtemp(prefix="toast-"); url = "http://127.0.0.1:8911/"; env = dict(os.environ)
if kind == "firefox":
    prefs = {"browser.shell.checkDefaultBrowser": False, "browser.aboutwelcome.enabled": False, "datareporting.policy.dataSubmissionEnabled": False, "termsofuse.bypassNotification": True,
             "permissions.default.desktop-notification": 1, **{k: json.loads(v) for k, v in (m.split("=", 1) for m in more)}}
    open(f"{folder}/user.js", "w").write("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()))
    args = ["-profile", folder, "-no-remote", url]; env["CAMOU_CONFIG_1"] = "{}"
    if os.environ.get("PREFS"):  # as the app gives them
        t = json.dumps(json.load(open(os.environ["PREFS"])))
        for i in range(0, len(t), 2047): env[f"CAMOU_PREFS_{i // 2047 + 1}"] = t[i:i + 2047]
else:
    os.makedirs(f"{folder}/Default")
    json.dump({"profile": {"content_settings": {"exceptions": {"notifications": {"http://127.0.0.1:8911,*": {"setting": 1}}}}}}, open(f"{folder}/Default/Preferences", "w"))
    args = [f"--user-data-dir={folder}", "--no-first-run", "--no-default-browser-check", *more, url]


def procs():
    q = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress"
    t = subprocess.run(["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + q], capture_output=True).stdout.decode("utf-8", "replace")
    return {p["ProcessId"]: p["CommandLine"] or "" for p in json.loads(t)
            if p["ExecutablePath"].lower() == exe.lower() and not any(k in (p["CommandLine"] or "") for k in (" --type=", "-contentproc", "crashhelper"))}


def shot(n): ImageGrab.grab().save(f"{out}/{label}-{n}.png")
def say(**k): print(label, json.dumps(k)[:700], flush=True)


def find(text, secs=6):
    end = time.time() + secs
    while time.time() < end:
        for top in ua.GetRootControl().GetChildren():
            if top.ClassName in ("Progman", "WorkerW", "Chrome_WidgetWin_1", "MozillaWindowClass", "ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS"): continue
            for c, _ in ua.WalkControl(top, maxDepth=14):
                if text in (c.Name or ""):
                    b = c.BoundingRectangle
                    if b.right > b.left: return top.ClassName, top.Name, c.ControlTypeName, ((b.left + b.right) // 2, (b.top + b.bottom) // 2)
        time.sleep(0.5)


def started(before, secs):
    end = time.time() + secs; new = {}
    while time.time() < end:
        new.update({p: c for p, c in procs().items() if p not in before}); time.sleep(0.5)
    return new


child = subprocess.Popen([exe, *args], env=env)
end = time.time() + 45
while time.time() < end and not events: time.sleep(0.5)
time.sleep(4); own = procs(); say(events=events, processes=len(own))
order[0] = "one"; time.sleep(5); at = find("AliasMode toast one"); shot("one"); say(shown=bool(at), where=at and at[:3], events=events)
if at:
    ua.Click(*at[3]); new = started(own, 6); shot("one-clicked"); say(click="while the browser runs", events=events, started=[c[-200:] for c in new.values()])
order[0] = "two"; time.sleep(6); shot("two"); say(second=bool(find("AliasMode toast two", 3)), events=events)
for p in own: subprocess.run(["taskkill", "/PID", str(p)], capture_output=True)
time.sleep(8); left = procs()
for p in left: subprocess.run(["taskkill", "/F", "/T", "/PID", str(p)], capture_output=True)
time.sleep(2); say(closed=len(procs()) == 0, killed=len(left)); shot("closed")
for keys in ("{Win}a", "{Win}n"):
    at = find("AliasMode toast two", 2)
    if at: break
    ua.SendKeys(keys); time.sleep(3)
at = find("AliasMode toast", 3); shot("center"); say(center=at and at[:3])
if at:
    ua.Click(*at[3]); new = started({}, 10); shot("center-clicked"); say(click="after the browser is closed", started=[c[-260:] for c in new.values()])
    for p in new: subprocess.run(["taskkill", "/F", "/T", "/PID", str(p)], capture_output=True)
ua.SendKeys("{Esc}"); time.sleep(1); os._exit(0)
