(async () => {
  // How an emoji is drawn on a canvas: stroke, alpha, places between pixels, bold, italic, shadow, big sizes
  const W = 460, H = 460, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true }), out = {}, F = "\u{1F600}";
  const look = (f, w = 120, h = 120) => {
    x.reset(); f(x); const d = x.getImageData(0, 0, w, h).data; let l = 1e9, t = 1e9, r = -1, b = -1, a = 0, m = 0, R = 0, G = 0, B = 0, h1 = 0;
    for (let i = 0, n = 0; i < d.length; i += 4, n++) if (d[i + 3]) { const X = n % w, Y = (n / w) | 0; if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y; a += d[i + 3]; if (d[i + 3] > m) m = d[i + 3]; R += d[i]; G += d[i + 1]; B += d[i + 2]; h1 = (h1 * 31 + d[i] * 7 + d[i + 1] * 5 + d[i + 2] * 3 + d[i + 3]) >>> 0; }
    return r < 0 ? "nothing" : [l, t, r, b, Math.round(a / 255), m, Math.round(R / 1000), Math.round(G / 1000), Math.round(B / 1000), h1];
  };
  const fam = "'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'";
  for (const s of [12, 16, 20, 32, 60]) {
    const f = `${s}px ${fam}`, y = 80; out[s] = {
      fill: look(x => { x.font = f; x.fillText(F, 20, y); }),
      stroke: look(x => { x.font = f; x.strokeText(F, 20, y); }),
      stroke4: look(x => { x.font = f; x.lineWidth = 4; x.strokeText(F, 20, y); }),
      half: look(x => { x.font = f; x.fillStyle = "rgba(255,0,0,.5)"; x.fillText(F, 20, y); }),
      global: look(x => { x.font = f; x.globalAlpha = .5; x.fillText(F, 20, y); }),
      clear: look(x => { x.font = f; x.fillStyle = "rgba(0,0,0,0)"; x.fillText(F, 20, y); }),
      gradient: look(x => { x.font = f; const g = x.createLinearGradient(0, 0, 100, 0); g.addColorStop(0, "red"); g.addColorStop(1, "blue"); x.fillStyle = g; x.fillText(F, 20, y); }),
      x25: look(x => { x.font = f; x.fillText(F, 20.25, y); }),
      x50: look(x => { x.font = f; x.fillText(F, 20.5, y); }),
      x75: look(x => { x.font = f; x.fillText(F, 20.75, y); }),
      y25: look(x => { x.font = f; x.fillText(F, 20, y + .25); }),
      y50: look(x => { x.font = f; x.fillText(F, 20, y + .5); }),
      bold: look(x => { x.font = "bold " + f; x.fillText(F, 20, y); }),
      italic: look(x => { x.font = "italic " + f; x.fillText(F, 20, y); }),
      shadow: look(x => { x.font = f; x.shadowColor = "black"; x.shadowOffsetX = 100; x.fillText(F, -80, y); }),
      scale2: look(x => { x.font = f; x.scale(2, 2); x.fillText(F, 10, 40); }, 200, 200),
      rotate: look(x => { x.font = f; x.translate(40, 60); x.rotate(.3); x.fillText(F, 0, 0); }),
      clipOut: look(x => { x.font = f; x.globalCompositeOperation = "destination-over"; x.fillText(F, 20, y); }),
      two: look(x => { x.font = f; x.fillText("a" + F + F, 10, y); }, 200),
      digit: look(x => { x.font = f; x.fillText("1", 20, y); }),
      opaque: (() => { const o = document.createElement("canvas"); o.width = o.height = 120; const y2 = o.getContext("2d", { alpha: false, willReadFrequently: true }); y2.fillStyle = "white"; y2.fillRect(0, 0, 120, 120); y2.fillStyle = "black"; y2.font = f; y2.fillText(F, 20, y); const d = y2.getImageData(0, 0, 120, 120).data; let l = 1e9, t = 1e9, r = -1, b = -1; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 765) { const X = (i / 4) % 120, Y = (i / 480) | 0; if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y; } return [l, t, r, b]; })(),
    };
  }
  for (const s of [160, 256, 257, 300]) out[s] = { fill: look(x => { x.font = `${s}px ${fam}`; x.fillText(F, 20, 330); }, W, H) };
  return out;
})()
