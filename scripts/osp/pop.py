# pop.py <engine> [headless|window] [claims] [scales]: what a page reads of its popup's frame: a normal one, one larger than the screen, then resized as large as possible
import json,os,sys,tempfile
sys.path.insert(0,os.getcwd())
import harness
from playwright.sync_api import sync_playwright
exe=sys.argv[1]; mode=sys.argv[2] if len(sys.argv)>2 else 'headless'
claims=(sys.argv[3] if len(sys.argv)>3 else 'linux,windows,macos15,macos26,stock').split(','); scales=[float(x) for x in (sys.argv[4] if len(sys.argv)>4 else '1').split(',')]
READ="""() => ({o:[outerWidth,outerHeight],i:[innerWidth,innerHeight],p:[screenX,screenY],s:[screen.width,screen.height,screen.availWidth,screen.availHeight,screen.availLeft,screen.availTop],d:devicePixelRatio})"""
f=lambda v:[v['o'][0]-v['i'][0],v['o'][1]-v['i'][1]]
with sync_playwright() as pw:
    server=harness.ProbeServer()
    for system in claims:
        for scale in scales:
            for size,at in (((500,350),(120,60)),((9999,9999),(0,0))):
                with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
                    try:
                        own=[] if system=='stock' else [*harness.switches(harness.Launch(system.rstrip('0123456789'),'42')),*(['--fingerprint-os-release='+system[5:]] if system[5:].isdigit() else [])]
                        c=pw.chromium.launch_persistent_context(d,executable_path=os.environ.get('CHROME_BIN') if system=='stock' else exe,headless=mode=='headless',no_viewport=True,args=[*own,'--window-size=900,700',*([f'--force-device-scale-factor={scale:g}'] if scale!=1 else [])])
                        page=c.pages[0]; page.goto(f'{server.origin}/frame.html')
                        with page.expect_popup() as opening: page.evaluate(f"()=>void open('frame.html','','popup,width={size[0]},height={size[1]},left={at[0]},top={at[1]}')")
                        pop=opening.value; pop.wait_for_function('outerWidth>0&&innerWidth>0'); page.wait_for_timeout(900)
                        a=pop.evaluate(READ); pop.evaluate('()=>{moveTo(0,0);resizeTo(9999,9999)}'); page.wait_for_timeout(700); b=pop.evaluate(READ); m=page.evaluate(READ)
                        print(system.ljust(8),mode,f'{scale:g}',str(size[0]).ljust(5),'main',f(m),'| popup',f(a),a['o'],'at',a['p'],'| resizeTo(9999)',f(b),b['o'],'at',b['p'],'| avail',a['s'][2:],'ratio',a['d'],flush=True)
                        c.close()
                    except Exception as e: print(system,scale,size,type(e).__name__,str(e)[:160].replace('\n',' '),flush=True)
    server.close()
