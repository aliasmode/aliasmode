// audio.mjs <firefox exe>: the compressor test of FingerprintJS and parts of it, per general.cpu_identity
import { firefox } from "playwright-core"; import os from "node:os"; console.log(os.cpus()[0].model);
const html = `<body><script>(async()=>{
const render=async(make,n=5000)=>{const c=new OfflineAudioContext(1,n,44100);make(c);return (await c.startRendering()).getChannelData(0)};
const sum=d=>{let s=0;for(let i=4500;i<5000;i++)s+=Math.abs(d[i]);return s};
const hash=d=>{let h=0;const u=new Uint32Array(d.buffer,d.byteOffset,d.length);for(const x of u)h=(Math.imul(h,31)+x)|0;return h>>>0};
const osc=(c,t,f)=>{const o=c.createOscillator();o.type=t;o.frequency.value=f;o.start(0);return o};
const comp=c=>{const p=c.createDynamicsCompressor();p.threshold.value=-50;p.knee.value=40;p.ratio.value=12;p.attack.value=0;p.release.value=.25;return p};
const r={};let d=await render(c=>osc(c,"triangle",10000).connect(comp(c)).connect(c.destination));r.fp=sum(d);r.fpHash=hash(d);
d=await render(c=>osc(c,"triangle",10000).connect(c.destination));r.tri10k=hash(d);
d=await render(c=>osc(c,"triangle",440).connect(c.destination));r.tri440=hash(d);
d=await render(c=>osc(c,"sawtooth",1234).connect(c.destination));r.saw=hash(d);
d=await render(c=>osc(c,"sine",10000).connect(c.destination));r.sine=hash(d);
d=await render(c=>osc(c,"sine",10000).connect(comp(c)).connect(c.destination));r.sineComp=sum(d);r.sineCompHash=hash(d);
d=await render(c=>{const s=c.createConstantSource();s.offset.value=.7;s.start(0);s.connect(comp(c)).connect(c.destination)});r.constComp=hash(d);
d=await render(c=>{const g=c.createGain();g.gain.value=.3;osc(c,"triangle",10000).connect(g).connect(c.destination)});r.triGain=hash(d);
document.body.innerHTML="<b>"+JSON.stringify(r)+"</b>"})()</script>`;
for (const id of [0, 1, 2, 3]) { const b = await firefox.launch({ executablePath: process.argv[2], headless: true, firefoxUserPrefs: { "general.cpu_identity": id } }); const p = await b.newPage(); await p.setContent(html); console.log("identity", id, await p.locator("b").textContent({ timeout: 30000 })); await b.close(); }
