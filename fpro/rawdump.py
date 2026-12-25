# rawdump.py <file.json> <label>: the raw device values of a Fingerprint Pro visit, one per line, without IDs, addresses and places
import json,re,sys
HIDE=re.compile(r'visitor_id|event_id|sealed|ip_|address|latitude|longitude|postal|city|asn|subdiv|timestamp|seen|url|time$|name$|geolocation|network|velocity|minutes|hour',re.I)
d=json.load(open(sys.argv[1],encoding='utf-8')); t=d.get('text',''); i=t.find('raw_device_attributes'); t=t[i:] if i>=0 else ''
out={}; path=[]
for l in t.split('\n'):
    l=l.strip(); m=re.match(r'^([\w.\- ]+): ?(.*)$',l)
    if m:
        k,v=m[1],m[2]
        if v in('{','['): path.append(k); continue
        out.setdefault('/'.join(path+[k]),[]).append(v.rstrip(','))
    elif l in('{','['): path.append('')
    elif l and l[0] in '}]':
        if path: path.pop()
    elif l: out.setdefault('/'.join(path+['*']),[]).append(l.rstrip(','))
for k in out:
    if not HIDE.search(k): print('RAW',sys.argv[2],k,'=',json.dumps(out[k])[:400])
