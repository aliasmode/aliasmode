# bare.py <label> <firefox exe> <prefs.json> <out dir>: opens Firefox as the app does (CAMOU_CONFIG, CAMOU_PREFS), then looks at its taskbar button (bar.py) and at the Start menu
import glob, http.server, json, os, subprocess, sys, tempfile, threading, time
label, exe, prefs, out = sys.argv[1:]; here = os.path.dirname(os.path.abspath(__file__))


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self): self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(b"<!doctype html><title>7 \xc2\xb7 Shop</title><h1>Shop</h1>")


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=server.serve_forever, daemon=True).start()
folder = tempfile.mkdtemp(prefix="bare-"); text = json.dumps(json.load(open(prefs))); env = {**os.environ, "CAMOU_CONFIG_1": "{}"}
for i in range(0, len(text), 2047): env[f"CAMOU_PREFS_{i // 2047 + 1}"] = text[i:i + 2047]
child = subprocess.Popen([exe, "-profile", folder, "-no-remote", f"http://127.0.0.1:{server.server_port}/"], env=env)
out = os.path.join(out, label); os.makedirs(out, exist_ok=True)
subprocess.run([sys.executable, os.path.join(here, "../bar/bar.py"), "ff", exe, out, "150"], env={**os.environ, "TURNS": "as it is"}, timeout=420, stdout=open(f"{out}/bar.log", "w"), stderr=subprocess.STDOUT)
menu = [p for r in (os.environ["APPDATA"], os.environ["PROGRAMDATA"]) for p in glob.glob(r + r"\Microsoft\Windows\Start Menu\**\*.lnk", recursive=True) if "AliasMode" in p]
print(label, "entries in the Start menu:", [os.path.basename(p) for p in menu], flush=True)
for p in menu: os.remove(p)
subprocess.run(["taskkill", "/F", "/T", "/PID", str(child.pid)], capture_output=True); os._exit(0)
