# popnow.py <ours exe|-> [systems]: what a page reads of a new tab or pop-up in the same moment, stock (env STOCK) and ours
import sys, os, tempfile, http.server, threading
sys.path.insert(0, os.environ['CR']+'/tests'); sys.path.insert(0, os.environ['CR']+'/python')
import harness
from playwright.sync_api import sync_playwright
ours = sys.argv[1]; systems = (sys.argv[2] if len(sys.argv) > 2 else 'stock,windows,macos,linux').split(',')
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('content-type','text/html'); self.end_headers(); self.wfile.write(b'<!doctype html><title>x</title><body></body>')
    def log_message(self,*a): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=s.serve_forever,daemon=True).start(); origin='http://127.0.0.1:%d'%s.server_port
OPEN="""(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms)),w=window.open(%s),g=()=>{try{return [w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.innerWidth,w.innerHeight].join(' ')}catch(e){return e.name}};const out=[g()];await s(0);out.push(g());await s(30);out.push(g());await s(700);out.push(g());w.close();return out})()"""
def ev(cdp,x):
    r=cdp.send('Runtime.evaluate',{'expression':x,'userGesture':True,'awaitPromise':True,'returnByValue':True})
    return r['result'].get('value', r.get('exceptionDetails',{}).get('exception',{}).get('description','?')[:90])
with sync_playwright() as p:
  for hl in (False,) if os.environ.get('HEADED') else (False, True):
    for system in systems:
        flags=[] if system=='stock' else harness.switches(harness.Launch(system,os.environ.get('SEED','42')))
        c=p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=os.environ['STOCK'] if system=='stock' else ours, headless=hl, no_viewport=True, args=[*flags, *([] if system=='stock' else ['--window-size=900,600','--window-position=40,40']),*([] if os.environ.get('OWNSCALE') else ['--force-device-scale-factor=1'])])
        pg=c.pages[0]; pg.goto(origin); pg.wait_for_timeout(600); cdp=c.new_cdp_session(pg); name=('headless' if hl else 'headed')+' '+system
        print(name,'opener',ev(cdp,'[screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight,screen.width,screen.height,screen.availWidth,screen.availHeight,devicePixelRatio].join(" ")'),flush=True)
        for o in ("'about:blank'","'/x'","'/x','','width=420,height=320'","'about:blank','','width=420,height=320'","'/x','','width=420,height=320,left=100,top=120'","'/x','','popup'","'/x','','left=100,top=120'"):
            print(name,'open(',o,')',ev(cdp,OPEN%o),flush=True); pg.wait_for_timeout(300)
        c.close()
