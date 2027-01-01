(async () => {
  const o = {}, med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const mul = (v, reps) => { const a = new Float64Array(256).fill(v); let s = 0; for (let r = 0; r < reps; r++) for (let i = 0; i < 256; i++) s += a[i] * 0.3; return s; };
  const mul32 = (v, reps) => { const a = new Float32Array(256).fill(v), b = new Float32Array(256); for (let r = 0; r < reps; r++) for (let i = 0; i < 256; i++) b[i] = Math.fround(a[i] * Math.fround(0.3)); return b[0]; };
  const time = (f, v) => { const l = []; for (let i = 0; i < 7; i++) { const t = performance.now(); f(v, 20000); l.push(performance.now() - t); } return Math.min(...l); };
  mul(1, 5000); mul(1e-309, 500); mul32(1, 5000); mul32(1e-40, 500);
  const a = time(mul, 1), b = time(mul, 1e-309), c = time(mul32, 1), d = time(mul32, 1e-40);
  o["tiny against normal, 64 bit"] = +(b / a).toFixed(1); o["tiny against normal, 32 bit"] = +(d / c).toFixed(1); o["ms"] = [a, b, c, d].map((x) => x.toFixed(1)).join(" ");
  const walk = (kb) => { const n = kb * 256, step = 32, lines = n / step, p = new Uint32Array(n), order = new Uint32Array(lines); for (let i = 0; i < lines; i++) order[i] = i; let s = 12345; for (let i = lines - 1; i > 0; i--) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; const j = (s >>> 8) % (i + 1), t = order[i]; order[i] = order[j]; order[j] = t; } for (let i = 0; i < lines; i++) p[order[i] * step] = order[(i + 1) % lines] * step; const go = (m) => { let x = 0; for (let i = 0; i < m; i++) x = p[x]; return x; }; go(lines * 2 + 20000); const l = []; for (let k = 0; k < 7; k++) { const t = performance.now(); go(1500000); l.push(performance.now() - t); } return Math.min(...l) / 1.5; };
  walk(16); const base = walk(16); o["ns at 16 KB"] = +base.toFixed(2); for (const kb of [32, 48, 64, 96, 128, 192, 256, 512, 1024, 4096, 16384, 65536]) { o["reach " + kb + " KB"] = +(walk(kb) / base).toFixed(1); await new Promise((r) => setTimeout(r, 5)); }
  return o;
})()
