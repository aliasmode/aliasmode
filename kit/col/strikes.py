# the pictures of a few emoji in every size of the font of this Mac; the bytes of each size in the log
import sys, os, collections, json
from fontTools.ttLib import TTCollection
out=sys.argv[1]; os.makedirs(out, exist_ok=True)
f=TTCollection('/System/Library/Fonts/Apple Color Emoji.ttc', lazy=True).fonts[0]; s=f['sbix']; cm=f.getBestCmap()
order=f.getGlyphOrder(); json.dump({'order':order,'cmap':{'%X'%k:v for k,v in cm.items()},'upem':f['head'].unitsPerEm},open(out+'/names.json','w'))
want={cm[0x1F603],cm[0x1F600],cm[0x2764],cm[0x1F525],cm[0x1F970]}|{n for n in order if n in ('u1F1FA_u1F1F8','u1F468_u1F469_u1F467','u1F44D.3','u1F44D.2','u1F468_u200D_u1F469_u200D_u1F467')}
kinds={}
for p in sorted(s.strikes):
    st=s.strikes[p]; total=0; c=collections.Counter()
    for n,g in st.glyphs.items():
        c[g.graphicType]+=1; d=g.imageData or b''; total+=len(d)
        if n in want and d:
            open('%s/%s-%d.png'%(out,n,p),'wb').write(d); kinds.setdefault(n,{})[p]=(g.originOffsetX,g.originOffsetY,int.from_bytes(d[16:20],'big'),int.from_bytes(d[20:24],'big'),d[25])
        if p==160 and g.graphicType=='flip': kinds.setdefault('flip',[]).append((n,g.referenceGlyphName))
    print('strike',p,'ppi',st.resolution,'glyphs',dict(c),'bytes',total)
json.dump(kinds,open(out+'/kinds.json','w')); print(sorted(want)); print([n for n in order if n.startswith('u1F468')][:40]); print([n for n in order if n.startswith('u1F44D') or n.startswith('u1F1FA')][:20])
