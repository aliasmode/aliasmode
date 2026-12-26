"""Compare the answers of two browsers. usage: diff.py <stock.json[,more]> <ours.json[,more]> [max pages] [--msg] [--list out.json]
Pages whose answers come and go are left to again.sh."""
import json, re, sys
def load(p):
    d = {}
    for f in p.split(','): d.update(json.load(open(f)))
    return d
a, b = load(sys.argv[1]), load(sys.argv[2])
top = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3].isdigit() else 40
msg = '--msg' in sys.argv
N = {0: 'PASS', 1: 'FAIL', 2: 'TIMEOUT', 3: 'NOTRUN', 4: 'PRECOND'}
def kind(r):
    for k in ('timeout', 'crash', 'error', 'bad'):
        if k in r: return k + (':' + str(r[k])[:40] if k != 'timeout' else '')
    return 'done'
def norm(m):
    m = re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}', 'UUID', m or '')
    m = re.sub(r'expected (\([a-z]+\) )?"[a-z]{20}" but got (\([a-z]+\) )?"[a-z]{20}"', 'RANDOM', m)
    return re.sub(r'-?\d+(\.\d+)?(e-?\d+)?', '#', m)
def shape(r): return kind(r), r.get('s'), sorted((n, s) for n, s, m in r.get('t', []))
if __name__ == '__main__':
    pages, same, total = {}, 0, 0
    for u in sorted(set(a) & set(b)):
        x, y = a[u], b[u]; rows = []
        kx, ky = kind(x), kind(y)
        if kx != ky: pages[u] = [f'page: stock {kx}, ours {ky}']; continue
        if kx != 'done': continue
        sx = {n: (s, m) for n, s, m in x['t']}; sy = {n: (s, m) for n, s, m in y['t']}
        if x['s'] != y['s']: rows.append(f"harness: stock {x['s']}, ours {y['s']} | {str(y['m'])[:120]}")
        gone, new = [n for n in sx if n not in sy], [n for n in sy if n not in sx]
        total += len(set(sx) | set(sy))
        if gone or new:
            p, q = (gone or ['-'])[0], (new or ['-'])[0]
            i = next((i for i, (c, d) in enumerate(zip(p, q)) if c != d), 0); i = max(0, i - 30)
            rows.append(f'names: {len(gone)} only stock, {len(new)} only ours | ..{p[i:i+110]} || ..{q[i:i+110]}')
        for n in sx:
            if n not in sy: continue
            p, q = sx[n], sy[n]
            if p[0] != q[0]: rows.append(f'{N[p[0]]} -> {N[q[0]]}: {n[:110]} | {(q[1] or p[1] or "")[:170]}')
            elif msg and norm(p[1]) != norm(q[1]): rows.append(f'text of {N[p[0]]}: {n[:90]} | {(p[1] or "")[:110]} || {(q[1] or "")[:110]}')
            else: same += 1
        if rows: pages[u] = rows
    print(f'{len(set(a) & set(b))} pages, {total} answers, {same} the same, {len(pages)} pages differ')
    for u in list(pages)[:top]:
        print(u)
        for r in pages[u][:4]: print('   ', r)
        if len(pages[u]) > 4: print(f'    ... and {len(pages[u]) - 4} more')
    if '--list' in sys.argv: json.dump(sorted(pages), open(sys.argv[sys.argv.index('--list') + 1], 'w'))
