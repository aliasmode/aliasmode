(async () => {
 const r={}, W=240,H=80; const h=a=>{let x=2166136261;for(const v of a){x^=v;x=Math.imul(x,16777619)}return x>>>0};
 const scene=g=>{g.fillStyle='#fff';g.fillRect(0,0,W,H);const gr=g.createLinearGradient(0,0,W,0);gr.addColorStop(0,'#f60');gr.addColorStop(1,'#069');g.fillStyle=gr;g.fillRect(0,50,W,30);g.fillStyle='#126';g.font='17px Arial';g.fillText('Cwm fjord veg balks',3,22);g.beginPath();g.arc(190,30,22,0,7);g.fillStyle='rgb(200,40,90)';g.fill();g.beginPath();g.moveTo(10,45);g.bezierCurveTo(60,0,100,90,170,40);g.strokeStyle='#080';g.lineWidth=2.3;g.stroke();g.font='15px sans-serif';g.fillText('\u{1F600}x',150,20)};
 const cmp=(a,b)=>{let n=0,m=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d){n++;m=Math.max(m,d)}}return n+'/'+m};
 const mk=(w,o)=>{const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',o||{});return [c,g]};
 const read=s=>{const [c,g]=mk();g.drawImage(s,0,0);return g.getImageData(0,0,W,H).data};
 for(const wr of [false,true]){const p=wr?'cpu_':'gpu_';
  const mkc=()=>{const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{willReadFrequently:wr});scene(g);return [c,g]};
  const T=async(n,f)=>{try{r[p+n]=await f()}catch(e){r[p+n]=e.name+':'+String(e.message).slice(0,60)}};
  const [c,g]=mkc(); const A=g.getImageData(0,0,W,H).data;
  await T('again',()=>cmp(A,g.getImageData(0,0,W,H).data));
  await T('second_canvas',()=>cmp(A,mkc()[1].getImageData(0,0,W,H).data));
  await T('crop',()=>{const b=new Uint8Array(A.length);for(let y=0;y<H;y+=7)for(let x=0;x<W;x+=11){const w=Math.min(11,W-x),hh=Math.min(7,H-y),d=g.getImageData(x,y,w,hh).data;for(let j=0;j<hh;j++)b.set(d.subarray(j*w*4,(j+1)*w*4),((y+j)*W+x)*4)}return cmp(A,b)});
  await T('draw',()=>cmp(A,read(mkc()[0])));
  await T('url',async()=>{const i=new Image();i.src=mkc()[0].toDataURL();await i.decode();return cmp(A,read(i))});
  await T('blob',async()=>cmp(A,read(await createImageBitmap(await new Promise(f=>mkc()[0].toBlob(f))))));
  await T('webpll',async()=>{const b=await new Promise(f=>mkc()[0].toBlob(f,'image/webp',1));return b.type+cmp(A,read(await createImageBitmap(b)))});
  await T('bitmap',async()=>cmp(A,read(await createImageBitmap(mkc()[0]))));
  await T('vframe',async()=>{const v=new VideoFrame(mkc()[0],{timestamp:0});const n=v.allocationSize({format:'RGBA'});const b=new Uint8Array(n);const l=await v.copyTo(b,{format:'RGBA'});const o=new Uint8Array(A.length);for(let y=0;y<H;y++)o.set(b.subarray(l[0].offset+y*l[0].stride,l[0].offset+y*l[0].stride+W*4),y*W*4);return cmp(A,o)});
  await T('vframe_draw',async()=>cmp(A,read(new VideoFrame(mkc()[0],{timestamp:0}))));
  await T('tex',()=>{const k=document.createElement('canvas');const G=k.getContext('webgl');const t=G.createTexture();G.bindTexture(3553,t);G.texImage2D(3553,0,6408,6408,5121,mkc()[0]);const f=G.createFramebuffer();G.bindFramebuffer(36160,f);G.framebufferTexture2D(36160,36064,3553,t,0);const b=new Uint8Array(A.length);G.readPixels(0,0,W,H,6408,5121,b);return cmp(A,b)});
  await T('pattern',()=>{const [d,k]=mk();k.fillStyle=k.createPattern(mkc()[0],'no-repeat');k.fillRect(0,0,W,H);return cmp(A,k.getImageData(0,0,W,H).data)});
  await T('float',()=>{const d=g.getImageData(0,0,W,H,{pixelFormat:'rgba-float16'}).data;return cmp(A,Uint8Array.from(d,x=>Math.round(x*255)))});
  await T('offscreen',()=>{const o=new OffscreenCanvas(W,H);const k=o.getContext('2d',{willReadFrequently:wr});scene(k);return cmp(A,k.getImageData(0,0,W,H).data)});
  await T('transfer',()=>{const o=new OffscreenCanvas(W,H);const k=o.getContext('2d',{willReadFrequently:wr});scene(k);return cmp(A,read(o.transferToImageBitmap()))});
  await T('worker',async()=>{const u=URL.createObjectURL(new Blob([`const W=${W},H=${H};const scene=${scene};const o=new OffscreenCanvas(W,H);const k=o.getContext('2d',{willReadFrequently:${wr}});scene(k);postMessage(k.getImageData(0,0,W,H).data)`]));const w=new Worker(u);const d=await new Promise((f,j)=>{w.onmessage=e=>f(e.data);w.onerror=j});w.terminate();return cmp(A,d)});
  await T('moved',()=>{const o=document.createElement('canvas');o.width=W+40;o.height=H+40;const k=o.getContext('2d',{willReadFrequently:wr});k.translate(20,20);scene(k);return cmp(A,k.getImageData(20,20,W,H).data)});
  await T('bigger',()=>{const o=document.createElement('canvas');o.width=1200;o.height=700;const k=o.getContext('2d',{willReadFrequently:wr});scene(k);return cmp(A,k.getImageData(0,0,W,H).data)});
  await T('layer_alpha',()=>{const o=document.createElement('canvas');o.width=W;o.height=H;const k=o.getContext('2d',{willReadFrequently:wr,alpha:false});scene(k);return cmp(A,k.getImageData(0,0,W,H).data)});
  await T('kept_after_wait',async()=>{const [c2,g2]=mkc();await new Promise(f=>setTimeout(f,300));return cmp(A,g2.getImageData(0,0,W,H).data)});
 }
 const sh=(G,t,s)=>{const x=G.createShader(t);G.shaderSource(x,s);G.compileShader(x);return x};
 const gls=(o,K)=>{const c=K||document.createElement('canvas');c.width=W;c.height=H;const G=c.getContext(o||'webgl',{preserveDrawingBuffer:true,antialias:true});const p=G.createProgram();G.attachShader(p,sh(G,35633,'attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a.x*0.93+a.y*.1,a.y*0.87,0,1);}'));G.attachShader(p,sh(G,35632,'precision highp float;varying vec2 v;void main(){gl_FragColor=vec4(v*.5+.5,sin(v.x*9.)*.5+.5,1);}'));G.linkProgram(p);G.useProgram(p);G.bindBuffer(34962,G.createBuffer());G.bufferData(34962,new Float32Array([-1,-1,1,-.8,.2,1]),35044);G.enableVertexAttribArray(0);G.vertexAttribPointer(0,2,5126,false,0,0);G.clearColor(0,0,0,1);G.clear(16384);G.drawArrays(4,0,3);return [c,G]};
 const flip=b=>{const o=new Uint8Array(b.length);for(let y=0;y<H;y++)o.set(b.subarray(y*W*4,(y+1)*W*4),(H-1-y)*W*4);return o};
 for(const o of ['webgl','webgl2']){try{const [c,G]=gls(o);const b=new Uint8Array(W*H*4);G.readPixels(0,0,W,H,6408,5121,b);const A=flip(b);
  const T=async(n,f)=>{try{r[o+'_'+n]=await f()}catch(e){r[o+'_'+n]=e.name}};
  await T('draw',()=>cmp(A,read(c)));await T('url',async()=>{const i=new Image();i.src=c.toDataURL();await i.decode();return cmp(A,read(i))});await T('blob',async()=>cmp(A,read(await createImageBitmap(await new Promise(f=>c.toBlob(f))))));
  await T('vframe',async()=>{const v=new VideoFrame(c,{timestamp:0});const n=v.allocationSize({format:'RGBA'});const q=new Uint8Array(n);const l=await v.copyTo(q,{format:'RGBA'});return cmp(A,q)});
  await T('bitmap',async()=>cmp(A,read(await createImageBitmap(c))));
  await T('off',()=>{const [k,g2]=gls(o,new OffscreenCanvas(W,H));const q=new Uint8Array(W*H*4);g2.readPixels(0,0,W,H,6408,5121,q);return cmp(b,q)});
  await T('px',()=>{let bad=0;const q=new Uint8Array(4);for(let i=0;i<60;i++){const x=(i*37)%W,y=(i*13)%H;G.readPixels(x,y,1,1,6408,5121,q);for(let k=0;k<4;k++)if(q[k]!==b[(y*W+x)*4+k])bad++}return bad});
 }catch(e){r[o]=String(e).slice(0,80)}}
 return r})()
