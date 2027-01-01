(async () => {
  const run = () => new Promise(done => {
    const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.style.cssText = 'display:none';
    f.srcdoc = `<script>const o=performance.timeOrigin,a=[];let n=0;const g=()=>{a.push(o+performance.now());if(++n<40)setTimeout(g,300);else parent.postMessage(a,'*')};setTimeout(g,300)<\/script>`;
    addEventListener('message', e => { if (e.source === f.contentWindow) done(e.data); }); document.body.append(f);
  });
  const a = (await run()).slice(4); let c = 0, s = 0; for (const t of a) { c += Math.cos(t / 500 * Math.PI); s += Math.sin(t / 500 * Math.PI); }
  const m = Math.atan2(s, c) / Math.PI * 500, d = a.map(t => ((t - m + 1500) % 1000 + 1000) % 1000 - 500).sort((x, y) => x - y);
  const w = x => Math.round(((m + x) % 1000 + 1000) % 1000 * 10) / 10;
  return { earliest: w(d[0]), third: w(d[2]), middle: w(d[d.length >> 1]), latest: w(d[d.length - 1]) };
})()
