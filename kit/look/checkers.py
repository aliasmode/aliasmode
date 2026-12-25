"""checkers.py <jobs.json> <out folder> [windows at a time] [name part]: opens a checker page in each browser as a person does. Nothing is attached: the page text comes by Ctrl+A and Ctrl+C at the end.
Prints verdicts only. Text files and pictures hold IPs and visitor IDs: never print them."""
import json, os, re, subprocess, sys, tempfile, time, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import winapi as w
jobs, out, many, part = json.load(open(sys.argv[1], encoding='utf-8')), sys.argv[2], int((sys.argv[3:] or ['3'])[0]), (sys.argv[4:] or [''])[0]
os.makedirs(out, exist_ok=True); jobs = [j for j in jobs if part in j['name']]; IDS = {}
PREFS = {'browser.shell.checkDefaultBrowser': False, 'browser.aboutwelcome.enabled': False, 'datareporting.policy.dataSubmissionEnabled': False, 'browser.startup.homepage_override.mstone': 'ignore', 'trailhead.firstrun.didSeeAboutWelcome': True,
         'browser.preonboarding.enabled': False, 'termsofuse.bypassNotification': True, 'browser.sessionstore.resume_from_crash': False}
def one(t, k): m = re.search(re.escape(k) + r'\s*(flagged|clear)', t, re.I); return m and m.group(1).lower()     # Firefox copies both words without a space
def val(t, k): m = re.search('^' + k + r': (.+?)\s*$', t, re.M); return m and m.group(1).replace('"', '')
def letter(x): return IDS.setdefault(hashlib.sha256(x.encode()).hexdigest(), chr(65 + len(IDS))) if x else '-'
def read(n, t):
    if '-op-' in n:
        s = re.search(r'Bot score\s*\n+\s*(\S+)\s*\n+\s*([0-9.]+)', t, re.I); i = re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', re.sub(r'\s*\n\s*(?=[0-9a-f]+\s*$)', '', t, flags=re.M)) or re.search(r'VISITOR ID\s*\n+\s*(\S{12,})', t)
        return bool(s), f"score {s and s.group(2)} {s and s.group(1)} | automated {one(t, 'Automated browser')} | antidetect {one(t, 'Anti-detect browser')} | user agent {one(t, 'Fake user agent')} | visitor {letter(i and i.group(0))} | {(re.search(r'(high|medium|low) confidence', t, re.I) or [''])[0]}"
    i = val(t, 'visitor_id') or val(t, 'visitorId') or (re.search(r'\b[A-Za-z0-9]{20}\b', t) or [None])[0]
    return bool(val(t, 'tampering')), f"tampering {val(t, 'tampering')} {val(t, 'tampering_ml_score')} | anti {val(t, 'anti_detect_browser')} | anomaly {val(t, 'anomaly_score')} | bot {val(t, 'bot')} | suspect {val(t, 'suspect_score')} | visitor {letter(i)}"
sx, sy, sw, sh = w.screen(); print('screen', sw, sh, 'jobs', len(jobs), flush=True)
def start(j, place):
    d = tempfile.mkdtemp(prefix='look-')
    if j['kind'] == 'firefox':
        open(d + r'\user.js', 'w').write(''.join(f'user_pref("{a}", {json.dumps(b)});\n' for a, b in PREFS.items()))
        line = f'"{j["exe"]}" --profile "{d}" --no-remote --new-instance "{j["site"]}"'
    else: line = ' '.join([f'"{j["exe"]}"', f'"--user-data-dir={d}"', '--no-first-run', '--no-default-browser-check'] + [f'"{a}"' for a in j['args']] + [f'"{j["site"]}"'])
    before = {x['hwnd'] for x in w.windows()}; env = dict(j.get('env') or {}, GOOGLE_API_KEY='no', GOOGLE_DEFAULT_CLIENT_ID='no', GOOGLE_DEFAULT_CLIENT_SECRET='no')
    # Not winapi.start: Windows lets that call have at most 1,024 characters, and the app gives Chromium more.
    pid = subprocess.Popen(line, env={**os.environ, **env}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).pid; h = None; t = time.time()
    while time.time() - t < 25 and not h:
        time.sleep(0.3); mine = w.tree(pid)
        c = [x for x in w.windows() if x['hwnd'] not in before and x['class'] in ('MozillaWindowClass', 'Chrome_WidgetWin_1') and x['rect'][2] > 300 and (x['pid'] in mine or os.path.normcase(x['exe'] or '') == os.path.normcase(j['exe']))]
        if c: h = c[0]['hwnd']
    if h: time.sleep(0.5); w.place(h, *place)
    return dict(j, pid=pid, hwnd=h, t=time.time(), dir=d)
def finish(x):
    n, text, ok, say = x['name'], '', False, 'no window'
    for turn in range(5):
        if not x['hwnd'] or not w.u.IsWindow(x['hwnd']): break
        if w.focus(x['hwnd']):
            r = w.rect(x['hwnd']); w.click(r[0] + r[2] - 26, r[1] + int(r[3] * 0.55)); w.press('ctrl+a'); time.sleep(0.3); text = w.copy() or text; ok, say = read(n, text)
            if ok: break
        time.sleep(6)
    try: w.shot(w.rect(x['hwnd']))[0].save(f'{out}\\{n}.png')
    except Exception as e: say += f' (no picture: {type(e).__name__})'
    open(f'{out}\\{n}.txt', 'w', encoding='utf-8').write(text); print(n.ljust(14), say if ok else f'NO VERDICT ({len(text)} characters) {say}', flush=True)
    for p in reversed(w.tree(x['pid'])): w.kill(p)
    return ok
half = sw // many; t0 = time.time()
def visit(jobs):
    left = []
    for i in range(0, len(jobs), many):
        run = [start(j, (sx + half * k, sy, half, sh - 60)) for k, j in enumerate(jobs[i:i + many])]
        time.sleep(max(0, 34 - (time.time() - run[0]['t'])))
        left += [x for x in run if not finish(x)]
    return left
again = visit(jobs)                          # a page that gave no verdict gets one more visit at the end
if again: time.sleep(30); print('once more:', len(again), flush=True); visit([{k: v for k, v in x.items() if k not in ('pid', 'hwnd', 't', 'dir')} for x in again])
print('seconds', int(time.time() - t0))
