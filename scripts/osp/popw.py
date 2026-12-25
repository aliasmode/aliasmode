import sys, json, pathlib, tempfile
import os; sys.path.insert(0, os.environ['CR']+'/tests'); sys.path.insert(0, os.environ['CR']+'/python')
import harness
from playwright.sync_api import sync_playwright
binary = sys.argv[1]
import http.server, threading
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('content-type','text/html'); self.end_headers(); self.wfile.write(b'<!doctype html><title>x</title><body></body>')
    def log_message(self,*a): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=s.serve_forever,daemon=True).start(); origin='http://127.0.0.1:%d'%s.server_port
J="[screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight, screen.availLeft, screen.availTop, screen.width, screen.height, devicePixelRatio]"
with sync_playwright() as p:
  for hl in (True, False):
    for system in ('stock','windows','macos','linux'):
        for extra in ([], ['--window-size=800,500'], ['--window-size=800,500','--window-position=60,60'], ['--window-size=1200,700','--window-position=200,100']):
            c=p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=os.environ['STOCK'] if system=='stock' else binary, headless=hl, no_viewport=True, args=[*([] if system=='stock' else harness.switches(harness.Launch(system,'42'))), *extra, '--force-device-scale-factor=1'])
            pg=c.pages[0]; pg.goto(origin); pg.wait_for_timeout(600); a=pg.evaluate(J)
            cdp=c.new_cdp_session(pg); w=cdp.send('Browser.getWindowForTarget')
            with c.expect_page() as op: cdp.send('Target.createTarget',{'url':origin,'newWindow':True})
            op.value.wait_for_timeout(500); b=op.value.evaluate(J)
            print('headless' if hl else 'headed', system, extra, 'first', a, 'cdp', w['bounds'], 'second', b[:6]); c.close()
