# ext3.py <out dir> <times> <name>=<program>[;<flag>…] …: which step of an extension that reads the computer gives no answer
import json, os, secrets, shutil, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
out, times, who = sys.argv[1], int(sys.argv[2]), [a.split("=", 1) for a in sys.argv[3:]]; said = []
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        said.append((time.time(), "GET " + self.path[:40])); self.send_response(200); self.send_header("content-type", "text/html"); self.send_header("cache-control", "no-store"); self.end_headers(); self.wfile.write(b"<!doctype html><title>x</title><body>x")
    def do_POST(self):
        said.append((time.time(), self.rfile.read(int(self.headers.get("content-length") or 0)).decode()[:300])); self.send_response(200); self.send_header("access-control-allow-origin", "*"); self.end_headers()
server = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=server.serve_forever, daemon=True).start(); origin = f"http://127.0.0.1:{server.server_port}"
WORKER = """
const O = "%s", say = (t) => fetch(O + "/say", {method: "POST", body: "worker " + t}).catch(() => {});
say("starts");
chrome.tabs.query({}, (tabs) => { say("tabs " + tabs.map((t) => t.url).join(" ").slice(0, 80) + " " + (chrome.runtime.lastError?.message ?? "")); tabs.forEach((tab) => chrome.tabs.reload(tab.id)); });
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  say("message " + message);
  const calls = {platform: () => chrome.runtime.getPlatformInfo(), cpu: () => chrome.system.cpu.getInfo(), memory: () => chrome.system.memory.getInfo()};
  Promise.all(Object.entries(calls).map(async ([name, call]) => { const t = performance.now(); try { const v = await call(); say(name + " ok " + Math.round(performance.now() - t) + " ms " + JSON.stringify(v).slice(0, 160)); return v; } catch (e) { say(name + " ERROR " + e); return String(e); } })).then((v) => answer(v.length));
  return true; });
""" % origin
PAGE = """const say = (t) => fetch("/say", {method: "POST", body: "page " + t}); say("content script ran " + navigator.hardwareConcurrency + " " + navigator.cpuPerformance);
const gl = document.createElement("canvas").getContext("webgl"); say("webgl " + (gl ? gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL) : "none"));
const ask = () => chrome.runtime.sendMessage("read").catch((e) => { say("no worker: " + e); return new Promise((done) => setTimeout(done, 100)).then(ask); }); ask().then((v) => say("DONE " + JSON.stringify(v)));"""
def run(exe, flags):
    folder = tempfile.mkdtemp(prefix="ext-"); data = tempfile.mkdtemp(prefix="extdata-")
    open(folder + "/background.js", "w").write(WORKER); open(folder + "/page.js", "w").write(PAGE)
    json.dump({"manifest_version": 3, "name": "computer", "version": "1.0", "permissions": ["system.cpu", "system.memory"], "host_permissions": ["http://127.0.0.1/*"], "background": {"service_worker": "background.js"}, "content_scripts": [{"matches": ["http://127.0.0.1/*"], "js": ["page.js"]}]}, open(folder + "/manifest.json", "w"))
    said.clear(); start = time.time(); log = open(data + ".log", "wb")
    p = subprocess.Popen([exe, f"--user-data-dir={data}", "--no-first-run", "--no-default-browser-check", "--headless=new", "--enable-logging=stderr", *(["--use-mock-keychain"] if sys.platform == "darwin" else []), *(["--no-sandbox"] if sys.platform.startswith("linux") else []), *flags, f"--load-extension={folder}", origin + "/frame.html"], stdout=log, stderr=log)
    while time.time() - start < 20 and not any(b.startswith("page DONE") for _, b in said): time.sleep(0.1)
    time.sleep(0.2); code = p.poll(); p.terminate()
    try: p.wait(15)
    except subprocess.TimeoutExpired: p.kill()
    errors = [l for l in open(data + ".log", errors="replace").read().split("\n") if "ERROR" in l or "FATAL" in l or "extension" in l.lower()][:6]
    shutil.rmtree(folder, True); shutil.rmtree(data, True); return {"exit": code, "said": [[round(t - start, 2), b] for t, b in said], "errors": errors}
all_ = []
for i in range(times):
    for name, spec in who:
        exe, *flags = spec.split(";"); r = run(exe, flags); all_.append([name, r]); done = any(b.startswith("page DONE") for _, b in r["said"])
        print(f"{'ok  ' if done else 'NONE'} {name} exit {r['exit']}", flush=True)
        if not done or i == 0:
            for t, b in r["said"]: print(f"      {t:6.2f} {b[:230]}")
            for l in r["errors"]: print("      log", l[:220])
json.dump(all_, open(f"{out}/ext3.json", "w"))
