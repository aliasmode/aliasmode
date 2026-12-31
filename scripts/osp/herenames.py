# herenames.py <out.json> <probe.js>...: every name of every font file of this Mac, and a probe that asks a page for all of them
import glob, json, os, sys
from fontTools.ttLib import TTFont, TTCollection
roots = ['/System/Library/Fonts', '/Library/Fonts', '/System/Library/PrivateFrameworks', '/System/Library/Frameworks', '/System/Applications', '/Applications/Safari.app']
roots += glob.glob('/System/Library/AssetsV2/com_apple_MobileAsset_Font*') + glob.glob('/System/Library/AssetsV2/PreinstalledAssetsV2/*/com_apple_MobileAsset_Font*')
files = {}; names = set(); bad = []
for r in roots:
    for d, _, fs in os.walk(r):
        for f in fs:
            e = f.lower().rsplit('.', 1)[-1]
            if e not in ('ttf', 'otf', 'ttc', 'otc', 'dfont'): continue
            p = os.path.join(d, f)
            try: faces = TTCollection(p, lazy=True).fonts if e in ('ttc', 'otc') else [TTFont(p, lazy=True)]
            except Exception as x: bad.append([p, str(x)[:80]]); continue
            out = []
            for t in faces:
                try:
                    N = {}
                    for x in t['name'].names:
                        if x.nameID in (1, 2, 4, 5, 6, 16, 17, 18, 21):
                            try: n = x.toUnicode().strip()
                            except Exception: continue
                            if not n or len(n) > 80 or any(c in n for c in '\x00"\\\n'): continue
                            N.setdefault(str(x.nameID), []).append(n) if n not in N.get(str(x.nameID), []) else None
                            if x.nameID in (1, 4, 6, 16, 18, 21): names.add(n)
                    cm = t.getBestCmap() or {}
                    out.append({'names': N, 'chars': len(cm), 'has': [c for c in (0x1df5, 0x11bc0, 0x1f6d8, 0x20c1, 0x16ea0) if c in cm], 'fvar': 'fvar' in t})
                except Exception as x: bad.append([p, str(x)[:80]])
            files[p] = out
L = sorted(names)
json.dump({'files': files, 'bad': bad, 'names': len(L)}, open(sys.argv[1], 'w'), ensure_ascii=False)
js = '''(async () => {
  const names = %s;
  const c = new OffscreenCanvas(10, 10).getContext('2d'), text = 'mmmmmlli1WQ@#\\u4e2d\\u3042\\uac00\\u0628\\u05d0\\u0e01\\u0915', out = {}, kinds = {};
  const w = f => { c.font = f; const m = c.measureText(text); return [m.width, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent].map(x => Math.round(x * 100) / 100).join(' '); };
  const wait = () => new Promise(r => setTimeout(r, 0));
  const ask = async size => {
    const a = w(size + 'px monospace'), b = w(size + 'px serif'), got = new Map(); let i = 0;
    for (const n of names) { const x = w(`${size}px "${n}", monospace`), y = w(`${size}px "${n}", serif`); if (x !== a || y !== b) got.set(n, x === a ? 's ' + y : x); if (++i %% 200 === 0) await wait(); }
    return got;
  };
  const first = await ask(40); let last = first, t = performance.now();
  while (performance.now() - t < 14000) { await new Promise(r => setTimeout(r, 2500)); last = await ask(80); }
  const known = {}; for (const n of names) { const f = first.has(n), l = last.has(n); if (f || l) known[n] = f && l ? 1 : l ? 2 : 3; }
  const widths = {}; for (const [n, v] of last) widths[n] = v;
  return { out: { asked: names.length, first: first.size, last: last.size, known, widths }, kinds };
})()
''' % json.dumps(L, ensure_ascii=False)
for p in sys.argv[2:]: open(p, 'w', encoding='utf-8').write(js)
print(len(files), 'files', len(L), 'names', len(bad), 'not read')
