(async () => {
  const med = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
  const run = (style, step) => new Promise(done => {
    const f = document.createElement('iframe');
    f.sandbox = 'allow-scripts'; f.style.cssText = style;
    f.srcdoc = `<script>const o=performance.timeOrigin,a=[];let n=0;const g=()=>{a.push(o+performance.now());if(++n<14)setTimeout(g,${step});else parent.postMessage(a,'*')};setTimeout(g,${step})<\/script>`;
    const h = e => { if (e.source === f.contentWindow) { removeEventListener('message', h); f.remove(); done(e.data); } };
    addEventListener('message', h); document.body.append(f);
  });
  const [hid, off] = await Promise.all([run('display:none', 300), run('position:absolute;top:9000px;width:300px;height:200px', 300)]);
  const show = a => { a = a.slice(4); const p = a.map(t => t % 1000); const m = med(p); return { phase: Math.round(m * 10) / 10, spread: Math.round((Math.max(...p) - Math.min(...p)) * 10) / 10, step: Math.round(med(a.slice(1).map((t, i) => t - a[i]))) }; };
  return { hidden: show(hid), offscreen: show(off) };
})()
