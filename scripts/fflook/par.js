(async () => {
  const src = `onmessage = (e) => { const end = e.data; let n = 0, x = 1; while (Date.now() < end[0]); const s = performance.now(); while (Date.now() < end[1]) { for (let i = 0; i < 20000; i++) x = Math.imul(x, 48271) + i | 0; n++; } postMessage([n, x & 1]); };`;
  const url = URL.createObjectURL(new Blob([src])), all = [], o = {};
  for (let i = 0; i < 40; i++) { const w = new Worker(url); all.push(w); }
  await new Promise((r) => setTimeout(r, 1500));
  const run = (n, ms = 500) => { const t = Date.now() + 80; return Promise.all(all.slice(0, n).map((w) => new Promise((r) => { w.onmessage = (e) => r(e.data[0]); w.postMessage([t, t + ms]); }))).then((a) => a.reduce((x, y) => x + y, 0)); };
  await run(4); const one = Math.max(await run(1), await run(1), await run(1));
  o.claimed = navigator.hardwareConcurrency; o.memory = navigator.deviceMemory;
  for (const n of [2, 4, 6, 8, 12, 16, 24, 40]) o["x" + n] = +(Math.max(await run(n), await run(n)) / one).toFixed(1);
  all.forEach((w) => w.terminate());
  o.heap = performance.memory ? performance.memory.jsHeapSizeLimit / 1048576 | 0 : null;
  return o;
})()
