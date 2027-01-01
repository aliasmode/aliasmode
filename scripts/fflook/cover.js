(async () => {
  const out = {}, wait = () => new Promise((r) => setTimeout(r, 30));
  for (const cpu of [0, 1]) { const n = cpu ? "cpu" : "gpu", ctx = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c.getContext("2d", cpu ? { willReadFrequently: true } : {}); };
    // straight upright edges at k/64 of a pixel, in shapes that are no rectangles: the exact cover is k/64
    let x = ctx(1300, 60); for (let k = 1; k < 64; k++) { const X = k * 20; x.beginPath(); x.moveTo(X, 5); x.lineTo(X + 10 + k / 64, 5); x.lineTo(X + 10 + k / 64, 45); x.lineTo(X + 5, 45); x.lineTo(X + 5, 50); x.lineTo(X, 50); x.closePath(); x.fill(); } await wait();
    let d = x.getImageData(0, 0, 1300, 60).data; const v = []; let far = 0; for (let k = 1; k < 64; k++) { const a = d[(25 * 1300 + k * 20 + 10) * 4 + 3]; v.push(a); far = Math.max(far, Math.abs(a - k / 64 * 255)); }
    out[`${n} edges`] = v.join(" "); out[`${n} edges far`] = +far.toFixed(2);
    // a curve against the same curve as 2000 straight lines: difference of the sums of cover (pixels) and the largest difference of a pixel
    const curves = { quad: [[20, 200], [128, 20], [236, 200]], cubic: [[20, 200], [20, 40], [236, 40], [236, 200]], flat: [[20, 200], [128, 150], [236, 200]] };
    for (const [name, p] of Object.entries(curves)) { const at = (t) => { let q = p; while (q.length > 1) q = q.slice(1).map((b, i) => [q[i][0] + (b[0] - q[i][0]) * t, q[i][1] + (b[1] - q[i][1]) * t]); return q[0]; };
      const shots = []; for (const lines of [0, 1]) { x = ctx(256, 256); x.beginPath(); x.moveTo(...p[0]); if (lines) for (let i = 1; i <= 400; i++) x.lineTo(...at(i / 400)); else if (p.length === 3) x.quadraticCurveTo(...p[1], ...p[2]); else x.bezierCurveTo(...p[1], ...p[2], ...p[3]); x.closePath(); x.fill(); await wait(); shots.push(x.getImageData(0, 0, 256, 256).data); }
      let s = 0, m = 0, c = 0; for (let i = 3; i < shots[0].length; i += 4) { const e = shots[0][i] - shots[1][i]; s += e; m = Math.max(m, Math.abs(e)); if (e) c++; } out[`${n} ${name}`] = [+(s / 255).toFixed(3), m, c]; }
  }
  return out;
})()
