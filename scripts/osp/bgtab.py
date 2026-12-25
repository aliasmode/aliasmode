# bgtab.py <ours exe|-> [systems]: window numbers that a page reads in a tab nobody has looked at yet
import sys, os, tempfile, http.server, threading
sys.path.insert(0, os.environ['CR']+'/tests'); sys.path.insert(0, os.environ['CR']+'/python')
import harness
from playwright.sync_api import sync_playwright
ours = sys.argv[1]; systems = (sys.argv[2] if len(sys.argv) > 2 else 'stock,windows,macos,linux').split(',')
J='[screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight].join(" ")'; seen={}
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if '?' in self.path: seen.setdefault(self.path.split('?')[0],[]).append(self.path.split('?')[1].replace('%20',' ').replace('+',' '))
        self.send_response(200); self.send_header('content-type','text/html'); self.end_headers()
        self.wfile.write(b'<!doctype html><title>x</title><body><a href="/click" target=_blank style="position:absolute;left:20px;top:20px;width:200px;height:60px;background:#ccc">link</a><script>const g=()=>'+J.encode()+b';if(location.pathname!="/"&&!location.search){const a=[document.visibilityState,g()];const s=()=>fetch(location.pathname+"-r?"+encodeURIComponent(a.join(" | ")).replace(/%7C/g,"|"));setTimeout(()=>{a.push(g());s()},900)}</script></body>')
    def log_message(self,*a): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=s.serve_forever,daemon=True).start(); origin='http://127.0.0.1:%d'%s.server_port
with sync_playwright() as p:
  for hl in (False,) if os.environ.get('HEADED') else (False, True):
    for system in systems:
        seen.clear()
        flags=[] if system=='stock' else harness.switches(harness.Launch(system,os.environ.get('SEED','42')))
        c=p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=os.environ['STOCK'] if system=='stock' else ours, headless=hl, no_viewport=True, args=[*flags, *([] if system=='stock' else ['--window-size=900,600','--window-position=40,40']),*([] if os.environ.get('OWNSCALE') else ['--force-device-scale-factor=1'])])
        pg=c.pages[0]; pg.goto(origin); pg.wait_for_timeout(600); cdp=c.new_cdp_session(pg); name=('headless' if hl else 'headed')+' '+system
        print(name,'opener',pg.evaluate(J),flush=True)
        with c.expect_page() as op: cdp.send('Target.createTarget',{'url':origin+'/behind','background':True})
        b=op.value; b.wait_for_timeout(1500)
        with c.expect_page() as op: pg.mouse.click(60,40,button='middle')
        m=op.value; m.wait_for_timeout(1500)
        print(name,'behind',seen.get('/behind-r'),'| middle click',seen.get('/click-r'),flush=True)
        b.bring_to_front(); b.wait_for_timeout(400); r=[b.evaluate(J)]; pg.bring_to_front(); pg.wait_for_timeout(400); r.append(b.evaluate(J)); print(name,'shown, hidden again',r,'opener',pg.evaluate(J),flush=True)
        c.close()
