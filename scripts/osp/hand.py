"""hand.py <out.json> <chromium|firefox> <program> [flag file | config json | -] [extra flag…]: what a page sees of a REAL hand.
Starts the browser as a person does (no debugger), gives it mouse, wheel and keys by the operating system and keeps
every event the page gets, step by step. Works on Linux (xdotool), Windows (SendInput) and macOS (CGEventPost)."""
import ctypes, http.server, json, os, subprocess, sys, tempfile, threading, time

OUT, ENGINE, PROGRAM, CONF, EXTRA = sys.argv[1], sys.argv[2], sys.argv[3], (sys.argv[4:5] or ['-'])[0], sys.argv[5:]
WIN, MAC = sys.platform == 'win32', sys.platform == 'darwin'

PAGE = r"""<!doctype html><meta charset=utf-8><title>hand</title><style>html,body{margin:0;font:20px/30px Arial}#top{position:fixed;inset:0;background:#fff}
textarea{box-sizing:border-box;width:100%;height:100%;font:20px/30px Arial;border:0;resize:none}</style><body><div id=long></div><script>
const LOCKS = ['CapsLock','NumLock','ScrollLock','AltGraph','Fn','FnLock','Hyper','Super','Symbol','SymbolLock','Accel','Control','Shift','Alt','Meta','OS'];
let step = '', kind = '', seen = {}, frames = null; const round = v => Math.round(v * 1000) / 1000;
const put = (o) => (seen[step] ??= []).push(o);
for (let i = 0, s = ''; i < 600; i++) { s += `<div>line ${i} of the long page</div>`; if (i == 599) long.innerHTML = s; }
const TIMES = location.search == '?times';
const note = (e) => { if (!step) return; const o = { t: e.type }; if (TIMES) { o.ts = e.timeStamp; put(o); if (e.isTrusted === false) o.made = 1; return; }
  for (const k of ['key','code','keyCode','charCode','which','location','repeat','button','buttons','detail','inputType','data','deltaX','deltaY','deltaMode','wheelDelta','wheelDeltaY','pointerType','pressure','isPrimary','ctrlKey','shiftKey','altKey','metaKey','composed','cancelable'])
    if (k in e && !(e[k] === false || e[k] === null)) o[k] = typeof e[k] == 'number' ? round(e[k]) : e[k];
  if (e.getModifierState) { const on = LOCKS.filter(l => e.getModifierState(l)); if (on.length) o.on = on.join(' '); }
  if (e.clipboardData) { o.types = [...e.clipboardData.types].join(' '); o.text = JSON.stringify(e.clipboardData.getData('text/plain')).slice(0, 60); }
  if (e.type == 'pointermove' || e.type == 'mousemove') { const last = (seen[step] ?? []).findLast(x => x.t == e.type); if (last && last.on == o.on && last.buttons == o.buttons) { last.n = (last.n ?? 1) + 1; return; } }
  put(o); };
for (const t of ['keydown','keypress','keyup','beforeinput','input','mousedown','mouseup','click','dblclick','auxclick','contextmenu','pointerdown','pointerup','pointermove','mousemove','pointercancel','wheel','copy','cut','paste','selectstart','dragstart','focusin','blur','focus', ...(TIMES ? ['selectionchange','drag','dragover','dragend','drop','dragenter','change','gotpointercapture','lostpointercapture','scrollend','focusout','pointerover','mouseover','pointerout','mouseout','pointerrawupdate','resize'] : [])])
  addEventListener(t, note, { capture: true, passive: true });
addEventListener('scroll', (e) => { if (step) put({ t: 'scroll', y: Math.round(scrollY), ...(TIMES ? { ts: e.timeStamp } : {}) }); }, { capture: true, passive: true });
const show = (k) => { document.getElementById('top')?.remove(); if (k == 'page') { scrollTo(0, 3000); return; }
  const d = document.createElement('div'); d.id = 'top';
  if (k == 'plain') d.tabIndex = 0;
  if (k == 'words') d.textContent = 'word '.repeat(1500);
  if (k == 'field') { const t = document.createElement('textarea'); t.value = Array(60).fill('one two three four').join('\n'); d.append(t); setTimeout(() => { t.focus(); t.setSelectionRange(100, 100); }); }
  document.body.append(d); if (k == 'plain') d.focus(); };
const state = () => { const t = document.querySelector('#top textarea'); return { y: Math.round(scrollY), sel: t ? t.selectionStart + '-' + t.selectionEnd : JSON.stringify(String(getSelection())).slice(0, 40), top: t ? Math.round(t.scrollTop) : 0, active: document.activeElement?.tagName }; };
const lost = [], ask = async (path, body) => { for (;;) { const t = performance.now(); try { return await fetch(path, { method: 'POST', body }); } catch (e) { lost.push([round(t), round(performance.now() - t), step, String(e)]); await new Promise(f => setTimeout(f, 50)); } } };
(async () => { let last = -1; const info = () => ({ w: innerWidth, h: innerHeight, ow: outerWidth, oh: outerHeight, x: screenX, y: screenY, dpr: devicePixelRatio, focus: document.hasFocus(), platform: navigator.platform });
  for (;;) { const r = await (await ask('/step', JSON.stringify(info()))).json();
    if (r.n != last) { last = r.n; if (step) { put({ t: 'STATE', ...state() }); if (frames) { seen[step + '~path'] = frames; } }
      frames = null; step = ''; if (r.end) { await ask('/done', JSON.stringify({ seen, lost, info: info() })); return; }
      if (r.probe) { document.title = 'probe'; window.withClick = (f) => new Promise((good, bad) => { addEventListener('click', () => { try { Promise.resolve(f()).then(good, bad); } catch (e) { bad(e); } }, { once: true }); ask('/click'); }); window.withKeys = (...names) => ask('/click', JSON.stringify(names));
        let v; try { v = await (0, eval)(await (await fetch('/probe.js')).text()); } catch (e) { v = { error: String(e) }; } await ask('/done', JSON.stringify({ light: v, lost, info: info() })); return; }
      if (r.show) { show(r.show); await new Promise(f => setTimeout(f, 120)); }
      step = r.name; if (r.path) { frames = []; const t0 = performance.now(), mine = frames; const f = () => { if (frames !== mine) return; mine.push([round(performance.now() - t0), round(scrollY)]); requestAnimationFrame(f); }; f(); }
      await ask('/ready', String(last)); }
    await new Promise(f => setTimeout(f, 40)); } })();
</script>"""

now = {'n': 0, 'name': '', 'end': False}; ready = -1; info = None; result = None; acts = []; PROBE = os.environ.get('PROBE')
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def answer(self, body, kind='application/json'):
        self.send_response(200); self.send_header('content-type', kind); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self): self.answer(PAGE.encode() if self.path in ('/', '/?times') else open(PROBE, 'rb').read() if self.path == '/probe.js' and PROBE else b'', 'text/html')
    def do_POST(self):
        global ready, info, result
        body = self.rfile.read(int(self.headers.get('content-length', 0)))
        if self.path == '/step': info = json.loads(body); self.answer(json.dumps(now).encode()); return
        if self.path == '/ready': ready = int(body)
        if self.path == '/done': result = json.loads(body)
        if self.path == '/click': acts.append(json.loads(body) if body and body != b'undefined' else [])
        self.answer(b'{}')
class Server(http.server.ThreadingHTTPServer): daemon_threads = True; request_queue_size = 64  # with the usual 5 Windows refused one request in a thousand
server = Server(('127.0.0.1', 0), Handler); threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://{"localhost" if PROBE else "127.0.0.1"}:{server.server_port}/{"?times" if os.environ.get("TIMES") else ""}'

# ---- the hand
# name: (Windows scan code, extended), macOS key code, X keycode
KEYS = {'a': ((0x1E, 0), 0, 38), 'Shift': ((0x2A, 0), 56, 50), 'Control': ((0x1D, 0), 59, 37), 'Meta': ((0x5B, 1), 55, 133), 'Alt': ((0x38, 0), 58, 64), 'AltRight': ((0x38, 1), 61, 108),
        'Space': ((0x39, 0), 49, 65), 'Enter': ((0x1C, 0), 36, 36), 'Tab': ((0x0F, 0), 48, 23), 'Escape': ((0x01, 0), 53, 'Escape'), 'Backspace': ((0x0E, 0), 51, 22),
        'Down': ((0x50, 1), 125, 116), 'Up': ((0x48, 1), 126, 111), 'Left': ((0x4B, 1), 123, 113), 'Right': ((0x4D, 1), 124, 114), 'Home': ((0x47, 1), 115, 110), 'End': ((0x4F, 1), 119, 115),
        'PageDown': ((0x51, 1), 121, 117), 'PageUp': ((0x49, 1), 116, 112), 'Insert': ((0x52, 1), 114, 118), 'Delete': ((0x53, 1), 117, 119),
        'NumLock': ((0x45, 0), 71, 77), 'CapsLock': ((0x3A, 0), 57, 66), 'ScrollLock': ((0x46, 0), 107, 78), 'Numpad1': ((0x4F, 0), 83, 87), 'NumpadEnter': ((0x1C, 1), 76, 104), 'NumpadAdd': ((0x4E, 0), 69, 86),
        'Menu': ((0x5D, 1), 110, 135), 'F2': ((0x3C, 0), 120, 68), 'Plus': ((0x0D, 0), 24, 21), 'Minus': ((0x0C, 0), 27, 20), 'Zero': ((0x0B, 0), 29, 19), 'c': ((0x2E, 0), 8, 54), 'v': ((0x2F, 0), 9, 55)}
FLAG = {'Shift': 0x20000, 'Control': 0x40000, 'Alt': 0x80000, 'AltRight': 0x80000, 'Meta': 0x100000}
held = []; place = [0, 0]
if WIN:
    from ctypes import wintypes
    user = ctypes.WinDLL('user32', use_last_error=True); ctypes.windll.shcore.SetProcessDpiAwareness(2)
    class MI(ctypes.Structure): _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG), ('data', wintypes.DWORD), ('flags', wintypes.DWORD), ('time', wintypes.DWORD), ('extra', ctypes.c_size_t)]
    class KI(ctypes.Structure): _fields_ = [('vk', wintypes.WORD), ('scan', wintypes.WORD), ('flags', wintypes.DWORD), ('time', wintypes.DWORD), ('extra', ctypes.c_size_t)]
    class U(ctypes.Union): _fields_ = [('mi', MI), ('ki', KI)]
    class INPUT(ctypes.Structure): _fields_ = [('type', wintypes.DWORD), ('u', U)]
    def send(i): user.SendInput(1, ctypes.byref(i), ctypes.sizeof(INPUT))
    def key(name, down):
        scan, ext = KEYS[name][0]; i = INPUT(type=1); i.u.ki = KI(0, scan, 8 | (1 if ext else 0) | (0 if down else 2), 0, 0); send(i)
    def mouse(flags, data=0, dx=0, dy=0): i = INPUT(type=0); i.u.mi = MI(dx, dy, data & 0xFFFFFFFF, flags, 0, 0); send(i)
    def move(dx, dy): place[0] += dx; place[1] += dy; user.SetCursorPos(place[0] - (1 if dx else 0), place[1]); mouse(1, 0, 1 if dx else 0, 0)
    def button(b, down, clicks=1): mouse({1: (2, 4), 2: (0x20, 0x40), 3: (8, 0x10)}[b][0 if down else 1])
    def wheel(n): mouse(0x800, -120 * n)
    user.WindowFromPoint.argtypes = [wintypes.POINT]; user.WindowFromPoint.restype = wintypes.HWND; user.GetAncestor.restype = wintypes.HWND; user.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
    def front():  # the browser above every other window: a click into the console of a runner would stop the runner
        found = []; proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def one(h, _):
            t = ctypes.create_unicode_buffer(200); user.GetWindowTextW(wintypes.HWND(h), t, 200)
            if user.IsWindowVisible(wintypes.HWND(h)) and t.value.startswith(('hand', 'probe')): found.append(h)
            return True
        user.EnumWindows(proc(one), 0)
        if not found: raise RuntimeError('no window of the browser')
        def box(h): r = wintypes.RECT(); user.GetWindowRect(wintypes.HWND(h), ctypes.byref(r)); return r
        main = max(found, key=lambda h: (box(h).right - box(h).left) * (box(h).bottom - box(h).top)); r = box(main)
        place[:] = [(r.left + r.right) // 2, r.top + int((r.bottom - r.top) * 0.6)]  # the numbers of the page are the claimed ones
        for _ in range(6):
            user.SetWindowPos(wintypes.HWND(main), wintypes.HWND(-1), 0, 0, 0, 0, 0x43); user.SetForegroundWindow(wintypes.HWND(main)); time.sleep(0.4)
            at = user.GetAncestor(user.WindowFromPoint(wintypes.POINT(*place)), 2)
            if at in found: return
            user.ShowWindow(wintypes.HWND(at), 6)
        raise RuntimeError(f'another window is in front ({len(found)} found)')
elif MAC:
    cg = ctypes.CDLL('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
    class P(ctypes.Structure): _fields_ = [('x', ctypes.c_double), ('y', ctypes.c_double)]
    for f, r, a in (('CGEventCreateKeyboardEvent', ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]), ('CGEventCreateMouseEvent', ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_uint32, P, ctypes.c_uint32]),
                    ('CGEventCreateScrollWheelEvent2', ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32]), ('CGEventPost', None, [ctypes.c_uint32, ctypes.c_void_p]),
                    ('CGEventGetFlags', ctypes.c_uint64, [ctypes.c_void_p]), ('CGEventSetFlags', None, [ctypes.c_void_p, ctypes.c_uint64]), ('CGEventSetIntegerValueField', None, [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int64])):
        g = getattr(cg, f); g.restype, g.argtypes = r, a
    caps = [0]
    def flags(): return sum({FLAG[h] for h in held if h in FLAG}) | caps[0]
    def key(name, down):
        if name == 'CapsLock' and down: caps[0] ^= 0x10000
        e = cg.CGEventCreateKeyboardEvent(None, KEYS[name][1], down); cg.CGEventSetFlags(e, (cg.CGEventGetFlags(e) & ~0x1F0000) | flags()); cg.CGEventPost(0, e)
    def post(kind, b=0, clicks=0):
        e = cg.CGEventCreateMouseEvent(None, kind, P(*place), b); cg.CGEventSetFlags(e, flags())
        if clicks: cg.CGEventSetIntegerValueField(e, 1, clicks)
        cg.CGEventPost(0, e)
    pressed = []
    def move(dx, dy): place[0] += dx; place[1] += dy; post(6 if pressed == [1] else 5)
    def button(b, down, clicks=1):
        (pressed.append if down else pressed.remove)(b); post({1: (1, 2), 2: (25, 26), 3: (3, 4)}[b][0 if down else 1], {1: 0, 2: 2, 3: 1}[b], clicks)
    def wheel(n): cg.CGEventPost(0, cg.CGEventCreateScrollWheelEvent2(None, 1, 1, -n, 0, 0))
else:
    def x(*a): subprocess.run(['xdotool', *map(str, a)], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    def key(name, down): x('keydown' if down else 'keyup', KEYS[name][2])
    def move(dx, dy): place[0] += dx; place[1] += dy; x('mousemove', *place)
    def button(b, down, clicks=1): x('mousedown' if down else 'mouseup', b)
    def wheel(n): x('click', 5 if n > 0 else 4)
def tap(*names):
    for n in names: held.append(n); key(n, True); time.sleep(0.03)
    for n in reversed(names): held.remove(n); key(n, False); time.sleep(0.03)
def click(b=1, times=1):
    for i in range(times): button(b, True, i + 1); time.sleep(0.04); button(b, False, i + 1); time.sleep(0.06)

COMMAND = 'Meta' if MAC else 'Control'
def hold(name, seconds): held.append(name); key(name, True); time.sleep(seconds); held.remove(name); key(name, False)
def drag():
    button(1, True); time.sleep(0.05)
    for _ in range(12): move(12, 0); time.sleep(0.02)
    button(1, False)
def auto():
    click(2); time.sleep(0.15); move(0, 60); time.sleep(0.5); click(2)
# name, what the page shows, the act, seconds to wait after it, whether the scroll path is kept
STEPS = [('move', 'plain', lambda: [move(3, 1) or time.sleep(0.02) for _ in range(10)], .2, 0), ('click', 'plain', click, .3, 0),
         ('numlock on', 'plain', lambda: tap('NumLock'), .2, 0), ('move with numlock', 'plain', lambda: [move(-3, 1) or time.sleep(0.02) for _ in range(10)], .2, 0), ('a with numlock', 'plain', lambda: tap('a'), .2, 0),
         ('numpad1', 'plain', lambda: tap('Numpad1'), .2, 0), ('numpad add', 'plain', lambda: tap('NumpadAdd'), .2, 0), ('numpad enter', 'plain', lambda: tap('NumpadEnter'), .2, 0), ('arrow', 'plain', lambda: tap('Down'), .2, 0),
         ('numlock off', 'plain', lambda: tap('NumLock'), .2, 0), ('numpad1 off', 'plain', lambda: tap('Numpad1'), .2, 0), ('caps on', 'plain', lambda: tap('CapsLock'), .3, 0), ('a with caps', 'plain', lambda: tap('a'), .2, 0),
         ('shift a with caps', 'plain', lambda: tap('Shift', 'a'), .2, 0), ('caps off', 'plain', lambda: tap('CapsLock'), .3, 0), ('scroll lock', 'plain', lambda: (tap('ScrollLock'), tap('a'), tap('ScrollLock')), .2, 0),
         ('shift a', 'plain', lambda: tap('Shift', 'a'), .2, 0), ('alt a', 'plain', lambda: tap('Alt', 'a'), .2, 0), ('right alt a', 'plain', lambda: tap('AltRight', 'a'), .2, 0), ('control a', 'plain', lambda: tap('Control', 'a'), .2, 0),
         ('hold a', 'plain', lambda: hold('a', .9), .2, 0), ('hold shift', 'plain', lambda: hold('Shift', .9), .2, 0), ('insert', 'plain', lambda: tap('Insert'), .2, 0), ('delete', 'plain', lambda: tap('Delete'), .2, 0),
         ('double click', 'words', lambda: click(1, 2), .4, 0), ('triple click', 'words', lambda: click(1, 3), .4, 0), ('drag', 'words', drag, .3, 0), ('right click', 'words', lambda: click(3), .5, 0), ('close menu', None, lambda: tap('Escape'), .4, 0),
         ('middle click', 'plain', lambda: click(2), .3, 0), ('stop auto', None, lambda: tap('Escape'), .2, 0), ('auto scroll', 'page', auto, .3, 0),
         ('wheel 1', 'page', lambda: wheel(1), .9, 1), ('wheel 3', 'page', lambda: [wheel(1) or time.sleep(0.03) for _ in range(3)], .9, 1), ('wheel up', 'page', lambda: wheel(-1), .9, 1),
         ('shift wheel', 'page', lambda: (held.append('Shift'), key('Shift', True), time.sleep(.03), wheel(1), time.sleep(.1), held.remove('Shift'), key('Shift', False)), .6, 0),
         ('page arrow', 'page', lambda: tap('Down'), .7, 1), ('page space', 'page', lambda: tap('Space'), .9, 1), ('page down', 'page', lambda: tap('PageDown'), .9, 1), ('page end', 'page', lambda: tap('End'), 1.2, 0), ('page home', 'page', lambda: tap('Home'), 1.2, 0),
         ('field home', 'field', lambda: tap('Home'), .3, 0), ('field end', 'field', lambda: tap('End'), .3, 0), ('field down', 'field', lambda: tap('PageDown'), .5, 0), ('field word', 'field', lambda: tap('Alt' if MAC else 'Control', 'Right'), .3, 0),
         ('field shift word', 'field', lambda: tap('Shift', 'Alt' if MAC else 'Control', 'Left'), .3, 0), ('field all', 'field', lambda: tap(COMMAND, 'a'), .3, 0), ('field copy', None, lambda: tap(COMMAND, 'c'), .4, 0), ('field paste', None, lambda: tap(COMMAND, 'v'), .5, 0),
         ('field backspace', 'field', lambda: tap('Backspace'), .3, 0), ('field delete word', 'field', lambda: tap('Alt' if MAC else 'Control', 'Backspace'), .3, 0), ('field enter', 'field', lambda: tap('Enter'), .3, 0), ('field tab', 'field', lambda: tap('Tab'), .3, 0)]
if os.environ.get('STEPS'): STEPS = [s for s in STEPS if s[0] in os.environ['STEPS'].split(',')]

if os.environ.get('REPEAT'): STEPS = [(f'{s[0]}#{i}', *s[1:]) for i in range(int(os.environ['REPEAT'])) for s in STEPS]

# ---- the browser
data = tempfile.mkdtemp(prefix='own-hand-'); env = dict(os.environ, GOOGLE_API_KEY='no', GOOGLE_DEFAULT_CLIENT_ID='no', GOOGLE_DEFAULT_CLIENT_SECRET='no'); size = os.environ.get('SIZE', '1000,650')
if ENGINE == 'firefox':
    prefs = {'browser.aboutwelcome.enabled': False, 'browser.shell.checkDefaultBrowser': False, 'datareporting.policy.dataSubmissionEnabled': False, 'app.normandy.enabled': False, 'browser.startup.homepage_override.mstone': 'ignore', 'termsofuse.bypassNotification': True, 'browser.preonboarding.enabled': False, 'trailhead.firstrun.didSeeAboutWelcome': True, 'datareporting.usage.uploadEnabled': False}
    if CONF != '-':
        c = json.load(open(CONF, encoding='utf-8')); text = json.dumps(c['config'], ensure_ascii=False, separators=(',', ':')); prefs.update(c.get('prefs', {}))
        for i in range(0, len(text), 30000): env[f'CAMOU_CONFIG_{i // 30000 + 1}'] = text[i:i + 30000]
    open(os.path.join(data, 'user.js'), 'w', encoding='utf-8').write(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in prefs.items()))
    w, h = size.split(','); argv = [PROGRAM, '-no-remote', *(['-wait-for-browser'] if WIN else []), '-profile', data, '-width', w, '-height', h, *EXTRA, URL]
else:
    lines = [] if CONF == '-' else [l for l in open(CONF, encoding='utf-8').read().split('\n') if l and not l.startswith(('--user-data-dir', '--remote-debugging', '--proxy-server', '--load-extension', '--window-position', '--window-size'))]
    argv = [PROGRAM, f'--user-data-dir={data}', '--no-first-run', '--no-default-browser-check', f'--window-size={size}', '--window-position=10,10', *(['--no-sandbox', '--password-store=basic'] if sys.platform == 'linux' else []), *(['--use-mock-keychain'] if MAC else []), *lines, *EXTRA, URL]
NETLOG = os.path.join(data, 'net.json')
if os.environ.get('NETLOG') and ENGINE == 'chromium': argv.insert(1, f'--log-net-log={NETLOG}')
browser = subprocess.Popen(argv, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def wait(test, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if test(): return True
        time.sleep(0.03)
    return False
problem = None
try:
    if not wait(lambda: info, 60): raise RuntimeError('the page did not load')
    time.sleep(3.5); i = info; scale = i['dpr'] if WIN else 1
    place[:] = [int((i['x'] + i['ow'] / 2) * scale), int((i['y'] + i['oh'] * 0.6) * scale)]
    if WIN: front()
    move(1, 0); click(); time.sleep(0.6)
    if not info['focus']: problem = 'the window has no focus'
    if PROBE:  # the page calls functions and asks for a click where one is needed
        now = {'n': 1, 'name': 'probe', 'probe': True, 'end': False}; STEPS = []; given = 0; end = time.time() + 120
        while not result and time.time() < end:
            if len(acts) > given:
                act = acts[given]; given += 1; time.sleep(0.15)
                if act: tap(*[COMMAND if n == 'Command' else n for n in act])
                else: move(1 if given % 2 else -1, 0); click()
            time.sleep(0.03)
    for n, (name, show, act, after, path) in enumerate(STEPS, 1):
        now = {'n': n, 'name': name, 'show': show, 'path': path, 'end': False}
        if not wait(lambda: ready == n, 8): raise RuntimeError(f'the page did not reach the step {name}')
        time.sleep(0.05); act(); time.sleep(after)
    now = {'n': 10 ** 6, 'name': '', 'end': True}
    if not wait(lambda: result, 10): raise RuntimeError('no result')
except Exception as e: problem = str(e)
json.dump({**(result or {'info': info}), 'problem': problem}, open(OUT, 'w', encoding='utf-8'), indent=0); print(OUT, problem or 'ok', len((result or {}).get('seen', {})), 'steps', 'lost', len((result or {}).get('lost', [])))
if problem and MAC: subprocess.run(['screencapture', '-x', OUT + '.png'], check=False)
if problem and WIN: subprocess.run(['powershell', '-NoProfile', '-Command', f"Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; ([System.Drawing.Graphics]::FromImage($i)).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('{OUT}.png')"], check=False)
if WIN: subprocess.run(['taskkill', '/F', '/T', '/PID', str(browser.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # Firefox starts itself a second time there
browser.terminate(); time.sleep(1)
try: browser.kill()
except Exception: pass
if os.environ.get('NETLOG') and os.path.exists(NETLOG) and (problem or (result or {}).get('lost') or os.environ['NETLOG'] == 'all'):  # which error the browser itself saw
    time.sleep(1); lines = open(NETLOG, encoding='utf-8', errors='replace').read().split('\n'); names = {v: k for k, v in json.loads(lines[0].rstrip(',') + '}')['constants']['logEventTypes'].items()}; seen = []
    mine = set(); events = []
    for l in lines[1:]:
        try: e = json.loads(l.rstrip(','))
        except ValueError: continue
        name = names.get(e.get('type'), '?'); params = e.get('params') or {}; number = (e.get('source') or {}).get('id')
        if f':{server.server_port}' in l: mine.add(number)
        if number in mine and isinstance(params, dict) and params.get('source_dependency'): mine.add(params['source_dependency']['id'])
        if isinstance(params, dict) and params.get('net_error') not in (None, 0, -1) or 'NETWORK_CHANGED' in name or 'ADDRESS_CHANGED' in name: events.append([int(e['time']), name, (params if isinstance(params, dict) else {}).get('net_error'), number, params.get('os_error') if isinstance(params, dict) else None])
    seen = [x + ['own' if x[3] in mine else ''] for x in events]
    open(OUT + '.net.txt', 'w').write('\n'.join(map(str, seen))); print('  net', [x[1:5] for x in seen if x[5]][:12], sum('CHANGED' in x[1] for x in seen), 'changes', len(mine), 'sources')
