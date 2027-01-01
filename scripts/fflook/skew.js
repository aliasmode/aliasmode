(async () => {
  const at = () => { const v = []; let d = Date.now(), n; for (let i = 0; i < 60; i++) { while ((n = Date.now()) === d); const p = performance.now(); if (n === d + 1) v.push(n - performance.timeOrigin - p); d = n; } v.sort((a, b) => a - b); const w = v.slice(v.length / 5 | 0, v.length * 4 / 5 | 0); return w.reduce((a, b) => a + b, 0) / w.length; };
  const t = [], y = [], s = performance.now(); at();
  while (performance.now() - s < 52000) { t.push(performance.now()); y.push(at()); await new Promise(r => setTimeout(r, 2000)); }
  const n = t.length, mt = t.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n; let a = 0, b = 0; for (let i = 0; i < n; i++) { a += (t[i] - mt) * (y[i] - my); b += (t[i] - mt) ** 2; }
  const k = a / b; let e = 0; for (let i = 0; i < n; i++) e += (y[i] - my - k * (t[i] - mt)) ** 2;
  return { ppm: +(k * 1e6).toFixed(2), err: +(1e6 * Math.sqrt(e / (n - 2) / b)).toFixed(2), n, us: y.map(v => Math.round((v - y[0]) * 1000)).join() };
})()
