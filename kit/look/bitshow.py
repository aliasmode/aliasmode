# bitshow.py <visit json>…: the table of bits.html, one column per file (hash, number of answers that are not exact, largest error)
import json,sys,os
D=[(os.path.basename(f)[:-5],json.JSONDecoder().raw_decode(json.load(open(f))['text'].split('bits ',1)[1])[0]) for f in sys.argv[1:] if 'bits ' in json.load(open(f))['text']]   # a page without WebGL has none
for n,d in D: print(n,'=',d['name'][:110])
for k in D[0][1]:
    if k=='name': continue
    print(k.ljust(7),' | '.join((f'{d[k][0]} {d[k][1]:5d} {d[k][2]:>6}' if isinstance(d.get(k),list) else str(d.get(k))[:24]).ljust(22) for n,d in D))
