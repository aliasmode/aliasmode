(async()=>{
 const out={};
 const f64=new Float64Array(1),u32=new Uint32Array(f64.buffer);
 const H=()=>{let a=0x811c9dc5,b=0x1234567;return{add(x){f64[0]=x;if(x!==x){u32[0]=0;u32[1]=0x7ff80000}a=Math.imul(a^u32[0],16777619)>>>0;a=Math.imul(a^u32[1],16777619)>>>0;b=Math.imul(b^u32[1],2246822519)>>>0;b=(b^(b>>>13)^u32[0])>>>0},get(){return a.toString(16)+'-'+b.toString(16)}}};
 let s=12345;const rnd=()=>{s=(Math.imul(s,1103515245)+12345)>>>0;return s/4294967296};
 const xs=[];for(let i=0;i<4000;i++){const e=(rnd()*2-1)*(i%4===0?1:i%4===1?10:i%4===2?100:700);xs.push(e)}
 const un=['sin','cos','tan','asin','acos','atan','sinh','cosh','tanh','asinh','acosh','atanh','exp','expm1','log','log1p','log2','log10','cbrt','sqrt','fround'];
 for(const f of un){const h=H();for(const x of xs){let y=x;if(f==='asin'||f==='acos'||f==='atanh')y=x/701;if(f==='acosh')y=Math.abs(x)+1;if(/^log|sqrt/.test(f))y=Math.abs(x)+1e-9;h.add(Math[f](y))}out[f]=h.get()}
 {const h=H();const list=[];for(let i=0;i+1<xs.length;i++){const a=Math.abs(xs[i])+1e-6,b=xs[i+1]/10;h.add(Math.pow(a,b));if(i<400)list.push(Math.pow(a,b))}out.pow=h.get();out.powList=list.map(x=>{f64[0]=x;return (u32[1].toString(16)+u32[0].toString(16).padStart(8,'0'))}).join(',')}
 {const h=H();for(let i=0;i+1<xs.length;i++){h.add(xs[i]**2.4);h.add(Math.abs(xs[i])**(1/2.4))}out.powGamma=h.get()}
 {const h=H();for(let i=0;i+1<xs.length;i++)h.add(Math.atan2(xs[i],xs[i+1]));out.atan2=h.get()}
 {const h=H();for(let i=0;i+1<xs.length;i++)h.add(Math.hypot(xs[i],xs[i+1]));out.hypot=h.get()}
 {const h=H();for(const x of xs)h.add(x%0.7);out.mod=h.get()}
 // numbers from style and layout
 const d=document.createElement('div');document.body.append(d);
 const css=(p,v)=>{d.style[p]='';d.style[p]=v;const r=getComputedStyle(d)[p];d.style[p]='';return r};
 const C={};
 for(const e of ['sin(1)','cos(1)','tan(1)','asin(0.3)','acos(0.3)','atan(0.3)','atan2(3,7)','pow(1.7,2.3)','exp(1.3)','log(7)','sqrt(2)','hypot(3,5)'])C[e]=css('width',`calc(1000000px * ${/^a/.test(e)?`(${e} / 1rad)`:e})`);
 out.css=C;
 const col={};
 for(const c of ['oklch(0.7 0.2 40)','lab(60 40 -20)','lch(50 70 200)','oklab(0.6 0.1 -0.1)','color(display-p3 0.4 0.7 0.2)','color(prophoto-rgb 0.3 0.6 0.2)','color(a98-rgb 0.3 0.6 0.2)','color(rec2020 0.3 0.6 0.2)','color-mix(in oklch, red 37%, blue)','color-mix(in lab, red 37%, green)','color-mix(in srgb-linear, red 37%, green)']){col[c]=css('color',`color(from ${c} srgb r g b)`)}
 out.colour=col;
 const g=document.createElement('canvas').getContext('2d');const cv={};
 g.canvas.width=64;g.canvas.height=8;
 for(const c of ['oklch(0.7 0.2 40)','lab(60 40 -20)','color(display-p3 0.4 0.7 0.2)','color(rec2020 0.3 0.6 0.2)']){g.fillStyle=c;g.fillRect(0,0,8,8);cv[c]=[...g.getImageData(1,1,1,1).data].join()}
 out.canvasColour=cv;
 d.style.cssText='position:absolute;width:100px;height:50px;transform:rotate(33.3deg) scale(1.2345) skewX(12deg)';
 const b=d.getBoundingClientRect();out.rect=[b.x,b.y,b.width,b.height];
 out.matrix=new DOMMatrix('rotate(33.3deg) scale(1.2345) skewX(12deg)').toString();
 const m=new DOMMatrix().rotateAxisAngle(1,2,3,37);out.matrix3=[m.m11,m.m12,m.m13,m.m21,m.m22,m.m23,m.m31,m.m32,m.m33].join();
 const sv=document.createElementNS('http://www.w3.org/2000/svg','svg');sv.innerHTML='<path d="M10 80 C 40 10, 65 10, 95 80 S 150 150, 180 80 A 30 50 20 0 1 60 90"/><circle r="37.7"/><ellipse rx="37.7" ry="11.3"/>';document.body.append(sv);
 out.svg=[...sv.children].map(e=>[e.getTotalLength(),e.getPointAtLength(50).x,e.getPointAtLength(50).y]);
 const an=d.animate([{opacity:0,transform:'translateX(0)'},{opacity:1,transform:'translateX(100px)'}],{duration:1000,easing:'cubic-bezier(.17,.67,.83,.67)'});an.pause();an.currentTime=333;out.ease=[getComputedStyle(d).opacity,getComputedStyle(d).transform];
 const n=new Float32Array([0/0]);const z=[0];const nn=new Float64Array([z[0]/z[0]]);out.nan=[...new Uint8Array(nn.buffer)].join();
 return out;
})()
