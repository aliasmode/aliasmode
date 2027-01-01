# the release of the colour letters on this computer, and the sums of its tables
import sys, hashlib, struct, os
p = sys.argv[1]; b = open(p, 'rb').read(); print('size', len(b), 'sha256', hashlib.sha256(b).hexdigest())
n = struct.unpack('>H', b[4:6])[0]
for i in range(n):
    t, c, o, l = struct.unpack('>4sLLL', b[12 + 16 * i:28 + 16 * i]); print('table', t.decode(), l, hashlib.sha256(b[o:o + l]).hexdigest()[:16])
from fontTools.ttLib import TTFont
f = TTFont(p); print('revision', f['head'].fontRevision, '|', f['name'].getDebugName(5)); co = f['COLR'].table; cm = f.getBestCmap()
base = {r.BaseGlyph: r.Paint for r in co.BaseGlyphList.BaseGlyphPaintRecord}; L = co.LayerList.Paint
for c in (0x263a, 0x1f600, 0x1f970):
    q = base[cm[c]]; s = set()
    for i in range(q.FirstLayerIndex, q.FirstLayerIndex + q.NumLayers):
        x = L[i]
        if hasattr(x, 'Transform'): m = x.Transform; s.add((round(m.xx, 6), round(m.yx, 6), round(m.xy, 6), round(m.yy, 6), round(m.dx, 6), round(m.dy, 6)))
    print(hex(c), 'layers', q.NumLayers, sorted(s))
