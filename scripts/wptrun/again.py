"""Repeat pages that differed: again.py <chromium|firefox> <list.json of addresses> [times]. Prints the answers that no run of the other browser gave."""
import json, os, subprocess as s, sys, tempfile, collections, shlex
e0 = os.environ; W = os.path.dirname(os.path.abspath(__file__)); sys.argv, args = [sys.argv[0], '-', '-'], sys.argv[1:]
src = open(W + '/diff.py', encoding='utf8').read().replace("a, b = load(sys.argv[1]), load(sys.argv[2])", "")
ns = {'__name__': 'x'}; exec(compile(src, 'diff', 'exec'), ns)
kind, norm, N = ns['kind'], ns['norm'], ns['N']
engine, listing, times = args[0], args[1], int(args[2]) if len(args) > 2 else 5
urls = json.load(open(listing))[int(e0.get('K', 0))::int(e0.get('KN', 1))]; long = {r[0]: r[1] for r in json.load(open(W + '/list.json'))}
d = tempfile.mkdtemp(dir=W, prefix='again-'); rows = [[u, long.get(u, 0), 0] for u in urls for _ in range(1)]
json.dump(rows, open(d + '/l.json', 'w'))
e = dict(os.environ); C = ['--window-size=1200,900', '--window-position=20,20']
prog = {'chromium': [('stock', ['node', 'run.mjs', e.get('ST', ''), d + '/l.json', '{out}', *C, *shlex.split(e.get('SF', '--enable-unsafe-swiftshader --screen-info={1920x1080}'))]), ('ours', ['node', 'run.mjs', e.get('OU', ''), d + '/l.json', '{out}', *C, *shlex.split(e.get('P', ''))])],
        'firefox': [('stock', ['node', 'runff.mjs', e.get('FS', ''), d + '/l.json', '{out}', *shlex.split(e.get('SENV', ''))]), ('ours', ['node', 'runff.mjs', e.get('FO', ''), d + '/l.json', '{out}', e.get('FENV', 'ffapp/app.env.json')])]}[engine]
e['WORKERS'] = str(min(int(e.get('WORKERS', 3)), max(1, len(urls))))
res = {'stock': [], 'ours': []}
for t in range(times):
    ps = [(who, f'{d}/{who}{t}.json', s.Popen([x.replace('{out}', f'{d}/{who}{t}.json') for x in cmd], cwd=W, env=e, stdout=s.DEVNULL, stderr=s.DEVNULL)) for who, cmd in prog]
    for who, f, p in ps: p.wait(); res[who].append(json.load(open(f)))
real = []
for u in urls:
    out = {}
    for who in res:
        c = collections.defaultdict(collections.Counter)
        for r in res[who]:
            x = r.get(u, {'error': 'none'}); c['(page)'][kind(x) + str(x.get('s', ''))] += 1
            for n, st, m in x.get('t', []): c[n][N[st]] += 1
        out[who] = c
    lines = []
    for n in sorted(set(out['stock']) | set(out['ours'])):
        p, q = out['stock'].get(n, {}), out['ours'].get(n, {})
        if not set(p) & set(q): lines.append(f'{n[:150]}: stock {dict(p)}, ours {dict(q)}')
    if lines:
        real.append(u); print(u); [print('   ', l) for l in lines[:5]]
        if len(lines) > 5: print(f'    ... and {len(lines) - 5} more')
print(f'{len(urls)} pages repeated {times} times, {len(real)} really differ'); print(d)
