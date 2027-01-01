(async () => {
  // a small font made here: letters are lists of contours [[x,y,onCurve]...], 4096 units to the em, so 1/64 px at 64 px
  const makeFont = (glyphs) => {
    const u16 = (v) => [(v >> 8) & 255, v & 255], u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], pad = (a) => { while (a.length % 4) a.push(0); return a; };
    const names = Object.keys(glyphs), glyf = [], loca = [0, 0], hmtx = [...u16(4096), ...u16(0)];
    let mp = 0, mc = 0;
    for (const n of names) {
      const cs = glyphs[n], pts = cs.flat(), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), g = [];
      mp = Math.max(mp, pts.length); mc = Math.max(mc, cs.length);
      g.push(...u16(cs.length), ...u16(Math.min(...xs)), ...u16(Math.min(...ys)), ...u16(Math.max(...xs)), ...u16(Math.max(...ys)));
      let e = -1; for (const c of cs) { e += c.length; g.push(...u16(e)); } g.push(0, 0);
      for (const p of pts) g.push(p[2] === 0 ? 0 : 1);
      let l = 0; for (const x of xs) { g.push(...u16(x - l)); l = x; } l = 0; for (const y of ys) { g.push(...u16(y - l)); l = y; }
      pad(g); glyf.push(...g); loca.push(glyf.length); hmtx.push(...u16(4096), ...u16(Math.min(...xs)));
    }
    const N = names.length + 1, a = names[0].charCodeAt(0), z = a + names.length - 1;
    const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12), ...u16(4), ...u16(32), ...u16(0), ...u16(4), ...u16(4), ...u16(1), ...u16(0), ...u16(z), ...u16(65535), ...u16(0), ...u16(a), ...u16(65535), ...u16(1 - a), ...u16(1), ...u16(0), ...u16(0)];
    const str = "Probe".split("").flatMap((c) => u16(c.charCodeAt(0))), ids = [1, 2, 3, 4, 6];
    const name = [...u16(0), ...u16(ids.length), ...u16(6 + 12 * ids.length)]; ids.forEach((i, k) => name.push(...u16(3), ...u16(1), ...u16(0x409), ...u16(i), ...u16(10), ...u16(k * 10))); ids.forEach(() => name.push(...str));
    const T = {
      "OS/2": [...u16(4), ...u16(4096), ...u16(400), ...u16(5), ...u16(0), ...new Array(22).fill(0), 2, 0, 5, 3, 0, 0, 0, 0, 0, 0, ...new Array(16).fill(0), 65, 65, 65, 65, ...u16(64), ...u16(a), ...u16(z), ...u16(4096), ...u16(0), ...u16(0), ...u16(4096), ...u16(0), ...u32(1), ...u32(0), ...u16(500), ...u16(700), ...u16(0), ...u16(32), ...u16(1)],
      cmap, glyf, head: [...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5F0F3CF5), ...u16(3), ...u16(4096), ...new Array(16).fill(0), ...u16(0), ...u16(0), ...u16(4096), ...u16(4096), ...u16(0), ...u16(8), ...u16(2), ...u16(1), ...u16(0)],
      hhea: [...u32(0x10000), ...u16(4096), ...u16(0), ...u16(0), ...u16(4096), ...u16(0), ...u16(0), ...u16(4096), ...u16(1), ...u16(0), ...u16(0), ...new Array(8).fill(0), ...u16(0), ...u16(N)],
      hmtx, loca: loca.flatMap(u32), maxp: [...u32(0x10000), ...u16(N), ...u16(mp), ...u16(mc), ...u16(0), ...u16(0), ...u16(1), ...new Array(16).fill(0)], name, post: [...u32(0x30000), ...new Array(28).fill(0)],
    };
    const tags = Object.keys(T), out = [...u32(0x10000), ...u16(tags.length), ...u16(128), ...u16(3), ...u16(tags.length * 16 - 128)], sum = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s = (s + ((d[i] << 24 >>> 0) + (d[i + 1] << 16) + (d[i + 2] << 8) + d[i + 3])) >>> 0; return s; };
    let off = 12 + 16 * tags.length; const body = [];
    for (const t of tags) { const len = T[t].length, d = pad(T[t].slice()); out.push(...[...t].map((c) => c.charCodeAt(0)), ...u32(sum(d)), ...u32(off), ...u32(len)); body.push(...d); off += d.length; }
    return new Uint8Array([...out, ...body]);
  };
  const P = 64, gl = [], at = {}, put = (n, g) => { at[n] = String.fromCharCode(0xE000 + gl.length); gl.push(g); };
  const box = (l, b, r, t) => [[l, b], [l, t], [r, t], [r, b]];
  for (let k = 0; k < 64; k++) { put("x" + k, [box(2 * P, 0, 4 * P + k, 4 * P)]); put("y" + k, [box(2 * P, 0, 4 * P, 4 * P + k)]); }
  put("tri", [[[2 * P + 5, 7], [6 * P + 13, 13 * P + 9], [13 * P + 27, 3 * P + 50]]]);
  put("round", [[[2 * P + 9, 6 * P + 3], [2 * P + 9, 12 * P + 21, 0], [8 * P + 30, 12 * P + 21], [14 * P + 40, 12 * P + 21, 0], [14 * P + 40, 6 * P + 3], [14 * P + 40, 11, 0], [8 * P + 30, 11], [2 * P + 9, 11, 0]]]);
  put("thinx", [box(2 * P + 20, 0, 2 * P + 23, 4 * P)]); put("thiny", [box(2 * P, 2 * P + 20, 4 * P, 2 * P + 23)]);
  put("two", [box(2 * P, 0, 6 * P + 20, 6 * P + 20), box(4 * P + 10, 3 * P + 10, 9 * P + 40, 9 * P + 40)]);
  const g = {}; gl.forEach((v, i) => { g[String.fromCharCode(0xE000 + i)] = v; });
  const f = new FontFace("ProbeBox", makeFont(g)); await f.load(); document.fonts.add(f);
  const out = {}, hash = (s) => { let h = 5381; for (const c of s) h = (h * 33 ^ c.charCodeAt(0)) >>> 0; return h.toString(16); };
  const draw = (name, o = {}) => {
    const c = document.createElement("canvas"); c.width = 24; c.height = 24; const x = c.getContext("2d", { willReadFrequently: !o.gpu, alpha: !o.bg });
    if (o.bg) { x.fillStyle = o.bg; x.fillRect(0, 0, 24, 24); }
    x.font = `${o.size || 64}px ProbeBox`; x.fillStyle = x.strokeStyle = o.color || "#000"; if (o.turn) x.rotate(o.turn);
    x[o.stroke ? "strokeText" : "fillText"](at[name], o.dx || 0, 18 + (o.dy || 0)); return x.getImageData(0, 0, 24, 24).data;
  };
  const alpha = (d, i) => d[i * 4 + 3], rows = (d, lcd) => { const r = []; for (let y = 0; y < 24; y++) { const v = []; for (let x = 0; x < 24; x++) { const i = y * 24 + x; v.push(lcd ? [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]].map((q) => q.toString(16).padStart(2, "0")).join("") : alpha(d, i)); } r.push(v.join(lcd ? "" : " ")); } return r; };
  const line = (d, vertical, lcd) => { const v = []; for (let i = 0; i < 9; i++) { const p = vertical ? (18 - i) * 24 + 3 : 16 * 24 + i; v.push(lcd ? d[p * 4] + "/" + d[p * 4 + 1] + "/" + d[p * 4 + 2] : alpha(d, p)); } return v.join(" "); };
  for (const [tag, o] of Object.entries({ black: {}, white: { color: "#fff" }, onwhite: { bg: "#fff" }, onblack: { bg: "#000", color: "#fff" } })) for (const a of "xy") {
    let last = "", from = 0; const steps = []; for (let k = 0; k <= 64; k++) { const s = k < 64 ? line(draw(a + k, o), a === "y", !!o.bg) : ""; if (s !== last) { if (k) steps.push(`${from}: ${last}`); last = s; from = k; } } out[`${tag} ${a}`] = steps;
  }
  for (const n of ["tri", "round", "two", "thinx", "thiny"]) { out[`${n} black`] = rows(draw(n)); out[`${n} onwhite`] = rows(draw(n, { bg: "#fff" }), true); }
  for (const n of ["tri", "round"]) {
    out[`${n} white`] = rows(draw(n, { color: "#fff" })); out[`${n} gpu`] = hash(rows(draw(n, { gpu: 1 })).join()); out[`${n} cpu`] = hash(out[`${n} black`].join()); out[`${n} gpu onwhite`] = hash(rows(draw(n, { gpu: 1, bg: "#fff" }), true).join()); out[`${n} cpu onwhite`] = hash(out[`${n} onwhite`].join());
    for (const dx of [0.25, 0.5, 0.75]) out[`${n} dx${dx}`] = rows(draw(n, { dx })); out[`${n} dy0.5`] = rows(draw(n, { dy: 0.5 })); out[`${n} turned`] = rows(draw(n, { turn: 0.2 })); out[`${n} stroke`] = rows(draw(n, { stroke: 1 })); out[`${n} 40px`] = rows(draw(n, { size: 40 })); out[`${n} 16px`] = rows(draw(n, { size: 16 })); out[`${n} 16px onwhite`] = rows(draw(n, { size: 16, bg: "#fff" }), true);
  }
  const m = document.createElement("canvas").getContext("2d"); out.widths = [9.5, 13, 16, 64].map((s) => { m.font = `${s}px ProbeBox`; const w = m.measureText(at.round); return [w.width, w.actualBoundingBoxLeft, w.actualBoundingBoxRight, w.actualBoundingBoxAscent, w.actualBoundingBoxDescent].join(" "); });
  m.font = "16px Arial"; out.arial = m.measureText("Hamburgefonstiv").width;
  return out;
})()
