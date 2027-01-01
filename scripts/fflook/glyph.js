(async () => {
  // a small font made here: letters are lists of contours [[x,y,onCurve]...], 1024 units to the em
  const makeFont = (glyphs) => {
    const u16 = (v) => [(v >> 8) & 255, v & 255], u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], pad = (a) => { while (a.length % 4) a.push(0); return a; };
    const names = Object.keys(glyphs), glyf = [], loca = [0, 0], hmtx = [...u16(1024), ...u16(0)];
    let mp = 0, mc = 0;
    for (const n of names) {
      const cs = glyphs[n], pts = cs.flat(), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), g = [];
      mp = Math.max(mp, pts.length); mc = Math.max(mc, cs.length);
      g.push(...u16(cs.length), ...u16(Math.min(...xs)), ...u16(Math.min(...ys)), ...u16(Math.max(...xs)), ...u16(Math.max(...ys)));
      let e = -1; for (const c of cs) { e += c.length; g.push(...u16(e)); } g.push(0, 0);
      for (const p of pts) g.push(p[2] === 0 ? 0 : 1);
      let l = 0; for (const x of xs) { g.push(...u16(x - l)); l = x; } l = 0; for (const y of ys) { g.push(...u16(y - l)); l = y; }
      pad(g); glyf.push(...g); loca.push(glyf.length); hmtx.push(...u16(1024), ...u16(Math.min(...xs)));
    }
    const N = names.length + 1, a = names[0].charCodeAt(0), z = a + names.length - 1;
    const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12), ...u16(4), ...u16(32), ...u16(0), ...u16(4), ...u16(4), ...u16(1), ...u16(0), ...u16(z), ...u16(65535), ...u16(0), ...u16(a), ...u16(65535), ...u16(1 - a), ...u16(1), ...u16(0), ...u16(0)];
    const str = "Probe".split("").flatMap((c) => u16(c.charCodeAt(0))), ids = [1, 2, 3, 4, 6];
    const name = [...u16(0), ...u16(ids.length), ...u16(6 + 12 * ids.length)]; ids.forEach((i, k) => name.push(...u16(3), ...u16(1), ...u16(0x409), ...u16(i), ...u16(10), ...u16(k * 10))); ids.forEach(() => name.push(...str));
    const T = {
      "OS/2": [...u16(4), ...u16(1024), ...u16(400), ...u16(5), ...u16(0), ...new Array(22).fill(0), 2, 0, 5, 3, 0, 0, 0, 0, 0, 0, ...new Array(16).fill(0), 65, 65, 65, 65, ...u16(64), ...u16(a), ...u16(z), ...u16(1024), ...u16(0), ...u16(0), ...u16(1024), ...u16(0), ...u32(1), ...u32(0), ...u16(500), ...u16(700), ...u16(0), ...u16(32), ...u16(1)],
      cmap, glyf, head: [...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5F0F3CF5), ...u16(3), ...u16(1024), ...new Array(16).fill(0), ...u16(0), ...u16(0), ...u16(1024), ...u16(1024), ...u16(0), ...u16(8), ...u16(2), ...u16(1), ...u16(0)],
      hhea: [...u32(0x10000), ...u16(1024), ...u16(0), ...u16(0), ...u16(1024), ...u16(0), ...u16(0), ...u16(1024), ...u16(1), ...u16(0), ...u16(0), ...new Array(8).fill(0), ...u16(0), ...u16(N)],
      hmtx, loca: loca.flatMap(u32), maxp: [...u32(0x10000), ...u16(N), ...u16(mp), ...u16(mc), ...u16(0), ...u16(0), ...u16(1), ...new Array(16).fill(0)], name, post: [...u32(0x30000), ...new Array(28).fill(0)],
    };
    const tags = Object.keys(T), out = [...u32(0x10000), ...u16(tags.length), ...u16(128), ...u16(3), ...u16(tags.length * 16 - 128)], sum = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s = (s + ((d[i] << 24 >>> 0) + (d[i + 1] << 16) + (d[i + 2] << 8) + d[i + 3])) >>> 0; return s; };
    let off = 12 + 16 * tags.length; const body = [];
    for (const t of tags) { const len = T[t].length, d = pad(T[t].slice()); out.push(...[...t].map((c) => c.charCodeAt(0)), ...u32(sum(d)), ...u32(off), ...u32(len)); body.push(...d); off += d.length; }
    return new Uint8Array([...out, ...body]);
  };
  const out = {};
  const box = (w) => [[[64, 0], [64, 512], [w, 512], [w, 0]]], gl = {};
  for (let k = 1; k < 16; k++) gl[String.fromCharCode(96 + k)] = box(512 + k);
  // p: a bow over 60 pixels, 2 pixels high; q: 120 pixels wide at 128 px, 1 pixel high
  gl.p = [[[32, 0], [32, 160], [512, 200, 0], [992, 160], [992, 0]]];
  const f = new FontFace("ProbeBox", makeFont(gl)); await f.load(); document.fonts.add(f); out.width = (() => { const x = document.createElement("canvas").getContext("2d"); x.font = "64px ProbeBox"; return x.measureText("a").width; })();
  for (const cpu of [0, 1]) for (const color of ["#000", "#fff", "#808080", "#f00", "#0f0", "#00f"]) {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 100; const x = c.getContext("2d", cpu ? { willReadFrequently: true } : {}); x.font = "64px ProbeBox"; x.fillStyle = color;
    for (let k = 1; k < 16; k++) x.fillText(String.fromCharCode(96 + k), (k - 1) * 64, 80);
    await new Promise((q) => setTimeout(q, 30)); const d = x.getImageData(0, 0, 1024, 100).data, row = []; for (let k = 1; k < 16; k++) { const X = (k - 1) * 64; row.push([30, 31, 32, 33, 34].map((i) => d[(64 * 1024 + X + i) * 4 + 3]).filter((v) => v > 0 && v < 255).join("/")); }
    out[`${cpu ? "cpu" : "gpu"} ${color}`] = row.join(" ");
  }
  for (const size of [64, 128, 200]) { const c = document.createElement("canvas"); c.width = 256; c.height = 100; const x = c.getContext("2d", { willReadFrequently: true }); x.font = size + "px ProbeBox"; x.fillStyle = "#000"; x.fillText("p", 0, 80); const d = x.getImageData(0, 0, 256, 100).data; let bad = 0; const seen = [];
    for (let y = 0; y < 100; y++) { const v = []; for (let i = 0; i < size / 2; i++) v.push(d[(y * 256 + i) * 4 + 3]); if (!v.some((a) => a > 0 && a < 255)) continue; for (let i = Math.ceil(size / 32) + 1; i < v.length; i++) if (v[i] < v[i - 1]) bad++; seen.push(v.slice(Math.ceil(size / 32) + 1).filter((a) => a > 0 && a < 255).join(",")); }
    out[`bow ${size} steps back`] = bad; out[`bow ${size} row`] = seen.filter((r) => r.split(",").length > 9).join(" | ").slice(0, 420); out[`bow ${size} uneven`] = seen.map((r) => { const v = r.split(",").map(Number); let n = 0; for (let i = 2; i < v.length; i++) if (Math.abs(v[i] - 2 * v[i - 1] + v[i - 2]) > 1) n++; return n + "/" + Math.max(0, v.length - 2); }).filter((r) => !r.endsWith("/0")).join(" "); }
  return out;
})()
