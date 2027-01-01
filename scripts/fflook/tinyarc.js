(async () => { const draw=(f,o)=>{const c=document.createElement("canvas");c.width=16;c.height=16;const x=c.getContext("2d",o);f(x);return x.getImageData(0,0,c.width,c.height).data};
const creep=o=>{const c=document.createElement("canvas");c.width=2;c.height=2;const x=c.getContext("2d",o);x.fillStyle="#000";x.fillRect(0,0,2,2);x.fillStyle="#fff";x.fillRect(2,2,1,1);x.beginPath();x.arc(0,0,2,0,1,true);x.closePath();x.fill();return x.getImageData(0,0,2,2).data.join("")};
const out={creep:creep(),creepCpu:creep({willReadFrequently:true})};
for(const r of [1,2,3,4,5,6,7]){const f=x=>{x.beginPath();x.arc(8,8,r,0,7);x.fill()};const a=draw(f),b=draw(f,{willReadFrequently:true});const L=new Set;let n=0,max=0,s="";for(let i=3;i<a.length;i+=4){L.add(a[i]);const d=Math.abs(a[i]-b[i]);if(d){n++;max=Math.max(max,d)}s+=a[i]+","}
let h=0;for(const ch of s)h=(Math.imul(h,31)+ch.charCodeAt(0))|0;out["r"+r]=h;out["r"+r+"levels"]=[...L].sort((p,q)=>p-q).slice(0,12).join()}
const g=document.createElement("canvas").getContext("webgl");out.card=g?String(g.getParameter(g.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)).slice(0,90):"none";
return out })()
