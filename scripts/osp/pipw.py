# pipw.py <ours exe|-> [systems] : sizes of picture-in-picture windows, stock (env STOCK) and ours with the claims
import sys, os, json, tempfile, http.server, threading, pathlib
sys.path.insert(0, os.environ['CR']+'/tests'); sys.path.insert(0, os.environ['CR']+'/python')
import harness
from playwright.sync_api import sync_playwright
ours = sys.argv[1]; systems = (sys.argv[2] if len(sys.argv) > 2 else 'stock,windows,macos,linux').split(',')
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('content-type','text/html'); self.end_headers(); self.wfile.write(b'<!doctype html><title>x</title><body></body>')
    def log_message(self,*a): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=s.serve_forever,daemon=True).start(); origin='http://127.0.0.1:%d'%s.server_port
OPEN="""(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms)),p=await documentPictureInPicture.requestWindow(%s),g=()=>[p.screenX,p.screenY,p.outerWidth,p.outerHeight,p.innerWidth,p.innerHeight];globalThis._p=p;globalThis._g=g;const a=g();await w(700);return [a,g()]})()"""
MOVE="""(async()=>{let e='';try{_p.%s}catch(x){e=x.name}await new Promise(r=>setTimeout(r,500));return e||_g()})()"""
VIDEO="""(async()=>{const c=document.createElement('canvas');c.width=%d;c.height=%d;const x=c.getContext('2d');setInterval(()=>{x.fillRect(0,0,9,9)},50);const v=document.createElement('video');v.muted=true;v.srcObject=c.captureStream();document.body.append(v);await v.play();const w=await v.requestPictureInPicture(),a=[w.width,w.height];await new Promise(r=>setTimeout(r,700));const b=[w.width,w.height];await document.exitPictureInPicture();v.remove();return [a,b]})()"""
def ev(cdp,x):
    r=cdp.send('Runtime.evaluate',{'expression':x,'userGesture':True,'awaitPromise':True,'returnByValue':True})
    return r['result'].get('value', r.get('exceptionDetails',{}).get('exception',{}).get('description','?')[:90])
with sync_playwright() as p:
  for hl in (False,) if os.environ.get('HEADED') else (False, True):
    for system in systems:
        for scale in os.environ.get('SCALES','1').split(','):
            flags=[] if system.startswith('stock') else harness.switches(harness.Launch(system,os.environ.get('SEED','42')))
            c=p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=os.environ['STOCK'] if system=='stock' else ours, headless=hl, no_viewport=True, args=[*flags, *([] if system.startswith('stock') else ['--window-size=900,600','--window-position=40,40']),*([] if scale=='own' else ['--force-device-scale-factor='+scale])])
            pg=c.pages[0]; pg.goto(origin); pg.wait_for_timeout(600); cdp=c.new_cdp_session(pg); name=('headless' if hl else 'headed')+' '+system+' x'+scale
            print(name,'opener',ev(cdp,'[screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight,screen.width,screen.height,screen.availWidth,screen.availHeight,devicePixelRatio]'),flush=True)
            for o in ('{width:320,height:240}','{width:501,height:403}','{}','{}','{width:320,height:240,preferInitialWindowPlacement:true}','{width:100,height:60}','{width:3000,height:3000}'):
                r=[ev(cdp,OPEN%o)]
                if o=='{width:501,height:403}': r+=[(m,ev(cdp,MOVE%m)) for m in ('resizeBy(50,30)','resizeTo(480,360)','resizeTo(9999,9999)','resizeTo(10,10)','moveBy(-30,-20)')]
                print(name,o,*r,flush=True); ev(cdp,'_p.close()'); pg.wait_for_timeout(400)
            for w,h in ((640,360),(360,640),(500,500)): print(name,'video',w,h,ev(cdp,VIDEO%(w,h)),flush=True); pg.wait_for_timeout(400)
            c.close()
