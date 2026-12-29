(async () => {
  // Random 2D drawings from a fixed seed: the same list of pictures in every browser that draws alike.
  const N = 500, SEED = 20261227;
  let s = 5 + SEED >>> 0; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n) => Math.floor(rnd() * n), pick = (a) => a[int(a.length)], f = (a, b) => a + rnd() * (b - a);
  const W = 220, H = 140, X = () => +f(-20, W + 20).toFixed(3), Y = () => +f(-20, H + 20).toFixed(3);
  const col = () => pick([() => `rgba(${int(256)},${int(256)},${int(256)},${rnd().toFixed(3)})`, () => `hsl(${int(360)} ${int(101)}% ${int(101)}%)`, () => `oklch(${rnd().toFixed(3)} ${(rnd() * 0.37).toFixed(3)} ${int(360)})`, () => `color(display-p3 ${rnd().toFixed(3)} ${rnd().toFixed(3)} ${rnd().toFixed(3)})`, () => `rgb(${int(256)},${int(256)},${int(256)})`])();
  const src = document.createElement("canvas"); src.width = 48; src.height = 40; { const g = src.getContext("2d"); for (let i = 0; i < 40; i++) { g.fillStyle = `rgb(${i * 6},${255 - i * 5},${(i * 37) % 256})`; g.fillRect((i * 7) % 48, (i * 11) % 40, 9, 7); } }
  const paint = (g) => pick([col, () => { const a = g.createLinearGradient(X(), Y(), X(), Y()); for (let i = 0, n = 2 + int(4); i < n; i++) a.addColorStop(i / (n - 1), col()); return a; }, () => { const a = g.createRadialGradient(X(), Y(), f(0, 30), X(), Y(), f(1, 90)); for (let i = 0, n = 2 + int(4); i < n; i++) a.addColorStop(i / (n - 1), col()); return a; }, () => { const a = g.createConicGradient(f(0, 6.3), X(), Y()); for (let i = 0, n = 2 + int(4); i < n; i++) a.addColorStop(i / (n - 1), col()); return a; }, () => g.createPattern(src, pick(["repeat", "repeat-x", "no-repeat"]))])();
  const path = (g) => { for (let i = 0, n = 1 + int(5); i < n; i++) pick([() => g.moveTo(X(), Y()), () => g.lineTo(X(), Y()), () => g.quadraticCurveTo(X(), Y(), X(), Y()), () => g.bezierCurveTo(X(), Y(), X(), Y(), X(), Y()), () => g.arc(X(), Y(), f(1, 60), f(0, 7), f(0, 7), rnd() < 0.5), () => g.ellipse(X(), Y(), f(1, 60), f(1, 60), f(0, 6), f(0, 7), f(0, 7), rnd() < 0.5), () => g.rect(X(), Y(), f(-50, 90), f(-50, 90)), () => g.roundRect(X(), Y(), f(5, 90), f(5, 90), [f(0, 20), f(0, 20)]), () => g.arcTo(X(), Y(), X(), Y(), f(0, 40)), () => g.closePath()])(); };
  const FONTS = ["sans-serif", "serif", "monospace", "Arial", "cursive", "system-ui"], TXT = ["Cwm fjord", "Hg 0123 ÄÖß", "mmmlli", "fi ffi AV To", "Привет", "שלום", "مرحبا", "漢字かな", "😀👍", "∑∫√≠"];
  const ops = [
    (g) => { g.fillStyle = paint(g); g.beginPath(); path(g); g.fill(pick(["nonzero", "evenodd"])); },
    (g) => { g.strokeStyle = paint(g); g.lineWidth = f(0.2, 14); g.lineJoin = pick(["miter", "round", "bevel"]); g.lineCap = pick(["butt", "round", "square"]); g.setLineDash(rnd() < 0.3 ? [f(1, 12), f(1, 8)] : []); g.lineDashOffset = f(0, 9); g.beginPath(); path(g); g.stroke(); },
    (g) => { g.fillStyle = paint(g); g.fillRect(X(), Y(), f(1, 120), f(1, 90)); },
    (g) => { g.strokeStyle = paint(g); g.lineWidth = f(0.3, 9); g.strokeRect(X(), Y(), f(1, 120), f(1, 90)); },
    (g) => { g.clearRect(X(), Y(), f(1, 40), f(1, 40)); },
    (g) => { g.save(); g.beginPath(); path(g); g.clip(); g.fillStyle = paint(g); g.fillRect(0, 0, W, H); g.restore(); },
    (g) => { g.setTransform(f(-1.6, 1.6), f(-0.8, 0.8), f(-0.8, 0.8), f(-1.6, 1.6), f(0, W), f(0, H)); },
    (g) => { g.rotate(f(-3, 3)); g.scale(f(0.3, 2), f(0.3, 2)); },
    (g) => { g.globalAlpha = f(0.1, 1); },
    (g) => { g.globalCompositeOperation = pick(["source-over", "multiply", "screen", "overlay", "xor", "lighter", "destination-over", "source-atop", "hue", "color", "luminosity", "difference", "exclusion", "soft-light", "color-dodge"]); },
    (g) => { g.shadowColor = col(); g.shadowBlur = rnd() < 0.5 ? 0 : f(0, 18); g.shadowOffsetX = f(-9, 9); g.shadowOffsetY = f(-9, 9); },
    (g) => { g.filter = pick(["none", "none", `blur(${f(0, 4).toFixed(2)}px)`, `hue-rotate(${int(360)}deg)`, `contrast(${f(0, 3).toFixed(2)})`, `drop-shadow(3px 2px ${f(0, 4).toFixed(1)}px ${col()})`, `saturate(${f(0, 3).toFixed(2)}) sepia(${rnd().toFixed(2)})`]); },
    (g) => { g.imageSmoothingEnabled = rnd() < 0.7; g.imageSmoothingQuality = pick(["low", "medium", "high"]); g.drawImage(src, X(), Y(), f(4, 130), f(4, 100)); },
    (g) => { g.drawImage(g.canvas, f(0, 80), f(0, 60), f(5, 90), f(5, 60), X(), Y(), f(5, 90), f(5, 60)); },
    (g) => { g.font = `${pick(["", "italic "])}${pick(["", "bold ", "300 "])}${f(6, 44).toFixed(1)}px ${pick(FONTS)}`; g.textAlign = pick(["left", "center", "right"]); g.textBaseline = pick(["alphabetic", "top", "middle", "hanging"]); g.letterSpacing = rnd() < 0.2 ? f(-1, 4).toFixed(1) + "px" : "0px"; g.fillStyle = paint(g); g.fillText(pick(TXT), X(), Y()); },
    (g) => { g.font = `${f(10, 60).toFixed(1)}px ${pick(FONTS)}`; g.strokeStyle = paint(g); g.lineWidth = f(0.3, 3); g.strokeText(pick(TXT), X(), Y()); },
    (g) => { const d = g.getImageData(int(100), int(60), 1 + int(60), 1 + int(50)); for (let i = 0; i < d.data.length; i += 1 + int(9)) d.data[i] = d.data[i] ^ 85; g.putImageData(d, int(150), int(90)); },
  ];
  const crc = (() => { const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); return (a) => { let c = ~0 >>> 0; for (let i = 0; i < a.length; i++) c = T[(c ^ a[i]) & 255] ^ (c >>> 8); return (~c >>> 0).toString(16).padStart(8, "0"); }; })();
  const out = [], kinds = [];
  for (let n = 0; n < N; n++) {
    const kind = int(6), alpha = rnd() > 0.2, opts = { alpha, willReadFrequently: kind === 1, colorSpace: kind === 2 ? "display-p3" : "srgb" };
    const c = kind === 3 ? new OffscreenCanvas(W, H) : Object.assign(document.createElement("canvas"), { width: W, height: H }); const g = c.getContext("2d", opts);
    const used = []; for (let i = 0, m = 3 + int(12); i < m; i++) { const k = int(ops.length); used.push(k); ops[k](g); }
    g.setTransform(1, 0, 0, 1, 0, 0); out.push(crc(g.getImageData(0, 0, W, H).data)); kinds.push([kind, used.join(",")].join(":")); if (c.toDataURL) { const type = pick(["image/jpeg", "image/webp", "image/png"]), q = pick([rnd(), undefined]); let h, u = c.toDataURL(type, q); if (type === "image/png") { const im = new Image(); im.src = u; await im.decode(); const o = document.createElement("canvas"); o.width = W; o.height = H; const y = o.getContext("2d"); y.drawImage(im, 0, 0); h = "p" + crc(y.getImageData(0, 0, W, H).data); } else h = crc(new TextEncoder().encode(u)); const b = await new Promise((r) => c.toBlob(r, type, q)); out.push(h, type === "image/png" ? "-" : b.type + b.size + crc(new Uint8Array(await b.arrayBuffer()))); kinds.push("url " + type + " " + q, "blob " + type + " " + q); }
  }
  return { out, kinds };
})()
