# badge.py <tests folder of the engine> <chrome> <times>: the first window of a Windows persona on this computer, without and with a label and a badge
import sys, json, http.server, threading, subprocess, tempfile, time, shutil
tests, exe, times = sys.argv[1:]; sys.path.insert(0, tests); import harness
LABEL = ["--aliasmode-window-label=Trabajo · #318 —", "--aliasmode-window-badge=318"]
seen = []
PAGE = b"""<!doctype html><title>x</title><script>
const read = () => [screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight, screen.width, screen.height, screen.availTop, devicePixelRatio].join(' '), out = [read()];
onload = () => { out.push(read()); let n = 0; const t = setInterval(() => { out.push(read()); if (++n == 6) { clearInterval(t); fetch('/done', {method: 'POST', body: JSON.stringify(out)}); } }, 250); };
</script><body>x"""
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(PAGE))); self.end_headers(); self.wfile.write(PAGE)
    def do_POST(self): seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))); self.send_response(204); self.end_headers()
    def log_message(self, *_): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
for persona, seed in (("windows", "42"), ("windows", "1337"), ("macos", "42")):
    for i in range(int(times)):
        for name, args in (("plain", []), ("label", LABEL)):
            d = tempfile.mkdtemp(); n = len(seen)
            p = subprocess.Popen([exe, f"--user-data-dir={d}", "--no-first-run", "--no-default-browser-check", *(["--no-sandbox", "--password-store=basic"] if sys.platform == "linux" else []), *harness.switches(harness.Launch(persona, seed, "bare", headed=True, args=args)), f"http://127.0.0.1:{srv.server_port}/"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            for _ in range(300):
                if len(seen) > n: break
                time.sleep(.1)
            print(persona, seed, name, " | ".join(dict.fromkeys(seen[-1])) if len(seen) > n else "no answer", flush=True)
            p.terminate()
            try: p.wait(15)
            except subprocess.TimeoutExpired: p.kill()
            shutil.rmtree(d, ignore_errors=True)
