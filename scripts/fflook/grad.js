(async () => {
  const out = {};
  const mk = (cpu, w = 256, h = 8) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", cpu ? { willReadFrequently: true } : {}); return x; };
  const settle = () => new Promise((r) => setTimeout(r, 30));
  // place of a hard edge: number of dark pixels in the row
  const dark = (x, y = 4) => { const d = x.getImageData(0, y, x.canvas.width, 1).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += (255 - d[i]) / 255; return +n.toFixed(2); };
  const stops = (g, at) => { g.addColorStop(0, "#000"); g.addColorStop(at, "#000"); g.addColorStop(at, "#fff"); g.addColorStop(1, "#fff"); return g; };
  for (const cpu of [0, 1]) for (const L of [1000, 4000, 16000, 64000, 256000]) for (const at of [0.25, 0.5, 0.75]) {
    const x = mk(cpu); // a warm-up shape
    x.fillStyle = "#fff"; x.fillRect(0, 0, 256, 8);
    x.fillStyle = stops(x.createLinearGradient(128 - L * at, 0, 128 + L * (1 - at), 0), at); x.fillRect(0, 0, 256, 8); await settle();
    out[`linear ${cpu ? "cpu" : "gpu"} ${L} ${at}`] = dark(x);
  }
  for (const cpu of [0, 1]) for (const R of [1000, 4000, 16000]) {
    let x = mk(cpu); x.fillStyle = "#fff"; x.fillRect(0, 0, 256, 8);
    x.fillStyle = stops(x.createRadialGradient(128 - R / 2, 4.5, 0, 128 - R / 2, 4.5, R), 0.5); x.fillRect(0, 0, 256, 8); await settle(); out[`radial ${cpu ? "cpu" : "gpu"} ${R}`] = dark(x);
    x = mk(cpu); x.fillStyle = "#fff"; x.fillRect(0, 0, 256, 8);
    x.fillStyle = stops(x.createConicGradient(-Math.PI / 4 * 1, 128, 4.5 + R), 0.25 - 0.25 + 0.5 - 0.125 - 0.25 + 0.0); // edge straight up is at angle -90deg
    x.fillStyle = (() => { const g = x.createConicGradient(Math.PI, 128, 4.5 + R); return stops(g, 0.25); })(); x.fillRect(0, 0, 256, 8); await settle(); out[`conic ${cpu ? "cpu" : "gpu"} ${R}`] = dark(x);
  }
  return out;
})()
