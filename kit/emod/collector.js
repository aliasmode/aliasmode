// glyphs of the emoji font with and without a picture, at many sizes
const T = { zero: "0", seven: "7", hash: "#", star: "*", space: " ", spaces: "0 0", woman: "\u2640", man: "\u2642", staff: "\u2695", flagA: "\u{1F1E6}", flagZ: "\u{1F1FF}", keycapAlone: "\u20e3", zwj: "\u200d", vs16: "\ufe0f", none: "\u{1FAFF}", none2: "\u{1FACC}", letter: "A", copyright: "\u00a9", skin: "\u{1F3FB}",
  grin: "\u{1F603}", family: "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}", keycap: "0\ufe0f\u20e3", england: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}", us: "\u{1F1FA}\u{1F1F8}", heartText: "\u2764", heart: "\u2764\ufe0f", e16: "\u{1FAE9}", e17: "\u{1FAC8}", bow: "\u{1F647}\u200d\u2640\ufe0f", couple: "\u{1F9D1}\u{1F3FB}\u200d\u{1F91D}\u200d\u{1F9D1}\u{1F3FF}", mixed: "0\u{1F603}7", two: "\u{1F603}\u{1F525}", run: "\u{1F3C3}\u200d\u27a1\ufe0f", flagBad: "\u{1F1E6}\u{1F1E6}" };
const SIZES = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 23, 24, 25, 28, 32, 40, 48, 64, 100, 160, 200];
const RAW = [["zero", 12], ["zero", 16], ["zero", 20], ["zero", 32], ["zero", 100], ["flagA", 16], ["flagA", 32], ["none", 16], ["none", 32], ["none", 100], ["woman", 32], ["keycapAlone", 32], ["mixed", 20]];
const SpoofLensCollector = { async collect() {
  const c = document.createElement("canvas"); c.width = 760; c.height = 280; const x = c.getContext("2d", { willReadFrequently: true });
  const hash = (u) => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < u.length; i++) { a = Math.imul(a ^ u[i], 16777619); b = Math.imul(b, 33) + u[i] | 0; } return (a >>> 0).toString(16) + (b >>> 0).toString(16); };
  const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const r3 = (v) => Math.round(v * 1e5) / 1e5; x.font = '20px "Apple Color Emoji"'; x.measureText("\u{1F600}"); await new Promise((r) => setTimeout(r, 500));
  const out = {}, raw = {}, style = {}, dom = {};
  const one = (font, t, s) => { x.font = font; x.clearRect(0, 0, 760, 280); const m = x.measureText(t); x.fillText(t, 20, 210); const u = new Uint32Array(x.getImageData(0, 0, 760, 280).data.buffer); let n = 0, l = 1e9, r = -1, tp = 1e9, bt = -1;
    for (let i = 0; i < u.length; i++) if (u[i]) { n++; const px = i % 760, py = i / 760 | 0; if (px < l) l = px; if (px > r) r = px; if (py < tp) tp = py; if (py > bt) bt = py; }
    return [r3(m.width), r3(m.actualBoundingBoxLeft), r3(m.actualBoundingBoxRight), r3(m.actualBoundingBoxAscent), r3(m.actualBoundingBoxDescent), r3(m.fontBoundingBoxAscent), r3(m.fontBoundingBoxDescent), n, n ? [l - 20, tp - 210, r - 20, bt - 210] : 0, hash(u)]; };
  for (const k in T) { out[k] = {}; for (const s of SIZES) out[k][s] = one(`${s}px "Apple Color Emoji"`, T[k], s); }
  for (const st of ["bold", "italic", "bold italic", "900", "100"]) for (const k of ["grin", "zero", "none"]) for (const s of [12, 16, 20, 32, 100]) style[`${st} ${k} ${s}`] = one(`${st} ${s}px "Apple Color Emoji"`, T[k], s);
  for (const f of ["Arial", "system-ui", "Times", "monospace"]) for (const k of ["grin", "zero", "keycap", "us", "none", "heartText", "woman"]) for (const s of [13, 16, 32]) style[`${f} ${k} ${s}`] = one(`${s}px ${f}`, T[k], s);
  for (const [k, s] of RAW) { const w = Math.ceil(s * 1.3) * (k === "mixed" ? 3 : 1) + 8, h = Math.ceil(s * 1.5) + 8; const q = document.createElement("canvas"); q.width = w; q.height = h; const y = q.getContext("2d", { willReadFrequently: true }); y.font = `${s}px "Apple Color Emoji"`; y.fillText(T[k], 4, Math.round(s) + 6); raw[`${k} ${s}`] = [w, h, b64(new Uint8Array(y.getImageData(0, 0, w, h).data.buffer))]; }
  const e = document.createElement("span"); document.body.append(e); for (const k in T) for (const s of [13, 16, 20, 32]) { e.style.cssText = `font:${s}px "Apple Color Emoji";white-space:pre`; e.textContent = T[k]; const b = e.getBoundingClientRect(); dom[`${k} ${s}`] = [r3(b.width), r3(b.height)]; } e.remove();
  return { ua: navigator.userAgent, dpr: devicePixelRatio, out, style, raw, dom };
} };
