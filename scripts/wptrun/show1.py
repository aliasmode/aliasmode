import json,sys
r=json.load(open(sys.argv[1])); print('##',sys.argv[2])
for k,v in r.items():
    t=v.get('t') or []; bad=[x for x in t if x[1]!=0]
    print('  ',k.split('/')[-1],{q:v.get(q) for q in ('s','timeout','crash') if q in v},len(t),'answers,',len(bad),'not passed')
    for x in bad[:4]: print('       ',x[0][:90],'|',str(x[2])[:150])
