(async () => {
  // Pixels with random alpha written into canvases with and without an alpha channel, and read back in several ways.
  let s = 20261229; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const W = 64, H = 32, bytes = new Uint8ClampedArray(W * H * 4).map(() => Math.floor(rnd() * 256));
  for (let i = 0; i < 16; i++) bytes.set([[85, 0, 0, 0], [85, 0, 0, 85], [200, 100, 50, 85], [255, 255, 255, 1], [1, 2, 3, 128], [200, 100, 50, 255], [0, 0, 0, 0], [10, 20, 30, 254]][i % 8], i * 4);
  const crc = (() => { const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); return (a) => { let c = ~0 >>> 0; for (let i = 0; i < a.length; i++) c = T[(c ^ a[i]) & 255] ^ (c >>> 8); return (~c >>> 0).toString(16).padStart(8, "0"); }; })();
  const out = {};
  for (const type of ["html", "offscreen"]) for (const alpha of [true, false]) for (const willReadFrequently of [false, true]) for (const colorSpace of ["srgb", "display-p3"]) for (const colorType of ["unorm8", "float16"]) {
    const name = [type, alpha ? "alpha" : "opaque", willReadFrequently ? "often" : "seldom", colorSpace, colorType].join(" ");
    try {
      const c = type === "html" ? Object.assign(document.createElement("canvas"), { width: W, height: H }) : new OffscreenCanvas(W, H), g = c.getContext("2d", { alpha, willReadFrequently, colorSpace, colorType });
      g.putImageData(new ImageData(bytes, W, H, { colorSpace }), 0, 0); const a = g.getImageData(0, 0, W, H, { colorSpace }).data, first = Array.from(a.slice(0, 32));
      g.fillStyle = "rgba(20,200,90,0.4)"; g.fillRect(5, 5, 40, 20); const b = crc(g.getImageData(0, 0, W, H).data);
      const t = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true }); t.drawImage(c, 0, 0); const d = crc(t.getImageData(0, 0, W, H).data);
      const blob = type === "html" ? await new Promise((r) => c.toBlob(r)) : await c.convertToBlob(), bm = await createImageBitmap(blob); t.clearRect(0, 0, W, H); t.drawImage(bm, 0, 0); const e = crc(t.getImageData(0, 0, W, H).data);
      out[name] = [first.join(","), crc(a), b, d, e];
    } catch (e) { out[name] = [String(e)]; }
  }
  return out;
})()
