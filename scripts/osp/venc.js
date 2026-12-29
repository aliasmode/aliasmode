(async () => {
  // Pictures through the software video encoders: the colours go from RGB to YUV and back, with the arithmetic of the processor
  let s = 7717; const rnd = () => (s = s * 48271 % 2147483647) / 2147483647, int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)];
  const crc = (() => { const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); return (a) => { let c = ~0 >>> 0; for (let i = 0; i < a.length; i++) c = T[(c ^ a[i]) & 255] ^ (c >>> 8); return (~c >>> 0).toString(16).padStart(8, "0"); }; })();
  const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("late")), ms))]);
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); for (let i = 0; i < 40; i++) { g.fillStyle = `rgb(${int(256)},${int(256)},${int(256)})`; g.fillRect(int(w), int(h), 1 + int(20), 1 + int(20)); } return c; };
  const frame = (w, h, from) => {
    if (from === "canvas") return new VideoFrame(canvas(w, h), { timestamp: 0 });
    const n = { I420: 1.5, NV12: 1.5, RGBA: 4, BGRX: 4 }[from], b = new Uint8Array(w * h * n); let v = int(256); for (let i = 0; i < b.length; i++) { v = (v + int(9) - 4 + (i % 97 ? 0 : 40)) & 255; b[i] = v; } return new VideoFrame(b, { format: from, codedWidth: w, codedHeight: h, timestamp: 0 }); };
  const out = [], kinds = [];
  for (const codec of ["vp8", "vp09.00.10.08", "av01.0.04M.08"]) for (const from of ["I420", "NV12", "canvas", "RGBA", "BGRX"]) for (let n = 0; n < 4; n++) {
    const w = 32 * (2 + int(4)), h = 16 * (3 + int(5)), t = `${codec} ${from} ${w}x${h}`; let v;
    try {
      const chunks = []; let conf, bad; const e = new VideoEncoder({ output: (c, m) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); chunks.push(b); conf ??= m?.decoderConfig; }, error: (x) => { bad = x; } });
      e.configure({ codec, width: w, height: h, bitrate: 6e6, framerate: 30, latencyMode: "quality", hardwareAcceleration: "prefer-software" }); const f = frame(w, h, from); e.encode(f, { keyFrame: true }); f.close(); await limit(e.flush(), 8000); e.close(); if (bad) throw bad;
      let got; const d = new VideoDecoder({ output: (x) => { if (got) x.close(); else got = x; }, error: () => {} }); d.configure({ codec, codedWidth: w, codedHeight: h }); d.decode(new EncodedVideoChunk({ type: "key", timestamp: 0, data: chunks[0] })); await limit(d.flush(), 8000); d.close();
      const y = new Uint8Array(got.allocationSize()); await got.copyTo(y); const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(got, 0, 0); v = [chunks.length, chunks[0].length, crc(chunks[0]), got.format, crc(y), JSON.stringify(got.colorSpace), crc(g.getImageData(0, 0, w, h).data)]; got.close();
    } catch (x) { v = ["ERR " + x.name + " " + x.message]; }
    const l = [t, ...v].join("|"); out.push(crc(new TextEncoder().encode(l))); kinds.push(l);
  }
  return { out, kinds };
})()
