(async () => {
  // cover of a filled circle on its axes against the exact cover, and the sum of all covers against its area
  const out = {};
  for (const cpu of [0, 1]) for (const r of [10.25, 20.25, 40.25, 100.25]) for (const way of ["arc", "ellipse", "round", "bezier"]) {
    const c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d", cpu ? { willReadFrequently: true } : {}); x.fillRect(0, 0, 0, 0);
    x.beginPath(); if (way === "arc") x.arc(128, 128, r, 0, 2 * Math.PI); else if (way === "ellipse") x.ellipse(128, 128, r, r / 2, 0, 0, 2 * Math.PI); else if (way === "round") x.roundRect(128 - r, 128 - r, 2 * r, 2 * r, r / 2); else { x.moveTo(128 - r, 128); x.bezierCurveTo(128 - r, 128 - r, 128 + r, 128 - r, 128 + r, 128); x.closePath(); } x.fill();
    await new Promise((q) => setTimeout(q, 30));
    const d = x.getImageData(0, 0, 256, 256).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i];
    const a = (px, py) => d[(py * 256 + px) * 4 + 3], R = Math.floor(r);
    const area = way === "arc" ? Math.PI * r * r : way === "ellipse" ? Math.PI * r * r / 2 : way === "round" ? 4 * r * r - (4 - Math.PI) * r * r / 4 : 1.2 * r * r;
    // the place of the 45 degree point by summing the cover along a row through 0.707 r
    const row = (y) => { let n = 0; for (let i = 0; i < 256; i++) n += a(i, y); return n / 255; }, y = Math.round(128 + r * 0.7);
    out[`${cpu ? "cpu" : "gpu"} ${way} ${r}`] = [+(s / 255 - area).toFixed(2), a(128 + R, 128), a(128, 128 + R), a(127, 127 - R), +(row(y)).toFixed(3)];
  }
  return out;
})()
