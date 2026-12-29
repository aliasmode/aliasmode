# python fffiles.py <firefox> <names.txt> [config.json]: the type that a page reads for a file of each name, over Marionette
import json, os, socket, subprocess, sys, tempfile, time, shutil, threading, http.server
exe, names, *cfg = sys.argv[1:]; names = ['a.' + x for x in open(names).read().split()]
d = tempfile.mkdtemp(prefix='osp-'); f = os.path.join(d, 'files'); os.makedirs(f); prof = os.path.join(d, 'p'); os.makedirs(prof)
for n in names: open(os.path.join(f, n), 'w').write('x')
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self): self.send_response(200); self.send_header('content-type', 'text/html'); self.end_headers(); self.wfile.write(b'<!doctype html><title>x</title><input type=file multiple>')
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=s.serve_forever, daemon=True).start()
k = socket.socket(); k.bind(('127.0.0.1', 0)); port = k.getsockname()[1]; k.close()
prefs = {'marionette.port': port, 'browser.shell.checkDefaultBrowser': False, 'datareporting.policy.dataSubmissionEnabled': False, 'browser.aboutwelcome.enabled': False}
open(os.path.join(prof, 'user.js'), 'w').write('\n'.join('user_pref(%s,%s);' % (json.dumps(a), json.dumps(b)) for a, b in prefs.items()))
env = dict(os.environ)
if cfg: env['CAMOU_CONFIG_1'] = open(cfg[0]).read()
p = subprocess.Popen([exe, '--headless', '-marionette', '--no-remote', '--profile', prof], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for i in range(120):
        try: c = socket.create_connection(('127.0.0.1', port), 2); break
        except OSError: time.sleep(.5)
    c.settimeout(60)
    def rd():
        n = b''
        while True:
            x = c.recv(1)
            if x == b':': break
            n += x
        n = int(n); b = b''
        while len(b) < n: b += c.recv(n - len(b))
        return json.loads(b)
    rd(); i = 0
    def cmd(name, params):
        global i; i += 1; m = json.dumps([0, i, name, params]).encode(); c.sendall(b'%d:%s' % (len(m), m)); r = rd()
        if r[2]: print(name, str(r[2])[:300], file=sys.stderr)
        return r[3]
    cmd('WebDriver:NewSession', {'capabilities': {}}); cmd('WebDriver:Navigate', {'url': 'http://127.0.0.1:%d/' % s.server_port})
    e = cmd('WebDriver:FindElement', {'using': 'css selector', 'value': 'input'})['value']; e = list(e.values())[0]
    cmd('WebDriver:ElementSendKeys', {'id': e, 'text': '\n'.join(os.path.join(f, n) for n in names)})
    v = cmd('WebDriver:ExecuteScript', {'script': "return JSON.stringify(Object.fromEntries([...document.querySelector('input').files].map(f=>[f.name.slice(2),f.type])))", 'args': []}); print(v['value'])
    cmd('Marionette:Quit', {'flags': ['eForceQuit']})
finally:
    time.sleep(1); p.kill(); time.sleep(.5); shutil.rmtree(d, ignore_errors=True)
