(async () => {
  const mods = [4, 8, 10, 15.625, 16, 32, 50, 64, 100, 250, 1000];
  const conc = a => { const r = {}; for (const m of mods) { let c = 0, s = 0; for (const t of a) { const w = (t % m) / m * 2 * Math.PI; c += Math.cos(w); s += Math.sin(w); } const R = Math.hypot(c, s) / a.length; if (R > 0.75) r['m' + m] = Math.round(((Math.atan2(s, c) / 2 / Math.PI + 1) % 1) * m * 10) / 10 + ' R' + R.toFixed(2); } return r; };
  const o = performance.timeOrigin, sleep = ms => new Promise(r => setTimeout(r, ms));
  const body = `const o=performance.timeOrigin,a=[];let n=0;const D=[37,53,41,71,59,43,83,47];const g=()=>{a.push(o+performance.now());if(++n<50)setTimeout(g,D[n%8]);else post(a)};setTimeout(g,37);`;
  const out = {};
  const D = [37, 53, 41, 71, 59, 43, 83, 47];
  const top = []; for (let n = 0; n < 60; n++) { await sleep(D[n % 8]); top.push(o + performance.now()); }
  out.top = conc(top);
  const w = new Worker(URL.createObjectURL(new Blob(['const post=a=>postMessage(a);' + body])));
  out.worker = conc(await new Promise(r => w.onmessage = e => r(e.data)));
  const fr = (style) => new Promise(done => { const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.style.cssText = style; f.srcdoc = `<script>const post=a=>parent.postMessage(a,'*');${body.replace('<50', '<14')}<\/script>`; const h = e => { if (e.source === f.contentWindow) { removeEventListener('message', h); f.remove(); done(e.data); } }; addEventListener('message', h); document.body.append(f); });
  out.shown = conc((await fr('width:300px;height:200px')).slice(3));
  out.hidden = conc((await fr('display:none')).slice(3));
  const inter = []; for (let n = 0; n < 40; n++) { await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); }
  const raf = []; await new Promise(r => { const g = t => { raf.push(t); raf.length < 180 ? requestAnimationFrame(g) : r(); }; requestAnimationFrame(g); });
  const x = raf.slice(20), k = [0]; const step = [...x.slice(1).map((t, i) => t - x[i])].sort((a, b) => a - b)[x.length >> 1];
  for (let i = 1; i < x.length; i++) k[i] = k[i - 1] + Math.round((x[i] - x[i - 1]) / step);
  const n = x.length, mk = k.reduce((a, b) => a + b) / n, mx = x.reduce((a, b) => a + b) / n; let sa = 0, sb = 0; for (let i = 0; i < n; i++) { sa += (k[i] - mk) * (x[i] - mx); sb += (k[i] - mk) ** 2; } const per = sa / sb;
  out.raf = { period: per.toFixed(4), at60: ((o + mx - mk * per) % (1000 / 60)).toFixed(1) };
  return out;
})()
