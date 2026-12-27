# crfw.py <chrome> <case>: one browser start with one page action; the PowerShell part counts what Windows' firewall asks. Cases: start | call | callproxy | calltwice
import sys, time, socket, threading, http.server, socketserver, os
from playwright.sync_api import sync_playwright
exe, case = sys.argv[1:3]; ours = os.environ.get("OURS") == "1"
class P(http.server.BaseHTTPRequestHandler):
    def do_GET(s): b = b"<!doctype html><title>x</title>hello"; s.send_response(200); s.send_header("Content-Type", "text/html"); s.send_header("Content-Length", str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_CONNECT(s): s.send_response(502); s.end_headers()
    def log_message(s, *a): pass
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
web = T(("127.0.0.1", 0), P); threading.Thread(target=web.serve_forever, daemon=True).start()
G = """async () => { const pc = new RTCPeerConnection({iceServers: []}); const p = []; const done = new Promise(r => { pc.onicecandidate = e => { if (!e.candidate) return r(); p.push(e.candidate.candidate.split(' ').slice(4, 6).join(':').replace(/^[0-9a-f-]{36}/, 'name')); }; setTimeout(r, 8000); }); pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer()); await done; pc.close(); return p.join(','); }"""
args = ["--no-sandbox"] + (["--fingerprint=42", "--fingerprint-platform=windows", "--fingerprint-gpu-host"] if ours else [])
if case == "callproxy": args += [f"--proxy-server=http://127.0.0.1:{web.server_port}"] + (["--fingerprint-webrtc-ip=203.0.113.9"] if ours else [])
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=exe, headless=False, args=args); g = b.new_page()
    g.goto("http://page.example/" if case == "callproxy" else f"http://127.0.0.1:{web.server_port}/"); r = "-"
    if case != "start": r = g.evaluate(G)
    if case == "calltwice": r += " | " + g.evaluate(G)
    time.sleep(4); print("page:", r); b.close()
